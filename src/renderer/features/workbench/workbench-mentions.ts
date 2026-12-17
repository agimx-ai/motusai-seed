import type { TFunction } from 'i18next';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogProvider,
  WorkbenchDatasetCatalogResult,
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

export function formatInlineDatasetRef(datasetId: string, providerPluginId?: string): string {
  const parsed = providerPluginId ? { datasetId, providerPluginId } : parseInlineDatasetRef(datasetId);
  const safeId = parsed.datasetId.trim().replace(/[)\s@]/g, '');
  const safeProvider = parsed.providerPluginId?.trim().replace(/[)\s@]/g, '');
  return safeProvider ? `${safeId}@${safeProvider}` : safeId;
}

export function parseInlineDatasetRef(rawRef: string): { datasetId: string; providerPluginId?: string } {
  const trimmed = rawRef.trim();
  const sepIndex = trimmed.indexOf('@');
  if (sepIndex > 0) {
    const datasetId = trimmed.slice(0, sepIndex).trim();
    const providerPluginId = trimmed.slice(sepIndex + 1).trim();
    if (datasetId && providerPluginId) {
      return { datasetId, providerPluginId };
    }
  }
  return { datasetId: trimmed };
}

export function formatInlineDatasetToken(
  datasetId: string,
  displayName: string,
  providerPluginId?: string,
): string {
  const safeRef = formatInlineDatasetRef(datasetId, providerPluginId);
  const safeLabel = (displayName || datasetId)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .trim();
  return `@[${safeLabel || safeRef}](dataset:${safeRef})`;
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatInlineDatasetHtml(text: string): string | undefined {
  if (!hasInlineDatasetToken(text)) return undefined;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines
    .map((line) => {
      const inner = parseInlineDatasetTokens(line)
        .map((seg) =>
          seg.type === 'entity'
            ? `<span data-inline-entity="dataset" data-entity-id="${escapeHtml(seg.entity.id)}" data-entity-label="${escapeHtml(seg.entity.label)}" contenteditable="false">@${escapeHtml(seg.entity.label)}</span>`
            : escapeHtml(seg.text),
        )
        .join('');
      return `<p>${inner}</p>`;
    })
    .join('');
}

const HTML_BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

export function parseInlineDatasetHtml(html: string): string | null {
  if (!html || !html.includes('data-inline-entity') || typeof DOMParser === 'undefined') {
    return null;
  }

  let fragment = html;
  const startToken = '<!--StartFragment-->';
  const endToken = '<!--EndFragment-->';
  const startIdx = fragment.indexOf(startToken);
  const endIdx = fragment.indexOf(endToken);
  if (startIdx >= 0 && endIdx > startIdx) {
    fragment = fragment.slice(startIdx + startToken.length, endIdx);
  }

  const doc = new DOMParser().parseFromString(fragment, 'text/html');
  if (!doc?.body) return null;

  let foundEntity = false;

  const isOnlyEmptyLineBreak = (el: Element): boolean => {
    const nonEmpty = Array.from(el.childNodes).filter(
      (child) => !(child.nodeType === 3 && (child.textContent ?? '') === ''),
    );
    return nonEmpty.length === 1 && nonEmpty[0]!.nodeType === 1 && (nonEmpty[0] as Element).tagName === 'BR';
  };

  const serializeChildren = (container: Node): string => {
    const childNodes = Array.from(container.childNodes);
    const hasBlockChild = childNodes.some(
      (child) => child.nodeType === 1 && HTML_BLOCK_TAGS.has((child as Element).tagName),
    );

    if (!hasBlockChild) {
      let out = '';
      for (const child of childNodes) {
        out += serializeNode(child);
      }
      return out;
    }

    const blocks: string[] = [];
    let inlineBuffer = '';
    const flushInline = () => {
      if (inlineBuffer.length > 0) {
        blocks.push(inlineBuffer);
        inlineBuffer = '';
      }
    };

    for (const child of childNodes) {
      if (child.nodeType === 1 && HTML_BLOCK_TAGS.has((child as Element).tagName)) {
        flushInline();
        blocks.push(serializeNode(child));
      } else if (child.nodeType === 3) {
        const text = (child.textContent ?? '').replace(/\r\n?/g, '\n');
        // Ignore pretty-printed whitespace between sibling block elements.
        if (/^\s*$/.test(text)) continue;
        inlineBuffer += text;
      } else {
        inlineBuffer += serializeNode(child);
      }
    }
    flushInline();
    return blocks.join('\n');
  };

  const serializeNode = (node: Node): string => {
    if (node.nodeType === 3) {
      return (node.textContent ?? '').replace(/\r\n?/g, '\n');
    }
    if (node.nodeType !== 1) return '';
    const el = node as Element;
    if (el.hasAttribute('data-inline-entity')) {
      const id = (el.getAttribute('data-entity-id') ?? '').trim();
      const attrLabel = (el.getAttribute('data-entity-label') ?? '').trim();
      const fallbackLabel = (el.textContent ?? '').trim().replace(/^@/, '').trim();
      const label = attrLabel || fallbackLabel || id;
      if (id) {
        foundEntity = true;
        return formatInlineDatasetToken(id, label);
      }
    }
    if (el.tagName === 'BR') {
      return '\n';
    }
    if (HTML_BLOCK_TAGS.has(el.tagName) && isOnlyEmptyLineBreak(el)) {
      return '';
    }
    return serializeChildren(el);
  };

  const result = serializeChildren(doc.body);
  return foundEntity ? result : null;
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

function getDatasetMatchRank(item: WorkbenchDatasetCatalogItem, q: string): number {
  const name = item.displayName.toLowerCase();
  const id = item.datasetId.toLowerCase();
  if (name === q || id === q) return 0;
  if (name.startsWith(q) || id.startsWith(q)) return 1;
  if (name.includes(q) || id.includes(q)) return 2;
  if (
    item.description.toLowerCase().includes(q) ||
    item.providerName?.toLowerCase().includes(q) ||
    item.providerOrganizationName?.toLowerCase().includes(q) ||
    item.fields.some(
      (field) => field.name.toLowerCase().includes(q) || field.label.toLowerCase().includes(q),
    )
  ) {
    return 3;
  }
  return -1;
}

/**
 * Filters datasets case-insensitively across display name, dataset_id, description,
 * provider display name / organization name, and field names/labels, ranking exact/prefix
 * displayName/datasetId hits ahead of description/field matches while keeping each provider group contiguous.
 */
export function filterDatasetsByQuery(
  datasets: WorkbenchDatasetCatalogItem[],
  query: string,
): WorkbenchDatasetCatalogItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return datasets;
  const groups = new Map<string, Array<{ item: WorkbenchDatasetCatalogItem; rank: number; index: number }>>();
  datasets.forEach((item, index) => {
    const rank = getDatasetMatchRank(item, q);
    if (rank < 0) return;
    const providerKey = item.providerPluginId || '';
    const bucket = groups.get(providerKey);
    if (bucket) {
      bucket.push({ item, rank, index });
    } else {
      groups.set(providerKey, [{ item, rank, index }]);
    }
  });
  const sorted: WorkbenchDatasetCatalogItem[] = [];
  for (const bucket of groups.values()) {
    bucket.sort((a, b) => a.rank - b.rank || a.index - b.index);
    for (const entry of bucket) {
      sorted.push(entry.item);
    }
  }
  return sorted;
}

export function resolveMentionProviders(
  catalog: WorkbenchDatasetCatalogResult | null,
): WorkbenchDatasetCatalogProvider[] {
  if (!catalog) return [];
  if (Array.isArray(catalog.providers) && catalog.providers.length > 0) {
    return catalog.providers;
  }
  const map = new Map<string, WorkbenchDatasetCatalogProvider>();
  for (const item of catalog.datasets ?? []) {
    const key = item.providerPluginId || '__default__';
    const existing = map.get(key);
    if (existing) {
      existing.datasetCount += 1;
      continue;
    }
    map.set(key, {
      pluginId: key,
      displayName: item.providerName || item.factoryName || catalog.factoryName || key,
      ...(item.providerOrganizationId ? { organizationId: item.providerOrganizationId } : {}),
      ...(item.providerOrganizationName ? { organizationName: item.providerOrganizationName } : {}),
      datasetCount: 1,
    });
  }
  return Array.from(map.values());
}

export function filterDatasetsForMention(
  datasets: WorkbenchDatasetCatalogItem[],
  query: string,
  providerPluginId?: string | null,
): WorkbenchDatasetCatalogItem[] {
  const scoped = providerPluginId
    ? datasets.filter((item) => item.providerPluginId === providerPluginId)
    : datasets;
  return filterDatasetsByQuery(scoped, query);
}

export function datasetItemToAttachment(
  item: WorkbenchDatasetCatalogItem,
): Extract<WorkbenchBuildAttachment, { kind: 'dataset' }> {
  return {
    kind: 'dataset',
    datasetId: item.datasetId,
    displayName: item.displayName,
    ...(item.providerPluginId ? { providerPluginId: item.providerPluginId } : {}),
    ...(item.providerName ? { providerName: item.providerName } : {}),
    ...(item.description ? { description: item.description } : {}),
    ...(item.sourceKind ? { sourceKind: item.sourceKind } : {}),
    ...(item.collectionScope ? { collectionScope: item.collectionScope } : {}),
    ...(item.managedOperations?.length ? { managedOperations: item.managedOperations } : {}),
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
  const providerLabel = item.providerName
    ? item.providerOrganizationName &&
      !item.providerName.toLocaleLowerCase().includes(item.providerOrganizationName.toLocaleLowerCase())
      ? `${item.providerName} (${item.providerOrganizationName})`
      : item.providerName
    : '';
  const providerSummary = providerLabel
    ? t
      ? t('workbench.mention.providerSourcePrefix', {
          name: providerLabel,
          defaultValue: `来源: ${providerLabel}`,
        })
      : `来源: ${providerLabel}`
    : '';
  return [
    `${item.displayName} (${item.datasetId})`,
    providerSummary,
    item.description || '',
    fieldSummary,
    relationSummary,
  ]
    .filter(Boolean)
    .join('\n');
}
