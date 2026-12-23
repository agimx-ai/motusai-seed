import { Brain, Check, Lock, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import type {
  BuiltinAgentMemoryEntry,
  BuiltinAgentMemoryLayer,
  BuiltinAgentMemoryView,
} from '../../../shared/agent-runtime';
import { isStaleTemporaryFocusMemory } from '../../../shared/home-memory-hygiene';
import {
  LiquidGlassPopover,
  LiquidGlassSection,
  type LiquidGlassAnchor,
} from '../../components/LiquidGlass';

type MemoryTab = 'long_term' | 'recent';

const IDENTITY_HINT_RE =
  /^(?:我是|我叫|我的名字|我负责|我在|我属于|我从事|我在做|我的角色|i am\b|i'm\b|my name is\b|my role is\b)/i;

const LEGACY_BRACKET_PREFIX_RE = /^\[(\d{2}-\d{2}\s+\d{2}:\d{2})(?:\s*·\s*([^\]]+))?\]\s*/;

function resolveLayer(entry: BuiltinAgentMemoryEntry): BuiltinAgentMemoryLayer {
  if (entry.layer === 'identity' || entry.layer === 'principle' || entry.layer === 'recent') {
    return entry.layer;
  }
  return entry.category === 'fact' ? 'identity' : 'principle';
}

function inferLongTermInput(content: string): {
  layer: 'identity' | 'principle';
  category: 'fact' | 'preference';
} {
  if (IDENTITY_HINT_RE.test(content.trim())) {
    return { layer: 'identity', category: 'fact' };
  }
  return { layer: 'principle', category: 'preference' };
}

type ParsedRecentEpisode = {
  actionTag?: string;
  prompt?: string;
  reply: string;
};

export function parseRecentEpisodeContent(raw: string): ParsedRecentEpisode {
  let body = raw.trim();
  let actionTag: string | undefined;

  const legacyMatch = LEGACY_BRACKET_PREFIX_RE.exec(body);
  if (legacyMatch) {
    actionTag = legacyMatch[2]?.trim() || undefined;
    body = body.slice(legacyMatch[0].length).trim();
  }

  const arrowIdx = body.indexOf(' → ');
  if (arrowIdx > 0) {
    let promptPart = body.slice(0, arrowIdx).trim();
    const replyPart = body.slice(arrowIdx + 3).trim();
    if (!actionTag) {
      const dotIdx = promptPart.indexOf(' · ');
      if (dotIdx > 0 && dotIdx <= 24) {
        actionTag = promptPart.slice(0, dotIdx).trim();
        promptPart = promptPart.slice(dotIdx + 3).trim();
      }
    }
    if (promptPart && replyPart) {
      return {
        ...(actionTag ? { actionTag } : {}),
        prompt: promptPart,
        reply: replyPart,
      };
    }
  }

  return {
    ...(actionTag ? { actionTag } : {}),
    reply: body || raw.trim(),
  };
}

function formatMemoryTime(iso: string | undefined, locale: string): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  const now = new Date();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const isZh = locale.startsWith('zh');

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dateStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((todayStart - dateStart) / 86_400_000);

  if (dayDiff === 0) return isZh ? `今天 ${hh}:${mm}` : `Today ${hh}:${mm}`;
  if (dayDiff === 1) return isZh ? `昨天 ${hh}:${mm}` : `Yesterday ${hh}:${mm}`;
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}-${day} ${hh}:${mm}`;
}

function formatExpiryCountdown(
  expiresIso: string | null | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null {
  if (!expiresIso) return null;
  const expMs = Date.parse(expiresIso);
  if (!Number.isFinite(expMs)) return null;
  const diffDays = Math.ceil((expMs - Date.now()) / 86_400_000);
  if (diffDays <= 1) return t('home.memoryExpiresSoon');
  return t('home.memoryExpiresInDays', { days: diffDays });
}

export function MemoryDrawer({
  open,
  anchor,
  onClose,
}: {
  open: boolean;
  anchor?: LiquidGlassAnchor | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<MemoryTab>('long_term');
  const [memory, setMemory] = useState<BuiltinAgentMemoryView>({ mode: 'manual', revision: 0, entries: [] });
  const [loading, setLoading] = useState(false);

  // Low-frequency collapsible quick-add (hidden by default — natural dialogue is primary)
  const [addOpen, setAddOpen] = useState(false);
  const [newContent, setNewContent] = useState('');
  const [adding, setAdding] = useState(false);
  const addInputRef = useRef<HTMLInputElement | null>(null);

  // Inline editing for long-term memories
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const loadMemory = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await window.motusSeed.agentSettingsSnapshot();
      setMemory(snap.memory);
    } catch {
      // Keep previous view
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadMemory();
    } else {
      setAddOpen(false);
      setNewContent('');
      setEditingId(null);
      setEditingText('');
    }
  }, [open, loadMemory]);

  useEffect(() => {
    if (addOpen) {
      window.setTimeout(() => addInputRef.current?.focus(), 0);
    }
  }, [addOpen]);

  useEffect(() => {
    if (editingId) {
      window.setTimeout(() => {
        const el = editTextareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 0);
    }
  }, [editingId]);

  const proposedEntries = useMemo(
    () =>
      memory.entries
        .filter((entry) => entry.status === 'proposed')
        .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')),
    [memory.entries],
  );

  const longTermEntries = useMemo(
    () =>
      memory.entries
        .filter((entry) => entry.status !== 'proposed' && resolveLayer(entry) !== 'recent')
        .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')),
    [memory.entries],
  );

  const recentEntries = useMemo(
    () =>
      memory.entries
        .filter((entry) => entry.status !== 'proposed' && resolveLayer(entry) === 'recent')
        .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')),
    [memory.entries],
  );

  const handleConfirm = async (entry: BuiltinAgentMemoryEntry) => {
    try {
      const next = await window.motusSeed.agentConfirmMemory(entry.id, memory.revision);
      setMemory(next);
      toast.success(t('home.memoryConfirmed'));
    } catch {
      await loadMemory();
    }
  };

  const handleReject = async (entry: BuiltinAgentMemoryEntry) => {
    try {
      const next = await window.motusSeed.agentRejectMemory(entry.id, memory.revision);
      setMemory(next);
      toast.success(t('home.memoryDismissed'));
    } catch {
      await loadMemory();
    }
  };

  const handleRemove = async (entry: BuiltinAgentMemoryEntry) => {
    try {
      const next = await window.motusSeed.agentRemoveMemory(entry.id, memory.revision);
      setMemory(next);
      if (editingId === entry.id) {
        setEditingId(null);
        setEditingText('');
      }
    } catch {
      await loadMemory();
    }
  };

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault();
    const content = newContent.trim();
    if (!content) return;
    setAdding(true);
    try {
      const inferred = inferLongTermInput(content);
      const next = await window.motusSeed.agentUpsertMemory({
        content,
        layer: inferred.layer,
        category: inferred.category,
        status: 'confirmed',
      });
      setMemory(next);
      setNewContent('');
      setAddOpen(false);
      setTab('long_term');
      toast.success(t('home.memoryAdded'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('home.memoryAddFailed'));
    } finally {
      setAdding(false);
    }
  };

  const startEditing = (entry: BuiltinAgentMemoryEntry) => {
    setAddOpen(false);
    setEditingId(entry.id);
    setEditingText(entry.content);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditingText('');
  };

  const commitEdit = async (entry: BuiltinAgentMemoryEntry) => {
    const trimmed = editingText.trim();
    if (!trimmed) return;
    if (trimmed === entry.content.trim()) {
      cancelEditing();
      return;
    }
    setSavingEdit(true);
    try {
      const next = await window.motusSeed.agentUpsertMemory({
        id: entry.id,
        expected_revision: memory.revision,
        content: trimmed,
      });
      setMemory(next);
      cancelEditing();
      toast.success(t('home.memoryUpdated'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('home.memoryUpdateFailed'));
      await loadMemory();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleKeepFocus = async (entry: BuiltinAgentMemoryEntry) => {
    try {
      const next = await window.motusSeed.agentUpsertMemory({
        id: entry.id,
        expected_revision: memory.revision,
        content: entry.content,
      });
      setMemory(next);
      toast.success(t('home.memoryFocusKept'));
    } catch {
      await loadMemory();
    }
  };

  const handleEditKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, entry: BuiltinAgentMemoryEntry) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelEditing();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void commitEdit(entry);
    }
  };

  const handleAddKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setAddOpen(false);
      setNewContent('');
    }
  };

  const longTermBadgeLabel = (entry: BuiltinAgentMemoryEntry) =>
    resolveLayer(entry) === 'identity' ? t('home.memoryTabIdentity') : t('home.memoryTabPrinciple');

  return (
    <LiquidGlassPopover
      open={open}
      anchor={anchor}
      width={404}
      onClose={onClose}
      ariaLabel={t('home.memoryTitle')}
      headerLeft={
        <>
          <Brain size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
            {t('home.memoryTitle')}
          </span>
        </>
      }
      headerRight={
        <button
          type="button"
          onClick={() => {
            if (addOpen) {
              setAddOpen(false);
              setNewContent('');
            } else {
              cancelEditing();
              setTab('long_term');
              setAddOpen(true);
            }
          }}
          aria-expanded={addOpen}
          className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors ${
            addOpen
              ? 'bg-black/[0.07] text-foreground dark:bg-white/[0.12]'
              : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
          }`}
        >
          {addOpen ? <X size={11.5} /> : <Plus size={11.5} />}
          <span>{addOpen ? t('home.memoryEditCancel') : t('home.memoryQuickAdd')}</span>
        </button>
      }
      bodyClassName="p-0"
    >
      <div className="flex max-h-[min(520px,calc(100vh-96px))] flex-col text-xs">
        {/* Two-layer Human-Centric Tabs: Remembered vs Recent Impressions */}
        <div className="flex items-center border-b border-black/[0.06] px-3 py-2 dark:border-white/[0.08]">
          <div className="flex items-center gap-0.5 rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.07]">
            <button
              type="button"
              onClick={() => setTab('long_term')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                tab === 'long_term'
                  ? 'bg-white text-foreground shadow-xs dark:bg-white/[0.16]'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>{t('home.memoryTabLongTerm')}</span>
              {longTermEntries.length > 0 && (
                <span className="text-[10.5px] font-normal text-muted-foreground">
                  {longTermEntries.length}
                </span>
              )}
              {proposedEntries.length > 0 && (
                <span
                  aria-label={t('home.memoryPendingSection', { count: proposedEntries.length })}
                  className="h-1.5 w-1.5 rounded-full bg-amber-500"
                />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('recent');
                setAddOpen(false);
                cancelEditing();
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                tab === 'recent'
                  ? 'bg-white text-foreground shadow-xs dark:bg-white/[0.16]'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>{t('home.memoryTabRecent')}</span>
              {recentEntries.length > 0 && (
                <span className="text-[10.5px] font-normal text-muted-foreground">
                  {recentEntries.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Quick-Add Input (shown only when explicitly toggled) */}
        {addOpen && tab === 'long_term' && (
          <form
            onSubmit={handleAdd}
            className="flex items-center gap-1.5 border-b border-black/[0.06] bg-black/[0.02] px-3 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]"
          >
            <input
              ref={addInputRef}
              value={newContent}
              onChange={(event) => setNewContent(event.target.value)}
              onKeyDown={handleAddKeyDown}
              placeholder={t('home.memoryInputPlaceholder')}
              className="h-8 flex-1 rounded-lg border border-black/[0.08] bg-white/85 px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground outline-none focus:border-foreground/30 dark:border-white/[0.12] dark:bg-white/[0.06]"
            />
            <button
              type="submit"
              disabled={adding || !newContent.trim()}
              className="inline-flex h-8 shrink-0 items-center rounded-lg bg-foreground px-3 text-[12px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {t('home.memoryAdd')}
            </button>
          </form>
        )}

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
          {tab === 'long_term' ? (
            <>
              {proposedEntries.length > 0 && (
                <section className="space-y-2">
                  <div className="px-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                    {t('home.memoryPendingSection', { count: proposedEntries.length })}
                  </div>
                  {proposedEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-amber-500/35 bg-amber-500/8 p-2.5"
                    >
                      <p className="m-0 text-[12.5px] leading-relaxed text-foreground">
                        {entry.content}
                      </p>
                      <div className="mt-2 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleReject(entry)}
                          className="rounded-md border border-black/[0.08] bg-white/75 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground dark:border-white/[0.12] dark:bg-white/[0.08]"
                        >
                          {t('home.memoryReject')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleConfirm(entry)}
                          className="inline-flex items-center gap-1 rounded-md bg-foreground px-2 py-1 text-[11px] font-medium text-background hover:opacity-90"
                        >
                          <Check size={11} />
                          {t('home.memoryConfirm')}
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {loading && memory.entries.length === 0 ? (
                <LiquidGlassSection className="py-7 text-center text-[12px] text-muted-foreground">
                  {t('home.loading')}
                </LiquidGlassSection>
              ) : longTermEntries.length === 0 ? (
                proposedEntries.length === 0 ? (
                  <LiquidGlassSection className="px-4 py-8 text-center">
                    <p className="m-0 text-[12.5px] font-medium text-foreground/85">
                      {t('home.memoryEmptyLongTermTitle')}
                    </p>
                    <p className="mx-auto mt-1.5 mb-0 max-w-[280px] text-[11.5px] leading-relaxed text-muted-foreground">
                      {t('home.memoryEmptyLongTermHint')}
                    </p>
                  </LiquidGlassSection>
                ) : null
              ) : (
                <ul className="m-0 space-y-2 p-0">
                  {longTermEntries.map((entry) => {
                    const isEditing = editingId === entry.id;
                    const isStaleFocus = !isEditing && isStaleTemporaryFocusMemory(entry, recentEntries);
                    return (
                      <li key={entry.id} className="list-none">
                        <LiquidGlassSection className="group p-2.5">
                          {isEditing ? (
                            <div className="space-y-2">
                              <textarea
                                ref={editTextareaRef}
                                value={editingText}
                                onChange={(event) => setEditingText(event.target.value)}
                                onKeyDown={(event) => handleEditKeyDown(event, entry)}
                                rows={2}
                                className="w-full resize-none rounded-lg border border-black/[0.1] bg-white/85 px-2.5 py-1.5 text-[12.5px] leading-relaxed text-foreground outline-none focus:border-foreground/30 dark:border-white/[0.14] dark:bg-white/[0.06]"
                              />
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={cancelEditing}
                                  disabled={savingEdit}
                                  className="rounded-md border border-black/[0.08] bg-white/75 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground dark:border-white/[0.12] dark:bg-white/[0.08]"
                                >
                                  {t('home.memoryEditCancel')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void commitEdit(entry)}
                                  disabled={savingEdit || !editingText.trim()}
                                  className="inline-flex items-center gap-1 rounded-md bg-foreground px-2.5 py-1 text-[11px] font-medium text-background hover:opacity-90 disabled:opacity-40"
                                >
                                  <Check size={11} />
                                  {t('home.memoryEditSave')}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-start justify-between gap-2">
                                <p className="m-0 flex-1 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-foreground">
                                  {entry.content}
                                </p>
                                <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                                  <button
                                    type="button"
                                    onClick={() => startEditing(entry)}
                                    aria-label={t('home.memoryEdit')}
                                    className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                                  >
                                    <Pencil size={11.5} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleRemove(entry)}
                                    aria-label={t('home.memoryDelete')}
                                    className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-black/[0.05] hover:text-destructive dark:hover:bg-white/[0.08]"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                                <span className="rounded-md bg-black/[0.045] px-1.5 py-0.5 font-medium dark:bg-white/[0.08]">
                                  {longTermBadgeLabel(entry)}
                                </span>
                                {entry.locked && (
                                  <span className="inline-flex items-center gap-0.5">
                                    <Lock size={9.5} />
                                    {t('home.memoryLocked')}
                                  </span>
                                )}
                                {isStaleFocus && (
                                  <>
                                    <span className="rounded-md bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
                                      {t('home.memoryStaleFocus')}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void handleKeepFocus(entry)}
                                      className="rounded-md px-1.5 py-0.5 font-medium text-foreground/80 transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                                    >
                                      {t('home.memoryKeepFocus')}
                                    </button>
                                  </>
                                )}
                              </div>
                            </>
                          )}
                        </LiquidGlassSection>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          ) : loading && memory.entries.length === 0 ? (
            <LiquidGlassSection className="py-7 text-center text-[12px] text-muted-foreground">
              {t('home.loading')}
            </LiquidGlassSection>
          ) : recentEntries.length === 0 ? (
            <LiquidGlassSection className="px-4 py-8 text-center">
              <p className="m-0 text-[12.5px] font-medium text-foreground/85">
                {t('home.memoryEmptyRecentTitle')}
              </p>
              <p className="mx-auto mt-1.5 mb-0 max-w-[280px] text-[11.5px] leading-relaxed text-muted-foreground">
                {t('home.memoryEmptyRecentHint')}
              </p>
            </LiquidGlassSection>
          ) : (
            <ul className="m-0 space-y-2 p-0">
              {recentEntries.map((entry) => {
                const parsed = parseRecentEpisodeContent(entry.content);
                const when = formatMemoryTime(entry.updated_at, i18n.language);
                const fadeHint = formatExpiryCountdown(entry.expires_at, t);
                return (
                  <li key={entry.id} className="list-none">
                    <LiquidGlassSection className="group p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          {parsed.prompt && (
                            <p className="m-0 mb-1 line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                              {parsed.prompt}
                            </p>
                          )}
                          <p className="m-0 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-foreground">
                            {parsed.reply}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRemove(entry)}
                          aria-label={t('home.memoryDeleteRecent')}
                          className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-60 transition-opacity hover:bg-black/[0.05] hover:text-destructive group-hover:opacity-100 focus:opacity-100 dark:hover:bg-white/[0.08]"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                        {parsed.actionTag && (
                          <span className="rounded-md bg-black/[0.045] px-1.5 py-0.5 font-medium dark:bg-white/[0.08]">
                            {parsed.actionTag}
                          </span>
                        )}
                        {when && <span>{when}</span>}
                        {when && fadeHint && <span aria-hidden="true">·</span>}
                        {fadeHint && <span>{fadeHint}</span>}
                      </div>
                    </LiquidGlassSection>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </LiquidGlassPopover>
  );
}
