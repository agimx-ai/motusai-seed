import { Brain, Check, Lock, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import type {
  BuiltinAgentMemoryEntry,
  BuiltinAgentMemoryLayer,
  BuiltinAgentMemoryView,
} from '../../../shared/agent-runtime';
import {
  LiquidGlassPopover,
  LiquidGlassSection,
  type LiquidGlassAnchor,
} from '../../components/LiquidGlass';

type MemoryTab = 'all' | BuiltinAgentMemoryLayer;

function resolveLayer(entry: BuiltinAgentMemoryEntry): BuiltinAgentMemoryLayer {
  if (entry.layer === 'identity' || entry.layer === 'principle' || entry.layer === 'recent') {
    return entry.layer;
  }
  return entry.category === 'fact' ? 'identity' : 'principle';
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
  const { t } = useTranslation();
  const [tab, setTab] = useState<MemoryTab>('all');
  const [memory, setMemory] = useState<BuiltinAgentMemoryView>({ mode: 'manual', revision: 0, entries: [] });
  const [loading, setLoading] = useState(false);
  const [consolidating, setConsolidating] = useState(false);
  const [newContent, setNewContent] = useState('');
  const [newLayer, setNewLayer] = useState<BuiltinAgentMemoryLayer>('principle');
  const [adding, setAdding] = useState(false);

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
    if (open) void loadMemory();
  }, [open, loadMemory]);

  const proposedEntries = useMemo(
    () => memory.entries.filter((entry) => entry.status === 'proposed'),
    [memory.entries],
  );

  const filteredEntries = useMemo(() => {
    return memory.entries.filter((entry) => {
      if (entry.status === 'proposed' && tab === 'all') return false;
      if (tab === 'all') return true;
      return resolveLayer(entry) === tab;
    });
  }, [memory.entries, tab]);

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
    } catch {
      await loadMemory();
    }
  };

  const handleConsolidate = async () => {
    setConsolidating(true);
    try {
      const res = await window.motusSeed.homeConsolidateMemory();
      setMemory(res.memory);
      toast.success(
        res.proposed_count > 0
          ? t('home.memoryConsolidatedFound', { count: res.proposed_count })
          : t('home.memoryConsolidatedNone'),
      );
    } catch {
      toast.error(t('home.memoryConsolidateFailed'));
    } finally {
      setConsolidating(false);
    }
  };

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault();
    const content = newContent.trim();
    if (!content) return;
    setAdding(true);
    try {
      const next = await window.motusSeed.agentUpsertMemory({
        content,
        layer: newLayer,
        category: newLayer === 'identity' ? 'fact' : 'preference',
        status: 'confirmed',
      });
      setMemory(next);
      setNewContent('');
      toast.success(t('home.memoryAdded'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('home.memoryAddFailed'));
    } finally {
      setAdding(false);
    }
  };

  const tabs: Array<{ id: MemoryTab; label: string }> = [
    { id: 'all', label: t('home.memoryTabAll') },
    { id: 'identity', label: t('home.memoryTabIdentity') },
    { id: 'principle', label: t('home.memoryTabPrinciple') },
    { id: 'recent', label: t('home.memoryTabRecent') },
  ];

  const layerBadgeLabel = (layer: BuiltinAgentMemoryLayer) => {
    if (layer === 'identity') return t('home.memoryTabIdentity');
    if (layer === 'recent') return t('home.memoryTabRecent');
    return t('home.memoryTabPrinciple');
  };

  return (
    <LiquidGlassPopover
      open={open}
      anchor={anchor}
      width={412}
      onClose={onClose}
      ariaLabel={t('home.memoryTitle')}
      headerLeft={
        <>
          <Brain size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
            {t('home.memoryTitle')}
          </span>
          {memory.entries.length > 0 && (
            <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.1]">
              {memory.entries.length}
            </span>
          )}
        </>
      }
      headerRight={
        <button
          type="button"
          onClick={() => void handleConsolidate()}
          disabled={consolidating}
          className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
        >
          <Sparkles size={11.5} />
          <span>{consolidating ? t('home.memoryConsolidating') : t('home.memoryConsolidate')}</span>
        </button>
      }
      bodyClassName="p-0"
    >
      <div className="flex max-h-[min(540px,calc(100vh-96px))] flex-col text-xs">
        {/* Segmented Layer Filter */}
        <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-3 py-2 dark:border-white/[0.08]">
          <div className="flex items-center gap-0.5 rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.07]">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-white text-foreground shadow-xs dark:bg-white/[0.16]'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span className="truncate text-[10.5px] text-muted-foreground/85">
            确认后生效
          </span>
        </div>

        {/* Scrollable Entries */}
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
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
                  <p className="m-0 text-[12.5px] leading-relaxed text-foreground">{entry.content}</p>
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
          ) : filteredEntries.length === 0 ? (
            <LiquidGlassSection className="py-7 text-center text-[12px] text-muted-foreground">
              {t('home.memoryEmpty')}
            </LiquidGlassSection>
          ) : (
            <ul className="m-0 space-y-2 p-0">
              {filteredEntries.map((entry) => {
                const layer = resolveLayer(entry);
                return (
                  <li key={entry.id} className="list-none">
                    <LiquidGlassSection className="p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="m-0 flex-1 text-[12.5px] leading-relaxed text-foreground">
                          {entry.content}
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleRemove(entry)}
                          aria-label={t('home.memoryDelete')}
                          className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-black/[0.05] hover:text-destructive dark:hover:bg-white/[0.08]"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                        <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-medium dark:bg-white/[0.09]">
                          {layerBadgeLabel(layer)}
                        </span>
                        {entry.status === 'proposed' && (
                          <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-600 dark:text-amber-400">
                            {t('home.memoryStatusProposed')}
                          </span>
                        )}
                        {entry.locked && (
                          <span className="inline-flex items-center gap-0.5">
                            <Lock size={9.5} />
                            {t('home.memoryLocked')}
                          </span>
                        )}
                        {entry.expires_at && (
                          <span>
                            {t('home.memoryExpires', {
                              date: new Date(entry.expires_at).toLocaleDateString(),
                            })}
                          </span>
                        )}
                      </div>
                    </LiquidGlassSection>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Bottom Compact Add Form */}
        <form
          onSubmit={handleAdd}
          className="border-t border-black/[0.06] p-3 dark:border-white/[0.08]"
        >
          <div className="mb-1.5 flex items-center gap-1">
            {(['identity', 'principle', 'recent'] as const).map((layerOption) => (
              <button
                key={layerOption}
                type="button"
                onClick={() => setNewLayer(layerOption)}
                className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                  newLayer === layerOption
                    ? 'bg-foreground text-background'
                    : 'bg-black/[0.045] text-muted-foreground hover:text-foreground dark:bg-white/[0.08]'
                }`}
              >
                {layerBadgeLabel(layerOption)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              value={newContent}
              onChange={(event) => setNewContent(event.target.value)}
              placeholder={t('home.memoryInputPlaceholder')}
              className="h-8 flex-1 rounded-lg border border-black/[0.08] bg-white/80 px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
            />
            <button
              type="submit"
              disabled={adding || !newContent.trim()}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-foreground px-2.5 text-[12px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Plus size={13} />
              {t('home.memoryAdd')}
            </button>
          </div>
        </form>
      </div>
    </LiquidGlassPopover>
  );
}
