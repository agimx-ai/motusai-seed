import type {
  WorkbenchCopilotHistoryMessage,
  WorkbenchCopilotHostAdapter,
  WorkbenchCopilotImageAttachment,
  WorkbenchCopilotLlmCaller,
  WorkbenchCopilotLlmMessage,
  WorkbenchCopilotModelConfig,
  WorkbenchCopilotMutationProposal,
  WorkbenchCopilotToolCallRecord,
  WorkbenchCopilotTurnResult,
} from './contracts.js';
import { createWorkbenchCopilotLlmCaller } from './llm.js';
import { buildWorkbenchCopilotSystemPrompt } from './prompt.js';
import { buildWorkbenchCopilotToolSpecs, executeWorkbenchCopilotTool } from './tools.js';

export interface RunWorkbenchCopilotTurnInput {
  adapter: WorkbenchCopilotHostAdapter;
  userMessage: string;
  userImages?: WorkbenchCopilotImageAttachment[];
  conversationHistory?: WorkbenchCopilotHistoryMessage[];
  model?: WorkbenchCopilotModelConfig;
  llmCaller?: WorkbenchCopilotLlmCaller;
  extraSystemRules?: string;
  maxSteps?: number;
  signal?: AbortSignal;
}

function formatHistoryMessage(item: WorkbenchCopilotHistoryMessage): string {
  const prefix = item.senderName?.trim() ? `[${item.senderName.trim()}] ` : '';
  return `${prefix}${item.content}`;
}

export async function runWorkbenchCopilotTurn(
  input: RunWorkbenchCopilotTurnInput,
): Promise<WorkbenchCopilotTurnResult> {
  const ctx = await input.adapter.getContext();
  const llmCaller = input.llmCaller ?? (input.model ? createWorkbenchCopilotLlmCaller(input.model) : null);
  if (!llmCaller) {
    throw new Error('runWorkbenchCopilotTurn requires either `model` or `llmCaller`.');
  }

  const systemPrompt = buildWorkbenchCopilotSystemPrompt(ctx, {
    extraRules: input.extraSystemRules,
  });
  const tools = buildWorkbenchCopilotToolSpecs(ctx);

  const messages: WorkbenchCopilotLlmMessage[] = [{ role: 'system', content: systemPrompt }];

  for (const item of (input.conversationHistory ?? []).slice(-16)) {
    const content = item.content?.trim();
    if (!content) continue;
    messages.push({
      role: item.role === 'assistant' ? 'assistant' : 'user',
      content: item.role === 'assistant' ? content : formatHistoryMessage(item),
    });
  }

  const callerPrefix = ctx.caller?.name?.trim() ? `[${ctx.caller.name.trim()}] ` : '';
  const validUserImages = (input.userImages ?? []).filter(
    (img) => typeof img.dataBase64 === 'string' && img.dataBase64.trim().length > 0,
  );
  messages.push({
    role: 'user',
    content: `${callerPrefix}${input.userMessage.trim()}`,
    ...(validUserImages.length > 0 ? { images: validUserImages } : {}),
  });

  const maxSteps = Math.max(1, Math.min(input.maxSteps ?? 8, 12));
  const toolCalls: WorkbenchCopilotToolCallRecord[] = [];
  const maskedFieldSet = new Set<string>();
  let latestMutationProposal: WorkbenchCopilotMutationProposal | null = null;
  let finalReplyText = '';

  for (let step = 0; step < maxSteps; step += 1) {
    const turn = await llmCaller({
      messages,
      tools,
      signal: input.signal,
    });

    if (turn.toolCalls.length === 0) {
      finalReplyText = turn.content.trim();
      break;
    }

    messages.push({
      role: 'assistant',
      content: turn.content,
      toolCalls: turn.toolCalls,
    });

    for (const tc of turn.toolCalls) {
      try {
        const outcome = await executeWorkbenchCopilotTool(
          input.adapter,
          ctx,
          tc.name,
          tc.arguments,
        );
        toolCalls.push({
          name: tc.name,
          arguments: tc.arguments,
          ok: true,
        });
        for (const f of outcome.maskedFields) {
          maskedFieldSet.add(f);
        }
        if (outcome.mutationProposal) {
          latestMutationProposal = outcome.mutationProposal;
        }
        messages.push({
          role: 'tool',
          toolCallId: tc.id,
          toolName: tc.name,
          content: outcome.outputText,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        toolCalls.push({
          name: tc.name,
          arguments: tc.arguments,
          ok: false,
          error: message,
        });
        messages.push({
          role: 'tool',
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify({ error: message }),
        });
      }
    }

    if (step === maxSteps - 1) {
      finalReplyText =
        turn.content.trim() ||
        (latestMutationProposal
          ? `已为您准备好变更确认单：${latestMutationProposal.summary}，请点击卡片上的「确认执行」完成落库。`
          : '已完成查询，但达到最大推理步数，请尝试把问题拆得更具体一些。');
    }
  }

  if (!finalReplyText && latestMutationProposal) {
    finalReplyText = `已生成变更回执：${latestMutationProposal.summary}。请核对下方变更详情后点击「确认执行」。`;
  }

  return {
    kind: latestMutationProposal ? 'receipt_request' : 'reply',
    replyText: finalReplyText || '我已收到你的消息，但暂时没有可展示的内容。',
    mutationProposal: latestMutationProposal,
    toolCalls,
    redactionSummary: {
      applied: ctx.mode === 'workmate_cross_org' || maskedFieldSet.size > 0,
      maskedFields: Array.from(maskedFieldSet),
    },
    modelUsed: input.model?.modelId,
  };
}
