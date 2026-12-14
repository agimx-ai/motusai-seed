import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { DynamicAgentToolDescriptor } from './seed-tools.mjs';

export const attachmentContextStart = '<!-- motusai:attachment-context:start -->';
export const attachmentContextEnd = '<!-- motusai:attachment-context:end -->';
export const attachmentContextInstructions =
  'Attachment references are exact. For ordinary reading, use an available tool listed in read_with with the supplied path or attachment_id. If requires_work_mode="true", call request_work_mode first to unlock that tool before reading the attachment. If read_with is unavailable, explain that no installed capability can read this attachment type. Never guess, search for, or reconstruct an attachment path.';

export type PromptAttachment =
  | { source: 'workspace'; name: string; mime_type: string; size: number; path: string }
  | { source: 'filesystem'; name: string; mime_type: string; size: number; path: string }
  | { source: 'temporary'; name: string; mime_type: string; size: number; attachment_id: string };

export type AttachmentMetadata = {
  id: string;
  auth_id: string;
  name: string;
  mime_type: string;
  size: number;
  created_at: string;
  expires_at: string;
  conversation_id?: string;
  retained_at?: string;
};

const TEXT_BYTE_LIMIT = 4 * 1024 * 1024;
const IMAGE_BYTE_LIMIT = 10 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TEXT_ATTACHMENT_MIME_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/yaml',
  'application/x-yaml',
]);

const TEXT_ATTACHMENT_EXTENSION_PATTERN =
  /\.(?:md|markdown|txt|json|jsonl|csv|tsv|ya?ml|xml|html|css|jsx?|tsx?|py|sh|base|canvas|excalidraw|toml|ini|cfg|conf|log|sql|svg|rst|org|tex|vue|svelte|scss|less|go|rs|java|kt|swift|rb|php|c|h|cpp|hpp|cs|r|mjs|cjs|mts|cts|bat|ps1|zsh|bash|env|gitignore|editorconfig)$/i;

function isTextAttachment(metadata: Pick<AttachmentMetadata, 'name' | 'mime_type'>): boolean {
  const mimeType = metadata.mime_type.toLocaleLowerCase();
  return (
    mimeType.startsWith('text/') ||
    TEXT_ATTACHMENT_MIME_TYPES.has(mimeType) ||
    TEXT_ATTACHMENT_EXTENSION_PATTERN.test(metadata.name)
  );
}

function imageMimeType(name: string, mimeType: string): string | null {
  if (['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mimeType)) return mimeType;
  const extension = extname(name).toLocaleLowerCase();
  if (extension === '.png') return 'image/png';
  if (extension === '.gif') return 'image/gif';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  return null;
}

export function temporaryAttachmentInputModality(
  metadata: Pick<AttachmentMetadata, 'name' | 'mime_type'>,
): 'text' | 'image' | null {
  return isTextAttachment(metadata) ? 'text' : imageMimeType(metadata.name, metadata.mime_type) ? 'image' : null;
}

function textWindow(body: string, offsetValue: unknown, limitValue: unknown) {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const offset = Math.max(1, Math.floor(Number(offsetValue) || 1));
  const limit = Math.min(2_000, Math.max(1, Math.floor(Number(limitValue) || 2_000)));
  const selected = lines.slice(offset - 1, offset - 1 + limit);
  return {
    text: selected.join('\n'),
    line_offset: offset,
    lines_read: selected.length,
    total_lines: lines.length,
  };
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function stringListAnnotation(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function resolveAttachmentReaders(
  attachment: Exclude<PromptAttachment, { source: 'temporary' }>,
  descriptors: readonly DynamicAgentToolDescriptor[],
  modelInputModalities: readonly string[],
  activeToolNames: ReadonlySet<string>,
): string[] {
  const mimeType = attachment.mime_type.toLocaleLowerCase();
  const extension = extname(attachment.name).toLocaleLowerCase();
  const matched = new Set<string>();
  for (const descriptor of descriptors) {
    if (descriptor.risk !== 'read' || descriptor.annotations?.['agent.hidden'] === true) continue;
    const toolName =
      typeof descriptor.annotations?.['agent.tool_name'] === 'string' && descriptor.annotations['agent.tool_name'].trim()
        ? descriptor.annotations['agent.tool_name'].trim()
        : descriptor.tool_name;
    if (!activeToolNames.has(toolName)) continue;
    const mimeTypes = stringListAnnotation(descriptor.annotations?.['agent.attachment_mime_types']);
    const extensions = stringListAnnotation(descriptor.annotations?.['agent.attachment_extensions']);
    if (!mimeTypes.length && !extensions.length) continue;
    const requiredModalities = stringListAnnotation(descriptor.annotations?.['agent.required_model_input_modalities']);
    if (!requiredModalities.every((mod) => modelInputModalities.includes(mod))) continue;
    const matchesExt = extensions.some((candidate) => candidate.toLocaleLowerCase() === extension);
    const matchesMime = mimeTypes.some((candidate) => {
      const declared = candidate.toLocaleLowerCase();
      return declared.endsWith('/*') ? mimeType.startsWith(declared.slice(0, -1)) : mimeType === declared;
    });
    if (matchesExt || matchesMime) {
      matched.add(toolName);
    }
  }
  return [...matched].sort();
}

export function formatPromptAttachmentContextBlock(
  attachments: readonly PromptAttachment[],
  descriptors: readonly DynamicAgentToolDescriptor[],
  modelInputModalities: readonly string[],
  activeToolNames: ReadonlySet<string>,
  workModeToolNames?: ReadonlySet<string>,
): string {
  if (!attachments.length) return '';
  const entries = attachments.map((item) => {
    if (item.source === 'temporary') {
      const modality = temporaryAttachmentInputModality(item);
      const canReadTemp = Boolean(
        modality && activeToolNames.has('attachment_read') && modelInputModalities.includes(modality),
      );
      return `<attachment source="temporary" name="${escapeAttribute(item.name)}" type="${escapeAttribute(item.mime_type)}" size="${item.size}" attachment_id="${escapeAttribute(item.attachment_id)}" read_with="${canReadTemp ? 'attachment_read' : 'unavailable'}" />`;
    }
    const readers = resolveAttachmentReaders(item, descriptors, modelInputModalities, activeToolNames);
    if (readers.length > 0) {
      return `<attachment source="${item.source}" name="${escapeAttribute(item.name)}" type="${escapeAttribute(item.mime_type)}" size="${item.size}" path="${escapeAttribute(item.path)}" read_with="${readers.join(',')}" />`;
    }
    const workReaders = workModeToolNames
      ? resolveAttachmentReaders(item, descriptors, modelInputModalities, workModeToolNames)
      : [];
    if (workReaders.length > 0) {
      return `<attachment source="${item.source}" name="${escapeAttribute(item.name)}" type="${escapeAttribute(item.mime_type)}" size="${item.size}" path="${escapeAttribute(item.path)}" read_with="${workReaders.join(',')}" requires_work_mode="true" />`;
    }
    return `<attachment source="${item.source}" name="${escapeAttribute(item.name)}" type="${escapeAttribute(item.mime_type)}" size="${item.size}" path="${escapeAttribute(item.path)}" read_with="unavailable" />`;
  });
  return [attachmentContextStart, attachmentContextInstructions, ...entries, attachmentContextEnd].join('\n');
}

export class AgentAttachmentStore {
  private readonly root: string;
  private readonly fallbackRoots: string[];

  constructor(dataPath: string, fallbackRoots: string[] = []) {
    this.root = join(dataPath, 'attachments');
    this.fallbackRoots = fallbackRoots;
  }

  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    await this.cleanupExpired();
  }

  private async locateAttachment(id: string): Promise<{ root: string; metadata: AttachmentMetadata }> {
    if (!UUID_PATTERN.test(id)) {
      throw Object.assign(new Error('Attachment id is invalid.'), { code: 'invalid_attachment' });
    }
    for (const dir of [this.root, ...this.fallbackRoots]) {
      try {
        const raw = await readFile(join(dir, `${id}.json`), 'utf8');
        const metadata = JSON.parse(raw) as AttachmentMetadata;
        return { root: dir, metadata };
      } catch {
        // Try next candidate directory.
      }
    }
    throw Object.assign(new Error('Attachment is unavailable or has expired.'), { code: 'attachment_unavailable' });
  }

  async readRaw(
    idValue: string,
    ownerAuthorizationId: string,
    maxBytes = 10 * 1024 * 1024,
  ): Promise<{ name: string; mimeType: string; kind: 'text' | 'binary'; data: Buffer }> {
    const id = String(idValue || '');
    const { root, metadata } = await this.locateAttachment(id);
    if (!ownerAuthorizationId || metadata.auth_id !== ownerAuthorizationId) {
      throw Object.assign(new Error('Attachment does not belong to the authorized local client.'), {
        code: 'attachment_forbidden',
      });
    }
    if (!metadata.retained_at && Date.parse(metadata.expires_at) <= Date.now()) {
      await Promise.all([
        rm(join(root, `${id}.bin`), { force: true }),
        rm(join(root, `${id}.json`), { force: true }),
      ]);
      throw Object.assign(new Error('Attachment is unavailable or has expired.'), { code: 'attachment_unavailable' });
    }
    const bodyPath = join(root, `${id}.bin`);
    const file = await stat(bodyPath);
    if (!file.isFile() || file.size !== metadata.size) {
      throw Object.assign(new Error('Attachment data is unavailable.'), { code: 'attachment_unavailable' });
    }
    if (file.size > maxBytes) {
      throw Object.assign(new Error('Attachment is too large.'), { code: 'attachment_too_large' });
    }
    const buffer = await readFile(bodyPath);
    const kind =
      isTextAttachment(metadata) && !/\.(?:zip|skill)$/i.test(metadata.name) ? 'text' : 'binary';
    return { name: metadata.name, mimeType: metadata.mime_type, kind, data: buffer };
  }

  async read(
    args: { attachment_id?: unknown; offset?: unknown; limit?: unknown },
    ownerAuthorizationId: string,
  ): Promise<{
    content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mime_type: string }>;
    details: Record<string, unknown>;
  }> {
    const id = String(args.attachment_id || '');
    const { root, metadata } = await this.locateAttachment(id);
    if (!ownerAuthorizationId || metadata.auth_id !== ownerAuthorizationId) {
      throw Object.assign(new Error('Attachment does not belong to the authorized local client.'), {
        code: 'attachment_forbidden',
      });
    }
    if (!metadata.retained_at && Date.parse(metadata.expires_at) <= Date.now()) {
      await Promise.all([
        rm(join(root, `${id}.bin`), { force: true }),
        rm(join(root, `${id}.json`), { force: true }),
      ]);
      throw Object.assign(new Error('Attachment is unavailable or has expired.'), { code: 'attachment_unavailable' });
    }

    const bodyPath = join(root, `${id}.bin`);
    const file = await stat(bodyPath);
    if (!file.isFile() || file.size !== metadata.size) {
      throw Object.assign(new Error('Attachment data is unavailable.'), { code: 'attachment_unavailable' });
    }
    const publicMetadata = {
      attachment_id: metadata.id,
      name: metadata.name,
      mime_type: metadata.mime_type,
      size: metadata.size,
      created_at: metadata.created_at,
      expires_at: metadata.expires_at,
    };

    if (isTextAttachment(metadata)) {
      if (metadata.size > TEXT_BYTE_LIMIT) {
        throw Object.assign(new Error('Text attachment is too large to read.'), { code: 'attachment_too_large' });
      }
      const window = textWindow(await readFile(bodyPath, 'utf8'), args.offset, args.limit);
      const { text, ...details } = window;
      return {
        content: [{ type: 'text', text }],
        details: { ...publicMetadata, ...details },
      };
    }

    const imgMime = imageMimeType(metadata.name, metadata.mime_type);
    if (imgMime) {
      if (metadata.size > IMAGE_BYTE_LIMIT) {
        throw Object.assign(new Error('Image attachment is too large to read.'), { code: 'attachment_too_large' });
      }
      return {
        content: [{ type: 'image', data: (await readFile(bodyPath)).toString('base64'), mime_type: imgMime }],
        details: publicMetadata,
      };
    }

    throw Object.assign(new Error('Use a specialized document tool for this attachment type.'), {
      code: 'attachment_requires_specialized_tool',
    });
  }

  private async cleanupExpired(): Promise<void> {
    const entries = await readdir(this.root).catch(() => [] as string[]);
    const ids = new Set(
      entries.flatMap((entry) => {
        const match = /^([0-9a-f-]{36})\.(?:bin|json)$/i.exec(entry);
        return match && UUID_PATTERN.test(match[1]!) ? [match[1]!] : [];
      }),
    );
    await Promise.all(
      [...ids].map(async (id) => {
        try {
          const metadata = JSON.parse(await readFile(join(this.root, `${id}.json`), 'utf8')) as AttachmentMetadata;
          if (metadata.retained_at || Date.parse(metadata.expires_at) > Date.now()) return;
        } catch {
          // Remove orphaned or corrupted temporary files.
        }
        await Promise.all([
          rm(join(this.root, `${id}.bin`), { force: true }),
          rm(join(this.root, `${id}.json`), { force: true }),
        ]);
      }),
    );
  }
}
