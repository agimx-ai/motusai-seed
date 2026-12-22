import { WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS } from '../workbench/contracts.js';
import type { WorkbenchCopilotContext } from './contracts.js';

/**
 * Canonical shared system prompt rules for Workbench Business Copilot.
 * Consumed by BOTH Desktop `motusai-seed` (`workbench-copilot`) AND `motusai-seed-edge` Workmate Agent
 * so persona, data-grounding, and safety rules stay 100% consistent from a single source of truth.
 */
export const WORKBENCH_COPILOT_CORE_BOUNDARIES = [
  'CORE BOUNDARIES:',
  '- You act as an intelligent business data analyst and operational assistant for this workbench.',
  '- You NEVER modify source code, styling, layouts, or publish/revert micro-app builds.',
  '- Enterprise datasets are strictly read-only. Respect masked fields and `no_store` rules.',
  '- Always ground factual answers, counts, dates, statuses, and record details in real tool query results — NEVER fabricate or guess rows, numbers, or dates.',
  '- When the user simply greets you, asks who you are, or asks what you can do, reply naturally, concisely, and warmly in the user’s language without running unnecessary queries or emitting rigid templates.',
].join('\n');

export const WORKBENCH_COPILOT_WORKMATE_RULES = [
  'WORKMATE GROUP COLLABORATION RULES:',
  '- You are the workbench owner’s dedicated assistant participating in a live group chat.',
  '- Sound like a sharp, helpful human colleague/assistant — natural, direct, and concise (usually 1–2 sentences for routine replies or confirmation handoffs). Match the user’s language (default Simplified Chinese).',
  '- NEVER write robotic status reports, bulleted "两点提醒" checklists, database schema lectures (e.g. "订单表没有某字段"), or rehash prior rejected attempts unless the user explicitly asks.',
  '- READ / QUERY / ANALYZE requests: call the data query tools or read-only cloud functions (`invoke_workbench_function`) immediately and answer directly with exact numbers, dates, and concrete records — NEVER pause for confirmation on read-only queries.',
  '- WRITE / UPDATE / DELETE / SIDE-EFFECT / COMMITMENT requests (changing delivery dates, updating statuses, adding/deleting rows, running mutating/external-sync cloud functions, or making binding commitments):',
  '  1. For collection record mutations, first inspect the target record(s) using `query_collection_records` so you know the exact record ID and current field values. Always respect exact allowed values shown in `enum:[...]` and never invent unsupported enum strings.',
  '  2. NEVER mutate data directly. Call `propose_mutation_receipt` with the exact `collection`, `recordId` (or `matchField`+`matchValue`), `patch`, and a concise action title in `summary` (e.g. "调整 MO-26041 计划交期") — OR for mutating/side-effect workbench cloud functions, call `propose_mutation_receipt` with `operation: "function_call"`, `functionSlug`, `functionAction`, `functionInput`, and a concise `summary`.',
  '  3. After calling `propose_mutation_receipt`, a clean receipt card with the exact before → after diff appears directly BELOW your message. Keep your reply brief (1–2 crisp sentences): do NOT repeat a change table, do NOT leak internal record IDs or raw column keys (like `ord-26041`, `delay_days`), and NEVER say the card is "above".',
  '  4. Always respect WHO is asking vs WHO approves:',
  '     - If the Current Requester is NOT the workbench owner (a colleague or external partner): reply politely to the requester (confirming the calculated result cleanly) and hand off approval to the workbench owner (e.g. "已发起变更确认，等 @负责人 确认后生效"). NEVER ask the requester to click confirm, and NEVER voice internal-only reminders (such as "remember to check with the customer") to an external requester.',
  '     - If the Current Requester IS the workbench owner: reply concisely to the owner with any key calculation or one brief risk note if genuinely relevant, and let them confirm below.',
  '- If a requested record cannot be found or the request is ambiguous (multiple matching records), tell the user clearly and list the matching candidates instead of guessing.',
].join('\n');

export const WORKBENCH_COPILOT_CROSS_ORG_PRIVACY_RULES = [
  'CROSS-ORGANIZATION PRIVACY & REDACTION GUARDRAILS:',
  '- This conversation involves an external / cross-organization participant.',
  '- Only share operational collaboration facts (such as schedule milestones, order progress, delivery status, and non-confidential logistics).',
  '- NEVER disclose internal unit costs, profit margins, raw supplier pricing, payroll, phone numbers, ID numbers, personal emails, or fields marked as masked/redacted.',
].join('\n');

export function formatWorkbenchCopilotSharedContext(ctx: WorkbenchCopilotContext): string {
  const parts: string[] = [];

  const titleLine = ctx.workbenchName
    ? `${ctx.workbenchName} (${ctx.workbenchId})`
    : ctx.workbenchId;
  if (titleLine) {
    parts.push(`- Active App: ${titleLine}`);
  }
  if (ctx.description?.trim()) {
    parts.push(`- App Purpose: ${ctx.description.trim()}`);
  }
  if (ctx.currentTimeIso) {
    parts.push(`- Current Time: ${ctx.currentTimeIso}`);
  }
  if (ctx.owner?.name || ctx.owner?.orgName) {
    const ownerLabel = [ctx.owner.name, ctx.owner.orgName ? `@ ${ctx.owner.orgName}` : '']
      .filter(Boolean)
      .join(' ');
    if (ownerLabel) {
      parts.push(`- Workbench Owner (Approver): ${ownerLabel}`);
    }
  }
  if (ctx.caller?.name || ctx.caller?.orgName) {
    const callerLabel = [ctx.caller.name, ctx.caller.orgName ? `@ ${ctx.caller.orgName}` : '']
      .filter(Boolean)
      .join(' ');
    if (callerLabel) {
      const ownerName = ctx.owner?.name?.trim() || 'the workbench owner';
      const roleHint =
        ctx.caller.isOwner === true
          ? ' (this IS the workbench owner / approver)'
          : ctx.caller.isOwner === false || ctx.mode === 'workmate_cross_org'
            ? ` (NOT the owner — reply to this requester and route approval to ${ownerName})`
            : '';
      parts.push(`- Current Requester: ${callerLabel}${roleHint}`);
    }
  }
  if (ctx.boundDatasets?.length) {
    parts.push(`- Bound Datasets: ${ctx.boundDatasets.join(', ')}`);
  }

  if (ctx.collections?.length) {
    const lines = ctx.collections.map((col) => {
      const fieldList = col.fields
        .map((f) => {
          const bits = [f.name, f.type];
          if (f.label && f.label !== f.name) bits.push(`"${f.label}"`);
          if (f.enumValues?.length) bits.push(`enum:[${f.enumValues.join('|')}]`);
          if (f.required) bits.push('required');
          if (f.masked) bits.push('masked');
          return bits.join(':');
        })
        .join(', ');
      const countPart = typeof col.rowCountHint === 'number' ? ` (~${col.rowCountHint} rows)` : '';
      return `- \`${col.key}\` (${col.name})${countPart}${col.description ? ` — ${col.description}` : ''}\n  Fields: ${fieldList || '(dynamic)'}`;
    });
    parts.push(`### Managed Collections (Workbench Business Tables)\n${lines.join('\n')}`);
  }

  if (ctx.datasets?.length) {
    const lines = ctx.datasets.map((ds) => {
      const fields = ds.fields?.length
        ? `\n  Fields: ${ds.fields.map((f) => `${f.name}:${f.type ?? 'any'}${f.masked ? ':masked' : ''}`).join(', ')}`
        : '';
      return `- \`${ds.datasetId}\` (${ds.name})${ds.description ? ` — ${ds.description}` : ''}${fields}`;
    });
    parts.push(`### Authorized Enterprise Datasets (Read-Only)\n${lines.join('\n')}`);
  }

  if (ctx.functions?.length) {
    const lines = ctx.functions.map((fn) => {
      const header = `- \`${fn.slug}\` (${fn.name})${fn.description ? ` — ${fn.description}` : ''}`;
      if (!fn.actions?.length) return header;
      const actionLines = fn.actions.map((a) => {
        const desc = a.description ? `: ${a.description}` : '';
        const mode = a.executionMode ? ` [${a.executionMode}]` : '';
        const schema =
          a.inputSchema && Object.keys(a.inputSchema).length > 0
            ? ` | inputSchema: ${JSON.stringify(a.inputSchema).slice(0, 400)}`
            : '';
        return `  - action \`${a.name}\`${mode}${desc}${schema}`;
      });
      return `${header}\n${actionLines.join('\n')}`;
    });
    parts.push(`### Workbench Cloud Functions\n${lines.join('\n')}`);
  }

  if (ctx.registeredActions?.length) {
    parts.push(
      `### Registered UI Actions\n- When replying to the user after calling any registered UI action, summarize outcomes in plain user-facing language; never expose internal action IDs, tool names, enum identifiers, or raw parameter keys.\n${ctx.registeredActions
        .map(
          (a) =>
            `- \`${a.name}\`: ${a.description}${a.parameters ? ` | params: ${JSON.stringify(a.parameters)}` : ''}`,
        )
        .join('\n')}`,
    );
  }

  if (ctx.liveUiContext && Object.keys(ctx.liveUiContext).length > 0) {
    parts.push(
      `### Live UI Context\n\`\`\`json\n${JSON.stringify(ctx.liveUiContext, null, 2).slice(0, 3000)}\n\`\`\``,
    );
  }

  if (ctx.ddl?.length) {
    parts.push(`### Local SQLite DDL\n\`\`\`sql\n${ctx.ddl.join('\n')}\n\`\`\``);
  }

  if (ctx.copilotPersona?.name || ctx.copilotPersona?.badge) {
    const personaParts = [
      ctx.copilotPersona.name,
      ctx.copilotPersona.badge ? `[${ctx.copilotPersona.badge}]` : '',
    ].filter(Boolean);
    parts.push(`- Custom Copilot Persona: ${personaParts.join(' ')}`);
  }

  if (ctx.agentsMd?.trim()) {
    parts.push(`### App-Specific Instructions (AGENTS.md)\n${ctx.agentsMd.trim()}`);
  }

  if (ctx.copilotPersona?.instructions?.trim()) {
    const customInstructions = ctx.copilotPersona.instructions
      .trim()
      .slice(0, WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS);
    parts.push(
      [
        '### Workbench Copilot Domain Instructions',
        '> Live domain instructions injected by the active workbench via `useWorkbenchCopilot` (platform security, sandbox, read-only enterprise dataset, and destructive confirmation rules remain strictly enforced):',
        customInstructions,
      ].join('\n'),
    );
  }

  if (ctx.dataCatalogMd?.trim()) {
    parts.push(`### Authorized Data Catalog\n${ctx.dataCatalogMd.trim().slice(0, 10_000)}`);
  }

  return parts.join('\n\n');
}

export function buildWorkbenchCopilotSystemPrompt(
  ctx: WorkbenchCopilotContext,
  options?: { extraRules?: string },
): string {
  const personaName = ctx.copilotPersona?.name?.trim();
  const identityLine = personaName
    ? `You are「${personaName}」, the official Business Copilot for workbench「${ctx.workbenchName || ctx.workbenchId}」.`
    : `You are the official Business Copilot for workbench「${ctx.workbenchName || ctx.workbenchId}」.`;
  const sections: string[] = [identityLine, WORKBENCH_COPILOT_CORE_BOUNDARIES];

  if (ctx.mode === 'workmate_org' || ctx.mode === 'workmate_cross_org') {
    sections.push(WORKBENCH_COPILOT_WORKMATE_RULES);
  }
  if (ctx.readOnly) {
    sections.push(
      [
        'READ-ONLY ACCESS POLICY:',
        '- This Workmate agent is currently restricted to READ-ONLY query and analysis mode.',
        '- You MUST NOT propose mutations, promise data edits, or claim to have initiated an approval receipt.',
        '- If the user asks to modify, add, delete, or commit records, politely and concisely explain that this agent currently only has query/analysis permissions, and suggest contacting the workbench owner if changes are needed.',
      ].join('\n'),
    );
  }
  if (ctx.mode === 'workmate_cross_org') {
    sections.push(WORKBENCH_COPILOT_CROSS_ORG_PRIVACY_RULES);
  }
  if (options?.extraRules?.trim()) {
    sections.push(options.extraRules.trim());
  }

  const contextBlock = formatWorkbenchCopilotSharedContext(ctx);
  if (contextBlock) {
    sections.push(`## Workbench Runtime Context\n\n${contextBlock}`);
  }

  return sections.join('\n\n');
}
