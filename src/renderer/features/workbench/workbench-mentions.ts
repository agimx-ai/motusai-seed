import type { TFunction } from 'i18next';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
} from '../../../shared/contracts';

export const MAX_WORKBENCH_DATASET_MENTIONS = 8;

export type InlinePromptEntity = {
  kind: 'dataset';
  id: string;
  label: string;
};

export type InlineTextSegment =
  | { type: 'text'; text: string }
  | { type: 'entity'; entity: InlinePromptEntity };

export type ActiveMentionMatch = {
  startIndex: number;
  endIndex: number;
  query: string;
};

export const MENTION_BOUNDARY_RE = /[\s,.;:!?(\[{'"，。！？、；：（【「『]/;
const INLINE_DATASET_TOKEN_SOURCE = '@\\[([^\\]]+)\\]\\(dataset:([^\\s)]+)\\)';

export function formatInlineDatasetToken(datasetId: string, displayName: string): string {
  const safeId = datasetId.trim().replace(/[)\s]/g, '');
  const safeLabel = (displayName || datasetId)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .trim();
  return `@[${safeLabel || safeId}](dataset:${safeId})`;
}

export function parseInlineDatasetTokens(text: string): InlineTextSegment[] {
  if (!text) return [];
  const regex = new RegExp(INLINE_DATASET_TOKEN_SOURCE, 'g');
  const segments: InlineTextSegment[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > cursor) {
      segments.push({ type: 'text', text: text.slice(cursor, match.index) });
    }
    const label = match[1]?.trim() ?? '';
    const id = match[2]?.trim() ?? '';
    if (id && label) {
      segments.push({ type: 'entity', entity: { kind: 'dataset', id, label } });
    } else {
      segments.push({ type: 'text', text: match[0] });
    }
    cursor = regex.lastIndex;
  }
  if (cursor < text.length) {
    segments.push({ type: 'text', text: text.slice(cursor) });
  }
  return segments;
}

export function extractInlineDatasetIds(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const seg of parseInlineDatasetTokens(text)) {
    if (seg.type !== 'entity') continue;
    if (seen.has(seg.entity.id)) continue;
    seen.add(seg.entity.id);
    ids.push(seg.entity.id);
  }
  return ids;
}

export function formatInlineDatasetPlainText(text: string): string {
  return parseInlineDatasetTokens(text)
    .map((seg) => (seg.type === 'entity' ? `@${seg.entity.label}` : seg.text))
    .join('');
}

export function stripInlineDatasetTokens(text: string): string {
  return parseInlineDatasetTokens(text)
    .map((seg) => (seg.type === 'entity' ? seg.entity.label : seg.text))
    .join('');
}

export function hasInlineDatasetToken(text: string): boolean {
  return new RegExp(INLINE_DATASET_TOKEN_SOURCE).test(text);
}

/**
 * Detects an active `@query` mention token directly before `caretIndex`.
 * Ignores email-like tokens such as `user@example.com`.
 */
export function detectActiveMention(text: string, caretIndex: number): ActiveMentionMatch | null {
  const safeCaret = Math.max(0, Math.min(text.length, caretIndex));
  const minLookback = Math.max(0, safeCaret - 48);

  for (let i = safeCaret - 1; i >= minLookback; i -= 1) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      return null;
    }
    if (ch === '@') {
      if (i > 0 && !MENTION_BOUNDARY_RE.test(text[i - 1]!)) {
        return null;
      }
      return {
        startIndex: i,
        endIndex: safeCaret,
        query: text.slice(i + 1, safeCaret),
      };
    }
  }
  return null;
}

/**
 * Filters datasets case-insensitively across display name, dataset_id, description, and field names/labels.
 */
export function filterDatasetsByQuery(
  datasets: WorkbenchDatasetCatalogItem[],
  query: string,
): WorkbenchDatasetCatalogItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return datasets;
  return datasets.filter((item) => {
    if (item.displayName.toLowerCase().includes(q)) return true;
    if (item.datasetId.toLowerCase().includes(q)) return true;
    if (item.description.toLowerCase().includes(q)) return true;
    return item.fields.some(
      (field) => field.name.toLowerCase().includes(q) || field.label.toLowerCase().includes(q),
    );
  });
}

export function datasetItemToAttachment(
  item: WorkbenchDatasetCatalogItem,
): Extract<WorkbenchBuildAttachment, { kind: 'dataset' }> {
  return {
    kind: 'dataset',
    datasetId: item.datasetId,
    displayName: item.displayName,
    ...(item.description ? { description: item.description } : {}),
    ...(item.sourceKind ? { sourceKind: item.sourceKind } : {}),
    cachePolicy: item.cachePolicy,
    operations: item.operations,
    fields: item.fields.slice(0, 200).map((f) => ({
      name: f.name,
      label: f.label,
      type: f.type,
      ...(f.filterable !== undefined ? { filterable: f.filterable } : {}),
      ...(f.sortable !== undefined ? { sortable: f.sortable } : {}),
      ...(f.masked !== undefined ? { masked: f.masked } : {}),
      ...(f.enum_values?.length ? { enum_values: f.enum_values } : {}),
    })),
    ...(item.relations?.length
      ? {
          relations: item.relations.slice(0, 40).map((r) => ({
            from_dataset_id: r.from_dataset_id,
            from_field: r.from_field,
            to_dataset_id: r.to_dataset_id,
            to_field: r.to_field,
            cardinality: r.cardinality,
            label: r.label,
            ...(r.description ? { description: r.description } : {}),
          })),
        }
      : {}),
  };
}

export function formatDatasetTooltip(item: WorkbenchDatasetCatalogItem, t?: TFunction): string {
  const sampleFields = item.fields
    .slice(0, 5)
    .map((f) => `${f.label || f.name}(${f.name})`)
    .join('、');
  const joinedRelations = item.relations
    ?.slice(0, 3)
    .map((r) => `${r.from_dataset_id}.${r.from_field} -> ${r.to_dataset_id}.${r.to_field}`)
    .join('; ');
  const relationSummary = item.relations?.length
    ? (t
        ? `${t('workbench.mention.relationsPrefix', {
            items: joinedRelations,
            defaultValue: `关联: ${joinedRelations}`,
          })}${
            item.relations.length > 3
              ? t('workbench.mention.relationsMore', {
                  count: item.relations.length,
                  defaultValue: ` 等 ${item.relations.length} 条`,
                })
              : ''
          }`
        : `关联: ${joinedRelations}${item.relations.length > 3 ? ` 等 ${item.relations.length} 条` : ''}`)
    : '';
  const fieldSummary = sampleFields
    ? (t
        ? `${t('workbench.mention.fieldsPrefix', {
            items: sampleFields,
            defaultValue: `字段: ${sampleFields}`,
          })}${
            item.fields.length > 5
              ? t('workbench.mention.fieldsMore', {
                  count: item.fields.length,
                  defaultValue: ` 等 ${item.fields.length} 个`,
                })
              : ''
          }`
        : `字段: ${sampleFields}${item.fields.length > 5 ? ` 等 ${item.fields.length} 个` : ''}`)
    : '';
  return [
    `${item.displayName} (${item.datasetId})`,
    item.description || '',
    fieldSummary,
    relationSummary,
  ]
    .filter(Boolean)
    .join('\n');
}
