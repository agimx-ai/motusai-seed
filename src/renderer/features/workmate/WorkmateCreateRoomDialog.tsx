import { Check, Loader2, Plus, UsersRound, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from '@motus-ai/seed-sdk';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  SearchInput,
} from '@motus-ai/seed-sdk/react';
import type { WorkmateDirectory, WorkmateShareCard } from '../../../shared/workmate-contracts';
import { UserAvatar } from '../../components/UserAvatar';
import { userFacingErrorMessage } from '../../lib/errors';
import { WorkbenchCopilotAvatar } from '../workbench/WorkbenchAssistantIcon';

export type WorkmatePublishableWorkbench = {
  appId: string;
  workbenchId: string;
  name: string;
  icon?: string;
};

export type WorkmateCreateRoomDialogProps = {
  open: boolean;
  directory: WorkmateDirectory;
  loadingDirectory?: boolean;
  submitting: boolean;
  resolveWorkbenchIcon: (
    workbenchId?: string | null,
    serverIcon?: string | null,
    title?: string | null,
  ) => string | undefined;
  publishableWorkbenches?: WorkmatePublishableWorkbench[];
  onQuickEnableWorkbench?: (
    wb: WorkmatePublishableWorkbench,
  ) => Promise<WorkmateShareCard | null>;
  emptyAgentsHint?: string;
  onResolveShareCode: (code: string) => Promise<WorkmateShareCard>;
  onClose: () => void;
  onSubmit: (payload: {
    memberUserIds: string[];
    shareCodes: string[];
  }) => Promise<void>;
};

type SelectedEntry =
  | {
      key: string;
      kind: 'agent';
      shareCode: string;
      workbenchId: string;
      title: string;
      icon?: string;
      orgName?: string;
      isExternal: boolean;
    }
  | {
      key: string;
      kind: 'user';
      userId: string;
      name: string;
      avatarUrl?: string;
    };

function SelectionMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-[18px] shrink-0 place-items-center rounded-full border transition-colors ${
        checked
          ? 'border-foreground bg-foreground text-background'
          : 'border-border/90 bg-transparent group-hover:border-foreground/30'
      }`}
    >
      {checked && <Check size={11} strokeWidth={2.75} />}
    </span>
  );
}

const AGENT_TAG_CLASS =
  'shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground dark:bg-white/[0.08]';

export function WorkmateCreateRoomDialog({
  open,
  directory,
  loadingDirectory = false,
  submitting,
  resolveWorkbenchIcon,
  publishableWorkbenches = [],
  onQuickEnableWorkbench,
  emptyAgentsHint,
  onResolveShareCode,
  onClose,
  onSubmit,
}: WorkmateCreateRoomDialogProps) {
  const [query, setQuery] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [externalCards, setExternalCards] = useState<WorkmateShareCard[]>([]);
  const [quickEnabledCards, setQuickEnabledCards] = useState<WorkmateShareCard[]>([]);
  const [enablingWorkbenchId, setEnablingWorkbenchId] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [inviteCodeOpen, setInviteCodeOpen] = useState(false);
  const [resolvingCode, setResolvingCode] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedKeys([]);
    setExternalCards([]);
    setQuickEnabledCards([]);
    setEnablingWorkbenchId(null);
    setCodeInput('');
    setInviteCodeOpen(false);
    setResolvingCode(false);
  }, [open]);

  const trimmedQuery = query.trim().toLowerCase();

  const mergedTeamWorkbenches = useMemo(() => {
    const seen = new Set<string>();
    const list: WorkmateShareCard[] = [];
    for (const wb of directory.workbenches) {
      seen.add(wb.workbench_id);
      list.push(wb);
    }
    for (const card of quickEnabledCards) {
      if (seen.has(card.workbench_id)) continue;
      seen.add(card.workbench_id);
      list.push(card);
    }
    return list;
  }, [directory.workbenches, quickEnabledCards]);

  const teamAgentKeySet = useMemo(
    () => new Set(mergedTeamWorkbenches.map((wb) => `agent:${wb.share_code}`)),
    [mergedTeamWorkbenches],
  );

  const visibleAgents = useMemo(
    () =>
      mergedTeamWorkbenches.filter(
        (wb) => !trimmedQuery || wb.workbench_title.toLowerCase().includes(trimmedQuery),
      ),
    [mergedTeamWorkbenches, trimmedQuery],
  );

  const unenabledOwnedWorkbenches = useMemo(() => {
    if (!onQuickEnableWorkbench || publishableWorkbenches.length === 0) return [];
    const enabledIds = new Set(mergedTeamWorkbenches.map((wb) => wb.workbench_id));
    return publishableWorkbenches.filter(
      (wb) =>
        !enabledIds.has(wb.workbenchId) &&
        (!trimmedQuery || wb.name.toLowerCase().includes(trimmedQuery)),
    );
  }, [mergedTeamWorkbenches, onQuickEnableWorkbench, publishableWorkbenches, trimmedQuery]);

  const visibleExternalCards = useMemo(
    () =>
      externalCards.filter(
        (card) =>
          !teamAgentKeySet.has(`agent:${card.share_code}`) &&
          (!trimmedQuery ||
            card.workbench_title.toLowerCase().includes(trimmedQuery) ||
            card.org_name.toLowerCase().includes(trimmedQuery)),
      ),
    [externalCards, teamAgentKeySet, trimmedQuery],
  );

  const visibleColleagues = useMemo(
    () =>
      directory.colleagues.filter(
        (col) =>
          !trimmedQuery ||
          col.name.toLowerCase().includes(trimmedQuery) ||
          col.username.toLowerCase().includes(trimmedQuery),
      ),
    [directory.colleagues, trimmedQuery],
  );

  const entryByKey = useMemo(() => {
    const map = new Map<string, SelectedEntry>();
    for (const wb of mergedTeamWorkbenches) {
      const key = `agent:${wb.share_code}`;
      map.set(key, {
        key,
        kind: 'agent',
        shareCode: wb.share_code,
        workbenchId: wb.workbench_id,
        title: wb.workbench_title,
        icon: resolveWorkbenchIcon(wb.workbench_id, wb.workbench_icon, wb.workbench_title),
        orgName: wb.org_name,
        isExternal: false,
      });
    }
    for (const card of externalCards) {
      const key = `agent:${card.share_code}`;
      if (map.has(key)) continue;
      map.set(key, {
        key,
        kind: 'agent',
        shareCode: card.share_code,
        workbenchId: card.workbench_id,
        title: card.workbench_title,
        icon: resolveWorkbenchIcon(card.workbench_id, card.workbench_icon, card.workbench_title),
        orgName: card.org_name,
        isExternal: true,
      });
    }
    for (const col of directory.colleagues) {
      const key = `user:${col.user_id}`;
      map.set(key, {
        key,
        kind: 'user',
        userId: col.user_id,
        name: col.name,
        avatarUrl: col.avatar_url ?? undefined,
      });
    }
    return map;
  }, [directory.colleagues, externalCards, mergedTeamWorkbenches, resolveWorkbenchIcon]);

  const selectedEntries = useMemo(
    () =>
      selectedKeys
        .map((key) => entryByKey.get(key))
        .filter((entry): entry is SelectedEntry => Boolean(entry)),
    [entryByKey, selectedKeys],
  );

  const selectedKeySet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const handleLookupCode = async () => {
    const clean = codeInput.trim().toUpperCase();
    if (!clean || resolvingCode) return;
    if (clean.length < 4 || clean.length > 32) {
      toast.error('请输入完整的邀请码', { id: 'workmate-share-code-error' });
      return;
    }
    setResolvingCode(true);
    try {
      const card = await onResolveShareCode(clean);
      const key = `agent:${card.share_code}`;
      if (!teamAgentKeySet.has(key)) {
        setExternalCards((prev) =>
          prev.some((c) => c.share_code === card.share_code) ? prev : [...prev, card],
        );
      }
      setSelectedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      setCodeInput('');
    } catch (err) {
      toast.error(userFacingErrorMessage(err), { id: 'workmate-share-code-error' });
    } finally {
      setResolvingCode(false);
    }
  };

  const handleConfirm = async () => {
    if (submitting) return;
    const memberUserIds: string[] = [];
    const shareCodes: string[] = [];
    for (const entry of selectedEntries) {
      if (entry.kind === 'user') memberUserIds.push(entry.userId);
      else shareCodes.push(entry.shareCode);
    }
    await onSubmit({
      memberUserIds,
      shareCodes,
    });
  };

  const handleQuickEnable = async (wb: WorkmatePublishableWorkbench) => {
    if (!onQuickEnableWorkbench || submitting || enablingWorkbenchId) return;
    setEnablingWorkbenchId(wb.workbenchId);
    try {
      const card = await onQuickEnableWorkbench(wb);
      if (card) {
        setQuickEnabledCards((prev) =>
          prev.some((c) => c.workbench_id === card.workbench_id) ? prev : [...prev, card],
        );
        const key = `agent:${card.share_code}`;
        setSelectedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      }
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setEnablingWorkbenchId(null);
    }
  };

  const hasAnyVisibleResult =
    visibleAgents.length > 0 ||
    visibleExternalCards.length > 0 ||
    visibleColleagues.length > 0 ||
    (!trimmedQuery && mergedTeamWorkbenches.length === 0);

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
    >
      <DialogContent
        hideClose
        className="flex h-[min(540px,82vh)] max-w-[680px] flex-col gap-0 overflow-hidden p-0"
        onEscapeKeyDown={(event) => {
          if (submitting) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (submitting) event.preventDefault();
        }}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 px-5 pt-5 pb-3.5">
          <DialogTitle className="m-0 text-[15px] font-semibold leading-5 tracking-[-0.2px] text-foreground">
            新建搭子会话
          </DialogTitle>
          <DialogDescription className="sr-only">
            从左侧勾选团队智能体、同事或通过邀请码添加外部智能体，在右侧确认并创建会话
          </DialogDescription>
          <button
            type="button"
            disabled={submitting}
            aria-label="关闭"
            onClick={onClose}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
          >
            <X size={15.5} aria-hidden="true" />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[1.12fr_1fr] gap-3.5 px-5 pb-1">
          {/* Left Pane: Search + Candidates + Collapsible Invite Code */}
          <section aria-label="选择成员" className="flex min-h-0 flex-col">
            <SearchInput
              value={query}
              onChange={setQuery}
              size="sm"
              placeholder="搜索智能体或同事"
              className="focus-within:border-input"
            />

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pt-2.5 pr-1">
              {loadingDirectory ? (
                <div className="flex h-full items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
                  <Loader2 size={14} className="animate-spin" />
                  <span>加载成员列表…</span>
                </div>
              ) : (
                <>
                  {visibleAgents.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                        团队智能体
                      </div>
                      {visibleAgents.map((wb) => {
                        const key = `agent:${wb.share_code}`;
                        const checked = selectedKeySet.has(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={submitting}
                            onClick={() => toggleKey(key)}
                            className={`group flex h-10 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-[12.5px] transition-colors ${
                              checked
                                ? 'bg-muted/80 text-foreground dark:bg-white/[0.08]'
                                : 'text-foreground/90 hover:bg-muted/50 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-black/[0.06] text-foreground dark:bg-white/[0.12]"
                            >
                              <WorkbenchCopilotAvatar
                                icon={resolveWorkbenchIcon(wb.workbench_id, wb.workbench_icon, wb.workbench_title)}
                                size={15.5}
                                className="h-[15.5px] w-[15.5px] shrink-0"
                              />
                            </span>
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <span className="truncate font-medium">{wb.workbench_title}</span>
                              <span className={AGENT_TAG_CLASS}>Agent</span>
                            </div>
                            <SelectionMark checked={checked} />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {visibleAgents.length === 0 && !trimmedQuery && mergedTeamWorkbenches.length === 0 && (
                    <div className="space-y-1.5">
                      <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                        团队智能体
                      </div>
                      <div className="rounded-[10px] border border-dashed border-border/80 bg-muted/35 px-3 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground dark:bg-white/[0.03]">
                        {unenabledOwnedWorkbenches.length > 0 ? (
                          <div className="space-y-2">
                            <p className="m-0">
                              暂无已开启搭子的工作台，可一键为自己开启并加入会话：
                            </p>
                            <div className="space-y-1">
                              {unenabledOwnedWorkbenches.slice(0, 4).map((wb) => {
                                const busy = enablingWorkbenchId === wb.workbenchId;
                                return (
                                  <div
                                    key={wb.workbenchId}
                                    className="flex items-center justify-between gap-2 rounded-lg bg-background/85 px-2 py-1.5 dark:bg-white/[0.05]"
                                  >
                                    <div className="flex min-w-0 flex-1 items-center gap-2">
                                      <span
                                        aria-hidden="true"
                                        className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-black/[0.06] text-foreground dark:bg-white/[0.12]"
                                      >
                                        <WorkbenchCopilotAvatar
                                          icon={resolveWorkbenchIcon(wb.workbenchId, wb.icon, wb.name)}
                                          size={13.5}
                                          className="h-[13.5px] w-[13.5px] shrink-0"
                                        />
                                      </span>
                                      <span className="truncate text-[12px] font-medium text-foreground">
                                        {wb.name}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={submitting || Boolean(enablingWorkbenchId)}
                                      onClick={() => void handleQuickEnable(wb)}
                                      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-foreground px-2 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
                                    >
                                      {busy && <Loader2 size={11} className="animate-spin" />}
                                      <span>{busy ? '开启中…' : '开启并选中'}</span>
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <p className="m-0">
                            {emptyAgentsHint ??
                              '暂无已开启搭子的团队智能体。可先将工作台发布到企业云端，并在「发布 → 搭子协作」中开启。'}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {visibleExternalCards.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                        外部智能体
                      </div>
                      {visibleExternalCards.map((card) => {
                        const key = `agent:${card.share_code}`;
                        const checked = selectedKeySet.has(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={submitting}
                            onClick={() => toggleKey(key)}
                            className={`group flex h-10 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-[12.5px] transition-colors ${
                              checked
                                ? 'bg-muted/80 text-foreground dark:bg-white/[0.08]'
                                : 'text-foreground/90 hover:bg-muted/50 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-black/[0.06] text-foreground dark:bg-white/[0.12]"
                            >
                              <WorkbenchCopilotAvatar
                                icon={resolveWorkbenchIcon(card.workbench_id, card.workbench_icon, card.workbench_title)}
                                size={15.5}
                                className="h-[15.5px] w-[15.5px] shrink-0"
                              />
                            </span>
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <span className="truncate font-medium">{card.workbench_title}</span>
                              <span className={AGENT_TAG_CLASS}>Agent</span>
                              {card.org_name && (
                                <span className="truncate text-[11px] text-muted-foreground">
                                  @{card.org_name}
                                </span>
                              )}
                            </div>
                            <SelectionMark checked={checked} />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {visibleColleagues.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                        同事
                      </div>
                      {visibleColleagues.map((col) => {
                        const key = `user:${col.user_id}`;
                        const checked = selectedKeySet.has(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={submitting}
                            onClick={() => toggleKey(key)}
                            className={`group flex h-10 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-[12.5px] transition-colors ${
                              checked
                                ? 'bg-muted/80 text-foreground dark:bg-white/[0.08]'
                                : 'text-foreground/90 hover:bg-muted/50 dark:hover:bg-white/[0.04]'
                            }`}
                          >
                            <UserAvatar
                              name={col.name}
                              imageUrl={col.avatar_url ?? undefined}
                              className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-[11px] font-medium text-foreground"
                            />
                            <span className="min-w-0 flex-1 truncate font-medium">{col.name}</span>
                            <SelectionMark checked={checked} />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {!hasAnyVisibleResult && (
                    <div className="flex flex-col items-center justify-center gap-1.5 px-3 py-8 text-center text-[11.5px] text-muted-foreground">
                      <UsersRound size={18} className="opacity-45" aria-hidden="true" />
                      <span>{trimmedQuery ? '未找到匹配的智能体或同事' : '暂无可选成员'}</span>
                    </div>
                  )}
                </>
              )}
            </div>

            {inviteCodeOpen ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleLookupCode();
                }}
                className="mt-2 flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border border-input/90 bg-background px-2.5 transition-colors focus-within:border-foreground/35"
              >
                <input
                  autoFocus
                  value={codeInput}
                  disabled={submitting || resolvingCode}
                  onChange={(e) => setCodeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setInviteCodeOpen(false);
                    }
                  }}
                  placeholder="输入邀请码添加外部智能体"
                  aria-label="输入邀请码添加外部智能体"
                  className="h-full min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground outline-none"
                />
                <button
                  type="submit"
                  disabled={submitting || resolvingCode || !codeInput.trim()}
                  className="inline-flex h-6 shrink-0 items-center justify-center rounded-[7px] bg-foreground px-2.5 text-[11.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-40"
                >
                  {resolvingCode ? <Loader2 size={12} className="animate-spin" /> : '查找'}
                </button>
                <button
                  type="button"
                  disabled={resolvingCode}
                  aria-label="收起邀请码输入"
                  onClick={() => setInviteCodeOpen(false)}
                  className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:opacity-40"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => setInviteCodeOpen(true)}
                className="mt-2 flex h-8 w-full shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
              >
                <Plus size={13.5} strokeWidth={1.9} aria-hidden="true" />
                <span>通过邀请码添加外部智能体</span>
              </button>
            )}
          </section>

          {/* Right Pane: Soft Layered Selected List */}
          <section
            aria-label="已选成员"
            className="flex min-h-0 flex-col rounded-[14px] bg-muted/45 p-3 dark:bg-white/[0.035]"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 px-1.5 pb-2">
              <span className="text-[11.5px] font-medium text-muted-foreground">已选成员</span>
              {selectedEntries.length > 0 && (
                <div className="flex items-center gap-2">
                  <span
                    aria-live="polite"
                    className="text-[11.5px] tabular-nums text-muted-foreground"
                  >
                    已选 {selectedEntries.length} 位
                  </span>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setSelectedKeys([])}
                    className="text-[11.5px] text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                  >
                    清空
                  </button>
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {selectedEntries.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-[11.5px] text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className="grid size-9 place-items-center rounded-full bg-background/80 text-muted-foreground/55 dark:bg-white/[0.06]"
                  >
                    <UsersRound size={16} strokeWidth={1.7} />
                  </span>
                  <span>从左侧勾选智能体或同事</span>
                </div>
              ) : (
                <div className="space-y-0.5">
                  {selectedEntries.map((entry) => (
                    <div
                      key={entry.key}
                      className="flex h-9 items-center justify-between gap-2 rounded-[9px] px-2 transition-colors hover:bg-background/70 dark:hover:bg-white/[0.05]"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {entry.kind === 'agent' ? (
                          <span
                            aria-hidden="true"
                            className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-black/[0.06] text-foreground dark:bg-white/[0.12]"
                          >
                            <WorkbenchCopilotAvatar
                              icon={entry.icon}
                              size={13.5}
                              className="h-[13.5px] w-[13.5px] shrink-0"
                            />
                          </span>
                        ) : (
                          <UserAvatar
                            name={entry.name}
                            imageUrl={entry.avatarUrl}
                            className="grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded-full bg-background text-[10.5px] font-medium text-foreground dark:bg-white/[0.1]"
                          />
                        )}
                        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px]">
                          <span className="truncate font-medium text-foreground">
                            {entry.kind === 'agent' ? entry.title : entry.name}
                          </span>
                          {entry.kind === 'agent' && <span className={AGENT_TAG_CLASS}>Agent</span>}
                          {entry.kind === 'agent' && entry.isExternal && entry.orgName && (
                            <span className="truncate text-[11px] text-muted-foreground">
                              @{entry.orgName}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={submitting}
                        aria-label={`移除 ${entry.kind === 'agent' ? entry.title : entry.name}`}
                        onClick={() => toggleKey(entry.key)}
                        className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted/90 hover:text-foreground disabled:opacity-45"
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 px-5 pt-4 pb-5">
          <span className="text-[11.5px] text-muted-foreground">
            {selectedEntries.length > 0
              ? `已选 ${selectedEntries.length} 位，可直接创建会话`
              : '选择至少 1 位智能体或同事'}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              disabled={submitting}
              onClick={onClose}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={submitting || resolvingCode || selectedEntries.length === 0}
              onClick={() => void handleConfirm()}
              className="h-[33px] gap-1.5 rounded-[9px] px-[15px]"
            >
              {submitting && <Loader2 size={12.5} className="animate-spin" />}
              创建会话
            </Button>
          </div>
        </footer>
      </DialogContent>
    </DialogRoot>
  );
}
