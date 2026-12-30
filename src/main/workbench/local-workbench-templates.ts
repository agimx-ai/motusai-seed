import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  WorkbenchTemplateItem,
  WorkbenchTemplateManifestSummaryView,
  WorkbenchTemplatePreviewImageInput,
} from '../../shared/workbench-templates';

const MAX_LOCAL_PREVIEW_IMAGES = 6;

type LocalStoredPreviewImage = {
  filename: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
};

type LocalTemplateIndexRecord = {
  id: string;
  sourceAppId?: string;
  title: string;
  description: string;
  icon: string;
  version: number;
  includeSampleData: boolean;
  sampleRowCount: number;
  manifestSummary: WorkbenchTemplateManifestSummaryView;
  coverFilename?: string | null;
  coverMimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | null;
  previewImages?: LocalStoredPreviewImage[];
  publishedTreeHash?: string;
  useCount: number;
  createdAt: string;
  updatedAt: string;
};

type LocalTemplateIndexFile = {
  version: 1;
  templates: LocalTemplateIndexRecord[];
};

function sanitizeScopeSegment(scopeKey?: string | null): string {
  const clean = (scopeKey?.trim() || 'personal').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 96);
  return clean || 'personal';
}

function detectCoverMime(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function extForMime(mime: 'image/png' | 'image/jpeg' | 'image/webp'): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  return 'webp';
}

export class LocalWorkbenchTemplatesStore {
  constructor(private readonly getWorkbenchRootDir: () => string) {}

  private scopeDir(scopeKey?: string | null): string {
    return join(this.getWorkbenchRootDir(), '_templates', sanitizeScopeSegment(scopeKey));
  }

  private indexPath(scopeKey?: string | null): string {
    return join(this.scopeDir(scopeKey), 'index.json');
  }

  private templateDir(scopeKey: string | null | undefined, templateId: string): string {
    return join(this.scopeDir(scopeKey), templateId);
  }

  archivePath(scopeKey: string | null | undefined, templateId: string): string {
    return join(this.templateDir(scopeKey, templateId), 'package.seedapp');
  }

  private async readIndex(scopeKey?: string | null): Promise<LocalTemplateIndexFile> {
    const file = this.indexPath(scopeKey);
    if (!fs.existsSync(file)) {
      return { version: 1, templates: [] };
    }
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<LocalTemplateIndexFile>;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.templates)) {
        return { version: 1, templates: parsed.templates };
      }
    } catch {
      // Recover cleanly on corrupted local index
    }
    return { version: 1, templates: [] };
  }

  private async writeIndex(scopeKey: string | null | undefined, data: LocalTemplateIndexFile): Promise<void> {
    const dir = this.scopeDir(scopeKey);
    await mkdir(dir, { recursive: true });
    const target = this.indexPath(scopeKey);
    const tmp = `${target}.${randomUUID().slice(0, 8)}.tmp`;
    await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await rename(tmp, target);
  }

  private getStoredPreviews(rec: LocalTemplateIndexRecord): LocalStoredPreviewImage[] {
    if (Array.isArray(rec.previewImages) && rec.previewImages.length > 0) {
      return rec.previewImages.slice(0, MAX_LOCAL_PREVIEW_IMAGES);
    }
    if (rec.coverFilename && rec.coverMimeType) {
      return [{ filename: rec.coverFilename, mimeType: rec.coverMimeType }];
    }
    return [];
  }

  private async toView(scopeKey: string | null | undefined, rec: LocalTemplateIndexRecord): Promise<WorkbenchTemplateItem> {
    const stored = this.getStoredPreviews(rec);
    const previewUrls: string[] = [];
    const previewImageRefs: string[] = [];
    for (const item of stored) {
      const filePath = join(this.templateDir(scopeKey, rec.id), item.filename);
      if (!fs.existsSync(filePath)) continue;
      try {
        const buf = await readFile(filePath);
        previewUrls.push(`data:${item.mimeType};base64,${buf.toString('base64')}`);
        previewImageRefs.push(item.filename);
      } catch {
        // Ignore unreadable image file
      }
    }
    const coverUrl = previewUrls[0] ?? null;
    return {
      id: rec.id,
      source: 'local',
      title: rec.title,
      description: rec.description,
      icon: rec.icon || 'layout-grid',
      visibility: 'private',
      featured: false,
      sortOrder: 100,
      version: rec.version,
      coverUrl,
      previewUrls,
      previewImageRefs,
      includeSampleData: rec.includeSampleData,
      sampleRowCount: rec.sampleRowCount,
      manifestSummary: rec.manifestSummary,
      authorName: null,
      isOwner: true,
      sourceAppId: rec.sourceAppId ?? null,
      useCount: rec.useCount,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  async list(scopeKey?: string | null, query?: string): Promise<WorkbenchTemplateItem[]> {
    const idx = await this.readIndex(scopeKey);
    const q = query?.trim().toLowerCase() ?? '';
    const filtered = idx.templates
      .filter((item) => {
        if (!fs.existsSync(this.archivePath(scopeKey, item.id))) return false;
        if (!q) return true;
        return item.title.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return Promise.all(filtered.map((item) => this.toView(scopeKey, item)));
  }

  async getById(scopeKey: string | null | undefined, templateId: string): Promise<WorkbenchTemplateItem | null> {
    const idx = await this.readIndex(scopeKey);
    const rec = idx.templates.find((item) => item.id === templateId);
    if (!rec || !fs.existsSync(this.archivePath(scopeKey, rec.id))) return null;
    return this.toView(scopeKey, rec);
  }

  async getBySourceApp(
    scopeKey: string | null | undefined,
    appId: string,
  ): Promise<(WorkbenchTemplateItem & { publishedTreeHash?: string }) | null> {
    const idx = await this.readIndex(scopeKey);
    const rec = idx.templates.find((item) => item.sourceAppId === appId);
    if (!rec || !fs.existsSync(this.archivePath(scopeKey, rec.id))) return null;
    const view = await this.toView(scopeKey, rec);
    return {
      ...view,
      ...(rec.publishedTreeHash ? { publishedTreeHash: rec.publishedTreeHash } : {}),
    };
  }

  async save(
    scopeKey: string | null | undefined,
    input: {
      templateId?: string;
      sourceAppId?: string;
      title: string;
      description: string;
      icon: string;
      archiveFilePath: string;
      manifestSummary: WorkbenchTemplateManifestSummaryView;
      coverBase64?: string | null;
      removeCover?: boolean;
      previewImages?: WorkbenchTemplatePreviewImageInput[];
      publishedTreeHash?: string;
    },
  ): Promise<WorkbenchTemplateItem> {
    const idx = await this.readIndex(scopeKey);
    const existingIdx = idx.templates.findIndex(
      (item) =>
        (input.templateId && item.id === input.templateId) ||
        (input.sourceAppId && item.sourceAppId === input.sourceAppId),
    );
    const existing = existingIdx >= 0 ? idx.templates[existingIdx]! : null;
    const id = existing?.id ?? `local-${randomUUID()}`;
    const dir = this.templateDir(scopeKey, id);
    await mkdir(dir, { recursive: true });
    await copyFile(input.archiveFilePath, this.archivePath(scopeKey, id));

    const existingPreviews = existing ? this.getStoredPreviews(existing) : [];
    const existingByName = new Map(existingPreviews.map((item) => [item.filename, item]));
    let nextPreviews: LocalStoredPreviewImage[] = existingPreviews;

    const writeUploadedPreview = async (rawBase64: string): Promise<LocalStoredPreviewImage | null> => {
      const stripped = rawBase64.trim().replace(/^data:[^;]+;base64,/i, '');
      const buf = Buffer.from(stripped, 'base64');
      const mime = detectCoverMime(buf);
      if (!mime || buf.byteLength === 0 || buf.byteLength > 4 * 1024 * 1024) return null;
      const filename = `preview-${randomUUID().slice(0, 12)}.${extForMime(mime)}`;
      await writeFile(join(dir, filename), buf);
      return { filename, mimeType: mime };
    };

    if (input.previewImages !== undefined) {
      const resolved: LocalStoredPreviewImage[] = [];
      const seen = new Set<string>();
      for (const entry of input.previewImages.slice(0, MAX_LOCAL_PREVIEW_IMAGES)) {
        if (entry.kind === 'existing') {
          const matched = existingByName.get(entry.ref.trim());
          if (matched && !seen.has(matched.filename)) {
            seen.add(matched.filename);
            resolved.push(matched);
          }
        } else {
          const savedImg = await writeUploadedPreview(entry.base64);
          if (savedImg && !seen.has(savedImg.filename)) {
            seen.add(savedImg.filename);
            resolved.push(savedImg);
          }
        }
      }
      nextPreviews = resolved;
    } else if (input.removeCover) {
      nextPreviews = [];
    } else if (input.coverBase64) {
      const savedCover = await writeUploadedPreview(input.coverBase64);
      if (savedCover) {
        nextPreviews = [savedCover, ...existingPreviews.slice(1)].slice(0, MAX_LOCAL_PREVIEW_IMAGES);
      }
    }

    const keepFilenames = new Set(nextPreviews.map((item) => item.filename));
    for (const oldItem of existingPreviews) {
      if (!keepFilenames.has(oldItem.filename)) {
        await rm(join(dir, oldItem.filename), { force: true }).catch(() => undefined);
      }
    }

    const coverFilename = nextPreviews[0]?.filename ?? null;
    const coverMimeType = nextPreviews[0]?.mimeType ?? null;

    const now = new Date().toISOString();
    const record: LocalTemplateIndexRecord = {
      id,
      ...(input.sourceAppId ? { sourceAppId: input.sourceAppId } : {}),
      title: input.title.trim().slice(0, 160),
      description: input.description.trim().slice(0, 600),
      icon: input.icon || 'layout-grid',
      version: existing ? existing.version + 1 : 1,
      includeSampleData: input.manifestSummary.includeSampleData,
      sampleRowCount: input.manifestSummary.sampleRowCount,
      manifestSummary: input.manifestSummary,
      coverFilename,
      coverMimeType,
      previewImages: nextPreviews,
      ...(input.publishedTreeHash ? { publishedTreeHash: input.publishedTreeHash } : {}),
      useCount: existing?.useCount ?? 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    if (existingIdx >= 0) {
      idx.templates[existingIdx] = record;
    } else {
      idx.templates.unshift(record);
    }
    await this.writeIndex(scopeKey, idx);
    return this.toView(scopeKey, record);
  }

  async incrementUseCount(scopeKey: string | null | undefined, templateId: string): Promise<void> {
    const idx = await this.readIndex(scopeKey);
    const rec = idx.templates.find((item) => item.id === templateId);
    if (!rec) return;
    rec.useCount = Number(rec.useCount ?? 0) + 1;
    await this.writeIndex(scopeKey, idx);
  }

  async remove(scopeKey: string | null | undefined, templateId: string): Promise<boolean> {
    const idx = await this.readIndex(scopeKey);
    const next = idx.templates.filter((item) => item.id !== templateId);
    if (next.length === idx.templates.length) return false;
    idx.templates = next;
    await this.writeIndex(scopeKey, idx);
    await rm(this.templateDir(scopeKey, templateId), { recursive: true, force: true }).catch(() => undefined);
    return true;
  }
}
