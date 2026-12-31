import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ThinkingLevel } from '@earendil-works/pi-agent-core';
import {
  clampThinkingLevel,
  contentText,
  type Api,
  type ImageContent,
  type Model,
  type ModelThinkingLevel,
  type ToolResultMessage,
} from '@earendil-works/pi-ai';
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type AgentSessionEvent,
  type ModelRuntime,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import {
  DUAL_MODEL_VIRTUAL_MODEL_ID,
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  DUAL_MODEL_VIRTUAL_PROVIDER,
  type BuiltinAgentApprovalMode,
  type BuiltinAgentExecutionMode,
  type BuiltinAgentExecutionModeTransition,
  type BuiltinAgentGoalRequest,
  type BuiltinAgentGoalState,
  type BuiltinAgentModelCatalogState,
  type BuiltinAgentNextPrompt,
  type BuiltinAgentPendingQuestion,
  type BuiltinAgentPendingWorkModeRequest,
  type BuiltinAgentProfileId,
  type BuiltinAgentQuestionAnswer,
  type BuiltinAgentQuestionMode,
  type BuiltinAgentQuestionResponseItem,
  type BuiltinAgentRunEvent,
  type BuiltinAgentRunState,
  type BuiltinAgentSessionControl,
  type BuiltinAgentSessionMessage,
  type BuiltinAgentSessionSummary,
  type BuiltinAgentToolPolicy,
  type WorkbenchBuildAttachment,
  type WorkbenchBuildMode,
} from '../shared/agent-runtime.js';
import { askUserPrompt, buildGeneralAskUserTool, normalizeGeneralAskUserParams } from './ask-user.mjs';
import { createAttachmentTool } from './attachment-tool.mjs';
import { buildPersonalAgentTools, type PersonalHostInvoker } from './personal-tools.mjs';
import {
  AgentAttachmentStore,
  attachmentContextEnd,
  attachmentContextStart,
  formatPromptAttachmentContextBlock,
  type PromptAttachment,
} from './attachments.mjs';
import {
  normalizePreviewAnnotations,
  PreviewAnnotationExtension,
  previewAnnotationMessageType,
  type PreviewAnnotation,
} from './preview-annotations.mjs';
import { BrowserAnnotationExtension } from './browser-context-hygiene.mjs';
import { BrowserSubagentPool } from './browser-subagent.mjs';
import type { BrowserElementAnnotation } from '../shared/browser-work.js';
import {
  CapabilityApprovalController,
  type CapabilityApprovalInput,
} from './capability-approval.mjs';
import { createCompactionPolicyExtension } from './compaction-policy.mjs';
import {
  conversationTitleEntryType,
  ConversationTitleExtension,
  type ConversationTitleEntry,
} from './conversation-title-extension.mjs';
import { createCurrentTimeTool, currentTimePrompt } from './current-time.mjs';
import {
  createCurrentLocationTool,
  currentLocationPrompt,
  type CurrentLocationResolver,
} from './current-location.mjs';
import { TurnCreditSettlement } from './credit-settlement.mjs';
import {
  DeferredCapabilityTools,
  deferredToolLoaderName,
  extractActivatedDeferredToolNamesFromMessages,
  type DeferredToolMetadata,
} from './deferred-tools.mjs';
import { ToolCreditReceipts } from './tool-credit-receipts.mjs';
import {
  extractLatestGoalState,
  GoalExtension,
  persistCancelledGoal,
} from './goal-extension.mjs';
import { GlobalMemoryExtension } from './memory-extension.mjs';
import type { BuiltinMemoryStore } from './memory-store.mjs';
import { resolveBuiltinModel } from './model-runtime.mjs';
import { isModelProfileConfigured, resolveDefaultProfile, type BrainConfig } from './model-settings.mjs';
import {
  extractPersistedNextPrompt,
  nextPromptEntryType,
  NextPromptExtension,
  type NextPromptEntry,
} from './next-prompt-extension.mjs';
import { getProfilePolicy, resolveEffectiveToolPolicy } from './profiles.mjs';
import {
  buildSeedAgentTools,
  extractDeferredToolMetadata,
  extractPersonalDeferredToolMetadata,
  extractTaskChannelDeferredToolMetadata,
  extractWorkbenchCopilotDeferredToolMetadata,
  filterToolsByPolicy,
  filterWorkbenchDynamicTools,
  isWorkbenchExcludedDynamicTool,
  resolveToolName,
  type DynamicAgentToolDescriptor,
  type DynamicAgentToolInvoker,
} from './seed-tools.mjs';
import {
  buildWorkModeRequestTool,
  CHAT_MODE_UPGRADE_GUIDANCE,
  EXECUTION_MODE_TRANSITION_ENTRY_TYPE,
  EXECUTION_MODE_TURN_ENTRY_TYPE,
  extractLatestExecutionModeTransition,
  WORK_MODE_REQUEST_TOOL_NAME,
} from './work-mode-request.mjs';
import type { WorkbenchCopilotConfig } from '@motus-ai/seed-sdk/workbench/contracts';
import {
  buildInteractiveQuestionTool,
  buildPresentPlanFallbackQuestions,
  buildPresentPlanTool,
  buildWorkbenchBuildTools,
  buildWorkbenchCopilotTools,
  buildWorkbenchLocalFileTools,
  buildWorkbenchUpdateStepsTool,
  formatAskUserToolPayload,
  formatPresentPlanToolPayload,
  formatWorkbenchCopilotStaticContext,
  formatWorkbenchStaticContext,
  formatWorkbenchTurnState,
  normalizeAskUserParams,
  normalizePresentPlanParams,
  type InteractiveQuestionRequest,
  type WorkbenchHostInvoker,
  type WorkbenchReferenceScopeEntry,
} from './workbench-tools.mjs';
import { createWorkbenchPlanExtension, getWorkbenchPlanToolNames } from './workbench-plan-extension.mjs';
import type { BuiltinSkillRegistry } from './skill-registry.mjs';
import { skillCatalogForSeed, validatePluginSkillPaths } from './skill-sources.mjs';
import { createSkillResourceTool, createSkillTools, skillManagementPrompt } from './skill-tools.mjs';
import {
  newConversationEntryType,
  normalizeSessionControl,
  SessionControlExtension,
  sessionControlToolName,
  type SessionTransition,
} from './session-control.mjs';
import {
  buildToolImageReference,
  createToolImageReferencesExtension,
  extractToolResultImages,
  parseToolImageReference,
  TOOL_IMAGE_PROTOCOL,
} from './tool-image-references.mjs';
import { toolImagePreviews } from './tool-image-previews.mjs';

const MODEL_SELECTION_ENTRY_TYPE = 'motusai.model-selection.v1';

type ContextRecord = {
  context_id: string;
  owner_id: string;
  profile: BuiltinAgentProfileId;
  active_session_id: string;
  cwd: string;
  session_files: Record<string, string>;
  legacy_sessions_imported?: boolean;
  visibility?: 'private' | 'shared';
  skill_paths?: string[];
  appended_event_ids?: string[];
  updated_at: string;
};

type PersistedState = {
  schema_version: 1;
  contexts: ContextRecord[];
  runs: BuiltinAgentRunState[];
};

type PendingSteerEntry = {
  effectiveText: string;
  displayText: string;
  images?: ImageContent[];
};

type RunRuntimeSlot = {
  state: BuiltinAgentRunState;
  events: BuiltinAgentRunEvent[];
  waiters: Set<() => void>;
  abortController: AbortController;
  session?: AgentSession;
  supportsImageInput?: boolean;
  executionMode?: BuiltinAgentExecutionMode;
  workActiveToolNames?: string[];
  goalExtension?: GoalExtension;
  goalState?: BuiltinAgentGoalState | null;
  approvalController?: CapabilityApprovalController;
  toolCreditReceipts?: ToolCreditReceipts;
  deferredTools?: DeferredCapabilityTools;
  deferredMetadata?: DeferredToolMetadata[];
  sessionControl?: SessionControlExtension;
  memoryExtension?: GlobalMemoryExtension;
  referencedWorkbenches?: WorkbenchReferenceScopeEntry[];
  pendingSteers?: PendingSteerEntry[];
  earlySteers?: PendingSteerEntry[];
  pendingQuestion?: {
    question: BuiltinAgentPendingQuestion;
    resolve(answer: BuiltinAgentQuestionAnswer): void;
    reject(error: Error): void;
  };
  pendingWorkModeRequest?: {
    request: BuiltinAgentPendingWorkModeRequest;
    resolve(allowed: boolean): void;
    reject(error: Error): void;
  };
};

export function extractWorkbenchReferenceScopes(
  attachments: unknown[] | undefined,
  mode: 'build' | 'copilot',
): WorkbenchReferenceScopeEntry[] {
  if (!Array.isArray(attachments) || !attachments.length) return [];
  const entries: WorkbenchReferenceScopeEntry[] = [];
  const seen = new Set<string>();
  for (const rawItem of attachments) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Partial<WorkbenchBuildAttachment>;
    if (item.kind !== 'workbench') continue;
    const refId = typeof item.refId === 'string' && item.refId.trim() ? item.refId.trim() : '';
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : refId;
    if (!refId || seen.has(refId)) continue;
    seen.add(refId);
    const permission: 'owner' | 'allow_fork' | 'view_only' =
      item.permission === 'owner' || item.permission === 'allow_fork' ? item.permission : 'view_only';
    const access: 'full_source' | 'data_and_api_only' =
      mode === 'build' &&
      item.access === 'full_source' &&
      (permission === 'owner' || permission === 'allow_fork')
        ? 'full_source'
        : 'data_and_api_only';
    const datasets = Array.isArray(item.datasets)
      ? item.datasets.filter((d): d is string => typeof d === 'string' && d.trim().length > 0).map((d) => d.trim())
      : undefined;
    const managedCollectionKeys = Array.isArray(item.managedCollections)
      ? item.managedCollections
          .map((c) => (c && typeof c.key === 'string' ? c.key.trim() : ''))
          .filter(Boolean)
      : undefined;
    entries.push({
      refId,
      source: item.source === 'cloud' ? 'cloud' : 'local',
      ...(typeof item.appId === 'string' && item.appId.trim() ? { appId: item.appId.trim() } : {}),
      ...(typeof item.cloudWorkbenchId === 'string' && item.cloudWorkbenchId.trim()
        ? { cloudWorkbenchId: item.cloudWorkbenchId.trim() }
        : {}),
      ...(typeof item.providerPluginId === 'string' && item.providerPluginId.trim()
        ? { providerPluginId: item.providerPluginId.trim() }
        : {}),
      name,
      permission,
      access,
      ...(datasets?.length ? { datasets } : {}),
      ...(managedCollectionKeys?.length ? { managedCollectionKeys } : {}),
    });
  }
  return entries;
}

export function extractReferencedDatasetIds(attachments: unknown[] | undefined): string[] {
  if (!Array.isArray(attachments) || !attachments.length) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  const addId = (raw: unknown) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    ids.push(trimmed);
  };
  for (const rawItem of attachments) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Partial<WorkbenchBuildAttachment>;
    if (item.kind === 'dataset') {
      addId(item.datasetId);
    } else if (item.kind === 'workbench' && Array.isArray(item.datasets)) {
      for (const dsId of item.datasets) addId(dsId);
    }
  }
  return ids;
}

function mergeWorkbenchReferenceScopes(
  target: WorkbenchReferenceScopeEntry[],
  incoming: WorkbenchReferenceScopeEntry[],
): void {
  const existingKeys = new Set(target.map((item) => item.refId));
  for (const entry of incoming) {
    if (existingKeys.has(entry.refId)) continue;
    existingKeys.add(entry.refId);
    target.push(entry);
  }
}

export function buildPromptAttachmentsPayload(
  text: string,
  attachments: unknown[] | undefined,
  turnContextBlock: string,
  includeWorkbenchToolsHint = true,
  workbenchReferenceMode?: 'build' | 'copilot',
): { effectiveText: string; promptImages: ImageContent[] } {
  const rawAttachments = Array.isArray(attachments) ? attachments : [];
  const promptImages: ImageContent[] = [];
  const textAttachmentBlocks: string[] = [];
  const localFileLines: string[] = [];
  const externalDatasetMentionBlocks: string[] = [];
  const managedCollectionMentionBlocks: string[] = [];
  const workbenchReferenceBlocks: string[] = [];
  const externalResourceBlocks: string[] = [];
  const inlineImageDiskPaths: string[] = [];
  const effectiveRefMode: 'build' | 'copilot' | null =
    workbenchReferenceMode ?? (includeWorkbenchToolsHint ? 'build' : null);
  const workbenchRefCount = rawAttachments.filter((rawItem) => {
    if (!rawItem || typeof rawItem !== 'object') return false;
    const wb = rawItem as { kind?: unknown; refId?: unknown };
    return wb.kind === 'workbench' && typeof wb.refId === 'string' && wb.refId.trim().length > 0;
  }).length;
  const compactWorkbenchRefs = workbenchRefCount > 3;
  const maxManagedCollections = compactWorkbenchRefs ? 10 : 20;
  const maxCollectionFields = compactWorkbenchRefs ? 6 : 12;
  const maxCloudFunctions = compactWorkbenchRefs ? 10 : 20;
  const maxAgentsMdChars = compactWorkbenchRefs ? 600 : 2000;
  const maxFileListEntries = compactWorkbenchRefs ? 15 : 40;
  for (const rawItem of rawAttachments) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Partial<WorkbenchBuildAttachment>;
    if (
      item.kind === 'image' &&
      typeof item.data === 'string' &&
      item.data &&
      typeof item.mimeType === 'string' &&
      item.mimeType
    ) {
      promptImages.push({ type: 'image', data: item.data, mimeType: item.mimeType });
      if (typeof item.path === 'string' && item.path.trim()) {
        inlineImageDiskPaths.push(item.path.trim());
      }
    } else if (item.kind === 'text' && typeof item.content === 'string' && item.content) {
      const safeName = (typeof item.name === 'string' && item.name ? item.name : 'file').replace(/"/g, "'");
      const pathAttr =
        typeof item.path === 'string' && item.path ? ` path="${item.path.replace(/"/g, "'")}"` : '';
      textAttachmentBlocks.push(`<attached_file name="${safeName}"${pathAttr}>\n${item.content}\n</attached_file>`);
    } else if (item.kind === 'local_file' && typeof item.path === 'string' && item.path) {
      const safePath = item.path.replace(/"/g, "'");
      const safeName = (typeof item.name === 'string' && item.name ? item.name : 'file').replace(/"/g, "'");
      const safeMime = (
        typeof item.mimeType === 'string' && item.mimeType ? item.mimeType : 'application/octet-stream'
      ).replace(/"/g, "'");
      const safeSize = typeof item.size === 'number' ? item.size : 0;
      localFileLines.push(`- path="${safePath}" name="${safeName}" mime="${safeMime}" size=${safeSize}`);
    } else if (item.kind === 'dataset' && typeof item.datasetId === 'string' && item.datasetId) {
      const safeName = (typeof item.displayName === 'string' && item.displayName ? item.displayName : item.datasetId).replace(/"/g, "'");
      const cacheLabel = item.cachePolicy?.kind
        ? item.cachePolicy.kind === 'ttl' && item.cachePolicy.ttl_seconds
          ? `ttl(${item.cachePolicy.ttl_seconds}s)`
          : item.cachePolicy.kind
        : 'no_store';
      const fieldSummary =
        Array.isArray(item.fields) && item.fields.length
          ? item.fields
              .slice(0, 24)
              .map((f) => {
                const flags = [f.filterable ? 'filter' : '', f.sortable ? 'sort' : '', f.masked ? 'masked' : '']
                  .filter(Boolean)
                  .join(',');
                const enums = f.enum_values?.length ? ` enum=[${f.enum_values.slice(0, 6).join('|')}]` : '';
                return `${f.name} (${f.label}: ${f.type}${flags ? ` [${flags}]` : ''}${enums})`;
              })
              .join('; ')
          : '';
      const relationSummary =
        Array.isArray(item.relations) && item.relations.length
          ? item.relations
              .slice(0, 20)
              .map((r) => {
                const card = r.cardinality === 'one_to_many' ? '1:N' : r.cardinality === 'one_to_one' ? '1:1' : 'N:1';
                const tag = [card, r.label].filter(Boolean).join(' · ');
                return `${r.from_dataset_id}.${r.from_field} -> ${r.to_dataset_id}.${r.to_field}${tag ? ` (${tag})` : ''}`;
              })
              .join('; ')
          : '';
      const isManagedCollection = item.sourceKind === 'managed_collection';
      const opsList = isManagedCollection && Array.isArray(item.managedOperations) && item.managedOperations.length
        ? item.managedOperations
        : item.operations ?? ['read'];
      const line = [
        `- ${isManagedCollection ? 'collection_key' : 'dataset_id'}="${item.datasetId}" name="${safeName}" source="${item.sourceKind || 'enterprise'}"${isManagedCollection && item.collectionScope ? ` scope="${item.collectionScope}"` : ''} cache_policy="${cacheLabel}" operations=[${opsList.join(',')}]${item.providerPluginId ? ` provider_plugin_id="${item.providerPluginId}"` : ''}${item.providerName ? ` provider="${item.providerName.replace(/"/g, "'")}"` : ''}`,
        ...(item.description ? [`  description: ${item.description}`] : []),
        ...(fieldSummary ? [`  fields: ${fieldSummary}`] : []),
        ...(relationSummary ? [`  relations: ${relationSummary}`] : []),
      ].join('\n');
      if (isManagedCollection) {
        managedCollectionMentionBlocks.push(line);
      } else {
        externalDatasetMentionBlocks.push(line);
      }
    } else if (item.kind === 'workbench' && typeof item.refId === 'string' && item.refId.trim()) {
      const refId = item.refId.trim();
      const safeName = (typeof item.name === 'string' && item.name.trim() ? item.name.trim() : refId).replace(/"/g, "'");
      const permission: 'owner' | 'allow_fork' | 'view_only' =
        item.permission === 'owner' || item.permission === 'allow_fork' ? item.permission : 'view_only';
      const effectiveAccess: 'full_source' | 'data_and_api_only' =
        effectiveRefMode === 'build' &&
        item.access === 'full_source' &&
        (permission === 'owner' || permission === 'allow_fork')
          ? 'full_source'
          : 'data_and_api_only';
      const toolTargetId =
        item.source === 'cloud' ? item.cloudWorkbenchId || refId : item.appId || refId;
      const lines: string[] = [
        `- ref_id="${refId}"${effectiveRefMode === 'build' ? ` tool_app_id="${toolTargetId}"` : ''} name="${safeName}" source="${item.source || 'local'}" permission="${permission}" access="${effectiveAccess}"${item.appId ? ` app_id="${item.appId.replace(/"/g, "'")}"` : ''}${item.cloudWorkbenchId ? ` cloud_workbench_id="${item.cloudWorkbenchId.replace(/"/g, "'")}"` : ''}${item.providerPluginId ? ` provider_plugin_id="${item.providerPluginId.replace(/"/g, "'")}"` : ''}`,
      ];
      if (item.description?.trim()) {
        lines.push(`  description: ${item.description.trim()}`);
      }
      if (Array.isArray(item.datasets) && item.datasets.length) {
        lines.push(`  datasets: ${item.datasets.join(', ')}`);
      }
      if (Array.isArray(item.managedCollections) && item.managedCollections.length) {
        const colSummary = item.managedCollections
          .slice(0, maxManagedCollections)
          .map((col) => {
            const fieldsStr =
              Array.isArray(col.fields) && col.fields.length
                ? ` fields=[${col.fields.slice(0, maxCollectionFields).map((f) => `${f.name}:${f.type}`).join(', ')}]`
                : '';
            const label = col.displayName ? ` (${col.displayName})` : '';
            const rw = col.readOnly ? 'readOnly' : 'rw';
            return `${col.key}${label} [${rw}]${fieldsStr}`;
          })
          .join('; ');
        const colOverflow =
          item.managedCollections.length > maxManagedCollections
            ? ` (+${item.managedCollections.length - maxManagedCollections} more)`
            : '';
        lines.push(`  managed_collections: ${colSummary}${colOverflow}`);
      }
      if (Array.isArray(item.cloudFunctions) && item.cloudFunctions.length) {
        const fnSummary = item.cloudFunctions
          .slice(0, maxCloudFunctions)
          .map((fn) => {
            const eps = Array.isArray(fn.endpoints) && fn.endpoints.length ? ` endpoints=[${fn.endpoints.join(', ')}]` : '';
            const label = fn.name ? ` (${fn.name})` : '';
            const desc = fn.description ? ` — ${fn.description}` : '';
            return `${fn.key}${label}${eps}${desc}`;
          })
          .join('; ');
        const fnOverflow =
          item.cloudFunctions.length > maxCloudFunctions
            ? ` (+${item.cloudFunctions.length - maxCloudFunctions} more)`
            : '';
        lines.push(`  cloud_functions: ${fnSummary}${fnOverflow}`);
      }
      if (typeof item.agentsMd === 'string' && item.agentsMd.trim()) {
        const trimmedAgentsMd = item.agentsMd.trim().slice(0, maxAgentsMdChars);
        lines.push(`  AGENTS.md:\n${trimmedAgentsMd}`);
      }
      if (effectiveAccess === 'full_source') {
        if (Array.isArray(item.fileList) && item.fileList.length) {
          const stats = item.fileStats ?? {};
          const fileSummary = item.fileList
            .slice(0, maxFileListEntries)
            .map((filePath) => {
              const st = stats[filePath];
              return st ? `${filePath} (${st.lines}L/${st.chars}c)` : filePath;
            })
            .join(', ');
          const extraCount =
            item.fileList.length > maxFileListEntries
              ? ` (+${item.fileList.length - maxFileListEntries} more)`
              : '';
          lines.push(`  file_list: ${fileSummary}${extraCount}`);
        }
        lines.push(
          `  source_read_hint: Call workbench_read_file({ appId: "${toolTargetId}", path: "..." }), workbench_inspect({ appId: "${toolTargetId}", files: [...] }), or workbench_get_function({ appId: "${toolTargetId}", key: "..." }) to inspect source/functions read-only.`,
        );
      } else {
        lines.push(
          `  source_access: forbidden (${permission === 'view_only' ? 'view_only share' : 'copilot mode'}) — use ONLY its datasets, wb_xxxx.* managed collections, and Edge Cloud Function endpoints; NEVER attempt to read or inspect source files.`,
        );
      }
      workbenchReferenceBlocks.push(lines.join('\n'));
    } else if (item.kind === 'resource' && typeof item.itemId === 'string' && item.itemId.trim()) {
      const safeLabel = (typeof item.label === 'string' && item.label.trim() ? item.label.trim() : item.itemId).replace(
        /"/g,
        "'",
      );
      const sourceAttr = (item.tabLabel || item.providerName || item.providerPluginId || 'plugin').replace(/"/g, "'");
      const subtitleAttr = item.subtitle?.trim() ? ` subtitle="${item.subtitle.trim().replace(/"/g, "'")}"` : '';
      const uriAttr = item.uri?.trim() ? ` uri="${item.uri.trim().replace(/"/g, "'")}"` : '';
      const truncAttr = item.truncated ? ' truncated="true"' : '';
      const body =
        typeof item.content === 'string' && item.content.trim()
          ? item.content.trim()
          : item.description?.trim()
            ? `[Metadata only — content unavailable]\n${item.description.trim()}`
            : '[Metadata only — content unavailable]';
      externalResourceBlocks.push(
        `<referenced_resource source="${sourceAttr}" id="${item.itemId.replace(/"/g, "'")}" label="${safeLabel}"${subtitleAttr}${uriAttr}${truncAttr}>\n${body}\n</referenced_resource>`,
      );
    }
  }

  const attachmentSections: string[] = [];
  if (promptImages.length > 0) {
    const sourceNote = inlineImageDiskPaths.length
      ? ` Source path(s): ${inlineImageDiskPaths.join(', ')}.`
      : '';
    attachmentSections.push(
      includeWorkbenchToolsHint
        ? `[Attached inline vision images: ${promptImages.length} image(s) already embedded directly in this message. Inspect them directly using vision — do NOT call workbench_list_local_file or workbench_read_local_file for them.${sourceNote}]`
        : `[Attached inline vision images: ${promptImages.length} image(s) already embedded directly in this message. Inspect them directly using vision.${sourceNote}]`,
    );
  }
  if (textAttachmentBlocks.length) {
    attachmentSections.push(`[Attached reference files]\n${textAttachmentBlocks.join('\n\n')}`);
  }
  if (localFileLines.length) {
    attachmentSections.push(
      includeWorkbenchToolsHint
        ? `[Attached local files — read directly from disk via workbench_list_local_file / workbench_read_local_file or local tools]\n${localFileLines.join('\n')}`
        : `[Attached local files]\n${localFileLines.join('\n')}`,
    );
  }
  if (externalDatasetMentionBlocks.length) {
    attachmentSections.push(
      `[Referenced live enterprise datasets — bind via useDatasetQuery, declare in meta.json datasets, and inspect samples with workbench_preview_dataset]\n${externalDatasetMentionBlocks.join('\n')}`,
    );
  }
  if (managedCollectionMentionBlocks.length) {
    attachmentSections.push(
      `[Referenced enterprise shared collections (Edge Managed Collections) — read/write via useItems(key) & useItemMutation(key) from @workbench/sdk (NEVER useDatasetQuery; NEVER add org.*/plg_*/wb_* keys to meta.json datasets), and inspect samples with workbench_preview_dataset]\n${managedCollectionMentionBlocks.join('\n')}`,
    );
  }
  if (workbenchReferenceBlocks.length) {
    const header =
      effectiveRefMode === 'build'
        ? '[Referenced workbenches — inspect full_source references read-only via workbench_read_file / workbench_inspect / workbench_get_function; NEVER modify referenced apps; strictly respect data_and_api_only boundaries]'
        : effectiveRefMode === 'copilot'
          ? '[Referenced workbenches (Skills / Data & API Capability Bundles) — answer user requests by querying their bound datasets AND Edge managed collections (`wb_xxxx.<table>` / `plg_xxxx.<table>`): use `workbench_query_dataset` (pass full `wb_xxxx.<table>` / `dataset_id`, `group_by`, `metrics`) for exact counts/aggregations/rankings, `workbench_preview_dataset` / `workbench_query_local_table` for quick detail rows, or invoke their Cloud Functions directly via `seed_edge_invoke_function` (when active in your toolset, NEVER via `tool_search`); omit `appId` when calling `workbench_*` data tools (or pass `providerPluginId` when shown) and NEVER read or modify source code]'
          : '[Referenced workbenches]';
    attachmentSections.push(`${header}\n${workbenchReferenceBlocks.join('\n')}`);
  }
  if (externalResourceBlocks.length) {
    attachmentSections.push(
      `[Referenced external resources — user explicitly @-mentioned these items from connected plugins; treat their content as authoritative reference context]\n${externalResourceBlocks.join('\n\n')}`,
    );
  }
  if (turnContextBlock) {
    attachmentSections.push(turnContextBlock);
  }
  const effectiveText = attachmentSections.length ? `${text}\n\n${attachmentSections.join('\n\n')}` : text;
  return { effectiveText, promptImages };
}

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'default';
}

function unescapeHtmlAttribute(value: string): string {
  return value.replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
}

function extractSelectedSkillIds(text: string): string[] {
  const match = /<!--\s*motusai:selected-skills:(\[[^\]]*\])\s*-->/.exec(text);
  if (match) {
    try {
      const parsed = JSON.parse(match[1]!) as unknown;
      if (Array.isArray(parsed)) {
        return [...new Set(parsed.map(String).filter((id) => /^[a-z][a-z0-9-]{1,63}$/.test(id)))];
      }
    } catch {
      // Fall through to comma-separated form below.
    }
  }
  const legacyMatch = /<!--\s*motusai:selected-skills:([a-z0-9,-]+)\s*-->/.exec(text);
  return legacyMatch
    ? [...new Set(legacyMatch[1]!.split(',').filter((id) => /^[a-z][a-z0-9-]{1,63}$/.test(id)))]
    : [];
}

function extractPromptAttachmentsFromText(text: string): PromptAttachment[] {
  const start = text.indexOf(attachmentContextStart);
  const end = text.indexOf(attachmentContextEnd, start + attachmentContextStart.length);
  if (start < 0 || end < 0) return [];
  const block = text.slice(start + attachmentContextStart.length, end);
  return [...block.matchAll(/<attachment\s+([^>]+?)\s*\/>/g)].flatMap((match): PromptAttachment[] => {
    const attrs = Object.fromEntries(
      [...match[1]!.matchAll(/([a-z_]+)="([^"]*)"/g)].map((attr) => [
        attr[1]!,
        unescapeHtmlAttribute(attr[2]!),
      ]),
    );
    const source = attrs.source;
    const name = attrs.name || '';
    const mimeType = attrs.type || '';
    const size = Number(attrs.size);
    if (!name || !mimeType || !Number.isSafeInteger(size) || size < 0) return [];
    if ((source === 'workspace' || source === 'filesystem') && attrs.path) {
      return [{ source, name, mime_type: mimeType, size, path: attrs.path }];
    }
    if (source === 'temporary' && attrs.attachment_id) {
      return [{ source: 'temporary', name, mime_type: mimeType, size, attachment_id: attrs.attachment_id }];
    }
    return [];
  });
}

function stripInjectedUserMarkers(raw: string): string {
  let visible = raw;
  const attStart = visible.indexOf(attachmentContextStart);
  const attEnd = attStart >= 0 ? visible.indexOf(attachmentContextEnd, attStart + attachmentContextStart.length) : -1;
  if (attStart >= 0 && attEnd >= 0) {
    visible = `${visible.slice(0, attStart)}${visible.slice(attEnd + attachmentContextEnd.length)}`;
  }
  visible = visible.replace(/<!--\s*motusai:selected-skills:(?:\[[^\]]*\]|[a-z0-9,-]+)\s*-->/g, '');
  const leadingSkill = /^(?:\s*<skill name="[^"]+" location="[^"]+">\n[\s\S]*?\n<\/skill>\n*)+/;
  visible = visible.replace(leadingSkill, '').trim();
  return visible;
}

function normalizePromptAttachmentsInput(raw: unknown): PromptAttachment[] {
  if (!Array.isArray(raw)) return [];
  const items: PromptAttachment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const source = rec.source;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const mimeType = typeof rec.mime_type === 'string' ? rec.mime_type.trim() : '';
    const size = typeof rec.size === 'number' && Number.isFinite(rec.size) && rec.size >= 0 ? rec.size : 0;
    if (!name || !mimeType) continue;
    if (source === 'temporary' && typeof rec.attachment_id === 'string' && rec.attachment_id.trim()) {
      items.push({ source: 'temporary', attachment_id: rec.attachment_id.trim(), name, mime_type: mimeType, size });
    } else if ((source === 'workspace' || source === 'filesystem') && typeof rec.path === 'string' && rec.path.trim()) {
      items.push({ source, path: rec.path.trim(), name, mime_type: mimeType, size });
    }
  }
  return items;
}

function extractSummaryTitle(raw: string): string {
  const withoutAttachments = stripInjectedUserMarkers(raw)
    .replace(/\n*<workbench_turn_state>[\s\S]*?<\/workbench_turn_state>\n*/g, '\n')
    .replace(/\n\n\[(Attached |Referenced ).*/s, '');
  const normalized = withoutAttachments.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized.length > 48 ? `${normalized.slice(0, 48)}…` : normalized;
}

function guessMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.silk') return 'audio/silk';
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.json') return 'application/json';
  if (ext === '.md') return 'text/markdown; charset=utf-8';
  if (ext === '.txt' || ext === '.log') return 'text/plain; charset=utf-8';
  if (ext === '.csv') return 'text/csv; charset=utf-8';
  if (ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === '.pptx') return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  return 'application/octet-stream';
}

function extractMessageText(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const record = message as { content?: unknown };
  if (typeof record.content === 'string') return record.content;
  if (Array.isArray(record.content)) {
    return record.content
      .map((part) => {
        if (!part || typeof part !== 'object') return '';
        const item = part as { type?: unknown; text?: unknown };
        return item.type === 'text' && typeof item.text === 'string' ? item.text : '';
      })
      .join('');
  }
  return '';
}

function extractMessageImages(message: unknown): Array<{ mime_type: string; data: string }> {
  if (!message || typeof message !== 'object') return [];
  const record = message as { content?: unknown };
  if (!Array.isArray(record.content)) return [];
  const images: Array<{ mime_type: string; data: string }> = [];
  for (const part of record.content) {
    if (!part || typeof part !== 'object') continue;
    const item = part as { type?: unknown; data?: unknown; mimeType?: unknown };
    if (
      item.type === 'image' &&
      typeof item.data === 'string' &&
      item.data &&
      typeof item.mimeType === 'string' &&
      item.mimeType
    ) {
      images.push({ mime_type: item.mimeType, data: item.data });
    }
  }
  return images;
}

function extractReasoningText(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const record = message as { content?: unknown };
  if (!Array.isArray(record.content)) return '';
  return record.content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const item = part as { type?: unknown; thinking?: unknown; text?: unknown };
      if (item.type === 'thinking' && typeof item.thinking === 'string') return item.thinking;
      if (item.type === 'reasoning' && typeof item.text === 'string') return item.text;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function extractToolCalls(
  message: unknown,
  skipMalformedAborted = false,
): Array<{ id: string; name: string; input?: unknown }> {
  if (!message || typeof message !== 'object') return [];
  const record = message as { content?: unknown };
  if (!Array.isArray(record.content)) return [];
  const calls: Array<{ id: string; name: string; input?: unknown }> = [];
  for (const part of record.content) {
    if (!part || typeof part !== 'object') continue;
    const item = part as {
      type?: unknown;
      id?: unknown;
      name?: unknown;
      arguments?: unknown;
      input?: unknown;
      argumentsError?: unknown;
    };
    if (item.type === 'toolCall' && typeof item.name === 'string') {
      if (skipMalformedAborted && typeof item.argumentsError === 'string' && item.argumentsError) {
        continue;
      }
      calls.push({
        id: typeof item.id === 'string' && item.id ? item.id : `call-${calls.length + 1}`,
        name: item.name,
        input: item.arguments ?? item.input,
      });
    }
  }
  return calls;
}

function messageCreatedIso(msg: unknown, fallbackTimestamp: string): string {
  if (msg && typeof msg === 'object') {
    const rawTs = (msg as { timestamp?: unknown }).timestamp;
    if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) {
      return new Date(rawTs).toISOString();
    }
  }
  return fallbackTimestamp;
}

function collectDeletedContextEntryIds(entries: readonly unknown[]): Set<string> {
  const edits = new Map<string, unknown>();
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as { type?: unknown; targetId?: unknown; replacement?: unknown };
    if (entry.type === 'context_edit' && typeof entry.targetId === 'string' && entry.targetId) {
      edits.set(entry.targetId, entry.replacement);
    }
  }
  const deleted = new Set<string>();
  for (const [targetId, replacement] of edits) {
    if (replacement === null) deleted.add(targetId);
  }
  return deleted;
}

function extractSessionMessages(
  sessionManager: SessionManager,
  latestRunId?: string,
): BuiltinAgentSessionMessage[] {
  const entries =
    typeof sessionManager.getBranch === 'function' ? sessionManager.getBranch() : sessionManager.getEntries();
  const deletedEntryIds = collectDeletedContextEntryIds(entries);
  const messages: BuiltinAgentSessionMessage[] = [];
  let activeExecutionMode: BuiltinAgentExecutionMode | undefined;
  let activeRunId = '';
  let turnIndex = 0;
  let currentTurnId = '';
  let currentTurnRunId = '';
  let lastUserMessageIndex = -1;
  const turnUsage = new Map<
    string,
    {
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      total_tokens: number;
    }
  >();
  const turnCredits = new Map<string, TurnCreditSettlement>();
  const turnIdByUserTimestamp = new Map<number, string>();

  for (const entry of entries) {
    if (entry.type === 'custom_message') {
      if (
        entry.customType === previewAnnotationMessageType &&
        lastUserMessageIndex >= 0 &&
        messages[lastUserMessageIndex]?.role === 'user'
      ) {
        try {
          const details = (entry as { details?: { version?: number; annotations?: unknown } }).details;
          if (details?.version === 1) {
            messages[lastUserMessageIndex]!.annotations = normalizePreviewAnnotations(details.annotations);
          }
        } catch {
          // Ignore malformed annotation metadata during transcript recovery.
        }
      }
      continue;
    }
    if (entry.type === 'custom') {
      if (entry.customType === EXECUTION_MODE_TURN_ENTRY_TYPE && entry.data && typeof entry.data === 'object') {
        const data = entry.data as { execution_mode?: unknown; mode?: unknown; run_id?: unknown };
        const mode = data.execution_mode ?? data.mode;
        if (mode === 'chat' || mode === 'agent' || mode === 'goal') {
          activeExecutionMode = mode;
        }
        if (typeof data.run_id === 'string' && data.run_id) {
          activeRunId = data.run_id;
        }
      } else if (entry.customType === 'motusai.prompt-context.v1' && entry.data && typeof entry.data === 'object') {
        const data = entry.data as { execution_mode?: unknown; run_id?: unknown };
        if (
          data.execution_mode === 'chat' ||
          data.execution_mode === 'agent' ||
          data.execution_mode === 'goal'
        ) {
          activeExecutionMode = data.execution_mode;
        }
        if (typeof data.run_id === 'string' && data.run_id) {
          activeRunId = data.run_id;
        }
      } else if (
        entry.customType === EXECUTION_MODE_TRANSITION_ENTRY_TYPE &&
        entry.data &&
        typeof entry.data === 'object'
      ) {
        const data = entry.data as { execution_mode?: unknown; run_id?: unknown };
        if (data.execution_mode === 'agent') {
          activeExecutionMode = 'agent';
          if (typeof data.run_id === 'string' && data.run_id) {
            for (const item of messages) {
              if (item.run_id === data.run_id && (item.role === 'user' || item.role === 'assistant')) {
                item.execution_mode = 'agent';
              }
            }
          }
        }
      } else if (entry.customType === 'motusai.next-prompt.v1' && entry.data && typeof entry.data === 'object') {
        const data = entry.data as {
          user_timestamp?: unknown;
          billing?: { call_id?: string; charged_amount?: number };
        };
        const targetTurnId =
          typeof data.user_timestamp === 'number'
            ? turnIdByUserTimestamp.get(data.user_timestamp) || currentTurnId
            : currentTurnId;
        if (targetTurnId && data.billing) {
          const settlement = turnCredits.get(targetTurnId) ?? new TurnCreditSettlement();
          settlement.addAuxiliary(data.billing, entry.id);
          turnCredits.set(targetTurnId, settlement);
        }
      }
      continue;
    }
    if (entry.type !== 'message') continue;
    const msg = entry.message as {
      role?: unknown;
      stopReason?: unknown;
      errorMessage?: unknown;
      toolName?: unknown;
      toolCallId?: unknown;
      isError?: unknown;
      usage?: {
        input?: unknown;
        output?: unknown;
        cacheRead?: unknown;
        cacheWrite?: unknown;
        totalTokens?: unknown;
      };
    };
    if (msg.role === 'toolResult') {
      if (currentTurnId) {
        const settlement = turnCredits.get(currentTurnId) ?? new TurnCreditSettlement();
        settlement.add(entry.message);
        turnCredits.set(currentTurnId, settlement);
      }
      const toolCallId = typeof msg.toolCallId === 'string' ? msg.toolCallId : '';
      const rawContent = (msg as { content?: unknown }).content;
      const rawDetails = (msg as { details?: unknown }).details;
      const rawImages = toolCallId ? extractToolResultImages(rawContent) : [];
      const toolImages = rawImages.map((img, index) => ({
        data: img.data,
        mime_type: img.mimeType,
        uri: buildToolImageReference(toolCallId, index),
      }));
      const toolDetails =
        rawDetails && typeof rawDetails === 'object' && !Array.isArray(rawDetails)
          ? (rawDetails as Record<string, unknown>)
          : undefined;
      if (deletedEntryIds.has(entry.id)) continue;
      messages.push({
        id: entry.id,
        role: 'tool',
        text: extractMessageText(msg),
        created_at: messageCreatedIso(msg, entry.timestamp),
        ...(currentTurnId ? { turn_id: currentTurnId } : {}),
        ...(currentTurnRunId ? { run_id: currentTurnRunId } : {}),
        phase: 'progress',
        ...(typeof msg.toolName === 'string' ? { tool_name: msg.toolName } : {}),
        ...(toolCallId ? { tool_call_id: toolCallId } : {}),
        ...(typeof msg.isError === 'boolean' ? { tool_is_error: msg.isError } : {}),
        ...(toolImages.length ? { tool_images: toolImages } : {}),
        ...(toolDetails ? { tool_details: toolDetails } : {}),
      });
      continue;
    }
    if (msg.role !== 'user' && msg.role !== 'assistant' && msg.role !== 'system') continue;
    const isDeleted = deletedEntryIds.has(entry.id);
    if (!isDeleted && msg.role === 'user') {
      turnIndex += 1;
      currentTurnId = `turn-${turnIndex}`;
      currentTurnRunId = activeRunId;
      const rawUserTs = (msg as { timestamp?: unknown }).timestamp;
      if (typeof rawUserTs === 'number' && Number.isFinite(rawUserTs)) {
        turnIdByUserTimestamp.set(rawUserTs, currentTurnId);
      }
    }
    if (msg.role === 'assistant' && currentTurnId) {
      const settlement = turnCredits.get(currentTurnId) ?? new TurnCreditSettlement();
      settlement.add(entry.message);
      turnCredits.set(currentTurnId, settlement);
      if (msg.usage && typeof msg.usage === 'object') {
        const prev = turnUsage.get(currentTurnId) ?? {
          input_tokens: 0,
          output_tokens: 0,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          total_tokens: 0,
        };
        turnUsage.set(currentTurnId, {
          input_tokens: prev.input_tokens + (typeof msg.usage.input === 'number' ? msg.usage.input : 0),
          output_tokens: prev.output_tokens + (typeof msg.usage.output === 'number' ? msg.usage.output : 0),
          cache_read_tokens: prev.cache_read_tokens + (typeof msg.usage.cacheRead === 'number' ? msg.usage.cacheRead : 0),
          cache_write_tokens: prev.cache_write_tokens + (typeof msg.usage.cacheWrite === 'number' ? msg.usage.cacheWrite : 0),
          total_tokens: prev.total_tokens + (typeof msg.usage.totalTokens === 'number' ? msg.usage.totalTokens : 0),
        });
      }
    }
    if (isDeleted) continue;
    const images = msg.role === 'user' ? extractMessageImages(msg) : [];
    const rawText = extractMessageText(msg);
    const extractedSkillIds = msg.role === 'user' ? extractSelectedSkillIds(rawText) : [];
    const extractedAttachments = msg.role === 'user' ? extractPromptAttachmentsFromText(rawText) : [];
    const text = msg.role === 'user' ? stripInjectedUserMarkers(rawText) : rawText;
    const reasoning = msg.role === 'assistant' ? extractReasoningText(msg) : '';
    const isAborted = msg.role === 'assistant' && msg.stopReason === 'aborted';
    const toolCalls = msg.role === 'assistant' ? extractToolCalls(msg, isAborted) : [];
    if (isAborted && !text.trim() && !reasoning.trim() && toolCalls.length === 0) {
      continue;
    }
    const createdAt = messageCreatedIso(msg, entry.timestamp);
    if (msg.role === 'user') {
      lastUserMessageIndex = messages.length;
    }
    messages.push({
      id: entry.id,
      role: msg.role,
      text,
      created_at: createdAt,
      ...(currentTurnId && (msg.role === 'user' || msg.role === 'assistant') ? { turn_id: currentTurnId } : {}),
      ...(currentTurnRunId && (msg.role === 'user' || msg.role === 'assistant') ? { run_id: currentTurnRunId } : {}),
      ...(activeExecutionMode && (msg.role === 'user' || msg.role === 'assistant')
        ? { execution_mode: activeExecutionMode }
        : {}),
      ...(extractedSkillIds.length ? { skill_ids: extractedSkillIds } : {}),
      ...(extractedAttachments.length ? { attachments: extractedAttachments } : {}),
      ...(images.length ? { images } : {}),
      ...(msg.role === 'assistant'
        ? {
            completed_at: entry.timestamp,
            ...(typeof msg.stopReason === 'string' ? { stop_reason: msg.stopReason } : {}),
            ...(typeof msg.errorMessage === 'string' ? { error: msg.errorMessage } : {}),
            ...(reasoning ? { reasoning } : {}),
            ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
          }
        : {}),
    });
  }

  if (latestRunId && currentTurnId && !currentTurnRunId) {
    for (const item of messages) {
      if (item.turn_id === currentTurnId && !item.run_id) {
        item.run_id = latestRunId;
      }
    }
  }

  const finalAssistantIndexByTurn = new Map<string, number>();
  for (let i = 0; i < messages.length; i += 1) {
    const item = messages[i]!;
    if (item.role !== 'assistant' || !item.turn_id) continue;
    const hasPayload = Boolean(item.text.trim() || item.error || item.stop_reason === 'aborted');
    if (hasPayload && !item.tool_calls?.length) {
      finalAssistantIndexByTurn.set(item.turn_id, i);
    }
  }
  for (let i = 0; i < messages.length; i += 1) {
    const item = messages[i]!;
    if (item.role !== 'assistant') continue;
    if (item.turn_id) {
      const isFinal = finalAssistantIndexByTurn.get(item.turn_id) === i;
      item.phase = isFinal ? 'final' : 'progress';
      if (isFinal) {
        const usage = turnUsage.get(item.turn_id);
        if (usage && usage.total_tokens > 0) item.usage = usage;
        const credits = turnCredits.get(item.turn_id)?.credits;
        if (credits !== undefined) item.credits_charged = credits;
      }
    } else {
      item.phase = item.tool_calls?.length ? 'progress' : 'final';
    }
  }

  return messages;
}

type ResumedQuestionRecord = {
  owner_id: string;
  context_id: string;
  session_id: string;
  tool_call_id: string;
  question: BuiltinAgentPendingQuestion;
};

type ResumedWorkModeRecord = {
  owner_id: string;
  context_id: string;
  session_id: string;
  tool_call_id: string;
  request: BuiltinAgentPendingWorkModeRequest;
};

function extractDanglingWorkModeRequest(
  sessionManager: SessionManager,
  sessionId: string,
): { toolCallId: string; request: BuiltinAgentPendingWorkModeRequest } | null {
  const entries =
    typeof sessionManager.getBranch === 'function' ? sessionManager.getBranch() : sessionManager.getEntries();
  const deletedEntryIds = collectDeletedContextEntryIds(entries);
  const answeredToolCallIds = new Set<string>();
  let lastNonToolResultEntry: (typeof entries)[number] | undefined;

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.type !== 'message') continue;
    if (deletedEntryIds.has(entry.id)) continue;
    const msg = entry.message as { role?: unknown; toolCallId?: unknown };
    if (msg.role === 'toolResult') {
      if (typeof msg.toolCallId === 'string' && msg.toolCallId) {
        answeredToolCallIds.add(msg.toolCallId);
      }
      continue;
    }
    lastNonToolResultEntry = entry;
    break;
  }

  if (!lastNonToolResultEntry || lastNonToolResultEntry.type !== 'message') return null;
  const lastMsg = lastNonToolResultEntry.message as { role?: unknown; stopReason?: unknown };
  if (lastMsg.role !== 'assistant') return null;
  if (lastMsg.stopReason === 'error' || lastMsg.stopReason === 'aborted') return null;

  for (const call of extractToolCalls(lastMsg)) {
    if (answeredToolCallIds.has(call.id)) continue;
    if (call.name !== WORK_MODE_REQUEST_TOOL_NAME) continue;
    const rawReason =
      call.input && typeof call.input === 'object' && !Array.isArray(call.input)
        ? (call.input as { reason?: unknown }).reason
        : undefined;
    const reason =
      typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim() : '需要升级为工作模式以继续执行。';
    return {
      toolCallId: call.id,
      request: {
        id: call.id,
        reason,
        run_id: `resumed:${sessionId}:${call.id}`,
        created_at: lastNonToolResultEntry.timestamp || new Date().toISOString(),
      },
    };
  }
  return null;
}

function extractDanglingPendingQuestion(
  sessionManager: SessionManager,
  sessionId: string,
): { question: BuiltinAgentPendingQuestion; toolCallId: string } | null {
  const entries =
    typeof sessionManager.getBranch === 'function' ? sessionManager.getBranch() : sessionManager.getEntries();
  const deletedEntryIds = collectDeletedContextEntryIds(entries);
  const answeredToolCallIds = new Set<string>();
  let lastNonToolResultEntry: (typeof entries)[number] | undefined;

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.type !== 'message') continue;
    if (deletedEntryIds.has(entry.id)) continue;
    const msg = entry.message as { role?: unknown; toolCallId?: unknown };
    if (msg.role === 'toolResult') {
      if (typeof msg.toolCallId === 'string' && msg.toolCallId) {
        answeredToolCallIds.add(msg.toolCallId);
      }
      continue;
    }
    lastNonToolResultEntry = entry;
    break;
  }

  if (!lastNonToolResultEntry || lastNonToolResultEntry.type !== 'message') return null;
  const lastMsg = lastNonToolResultEntry.message as { role?: unknown; stopReason?: unknown };
  if (lastMsg.role !== 'assistant') return null;
  if (lastMsg.stopReason === 'error' || lastMsg.stopReason === 'aborted') return null;

  for (const call of extractToolCalls(lastMsg)) {
    if (answeredToolCallIds.has(call.id)) continue;
    if (call.name === 'ask_user') {
      const workbenchNorm = normalizeAskUserParams(call.input);
      if (workbenchNorm) {
        return {
          toolCallId: call.id,
          question: {
            kind: 'questions',
            question_id: `resumed:${call.id}`,
            run_id: `resumed:${sessionId}:${call.id}`,
            tool_call_id: call.id,
            ...(workbenchNorm.title ? { title: workbenchNorm.title } : {}),
            questions: workbenchNorm.questions,
            created_at: lastNonToolResultEntry.timestamp || new Date().toISOString(),
          },
        };
      }
      const generalNorm = normalizeGeneralAskUserParams(call.input);
      if (generalNorm) {
        return {
          toolCallId: call.id,
          question: {
            kind: 'questions',
            question_id: `resumed:${call.id}`,
            run_id: `resumed:${sessionId}:${call.id}`,
            tool_call_id: call.id,
            questions: [
              {
                id: call.id,
                question: generalNorm.question,
                multi_select: false,
                allow_other: generalNorm.allow_custom,
                options: generalNorm.options,
              },
            ],
            created_at: lastNonToolResultEntry.timestamp || new Date().toISOString(),
          },
        };
      }
      continue;
    }
    if (call.name === 'present_plan') {
      const normalized = normalizePresentPlanParams(call.input);
      if (!normalized) continue;
      return {
        toolCallId: call.id,
        question: {
          kind: 'plan',
          question_id: `resumed:${call.id}`,
          run_id: `resumed:${sessionId}:${call.id}`,
          tool_call_id: call.id,
          title: normalized.title,
          ...(normalized.summary ? { plan_summary: normalized.summary } : {}),
          plan_markdown: normalized.plan_markdown,
          ...(normalized.steps ? { plan_steps: normalized.steps } : {}),
          questions: buildPresentPlanFallbackQuestions(),
          created_at: lastNonToolResultEntry.timestamp || new Date().toISOString(),
        },
      };
    }
  }
  return null;
}

export class BuiltinAgentSessionEngine {
  private readonly statePath: string;
  private readonly sessionsRoot: string;
  private readonly attachmentStore: AgentAttachmentStore;
  private readonly contexts = new Map<string, ContextRecord>();
  private readonly runs = new Map<string, RunRuntimeSlot>();
  private readonly resumedQuestions = new Map<string, ResumedQuestionRecord>();
  private readonly resumedWorkModeRequests = new Map<string, ResumedWorkModeRecord>();
  private readonly danglingAskCache = new Map<string, { mtimeMs: number; size: number; hasDangling: boolean }>();
  private readonly sessionMetaCache = new Map<
    string,
    { mtimeMs: number; ctimeMs: number; size: number; title: string; messageCount: number; updatedAt: string }
  >();
  private readonly eventIds = new Map<string, string>();
  private readonly activeTitleControllers = new Set<AbortController>();
  private readonly activeNextPromptControllers = new Map<string, AbortController>();
  private readonly browserSubagentPool = new BrowserSubagentPool();
  private persistQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly dataPath: string,
    private readonly getConfig: () => BrainConfig,
    private readonly getModelRuntime: (options?: { forceRefresh?: boolean }) => Promise<ModelRuntime>,
    private readonly memoryStore: BuiltinMemoryStore,
    private readonly skillRegistry: BuiltinSkillRegistry,
    private readonly onRunChanged: (ownerId: string, run: BuiltinAgentRunState) => void,
    private readonly listDynamicTools: () => Promise<DynamicAgentToolDescriptor[]> = async () => [],
    private readonly invokeDynamicTool?: DynamicAgentToolInvoker,
    private readonly invokeWorkbench?: WorkbenchHostInvoker,
    private readonly onRunEvent?: (
      ownerId: string,
      contextId: string,
      sessionId: string,
      runId: string,
      event: BuiltinAgentRunEvent,
    ) => void,
    private readonly listPluginSkillPaths?: () => Promise<string[]>,
    private readonly onSkillsChanged?: () => void,
    private readonly invokePersonal?: PersonalHostInvoker,
    private readonly getModelCatalogState?: () => BuiltinAgentModelCatalogState | undefined,
    private readonly resolveCurrentLocation?: CurrentLocationResolver,
  ) {
    this.statePath = join(dataPath, 'builtin-sessions-state.json');
    this.sessionsRoot = join(dataPath, 'sessions');
    this.attachmentStore = new AgentAttachmentStore(dataPath, [
      join(dirname(dataPath), 'builtin-agent', 'obsidian-attachments'),
    ]);
  }

  async initialize(): Promise<void> {
    await mkdir(this.sessionsRoot, { recursive: true });
    await this.attachmentStore.initialize().catch(() => undefined);
    try {
      const raw = await readFile(this.statePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      for (const context of parsed.contexts || []) {
        if (!context?.context_id || !context.owner_id) continue;
        this.contexts.set(this.contextKey(context.owner_id, context.context_id), context);
      }
      for (const run of parsed.runs || []) {
        if (!run?.run_id || !run.owner_id) continue;
        const normalized: BuiltinAgentRunState =
          run.status === 'running'
            ? {
                ...run,
                pending_question: undefined,
                pending_capability_approval: undefined,
                status: 'failed',
                completed_at: new Date().toISOString(),
                error: 'Seed built-in agent restarted before the run completed.',
              }
            : { ...run, pending_question: undefined, pending_capability_approval: undefined };
        this.runs.set(run.run_id, {
          state: normalized,
          events: [],
          waiters: new Set(),
          abortController: new AbortController(),
        });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private contextKey(ownerId: string, contextId: string): string {
    return `${ownerId}\0${contextId}`;
  }

  private persist(): Promise<void> {
    const work = async () => {
      const payload: PersistedState = {
        schema_version: 1,
        contexts: [...this.contexts.values()],
        runs: [...this.runs.values()].slice(-200).map((slot) => slot.state),
      };
      await mkdir(this.dataPath, { recursive: true });
      const tmp = `${this.statePath}.${randomUUID()}.tmp`;
      await writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      await rename(tmp, this.statePath);
    };
    const next = this.persistQueue.then(work, work);
    this.persistQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private requireContext(ownerId: string, contextId: string): ContextRecord {
    const record = this.contexts.get(this.contextKey(ownerId, contextId));
    if (!record) {
      throw Object.assign(new Error(`Agent context not found: ${contextId}`), { code: 'agent_context_not_found' });
    }
    return record;
  }

  private sessionDirFor(record: ContextRecord): string {
    return join(this.sessionsRoot, sanitizeSegment(record.owner_id), sanitizeSegment(record.context_id));
  }

  private async importLegacyWorkspaceSessions(record: ContextRecord): Promise<boolean> {
    if (record.owner_id !== 'local.obsidian' || record.legacy_sessions_imported) {
      return false;
    }
    const contextSegment = sanitizeSegment(record.context_id);
    const candidateDirs = [
      join(this.dataPath, 'workspaces', contextSegment, 'sessions'),
      join(
        dirname(this.dataPath),
        'plugin-data',
        'com.motusai.seed.agent-harness',
        'workspaces',
        contextSegment,
        'sessions',
      ),
    ];
    const targetSessionDir = this.sessionDirFor(record);

    for (const legacyDir of candidateDirs) {
      let dirStat;
      try {
        dirStat = await lstat(legacyDir);
      } catch {
        continue;
      }
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;

      let legacySessions: Awaited<ReturnType<typeof SessionManager.listAll>> = [];
      try {
        legacySessions = await SessionManager.listAll(legacyDir);
      } catch {
        continue;
      }

      for (const session of legacySessions) {
        if (!session?.id || !session?.path || record.session_files[session.id]) continue;
        let fileStat;
        try {
          fileStat = await lstat(session.path);
        } catch {
          continue;
        }
        if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;

        await mkdir(targetSessionDir, { recursive: true });
        const dstPath = join(targetSessionDir, basename(session.path));
        try {
          await lstat(dstPath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            await copyFile(session.path, dstPath);
          } else {
            throw error;
          }
        }
        record.session_files[session.id] = dstPath;
      }
    }

    record.legacy_sessions_imported = true;
    return true;
  }

  private async removeSessionFile(filePath?: string): Promise<void> {
    if (!filePath) return;
    this.sessionMetaCache.delete(filePath);
    this.danglingAskCache.delete(filePath);
    await rm(filePath, { force: true }).catch(() => undefined);
  }

  private hasRunningRunForSession(ownerId: string, sessionId: string): boolean {
    for (const slot of this.runs.values()) {
      if (slot.state.owner_id === ownerId && slot.state.session_id === sessionId && slot.state.status === 'running') {
        return true;
      }
    }
    return false;
  }

  private clearResumedQuestionsForSession(ownerId: string, contextId: string, sessionId?: string): void {
    for (const [key, item] of this.resumedQuestions.entries()) {
      if (item.owner_id !== ownerId || item.context_id !== contextId) continue;
      if (sessionId && item.session_id !== sessionId) continue;
      this.resumedQuestions.delete(key);
    }
  }

  private clearResumedWorkModeRequestsForSession(ownerId: string, contextId: string, sessionId?: string): void {
    for (const [key, item] of this.resumedWorkModeRequests.entries()) {
      if (item.owner_id !== ownerId || item.context_id !== contextId) continue;
      if (sessionId && item.session_id !== sessionId) continue;
      this.resumedWorkModeRequests.delete(key);
    }
  }

  listContexts(ownerId: string): { contexts: Array<{ id: string; active: boolean }> } {
    const contexts: Array<{ id: string; active: boolean }> = [];
    for (const record of this.contexts.values()) {
      if (record.owner_id !== ownerId) continue;
      const active = [...this.runs.values()].some(
        (slot) =>
          slot.state.owner_id === ownerId &&
          slot.state.context_id === record.context_id &&
          slot.state.status === 'running',
      );
      contexts.push({ id: record.context_id, active });
    }
    return { contexts };
  }

  private clearFinishedRunsForContext(ownerId: string, contextId: string, sessionId?: string): void {
    for (const [runId, slot] of this.runs.entries()) {
      if (slot.state.owner_id !== ownerId || slot.state.context_id !== contextId) continue;
      if (sessionId && slot.state.session_id !== sessionId) continue;
      if (slot.state.status !== 'running') {
        this.runs.delete(runId);
      }
    }
  }

  private async inspectSessionMeta(
    record: ContextRecord,
    sessionId: string,
  ): Promise<{
    session_id: string;
    title: string;
    message_count: number;
    updated_at: string;
    is_running: boolean;
  } | null> {
    const filePath = record.session_files[sessionId];
    if (!filePath) return null;
    const isRunning = this.hasRunningRunForSession(record.owner_id, sessionId);
    let fileMtimeIso = '';
    let fileMtimeMs = 0;
    let fileCtimeMs = 0;
    let fileSize = 0;
    try {
      const info = await lstat(filePath);
      if (!info.isFile()) {
        this.sessionMetaCache.delete(filePath);
        return null;
      }
      fileMtimeIso = info.mtime.toISOString();
      fileMtimeMs = info.mtimeMs;
      fileCtimeMs = info.ctimeMs;
      fileSize = info.size;
    } catch (error) {
      this.sessionMetaCache.delete(filePath);
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {
          session_id: sessionId,
          title: '',
          message_count: 0,
          updated_at: record.updated_at,
          is_running: isRunning,
        };
      }
      return null;
    }
    const cached = this.sessionMetaCache.get(filePath);
    if (cached && cached.mtimeMs === fileMtimeMs && cached.ctimeMs === fileCtimeMs && cached.size === fileSize) {
      return {
        session_id: sessionId,
        title: cached.title,
        message_count: cached.messageCount,
        updated_at: cached.updatedAt || fileMtimeIso || record.updated_at,
        is_running: isRunning,
      };
    }
    const sessionDir = this.sessionDirFor(record);
    try {
      const manager = SessionManager.open(filePath, sessionDir);
      const explicitName = typeof manager.getSessionName === 'function' ? manager.getSessionName()?.trim() : '';
      const entries = manager.getEntries();
      let messageCount = 0;
      let firstUserTitle = '';
      let updatedAt = '';
      for (const entry of entries) {
        if (entry.type !== 'message') continue;
        const msg = entry.message as { role?: unknown };
        if (msg.role !== 'user' && msg.role !== 'assistant' && msg.role !== 'system') continue;
        messageCount += 1;
        if (entry.timestamp) updatedAt = entry.timestamp;
        if (!firstUserTitle && msg.role === 'user') {
          const title = extractSummaryTitle(extractMessageText(msg));
          if (title) firstUserTitle = title;
        }
      }
      const title = explicitName || firstUserTitle;
      const resolvedUpdatedAt = updatedAt || fileMtimeIso || record.updated_at;
      this.sessionMetaCache.set(filePath, {
        mtimeMs: fileMtimeMs,
        ctimeMs: fileCtimeMs,
        size: fileSize,
        title,
        messageCount,
        updatedAt: resolvedUpdatedAt,
      });
      return {
        session_id: sessionId,
        title,
        message_count: messageCount,
        updated_at: resolvedUpdatedAt,
        is_running: isRunning,
      };
    } catch {
      this.sessionMetaCache.delete(filePath);
      return null;
    }
  }

  private async pruneIdleSessions(record: ContextRecord, maxRetained = 20): Promise<boolean> {
    let changed = false;
    const retained: Array<{ session_id: string; updated_at: string }> = [];
    let activeHasMessages = false;

    for (const sid of Object.keys(record.session_files)) {
      const meta = await this.inspectSessionMeta(record, sid);
      if (sid === record.active_session_id) {
        if (meta && (meta.message_count > 0 || meta.is_running)) {
          activeHasMessages = true;
        }
        continue;
      }
      if (!meta || (meta.message_count === 0 && !meta.is_running)) {
        await this.removeSessionFile(record.session_files[sid]);
        delete record.session_files[sid];
        changed = true;
        continue;
      }
      if (!meta.is_running) {
        retained.push({ session_id: sid, updated_at: meta.updated_at });
      }
    }

    const keepNonActive = activeHasMessages ? Math.max(0, maxRetained - 1) : maxRetained;
    if (retained.length > keepNonActive) {
      retained.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
      for (const stale of retained.slice(keepNonActive)) {
        await this.removeSessionFile(record.session_files[stale.session_id]);
        delete record.session_files[stale.session_id];
        this.clearFinishedRunsForContext(record.owner_id, record.context_id, stale.session_id);
        changed = true;
      }
    }
    return changed;
  }

  private async openSessionManager(record: ContextRecord, sessionId: string): Promise<SessionManager> {
    const sessionDir = this.sessionDirFor(record);
    await mkdir(sessionDir, { recursive: true });
    const existingFile = record.session_files[sessionId];
    if (existingFile) {
      try {
        return SessionManager.open(existingFile, sessionDir);
      } catch {
        // Recreate cleanly if session file was removed externally.
      }
    }
    const manager = SessionManager.create(record.cwd, sessionDir);
    const sessionFile = manager.getSessionFile();
    if (sessionFile) {
      record.session_files[sessionId] = sessionFile;
      await this.persist();
    }
    return manager;
  }

  async openSession(input: {
    owner_id: string;
    profile: BuiltinAgentProfileId;
    context_id: string;
    session_id?: string;
    reset?: boolean;
    create_new?: boolean;
    purge_previous?: boolean;
    visibility?: string;
    skill_paths?: string[];
    cwd?: string;
  }): Promise<{ context_id: string; session_id: string; profile: BuiltinAgentProfileId }> {
    const nextVisibility =
      input.visibility === 'shared' ? 'shared' : input.visibility === 'private' ? 'private' : undefined;
    const key = this.contextKey(input.owner_id, input.context_id);
    const existing = this.contexts.get(key);
    if (existing) {
      let legacyDirty = false;
      if (existing.owner_id === 'local.obsidian' && !existing.legacy_sessions_imported) {
        legacyDirty = await this.importLegacyWorkspaceSessions(existing);
      }
      if (nextVisibility && existing.visibility !== nextVisibility) {
        existing.visibility = nextVisibility;
        legacyDirty = true;
      }
      if (input.create_new) {
        const nextSessionId = randomUUID();
        existing.active_session_id = nextSessionId;
        if (input.cwd) existing.cwd = input.cwd;
        if (input.skill_paths !== undefined) {
          existing.skill_paths = input.skill_paths.length ? [...input.skill_paths] : undefined;
        }
        existing.updated_at = new Date().toISOString();
        await this.openSessionManager(existing, nextSessionId);
        await this.persist();
        return { context_id: existing.context_id, session_id: nextSessionId, profile: existing.profile };
      }
      if (input.reset) {
        if (input.purge_previous) {
          for (const filePath of Object.values(existing.session_files)) {
            await this.removeSessionFile(filePath);
          }
          existing.session_files = {};
          this.clearFinishedRunsForContext(existing.owner_id, existing.context_id);
          const nextSessionId = randomUUID();
          existing.active_session_id = nextSessionId;
          if (input.cwd) existing.cwd = input.cwd;
          existing.skill_paths = input.skill_paths?.length ? [...input.skill_paths] : undefined;
          existing.updated_at = new Date().toISOString();
          await this.openSessionManager(existing, nextSessionId);
          await this.persist();
          return { context_id: existing.context_id, session_id: nextSessionId, profile: existing.profile };
        }

        const currentMeta = await this.inspectSessionMeta(existing, existing.active_session_id);
        const maxRetained = existing.owner_id === 'local.obsidian' ? 200 : 20;
        if (currentMeta && currentMeta.message_count === 0 && !currentMeta.is_running) {
          if (input.cwd) existing.cwd = input.cwd;
          existing.skill_paths = input.skill_paths?.length ? [...input.skill_paths] : undefined;
          existing.updated_at = new Date().toISOString();
          await this.openSessionManager(existing, existing.active_session_id);
          await this.pruneIdleSessions(existing, maxRetained);
          await this.persist();
          return {
            context_id: existing.context_id,
            session_id: existing.active_session_id,
            profile: existing.profile,
          };
        }

        const nextSessionId = randomUUID();
        existing.active_session_id = nextSessionId;
        if (input.cwd) existing.cwd = input.cwd;
        existing.skill_paths = input.skill_paths?.length ? [...input.skill_paths] : undefined;
        existing.updated_at = new Date().toISOString();
        await this.openSessionManager(existing, nextSessionId);
        await this.pruneIdleSessions(existing, maxRetained);
        await this.persist();
        return { context_id: existing.context_id, session_id: nextSessionId, profile: existing.profile };
      }

      if (input.session_id) {
        if (!existing.session_files[input.session_id]) {
          throw Object.assign(new Error(`Agent session not found: ${input.session_id}`), {
            code: 'agent_session_not_found',
          });
        }
        const prevSessionId = existing.active_session_id;
        existing.active_session_id = input.session_id;
        if (input.cwd && input.cwd !== existing.cwd) existing.cwd = input.cwd;
        if (input.skill_paths !== undefined) {
          existing.skill_paths = input.skill_paths.length ? [...input.skill_paths] : undefined;
        }
        if (prevSessionId && prevSessionId !== input.session_id) {
          const prevMeta = await this.inspectSessionMeta(existing, prevSessionId);
          if (!prevMeta || (prevMeta.message_count === 0 && !prevMeta.is_running)) {
            await this.removeSessionFile(existing.session_files[prevSessionId]);
            delete existing.session_files[prevSessionId];
          }
        }
        existing.updated_at = new Date().toISOString();
        await this.openSessionManager(existing, existing.active_session_id);
        await this.persist();
        return {
          context_id: existing.context_id,
          session_id: existing.active_session_id,
          profile: existing.profile,
        };
      }

      let dirty = legacyDirty;
      if (input.cwd && input.cwd !== existing.cwd) {
        existing.cwd = input.cwd;
        dirty = true;
      }
      if (input.skill_paths !== undefined) {
        existing.skill_paths = input.skill_paths.length ? [...input.skill_paths] : undefined;
        dirty = true;
      }
      if (dirty) {
        existing.updated_at = new Date().toISOString();
        await this.persist();
      }
      return {
        context_id: existing.context_id,
        session_id: existing.active_session_id,
        profile: existing.profile,
      };
    }
    const record: ContextRecord = {
      context_id: input.context_id,
      owner_id: input.owner_id,
      profile: input.profile,
      active_session_id: '',
      cwd: input.cwd || this.dataPath,
      session_files: {},
      ...(nextVisibility ? { visibility: nextVisibility } : {}),
      ...(input.skill_paths?.length ? { skill_paths: [...input.skill_paths] } : {}),
      appended_event_ids: [],
      updated_at: new Date().toISOString(),
    };
    this.contexts.set(key, record);
    await this.importLegacyWorkspaceSessions(record);

    const importedIds = Object.keys(record.session_files);
    if (importedIds.length > 0) {
      const candidates: Array<{ session_id: string; message_count: number; updated_ms: number }> = [];
      for (const importedId of importedIds) {
        const meta = await this.inspectSessionMeta(record, importedId);
        if (!meta) continue;
        candidates.push({
          session_id: importedId,
          message_count: meta.message_count,
          updated_ms: Date.parse(meta.updated_at || '') || 0,
        });
      }
      candidates.sort((a, b) => {
        const nonEmptyDiff = Number(b.message_count > 0) - Number(a.message_count > 0);
        if (nonEmptyDiff !== 0) return nonEmptyDiff;
        return b.updated_ms - a.updated_ms;
      });
      record.active_session_id = candidates[0]?.session_id || randomUUID();
    } else {
      record.active_session_id = randomUUID();
    }

    await this.openSessionManager(record, record.active_session_id);
    await this.persist();
    return { context_id: record.context_id, session_id: record.active_session_id, profile: record.profile };
  }

  async listSessions(input: {
    owner_id: string;
    context_id: string;
    limit?: number;
    include_empty?: boolean;
  }): Promise<{
    context_id: string;
    active_session_id: string;
    sessions: BuiltinAgentSessionSummary[];
  }> {
    const record = this.contexts.get(this.contextKey(input.owner_id, input.context_id));
    if (!record) {
      return { context_id: input.context_id, active_session_id: '', sessions: [] };
    }
    if (record.owner_id === 'local.obsidian' && !record.legacy_sessions_imported) {
      if (await this.importLegacyWorkspaceSessions(record)) {
        await this.persist();
      }
    }
    const maxRetained = record.owner_id === 'local.obsidian' ? 200 : 20;
    const pruned = await this.pruneIdleSessions(record, maxRetained);
    if (pruned) await this.persist();

    const sessionIds = Object.keys(record.session_files);
    const sessionOrder = new Map(sessionIds.map((id, index) => [id, index]));
    const summaries: BuiltinAgentSessionSummary[] = [];
    for (const sessionId of sessionIds) {
      const meta = await this.inspectSessionMeta(record, sessionId);
      if (!meta) continue;
      if (!input.include_empty && meta.message_count === 0 && !meta.is_running) continue;
      summaries.push({
        session_id: meta.session_id,
        title: meta.title,
        message_count: meta.message_count,
        updated_at: meta.updated_at,
        is_active: sessionId === record.active_session_id,
        ...(meta.is_running ? { is_running: true } : {}),
      });
    }
    summaries.sort((a, b) => {
      const diff = Date.parse(b.updated_at) - Date.parse(a.updated_at);
      if (diff !== 0) return diff;
      return (sessionOrder.get(b.session_id) ?? 0) - (sessionOrder.get(a.session_id) ?? 0);
    });
    const maxItems =
      typeof input.limit === 'number' && input.limit > 0
        ? Math.min(input.limit, 200)
        : input.include_empty
          ? 200
          : 20;
    return {
      context_id: record.context_id,
      active_session_id: record.active_session_id,
      sessions: summaries.slice(0, maxItems),
    };
  }

  async renameSession(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
    title: string;
  }): Promise<{ session_id: string; title: string }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    if (!record.session_files[input.session_id]) {
      throw Object.assign(new Error(`Agent session not found: ${input.session_id}`), {
        code: 'agent_session_not_found',
      });
    }
    const normalizedTitle = input.title.replace(/\s+/g, ' ').trim();
    if (!normalizedTitle || normalizedTitle.length > 120) {
      throw Object.assign(new Error('Conversation title must contain 1–120 characters.'), {
        code: 'invalid_request',
      });
    }
    const manager = await this.openSessionManager(record, input.session_id);
    manager.appendSessionInfo(normalizedTitle);
    record.updated_at = new Date().toISOString();
    await this.persist();
    return { session_id: input.session_id, title: normalizedTitle };
  }

  async searchSessions(input: {
    owner_id: string;
    context_id: string;
    query: string;
  }): Promise<{
    results: Array<{
      id: string;
      title: string;
      modified_at: string;
      message_count: number;
      snippet: string;
    }>;
  }> {
    const record = this.contexts.get(this.contextKey(input.owner_id, input.context_id));
    const normalizedQuery = input.query.trim().toLocaleLowerCase();
    if (!record || !normalizedQuery) {
      return { results: [] };
    }
    const queryTerms = [
      ...new Set(
        Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(normalizedQuery))
          .filter((part) => part.isWordLike)
          .map((part) => part.segment.trim())
          .filter((term) => term.length > 0),
      ),
    ].slice(0, 16);
    const terms = queryTerms.length > 0 ? queryTerms : [normalizedQuery];

    const sessionDir = this.sessionDirFor(record);
    const matches: Array<{
      id: string;
      title: string;
      modified_at: string;
      message_count: number;
      snippet: string;
      score: number;
    }> = [];
    for (const sessionId of Object.keys(record.session_files)) {
      const meta = await this.inspectSessionMeta(record, sessionId);
      if (!meta) continue;
      const titleLower = meta.title.toLocaleLowerCase();
      const matchedTerms = new Set<string>();
      let exactHit = false;
      let bestSnippet = '';
      let bestSnippetScore = 0;

      if (titleLower.includes(normalizedQuery)) {
        exactHit = true;
        bestSnippet = meta.title;
        bestSnippetScore = 100;
      }
      for (const term of terms) {
        if (titleLower.includes(term)) {
          matchedTerms.add(term);
          if (!bestSnippet) {
            bestSnippet = meta.title;
            bestSnippetScore = 2;
          }
        }
      }

      const filePath = record.session_files[sessionId];
      if (filePath) {
        try {
          const manager = SessionManager.open(filePath, sessionDir);
          for (const msg of extractSessionMessages(manager)) {
            if (msg.role !== 'user' && msg.role !== 'assistant') continue;
            const lowerText = msg.text.toLocaleLowerCase();
            let msgScore = 0;
            let anchorIdx = -1;
            let anchorLen = normalizedQuery.length;

            const exactIdx = lowerText.indexOf(normalizedQuery);
            if (exactIdx >= 0) {
              exactHit = true;
              msgScore += 10;
              anchorIdx = exactIdx;
            }
            for (const term of terms) {
              const idx = lowerText.indexOf(term);
              if (idx >= 0) {
                matchedTerms.add(term);
                msgScore += term.length >= 2 ? 2 : 1;
                if (anchorIdx < 0) {
                  anchorIdx = idx;
                  anchorLen = term.length;
                }
              }
            }
            if (msgScore > bestSnippetScore && anchorIdx >= 0) {
              const start = Math.max(0, anchorIdx - 32);
              const end = Math.min(msg.text.length, anchorIdx + anchorLen + 72);
              bestSnippet = msg.text.slice(start, end).replace(/\s+/g, ' ').trim();
              bestSnippetScore = msgScore;
            }
          }
        } catch {
          // Ignore unreadable session file
        }
      }

      const score = (exactHit ? 10 : 0) + matchedTerms.size * 2;
      if (score <= 0 || !bestSnippet) continue;
      matches.push({
        id: sessionId,
        title: meta.title,
        modified_at: meta.updated_at,
        message_count: meta.message_count,
        snippet: bestSnippet,
        score,
      });
    }
    matches.sort((a, b) => b.score - a.score || Date.parse(b.modified_at) - Date.parse(a.modified_at));
    return {
      results: matches.map(({ id, title, modified_at, message_count, snippet }) => ({
        id,
        title,
        modified_at,
        message_count,
        snippet,
      })),
    };
  }

  private cancelPendingNextPrompt(ownerId: string, contextId: string, sessionId?: string): void {
    const prefix = sessionId ? `${ownerId}\0${contextId}\0${sessionId}` : `${ownerId}\0${contextId}\0`;
    for (const [key, controller] of this.activeNextPromptControllers.entries()) {
      if (sessionId ? key === prefix : key.startsWith(prefix)) {
        controller.abort();
        this.activeNextPromptControllers.delete(key);
      }
    }
  }

  async deleteSession(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
  }): Promise<{ deleted: boolean; active_session_id: string }> {
    const record = this.contexts.get(this.contextKey(input.owner_id, input.context_id));
    if (!record) return { deleted: false, active_session_id: '' };
    if (this.hasRunningRunForSession(input.owner_id, input.session_id)) {
      throw Object.assign(new Error('Cannot delete a session while a run is still active.'), {
        code: 'session_busy',
      });
    }
    const filePath = record.session_files[input.session_id];
    if (!filePath && record.active_session_id !== input.session_id) {
      return { deleted: false, active_session_id: record.active_session_id };
    }
    await this.removeSessionFile(filePath);
    delete record.session_files[input.session_id];
    this.cancelPendingNextPrompt(input.owner_id, input.context_id, input.session_id);
    this.clearFinishedRunsForContext(input.owner_id, input.context_id, input.session_id);
    this.clearResumedQuestionsForSession(input.owner_id, input.context_id, input.session_id);
    this.clearResumedWorkModeRequestsForSession(input.owner_id, input.context_id, input.session_id);

    if (record.active_session_id === input.session_id) {
      const candidates: Array<{ session_id: string; updated_at: string }> = [];
      for (const sid of Object.keys(record.session_files)) {
        const meta = await this.inspectSessionMeta(record, sid);
        if (meta && (meta.message_count > 0 || meta.is_running)) {
          candidates.push({ session_id: sid, updated_at: meta.updated_at });
        }
      }
      candidates.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
      if (candidates[0]) {
        record.active_session_id = candidates[0].session_id;
      } else {
        const freshId = randomUUID();
        record.active_session_id = freshId;
        await this.openSessionManager(record, freshId);
      }
    }

    record.updated_at = new Date().toISOString();
    await this.persist();
    return { deleted: true, active_session_id: record.active_session_id };
  }

  async getSession(input: {
    owner_id: string;
    context_id: string;
    session_id?: string;
  }): Promise<{
    context_id: string;
    session_id: string;
    messages: BuiltinAgentSessionMessage[];
    run?: BuiltinAgentRunState;
    pending_question?: BuiltinAgentPendingQuestion;
    pending_work_mode_request?: BuiltinAgentPendingWorkModeRequest;
    goal?: BuiltinAgentGoalState | null;
    execution_mode_transition?: BuiltinAgentExecutionModeTransition | null;
    next_prompt?: BuiltinAgentNextPrompt | null;
    model_profile_id?: string;
    thinking_level?: string;
  }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    const sessionId = input.session_id || record.active_session_id;
    const manager = await this.openSessionManager(record, sessionId);
    const activeSlot = [...this.runs.values()]
      .filter((slot) => slot.state.owner_id === input.owner_id && slot.state.session_id === sessionId)
      .at(-1);
    const activeRun = activeSlot?.state;
    let resumedPendingQuestion: BuiltinAgentPendingQuestion | undefined;
    let resumedPendingWorkModeRequest: BuiltinAgentPendingWorkModeRequest | undefined;
    if (activeRun?.status !== 'running') {
      const dangling = extractDanglingPendingQuestion(manager, sessionId);
      this.clearResumedQuestionsForSession(input.owner_id, record.context_id, sessionId);
      if (dangling) {
        this.resumedQuestions.set(dangling.question.run_id, {
          owner_id: input.owner_id,
          context_id: record.context_id,
          session_id: sessionId,
          tool_call_id: dangling.toolCallId,
          question: dangling.question,
        });
        resumedPendingQuestion = dangling.question;
      }
      const danglingWorkMode = extractDanglingWorkModeRequest(manager, sessionId);
      this.clearResumedWorkModeRequestsForSession(input.owner_id, record.context_id, sessionId);
      if (danglingWorkMode) {
        this.resumedWorkModeRequests.set(danglingWorkMode.request.id, {
          owner_id: input.owner_id,
          context_id: record.context_id,
          session_id: sessionId,
          tool_call_id: danglingWorkMode.toolCallId,
          request: danglingWorkMode.request,
        });
        resumedPendingWorkModeRequest = danglingWorkMode.request;
      }
    }
    let goal: BuiltinAgentGoalState | null = null;
    if (activeRun?.status === 'running' && activeSlot?.goalState !== undefined) {
      goal = activeSlot.goalState ? structuredClone(activeSlot.goalState) : null;
    } else {
      const persistedGoal = extractLatestGoalState(manager);
      goal =
        persistedGoal?.status === 'running'
          ? { ...persistedGoal, status: 'paused', reason: 'interrupted' }
          : persistedGoal;
    }
    const executionModeTransition = extractLatestExecutionModeTransition(manager);
    const branch = typeof manager.getBranch === 'function' ? manager.getBranch() : manager.getEntries();
    let modelProfileId: string | undefined;
    let thinkingLevel: string | undefined;
    for (let i = branch.length - 1; i >= 0; i -= 1) {
      const entry = branch[i]!;
      if (
        entry.type === 'custom' &&
        entry.customType === MODEL_SELECTION_ENTRY_TYPE &&
        entry.data &&
        typeof entry.data === 'object'
      ) {
        const data = entry.data as { model_profile_id?: unknown; thinking_level?: unknown };
        if (!modelProfileId && typeof data.model_profile_id === 'string' && data.model_profile_id.trim()) {
          modelProfileId = data.model_profile_id.trim();
        }
        if (!thinkingLevel && typeof data.thinking_level === 'string' && data.thinking_level.trim()) {
          thinkingLevel = data.thinking_level.trim();
        }
        if (modelProfileId && thinkingLevel) break;
      }
    }
    if (!modelProfileId || !thinkingLevel) {
      const ctx = manager.buildSessionContext();
      if (!thinkingLevel && ctx.thinkingLevel) thinkingLevel = ctx.thinkingLevel;
      if (!modelProfileId && ctx.model) {
        if (ctx.model.provider === DUAL_MODEL_VIRTUAL_PROVIDER && ctx.model.modelId === DUAL_MODEL_VIRTUAL_MODEL_ID) {
          modelProfileId = DUAL_MODEL_VIRTUAL_PROFILE_ID;
        } else {
          const matched = this.getConfig().model_profiles.find(
            (item) =>
              isModelProfileConfigured(item) &&
              item.provider === ctx.model?.provider &&
              item.model === ctx.model?.modelId,
          );
          modelProfileId = matched?.id;
        }
      }
    }
    const nextPrompt = extractPersistedNextPrompt(branch);
    return {
      context_id: record.context_id,
      session_id: sessionId,
      messages: extractSessionMessages(manager, activeRun?.run_id),
      ...(activeRun ? { run: activeRun } : {}),
      ...(resumedPendingQuestion ? { pending_question: resumedPendingQuestion } : {}),
      ...(resumedPendingWorkModeRequest ? { pending_work_mode_request: resumedPendingWorkModeRequest } : {}),
      goal,
      execution_mode_transition: executionModeTransition,
      next_prompt: nextPrompt,
      ...(modelProfileId ? { model_profile_id: modelProfileId } : {}),
      ...(thinkingLevel ? { thinking_level: thinkingLevel } : {}),
    };
  }

  async setSessionModelSelection(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
    model?: string;
    thinking?: string;
  }): Promise<{ ok: true }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    if (!record.session_files[input.session_id]) {
      throw Object.assign(new Error(`Agent session not found: ${input.session_id}`), {
        code: 'agent_session_not_found',
      });
    }
    const manager = await this.openSessionManager(record, input.session_id);
    this.cancelPendingNextPrompt(input.owner_id, input.context_id, input.session_id);
    manager.appendCustomEntry(nextPromptEntryType, null);
    const modelProfileId = input.model?.trim() || undefined;
    const thinkingLevel = input.thinking?.trim() || undefined;
    if (modelProfileId || thinkingLevel) {
      manager.appendCustomEntry(MODEL_SELECTION_ENTRY_TYPE, {
        ...(modelProfileId ? { model_profile_id: modelProfileId } : {}),
        ...(thinkingLevel ? { thinking_level: thinkingLevel } : {}),
      });
    }
    if (modelProfileId) {
      try {
        const modelRuntime = await this.getModelRuntime();
        const { model } = this.resolveModelSelection(modelRuntime, modelProfileId, record.profile);
        manager.appendModelChange(model.provider, model.id);
      } catch {
        // Custom entry preserves the requested profile id even if runtime models aren't loaded.
      }
    }
    if (thinkingLevel) {
      manager.appendThinkingLevelChange(thinkingLevel);
    }
    return { ok: true };
  }

  async listPendingQuestionContexts(input: {
    owner_id: string;
    profile?: BuiltinAgentProfileId;
  }): Promise<{ context_ids: string[] }> {
    const contextIds: string[] = [];
    for (const record of this.contexts.values()) {
      if (record.owner_id !== input.owner_id) continue;
      if (input.profile && record.profile !== input.profile) continue;
      const sessionId = record.active_session_id;
      if (!sessionId) continue;

      const activeRun = Array.from(this.runs.values())
        .filter(
          (slot) =>
            slot.state.owner_id === input.owner_id &&
            slot.state.context_id === record.context_id &&
            slot.state.session_id === sessionId,
        )
        .at(-1)?.state;
      if (activeRun?.status === 'running') {
        if (activeRun.pending_question) {
          contextIds.push(record.context_id);
        }
        continue;
      }

      const sessionFile = record.session_files[sessionId];
      if (!sessionFile) continue;
      let fileStats;
      try {
        fileStats = await stat(sessionFile);
      } catch {
        continue;
      }
      const cached = this.danglingAskCache.get(sessionFile);
      if (cached && cached.mtimeMs === fileStats.mtimeMs && cached.size === fileStats.size) {
        if (cached.hasDangling) {
          contextIds.push(record.context_id);
        }
        continue;
      }

      try {
        const manager = SessionManager.open(sessionFile, dirname(sessionFile));
        const hasDangling = Boolean(extractDanglingPendingQuestion(manager, sessionId));
        this.danglingAskCache.set(sessionFile, {
          mtimeMs: fileStats.mtimeMs,
          size: fileStats.size,
          hasDangling,
        });
        if (hasDangling) {
          contextIds.push(record.context_id);
        }
      } catch {
        // Ignore unreadable or corrupt session files when scanning snapshots.
      }
    }
    return { context_ids: contextIds };
  }

  async resetSession(input: {
    owner_id: string;
    context_id: string;
    cwd?: string;
  }): Promise<{ context_id: string; session_id: string }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    this.cancelPendingNextPrompt(input.owner_id, input.context_id);
    this.clearResumedQuestionsForSession(input.owner_id, record.context_id);
    this.clearResumedWorkModeRequestsForSession(input.owner_id, record.context_id);
    const sessionId = randomUUID();
    record.active_session_id = sessionId;
    if (input.cwd) record.cwd = input.cwd;
    record.updated_at = new Date().toISOString();
    await this.openSessionManager(record, sessionId);
    await this.persist();
    return { context_id: record.context_id, session_id: sessionId };
  }

  async readSessionResource(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
    uri: string;
  }): Promise<{ data: string; mime_type: string; size: number; name: string }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    const rawUri = input.uri.trim();
    if (!rawUri || rawUri.includes('\0')) {
      throw Object.assign(new Error('Invalid session resource URI.'), { code: 'invalid_resource_uri' });
    }
    if (rawUri.startsWith(`${TOOL_IMAGE_PROTOCOL}:`)) {
      const ref = parseToolImageReference(rawUri);
      if (!ref) {
        throw Object.assign(new Error('Invalid tool image reference URI.'), { code: 'invalid_resource_uri' });
      }
      const sessionFile = record.session_files[input.session_id];
      const activeSlot = Array.from(this.runs.values())
        .filter(
          (slot) =>
            slot.state.owner_id === input.owner_id &&
            slot.state.context_id === input.context_id &&
            slot.state.session_id === input.session_id,
        )
        .at(-1);
      if (!sessionFile && !activeSlot?.session) {
        throw Object.assign(new Error(`Agent session not found: ${input.session_id}`), {
          code: 'agent_session_not_found',
        });
      }

      const findInMessages = (messages: readonly unknown[]) => {
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          const msg = messages[i] as { role?: unknown; toolCallId?: unknown; content?: unknown } | undefined;
          if (!msg || typeof msg !== 'object') continue;
          if (msg.role === 'toolResult' && msg.toolCallId === ref.toolCallId) {
            const images = extractToolResultImages(msg.content);
            return images[ref.imageIndex];
          }
        }
        return undefined;
      };

      let match = activeSlot?.session?.messages ? findInMessages(activeSlot.session.messages) : undefined;
      if (!match && sessionFile) {
        const manager = SessionManager.open(sessionFile, dirname(sessionFile));
        const entries = typeof manager.getBranch === 'function' ? manager.getBranch() : manager.getEntries();
        const branchMessages = entries.flatMap((entry) =>
          entry.type === 'message' ? [entry.message as unknown] : [],
        );
        match = findInMessages(branchMessages);
      }

      if (!match) {
        throw Object.assign(new Error('Tool image is unavailable in this session.'), {
          code: 'resource_not_found',
        });
      }

      const size = Buffer.byteLength(match.data, 'base64');
      if (size > 25 * 1024 * 1024) {
        throw Object.assign(new Error('Tool image exceeds 25 MiB limit.'), {
          code: 'resource_unavailable',
        });
      }
      const ext =
        match.mimeType === 'image/jpeg'
          ? 'jpg'
          : match.mimeType === 'image/gif'
            ? 'gif'
            : match.mimeType === 'image/webp'
              ? 'webp'
              : 'png';
      return {
        data: match.data,
        mime_type: match.mimeType,
        size,
        name: `tool-image-${ref.imageIndex + 1}.${ext}`,
      };
    }

    if (!isAbsolute(rawUri) && /^[a-z][a-z0-9+.-]*:/i.test(rawUri)) {
      throw Object.assign(new Error('Invalid session resource URI.'), { code: 'invalid_resource_uri' });
    }
    const rootPath = await realpath(record.cwd);
    const candidate = isAbsolute(rawUri) ? resolve(rawUri) : resolve(rootPath, rawUri);
    const targetPath = await realpath(candidate);
    const rel = relative(rootPath, targetPath);
    const isInsideWorkspace = Boolean(rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));

    if (!isInsideWorkspace) {
      const hasConfirmedWorkspaceResource = (messages: readonly unknown[]): boolean =>
        messages.some((message) => {
          if (!message || typeof message !== 'object') return false;
          const msg = message as { role?: unknown; isError?: unknown; details?: unknown };
          if (msg.role !== 'toolResult' || msg.isError === true) return false;
          const details = msg.details;
          if (!details || typeof details !== 'object' || Array.isArray(details)) return false;
          const resources = (details as { workspace_resources?: unknown }).workspace_resources;
          if (!Array.isArray(resources)) return false;
          return resources.some((resource) => {
            if (!resource || typeof resource !== 'object') return false;
            const rec = resource as { type?: unknown; path?: unknown; resolved_path?: unknown };
            return (
              rec.type === 'file' &&
              typeof rec.path === 'string' &&
              isAbsolute(rec.path) &&
              resolve(rec.path) === candidate &&
              typeof rec.resolved_path === 'string' &&
              rec.resolved_path === targetPath
            );
          });
        });

      const activeSlot = Array.from(this.runs.values())
        .filter(
          (slot) =>
            slot.state.owner_id === input.owner_id &&
            slot.state.context_id === input.context_id &&
            slot.state.session_id === input.session_id,
        )
        .at(-1);
      const sessionFile = record.session_files[input.session_id];
      let confirmed = activeSlot?.session?.messages ? hasConfirmedWorkspaceResource(activeSlot.session.messages) : false;
      if (!confirmed && sessionFile) {
        const manager = SessionManager.open(sessionFile, dirname(sessionFile));
        const entries = typeof manager.getBranch === 'function' ? manager.getBranch() : manager.getEntries();
        const branchMessages = entries.flatMap((entry) =>
          entry.type === 'message' ? [entry.message as unknown] : [],
        );
        confirmed = hasConfirmedWorkspaceResource(branchMessages);
      }
      if (!confirmed) {
        throw Object.assign(new Error('Resource path is outside the session workspace.'), {
          code: 'resource_forbidden',
        });
      }
    }

    const MAX_RESOURCE_BYTES = 25 * 1024 * 1024;
    const handle = await open(targetPath, 'r');
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > MAX_RESOURCE_BYTES) {
        throw Object.assign(new Error('Session resource is unavailable or exceeds 25 MiB.'), {
          code: 'resource_unavailable',
        });
      }
      const buffer = Buffer.alloc(info.size + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== info.size) {
        throw Object.assign(new Error('Resource changed while reading.'), {
          code: 'resource_unavailable',
        });
      }
      return {
        data: buffer.subarray(0, bytesRead).toString('base64'),
        mime_type: guessMimeType(targetPath),
        size: bytesRead,
        name: basename(targetPath),
      };
    } finally {
      await handle.close();
    }
  }

  async deleteContext(input: { owner_id: string; context_id: string }): Promise<{ deleted: boolean }> {
    const key = this.contextKey(input.owner_id, input.context_id);
    const existing = this.contexts.get(key);
    const existed = this.contexts.delete(key);
    this.cancelPendingNextPrompt(input.owner_id, input.context_id);
    this.clearFinishedRunsForContext(input.owner_id, input.context_id);
    this.clearResumedQuestionsForSession(input.owner_id, input.context_id);
    this.clearResumedWorkModeRequestsForSession(input.owner_id, input.context_id);
    const sessionDir = existing
      ? this.sessionDirFor(existing)
      : join(this.sessionsRoot, sanitizeSegment(input.owner_id), sanitizeSegment(input.context_id));
    await rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
    if (existed) await this.persist();
    return { deleted: existed };
  }

  async appendEvent(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
    event_id?: string;
    role?: 'user' | 'assistant' | 'system';
    text: string;
  }): Promise<{ appended: true }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    if (input.event_id) {
      record.appended_event_ids = record.appended_event_ids ?? [];
      if (record.appended_event_ids.includes(input.event_id)) return { appended: true };
      record.appended_event_ids.push(input.event_id);
      if (record.appended_event_ids.length > 256) record.appended_event_ids.shift();
      await this.persist();
    }
    const manager = await this.openSessionManager(record, input.session_id);
    const role = input.role === 'assistant' ? 'assistant' : 'user';
    manager.appendMessage({
      role,
      content: [{ type: 'text', text: input.text }],
      timestamp: Date.now(),
    } as Parameters<SessionManager['appendMessage']>[0]);
    return { appended: true };
  }

  private pushRunEvent(
    slot: RunRuntimeSlot,
    type: BuiltinAgentRunEvent['type'],
    payload: Record<string, unknown>,
  ) {
    const event: BuiltinAgentRunEvent = {
      cursor: slot.events.length + 1,
      run_id: slot.state.run_id,
      session_id: slot.state.session_id,
      type,
      created_at: new Date().toISOString(),
      payload,
    };
    slot.events.push(event);
    this.onRunEvent?.(slot.state.owner_id, slot.state.context_id, slot.state.session_id, slot.state.run_id, event);
    for (const wake of slot.waiters) wake();
    slot.waiters.clear();
  }

  private buildNoModelError(): Error {
    const catalogState = this.getModelCatalogState?.();
    if (catalogState?.status === 'unauthenticated') {
      const code = catalogState.error_code === 'unauthorized' ? 'edge_unauthorized' : 'edge_not_connected';
      return Object.assign(
        new Error('Seed Edge gateway is not connected or session expired. Sign in to the enterprise data gateway plugin.'),
        { code },
      );
    }
    if (catalogState?.status === 'error') {
      return Object.assign(
        new Error('Unable to fetch available AI models from Seed Edge. Check your network or VPN connection and try again.'),
        { code: 'edge_models_unavailable' },
      );
    }
    if (catalogState?.status === 'loading') {
      return Object.assign(
        new Error('Enterprise data gateway is still initializing. Please try again in a moment.'),
        { code: 'models_loading' },
      );
    }
    return Object.assign(new Error('No configured AI model is available. Configure a model in Seed Settings.'), {
      code: 'model_not_configured',
    });
  }

  private tryResolveModelSelection(
    modelRuntime: ModelRuntime,
    requestedModelId?: string,
    profileId?: BuiltinAgentProfileId,
  ): { model: Model<Api>; profileId: string; matchedRequested: boolean } | null {
    const config = this.getConfig();
    const shouldUseDualVirtual =
      profileId === 'workbench-build' &&
      config.dual_model_routing?.enabled === true &&
      (requestedModelId === DUAL_MODEL_VIRTUAL_PROFILE_ID ||
        !requestedModelId ||
        requestedModelId === config.default_model_profile_id);
    if (shouldUseDualVirtual) {
      const virtualModel = modelRuntime.getModel(DUAL_MODEL_VIRTUAL_PROVIDER, DUAL_MODEL_VIRTUAL_MODEL_ID);
      if (virtualModel) {
        return { model: virtualModel, profileId: DUAL_MODEL_VIRTUAL_PROFILE_ID, matchedRequested: true };
      }
    }

    if (requestedModelId) {
      const exact = config.model_profiles.find(
        (item) => (item.id === requestedModelId || item.model === requestedModelId) && isModelProfileConfigured(item),
      );
      if (exact) {
        const model = resolveBuiltinModel(modelRuntime, exact);
        if (model) return { model, profileId: exact.id, matchedRequested: true };
      }
      const fallback = resolveDefaultProfile(config);
      if (fallback && isModelProfileConfigured(fallback)) {
        const model = resolveBuiltinModel(modelRuntime, fallback);
        if (model) return { model, profileId: fallback.id, matchedRequested: false };
      }
      return null;
    }

    const defaultProfile = resolveDefaultProfile(config);
    if (!defaultProfile || !isModelProfileConfigured(defaultProfile)) {
      return null;
    }
    const model = resolveBuiltinModel(modelRuntime, defaultProfile);
    if (!model) {
      return null;
    }
    return { model, profileId: defaultProfile.id, matchedRequested: true };
  }

  private resolveModelSelection(
    modelRuntime: ModelRuntime,
    requestedModelId?: string,
    profileId?: BuiltinAgentProfileId,
  ): { model: Model<Api>; profileId: string } {
    const selection = this.tryResolveModelSelection(modelRuntime, requestedModelId, profileId);
    if (!selection) {
      throw this.buildNoModelError();
    }
    return { model: selection.model, profileId: selection.profileId };
  }

  private async prepareSessionRun(
    record: ContextRecord,
    input: {
      owner_id: string;
      profile: BuiltinAgentProfileId;
      session_id: string;
      model?: string;
      thinking?: string;
      skill_ids?: string[];
      event_id?: string;
      mode?: 'chat' | 'task';
      tool_policy?: BuiltinAgentToolPolicy;
      execution_mode?: BuiltinAgentExecutionMode;
      goal?: BuiltinAgentGoalRequest;
      build_mode?: WorkbenchBuildMode;
      question_mode?: BuiltinAgentQuestionMode;
      approval_mode?: BuiltinAgentApprovalMode;
      session_control?: BuiltinAgentSessionControl;
      auth_id?: string;
      annotations?: PreviewAnnotation[];
      browser_annotations?: BrowserElementAnnotation[];
      browser_executor_model?: string;
      browser_tab_id?: string;
      prompt_attachments?: PromptAttachment[];
      append_system_prompt?: string;
      cwd?: string;
      promptImagesCount?: number;
      referencedWorkbenches?: WorkbenchReferenceScopeEntry[];
      extraPriorityDatasetIds?: string[];
    },
  ): Promise<{
    slot: RunRuntimeSlot;
    modelRuntime: ModelRuntime;
    model: Model<Api>;
    cwd: string;
    staticSystemPrompt: string;
    appendPrompts: string[];
    selectedSkillIds: string[];
    selectedSkillPromptBlock: string;
    attachmentContextBlock: string;
    turnContextBlock: string;
    customTools: ToolDefinition[];
    initialActiveToolNames?: string[];
    buildMode: WorkbenchBuildMode;
  }> {
    let modelRuntime = await this.getModelRuntime();
    let selection = this.tryResolveModelSelection(modelRuntime, input.model, input.profile);
    if (!selection || (input.model && !selection.matchedRequested)) {
      modelRuntime = await this.getModelRuntime({ forceRefresh: true });
      selection = this.tryResolveModelSelection(modelRuntime, input.model, input.profile);
    }
    if (!selection) {
      throw this.buildNoModelError();
    }
    const { model, profileId: resolvedProfileId } = selection;
    const modelInputModalities = Array.isArray(model.input) && model.input.length ? model.input : ['text'];
    const supportsImageInput = modelInputModalities.includes('image');
    if ((input.promptImagesCount ?? 0) > 0 && !supportsImageInput) {
      throw Object.assign(
        new Error(
          `当前所选模型「${model.name || model.id}」不支持图片多模态输入，请切换支持视觉的模型，或移除图片附件后重试。`,
        ),
        { code: 'model_image_input_unsupported' },
      );
    }
    const selectedById = await this.skillRegistry.selectByIds(input.skill_ids ?? []);
    const selectedFromPaths = await this.skillRegistry.loadFromPaths(record.skill_paths ?? []);
    const policy = getProfilePolicy(input.profile);
    const effectiveToolPolicy = resolveEffectiveToolPolicy(input.profile, input.tool_policy);
    const allowedAttachmentPaths =
      effectiveToolPolicy === 'attachments_only' && input.prompt_attachments?.length
        ? new Set(
            input.prompt_attachments
              .filter((att): att is Exclude<PromptAttachment, { source: 'temporary' }> => att.source !== 'temporary')
              .map((att) => att.path),
          )
        : undefined;

    let bundledSkillPaths: string[] = [];
    if (
      (input.profile === 'general' || input.profile === 'personal' || input.profile === 'plugin-channel') &&
      effectiveToolPolicy !== 'none'
    ) {
      const rawPluginPaths = (await this.listPluginSkillPaths?.().catch(() => [])) ?? [];
      const candidatePaths = [...rawPluginPaths, ...(record.skill_paths ?? [])];
      for (const candidate of candidatePaths) {
        try {
          const validated = await validatePluginSkillPaths([candidate], 'skill_source');
          bundledSkillPaths.push(...validated);
        } catch {
          // Skip invalid or missing skill paths without failing session startup.
        }
      }
      bundledSkillPaths = [...new Set(bundledSkillPaths)];
    }

    const extractWorkbenchAppId = (contextId: string): string => {
      for (const prefix of ['workbench-build:', 'workbench-copilot:', 'workbench:']) {
        if (contextId.startsWith(prefix)) {
          const rest = contextId.slice(prefix.length).trim();
          return rest && rest !== 'global' ? rest : '';
        }
      }
      return '';
    };

    const cwd = input.cwd || record.cwd;
    const isInteractiveChatUpgrade =
      input.profile === 'general' &&
      input.execution_mode === 'chat' &&
      input.mode !== 'task' &&
      input.question_mode !== 'conversation';
    let chatAllowedToolNames: Set<string> | null = null;
    let customTools: ToolDefinition[] = [];
    let workbenchContextBlock = '';
    let turnContextBlock = '';
    let approvalController: CapabilityApprovalController | undefined;
    let approvalSlot: RunRuntimeSlot | undefined;
    const authId = input.auth_id?.trim() || '';
    const approvalMode: BuiltinAgentApprovalMode = input.approval_mode ?? 'request_approval';
    let approveDynamicTool:
      | ((req: CapabilityApprovalInput) => Promise<import('@motus-ai/seed-sdk').SeedLocalClientCapabilityApproval>)
      | undefined;
    if (
      (input.profile === 'general' ||
        input.profile === 'personal' ||
        input.profile === 'workbench-copilot' ||
        input.profile === 'browser-work') &&
      authId
    ) {
      approvalController = new CapabilityApprovalController((approval) => {
        if (!approvalSlot) return;
        approvalSlot.state = {
          ...approvalSlot.state,
          pending_capability_approval: approval,
        };
        this.pushRunEvent(approvalSlot, 'approval.changed', { approval });
        this.onRunChanged(approvalSlot.state.owner_id, { ...approvalSlot.state });
        for (const wake of approvalSlot.waiters) wake();
      });
      const smartTieredApproval =
        input.profile === 'personal' || input.profile === 'workbench-copilot' || input.profile === 'browser-work';
      approveDynamicTool = (req) => {
        const enrichedReq = { ...req, authorizationId: authId, ...(cwd && !req.cwd ? { cwd } : {}) };
        const classification = approvalController!.classify(enrichedReq);
        const autoApprove =
          approvalMode === 'full_access' ||
          (approvalMode === 'auto_write' && req.risk === 'write') ||
          (approvalMode === 'request_approval' &&
            smartTieredApproval &&
            classification.riskTier === 'local_reversible');
        return autoApprove
          ? Promise.resolve(approvalController!.allow(enrichedReq))
          : approvalController!.request(enrichedReq);
      };
    }

    const toolCreditReceipts = new ToolCreditReceipts();
    const toolBuildOptions = {
      supportsImageInput,
      cwd,
      ...(authId ? { authId } : {}),
      sessionId: input.session_id,
      ...(allowedAttachmentPaths ? { allowedAttachmentPaths } : {}),
      ...(approveDynamicTool ? { approve: approveDynamicTool } : {}),
      onErrorReceipt: toolCreditReceipts.capture,
    };

    let dynamicDescriptors: DynamicAgentToolDescriptor[] = [];
    let addedDynamicToolNames: Set<string> | undefined;
    const referencedWorkbenches = input.referencedWorkbenches ? [...input.referencedWorkbenches] : [];
    const buildWorkbenchPlaybooksLoader = (targetAppId?: string | null) => {
      if (!this.invokeWorkbench) return undefined;
      const invokeWb = this.invokeWorkbench;
      const loadForApp = async (
        appId: string,
        workbenchName?: string,
      ): Promise<import('./browser-subagent.mjs').WorkbenchBundledPlaybookFile[]> => {
        try {
          const inspectRes = (await invokeWb({
            type: 'app.inspect',
            appId,
            files: [],
            includeCatalog: false,
            includeUiCatalog: false,
          })) as { app?: { fileList?: string[]; name?: string } | null };
          const resolvedName = workbenchName || inspectRes?.app?.name || appId;
          const playbookPaths = (inspectRes?.app?.fileList ?? []).filter((rel) =>
            /^playbooks\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.ya?ml$/i.test(rel),
          );
          if (playbookPaths.length === 0) return [];
          const loaded = await Promise.all(
            playbookPaths.slice(0, 20).map(async (rel) => {
              try {
                const fileRes = (await invokeWb({
                  type: 'app.read_file',
                  appId,
                  path: rel,
                  source: 'auto',
                  startLine: 1,
                  endLine: 600,
                })) as { content?: string; lines?: string[] };
                const yaml = Array.isArray(fileRes?.lines)
                  ? fileRes.lines.join('\n')
                  : typeof fileRes?.content === 'string'
                    ? fileRes.content
                    : '';
                if (!yaml.trim()) return null;
                const slug = rel.replace(/^playbooks\//i, '').replace(/\.ya?ml$/i, '');
                return { slug, path: rel, yaml, appId, workbenchName: resolvedName };
              } catch {
                return null;
              }
            }),
          );
          return loaded.filter(
            (item): item is NonNullable<typeof item> => item !== null,
          );
        } catch {
          return [];
        }
      };

      if (targetAppId) {
        return () => loadForApp(targetAppId);
      }

      // Cross-workbench loader for Home (`personal`) & Delegate (`browser-work`):
      // discovers `playbooks/*.yaml` across all workbenches in the active org scope.
      return async (): Promise<import('./browser-subagent.mjs').WorkbenchBundledPlaybookFile[]> => {
        try {
          const snap = (await invokeWb({ type: 'snapshot' })) as {
            manifest?: { apps?: Array<{ id?: string; name?: string }> };
            apps?: Array<{ id?: string; name?: string }>;
          } | null;
          const apps = (snap?.manifest?.apps ?? snap?.apps ?? [])
            .filter((item): item is { id: string; name?: string } => typeof item?.id === 'string' && Boolean(item.id.trim()))
            .slice(0, 32);
          if (apps.length === 0) return [];
          const perApp = await Promise.all(apps.map((app) => loadForApp(app.id, app.name)));
          return perApp.flat().slice(0, 48);
        } catch {
          return [];
        }
      };
    };

    if (input.profile === 'workbench-build' && this.invokeWorkbench) {
      const targetAppId = extractWorkbenchAppId(record.context_id);
      customTools = buildWorkbenchBuildTools(this.invokeWorkbench, {
        supportsImageInput,
        ...(targetAppId ? { appId: targetAppId } : {}),
        referencedWorkbenches,
      });
      try {
        const inspection = (await this.invokeWorkbench({
          type: 'app.inspect',
          ...(targetAppId ? { appId: targetAppId, files: ['meta.json', 'AGENTS.md'] } : {}),
          includeCatalog: true,
          includeUiCatalog: true,
        })) as Parameters<typeof formatWorkbenchStaticContext>[0];
        workbenchContextBlock = formatWorkbenchStaticContext(inspection, {
          ...(input.extraPriorityDatasetIds?.length
            ? { extraPriorityDatasetIds: input.extraPriorityDatasetIds }
            : {}),
        });
        turnContextBlock = formatWorkbenchTurnState(inspection, 'build');
      } catch {
        // Proceed with tools even if workbench has not been initialized yet.
        if (targetAppId) {
          workbenchContextBlock = `Active Target App ID: ${targetAppId}`;
        }
      }
    } else if (input.profile === 'workbench-copilot' && this.invokeWorkbench) {
      const targetAppId = extractWorkbenchAppId(record.context_id);
      const headlessConsult = input.owner_id === 'builtin.personal.consult' || input.mode === 'task';
      customTools = buildWorkbenchCopilotTools(this.invokeWorkbench, {
        supportsImageInput,
        ...(targetAppId ? { appId: targetAppId } : {}),
        referencedWorkbenches,
        headless: headlessConsult,
      });
      try {
        const [inspection, copilotState] = await Promise.all([
          this.invokeWorkbench({
            type: 'app.inspect',
            ...(targetAppId ? { appId: targetAppId, files: ['meta.json', 'AGENTS.md'] } : {}),
            includeCatalog: true,
            includeUiCatalog: false,
          }) as Promise<{
            manifest?: { activeAppId?: string; apps?: Array<{ id: string; name: string }> };
            app?: { appId: string; files?: Record<string, string>; ddl?: string[] } | null;
            dataCatalogMd?: string;
          }>,
          !headlessConsult && targetAppId
            ? (this.invokeWorkbench({ type: 'copilot.state.get', appId: targetAppId }).catch(() => null) as Promise<{
                actions?: Array<{ name: string; description: string; parameters?: Record<string, unknown> }>;
                context?: Record<string, unknown>;
                copilot?: WorkbenchCopilotConfig | null;
              } | null>)
            : Promise.resolve(null),
        ]);
        const copilotInput = {
          ...(targetAppId ? { appId: targetAppId } : {}),
          ...inspection,
          copilotState,
        };
        workbenchContextBlock = formatWorkbenchCopilotStaticContext(copilotInput, {
          ...(input.extraPriorityDatasetIds?.length
            ? { extraPriorityDatasetIds: input.extraPriorityDatasetIds }
            : {}),
        });
        turnContextBlock = formatWorkbenchTurnState(copilotInput, 'copilot');
      } catch {
        if (targetAppId) {
          workbenchContextBlock = `Active Target App ID: ${targetAppId}`;
        }
      }
    } else if (input.profile === 'personal') {
      if (this.invokePersonal) {
        const personalApprove =
          approveDynamicTool ??
          (input.mode === 'task'
            ? async (req: CapabilityApprovalInput) => {
                throw new Error(
                  `后台定时任务处于无人值守模式，禁止自动执行「${req.methodLabel}」等写操作；请将具体行动建议写入简报卡片，等待用户确认后再执行。`,
                );
              }
            : undefined);
        customTools = buildPersonalAgentTools(this.invokePersonal, {
          ...(authId ? { authId } : {}),
          ...(personalApprove ? { approve: personalApprove } : {}),
        });
      }
      if (this.invokeWorkbench && effectiveToolPolicy !== 'none') {
        const localFileTools = buildWorkbenchLocalFileTools(this.invokeWorkbench, supportsImageInput);
        const existingNames = new Set(customTools.map((tool) => tool.name));
        for (const tool of localFileTools) {
          if (!existingNames.has(tool.name)) {
            customTools.push(tool);
            existingNames.add(tool.name);
          }
        }
      }
      if (effectiveToolPolicy !== 'none' && this.invokeDynamicTool) {
        dynamicDescriptors = await this.listDynamicTools();
        const personalDynamicBuildOptions =
          !approveDynamicTool && input.mode === 'task'
            ? {
                ...toolBuildOptions,
                approve: async (req: CapabilityApprovalInput) => {
                  throw new Error(
                    `后台定时任务处于无人值守模式，禁止自动执行「${req.methodLabel}」等外部写操作；请将具体行动建议写入简报卡片，等待用户确认后再执行。`,
                  );
                },
              }
            : toolBuildOptions;
        const dynamicTools = buildSeedAgentTools(
          dynamicDescriptors,
          effectiveToolPolicy,
          this.invokeDynamicTool,
          personalDynamicBuildOptions,
        );
        const existingNames = new Set(customTools.map((tool) => tool.name));
        addedDynamicToolNames = new Set<string>();
        for (const tool of dynamicTools) {
          if (!existingNames.has(tool.name)) {
            customTools.push(tool);
            existingNames.add(tool.name);
            addedDynamicToolNames.add(tool.name);
          }
        }
        // Enable Home Personal Agent (`personal`) to run background web tasks, save 0-Token playbooks,
        // and execute both personal & cross-workbench bundled (`workbench:<slug>`) playbooks seamlessly.
        const loadAllWorkbenchPlaybooks = buildWorkbenchPlaybooksLoader(null);
        const personalBrowserOptions = {
          cwd,
          dataPath: this.dataPath,
          modelRuntime,
          getConfig: this.getConfig,
          fallbackModel: model,
          fallbackProfileId: resolvedProfileId,
          ...(input.browser_executor_model ? { explicitExecutorModelId: input.browser_executor_model } : {}),
          ...(authId ? { authId } : {}),
          sessionId: input.session_id,
          invokeDynamicTool: this.invokeDynamicTool,
          ...(personalDynamicBuildOptions.approve ? { approve: personalDynamicBuildOptions.approve } : {}),
          ...(loadAllWorkbenchPlaybooks ? { loadWorkbenchPlaybooks: loadAllWorkbenchPlaybooks } : {}),
          onProgress: (ev: import('./browser-subagent.mts').BrowserSubagentProgressEvent) => {
            if (!approvalSlot) return;
            this.pushRunEvent(approvalSlot, 'browser_subagent.progress', ev);
          },
        };
        if (!existingNames.has('browser_task')) {
          customTools.push(this.browserSubagentPool.createCoordinatorTaskTool(personalBrowserOptions));
          existingNames.add('browser_task');
        }
        for (const pbTool of this.browserSubagentPool.createPlaybookTools(personalBrowserOptions)) {
          if (!existingNames.has(pbTool.name)) {
            customTools.push(pbTool);
            existingNames.add(pbTool.name);
          }
        }
      }
    } else if (input.profile === 'browser-work' && this.invokeDynamicTool) {
      const loadAllWorkbenchPlaybooks = buildWorkbenchPlaybooksLoader(null);
      const browserWorkOptions = {
        cwd,
        dataPath: this.dataPath,
        modelRuntime,
        getConfig: this.getConfig,
        fallbackModel: model,
        fallbackProfileId: resolvedProfileId,
        ...(input.browser_executor_model ? { explicitExecutorModelId: input.browser_executor_model } : {}),
        ...(input.browser_tab_id ? { defaultTabId: input.browser_tab_id } : {}),
        ...(authId ? { authId } : {}),
        sessionId: input.session_id,
        invokeDynamicTool: this.invokeDynamicTool,
        ...(approveDynamicTool ? { approve: approveDynamicTool } : {}),
        ...(loadAllWorkbenchPlaybooks ? { loadWorkbenchPlaybooks: loadAllWorkbenchPlaybooks } : {}),
        onProgress: (ev: import('./browser-subagent.mts').BrowserSubagentProgressEvent) => {
          if (!approvalSlot) return;
          this.pushRunEvent(approvalSlot, 'browser_subagent.progress', ev);
        },
      };
      customTools = [
        this.browserSubagentPool.createCoordinatorTaskTool(browserWorkOptions),
        ...this.browserSubagentPool.createPlaybookTools(browserWorkOptions),
      ];
      if (effectiveToolPolicy !== 'none') {
        dynamicDescriptors = await this.listDynamicTools();
        const dynamicTools = buildSeedAgentTools(
          dynamicDescriptors,
          effectiveToolPolicy,
          this.invokeDynamicTool,
          toolBuildOptions,
        );
        const existingNames = new Set(customTools.map((tool) => tool.name));
        addedDynamicToolNames = new Set<string>();
        for (const tool of dynamicTools) {
          if (!existingNames.has(tool.name)) {
            customTools.push(tool);
            existingNames.add(tool.name);
            addedDynamicToolNames.add(tool.name);
          }
        }
      }
    } else if (isInteractiveChatUpgrade && this.invokeDynamicTool) {
      dynamicDescriptors = await this.listDynamicTools();
      customTools = buildSeedAgentTools(dynamicDescriptors, 'default', this.invokeDynamicTool, toolBuildOptions);
      chatAllowedToolNames = new Set(filterToolsByPolicy(dynamicDescriptors, 'chat').map(resolveToolName));
    } else if (effectiveToolPolicy !== 'none' && this.invokeDynamicTool) {
      dynamicDescriptors = await this.listDynamicTools();
      customTools = buildSeedAgentTools(dynamicDescriptors, effectiveToolPolicy, this.invokeDynamicTool, toolBuildOptions);
    }

    if (
      input.profile === 'workbench-build' &&
      effectiveToolPolicy !== 'none' &&
      this.invokeDynamicTool
    ) {
      const targetAppId = extractWorkbenchAppId(record.context_id);
      const descriptors = await this.listDynamicTools();
      const dynamicTools = buildSeedAgentTools(
        filterWorkbenchDynamicTools(descriptors),
        effectiveToolPolicy,
        this.invokeDynamicTool,
        {
          supportsImageInput,
          cwd,
        },
      );
      const existingNames = new Set(customTools.map((tool) => tool.name));
      for (const tool of dynamicTools) {
        if (!existingNames.has(tool.name)) {
          customTools.push(tool);
          existingNames.add(tool.name);
        }
      }
      // Allow Workbench Builder to inspect & execute both personal and workbench-bundled (`playbooks/*.yaml`) playbooks
      const loadWorkbenchPlaybooks = buildWorkbenchPlaybooksLoader(targetAppId);
      for (const pbTool of this.browserSubagentPool.createPlaybookTools({
        cwd,
        dataPath: this.dataPath,
        modelRuntime,
        getConfig: this.getConfig,
        fallbackModel: model,
        fallbackProfileId: resolvedProfileId,
        ...(authId ? { authId } : {}),
        sessionId: input.session_id,
        invokeDynamicTool: this.invokeDynamicTool,
        ...(approveDynamicTool ? { approve: approveDynamicTool } : {}),
        ...(loadWorkbenchPlaybooks ? { loadWorkbenchPlaybooks } : {}),
      })) {
        if (!existingNames.has(pbTool.name)) {
          customTools.push(pbTool);
          existingNames.add(pbTool.name);
        }
      }
    } else if (
      input.profile === 'workbench-copilot' &&
      effectiveToolPolicy !== 'none' &&
      this.invokeDynamicTool
    ) {
      const targetAppId = extractWorkbenchAppId(record.context_id);
      const rawDynamicDescriptors = await this.listDynamicTools();
      dynamicDescriptors = rawDynamicDescriptors.filter((item) => !isWorkbenchExcludedDynamicTool(item));
      const dynamicTools = buildSeedAgentTools(
        dynamicDescriptors,
        effectiveToolPolicy,
        this.invokeDynamicTool,
        toolBuildOptions,
      );
      const existingNames = new Set(customTools.map((tool) => tool.name));
      addedDynamicToolNames = new Set<string>();
      for (const tool of dynamicTools) {
        if (!existingNames.has(tool.name)) {
          customTools.push(tool);
          existingNames.add(tool.name);
          addedDynamicToolNames.add(tool.name);
        }
      }
      // Allow Workbench Business Copilot to run both workbench-bundled (`workbench:<slug>`) and @-referenced Delegate YAML playbooks
      const loadWorkbenchPlaybooks = buildWorkbenchPlaybooksLoader(targetAppId);
      for (const pbTool of this.browserSubagentPool.createPlaybookTools({
        cwd,
        dataPath: this.dataPath,
        modelRuntime,
        getConfig: this.getConfig,
        fallbackModel: model,
        fallbackProfileId: resolvedProfileId,
        ...(authId ? { authId } : {}),
        sessionId: input.session_id,
        invokeDynamicTool: this.invokeDynamicTool,
        ...(approveDynamicTool ? { approve: approveDynamicTool } : {}),
        ...(loadWorkbenchPlaybooks ? { loadWorkbenchPlaybooks } : {}),
      })) {
        if (!existingNames.has(pbTool.name)) {
          customTools.push(pbTool);
          existingNames.add(pbTool.name);
        }
      }
    }

    const deferredMetadata =
      input.profile === 'workbench-copilot'
        ? extractWorkbenchCopilotDeferredToolMetadata(dynamicDescriptors, effectiveToolPolicy).filter((item) =>
            addedDynamicToolNames?.has(item.name),
          )
        : input.profile === 'personal'
          ? extractPersonalDeferredToolMetadata(dynamicDescriptors, effectiveToolPolicy).filter((item) =>
              addedDynamicToolNames?.has(item.name),
            )
          : input.profile === 'general' || (input.profile === 'plugin-channel' && input.mode === 'task')
            ? extractTaskChannelDeferredToolMetadata(
                dynamicDescriptors,
                isInteractiveChatUpgrade ? 'default' : effectiveToolPolicy,
              )
            : !input.profile.startsWith('workbench-')
              ? extractDeferredToolMetadata(dynamicDescriptors)
              : [];
    const deferredTools = deferredMetadata.length > 0 ? new DeferredCapabilityTools() : undefined;
    if (deferredMetadata.length > 0) {
      const deferredNameSet = new Set(
        deferredMetadata.filter((item) => item.deferLoading).map((item) => item.name),
      );
      if (deferredNameSet.size > 0) {
        customTools = customTools.map((tool) =>
          deferredNameSet.has(tool.name) ? { ...tool, exposure: 'deferred' as const } : tool,
        );
      }
    }
    const sessionControlMode = normalizeSessionControl(input.session_control);
    const sessionControl =
      !input.profile.startsWith('workbench-') &&
      sessionControlMode === 'agent' &&
      effectiveToolPolicy !== 'none'
        ? new SessionControlExtension()
        : undefined;

    const runId = randomUUID();
    const state: BuiltinAgentRunState = {
      run_id: runId,
      context_id: record.context_id,
      session_id: input.session_id,
      owner_id: input.owner_id,
      profile: input.profile,
      status: 'running',
      started_at: new Date().toISOString(),
      ...(input.event_id ? { event_id: input.event_id } : {}),
      ...(input.execution_mode ? { execution_mode: input.execution_mode } : {}),
    };
    const slot: RunRuntimeSlot = {
      state,
      events: [],
      waiters: new Set(),
      abortController: new AbortController(),
      ...(approvalController ? { approvalController } : {}),
      toolCreditReceipts,
      ...(deferredTools ? { deferredTools, deferredMetadata } : {}),
      ...(sessionControl ? { sessionControl } : {}),
      ...(input.execution_mode ? { executionMode: input.execution_mode } : {}),
      ...(input.profile === 'workbench-build' || input.profile === 'workbench-copilot'
        ? { referencedWorkbenches }
        : {}),
    };
    if (sessionControl) {
      customTools.push(sessionControl.tool);
      if (isInteractiveChatUpgrade) {
        chatAllowedToolNames ??= new Set();
        chatAllowedToolNames.add(sessionControlToolName);
      }
    }
    approvalSlot = slot;
    const buildMode: WorkbenchBuildMode =
      input.profile === 'workbench-build' && input.build_mode === 'plan'
        ? 'plan'
        : 'direct';
    if (input.profile === 'workbench-build') {
      customTools.push(buildWorkbenchUpdateStepsTool());
    }
    const allowInteractiveQuestions =
      policy.allowInteractiveQuestions &&
      input.mode !== 'task' &&
      input.question_mode !== 'conversation';
    if (
      allowInteractiveQuestions &&
      (input.profile === 'workbench-build' || input.profile === 'workbench-copilot')
    ) {
      customTools.push(
        buildInteractiveQuestionTool((request, signal) => this.requestRunQuestion(slot, request, signal)),
      );
      if (input.profile === 'workbench-build' && buildMode !== 'direct') {
        customTools.push(
          buildPresentPlanTool((request, signal) => this.requestRunQuestion(slot, request, signal)),
        );
      }
    } else if (allowInteractiveQuestions) {
      customTools.push(
        buildGeneralAskUserTool((request, signal) => this.requestRunQuestion(slot, request, signal)),
      );
    }
    if (input.goal) {
      const goalExtension = new GoalExtension((goalState) => {
        slot.goalState = goalState;
        slot.state = { ...slot.state, goal: goalState };
        this.pushRunEvent(slot, 'goal.changed', { goal: goalState });
        this.onRunChanged(slot.state.owner_id, { ...slot.state });
      });
      slot.goalExtension = goalExtension;
      customTools.push(goalExtension.tool);
    }
    if (policy.allowMemoryRead && effectiveToolPolicy !== 'none') {
      const memoryEnabled = record.visibility !== 'shared';
      const memoryExtension = new GlobalMemoryExtension({
        store: this.memoryStore,
        mode: () => this.memoryStore.getMode(),
      });
      slot.memoryExtension = memoryExtension;
      if (memoryEnabled) {
        const searchTool = memoryExtension.tools.find((tool) => tool.name === 'search_memories');
        if (searchTool) {
          customTools.push(searchTool);
          if (isInteractiveChatUpgrade) {
            chatAllowedToolNames ??= new Set();
            chatAllowedToolNames.add(searchTool.name);
          }
        }
        const canWriteMemory =
          policy.allowMemoryWrite &&
          effectiveToolPolicy !== 'chat' &&
          effectiveToolPolicy !== 'read_only' &&
          effectiveToolPolicy !== 'attachments_only';
        if (canWriteMemory) {
          for (const tool of memoryExtension.tools) {
            if (tool.name !== 'search_memories') {
              customTools.push(tool);
            }
          }
        }
      }
    }
    if (input.profile !== 'workbench-run' && effectiveToolPolicy !== 'none') {
      const timeTool = createCurrentTimeTool();
      const locationTool = createCurrentLocationTool({
        resolveLocation: this.resolveCurrentLocation,
      });
      customTools.push(timeTool, locationTool);
      if (isInteractiveChatUpgrade) {
        chatAllowedToolNames ??= new Set();
        chatAllowedToolNames.add(timeTool.name);
        chatAllowedToolNames.add(locationTool.name);
      }
    }
    if (
      (input.profile === 'general' || input.profile === 'personal' || input.profile === 'plugin-channel') &&
      effectiveToolPolicy !== 'none'
    ) {
      const readSkillTool = createSkillResourceTool(this.skillRegistry, bundledSkillPaths);
      const canWriteSkills =
        input.profile === 'general' &&
        Boolean(approveDynamicTool) &&
        effectiveToolPolicy !== 'chat' &&
        effectiveToolPolicy !== 'read_only' &&
        effectiveToolPolicy !== 'attachments_only';
      const promptAttachmentsForSkills = normalizePromptAttachmentsInput(input.prompt_attachments);
      const skillTools = createSkillTools(
        this.skillRegistry,
        canWriteSkills
          ? {
              approve: approveDynamicTool,
              authorizationId: () => authId,
              resolveAttachment: async (name) => {
                const match = promptAttachmentsForSkills.find((item) => item.name === name);
                if (!match) return undefined;
                if (match.source === 'temporary') {
                  return await this.attachmentStore.readRaw(match.attachment_id, authId);
                }
                return {
                  kind: 'local',
                  path: match.path,
                  ...(match.source === 'workspace' ? { workspace: cwd } : {}),
                };
              },
              onChanged: async () => {
                this.onSkillsChanged?.();
              },
            }
          : undefined,
      );
      const listSkillsTool = skillTools.find((tool) => tool.name === 'skills_list')!;
      customTools.push(readSkillTool, ...skillTools);
      if (authId && input.profile === 'general') {
        const attTool = createAttachmentTool(this.attachmentStore, () => authId);
        customTools.push(attTool);
        if (isInteractiveChatUpgrade) {
          chatAllowedToolNames ??= new Set();
          chatAllowedToolNames.add(attTool.name);
        }
      }
      if (isInteractiveChatUpgrade) {
        chatAllowedToolNames ??= new Set();
        chatAllowedToolNames.add(readSkillTool.name);
        chatAllowedToolNames.add(listSkillsTool.name);
      }
    }
    let initialActiveToolNames: string[] | undefined;
    if (isInteractiveChatUpgrade) {
      customTools.push(
        buildWorkModeRequestTool((toolCallId, reason, signal) =>
          this.requestRunWorkMode(slot, toolCallId, reason, signal),
        ),
      );
      chatAllowedToolNames ??= new Set();
      const chatSet = chatAllowedToolNames;
      initialActiveToolNames = customTools
        .map((tool) => tool.name)
        .filter((name) => chatSet.has(name) || name === 'ask_user' || name === WORK_MODE_REQUEST_TOOL_NAME);
      slot.workActiveToolNames = customTools
        .map((tool) => tool.name)
        .filter((name) => name !== WORK_MODE_REQUEST_TOOL_NAME);
    }
    this.runs.set(runId, slot);
    if (input.event_id) {
      this.eventIds.set(`${input.owner_id}\0${record.context_id}\0${input.event_id}`, runId);
    }
    this.pushRunEvent(slot, 'run.started', {
      profile: input.profile,
      tool_count: initialActiveToolNames ? initialActiveToolNames.length : customTools.length,
    });
    this.onRunChanged(input.owner_id, { ...state });
    void this.persist();

    const appendPrompts: string[] = [];
    if (selectedFromPaths.length) {
      appendPrompts.push(selectedFromPaths.map((skill) => `## Skill: ${skill.name}\n${skill.content}`).join('\n\n'));
    }
    if (input.profile !== 'workbench-run' && effectiveToolPolicy !== 'none') {
      appendPrompts.push(currentTimePrompt);
      appendPrompts.push(currentLocationPrompt);
    }
    if (
      (input.profile === 'general' || input.profile === 'personal' || input.profile === 'plugin-channel') &&
      effectiveToolPolicy !== 'none'
    ) {
      appendPrompts.push(skillManagementPrompt);
      const catalogPrompt = skillCatalogForSeed(
        [this.skillRegistry.rootPath(), ...bundledSkillPaths],
        cwd,
        join(this.dataPath, 'pi-agent'),
      );
      if (catalogPrompt.trim()) {
        appendPrompts.push(catalogPrompt);
      }
    }
    if (selectedById.length && input.profile !== 'general') {
      appendPrompts.push(selectedById.map((skill) => `## Skill: ${skill.name}\n${skill.content}`).join('\n\n'));
    }
    const selectedSkillIds = input.profile === 'general' ? selectedById.map((skill) => skill.id) : [];
    const selectedSkillPromptBlock =
      selectedSkillIds.length > 0
        ? [
            `<!-- motusai:selected-skills:${JSON.stringify(selectedSkillIds)} -->`,
            ...selectedById.map(
              (skill) =>
                `<skill name="${skill.name.replace(/"/g, '&quot;')}" location="${join(skill.directory, 'SKILL.md').replace(/"/g, '&quot;')}">\n${skill.content}\n</skill>`,
            ),
          ].join('\n\n')
        : '';
    if (policy.allowInteractiveQuestions && !input.profile.startsWith('workbench-')) {
      appendPrompts.push(askUserPrompt);
    }
    if (workbenchContextBlock) {
      appendPrompts.push(workbenchContextBlock);
    }
    if (isInteractiveChatUpgrade) {
      appendPrompts.push(CHAT_MODE_UPGRADE_GUIDANCE);
    }
    if (input.append_system_prompt?.trim()) {
      appendPrompts.push(input.append_system_prompt.trim());
    }

    const activeNamesForAttachments = new Set(
      initialActiveToolNames ?? customTools.map((tool) => tool.name),
    );
    const attachmentContextBlock = input.prompt_attachments?.length
      ? formatPromptAttachmentContextBlock(
          input.prompt_attachments,
          dynamicDescriptors,
          modelInputModalities,
          activeNamesForAttachments,
          slot.workActiveToolNames ? new Set(slot.workActiveToolNames) : undefined,
        )
      : '';

    return {
      slot,
      modelRuntime,
      model,
      cwd,
      staticSystemPrompt: policy.systemPromptPrefix,
      appendPrompts,
      selectedSkillIds,
      selectedSkillPromptBlock,
      attachmentContextBlock,
      turnContextBlock,
      customTools,
      ...(initialActiveToolNames ? { initialActiveToolNames } : {}),
      buildMode,
    };
  }

  async submitMessage(input: {
    owner_id: string;
    profile: BuiltinAgentProfileId;
    context_id: string;
    session_id: string;
    text: string;
    model?: string;
    thinking?: string;
    skill_ids?: string[];
    attachments?: WorkbenchBuildAttachment[] | unknown[];
    event_id?: string;
    mode?: 'chat' | 'task';
    tool_policy?: BuiltinAgentToolPolicy;
    execution_mode?: BuiltinAgentExecutionMode;
    goal?: BuiltinAgentGoalRequest;
    build_mode?: WorkbenchBuildMode;
    question_mode?: BuiltinAgentQuestionMode;
    approval_mode?: BuiltinAgentApprovalMode;
    session_control?: BuiltinAgentSessionControl;
    auth_id?: string;
    annotations?: unknown[];
    browser_annotations?: BrowserElementAnnotation[];
    browser_executor_model?: string;
    browser_tab_id?: string;
    prompt_attachments?: unknown[];
    append_system_prompt?: string;
    organization_id?: string | null;
    cwd?: string;
  }): Promise<{ run_id: string; session_id: string; status: BuiltinAgentRunState['status'] }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    const sessionControlMode = normalizeSessionControl(input.session_control);
    if (input.event_id && sessionControlMode === 'agent') {
      throw Object.assign(new Error('Background events require text and manual session control.'), {
        code: 'invalid_request',
      });
    }
    if (input.event_id) {
      const idempotencyKey = `${input.owner_id}\0${input.context_id}\0${input.event_id}`;
      const existingRunId = this.eventIds.get(idempotencyKey);
      const existingSlot = existingRunId ? this.runs.get(existingRunId) : undefined;
      if (existingSlot) {
        return {
          run_id: existingSlot.state.run_id,
          session_id: existingSlot.state.session_id,
          status: existingSlot.state.status,
        };
      }
    }

    if (input.goal || input.execution_mode) {
      const manager = await this.openSessionManager(record, input.session_id);
      const existingGoal = extractLatestGoalState(manager);
      if (!input.goal && existingGoal && !['completed', 'cancelled'].includes(existingGoal.status)) {
        throw Object.assign(new Error('Resume or cancel the current Goal before changing execution mode.'), {
          code: 'invalid_request',
        });
      }
      if (input.goal?.kind === 'start') {
        if (existingGoal && !['completed', 'cancelled'].includes(existingGoal.status)) {
          throw Object.assign(new Error('Resume or cancel the current Goal before starting another.'), {
            code: 'invalid_request',
          });
        }
        if (!input.text.trim() || input.text.length > 20_000) {
          throw Object.assign(new Error('Goal objective must contain 1–20000 characters.'), {
            code: 'invalid_request',
          });
        }
      } else if (input.goal?.kind === 'resume') {
        if (!existingGoal || !['paused', 'blocked'].includes(existingGoal.status)) {
          throw Object.assign(new Error('No paused Goal is available to resume.'), {
            code: 'invalid_request',
          });
        }
      }
    }

    const rawAttachments = Array.isArray(input.attachments) ? input.attachments : [];
    const workbenchReferenceMode =
      input.profile === 'workbench-build'
        ? 'build'
        : input.profile === 'workbench-copilot'
          ? 'copilot'
          : undefined;
    const referencedWorkbenches = workbenchReferenceMode
      ? extractWorkbenchReferenceScopes(rawAttachments, workbenchReferenceMode)
      : [];
    const extraPriorityDatasetIds = extractReferencedDatasetIds(rawAttachments);
    const promptAttachments = normalizePromptAttachmentsInput(input.prompt_attachments);
    const validatedAnnotations = normalizePreviewAnnotations(input.annotations);
    const previewPayload = buildPromptAttachmentsPayload(
      input.text,
      rawAttachments,
      '',
      input.profile.startsWith('workbench-') || input.profile === 'personal',
      workbenchReferenceMode,
    );

    const prepared = await this.prepareSessionRun(record, {
      owner_id: input.owner_id,
      profile: input.profile,
      session_id: input.session_id,
      model: input.model,
      thinking: input.thinking,
      skill_ids: input.skill_ids,
      event_id: input.event_id,
      mode: input.mode,
      tool_policy: input.tool_policy,
      execution_mode: input.execution_mode,
      goal: input.goal,
      build_mode: input.build_mode,
      question_mode: input.question_mode,
      approval_mode: input.approval_mode,
      session_control: sessionControlMode,
      auth_id: input.auth_id,
      annotations: validatedAnnotations,
      ...(input.browser_annotations?.length ? { browser_annotations: input.browser_annotations } : {}),
      ...(input.browser_executor_model ? { browser_executor_model: input.browser_executor_model } : {}),
      ...(input.browser_tab_id ? { browser_tab_id: input.browser_tab_id } : {}),
      prompt_attachments: promptAttachments,
      append_system_prompt: input.append_system_prompt,
      cwd: input.cwd,
      promptImagesCount: previewPayload.promptImages.length,
      ...(referencedWorkbenches.length ? { referencedWorkbenches } : {}),
      ...(extraPriorityDatasetIds.length ? { extraPriorityDatasetIds } : {}),
    });

    const { effectiveText: attachmentText, promptImages } = buildPromptAttachmentsPayload(
      input.text,
      rawAttachments,
      prepared.turnContextBlock,
      input.profile.startsWith('workbench-') || input.profile === 'personal',
      workbenchReferenceMode,
    );
    const textWithPromptAttachments = prepared.attachmentContextBlock
      ? `${attachmentText}\n\n${prepared.attachmentContextBlock}`
      : attachmentText;
    const effectiveText = prepared.selectedSkillPromptBlock
      ? `${prepared.selectedSkillPromptBlock}\n\n${textWithPromptAttachments}`
      : textWithPromptAttachments;

    const attachmentNames = [
      ...rawAttachments
        .map((item) =>
          item && typeof item === 'object' && 'name' in item && typeof item.name === 'string'
            ? item.name.trim()
            : '',
        )
        .filter(Boolean),
      ...promptAttachments.map((item) => item.name),
    ];

    void this.executeRun(record, prepared.slot, {
      mode: 'prompt',
      modelRuntime: prepared.modelRuntime,
      model: prepared.model,
      cwd: prepared.cwd,
      text: effectiveText,
      rawUserText: input.text,
      attachmentNames,
      annotations: validatedAnnotations,
      ...(input.browser_annotations?.length ? { browserAnnotations: input.browser_annotations } : {}),
      images: promptImages.length ? promptImages : undefined,
      thinkingLevel: input.thinking as ThinkingLevel | undefined,
      staticSystemPrompt: prepared.staticSystemPrompt,
      appendSystemPrompt: prepared.appendPrompts,
      customTools: prepared.customTools,
      initialActiveToolNames: prepared.initialActiveToolNames,
      executionMode: input.execution_mode,
      sessionControl: sessionControlMode,
      goal: input.goal,
      goalObjective: input.text,
      buildMode: prepared.buildMode,
      ...(input.organization_id !== undefined ? { organizationId: input.organization_id } : {}),
    });

    return {
      run_id: prepared.slot.state.run_id,
      session_id: input.session_id,
      status: 'running',
    };
  }

  private async executeRun(
    record: ContextRecord,
    slot: RunRuntimeSlot,
    params: {
      mode: 'prompt' | 'continue';
      modelRuntime: ModelRuntime;
      model: Model<Api>;
      cwd: string;
      text: string;
      rawUserText?: string;
      attachmentNames?: string[];
      annotations?: PreviewAnnotation[];
      browserAnnotations?: BrowserElementAnnotation[];
      images?: ImageContent[];
      thinkingLevel?: ThinkingLevel;
      staticSystemPrompt: string;
      appendSystemPrompt: string[];
      customTools: ToolDefinition[];
      initialActiveToolNames?: string[];
      executionMode?: BuiltinAgentExecutionMode;
      sessionControl?: BuiltinAgentSessionControl;
      goal?: BuiltinAgentGoalRequest;
      goalObjective?: string;
      buildMode?: WorkbenchBuildMode;
      organizationId?: string | null;
    },
  ): Promise<void> {
    try {
      const transition = await this.runPiSessionTurn(record, slot, params);
      if (transition && !slot.abortController.signal.aborted) {
        record.active_session_id = transition.session_id;
        record.updated_at = new Date().toISOString();
        const freshManager = await this.openSessionManager(record, transition.session_id);
        freshManager.appendCustomEntry(newConversationEntryType, { started: true });
        slot.state = { ...slot.state, session_id: transition.session_id };
        await this.persist();
        this.onRunChanged(slot.state.owner_id, { ...slot.state });
        for (const wake of slot.waiters) wake();

        const nextUserText =
          transition.initial_message || 'The user opened a fresh conversation. Briefly confirm that it is ready.';
        await this.runPiSessionTurn(record, slot, {
          ...params,
          mode: 'prompt',
          text: nextUserText,
          rawUserText: transition.initial_message || nextUserText,
          attachmentNames: undefined,
          annotations: undefined,
          images: undefined,
          sessionControl: 'manual',
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (slot.abortController.signal.aborted) {
        slot.goalExtension?.pause('user_paused');
        slot.state = { ...slot.state, status: 'cancelled', completed_at: new Date().toISOString() };
        this.pushRunEvent(slot, 'run.cancelled', {});
      } else {
        slot.goalExtension?.pause('model_error');
        slot.state = { ...slot.state, status: 'failed', completed_at: new Date().toISOString(), error: message };
        this.pushRunEvent(slot, 'run.failed', { error: message });
      }
    } finally {
      slot.deferredTools?.end();
      slot.sessionControl?.end();
      slot.memoryExtension?.end();
      slot.approvalController?.cancel();
      slot.session = undefined;
      slot.pendingSteers = undefined;
      slot.earlySteers = undefined;
      if (slot.pendingQuestion) {
        const pending = slot.pendingQuestion;
        slot.pendingQuestion = undefined;
        slot.state = { ...slot.state, pending_question: undefined };
        pending.reject(new Error('Agent run ended before question was answered.'));
      }
      if (slot.pendingWorkModeRequest) {
        const pending = slot.pendingWorkModeRequest;
        slot.pendingWorkModeRequest = undefined;
        slot.state = { ...slot.state, pending_work_mode_request: undefined };
        pending.reject(new Error('Agent run ended before work mode request was answered.'));
      }
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
      slot.waiters.clear();
      void this.persist();
    }
  }

  private async runPiSessionTurn(
    record: ContextRecord,
    slot: RunRuntimeSlot,
    params: {
      mode: 'prompt' | 'continue';
      modelRuntime: ModelRuntime;
      model: Model<Api>;
      cwd: string;
      text: string;
      rawUserText?: string;
      attachmentNames?: string[];
      annotations?: PreviewAnnotation[];
      browserAnnotations?: BrowserElementAnnotation[];
      images?: ImageContent[];
      thinkingLevel?: ThinkingLevel;
      staticSystemPrompt: string;
      appendSystemPrompt: string[];
      customTools: ToolDefinition[];
      initialActiveToolNames?: string[];
      executionMode?: BuiltinAgentExecutionMode;
      sessionControl?: BuiltinAgentSessionControl;
      goal?: BuiltinAgentGoalRequest;
      goalObjective?: string;
      buildMode?: WorkbenchBuildMode;
      organizationId?: string | null;
    },
  ): Promise<SessionTransition | undefined> {
    let unsubscribe: (() => void) | undefined;
    let onAbort: (() => void) | undefined;
    let titleExtension: ConversationTitleExtension | null = null;
    let nextPromptExtension: NextPromptExtension | null = null;
    let previewAnnotationExtension: PreviewAnnotationExtension | null = null;
    let browserAnnotationExtension: BrowserAnnotationExtension | null = null;
    const nextPromptSessionKey = `${slot.state.owner_id}\0${slot.state.context_id}\0${slot.state.session_id}`;
    try {
      this.cancelPendingNextPrompt(slot.state.owner_id, slot.state.context_id, slot.state.session_id);
      const sessionManager = await this.openSessionManager(record, slot.state.session_id);
      const settingsManager = SettingsManager.inMemory({
        retry: { enabled: true, maxRetries: 5, baseDelayMs: 500 },
        compaction: { enabled: true },
      });
      const buildMode = params.buildMode ?? 'direct';
      const allToolNames = params.customTools.map((tool) => tool.name);
      slot.supportsImageInput = Array.isArray(params.model.input) && params.model.input.includes('image');
      titleExtension =
        record.profile === 'general' && params.mode === 'prompt'
          ? new ConversationTitleExtension({
              onTitleChanged: (_runId, title) => {
                this.pushRunEvent(slot, 'session.title_changed', { title });
              },
              persistFinalTitle: async ({ fallbackTitle, title, entry }) => {
                if (!record.session_files[slot.state.session_id]) return false;
                try {
                  const mgr = await this.openSessionManager(record, slot.state.session_id);
                  if (title && mgr.getSessionName()?.trim() === fallbackTitle) {
                    mgr.appendSessionInfo(title);
                    mgr.appendCustomEntry(conversationTitleEntryType, entry as ConversationTitleEntry);
                    return true;
                  }
                  if (!title) {
                    mgr.appendCustomEntry(conversationTitleEntryType, entry as ConversationTitleEntry);
                  }
                } catch {
                  // Ignore late persistence errors if session was deleted.
                }
                return false;
              },
              trackController: (controller) => {
                this.activeTitleControllers.add(controller);
                return () => {
                  this.activeTitleControllers.delete(controller);
                };
              },
            })
          : null;
      nextPromptExtension =
        record.profile === 'general' && params.mode === 'prompt' && params.executionMode !== 'goal'
          ? new NextPromptExtension({
              onChanged: (_runId, suggestion) => {
                this.pushRunEvent(slot, 'next_prompt.changed', { next_prompt: suggestion });
              },
              persistEntry: async (_sessionId, entry) => {
                if (!record.session_files[slot.state.session_id]) return;
                try {
                  const mgr = await this.openSessionManager(record, slot.state.session_id);
                  mgr.appendCustomEntry(nextPromptEntryType, entry satisfies NextPromptEntry);
                } catch {
                  // Ignore late persistence errors if session was deleted.
                }
              },
              trackController: (controller) => {
                this.activeNextPromptControllers.set(nextPromptSessionKey, controller);
                return () => {
                  if (this.activeNextPromptControllers.get(nextPromptSessionKey) === controller) {
                    this.activeNextPromptControllers.delete(nextPromptSessionKey);
                  }
                };
              },
            })
          : null;
      previewAnnotationExtension =
        params.annotations?.length && params.mode === 'prompt' ? new PreviewAnnotationExtension() : null;
      browserAnnotationExtension =
        params.browserAnnotations?.length && params.mode === 'prompt' ? new BrowserAnnotationExtension() : null;
      const resourceLoader = new DefaultResourceLoader({
        cwd: params.cwd,
        agentDir: join(this.dataPath, 'pi-agent'),
        settingsManager,
        extensionFactories: [
          createToolImageReferencesExtension({
            supportsImageInput: () => slot.supportsImageInput !== false,
          }),
          toolImagePreviews,
          createCompactionPolicyExtension(settingsManager),
          createWorkbenchPlanExtension({ mode: buildMode, allToolNames }),
          ...(titleExtension ? [titleExtension.factory(params.modelRuntime)] : []),
          ...(nextPromptExtension ? [nextPromptExtension.factory(params.modelRuntime)] : []),
          ...(previewAnnotationExtension ? [previewAnnotationExtension.factory] : []),
          ...(browserAnnotationExtension ? [browserAnnotationExtension.factory] : []),
          ...(slot.goalExtension ? [slot.goalExtension.factory] : []),
          ...(slot.memoryExtension ? [slot.memoryExtension.factory] : []),
          ...(slot.toolCreditReceipts ? [slot.toolCreditReceipts.factory] : []),
          ...(slot.sessionControl ? [slot.sessionControl.factory] : []),
          ...(slot.deferredTools
            ? [slot.deferredTools.factory(() => slot.deferredMetadata ?? [])]
            : []),
        ],
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        systemPrompt: params.staticSystemPrompt,
        appendSystemPrompt: params.appendSystemPrompt,
      });
      await resourceLoader.reload();

      const { session } = await createAgentSession({
        cwd: params.cwd,
        agentDir: join(this.dataPath, 'pi-agent'),
        modelRuntime: params.modelRuntime,
        model: params.model,
        ...(params.thinkingLevel ? { thinkingLevel: params.thinkingLevel } : {}),
        noTools: params.customTools.length ? 'builtin' : 'all',
        ...(params.customTools.length ? { customTools: params.customTools } : {}),
        resourceLoader,
        sessionManager,
        settingsManager,
      });

      await session.bindExtensions({});
      previewAnnotationExtension?.begin(params.annotations ?? []);
      browserAnnotationExtension?.begin(params.browserAnnotations ?? []);
      titleExtension?.begin(
        slot.state.run_id,
        params.rawUserText ?? params.text,
        params.attachmentNames ?? [],
        (params.annotations ?? []).map((ann) => ann.comment || ann.target.text || ann.file_name),
      );
      nextPromptExtension?.begin(
        slot.state.run_id,
        params.executionMode ?? 'agent',
        params.rawUserText ?? params.text,
      );
      slot.sessionControl?.begin(params.sessionControl ?? 'manual');
      if (slot.memoryExtension) {
        const memoryEnabled = record.visibility !== 'shared';
        const memoryToken = memoryEnabled ? await slot.memoryExtension.token() : undefined;
        slot.memoryExtension.begin(
          memoryToken,
          params.rawUserText ?? params.text,
          { kind: 'conversation', session_id: slot.state.session_id, run_id: slot.state.run_id },
          memoryEnabled,
          params.organizationId,
        );
      }

      if (buildMode !== 'direct') {
        session.setActiveToolsByName(getWorkbenchPlanToolNames(allToolNames));
      } else if (slot.deferredTools) {
        const baseAllowed = params.initialActiveToolNames
          ? [...params.initialActiveToolNames, deferredToolLoaderName]
          : [...params.customTools.map((tool) => tool.name), deferredToolLoaderName];
        const previouslyActivated = extractActivatedDeferredToolNamesFromMessages(session.messages);
        session.setActiveToolsByName(slot.deferredTools.begin(baseAllowed, previouslyActivated));
      } else if (params.initialActiveToolNames) {
        session.setActiveToolsByName(params.initialActiveToolNames);
      }

      if (params.mode === 'prompt' || params.executionMode) {
        sessionManager.appendCustomEntry(EXECUTION_MODE_TURN_ENTRY_TYPE, {
          run_id: slot.state.run_id,
          ...(params.executionMode ? { execution_mode: params.executionMode } : {}),
        });
      }
      if (slot.goalExtension && params.goal) {
        if (params.goal.kind === 'start') {
          slot.goalExtension.start(params.goalObjective ?? params.text);
        } else {
          slot.goalExtension.resume();
        }
      }

      slot.session = session;
      slot.supportsImageInput = Array.isArray(params.model.input) && params.model.input.includes('image');
      let initialPromptConsumed = params.mode !== 'prompt';

      onAbort = () => {
        void session.abort().catch(() => undefined);
      };
      slot.abortController.signal.addEventListener('abort', onAbort, { once: true });

      const toolDeltaBuffers = new Map<
        number,
        { id: string; name: string; buffer: string; lastFlush: number }
      >();
      const flushToolDelta = (contentIndex?: number) => {
        const targets = contentIndex !== undefined
          ? (toolDeltaBuffers.has(contentIndex) ? [[contentIndex, toolDeltaBuffers.get(contentIndex)!] as const] : [])
          : [...toolDeltaBuffers.entries()];
        for (const [idx, entry] of targets) {
          if (entry.buffer) {
            this.pushRunEvent(slot, 'tool.delta', {
              tool_call_id: entry.id,
              tool_name: entry.name,
              delta: entry.buffer,
            });
            entry.buffer = '';
            entry.lastFlush = Date.now();
          }
          if (contentIndex === undefined) toolDeltaBuffers.delete(idx);
        }
      };

      let pendingErrorMessage: Record<string, unknown> | null = null;
      const compactionTracker: {
        lastFailure: { reason: string; errorMessage: string } | null;
        sawUnrecoveredLengthTruncation: boolean;
      } = {
        lastFailure: null,
        sawUnrecoveredLengthTruncation: false,
      };
      unsubscribe = session.subscribe((event: AgentSessionEvent) => {
        if (event.type === 'compaction_start') {
          this.pushRunEvent(slot, 'run.compacting', { reason: event.reason });
        } else if (event.type === 'compaction_end') {
          const ok = Boolean(event.result) && !event.errorMessage;
          this.pushRunEvent(slot, 'run.compacted', {
            reason: event.reason,
            ok,
            aborted: Boolean(event.aborted),
            ...(event.errorMessage ? { error: event.errorMessage } : {}),
          });
          if (ok) {
            compactionTracker.lastFailure = null;
          } else if (!event.aborted && event.errorMessage) {
            compactionTracker.lastFailure = { reason: event.reason, errorMessage: event.errorMessage };
          }
        } else if (event.type === 'auto_retry_start') {
          this.pushRunEvent(slot, 'run.retrying', {
            attempt: event.attempt,
            max_attempts: event.maxAttempts,
            delay_ms: event.delayMs,
            error: event.errorMessage,
          });
        } else if (event.type === 'auto_retry_end') {
          if (event.success) {
            pendingErrorMessage = null;
          } else if (pendingErrorMessage) {
            this.pushRunEvent(slot, 'assistant.message', pendingErrorMessage);
            pendingErrorMessage = null;
          }
        } else if (event.type === 'agent_start') {
          if (slot.earlySteers?.length) {
            const early = slot.earlySteers.splice(0, slot.earlySteers.length);
            for (const entry of early) {
              void session
                .steer(entry.effectiveText, entry.images?.length ? entry.images : undefined)
                .catch(() => undefined);
            }
          }
        } else if (event.type === 'queue_update') {
          const sanitizedSteering = event.steering.map((raw) => {
            const match = slot.pendingSteers?.find((entry) => entry.effectiveText === raw);
            if (match) return match.displayText;
            return raw.replace(/\n\n\[(Attached |Referenced )[\s\S]*$/s, '').trim();
          });
          this.pushRunEvent(slot, 'queue.updated', {
            steering: sanitizedSteering,
            follow_up: [...event.followUp],
          });
        } else if (event.type === 'message_start' && event.message.role === 'user') {
          if (!initialPromptConsumed) {
            initialPromptConsumed = true;
          } else if (slot.pendingSteers?.length) {
            const deliveredText = extractMessageText(event.message);
            const matchIdx = slot.pendingSteers.findIndex((entry) => entry.effectiveText === deliveredText);
            const matched = slot.pendingSteers.splice(matchIdx >= 0 ? matchIdx : 0, 1)[0];
            if (matched) {
              this.pushRunEvent(slot, 'steering.delivered', { text: matched.displayText });
            }
          }
        } else if (event.type === 'message_start' && event.message.role === 'assistant') {
          this.pushRunEvent(slot, 'assistant.started', {});
        } else if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
          this.pushRunEvent(slot, 'assistant.delta', { delta: event.assistantMessageEvent.delta });
        } else if (event.type === 'message_update' && event.assistantMessageEvent.type === 'thinking_delta') {
          this.pushRunEvent(slot, 'assistant.reasoning', { delta: event.assistantMessageEvent.delta });
        } else if (event.type === 'message_update' && event.assistantMessageEvent.type === 'toolcall_delta') {
          const idx = event.assistantMessageEvent.contentIndex;
          const block = event.assistantMessageEvent.partial?.content?.[idx] as
            | { type?: string; id?: string; name?: string }
            | undefined;
          const toolName = typeof block?.name === 'string' ? block.name : '';
          const toolCallId = typeof block?.id === 'string' ? block.id : `tc-${idx}`;
          const delta = event.assistantMessageEvent.delta || '';
          if (toolName && delta) {
            let entry = toolDeltaBuffers.get(idx);
            if (!entry) {
              entry = { id: toolCallId, name: toolName, buffer: '', lastFlush: 0 };
              toolDeltaBuffers.set(idx, entry);
            }
            entry.buffer += delta;
            const now = Date.now();
            if (entry.buffer.length >= 220 || now - entry.lastFlush >= 180) {
              flushToolDelta(idx);
            }
          }
        } else if (event.type === 'message_update' && event.assistantMessageEvent.type === 'toolcall_end') {
          flushToolDelta(event.assistantMessageEvent.contentIndex);
          toolDeltaBuffers.delete(event.assistantMessageEvent.contentIndex);
        } else if (event.type === 'message_end' && event.message.role === 'assistant') {
          flushToolDelta();
          const msgMeta = event.message as { timestamp?: unknown; stopReason?: unknown; errorMessage?: unknown };
          const createdAt =
            typeof msgMeta.timestamp === 'number' && Number.isFinite(msgMeta.timestamp)
              ? new Date(msgMeta.timestamp).toISOString()
              : new Date().toISOString();
          const completedAt = new Date().toISOString();
          const assistantPayload = {
            text: extractMessageText(event.message),
            created_at: createdAt,
            completed_at: completedAt,
            ...(slot.executionMode ? { execution_mode: slot.executionMode } : {}),
            ...(typeof msgMeta.stopReason === 'string' ? { stop_reason: msgMeta.stopReason } : {}),
            ...(typeof msgMeta.errorMessage === 'string' ? { error: msgMeta.errorMessage } : {}),
          };
          if (msgMeta.stopReason === 'length') {
            compactionTracker.sawUnrecoveredLengthTruncation = true;
          } else if (msgMeta.stopReason !== 'error' && msgMeta.stopReason !== 'aborted') {
            compactionTracker.sawUnrecoveredLengthTruncation = false;
            compactionTracker.lastFailure = null;
          }
          if (msgMeta.stopReason === 'error' || (typeof msgMeta.errorMessage === 'string' && msgMeta.errorMessage)) {
            pendingErrorMessage = assistantPayload;
          } else {
            pendingErrorMessage = null;
            this.pushRunEvent(slot, 'assistant.message', assistantPayload);
          }
        } else if (event.type === 'tool_execution_start') {
          flushToolDelta();
          this.pushRunEvent(slot, 'tool.started', {
            tool_call_id: event.toolCallId,
            tool_name: event.toolName,
            input: (event as { args?: unknown }).args ?? {},
          });
        } else if (event.type === 'tool_execution_end') {
          const rawResult = (event as { result?: unknown }).result;
          const outputText = extractMessageText(rawResult);
          let parsedOutput: unknown = outputText;
          if (outputText) {
            try {
              parsedOutput = JSON.parse(outputText);
            } catch {
              parsedOutput = outputText;
            }
          } else if (rawResult && typeof rawResult === 'object' && 'details' in rawResult) {
            parsedOutput = (rawResult as { details?: unknown }).details;
          }
          const rawContent = rawResult && typeof rawResult === 'object' ? (rawResult as { content?: unknown }).content : undefined;
          const rawDetails = rawResult && typeof rawResult === 'object' ? (rawResult as { details?: unknown }).details : undefined;
          const rawImages = event.toolCallId ? extractToolResultImages(rawContent) : [];
          const images = rawImages.map((img, index) => ({
            data: img.data,
            mime_type: img.mimeType,
            uri: buildToolImageReference(event.toolCallId, index),
          }));
          const details =
            rawDetails && typeof rawDetails === 'object' && !Array.isArray(rawDetails)
              ? (rawDetails as Record<string, unknown>)
              : undefined;
          this.pushRunEvent(slot, 'tool.completed', {
            tool_call_id: event.toolCallId,
            tool_name: event.toolName,
            is_error: event.isError,
            output: parsedOutput,
            result_text: outputText,
            ...(images.length ? { images } : {}),
            ...(details ? { details } : {}),
          });
        }
      });

      if (params.mode === 'continue') {
        await session.agent.continue();
      } else {
        await session.prompt(params.text, params.images?.length ? { images: params.images } : undefined);
      }
      if (pendingErrorMessage) {
        this.pushRunEvent(slot, 'assistant.message', pendingErrorMessage);
        pendingErrorMessage = null;
      }

      const transition = !slot.abortController.signal.aborted ? slot.sessionControl?.pending() : undefined;
      if (transition) {
        nextPromptExtension?.stop();
        session.dispose();
        return transition;
      }

      if (slot.abortController.signal.aborted) {
        slot.goalExtension?.pause('user_paused');
        slot.state = { ...slot.state, status: 'cancelled', completed_at: new Date().toISOString() };
        this.pushRunEvent(slot, 'run.cancelled', {});
      } else {
        const lastAssistant = extractSessionMessages(sessionManager, slot.state.run_id)
          .filter((msg) => msg.role === 'assistant')
          .at(-1);
        if (lastAssistant?.stop_reason === 'error' || lastAssistant?.error) {
          slot.goalExtension?.pause('model_error');
          const errText = lastAssistant.error || 'Model request failed.';
          slot.state = { ...slot.state, status: 'failed', completed_at: new Date().toISOString(), error: errText };
          this.pushRunEvent(slot, 'run.failed', { error: errText });
        } else if (
          compactionTracker.lastFailure?.reason === 'overflow' ||
          (compactionTracker.sawUnrecoveredLengthTruncation && !lastAssistant?.text?.trim())
        ) {
          slot.goalExtension?.pause('model_error');
          const errText =
            compactionTracker.lastFailure?.errorMessage ||
            'Model response was truncated by token or context limits and could not recover.';
          slot.state = { ...slot.state, status: 'failed', completed_at: new Date().toISOString(), error: errText };
          this.pushRunEvent(slot, 'run.failed', { error: errText });
        } else {
          const summary = lastAssistant?.text?.trim() ? lastAssistant.text.trim().slice(0, 600) : undefined;
          slot.state = {
            ...slot.state,
            status: 'completed',
            completed_at: new Date().toISOString(),
            ...(summary ? { summary } : {}),
          };
          this.pushRunEvent(slot, 'run.completed', {});
        }
      }
      session.dispose();
      return undefined;
    } finally {
      if (onAbort) slot.abortController.signal.removeEventListener('abort', onAbort);
      titleExtension?.detach();
      nextPromptExtension?.detach();
      previewAnnotationExtension?.clear();
      slot.deferredTools?.end();
      slot.sessionControl?.end();
      slot.session = undefined;
      unsubscribe?.();
    }
  }

  getRun(ownerId: string, runId: string): BuiltinAgentRunState {
    const slot = this.runs.get(runId);
    if (!slot || slot.state.owner_id !== ownerId) {
      throw Object.assign(new Error(`Agent run not found: ${runId}`), { code: 'agent_run_not_found' });
    }
    return { ...slot.state };
  }

  async steerRun(input: {
    owner_id: string;
    run_id: string;
    text: string;
    attachments?: unknown[];
  }): Promise<{ ok: true; queued: boolean }> {
    const slot = this.runs.get(input.run_id);
    if (!slot || slot.state.owner_id !== input.owner_id) {
      throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
    }
    if (slot.state.status !== 'running' || slot.abortController.signal.aborted) {
      throw Object.assign(new Error(`Agent run is not active: ${input.run_id}`), { code: 'agent_run_not_running' });
    }
    if (slot.pendingQuestion || slot.pendingWorkModeRequest || slot.approvalController?.current()) {
      throw Object.assign(new Error('Finish the pending interaction before steering this conversation.'), {
        code: 'invalid_request',
      });
    }
    const steerRefMode =
      slot.state.profile === 'workbench-build'
        ? 'build'
        : slot.state.profile === 'workbench-copilot'
          ? 'copilot'
          : undefined;
    if ((steerRefMode === 'build' || steerRefMode === 'copilot') && slot.referencedWorkbenches) {
      mergeWorkbenchReferenceScopes(
        slot.referencedWorkbenches,
        extractWorkbenchReferenceScopes(input.attachments, steerRefMode),
      );
    }
    const { effectiveText, promptImages } = buildPromptAttachmentsPayload(
      input.text,
      input.attachments,
      '',
      slot.state.profile.startsWith('workbench-') || slot.state.profile === 'personal',
      steerRefMode,
    );
    if (promptImages.length > 0 && slot.supportsImageInput === false) {
      throw Object.assign(
        new Error('当前所选模型不支持图片多模态输入，请切换支持视觉的模型，或移除图片附件后重试。'),
        { code: 'model_image_input_unsupported' },
      );
    }

    const entry: PendingSteerEntry = {
      effectiveText,
      displayText: input.text.trim(),
      ...(promptImages.length ? { images: promptImages } : {}),
    };
    slot.pendingSteers ??= [];
    slot.pendingSteers.push(entry);

    if (slot.session?.isStreaming) {
      await slot.session.steer(effectiveText, promptImages.length ? promptImages : undefined);
    } else {
      slot.earlySteers ??= [];
      slot.earlySteers.push(entry);
      this.pushRunEvent(slot, 'queue.updated', {
        steering: slot.pendingSteers.map((item) => item.displayText),
        follow_up: [],
      });
    }
    return { ok: true, queued: true };
  }

  async waitForRun(
    ownerId: string,
    runId: string,
    timeoutMs = 180_000,
    signal?: AbortSignal,
  ): Promise<BuiltinAgentRunState> {
    signal?.throwIfAborted();
    const slot = this.runs.get(runId);
    if (!slot || slot.state.owner_id !== ownerId) {
      throw Object.assign(new Error(`Agent run not found: ${runId}`), { code: 'agent_run_not_found' });
    }
    if (slot.state.status !== 'running') return { ...slot.state };

    const boundedTimeout = Math.min(10 * 60_000, Math.max(50, timeoutMs));
    const deadline = Date.now() + boundedTimeout;
    while (slot.state.status === 'running') {
      signal?.throwIfAborted();
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw Object.assign(new Error(`Timed out waiting for Agent run: ${runId}`), { code: 'agent_run_wait_timeout' });
      }
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          cleanup();
          reject(signal?.reason || new Error('Wait aborted.'));
        };
        const wake = () => {
          cleanup();
          resolve();
        };
        const timer = setTimeout(() => {
          cleanup();
          resolve();
        }, Math.min(remaining, 15_000));
        const cleanup = () => {
          clearTimeout(timer);
          slot.waiters.delete(wake);
          signal?.removeEventListener('abort', onAbort);
        };
        slot.waiters.add(wake);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    return { ...slot.state };
  }

  async readRunEvents(input: {
    owner_id: string;
    run_id: string;
    after?: number;
    wait_ms?: number;
  }): Promise<{ run: BuiltinAgentRunState; events: BuiltinAgentRunEvent[]; next_cursor: number }> {
    const slot = this.runs.get(input.run_id);
    if (!slot || slot.state.owner_id !== input.owner_id) {
      throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
    }
    const after = Math.max(0, input.after ?? 0);
    let events = slot.events.filter((event) => event.cursor > after);
    if (!events.length && slot.state.status === 'running' && (input.wait_ms ?? 0) > 0) {
      const waitMs = Math.min(30_000, Math.max(50, input.wait_ms!));
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          slot.waiters.delete(wake);
          resolve();
        }, waitMs);
        const wake = () => {
          clearTimeout(timer);
          resolve();
        };
        slot.waiters.add(wake);
      });
      events = slot.events.filter((event) => event.cursor > after);
    }
    const nextCursor = events.at(-1)?.cursor ?? after;
    return { run: { ...slot.state }, events, next_cursor: nextCursor };
  }

  private requestRunQuestion(
    slot: RunRuntimeSlot,
    request: InteractiveQuestionRequest,
    signal?: AbortSignal,
  ): Promise<BuiltinAgentQuestionAnswer> {
    if (slot.abortController.signal.aborted || signal?.aborted) {
      return Promise.reject(new Error('Agent run cancelled.'));
    }
    if (slot.pendingQuestion) {
      return Promise.reject(new Error('Another interactive question is already pending for this run.'));
    }

    const question: BuiltinAgentPendingQuestion = {
      question_id: randomUUID(),
      run_id: slot.state.run_id,
      ...(request.kind ? { kind: request.kind } : {}),
      ...(request.toolCallId ? { tool_call_id: request.toolCallId } : {}),
      ...(request.title ? { title: request.title } : {}),
      ...(request.plan_summary ? { plan_summary: request.plan_summary } : {}),
      ...(request.plan_markdown ? { plan_markdown: request.plan_markdown } : {}),
      ...(request.plan_steps?.length ? { plan_steps: request.plan_steps } : {}),
      questions: request.questions,
      created_at: new Date().toISOString(),
    };

    return new Promise<BuiltinAgentQuestionAnswer>((resolve, reject) => {
      const cleanup = () => {
        slot.abortController.signal.removeEventListener('abort', onAbort);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        if (slot.pendingQuestion?.question.question_id === question.question_id) {
          slot.pendingQuestion = undefined;
          slot.state = { ...slot.state, pending_question: undefined };
          this.onRunChanged(slot.state.owner_id, { ...slot.state });
          for (const wake of slot.waiters) wake();
        }
        reject(new Error('Agent run cancelled.'));
      };

      slot.pendingQuestion = {
        question,
        resolve: (answer) => {
          cleanup();
          resolve(answer);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      };
      slot.abortController.signal.addEventListener('abort', onAbort, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });

      slot.state = { ...slot.state, pending_question: question };
      this.pushRunEvent(slot, 'question.asked', { question });
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
    });
  }

  private findResumedQuestion(
    ownerId: string,
    runId: string,
    questionId?: string,
  ): ResumedQuestionRecord | undefined {
    const direct = this.resumedQuestions.get(runId);
    if (direct && direct.owner_id === ownerId && (!questionId || direct.question.question_id === questionId)) {
      return direct;
    }
    if (!questionId) return undefined;
    for (const item of this.resumedQuestions.values()) {
      if (item.owner_id === ownerId && item.question.question_id === questionId) {
        return item;
      }
    }
    return undefined;
  }

  async answerRunQuestion(input: {
    owner_id: string;
    run_id: string;
    question_id: string;
    answers: BuiltinAgentQuestionResponseItem[];
    skipped?: boolean;
    model?: string;
    thinking?: string;
    auth_id?: string;
    approval_mode?: BuiltinAgentApprovalMode;
    organization_id?: string | null;
  }): Promise<{ ok: true; resumed_run_id?: string }> {
    const slot = this.runs.get(input.run_id);
    if (slot) {
      if (slot.state.owner_id !== input.owner_id) {
        throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
      }
      if (slot.state.status !== 'running' || slot.pendingQuestion?.question.question_id !== input.question_id) {
        throw Object.assign(new Error(`Pending question not found: ${input.question_id}`), {
          code: 'agent_question_not_found',
        });
      }
      const pending = slot.pendingQuestion;
      slot.pendingQuestion = undefined;
      slot.state = { ...slot.state, pending_question: undefined };
      const answerSummary = input.answers
        .flatMap((entry) => [...entry.selected, ...(entry.other_text?.trim() ? [entry.other_text.trim()] : [])])
        .join('\n');
      if (answerSummary) {
        slot.memoryExtension?.addUserAnswer(answerSummary);
      }
      this.pushRunEvent(slot, 'question.answered', {
        question_id: input.question_id,
        answers: input.answers,
        skipped: Boolean(input.skipped),
      });
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
      pending.resolve({
        question_id: input.question_id,
        answers: input.answers,
        ...(input.skipped ? { skipped: true } : {}),
      });
      return { ok: true };
    }

    const resumed = this.findResumedQuestion(input.owner_id, input.run_id, input.question_id);
    if (!resumed) {
      throw Object.assign(new Error(`Pending question not found: ${input.question_id}`), {
        code: 'agent_question_not_found',
      });
    }
    const record = this.requireContext(resumed.owner_id, resumed.context_id);
    if (this.hasRunningRunForSession(resumed.owner_id, resumed.session_id)) {
      throw Object.assign(new Error('Agent session already has an active run.'), { code: 'session_busy' });
    }

    const sessionManager = await this.openSessionManager(record, resumed.session_id);
    const stillDangling = extractDanglingPendingQuestion(sessionManager, resumed.session_id);
    this.clearResumedQuestionsForSession(resumed.owner_id, resumed.context_id, resumed.session_id);
    if (!stillDangling || stillDangling.toolCallId !== resumed.tool_call_id) {
      throw Object.assign(new Error(`Pending question not found: ${input.question_id}`), {
        code: 'agent_question_not_found',
      });
    }

    const isPlanDecision = resumed.question.kind === 'plan';
    const rawAnswer: BuiltinAgentQuestionAnswer = {
      question_id: input.question_id,
      answers: input.answers,
      ...(input.skipped ? { skipped: true } : {}),
    };
    const payload = isPlanDecision
      ? formatPresentPlanToolPayload(rawAnswer)
      : formatAskUserToolPayload(rawAnswer);
    const toolResultMsg: ToolResultMessage = {
      role: 'toolResult',
      toolCallId: resumed.tool_call_id,
      toolName: isPlanDecision ? 'present_plan' : 'ask_user',
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      details: payload,
      isError: false,
      timestamp: Date.now(),
    };
    sessionManager.appendMessage(toolResultMsg);

    const sessionCtx = sessionManager.buildSessionContext();
    let modelIdToUse = input.model;
    if (!modelIdToUse && sessionCtx.model) {
      if (
        sessionCtx.model.provider === DUAL_MODEL_VIRTUAL_PROVIDER &&
        sessionCtx.model.modelId === DUAL_MODEL_VIRTUAL_MODEL_ID
      ) {
        modelIdToUse = DUAL_MODEL_VIRTUAL_PROFILE_ID;
      } else {
        const config = this.getConfig();
        const matchedProfile = config.model_profiles.find(
          (item) =>
            isModelProfileConfigured(item) &&
            item.provider === sessionCtx.model?.provider &&
            item.model === sessionCtx.model?.modelId,
        );
        modelIdToUse = matchedProfile?.id;
      }
    }
    const thinkingToUse =
      input.thinking || (sessionCtx.thinkingLevel && sessionCtx.thinkingLevel !== 'off' ? sessionCtx.thinkingLevel : undefined);
    const resumeBuildMode: WorkbenchBuildMode | undefined =
      isPlanDecision && payload.status === 'revise' ? 'plan' : undefined;

    const prepared = await this.prepareSessionRun(record, {
      owner_id: resumed.owner_id,
      profile: record.profile,
      session_id: resumed.session_id,
      model: modelIdToUse,
      thinking: thinkingToUse,
      ...(resumeBuildMode ? { build_mode: resumeBuildMode } : {}),
      ...(record.profile === 'workbench-copilot'
        ? { approval_mode: input.approval_mode ?? ('request_approval' as const) }
        : {}),
      ...(input.auth_id ? { auth_id: input.auth_id } : {}),
      cwd: record.cwd,
    });

    void this.executeRun(record, prepared.slot, {
      mode: 'continue',
      modelRuntime: prepared.modelRuntime,
      model: prepared.model,
      cwd: prepared.cwd,
      text: '',
      thinkingLevel: thinkingToUse as ThinkingLevel | undefined,
      staticSystemPrompt: prepared.staticSystemPrompt,
      appendSystemPrompt: prepared.appendPrompts,
      customTools: prepared.customTools,
      buildMode: prepared.buildMode,
      ...(input.organization_id !== undefined ? { organizationId: input.organization_id } : {}),
    });

    return { ok: true, resumed_run_id: prepared.slot.state.run_id };
  }

  private requestRunWorkMode(
    slot: RunRuntimeSlot,
    toolCallId: string,
    reason: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (slot.abortController.signal.aborted || signal?.aborted) {
      return Promise.reject(new Error('Agent run cancelled.'));
    }
    if (slot.pendingWorkModeRequest) {
      return Promise.reject(new Error('Another work mode request is already pending for this run.'));
    }
    const request: BuiltinAgentPendingWorkModeRequest = {
      id: toolCallId,
      reason,
      run_id: slot.state.run_id,
      created_at: new Date().toISOString(),
    };
    return new Promise<boolean>((resolve, reject) => {
      const cleanup = () => {
        slot.abortController.signal.removeEventListener('abort', onAbort);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        if (slot.pendingWorkModeRequest?.request.id === request.id) {
          slot.pendingWorkModeRequest = undefined;
          slot.state = { ...slot.state, pending_work_mode_request: undefined };
          this.onRunChanged(slot.state.owner_id, { ...slot.state });
          for (const wake of slot.waiters) wake();
        }
        reject(new Error('Agent run cancelled.'));
      };
      slot.pendingWorkModeRequest = {
        request,
        resolve: (allowed) => {
          cleanup();
          resolve(allowed);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      };
      slot.abortController.signal.addEventListener('abort', onAbort, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });

      slot.state = { ...slot.state, pending_work_mode_request: request };
      this.pushRunEvent(slot, 'work_mode.requested', { request: { id: request.id, reason: request.reason } });
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
    });
  }

  private findResumedWorkModeRequest(
    ownerId: string,
    runId: string,
    requestId?: string,
  ): ResumedWorkModeRecord | undefined {
    if (requestId) {
      const direct = this.resumedWorkModeRequests.get(requestId);
      if (
        direct &&
        direct.owner_id === ownerId &&
        (!runId || direct.request.run_id === runId || runId.startsWith('resumed:'))
      ) {
        return direct;
      }
    }
    for (const item of this.resumedWorkModeRequests.values()) {
      if (item.owner_id === ownerId && item.request.run_id === runId) {
        return item;
      }
    }
    return undefined;
  }

  async respondWorkModeRequest(input: {
    owner_id: string;
    run_id: string;
    request_id: string;
    allowed: boolean;
    auth_id?: string;
  }): Promise<{ ok: true; resumed_run_id?: string }> {
    const slot = this.runs.get(input.run_id);
    if (slot) {
      if (slot.state.owner_id !== input.owner_id) {
        throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
      }
      if (slot.state.status !== 'running' || slot.pendingWorkModeRequest?.request.id !== input.request_id) {
        throw Object.assign(
          new Error('Work mode request is no longer pending or belongs to another local client.'),
          { code: 'invalid_request' },
        );
      }
      const pending = slot.pendingWorkModeRequest;
      if (input.allowed) {
        if (slot.workActiveToolNames?.length) {
          const nextActive = slot.deferredTools
            ? slot.deferredTools.begin([...slot.workActiveToolNames, deferredToolLoaderName])
            : slot.workActiveToolNames;
          slot.session?.setActiveToolsByName(nextActive);
        }
        const messages = slot.session?.messages ?? [];
        const lastUser = [...messages].reverse().find((msg) => msg.role === 'user');
        const userTimestamp =
          lastUser && typeof (lastUser as { timestamp?: unknown }).timestamp === 'number'
            ? (lastUser as { timestamp: number }).timestamp
            : Date.now();
        const transitionId = slot.session
          ? slot.session.sessionManager.appendCustomEntry(EXECUTION_MODE_TRANSITION_ENTRY_TYPE, {
              run_id: slot.state.run_id,
              user_timestamp: userTimestamp,
              execution_mode: 'agent',
            })
          : randomUUID();
        slot.executionMode = 'agent';
        slot.state = { ...slot.state, execution_mode: 'agent' };
        this.pushRunEvent(slot, 'execution_mode.changed', {
          transition_id: transitionId,
          user_timestamp: userTimestamp,
          execution_mode: 'agent',
        });
      }
      slot.pendingWorkModeRequest = undefined;
      slot.state = { ...slot.state, pending_work_mode_request: undefined };
      this.pushRunEvent(slot, 'work_mode.responded', {
        request_id: input.request_id,
        allowed: input.allowed,
      });
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
      pending.resolve(input.allowed);
      return { ok: true };
    }

    const resumed = this.findResumedWorkModeRequest(input.owner_id, input.run_id, input.request_id);
    if (!resumed) {
      throw Object.assign(
        new Error('Work mode request is no longer pending or belongs to another local client.'),
        { code: 'invalid_request' },
      );
    }
    const record = this.requireContext(resumed.owner_id, resumed.context_id);
    if (this.hasRunningRunForSession(resumed.owner_id, resumed.session_id)) {
      throw Object.assign(new Error('Agent session already has an active run.'), { code: 'session_busy' });
    }

    const sessionManager = await this.openSessionManager(record, resumed.session_id);
    const stillDangling = extractDanglingWorkModeRequest(sessionManager, resumed.session_id);
    this.clearResumedWorkModeRequestsForSession(resumed.owner_id, resumed.context_id, resumed.session_id);
    if (!stillDangling || stillDangling.toolCallId !== resumed.tool_call_id) {
      throw Object.assign(
        new Error('Work mode request is no longer pending or belongs to another local client.'),
        { code: 'invalid_request' },
      );
    }

    const toolResultMsg: ToolResultMessage = {
      role: 'toolResult',
      toolCallId: resumed.tool_call_id,
      toolName: WORK_MODE_REQUEST_TOOL_NAME,
      content: [
        {
          type: 'text',
          text: input.allowed
            ? 'Work mode approved. You can now use workspace file editing and action tools.'
            : 'User declined work mode; remain in chat mode.',
        },
      ],
      details: { allowed: input.allowed },
      isError: false,
      timestamp: Date.now(),
    };
    sessionManager.appendMessage(toolResultMsg);

    const sessionCtx = sessionManager.buildSessionContext();
    let modelIdToUse: string | undefined;
    const branch = typeof sessionManager.getBranch === 'function' ? sessionManager.getBranch() : sessionManager.getEntries();
    let lastUserTimestamp = Date.now();
    for (let i = branch.length - 1; i >= 0; i -= 1) {
      const entry = branch[i]!;
      if (entry.type === 'message' && entry.message.role === 'user' && typeof entry.message.timestamp === 'number') {
        lastUserTimestamp = entry.message.timestamp;
        break;
      }
      if (
        !modelIdToUse &&
        entry.type === 'custom' &&
        entry.customType === MODEL_SELECTION_ENTRY_TYPE &&
        entry.data &&
        typeof entry.data === 'object'
      ) {
        const data = entry.data as { model_profile_id?: unknown };
        if (typeof data.model_profile_id === 'string' && data.model_profile_id.trim()) {
          modelIdToUse = data.model_profile_id.trim();
        }
      }
    }
    if (!modelIdToUse && sessionCtx.model) {
      const config = this.getConfig();
      const matchedProfile = config.model_profiles.find(
        (item) =>
          isModelProfileConfigured(item) &&
          item.provider === sessionCtx.model?.provider &&
          item.model === sessionCtx.model?.modelId,
      );
      modelIdToUse = matchedProfile?.id;
    }
    const thinkingToUse =
      sessionCtx.thinkingLevel && sessionCtx.thinkingLevel !== 'off' ? sessionCtx.thinkingLevel : undefined;

    if (input.allowed) {
      sessionManager.appendCustomEntry(EXECUTION_MODE_TRANSITION_ENTRY_TYPE, {
        run_id: resumed.request.run_id,
        user_timestamp: lastUserTimestamp,
        execution_mode: 'agent',
      });
    }

    const nextMode: BuiltinAgentExecutionMode = input.allowed ? 'agent' : 'chat';
    const prepared = await this.prepareSessionRun(record, {
      owner_id: resumed.owner_id,
      profile: record.profile,
      session_id: resumed.session_id,
      model: modelIdToUse,
      thinking: thinkingToUse,
      tool_policy: input.allowed ? 'default' : 'chat',
      execution_mode: nextMode,
      question_mode: 'interactive',
      ...(input.auth_id ? { auth_id: input.auth_id } : {}),
      cwd: record.cwd,
    });

    void this.executeRun(record, prepared.slot, {
      mode: 'continue',
      modelRuntime: prepared.modelRuntime,
      model: prepared.model,
      cwd: prepared.cwd,
      text: '',
      thinkingLevel: thinkingToUse as ThinkingLevel | undefined,
      staticSystemPrompt: prepared.staticSystemPrompt,
      appendSystemPrompt: prepared.appendPrompts,
      customTools: prepared.customTools,
      initialActiveToolNames: prepared.initialActiveToolNames,
      executionMode: nextMode,
      buildMode: prepared.buildMode,
    });

    return { ok: true, resumed_run_id: prepared.slot.state.run_id };
  }

  async respondCapabilityApproval(input: {
    owner_id: string;
    run_id: string;
    approval_id: string;
    auth_id: string;
    allowed: boolean;
    allow_for_run?: boolean;
    feedback?: string;
  }): Promise<{ ok: true }> {
    const slot = this.runs.get(input.run_id);
    if (!slot || slot.state.owner_id !== input.owner_id) {
      throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
    }
    if (
      slot.state.status !== 'running' ||
      !slot.approvalController?.respond(input.approval_id, input.auth_id, input.allowed, {
        ...(input.allow_for_run !== undefined ? { allowForRun: input.allow_for_run } : {}),
        ...(input.feedback !== undefined ? { feedback: input.feedback } : {}),
      })
    ) {
      throw Object.assign(
        new Error('Capability approval is no longer pending or belongs to another local client.'),
        { code: 'invalid_request' },
      );
    }
    return { ok: true };
  }

  async cancelGoal(input: {
    owner_id: string;
    context_id: string;
    session_id?: string;
  }): Promise<{ goal: BuiltinAgentGoalState | null }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    const sessionId = input.session_id || record.active_session_id;
    const activeSlot = [...this.runs.values()]
      .filter(
        (slot) =>
          slot.state.owner_id === input.owner_id &&
          slot.state.context_id === input.context_id &&
          slot.state.session_id === sessionId &&
          slot.state.status === 'running',
      )
      .at(-1);

    if (activeSlot) {
      if (activeSlot.goalExtension) {
        activeSlot.goalExtension.cancel();
      }
      if (activeSlot.pendingQuestion) {
        const pending = activeSlot.pendingQuestion;
        activeSlot.pendingQuestion = undefined;
        activeSlot.state = { ...activeSlot.state, pending_question: undefined };
        pending.reject(new Error('Agent run cancelled.'));
      }
      if (activeSlot.pendingWorkModeRequest) {
        const pending = activeSlot.pendingWorkModeRequest;
        activeSlot.pendingWorkModeRequest = undefined;
        activeSlot.state = { ...activeSlot.state, pending_work_mode_request: undefined };
        pending.reject(new Error('Agent run cancelled.'));
      }
      activeSlot.abortController.abort(new Error('Agent run cancelled.'));
      await this.waitForRun(input.owner_id, activeSlot.state.run_id, 5_000).catch(() => undefined);
    }

    const manager = await this.openSessionManager(record, sessionId);
    const persisted = persistCancelledGoal(manager);
    const finalGoal = persisted ?? activeSlot?.goalExtension?.current() ?? null;
    return { goal: finalGoal };
  }

  async cancelRun(ownerId: string, runId: string): Promise<BuiltinAgentRunState> {
    const slot = this.runs.get(runId);
    if (slot) {
      if (slot.state.owner_id !== ownerId) {
        throw Object.assign(new Error(`Agent run not found: ${runId}`), { code: 'agent_run_not_found' });
      }
      if (slot.state.status === 'running') {
        slot.goalExtension?.pause('user_paused');
        if (slot.pendingQuestion) {
          const pending = slot.pendingQuestion;
          slot.pendingQuestion = undefined;
          slot.state = { ...slot.state, pending_question: undefined };
          pending.reject(new Error('Agent run cancelled.'));
        }
        if (slot.pendingWorkModeRequest) {
          const pending = slot.pendingWorkModeRequest;
          slot.pendingWorkModeRequest = undefined;
          slot.state = { ...slot.state, pending_work_mode_request: undefined };
          pending.reject(new Error('Agent run cancelled.'));
        }
        slot.approvalController?.cancel('Agent run cancelled.');
        slot.abortController.abort(new Error('Agent run cancelled.'));
      }
      return { ...slot.state };
    }

    const resumed = this.findResumedQuestion(ownerId, runId);
    if (resumed) {
      const record = this.requireContext(resumed.owner_id, resumed.context_id);
      const sessionManager = await this.openSessionManager(record, resumed.session_id);
      const stillDangling = extractDanglingPendingQuestion(sessionManager, resumed.session_id);
      this.clearResumedQuestionsForSession(resumed.owner_id, resumed.context_id, resumed.session_id);
      if (stillDangling && stillDangling.toolCallId === resumed.tool_call_id) {
        const cancelResult: ToolResultMessage = {
          role: 'toolResult',
          toolCallId: resumed.tool_call_id,
          toolName: resumed.question.kind === 'plan' ? 'present_plan' : 'ask_user',
          content: [{ type: 'text', text: 'Agent run cancelled.' }],
          isError: true,
          timestamp: Date.now(),
        };
        sessionManager.appendMessage(cancelResult);
      }
      return {
        run_id: runId,
        context_id: resumed.context_id,
        session_id: resumed.session_id,
        owner_id: resumed.owner_id,
        profile: record.profile,
        status: 'cancelled',
        started_at: resumed.question.created_at,
        completed_at: new Date().toISOString(),
      };
    }

    const resumedWorkMode = this.findResumedWorkModeRequest(ownerId, runId);
    if (resumedWorkMode) {
      const record = this.requireContext(resumedWorkMode.owner_id, resumedWorkMode.context_id);
      const sessionManager = await this.openSessionManager(record, resumedWorkMode.session_id);
      const stillDangling = extractDanglingWorkModeRequest(sessionManager, resumedWorkMode.session_id);
      this.clearResumedWorkModeRequestsForSession(
        resumedWorkMode.owner_id,
        resumedWorkMode.context_id,
        resumedWorkMode.session_id,
      );
      if (stillDangling && stillDangling.toolCallId === resumedWorkMode.tool_call_id) {
        const cancelResult: ToolResultMessage = {
          role: 'toolResult',
          toolCallId: resumedWorkMode.tool_call_id,
          toolName: WORK_MODE_REQUEST_TOOL_NAME,
          content: [{ type: 'text', text: 'Agent run cancelled.' }],
          isError: true,
          timestamp: Date.now(),
        };
        sessionManager.appendMessage(cancelResult);
      }
      return {
        run_id: runId,
        context_id: resumedWorkMode.context_id,
        session_id: resumedWorkMode.session_id,
        owner_id: resumedWorkMode.owner_id,
        profile: record.profile,
        status: 'cancelled',
        started_at: resumedWorkMode.request.created_at,
        completed_at: new Date().toISOString(),
      };
    }

    throw Object.assign(new Error(`Agent run not found: ${runId}`), { code: 'agent_run_not_found' });
  }

  /**
   * Restricted workbench-run inference: zero tools, zero memory write.
   * Supports free-text (`json_schema` omitted) or strict JSON object output (`json_schema` provided),
   * multimodal image blocks, and optional thinking level / max_tokens controls.
   */
  async generateWorkbenchObject(input: {
    prompt: string;
    system_prompt?: string;
    json_schema?: Record<string, unknown>;
    model?: string;
    thinking?: ModelThinkingLevel;
    max_tokens?: number;
    images?: Array<{
      mimeType: string;
      data: string;
    }>;
    signal?: AbortSignal;
  }): Promise<{
    object?: unknown;
    text?: string;
    raw_text: string;
    reasoning?: string;
    usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
    model_id?: string;
    finish_reason?: string;
  }> {
    const modelRuntime = await this.getModelRuntime();
    const { model } = this.resolveModelSelection(modelRuntime, input.model);
    const normalizedImages: Array<{ type: 'image'; data: string; mimeType: string }> = [];
    for (const raw of input.images ?? []) {
      const rawMime = typeof raw?.mimeType === 'string' ? raw.mimeType.trim().toLowerCase() : '';
      let mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      let data = typeof raw?.data === 'string' ? raw.data.trim() : '';
      if (data.startsWith('data:')) {
        const match = /^data:([^;,]+);base64,(.+)$/s.exec(data);
        if (match) {
          const parsedMime = match[1]!.trim().toLowerCase();
          mimeType = parsedMime === 'image/jpg' ? 'image/jpeg' : parsedMime;
          data = match[2]!.replace(/\s+/g, '');
        }
      } else {
        data = data.replace(/\s+/g, '');
      }
      if (
        (mimeType === 'image/png' ||
          mimeType === 'image/jpeg' ||
          mimeType === 'image/webp' ||
          mimeType === 'image/gif') &&
        data.length > 0
      ) {
        normalizedImages.push({ type: 'image', data, mimeType });
      }
    }
    if (normalizedImages.length > 0) {
      const modelInputModalities = Array.isArray(model.input) && model.input.length ? model.input : ['text'];
      if (!modelInputModalities.includes('image')) {
        throw Object.assign(
          new Error(
            `当前所选模型「${model.name || model.id}」不支持图片多模态输入，请切换支持视觉的模型，或移除图片后重试。`,
          ),
          { code: 'model_image_input_unsupported' },
        );
      }
    }

    const policy = getProfilePolicy('workbench-run');
    const jsonSchema = input.json_schema;
    const systemPrompt = [
      policy.systemPromptPrefix,
      input.system_prompt?.trim() || '',
      jsonSchema ? `Respond ONLY with valid JSON matching this JSON Schema:\n${JSON.stringify(jsonSchema)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const modelMaxTokens =
      typeof model.maxTokens === 'number' && Number.isFinite(model.maxTokens) && model.maxTokens > 0
        ? model.maxTokens
        : 8192;
    const requestedMaxTokens =
      typeof input.max_tokens === 'number' && Number.isFinite(input.max_tokens) && input.max_tokens > 0
        ? Math.floor(input.max_tokens)
        : undefined;
    const initialMaxTokens = Math.min(modelMaxTokens, requestedMaxTokens ?? 8192);

    let effectiveReasoning: Exclude<ModelThinkingLevel, 'off'> | undefined;
    if (input.thinking && input.thinking !== 'off') {
      const clamped = clampThinkingLevel(model, input.thinking);
      if (clamped !== 'off') {
        effectiveReasoning = clamped;
      }
    }

    const buildUserContent = (text: string) =>
      normalizedImages.length > 0
        ? [{ type: 'text' as const, text }, ...normalizedImages]
        : text;

    const extractReasoning = (content: unknown): string | undefined => {
      if (!Array.isArray(content)) return undefined;
      const joined = content
        .filter(
          (item): item is { type: 'thinking'; thinking?: string } =>
            Boolean(item && typeof item === 'object' && (item as { type?: unknown }).type === 'thinking'),
        )
        .map((item) => (typeof item.thinking === 'string' ? item.thinking : ''))
        .join('')
        .trim();
      return joined || undefined;
    };

    const extractUsage = (
      raw: unknown,
    ): { prompt_tokens: number; completion_tokens: number; total_tokens: number } | undefined => {
      if (!raw || typeof raw !== 'object') return undefined;
      const u = raw as { input?: unknown; output?: unknown; cacheRead?: unknown; totalTokens?: unknown };
      const promptTokens = (Number(u.input ?? 0) || 0) + (Number(u.cacheRead ?? 0) || 0);
      const completionTokens = Number(u.output ?? 0) || 0;
      const totalTokens = Number(u.totalTokens ?? 0) || promptTokens + completionTokens;
      if (promptTokens <= 0 && completionTokens <= 0 && totalTokens <= 0) return undefined;
      return {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens,
      };
    };

    const assertResponseOk = (res: { stopReason?: string; errorMessage?: string }) => {
      if (res.stopReason === 'aborted') {
        throw Object.assign(new Error(res.errorMessage?.trim() || 'AI 请求已取消。'), { code: 'aborted' });
      }
      if (res.stopReason === 'error') {
        throw Object.assign(
          new Error(res.errorMessage?.trim() || 'AI 模型调用失败，请检查模型配置或稍后重试。'),
          { code: 'model_invocation_failed' },
        );
      }
    };

    const baseStreamOptions = {
      signal: input.signal,
      ...(effectiveReasoning ? { reasoning: effectiveReasoning } : {}),
    };

    const response = await modelRuntime.completeSimple(
      model,
      {
        systemPrompt,
        messages: [{ role: 'user', content: buildUserContent(input.prompt), timestamp: Date.now() }],
      },
      { ...baseStreamOptions, maxTokens: initialMaxTokens },
    );
    assertResponseOk(response);
    const rawText = contentText(response.content).trim();
    if (!rawText && response.errorMessage?.trim()) {
      throw Object.assign(new Error(response.errorMessage.trim()), { code: 'model_invocation_failed' });
    }
    const reasoning = extractReasoning(response.content);
    const usage = extractUsage((response as { usage?: unknown }).usage);

    if (!jsonSchema) {
      return {
        text: rawText,
        raw_text: rawText,
        ...(reasoning ? { reasoning } : {}),
        ...(usage ? { usage } : {}),
        ...(model.id ? { model_id: model.id } : {}),
        ...(response.stopReason ? { finish_reason: response.stopReason } : {}),
      };
    }

    try {
      const parsed = parseGeneratedJsonObject(
        rawText,
        response.stopReason === 'length' ? undefined : jsonSchema,
      );
      return {
        object: parsed,
        raw_text: rawText,
        ...(reasoning ? { reasoning } : {}),
        ...(usage ? { usage } : {}),
        ...(model.id ? { model_id: model.id } : {}),
      };
    } catch (firstError) {
      if (input.signal?.aborted) throw firstError;
      const truncated = response.stopReason === 'length';
      const retryMaxTokens = truncated ? Math.min(Math.max(modelMaxTokens, initialMaxTokens), 16384) : initialMaxTokens;
      const retryInstruction = truncated
        ? 'Your previous response was truncated before finishing the JSON object. Respond concisely with a complete, compact, valid JSON object matching the schema. Do not include commentary or markdown code fences.'
        : 'Respond ONLY with valid JSON matching the JSON Schema. Do not include thinking tags, commentary, or markdown code fences.';
      const retryResponse = await modelRuntime.completeSimple(
        model,
        {
          systemPrompt,
          messages: [
            {
              role: 'user',
              content: buildUserContent(`${input.prompt}\n\n---\n${retryInstruction}`),
              timestamp: Date.now(),
            },
          ],
        },
        { ...baseStreamOptions, maxTokens: retryMaxTokens },
      );
      assertResponseOk(retryResponse);
      const retryRawText = contentText(retryResponse.content).trim();
      if (!retryRawText && retryResponse.errorMessage?.trim()) {
        throw Object.assign(new Error(retryResponse.errorMessage.trim()), { code: 'model_invocation_failed' });
      }
      const retryReasoning = extractReasoning(retryResponse.content);
      const retryUsage = extractUsage((retryResponse as { usage?: unknown }).usage);
      try {
        const parsed = parseGeneratedJsonObject(
          retryRawText,
          retryResponse.stopReason === 'length' ? undefined : jsonSchema,
        );
        return {
          object: parsed,
          raw_text: retryRawText,
          ...(retryReasoning ? { reasoning: retryReasoning } : {}),
          ...(retryUsage ? { usage: retryUsage } : {}),
          ...(model.id ? { model_id: model.id } : {}),
        };
      } catch {
        if (retryResponse.stopReason === 'length' || truncated) {
          throw new Error('AI 生成内容过长被截断，未能输出完整 JSON，请重试。');
        }
        if (!retryRawText) {
          throw new Error('AI 模型未返回内容，请检查当前默认模型或网络连接后重试。');
        }
        throw new Error('AI 返回的结构化内容格式无效，未能解析，请重试。');
      }
    }
  }

  async shutdown(): Promise<void> {
    for (const controller of this.activeTitleControllers) {
      controller.abort();
    }
    this.activeTitleControllers.clear();
    this.sessionMetaCache.clear();
    this.danglingAskCache.clear();
    for (const controller of this.activeNextPromptControllers.values()) {
      controller.abort();
    }
    this.activeNextPromptControllers.clear();
    for (const slot of this.runs.values()) {
      slot.goalExtension?.pause('interrupted');
      if (slot.pendingQuestion) {
        const pending = slot.pendingQuestion;
        slot.pendingQuestion = undefined;
        slot.state = { ...slot.state, pending_question: undefined };
        pending.reject(new Error('Agent runtime stopping.'));
      }
      if (slot.pendingWorkModeRequest) {
        const pending = slot.pendingWorkModeRequest;
        slot.pendingWorkModeRequest = undefined;
        slot.state = { ...slot.state, pending_work_mode_request: undefined };
        pending.reject(new Error('Agent runtime stopping.'));
      }
      slot.approvalController?.cancel('Agent runtime stopping.');
      if (slot.state.status === 'running') slot.abortController.abort(new Error('Agent runtime stopping.'));
    }
    this.browserSubagentPool.disposeAll();
    await this.persistQueue.catch(() => undefined);
  }
}

function extractBalancedJsonSlice(text: string): string | null {
  for (let start = 0; start < text.length; start += 1) {
    const opener = text[start];
    if (opener !== '{' && opener !== '[') continue;
    const stack: string[] = [opener === '{' ? '}' : ']'];
    let inString = false;
    let escaped = false;
    for (let i = start + 1; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{' || ch === '[') {
        stack.push(ch === '{' ? '}' : ']');
      } else if (ch === '}' || ch === ']') {
        if (ch !== stack[stack.length - 1]) break;
        stack.pop();
        if (stack.length === 0) {
          return text.slice(start, i + 1);
        }
      }
    }
  }
  return null;
}

function singleStringPropertyKey(jsonSchema?: Record<string, unknown>): string | null {
  if (!jsonSchema || jsonSchema.type !== 'object') return null;
  const props = jsonSchema.properties;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return null;
  const entries = Object.entries(props as Record<string, unknown>);
  if (entries.length !== 1) return null;
  const [key, fieldSchema] = entries[0];
  if (!fieldSchema || typeof fieldSchema !== 'object' || Array.isArray(fieldSchema)) return null;
  return (fieldSchema as { type?: unknown }).type === 'string' ? key : null;
}

function stripReasoningTags(text: string): string {
  return text.replace(/<(think|thought)>[\s\S]*?<\/\1>/gi, '');
}

export function parseGeneratedJsonObject(rawText: string, jsonSchema?: Record<string, unknown>): unknown {
  const stripped = stripReasoningTags(rawText);
  const cleaned = stripped.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!cleaned) {
    throw new Error('AI 返回了空内容，未能生成有效 JSON。');
  }
  let primaryError: unknown;
  try {
    return JSON.parse(cleaned) as unknown;
  } catch (err) {
    primaryError = err;
  }

  const fenceMatch = stripped.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim()) as unknown;
    } catch {
      // Fall through to balanced slice extraction.
    }
  }

  const balanced = extractBalancedJsonSlice(cleaned);
  if (balanced) {
    try {
      return JSON.parse(balanced) as unknown;
    } catch {
      // Fall through to single-string-field schema fallback.
    }
  }

  const fallbackKey = singleStringPropertyKey(jsonSchema);
  if (fallbackKey && cleaned) {
    return { [fallbackKey]: cleaned };
  }

  if (primaryError instanceof SyntaxError) {
    throw new Error('AI 返回的内容不是有效的 JSON 格式，请重试。');
  }
  throw primaryError instanceof Error ? primaryError : new Error('Failed to parse generated JSON.');
}
