import {
  AlertCircle,
  Check,
  ChevronLeft,
  Copy,
  CornerDownRight,
  Download,
  FileText,
  Loader2,
  MessagesSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type SubmitEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  AlertDialog,
  Button,
  DialogContent,
  DialogRoot,
  DialogTitle,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ImagePreview,
  Input,
  SearchInput,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import type { SeedSnapshot } from '../../shared/contracts';
import type {
  WorkmateAttachment,
  WorkmateDirectory,
  WorkmateMention,
  WorkmateMessage,
  WorkmateReceipt,
  WorkmateRoom,
  WorkmateRoomDetail,
  WorkmateRoomScope,
  WorkmateShareCard,
} from '../../shared/workmate-contracts';
import { HeaderActionButton } from '../components/HeaderActionButton';
import {
  LiquidGlassPopover,
  LiquidGlassSection,
  type LiquidGlassAnchor,
} from '../components/LiquidGlass';
import { OverflowFadeLabel } from '../components/OverflowFadeLabel';
import {
  PromptComposer,
  type PromptRichEditorHandle,
  type PromptRichMentionMatch,
} from '../components/PromptComposer';
import {
  PromptMentionListPopover,
  type PromptMentionListSection,
} from '../components/PromptMentionPopover';
import { UserAvatar } from '../components/UserAvatar';
import { userFacingErrorMessage } from '../lib/errors';
import {
  Conversation,
  ConversationContent,
  ConversationFooter,
  ConversationScrollButton,
  Message,
  MessageContent,
  MessageResponse,
  MessageToolbar,
} from '../features/workbench/ai-elements';
import { WorkbenchCopilotAvatar } from '../features/workbench/WorkbenchAssistantIcon';
import type { WorkbenchAttachmentDraft } from '../features/workbench/workbench-attachments';
import { WorkbenchAttachmentTray } from '../features/workbench/WorkbenchAttachmentTray';
import { workbenchSidebar } from '../features/workbench/workbench-sidebar-store';
import {
  WorkmateCreateRoomDialog,
  type WorkmatePublishableWorkbench,
} from '../features/workmate/WorkmateCreateRoomDialog';
import {
  WorkmateGroupAvatar,
  type WorkmateGroupAvatarItem,
} from '../features/workmate/WorkmateGroupAvatar';
import { WorkmateReceiptCard } from '../features/workmate/WorkmateReceiptCard';
import {
  formatWorkmateReplyPreview,
  resolveWorkmateReplyTarget,
  shouldGroupWorkmateMessage,
  splitTextWithWorkmateMentions,
} from '../features/workmate/workmate-message-format';
import {
  formatInlineDatasetPlainText,
  parseInlinePromptTokens,
  type InlinePromptEntity,
} from '../features/workbench/workbench-mentions';

function snapshotWorkmateAnchor(el: HTMLElement | null): LiquidGlassAnchor | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
    element: el,
  };
}

const WORKMATE_AGENT_TIMEOUT_MS = 25_000;

type PendingAgentReply = {
  id: string;
  roomId: string;
  workbenchId: string;
  displayName: string;
  icon?: string;
  triggerSeq: number;
  sentAt: number;
  promptBody: string;
  mentions: WorkmateMention[];
  attachmentIds?: string[];
  timedOut: boolean;
};

const RECEIPT_STATUS_META: Record<
  WorkmateReceipt['status'],
  { label: string; className: string }
> = {
  pending: {
    label: '待确认',
    className: 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/18 dark:text-amber-300',
  },
  accepted: {
    label: '已执行',
    className: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300',
  },
  deferred: {
    label: '已暂缓',
    className: 'bg-blue-500/12 text-blue-700 dark:bg-blue-500/18 dark:text-blue-300',
  },
  rejected: {
    label: '已拒绝',
    className: 'bg-black/[0.06] text-muted-foreground dark:bg-white/[0.09] dark:text-muted-foreground',
  },
  revoked: {
    label: '已撤销',
    className: 'bg-black/[0.06] text-muted-foreground dark:bg-white/[0.09] dark:text-muted-foreground',
  },
};

function formatMsgTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`读取文件「${file.name}」失败`));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

type ComposerAttachmentDraft = {
  localId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  dataBase64?: string;
  previewUrl?: string;
  uploading: boolean;
  uploaded?: WorkmateAttachment;
};

const MAX_WORKMATE_ATTACHMENTS = 6;
const MAX_WORKMATE_FILE_BYTES = 15 * 1024 * 1024;
const WORKMATE_DRAFTS_STORAGE_KEY = 'seed.workmate.composerDrafts.v1';
const MAX_STORED_WORKMATE_DRAFTS = 40;
const attachmentDataUrlCache = new Map<string, string>();
const workmateDraftAttachmentsMemory = new Map<string, ComposerAttachmentDraft[]>();
let lastSelectedWorkmateRoomId: string | null = null;

type StoredWorkmateDraftMap = Record<string, { text: string; updatedAt: number }>;

function readWorkmateStoredDrafts(): StoredWorkmateDraftMap {
  try {
    const raw = window.localStorage?.getItem(WORKMATE_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as StoredWorkmateDraftMap) : {};
  } catch {
    return {};
  }
}

function getWorkmateDraftText(roomId: string | null): string {
  if (!roomId) return '';
  return readWorkmateStoredDrafts()[roomId]?.text ?? '';
}

function saveWorkmateDraftText(roomId: string | null, text: string): void {
  if (!roomId) return;
  try {
    const drafts = readWorkmateStoredDrafts();
    if (!text) {
      delete drafts[roomId];
    } else {
      drafts[roomId] = { text, updatedAt: Date.now() };
      const keys = Object.keys(drafts);
      if (keys.length > MAX_STORED_WORKMATE_DRAFTS) {
        keys
          .sort((a, b) => (drafts[a]?.updatedAt ?? 0) - (drafts[b]?.updatedAt ?? 0))
          .slice(0, keys.length - MAX_STORED_WORKMATE_DRAFTS)
          .forEach((oldKey) => {
            delete drafts[oldKey];
          });
      }
    }
    window.localStorage?.setItem(WORKMATE_DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Ignore storage quota errors
  }
}

function getWorkmateDraftAttachments(roomId: string | null): ComposerAttachmentDraft[] {
  if (!roomId) return [];
  return workmateDraftAttachmentsMemory.get(roomId) ?? [];
}

function saveWorkmateDraftAttachments(
  roomId: string | null,
  items: ComposerAttachmentDraft[],
): void {
  if (!roomId) return;
  if (items.length === 0) {
    workmateDraftAttachmentsMemory.delete(roomId);
  } else {
    workmateDraftAttachmentsMemory.set(roomId, items);
  }
}

function toTrayAttachmentDraft(item: ComposerAttachmentDraft): WorkbenchAttachmentDraft {
  const mime = item.mimeType.toLowerCase();
  if (
    item.isImage &&
    (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp' || mime === 'image/gif')
  ) {
    return {
      id: item.localId,
      attachment: {
        kind: 'image',
        name: item.filename,
        mimeType: mime,
        data: item.dataBase64 ?? '',
        size: item.sizeBytes,
      },
      ...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
    };
  }
  return {
    id: item.localId,
    attachment: {
      kind: 'local_file',
      path: item.filename,
      name: item.filename,
      mimeType: item.mimeType,
      size: item.sizeBytes,
    },
    ...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
  };
}

const WORKMATE_LIST_WIDTH_STORAGE_KEY = 'seed.workmateListWidth';
const WORKMATE_LIST_DEFAULT_WIDTH = 280;
const WORKMATE_LIST_MIN_WIDTH = 220;
const WORKMATE_LIST_MAX_WIDTH = 440;
const WORKMATE_CHAT_MIN_WIDTH = 360;

function clampWorkmateListWidth(width: number, maxWidth: number = WORKMATE_LIST_MAX_WIDTH): number {
  const safeMax = Math.max(WORKMATE_LIST_MIN_WIDTH, Math.round(maxWidth));
  return Math.min(safeMax, Math.max(WORKMATE_LIST_MIN_WIDTH, Math.round(width)));
}

export function WorkmatePage({
  snapshot,
  resolvedTheme = 'light',
  actionsContainer,
  onHeaderChange,
  initialRoomId,
  onClearInitialRoomId,
}: {
  snapshot: SeedSnapshot;
  resolvedTheme?: 'light' | 'dark';
  actionsContainer?: HTMLDivElement | null;
  onHeaderChange?: (header?: { title: string; scope?: WorkmateRoomScope }) => void;
  initialRoomId?: string;
  onClearInitialRoomId?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const workbenchState = useSyncExternalStore(workbenchSidebar.subscribe, workbenchSidebar.snapshot);
  const layoutRef = useRef<HTMLDivElement>(null);
  const listDragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const [maxListWidth, setMaxListWidth] = useState(WORKMATE_LIST_MAX_WIDTH);
  const [resizingList, setResizingList] = useState(false);
  const [listWidth, setListWidth] = useState(() => {
    try {
      const raw = window.localStorage.getItem(WORKMATE_LIST_WIDTH_STORAGE_KEY);
      if (raw === null) return WORKMATE_LIST_DEFAULT_WIDTH;
      const saved = Number(raw);
      return Number.isFinite(saved) ? clampWorkmateListWidth(saved) : WORKMATE_LIST_DEFAULT_WIDTH;
    } catch {
      return WORKMATE_LIST_DEFAULT_WIDTH;
    }
  });
  const effectiveListWidth = clampWorkmateListWidth(listWidth, maxListWidth);

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKMATE_LIST_WIDTH_STORAGE_KEY, String(listWidth));
    } catch {
      // Ignore storage quota/access errors.
    }
  }, [listWidth]);

  useEffect(() => {
    const el = layoutRef.current;
    if (!el) return;
    const sync = () => {
      if (el.clientWidth <= 0) return;
      setMaxListWidth(
        Math.max(WORKMATE_LIST_MIN_WIDTH, Math.min(WORKMATE_LIST_MAX_WIDTH, el.clientWidth - WORKMATE_CHAT_MIN_WIDTH)),
      );
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    if (listDragRef.current) {
      listDragRef.current = null;
      setResizingList(false);
    }
  }, []);

  const finishListResize = useCallback((pointerId: number) => {
    if (listDragRef.current?.pointerId !== pointerId) return;
    listDragRef.current = null;
    setResizingList(false);
  }, []);

  const [scopeFilter, setScopeFilter] = useState<'all' | WorkmateRoomScope>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [rooms, setRooms] = useState<WorkmateRoom[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(
    initialRoomId ?? lastSelectedWorkmateRoomId,
  );
  const [roomDetail, setRoomDetail] = useState<WorkmateRoomDetail | null>(null);
  const [loadingRoom, setLoadingRoom] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendScrollSeq, setSendScrollSeq] = useState(0);
  const [busyReceiptId, setBusyReceiptId] = useState<string | null>(null);
  const [pendingAgentsByRoom, setPendingAgentsByRoom] = useState<
    Record<string, PendingAgentReply[]>
  >({});
  const selectedRoomIdRef = useRef<string | null>(selectedRoomId);
  selectedRoomIdRef.current = selectedRoomId;
  const markedReadSeqRef = useRef<Map<string, number>>(new Map());
  const roomsRequestSeqRef = useRef(0);

  // Unified PromptComposer state, persisted per-room drafts, attachments & @mention picker
  const [composerValue, setComposerValue] = useState(() =>
    getWorkmateDraftText(initialRoomId ?? lastSelectedWorkmateRoomId),
  );
  const [composerAttachments, setComposerAttachments] = useState<ComposerAttachmentDraft[]>(() =>
    getWorkmateDraftAttachments(initialRoomId ?? lastSelectedWorkmateRoomId),
  );
  const [composerDragActive, setComposerDragActive] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionMatch, setMentionMatch] = useState<PromptRichMentionMatch | null>(null);
  const [mentionTab, setMentionTab] = useState<'all' | 'workbenches' | 'users'>('all');
  const [mentionIndex, setMentionIndex] = useState(0);
  const composerEditorRef = useRef<PromptRichEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeDraftRoomRef = useRef<string | null>(initialRoomId ?? lastSelectedWorkmateRoomId);

  // Unified Popovers & Dialogs (Members+Invite Popover / Create Dialog / Rename Dialog / Delete AlertDialog)
  const [membersOpen, setMembersOpen] = useState(false);
  const [membersSubView, setMembersSubView] = useState<'list' | 'invite'>('list');
  const [membersAnchor, setMembersAnchor] = useState<LiquidGlassAnchor | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ room: WorkmateRoom; draft: string } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WorkmateRoom | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [directory, setDirectory] = useState<WorkmateDirectory>({ colleagues: [], workbenches: [] });
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(new Set());
  const [selectedShareCodes, setSelectedShareCodes] = useState<Set<string>>(new Set());
  const [codeInput, setCodeInput] = useState('');
  const [resolvedExternalCards, setResolvedExternalCards] = useState<WorkmateShareCard[]>([]);
  const [resolvingCode, setResolvingCode] = useState(false);
  const [submittingModal, setSubmittingModal] = useState(false);

  const loadRooms = useCallback(
    async (silent = false) => {
      const reqSeq = ++roomsRequestSeqRef.current;
      if (!silent) setLoadingRooms(true);
      try {
        const list = await window.motusSeed.workmateListRooms({
          scope: scopeFilter,
          ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
        });
        if (roomsRequestSeqRef.current !== reqSeq) return;
        setRooms(list);
        setSelectedRoomId((prev) => {
          if (prev && list.some((r) => r.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
      } catch {
        // Offline cache already handled inside WorkmateManager
      } finally {
        if (roomsRequestSeqRef.current === reqSeq) {
          setLoadingRooms(false);
        }
      }
    },
    [scopeFilter, searchQuery],
  );

  const loadRoomDetail = useCallback(async (roomId: string, silent = false) => {
    if (!silent) setLoadingRoom(true);
    try {
      const detail = await window.motusSeed.workmateGetRoom(roomId);
      if (selectedRoomIdRef.current !== roomId) return;
      if (detail.room.unread_count > 0) {
        const readSeq = detail.room.last_seq;
        const clearedRoom = { ...detail.room, last_read_seq: readSeq, unread_count: 0 };
        setRoomDetail({ ...detail, room: clearedRoom });
        setRooms((prev) =>
          prev.map((r) =>
            r.id === roomId ? { ...r, last_read_seq: readSeq, unread_count: 0 } : r,
          ),
        );
        const alreadyMarkedSeq = markedReadSeqRef.current.get(roomId) ?? 0;
        if (readSeq > alreadyMarkedSeq) {
          markedReadSeqRef.current.set(roomId, readSeq);
          void window.motusSeed
            .workmateMarkRead(roomId, readSeq)
            .catch(() => {
              if (markedReadSeqRef.current.get(roomId) === readSeq) {
                markedReadSeqRef.current.delete(roomId);
              }
            });
        }
      } else {
        setRoomDetail(detail);
      }
    } catch (err) {
      if (!silent && selectedRoomIdRef.current === roomId) {
        toast.error(userFacingErrorMessage(err));
      }
    } finally {
      if (selectedRoomIdRef.current === roomId) {
        setLoadingRoom(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadRooms(false);
  }, [loadRooms]);

  useEffect(() => {
    if (initialRoomId) {
      setSelectedRoomId(initialRoomId);
      onClearInitialRoomId?.();
    }
  }, [initialRoomId, onClearInitialRoomId]);

  useEffect(() => {
    if (!selectedRoomId) {
      setRoomDetail(null);
      return;
    }
    void loadRoomDetail(selectedRoomId, false);
  }, [selectedRoomId, loadRoomDetail]);

  // Live sync via Seed's single global Cloud WS (`workmate.changed`)
  useEffect(() => {
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'workmate.changed') {
        void loadRooms(true);
        if (selectedRoomId && (!event.roomId || event.roomId === selectedRoomId)) {
          void loadRoomDetail(selectedRoomId, true);
        }
      }
    });
  }, [loadRooms, loadRoomDetail, selectedRoomId]);

  const resetInvitePickerState = useCallback(() => {
    setSelectedUserIds(new Set());
    setSelectedShareCodes(new Set());
    setCodeInput('');
    setResolvedExternalCards([]);
  }, []);

  const directoryRequestSeqRef = useRef(0);
  const loadInviteDirectory = useCallback(async () => {
    const seq = ++directoryRequestSeqRef.current;
    setLoadingDirectory(true);
    try {
      const dir = await window.motusSeed.workmateDirectory();
      if (directoryRequestSeqRef.current !== seq) return;
      setDirectory(dir);
    } catch {
      if (directoryRequestSeqRef.current !== seq) return;
      setDirectory({ colleagues: [], workbenches: [] });
    } finally {
      if (directoryRequestSeqRef.current === seq) {
        setLoadingDirectory(false);
      }
    }
  }, []);

  const prevWorkmateOrgIdRef = useRef<string | null | undefined>(undefined);
  const activeWorkmateOrgId = snapshot.activeOrganizationId ?? null;
  useEffect(() => {
    const prev = prevWorkmateOrgIdRef.current;
    prevWorkmateOrgIdRef.current = activeWorkmateOrgId;
    if (prev === undefined || prev === activeWorkmateOrgId) return;
    roomsRequestSeqRef.current += 1;
    directoryRequestSeqRef.current += 1;
    lastSelectedWorkmateRoomId = null;
    setRooms([]);
    setSelectedRoomId(null);
    setRoomDetail(null);
    setLoadingRoom(false);
    setPendingAgentsByRoom({});
    setDirectory({ colleagues: [], workbenches: [] });
    resetInvitePickerState();
    void loadRooms(false);
    if (createOpen || (membersOpen && membersSubView === 'invite')) {
      void loadInviteDirectory();
    }
  }, [
    activeWorkmateOrgId,
    createOpen,
    loadInviteDirectory,
    loadRooms,
    membersOpen,
    membersSubView,
    resetInvitePickerState,
  ]);

  const openCreateDialog = async () => {
    setMembersOpen(false);
    setMembersSubView('list');
    setRenameTarget(null);
    setDeleteTarget(null);
    setCreateOpen(true);
    resetInvitePickerState();
    await loadInviteDirectory();
  };

  const enterMembersInviteView = async () => {
    setMembersSubView('invite');
    resetInvitePickerState();
    await loadInviteDirectory();
  };

  const handleResolveShareCode = async () => {
    const clean = codeInput.trim().toUpperCase();
    if (!clean) return;
    if (clean.length < 4 || clean.length > 32) {
      toast.error('请输入完整的邀请码', { id: 'workmate-share-code-error' });
      return;
    }
    setResolvingCode(true);
    try {
      const card = await window.motusSeed.workmateResolveShareCard(clean);
      setResolvedExternalCards((prev) =>
        prev.some((c) => c.share_code === card.share_code) ? prev : [...prev, card],
      );
      setSelectedShareCodes((prev) => new Set([...prev, card.share_code]));
      setCodeInput('');
      toast.success(`已找到「${card.workbench_title}」（${card.org_name}）`);
    } catch (err) {
      toast.error(userFacingErrorMessage(err), { id: 'workmate-share-code-error' });
    } finally {
      setResolvingCode(false);
    }
  };

  const handleResolveExternalCard = useCallback(async (code: string) => {
    const card = await window.motusSeed.workmateResolveShareCard(code);
    toast.success(
      card.requires_approval
        ? `已找到「${card.workbench_title}」（${card.org_name}），加入后需等待负责人确认`
        : `已找到「${card.workbench_title}」（${card.org_name}）`,
    );
    return card;
  }, []);

  const handleCreateRoom = useCallback(
    async (payload: { memberUserIds: string[]; shareCodes: string[] }) => {
      if (submittingModal) return;
      setSubmittingModal(true);
      try {
        const created = await window.motusSeed.workmateCreateRoom({
          memberUserIds: payload.memberUserIds,
          shareCodes: payload.shareCodes,
        });
        setCreateOpen(false);
        await loadRooms(true);
        setSelectedRoomId(created.room.id);
        setRoomDetail(created);
        toast.success(
          created.pending_join_requests?.length
            ? '会话已创建，已提交外部接入申请等待负责人批准'
            : '搭子会话已创建',
        );
      } catch (err) {
        toast.error(userFacingErrorMessage(err));
      } finally {
        setSubmittingModal(false);
      }
    },
    [loadRooms, submittingModal],
  );

  const handleSubmitInvite = async () => {
    if (submittingModal || !selectedRoomId) return;
    const memberUserIds = Array.from(selectedUserIds);
    const shareCodes = Array.from(selectedShareCodes);
    if (memberUserIds.length === 0 && shareCodes.length === 0) {
      toast.info('请选择至少一位同事或智能体');
      return;
    }

    setSubmittingModal(true);
    try {
      const updated = await window.motusSeed.workmateAddMembers(selectedRoomId, {
        memberUserIds,
        shareCodes,
      });
      setRoomDetail(updated);
      setMembersSubView('list');
      resetInvitePickerState();
      await loadRooms(true);
      toast.success(
        updated.pending_join_requests?.length
          ? '已提交外部接入申请，待负责人批准后自动加入会话'
          : '已加入当前会话',
      );
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setSubmittingModal(false);
    }
  };

  const currentUserId = snapshot.user?.id;
  const activeRoom =
    (roomDetail?.room.id === selectedRoomId ? roomDetail.room : null) ??
    rooms.find((r) => r.id === selectedRoomId) ??
    null;
  const activeMessages = useMemo(
    () => (roomDetail?.room.id === selectedRoomId ? roomDetail.messages : []),
    [roomDetail, selectedRoomId],
  );
  const activeRoomDirectAgent = useMemo(() => {
    if (!activeRoom) return null;
    const humans = activeRoom.members.filter((m) => m.member_kind === 'user');
    const agents = activeRoom.members.filter(
      (m) => m.member_kind === 'workbench' && Boolean(m.workbench_id),
    );
    return humans.length === 1 && agents.length === 1 ? agents[0]! : null;
  }, [activeRoom]);
  const activePendingAgents = useMemo(
    () => (activeRoom ? (pendingAgentsByRoom[activeRoom.id] ?? []) : []),
    [activeRoom, pendingAgentsByRoom],
  );

  // Clear pending agent entries as soon as that workbench replies (or a system block notice arrives)
  useEffect(() => {
    if (!selectedRoomId || activeMessages.length === 0) return;
    setPendingAgentsByRoom((prev) => {
      const list = prev[selectedRoomId];
      if (!list || list.length === 0) return prev;
      const remaining = list.filter((item) => {
        const resolved = activeMessages.some(
          (msg) =>
            msg.seq > item.triggerSeq &&
            ((msg.sender_kind === 'workbench' && msg.sender_id === item.workbenchId) ||
              (msg.kind === 'system' && msg.body.includes(item.displayName))),
        );
        return !resolved;
      });
      if (remaining.length === list.length) return prev;
      const next = { ...prev };
      if (remaining.length === 0) delete next[selectedRoomId];
      else next[selectedRoomId] = remaining;
      return next;
    });
  }, [activeMessages, selectedRoomId]);

  const hasWaitingPendingAgents = useMemo(
    () => Object.values(pendingAgentsByRoom).some((list) => list.some((item) => !item.timedOut)),
    [pendingAgentsByRoom],
  );

  // Track 25s response timeout and run a light fallback poll while waiting for an agent reply
  useEffect(() => {
    if (!hasWaitingPendingAgents) return;
    let tickCount = 0;
    const timer = window.setInterval(() => {
      tickCount += 1;
      const now = Date.now();
      setPendingAgentsByRoom((prev) => {
        let changed = false;
        const next: Record<string, PendingAgentReply[]> = {};
        for (const [rid, list] of Object.entries(prev)) {
          const updated = list.map((item) => {
            if (!item.timedOut && now - item.sentAt >= WORKMATE_AGENT_TIMEOUT_MS) {
              changed = true;
              return { ...item, timedOut: true };
            }
            return item;
          });
          next[rid] = updated;
        }
        return changed ? next : prev;
      });
      if (tickCount % 5 === 0 && selectedRoomIdRef.current) {
        void loadRoomDetail(selectedRoomIdRef.current, true);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasWaitingPendingAgents, loadRoomDetail]);

  const handleDismissPendingAgent = useCallback((roomId: string, pendingId: string) => {
    setPendingAgentsByRoom((prev) => {
      const list = prev[roomId];
      if (!list) return prev;
      const remaining = list.filter((item) => item.id !== pendingId);
      const next = { ...prev };
      if (remaining.length === 0) delete next[roomId];
      else next[roomId] = remaining;
      return next;
    });
  }, []);

  const handleSendMessage = useCallback(
    async (payload: { body: string; mentions: WorkmateMention[]; attachmentIds?: string[] }) => {
      const roomId = selectedRoomId;
      if (!roomId) return;
      const targetRoom =
        (roomDetail?.room.id === roomId ? roomDetail.room : null) ??
        rooms.find((r) => r.id === roomId) ??
        null;
      const wbMembers =
        targetRoom?.members.filter(
          (m) => m.member_kind === 'workbench' && Boolean(m.workbench_id),
        ) ?? [];
      const humanMembers = targetRoom?.members.filter((m) => m.member_kind === 'user') ?? [];
      const calledWbIds = new Set(
        payload.mentions.filter((m) => m.kind === 'workbench').map((m) => m.id),
      );
      for (const wb of wbMembers) {
        if (wb.display_name && payload.body.includes(`@${wb.display_name}`)) {
          calledWbIds.add(wb.workbench_id!);
        }
      }
      let calledWorkbenches = wbMembers.filter((wb) => calledWbIds.has(wb.workbench_id!));
      if (calledWorkbenches.length === 0 && humanMembers.length === 1 && wbMembers.length === 1) {
        calledWorkbenches = [wbMembers[0]!];
      }

      setSending(true);
      setSendScrollSeq((n) => n + 1);
      try {
        const sent = await window.motusSeed.workmateSendMessage(roomId, payload);
        if (calledWorkbenches.length > 0 && sent?.message) {
          const sentAt = Date.now();
          const triggerSeq = sent.message.seq;
          setPendingAgentsByRoom((prev) => {
            const existing = prev[roomId] ?? [];
            const calledSet = new Set(calledWorkbenches.map((wb) => wb.workbench_id!));
            const kept = existing.filter((item) => !calledSet.has(item.workbenchId));
            const added: PendingAgentReply[] = calledWorkbenches.map((wb) => ({
              id: `${roomId}:${wb.workbench_id}:${triggerSeq}:${sentAt}`,
              roomId,
              workbenchId: wb.workbench_id!,
              displayName: wb.display_name,
              icon: wb.workbench_icon ?? undefined,
              triggerSeq,
              sentAt,
              promptBody: payload.body,
              mentions: payload.mentions,
              attachmentIds: payload.attachmentIds,
              timedOut: false,
            }));
            return { ...prev, [roomId]: [...kept, ...added] };
          });
        }
        await Promise.all([loadRoomDetail(roomId, true), loadRooms(true)]);
      } catch (err) {
        toast.error(userFacingErrorMessage(err));
      } finally {
        setSending(false);
      }
    },
    [selectedRoomId, roomDetail, rooms, loadRoomDetail, loadRooms],
  );

  // Direct inline receipt decision RIGHT INSIDE the IM chat bubble (no page switch!)
  const handleDecideReceipt = async (
    receipt: WorkmateReceipt,
    status: 'accepted' | 'deferred' | 'rejected',
  ) => {
    setBusyReceiptId(receipt.id);
    try {
      await window.motusSeed.workmateDecideReceipt(receipt.id, { status });
      toast.success(
        status === 'accepted'
          ? '已确认执行回执，已同步至「小黑」'
          : status === 'deferred'
            ? '已暂缓处理'
            : '已拒绝回执',
      );
      if (selectedRoomId) {
        await Promise.all([loadRoomDetail(selectedRoomId, true), loadRooms(true)]);
      }
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setBusyReceiptId(null);
    }
  };

  const handleRevokeReceipt = async (receipt: WorkmateReceipt) => {
    setBusyReceiptId(receipt.id);
    try {
      await window.motusSeed.workmateRevokeReceipt(receipt.id, '会话内手动撤销');
      toast.success('已撤销回执确认');
      if (selectedRoomId) {
        await Promise.all([loadRoomDetail(selectedRoomId, true), loadRooms(true)]);
      }
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setBusyReceiptId(null);
    }
  };

  useEffect(() => {
    if (activeRoom) {
      onHeaderChange?.({ title: activeRoom.title, scope: activeRoom.scope });
    } else {
      onHeaderChange?.(undefined);
    }
  }, [activeRoom?.title, activeRoom?.scope, onHeaderChange]);

  useEffect(() => () => onHeaderChange?.(undefined), [onHeaderChange]);

  const isRoomOwnerOrSoleMember = useCallback(
    (room: WorkmateRoom) => {
      const humanMembers = room.members.filter((m) => m.member_kind === 'user');
      const me = humanMembers.find((m) => m.user_id === currentUserId);
      return me?.role === 'owner' || humanMembers.length <= 1;
    },
    [currentUserId],
  );

  const openRenameDialog = (room: WorkmateRoom) => {
    setMembersOpen(false);
    setMembersSubView('list');
    setCreateOpen(false);
    setDeleteTarget(null);
    setRenameTarget({ room, draft: room.title });
  };

  const openDeleteDialog = (room: WorkmateRoom) => {
    setMembersOpen(false);
    setMembersSubView('list');
    setCreateOpen(false);
    setRenameTarget(null);
    setDeleteTarget(room);
  };

  const handleConfirmRename = async () => {
    if (!renameTarget || renaming) return;
    const clean = renameTarget.draft.trim();
    if (!clean) {
      toast.info('会话名称不能为空');
      return;
    }
    setRenaming(true);
    try {
      const updated = await window.motusSeed.workmateRenameRoom(renameTarget.room.id, clean);
      setRenameTarget(null);
      if (selectedRoomId === updated.room.id) {
        setRoomDetail(updated);
      }
      await loadRooms(true);
      toast.success('已重命名会话');
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setRenaming(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const targetId = deleteTarget.id;
      const res = await window.motusSeed.workmateDeleteRoom(targetId);
      setDeleteTarget(null);
      saveWorkmateDraftText(targetId, '');
      const staleAtts = getWorkmateDraftAttachments(targetId);
      for (const item of staleAtts) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      saveWorkmateDraftAttachments(targetId, []);
      if (selectedRoomId === targetId) {
        setRoomDetail(null);
        setSelectedRoomId(null);
      }
      await loadRooms(true);
      toast.success(res.action === 'deleted' ? '已删除会话' : '已退出会话');
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const localWorkbenchIcons = useMemo(() => {
    const byWorkbenchId = new Map<string, string>();
    const byTitle = new Map<string, string>();
    for (const app of workbenchState.apps) {
      const copilotIcon = workbenchState.copilotConfigsByAppId[app.id]?.icon?.trim();
      const appIcon = app.icon && app.icon !== 'layout-grid' ? app.icon.trim() : '';
      const resolved = copilotIcon || appIcon;
      if (!resolved) continue;
      byWorkbenchId.set(app.id, resolved);
      if (app.cloud?.workbenchId) {
        byWorkbenchId.set(app.cloud.workbenchId, resolved);
      }
      if (app.name.trim()) {
        byTitle.set(app.name.trim(), resolved);
      }
    }
    return { byWorkbenchId, byTitle };
  }, [workbenchState.apps, workbenchState.copilotConfigsByAppId]);

  const resolveWorkbenchIcon = useCallback(
    (workbenchId?: string | null, serverIcon?: string | null, title?: string | null): string | undefined => {
      const localById = workbenchId ? localWorkbenchIcons.byWorkbenchId.get(workbenchId) : undefined;
      if (localById) return localById;
      const trimmedServer = serverIcon?.trim();
      if (trimmedServer && trimmedServer !== 'layout-grid') return trimmedServer;
      const localByTitle = title ? localWorkbenchIcons.byTitle.get(title.trim()) : undefined;
      if (localByTitle) return localByTitle;
      return undefined;
    },
    [localWorkbenchIcons],
  );

  const activeCatalogOrg = useMemo(
    () => snapshot.catalogOrganizations?.find((o) => o.id === activeWorkmateOrgId) ?? null,
    [activeWorkmateOrgId, snapshot.catalogOrganizations],
  );
  const canManageOrgWorkmate = activeCatalogOrg ? activeCatalogOrg.isMember !== false : true;

  const publishableWorkbenches = useMemo<WorkmatePublishableWorkbench[]>(() => {
    if (!canManageOrgWorkmate) return [];
    const enabledIds = new Set(directory.workbenches.map((wb) => wb.workbench_id));
    return workbenchState.apps
      .filter((app) => {
        const wbId = app.cloud?.workbenchId;
        if (!wbId || app.cloud?.role !== 'owner') return false;
        if (enabledIds.has(wbId)) return false;
        if (activeWorkmateOrgId && app.organizationId && app.organizationId !== activeWorkmateOrgId) {
          return false;
        }
        return true;
      })
      .map((app) => ({
        appId: app.id,
        workbenchId: app.cloud!.workbenchId,
        name: app.name,
        icon: resolveWorkbenchIcon(app.cloud!.workbenchId, app.icon, app.name),
      }));
  }, [activeWorkmateOrgId, canManageOrgWorkmate, directory.workbenches, resolveWorkbenchIcon, workbenchState.apps]);

  const handleQuickEnableWorkbench = useCallback(
    async (wb: WorkmatePublishableWorkbench): Promise<WorkmateShareCard | null> => {
      const card = await window.motusSeed.workmateUpsertShareCard({
        workbenchId: wb.workbenchId,
        workbenchTitle: wb.name,
        workbenchIcon: resolveWorkbenchIcon(wb.workbenchId, wb.icon, wb.name) ?? null,
        scope: 'org',
        internalScope: 'owner',
        externalEnabled: false,
      });
      if (typeof window.motusSeed.workbenchCall === 'function') {
        void window.motusSeed
          .workbenchCall({
            type: 'cloud.workmate_mode',
            appId: wb.appId,
            workmateMode: 'org',
          })
          .catch(() => undefined);
      }
      if (card) {
        toast.success(`已为「${wb.name}」开启搭子（仅自己可用）`);
        void loadInviteDirectory();
      }
      return card;
    },
    [loadInviteDirectory, resolveWorkbenchIcon],
  );

  const buildRoomAvatarItems = useCallback(
    (room: WorkmateRoom): WorkmateGroupAvatarItem[] => {
      const workbenches: WorkmateGroupAvatarItem[] = [];
      const others: WorkmateGroupAvatarItem[] = [];
      const selfItems: WorkmateGroupAvatarItem[] = [];
      for (const m of room.members) {
        if (m.member_kind === 'workbench') {
          workbenches.push({
            id: m.id,
            kind: 'workbench',
            name: m.display_name,
            icon: resolveWorkbenchIcon(m.workbench_id, m.workbench_icon, m.display_name),
          });
        } else {
          const isMe = Boolean(m.user_id && m.user_id === currentUserId);
          const item: WorkmateGroupAvatarItem = {
            id: m.id,
            kind: 'user',
            name: m.display_name,
            avatarUrl: isMe
              ? (snapshot.user?.avatarDataUrl ?? m.avatar_url ?? undefined)
              : (m.avatar_url ?? undefined),
          };
          if (isMe) selfItems.push(item);
          else others.push(item);
        }
      }
      return [...workbenches, ...others, ...selfItems];
    },
    [currentUserId, resolveWorkbenchIcon, snapshot.user?.avatarDataUrl],
  );

  const activeRoomMemberMeta = useMemo(() => {
    const workbenchIconById = new Map<string, string | undefined>();
    const userAvatarById = new Map<string, string | undefined>();
    const workbenchExternalOrgById = new Map<string, string>();
    const userExternalOrgById = new Map<string, string>();
    const memberMentionLabels: string[] = [];
    const currentOrgId = snapshot.activeOrganization?.id ?? snapshot.activeOrganizationId ?? null;
    const currentOrgName =
      snapshot.activeOrganization?.name ??
      snapshot.catalogOrganizations?.find((o) => o.id === currentOrgId)?.name ??
      '';
    if (activeRoom) {
      for (const m of activeRoom.members) {
        if (m.display_name.trim()) {
          memberMentionLabels.push(m.display_name.trim());
        }
        const isAgent = m.member_kind === 'workbench';
        const isExternalOrg = Boolean(
          m.org_name &&
            (isAgent
              ? currentOrgId && m.workbench_org_id
                ? m.workbench_org_id !== currentOrgId
                : currentOrgName
                  ? m.org_name !== currentOrgName
                  : activeRoom.scope === 'cross_org'
              : currentOrgName
                ? m.org_name !== currentOrgName
                : activeRoom.scope === 'cross_org'),
        );
        if (m.member_kind === 'workbench' && m.workbench_id) {
          workbenchIconById.set(
            m.workbench_id,
            resolveWorkbenchIcon(m.workbench_id, m.workbench_icon, m.display_name),
          );
          if (isExternalOrg && m.org_name) {
            workbenchExternalOrgById.set(m.workbench_id, m.org_name);
          }
        } else if (m.member_kind === 'user' && m.user_id) {
          userAvatarById.set(
            m.user_id,
            m.user_id === currentUserId
              ? (snapshot.user?.avatarDataUrl ?? m.avatar_url ?? undefined)
              : (m.avatar_url ?? undefined),
          );
          if (isExternalOrg && m.org_name) {
            userExternalOrgById.set(m.user_id, m.org_name);
          }
        }
      }
    }
    return {
      workbenchIconById,
      userAvatarById,
      workbenchExternalOrgById,
      userExternalOrgById,
      memberMentionLabels,
    };
  }, [
    activeRoom,
    currentUserId,
    resolveWorkbenchIcon,
    snapshot.activeOrganization?.id,
    snapshot.activeOrganization?.name,
    snapshot.activeOrganizationId,
    snapshot.catalogOrganizations,
    snapshot.user?.avatarDataUrl,
  ]);

  const receiptMessages = useMemo(
    () => activeMessages.filter((m) => Boolean(m.receipt)),
    [activeMessages],
  );

  type WorkmateMentionCandidate = {
    kind: 'workbench' | 'user';
    id: string;
    label: string;
    orgName?: string;
    icon?: string;
    avatarUrl?: string;
  };

  const mentionCandidates = useMemo<WorkmateMentionCandidate[]>(() => {
    if (!activeRoom) return [];
    const workbenches: WorkmateMentionCandidate[] = [];
    const users: WorkmateMentionCandidate[] = [];
    for (const m of activeRoom.members) {
      if (m.member_kind === 'workbench' && m.workbench_id) {
        workbenches.push({
          kind: 'workbench',
          id: m.workbench_id,
          label: m.display_name,
          orgName: m.org_name ?? undefined,
          icon: resolveWorkbenchIcon(m.workbench_id, m.workbench_icon, m.display_name),
        });
      } else if (m.member_kind === 'user' && m.user_id && m.user_id !== currentUserId) {
        users.push({
          kind: 'user',
          id: m.user_id,
          label: m.display_name,
          orgName: m.org_name ?? undefined,
          avatarUrl: m.avatar_url ?? undefined,
        });
      }
    }
    return [...workbenches, ...users];
  }, [activeRoom, currentUserId, resolveWorkbenchIcon]);

  const mentionKindCounts = useMemo(() => {
    let workbenches = 0;
    let users = 0;
    for (const c of mentionCandidates) {
      if (c.kind === 'workbench') workbenches += 1;
      else users += 1;
    }
    return { workbenches, users };
  }, [mentionCandidates]);

  const hasBothMentionKinds = mentionKindCounts.workbenches > 0 && mentionKindCounts.users > 0;
  const effectiveMentionTab: 'all' | 'workbenches' | 'users' = hasBothMentionKinds
    ? mentionTab
    : mentionKindCounts.workbenches > 0
      ? 'workbenches'
      : 'users';

  const selectedMentionKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const seg of parseInlinePromptTokens(composerValue)) {
      if (seg.type !== 'entity') continue;
      if (seg.entity.kind === 'workbench' || seg.entity.kind === 'user') {
        keys.add(`${seg.entity.kind}:${seg.entity.id}`);
      }
    }
    return keys;
  }, [composerValue]);

  const filteredMentionWorkbenches = useMemo(() => {
    if (!mentionOpen) return [];
    if (effectiveMentionTab === 'users') return [];
    const q = (mentionMatch?.query ?? '').trim().toLowerCase();
    return mentionCandidates.filter(
      (item) =>
        item.kind === 'workbench' &&
        (!q ||
          item.label.toLowerCase().includes(q) ||
          (item.orgName?.toLowerCase().includes(q) ?? false)),
    );
  }, [effectiveMentionTab, mentionCandidates, mentionMatch?.query, mentionOpen]);

  const filteredMentionUsers = useMemo(() => {
    if (!mentionOpen) return [];
    if (effectiveMentionTab === 'workbenches') return [];
    const q = (mentionMatch?.query ?? '').trim().toLowerCase();
    return mentionCandidates.filter(
      (item) =>
        item.kind === 'user' &&
        (!q ||
          item.label.toLowerCase().includes(q) ||
          (item.orgName?.toLowerCase().includes(q) ?? false)),
    );
  }, [effectiveMentionTab, mentionCandidates, mentionMatch?.query, mentionOpen]);

  const filteredMentionCandidates = useMemo(
    () => [...filteredMentionWorkbenches, ...filteredMentionUsers],
    [filteredMentionUsers, filteredMentionWorkbenches],
  );

  const closeMentionPopover = useCallback(() => {
    setMentionOpen(false);
    setMentionMatch(null);
    setMentionTab('all');
  }, []);

  const handleMentionMatch = useCallback((match: PromptRichMentionMatch | null) => {
    if (match) {
      setMentionMatch(match);
      setMentionIndex(0);
      setMentionOpen(true);
    } else {
      setMentionMatch((prev) => {
        if (prev) {
          setMentionOpen(false);
          setMentionTab('all');
        }
        return null;
      });
    }
  }, []);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionMatch?.query, effectiveMentionTab, selectedRoomId]);

  // Restore persisted per-room draft (text + attachments) whenever switching rooms or returning to Workmate
  useEffect(() => {
    lastSelectedWorkmateRoomId = selectedRoomId;
    activeDraftRoomRef.current = selectedRoomId;
    setComposerValue(getWorkmateDraftText(selectedRoomId));
    setComposerAttachments(getWorkmateDraftAttachments(selectedRoomId));
    setMentionOpen(false);
    setMentionMatch(null);
    setMentionTab('all');
  }, [selectedRoomId]);

  const handleComposerValueChange = useCallback((nextValue: string) => {
    setComposerValue(nextValue);
    saveWorkmateDraftText(activeDraftRoomRef.current, nextValue);
  }, []);

  const updateRoomAttachments = useCallback(
    (
      roomId: string,
      updater: (prev: ComposerAttachmentDraft[]) => ComposerAttachmentDraft[],
    ) => {
      const next = updater(getWorkmateDraftAttachments(roomId));
      saveWorkmateDraftAttachments(roomId, next);
      if (activeDraftRoomRef.current === roomId) {
        setComposerAttachments(next);
      }
    },
    [],
  );

  const enqueueFilesForUpload = useCallback(
    async (fileList: FileList | File[]) => {
      if (!selectedRoomId) return;
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const currentList = getWorkmateDraftAttachments(selectedRoomId);
      const availableSlots = MAX_WORKMATE_ATTACHMENTS - currentList.length;
      if (availableSlots <= 0) {
        toast.info(`单条消息最多支持 ${MAX_WORKMATE_ATTACHMENTS} 个附件`);
        return;
      }
      const batch = incoming.slice(0, availableSlots);
      if (incoming.length > availableSlots) {
        toast.info(`已选取前 ${availableSlots} 个文件（单条最多 ${MAX_WORKMATE_ATTACHMENTS} 个）`);
      }

      const targetRoomId = selectedRoomId;
      for (const file of batch) {
        if (file.size === 0) {
          toast.error(`文件「${file.name}」为空`);
          continue;
        }
        if (file.size > MAX_WORKMATE_FILE_BYTES) {
          toast.error(`「${file.name}」超过 15 MB 限制`);
          continue;
        }
        const localId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const mimeType = file.type || 'application/octet-stream';
        const isImage = mimeType.startsWith('image/');
        const previewUrl = isImage ? URL.createObjectURL(file) : undefined;

        updateRoomAttachments(targetRoomId, (prev) => [
          ...prev,
          {
            localId,
            filename: file.name || 'attachment',
            mimeType,
            sizeBytes: file.size,
            isImage,
            ...(previewUrl ? { previewUrl } : {}),
            uploading: true,
          },
        ]);

        void (async () => {
          try {
            const dataBase64 = await readFileAsBase64(file);
            const uploaded = await window.motusSeed.workmateUploadAttachment(targetRoomId, {
              filename: file.name || 'attachment',
              mimeType,
              dataBase64,
            });
            if (isImage) {
              attachmentDataUrlCache.set(
                `${targetRoomId}:${uploaded.id}`,
                `data:${mimeType};base64,${dataBase64}`,
              );
            }
            updateRoomAttachments(targetRoomId, (prev) =>
              prev.map((item) =>
                item.localId === localId
                  ? { ...item, dataBase64, uploading: false, uploaded }
                  : item,
              ),
            );
          } catch (err) {
            toast.error(userFacingErrorMessage(err));
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            updateRoomAttachments(targetRoomId, (prev) =>
              prev.filter((item) => item.localId !== localId),
            );
          }
        })();
      }
    },
    [selectedRoomId, updateRoomAttachments],
  );

  const removeComposerAttachment = useCallback(
    (localId: string) => {
      const roomId = activeDraftRoomRef.current;
      if (!roomId) return;
      updateRoomAttachments(roomId, (prev) => {
        const target = prev.find((item) => item.localId === localId);
        if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
        return prev.filter((item) => item.localId !== localId);
      });
    },
    [updateRoomAttachments],
  );

  const handleFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (files && files.length > 0) {
        void enqueueFilesForUpload(files);
      }
      event.target.value = '';
    },
    [enqueueFilesForUpload],
  );

  const handleComposerPaste = useCallback(
    (event: ClipboardEvent<HTMLFormElement>) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length > 0) {
        event.preventDefault();
        void enqueueFilesForUpload(files);
      }
    },
    [enqueueFilesForUpload],
  );

  const handleComposerDragOver = useCallback((event: DragEvent<HTMLFormElement>) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    setComposerDragActive(true);
  }, []);

  const handleComposerDragLeave = useCallback((event: DragEvent<HTMLFormElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setComposerDragActive(false);
  }, []);

  const handleComposerDrop = useCallback(
    (event: DragEvent<HTMLFormElement>) => {
      const files = Array.from(event.dataTransfer?.files ?? []);
      setComposerDragActive(false);
      if (files.length === 0) return;
      event.preventDefault();
      void enqueueFilesForUpload(files);
    },
    [enqueueFilesForUpload],
  );

  const trayAttachments = useMemo(
    () => composerAttachments.map(toTrayAttachmentDraft),
    [composerAttachments],
  );

  const anyAttachmentUploading = composerAttachments.some((a) => a.uploading);
  const uploadedAttachmentIds = useMemo(
    () =>
      composerAttachments
        .map((a) => a.uploaded?.id)
        .filter((id): id is string => Boolean(id)),
    [composerAttachments],
  );

  const selectMentionCandidate = useCallback(
    (candidate: WorkmateMentionCandidate) => {
      composerEditorRef.current?.insertInlineEntity(
        { kind: candidate.kind, id: candidate.id, label: candidate.label },
        mentionMatch ? { from: mentionMatch.from, to: mentionMatch.to } : null,
      );
      closeMentionPopover();
      composerEditorRef.current?.focus();
    },
    [closeMentionPopover, mentionMatch],
  );

  const getMentionEntityTooltip = useCallback(
    (kind: InlinePromptEntity['kind'], id: string) => {
      const candidate = mentionCandidates.find((c) => c.kind === kind && c.id === id);
      if (!candidate) return undefined;
      return candidate.orgName ? `${candidate.label} · ${candidate.orgName}` : candidate.label;
    },
    [mentionCandidates],
  );

  const mentionPopoverSections = useMemo<PromptMentionListSection[]>(() => {
    const showGroupHeaders = hasBothMentionKinds && effectiveMentionTab === 'all';
    const sections: PromptMentionListSection[] = [];
    if (filteredMentionWorkbenches.length > 0) {
      sections.push({
        id: 'workbenches',
        label: showGroupHeaders ? '智能体' : undefined,
        count: filteredMentionWorkbenches.length,
        items: filteredMentionWorkbenches.map((item) => ({
          key: `workbench:${item.id}`,
          icon: (
            <WorkbenchCopilotAvatar
              icon={item.icon}
              size={14}
              className="size-3.5 shrink-0 opacity-75"
            />
          ),
          label: item.label,
          meta: item.orgName,
          badge: 'Agent',
          title: item.orgName ? `${item.label} · ${item.orgName}` : item.label,
          selected: selectedMentionKeys.has(`workbench:${item.id}`),
          onSelect: () => selectMentionCandidate(item),
        })),
      });
    }
    if (filteredMentionUsers.length > 0) {
      sections.push({
        id: 'users',
        label: showGroupHeaders ? '成员' : undefined,
        count: filteredMentionUsers.length,
        items: filteredMentionUsers.map((item) => ({
          key: `user:${item.id}`,
          icon: (
            <UserAvatar
              name={item.label}
              imageUrl={item.avatarUrl}
              className="grid size-4 shrink-0 place-items-center overflow-hidden rounded-full bg-black/[0.06] text-[9px] font-medium text-black/75 dark:bg-white/[0.12] dark:text-white/85"
            />
          ),
          label: item.label,
          meta: item.orgName,
          title: item.orgName ? `${item.label} · ${item.orgName}` : item.label,
          selected: selectedMentionKeys.has(`user:${item.id}`),
          onSelect: () => selectMentionCandidate(item),
        })),
      });
    }
    return sections;
  }, [
    effectiveMentionTab,
    filteredMentionUsers,
    filteredMentionWorkbenches,
    hasBothMentionKinds,
    selectMentionCandidate,
    selectedMentionKeys,
  ]);

  const submitComposerValue = useCallback(() => {
    if (sending || anyAttachmentUploading) return;
    const body = formatInlineDatasetPlainText(composerValue).trim();
    if (!body && uploadedAttachmentIds.length === 0) return;

    const mentions: WorkmateMention[] = [];
    const seen = new Set<string>();
    for (const seg of parseInlinePromptTokens(composerValue)) {
      if (seg.type !== 'entity') continue;
      if (seg.entity.kind !== 'workbench' && seg.entity.kind !== 'user') continue;
      const key = `${seg.entity.kind}:${seg.entity.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      mentions.push({ kind: seg.entity.kind, id: seg.entity.id, label: seg.entity.label });
    }
    // Fallback: match plain-text @Label against current room members
    for (const candidate of mentionCandidates) {
      const key = `${candidate.kind}:${candidate.id}`;
      if (!seen.has(key) && body.includes(`@${candidate.label}`)) {
        seen.add(key);
        mentions.push({ kind: candidate.kind, id: candidate.id, label: candidate.label });
      }
    }

    const attachmentIdsToSend = [...uploadedAttachmentIds];
    const roomId = activeDraftRoomRef.current;
    setComposerValue('');
    saveWorkmateDraftText(roomId, '');
    closeMentionPopover();
    if (roomId) {
      updateRoomAttachments(roomId, (prev) => {
        for (const item of prev) {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        }
        return [];
      });
    }
    void handleSendMessage({
      body,
      mentions,
      ...(attachmentIdsToSend.length > 0 ? { attachmentIds: attachmentIdsToSend } : {}),
    });
  }, [
    anyAttachmentUploading,
    closeMentionPopover,
    composerValue,
    handleSendMessage,
    mentionCandidates,
    sending,
    updateRoomAttachments,
    uploadedAttachmentIds,
  ]);

  const handleComposerKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (mentionOpen) {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeMentionPopover();
          return;
        }
        if (event.key === 'ArrowDown' && filteredMentionCandidates.length > 0) {
          event.preventDefault();
          setMentionIndex((i) => (i + 1) % filteredMentionCandidates.length);
          return;
        }
        if (event.key === 'ArrowUp' && filteredMentionCandidates.length > 0) {
          event.preventDefault();
          setMentionIndex(
            (i) => (i - 1 + filteredMentionCandidates.length) % filteredMentionCandidates.length,
          );
          return;
        }
        if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.isComposing) {
          const item = filteredMentionCandidates[mentionIndex] ?? filteredMentionCandidates[0];
          if (item) {
            event.preventDefault();
            selectMentionCandidate(item);
            return;
          }
        }
      }

      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submitComposerValue();
      }
    },
    [
      closeMentionPopover,
      filteredMentionCandidates,
      mentionIndex,
      mentionOpen,
      selectMentionCandidate,
      submitComposerValue,
    ],
  );

  const handleComposerSubmit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      submitComposerValue();
    },
    [submitComposerValue],
  );

  const renderParticipantPickerFields = (excludeRoom?: WorkmateRoom | null) => (
    <>
      <LiquidGlassSection className="space-y-2 p-3">
        <label className="block text-[11.5px] font-medium text-muted-foreground">
          通过邀请码添加
        </label>
        <div className="flex gap-1.5">
          <input
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleResolveShareCode();
              }
            }}
            placeholder="粘贴邀请码，支持外部智能体"
            className="h-8 min-w-0 flex-1 rounded-lg border border-black/[0.08] bg-white/80 px-2.5 font-mono text-[12px] text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
          />
          <button
            type="button"
            disabled={!codeInput.trim() || resolvingCode}
            onClick={() => void handleResolveShareCode()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white/85 px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-black/[0.05] disabled:opacity-45 dark:border-white/[0.12] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
          >
            {resolvingCode ? <Loader2 size={12.5} className="animate-spin" /> : '查找'}
          </button>
        </div>
        {resolvedExternalCards.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {resolvedExternalCards.map((card) => (
              <span
                key={card.share_code}
                className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/12 px-2.5 py-0.5 text-[11.5px] text-blue-700 dark:text-blue-300"
              >
                <WorkbenchCopilotAvatar
                  icon={resolveWorkbenchIcon(card.workbench_id, card.workbench_icon, card.workbench_title)}
                  size={12}
                  className="h-3 w-3 shrink-0"
                />
                {card.workbench_title}（{card.org_name}）
              </span>
            ))}
          </div>
        )}
      </LiquidGlassSection>

      {directory.workbenches.length > 0 && (
        <div className="space-y-1.5">
          <div className="px-1 text-[11px] font-medium text-muted-foreground">团队智能体</div>
          <LiquidGlassSection divided padded={false}>
            {directory.workbenches.map((wb) => {
              const alreadyInRoom = Boolean(
                excludeRoom?.members.some(
                  (m) => m.member_kind === 'workbench' && m.workbench_id === wb.workbench_id,
                ),
              );
              const checked = selectedShareCodes.has(wb.share_code);
              return (
                <button
                  key={wb.id}
                  type="button"
                  disabled={alreadyInRoom}
                  onClick={() => {
                    setSelectedShareCodes((prev) => {
                      const next = new Set(prev);
                      if (next.has(wb.share_code)) next.delete(wb.share_code);
                      else next.add(wb.share_code);
                      return next;
                    });
                  }}
                  className={`flex h-11 w-full items-center gap-2.5 px-3 text-left text-[12.5px] transition-colors disabled:cursor-default disabled:opacity-55 ${
                    checked
                      ? 'bg-blue-500/[0.09] text-foreground'
                      : 'text-foreground/85 hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-black/[0.07] text-foreground dark:bg-white/[0.13]"
                  >
                    <WorkbenchCopilotAvatar
                      icon={resolveWorkbenchIcon(wb.workbench_id, wb.workbench_icon, wb.workbench_title)}
                      size={15.5}
                      className="h-[15.5px] w-[15.5px] shrink-0"
                    />
                  </span>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="truncate font-medium">{wb.workbench_title}</span>
                    <span className="shrink-0 rounded-full bg-blue-500/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-blue-700 dark:text-blue-300">
                      Agent
                    </span>
                  </div>
                  {alreadyInRoom ? (
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">已加入</span>
                  ) : (
                    checked && <Check size={13.5} className="shrink-0 text-blue-600 dark:text-blue-400" />
                  )}
                </button>
              );
            })}
          </LiquidGlassSection>
        </div>
      )}

      {directory.colleagues.length > 0 && (
        <div className="space-y-1.5">
          <div className="px-1 text-[11px] font-medium text-muted-foreground">同事</div>
          <LiquidGlassSection divided padded={false}>
            {directory.colleagues.map((col) => {
              const alreadyInRoom = Boolean(
                excludeRoom?.members.some(
                  (m) => m.member_kind === 'user' && m.user_id === col.user_id,
                ),
              );
              const checked = selectedUserIds.has(col.user_id);
              return (
                <button
                  key={col.user_id}
                  type="button"
                  disabled={alreadyInRoom}
                  onClick={() => {
                    setSelectedUserIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(col.user_id)) next.delete(col.user_id);
                      else next.add(col.user_id);
                      return next;
                    });
                  }}
                  className={`flex h-11 w-full items-center justify-between gap-2 px-3 text-left text-[12.5px] transition-colors disabled:cursor-default disabled:opacity-55 ${
                    checked
                      ? 'bg-black/[0.06] text-foreground dark:bg-white/[0.09]'
                      : 'text-foreground/85 hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <UserAvatar
                      name={col.name}
                      imageUrl={col.avatar_url ?? undefined}
                      className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-[11px] font-medium text-foreground"
                    />
                    <span className="truncate font-medium">{col.name}</span>
                  </div>
                  {alreadyInRoom ? (
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">已加入</span>
                  ) : (
                    checked && <Check size={13.5} className="shrink-0 text-foreground" />
                  )}
                </button>
              );
            })}
          </LiquidGlassSection>
        </div>
      )}
    </>
  );

  const headerUtilityActions = activeRoom ? (
    <>
      <Tooltip content="查看与邀请成员" side="bottom">
        <button
          type="button"
          aria-expanded={membersOpen}
          onClick={(event) => {
            if (membersOpen) {
              setMembersOpen(false);
              setMembersSubView('list');
            } else {
              setCreateOpen(false);
              setRenameTarget(null);
              setDeleteTarget(null);
              setMembersSubView('list');
              setMembersAnchor(snapshotWorkmateAnchor(event.currentTarget));
              setMembersOpen(true);
            }
          }}
          className={`relative inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-xs transition-colors ${
            membersOpen
              ? 'bg-black/[0.07] text-foreground dark:bg-white/[0.12]'
              : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
          }`}
        >
          <Users size={13.5} strokeWidth={1.8} />
          <span>成员</span>
          {activeRoom.members.length > 0 && (
            <span className="rounded-full bg-foreground/10 px-1.5 py-0.2 font-mono text-[10px] font-medium text-foreground">
              {activeRoom.members.length}
            </span>
          )}
        </button>
      </Tooltip>

      <DropdownMenuRoot>
        <Tooltip content="更多操作" side="bottom">
          <span className="inline-flex">
            <DropdownMenuTrigger asChild>
              <HeaderActionButton compact aria-label="更多操作" aria-haspopup="menu">
                <MoreHorizontal size={15} strokeWidth={1.8} aria-hidden="true" />
              </HeaderActionButton>
            </DropdownMenuTrigger>
          </span>
        </Tooltip>
        <DropdownMenuContent align="end" side="bottom" className="min-w-[124px]">
          <DropdownMenuItem
            icon={<Pencil size={14} strokeWidth={1.8} aria-hidden="true" />}
            onSelect={() => openRenameDialog(activeRoom)}
          >
            重命名
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            destructive
            icon={<Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />}
            onSelect={() => openDeleteDialog(activeRoom)}
          >
            {isRoomOwnerOrSoleMember(activeRoom) ? '删除会话' : '退出会话'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenuRoot>
    </>
  ) : null;

  return (
    <div ref={layoutRef} className="flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
      {actionsContainer ? createPortal(headerUtilityActions, actionsContainer) : null}
      {/* Left Column: Conversation List */}
      <aside
        id="seed-workmate-list"
        style={{ width: `${effectiveListWidth}px` }}
        className="relative flex h-full shrink-0 flex-col border-r border-border/70 bg-background"
      >
        <div
          data-slot="workmate-list-resize-handle"
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-controls="seed-workmate-list"
          aria-label="调整会话列表宽度"
          aria-valuemin={WORKMATE_LIST_MIN_WIDTH}
          aria-valuemax={maxListWidth}
          aria-valuenow={effectiveListWidth}
          title="拖动调整列表宽度（双击恢复默认）"
          onPointerDown={(event) => {
            if (event.button !== 0 || listDragRef.current) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            listDragRef.current = {
              pointerId: event.pointerId,
              startX: event.clientX,
              startWidth: effectiveListWidth,
            };
            setResizingList(true);
          }}
          onPointerMove={(event) => {
            const drag = listDragRef.current;
            if (drag?.pointerId !== event.pointerId) return;
            setListWidth(clampWorkmateListWidth(drag.startWidth + event.clientX - drag.startX, maxListWidth));
          }}
          onPointerUp={(event) => {
            const drag = listDragRef.current;
            if (drag?.pointerId !== event.pointerId) return;
            setListWidth(clampWorkmateListWidth(drag.startWidth + event.clientX - drag.startX, maxListWidth));
            finishListResize(event.pointerId);
          }}
          onPointerCancel={(event) => finishListResize(event.pointerId)}
          onLostPointerCapture={(event) => finishListResize(event.pointerId)}
          onDoubleClick={() => setListWidth(WORKMATE_LIST_DEFAULT_WIDTH)}
          onKeyDown={(event) => {
            const drag = listDragRef.current;
            if (event.key === 'Escape' && drag) {
              setListWidth(clampWorkmateListWidth(drag.startWidth, maxListWidth));
              if (event.currentTarget.hasPointerCapture(drag.pointerId)) {
                event.currentTarget.releasePointerCapture(drag.pointerId);
              }
              finishListResize(drag.pointerId);
            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              setListWidth(
                clampWorkmateListWidth(effectiveListWidth + (event.key === 'ArrowLeft' ? -16 : 16), maxListWidth),
              );
            } else if (event.key === 'Home') {
              setListWidth(WORKMATE_LIST_MIN_WIDTH);
            } else if (event.key === 'End') {
              setListWidth(maxListWidth);
            } else {
              return;
            }
            event.preventDefault();
          }}
          className={`absolute inset-y-0 right-0 z-20 w-2 translate-x-1/2 touch-none cursor-col-resize select-none outline-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-[2px] after:-translate-x-1/2 after:transition-colors ${
            resizingList
              ? 'after:bg-foreground/25'
              : 'hover:after:bg-foreground/20 focus-visible:after:bg-foreground/20'
          }`}
        />
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2.5">
          <Tabs
            value={scopeFilter}
            onValueChange={(next) => setScopeFilter(next as 'all' | WorkmateRoomScope)}
          >
            <TabsList size="xs" aria-label="会话范围">
              <TabsTrigger value="all">全部</TabsTrigger>
              <TabsTrigger value="cross_org">外部</TabsTrigger>
              <TabsTrigger value="internal">内部</TabsTrigger>
            </TabsList>
          </Tabs>
          <button
            type="button"
            onClick={() => void openCreateDialog()}
            title="新建搭子会话"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-border/75 bg-background text-foreground transition-colors hover:bg-muted"
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="px-4 pb-3">
          <SearchInput
            size="sm"
            value={searchQuery}
            onValueChange={setSearchQuery}
            placeholder="搜索会话、成员或工作台…"
            className="rounded-lg shadow-none"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {loadingRooms && rooms.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-[12.5px] text-muted-foreground">
              <Loader2 size={14} className="mr-2 animate-spin" />
              加载会话…
            </div>
          ) : rooms.length === 0 ? (
            <div className="px-4 py-14 text-center">
              <MessagesSquare size={20} className="mx-auto mb-2 text-muted-foreground/45" />
              <p className="m-0 text-[12.5px] text-muted-foreground">暂无会话</p>
            </div>
          ) : (
            <div className="space-y-0.5">
              {rooms.map((room) => {
                const selected = room.id === selectedRoomId;
                return (
                  <div
                    key={room.id}
                    className={`group/room relative rounded-xl transition-colors ${
                      selected
                        ? 'bg-[var(--sidebar-item-active)] text-foreground'
                        : 'text-foreground/85 hover:bg-muted/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedRoomId(room.id)}
                      className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left"
                    >
                      <WorkmateGroupAvatar items={buildRoomAvatarItems(room)} size="md" />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <OverflowFadeLabel text={room.title} className="text-[13.5px] font-medium" />
                            {room.scope === 'cross_org' && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-blue-500/12 px-1 py-0.2 text-[10px] font-medium text-blue-700 dark:text-blue-300">
                                外部
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 text-[11px] text-muted-foreground transition-opacity group-hover/room:opacity-0">
                            {formatMsgTime(room.last_message_at)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <OverflowFadeLabel
                            text={room.last_message_preview || room.subtitle}
                            className="flex-1 text-[12px] text-muted-foreground"
                          />
                          <div className="flex shrink-0 items-center gap-1">
                            {room.pending_receipt_count > 0 && (
                              <span className="rounded-full bg-amber-500/18 px-1.5 py-0.2 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                {room.pending_receipt_count} 待回执
                              </span>
                            )}
                            {room.unread_count > 0 && (
                              <span className="grid h-4 min-w-4 place-items-center rounded-full bg-blue-600 px-1 text-[10px] font-medium text-white">
                                {room.unread_count}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>

                    <div className="absolute top-2 right-2 opacity-0 transition-opacity group-hover/room:opacity-100 focus-within:opacity-100">
                      <DropdownMenuRoot>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label="更多操作"
                            onClick={(e) => e.stopPropagation()}
                            className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
                          >
                            <MoreHorizontal size={14} strokeWidth={1.8} />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" side="bottom" className="min-w-[120px]">
                          <DropdownMenuItem
                            icon={<Pencil size={13.5} strokeWidth={1.8} aria-hidden="true" />}
                            onSelect={() => openRenameDialog(room)}
                          >
                            重命名
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            destructive
                            icon={<Trash2 size={13.5} strokeWidth={1.8} aria-hidden="true" />}
                            onSelect={() => openDeleteDialog(room)}
                          >
                            {isRoomOwnerOrSoleMember(room) ? '删除会话' : '退出会话'}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenuRoot>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Center Column: Structured Chat Stream */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {!activeRoom ? (
          <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
            <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-muted/60 text-muted-foreground">
              <MessagesSquare size={22} />
            </div>
            <h2 className="m-0 text-[16px] font-semibold text-foreground">和同事与智能体一起协作</h2>
            <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted-foreground">
              在工作台的「发布」中开启搭子即可生成邀请码。在这里拉上同事、智能体和外部伙伴一起聊业务、查进度、办确认。
            </p>
            <button
              type="button"
              onClick={() => void openCreateDialog()}
              className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-[13px] font-medium text-background hover:opacity-90"
            >
              <Plus size={14} />
              发起搭子会话
            </button>
          </div>
        ) : (
          <>
            {/* Messages Area — unified with Workbench Builder & Business Copilot ai-elements */}
            <Conversation
              resetKey={`${activeRoom.id}:${sendScrollSeq}`}
              stickKey={`${activeRoom.id}:${activeMessages.length}:${activeMessages[activeMessages.length - 1]?.id ?? ''}:${activeMessages[activeMessages.length - 1]?.body.length ?? 0}:${activeMessages[activeMessages.length - 1]?.receipt?.status ?? ''}:${activePendingAgents.map((p) => `${p.id}:${p.timedOut ? '1' : '0'}`).join(',')}`}
              className="bg-background"
            >
              <ConversationContent className="px-4 py-5 [scrollbar-gutter:stable_both-edges]">
                <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-2">
                  {loadingRoom && roomDetail?.room.id !== activeRoom.id ? (
                    <div className="flex items-center justify-center py-12 text-[13px] text-muted-foreground">
                      <Loader2 size={15} className="mr-2 animate-spin" />
                      加载聊天记录…
                    </div>
                  ) : (
                    <>
                      {activeMessages.map((msg, idx, arr) => {
                        const replyTarget = resolveWorkmateReplyTarget(arr, idx);
                        const grouped = shouldGroupWorkmateMessage(
                          arr[idx - 1],
                          msg,
                          Boolean(replyTarget),
                        );
                        const senderExternalOrgName =
                          msg.sender_kind === 'workbench'
                            ? activeRoomMemberMeta.workbenchExternalOrgById.get(msg.sender_id)
                            : msg.sender_kind === 'user'
                              ? activeRoomMemberMeta.userExternalOrgById.get(msg.sender_id)
                              : undefined;
                        return (
                          <MessageBubble
                            key={msg.id}
                            message={msg}
                            isSelf={msg.sender_kind === 'user' && msg.sender_id === currentUserId}
                            isLatest={idx === arr.length - 1}
                            grouped={grouped}
                            replyTarget={replyTarget}
                            roomMentionLabels={activeRoomMemberMeta.memberMentionLabels}
                            senderExternalOrgName={senderExternalOrgName}
                            senderIcon={
                              msg.sender_kind === 'workbench'
                                ? (activeRoomMemberMeta.workbenchIconById.get(msg.sender_id) ??
                                  resolveWorkbenchIcon(msg.sender_id, null, msg.sender_name))
                                : undefined
                            }
                            senderAvatarUrl={
                              msg.sender_kind === 'user'
                                ? activeRoomMemberMeta.userAvatarById.get(msg.sender_id)
                                : undefined
                            }
                            locale={i18n.language}
                            copyLabel={t('common.copy', '复制')}
                            copiedLabel={t('common.copied', '已复制')}
                            busyReceiptId={busyReceiptId}
                            onDecideReceipt={handleDecideReceipt}
                            onRevokeReceipt={handleRevokeReceipt}
                          />
                        );
                      })}
                      {activePendingAgents.map((pending) => {
                        const pendingIcon =
                          activeRoomMemberMeta.workbenchIconById.get(pending.workbenchId) ??
                          resolveWorkbenchIcon(
                            pending.workbenchId,
                            pending.icon,
                            pending.displayName,
                          );
                        return (
                          <Message key={pending.id} from="assistant">
                            <div className="flex w-full items-start gap-2.5">
                              <span
                                aria-hidden="true"
                                className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] border border-black/[0.06] bg-black/[0.04] text-foreground dark:border-white/[0.08] dark:bg-white/[0.08]"
                              >
                                <WorkbenchCopilotAvatar
                                  icon={pendingIcon}
                                  size={16.5}
                                  className="h-[16.5px] w-[16.5px] shrink-0"
                                />
                              </span>
                              <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                                <div className="flex min-h-[16px] flex-wrap items-center gap-1.5 leading-4">
                                  <span className="text-[12.5px] font-semibold leading-4 text-foreground">
                                    {pending.displayName}
                                  </span>
                                  <span className="inline-flex h-4 shrink-0 items-center rounded-full bg-blue-500/12 px-1.5 text-[10px] font-medium leading-none text-blue-700 dark:text-blue-300">
                                    Agent
                                  </span>
                                </div>
                                {pending.timedOut ? (
                                  <div className="mt-0.5 flex flex-col gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-3.5 py-2.5 text-[12.5px] text-foreground/90 dark:bg-amber-500/[0.09]">
                                    <div className="flex items-start gap-2 leading-relaxed">
                                      <AlertCircle
                                        size={14}
                                        className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                                      />
                                      <span>
                                        「{pending.displayName}」暂未响应（已等待 25 秒），可能所在企业 Edge
                                        中继未启用或节点离线。
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 pl-5.5">
                                      <button
                                        type="button"
                                        disabled={sending}
                                        onClick={() => {
                                          handleDismissPendingAgent(pending.roomId, pending.id);
                                          void handleSendMessage({
                                            body: pending.promptBody,
                                            mentions: pending.mentions,
                                            ...(pending.attachmentIds?.length
                                              ? { attachmentIds: pending.attachmentIds }
                                              : {}),
                                          });
                                        }}
                                        className="inline-flex h-6 items-center gap-1 rounded-md bg-foreground px-2.5 text-[11.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
                                      >
                                        <RotateCcw size={11.5} />
                                        <span>重新发送</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleDismissPendingAgent(pending.roomId, pending.id)
                                        }
                                        className="inline-flex h-6 items-center rounded-md px-2 text-[11.5px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                                      >
                                        忽略
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="mt-0.5 inline-flex items-center gap-2 rounded-xl bg-muted/60 px-3 py-2 text-[12.5px] text-muted-foreground">
                                    <Loader2 size={13.5} className="animate-spin text-foreground/70" />
                                    <span>正在读取工作台数据…</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          </Message>
                        );
                      })}
                    </>
                  )}
                </div>
              </ConversationContent>
              <ConversationScrollButton label={t('workbench.builder.scrollToBottom', '回到底部')} />

              {/* Shared PromptComposer — floats over bottom edge so text passes naturally behind top rounded corners */}
              <ConversationFooter
                fadeColor="var(--background)"
                className="px-6 pb-4"
                innerClassName="mx-auto w-full max-w-3xl"
              >
                <PromptComposer
                  value={composerValue}
                  onChange={handleComposerValueChange}
                  onMentionMatch={handleMentionMatch}
                  onKeyDown={handleComposerKeyDown}
                  editorRef={composerEditorRef}
                  getEntityTooltip={getMentionEntityTooltip}
                  placeholder={
                    activeRoomDirectAgent
                      ? `直接给「${activeRoomDirectAgent.display_name}」发消息（无需 @）…`
                      : '发消息，或输入 @ 呼叫智能体…'
                  }
                  onSubmit={handleComposerSubmit}
                  onPaste={handleComposerPaste}
                  onDragOver={handleComposerDragOver}
                  onDragLeave={handleComposerDragLeave}
                  onDrop={handleComposerDrop}
                  dragActive={composerDragActive}
                  onAttachClick={() => fileInputRef.current?.click()}
                  attachLabel="添加图片或文件"
                  attachDisabled={composerAttachments.length >= MAX_WORKMATE_ATTACHMENTS}
                  hiddenInputs={
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={handleFileInputChange}
                    />
                  }
                  headerSlot={
                    trayAttachments.length > 0 ? (
                      <WorkbenchAttachmentTray
                        attachments={trayAttachments}
                        onRemoveAttachment={removeComposerAttachment}
                        size="sm"
                        className="px-0.5 pt-0 pb-0.5"
                      />
                    ) : undefined
                  }
                  submitLoading={sending}
                  submitDisabled={
                    anyAttachmentUploading ||
                    (!formatInlineDatasetPlainText(composerValue).trim() &&
                      uploadedAttachmentIds.length === 0)
                  }
                  submitLabel="发送"
                  voiceEnabled
                  resolvedTheme={resolvedTheme}
                  voiceResetKey={activeRoom.id}
                  overlaySlot={
                    <PromptMentionListPopover
                      open={mentionOpen}
                      ariaLabel="提及智能体或成员"
                      headerLabel={
                        mentionKindCounts.workbenches > 0 && mentionKindCounts.users === 0
                          ? '智能体'
                          : mentionKindCounts.users > 0 && mentionKindCounts.workbenches === 0
                            ? '成员'
                            : '智能体与成员'
                      }
                      headerCount={filteredMentionCandidates.length}
                      tabs={
                        hasBothMentionKinds
                          ? ([
                              { id: 'all', label: '全部' },
                              { id: 'workbenches', label: '智能体' },
                              { id: 'users', label: '成员' },
                            ] as const)
                          : undefined
                      }
                      activeTab={effectiveMentionTab}
                      onActiveTabChange={(tab) => {
                        setMentionTab(tab);
                        setMentionIndex(0);
                      }}
                      sections={mentionPopoverSections}
                      activeIndex={mentionIndex}
                      onActiveIndexChange={setMentionIndex}
                      onClose={closeMentionPopover}
                      onRefresh={() => {
                        if (selectedRoomId) void loadRoomDetail(selectedRoomId, true);
                      }}
                      refreshing={loadingRoom}
                      refreshLabel="刷新成员列表"
                      emptyText={
                        mentionMatch?.query.trim()
                          ? `未找到匹配「${mentionMatch.query.trim()}」的智能体或成员`
                          : '当前会话暂无可提及的智能体或成员'
                      }
                      placement="top"
                    />
                  }
                />
              </ConversationFooter>
            </Conversation>
          </>
        )}
      </main>

      {/* Unified Members & Invite LiquidGlass Popover */}
      <LiquidGlassPopover
        open={membersOpen && Boolean(activeRoom)}
        anchor={membersAnchor}
        width={membersSubView === 'invite' ? 392 : 344}
        onClose={() => {
          setMembersOpen(false);
          setMembersSubView('list');
        }}
        ariaLabel={membersSubView === 'invite' ? '邀请成员' : '成员'}
        headerLeft={
          membersSubView === 'invite' ? (
            <>
              <button
                type="button"
                onClick={() => setMembersSubView('list')}
                aria-label="返回成员列表"
                className="-ms-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
              >
                <ChevronLeft size={15} strokeWidth={1.9} />
              </button>
              <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
                邀请成员
              </span>
            </>
          ) : (
            <>
              <Users size={14} className="shrink-0 text-muted-foreground" />
              <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
                成员
              </span>
              {activeRoom && activeRoom.members.length > 0 && (
                <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.1]">
                  {activeRoom.members.length}
                </span>
              )}
            </>
          )
        }
        headerRight={
          membersSubView === 'list' ? (
            <button
              type="button"
              onClick={() => void enterMembersInviteView()}
              className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
            >
              <UserPlus size={12.5} strokeWidth={1.9} />
              <span>邀请</span>
            </button>
          ) : undefined
        }
      >
        {activeRoom &&
          (membersSubView === 'invite' ? (
            <div className="space-y-3">
              {renderParticipantPickerFields(activeRoom)}

              <div className="flex items-center justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setMembersSubView('list')}
                  className="h-7 rounded-lg px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={
                    submittingModal ||
                    resolvingCode ||
                    (selectedUserIds.size === 0 && selectedShareCodes.size === 0)
                  }
                  onClick={() => void handleSubmitInvite()}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-foreground px-3 text-[12px] font-medium text-background transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
                >
                  {submittingModal && <Loader2 size={12.5} className="animate-spin" />}
                  确认加入
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {(() => {
                const currentOrgId =
                  snapshot.activeOrganization?.id ?? snapshot.activeOrganizationId ?? null;
                const currentOrgName =
                  snapshot.activeOrganization?.name ??
                  snapshot.catalogOrganizations?.find((o) => o.id === currentOrgId)?.name ??
                  '';
                const orderedMembers = [
                  ...activeRoom.members.filter((m) => m.member_kind === 'workbench'),
                  ...activeRoom.members.filter((m) => m.member_kind !== 'workbench'),
                ];
                return (
                  <>
                    <LiquidGlassSection divided padded={false}>
                      {orderedMembers.map((m) => {
                        const isAgent = m.member_kind === 'workbench';
                        const isExternalOrg = Boolean(
                          m.org_name &&
                            (isAgent
                              ? currentOrgId && m.workbench_org_id
                                ? m.workbench_org_id !== currentOrgId
                                : currentOrgName
                                  ? m.org_name !== currentOrgName
                                  : activeRoom.scope === 'cross_org'
                              : currentOrgName
                                ? m.org_name !== currentOrgName
                                : activeRoom.scope === 'cross_org'),
                        );
                        return (
                          <div
                            key={m.id}
                            title={m.org_name ? `${m.display_name} · ${m.org_name}` : m.display_name}
                            className="flex h-11 items-center justify-between gap-2 px-3 text-[12.5px] text-foreground"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              {isAgent ? (
                                <span
                                  aria-hidden="true"
                                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-black/[0.07] text-foreground dark:bg-white/[0.13]"
                                >
                                  <WorkbenchCopilotAvatar
                                    icon={resolveWorkbenchIcon(
                                      m.workbench_id,
                                      m.workbench_icon,
                                      m.display_name,
                                    )}
                                    size={15.5}
                                    className="h-[15.5px] w-[15.5px] shrink-0"
                                  />
                                </span>
                              ) : (
                                <UserAvatar
                                  name={m.display_name}
                                  imageUrl={
                                    m.user_id === currentUserId
                                      ? (snapshot.user?.avatarDataUrl ?? m.avatar_url ?? undefined)
                                      : (m.avatar_url ?? undefined)
                                  }
                                  className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-[11px] font-medium text-foreground"
                                />
                              )}
                              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                <span className="truncate font-medium">{m.display_name}</span>
                                {isAgent && (
                                  <span className="shrink-0 rounded-full bg-blue-500/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-blue-700 dark:text-blue-300">
                                    Agent
                                  </span>
                                )}
                                {isExternalOrg && (
                                  <span className="truncate text-[11px] text-muted-foreground">
                                    @{m.org_name}
                                  </span>
                                )}
                              </div>
                            </div>

                            {isAgent ? (
                              m.share_code ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void window.motusWindow.copyText(m.share_code!);
                                    toast.success('已复制邀请码');
                                  }}
                                  title={`复制邀请码 ${m.share_code}`}
                                  className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.09]"
                                >
                                  <Copy size={12.5} />
                                </button>
                              ) : null
                            ) : m.role === 'owner' ? (
                              <span className="shrink-0 rounded-full bg-black/[0.06] px-2 py-0.5 text-[10px] text-muted-foreground dark:bg-white/[0.09]">
                                发起人
                              </span>
                            ) : m.role === 'workbench_owner' ? (
                              <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                责任人
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                    </LiquidGlassSection>

                    {receiptMessages.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="px-1 text-[11px] font-medium text-muted-foreground">
                          本会话回执（{receiptMessages.length}）
                        </div>
                        <LiquidGlassSection divided padded={false}>
                          {receiptMessages.map((m) => {
                            const r = m.receipt!;
                            const meta = RECEIPT_STATUS_META[r.status];
                            return (
                              <div key={r.id} className="px-3 py-2 text-[12px]">
                                <div className="font-medium text-foreground">{r.title}</div>
                                <div className="mt-1 flex items-center justify-between">
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${meta.className}`}
                                  >
                                    {meta.label}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </LiquidGlassSection>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          ))}
      </LiquidGlassPopover>

      {/* Create Room Dual-Column Dialog — aligned with legacy GroupMemberPicker & WorkbenchScopePicker */}
      <WorkmateCreateRoomDialog
        open={createOpen}
        directory={directory}
        loadingDirectory={loadingDirectory}
        submitting={submittingModal}
        resolveWorkbenchIcon={resolveWorkbenchIcon}
        publishableWorkbenches={publishableWorkbenches}
        onQuickEnableWorkbench={canManageOrgWorkmate ? handleQuickEnableWorkbench : undefined}
        emptyAgentsHint={
          !canManageOrgWorkmate
            ? '当前为跨组织调试只读视角（非该组织正式成员），暂不支持在此开启或配置搭子权限；如需协作，可切换回所属组织或通过下方邀请码添加外部智能体。'
            : undefined
        }
        onResolveShareCode={handleResolveExternalCard}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreateRoom}
      />

      {/* Rename Room Modal */}
      {renameTarget && (
        <DialogRoot open onOpenChange={(open) => { if (!open && !renaming) setRenameTarget(null); }}>
          <DialogContent
            hideClose
            aria-describedby={undefined}
            className="max-w-sm gap-0 bg-card p-5"
            onEscapeKeyDown={(event) => { if (renaming) event.preventDefault(); }}
            onPointerDownOutside={(event) => { if (renaming) event.preventDefault(); }}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleConfirmRename();
              }}
            >
              <div className="flex items-center justify-between">
                <DialogTitle className="m-0 text-sm font-semibold text-foreground">
                  重命名会话
                </DialogTitle>
                <button
                  type="button"
                  disabled={renaming}
                  onClick={() => setRenameTarget(null)}
                  aria-label="关闭"
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  <X size={15} />
                </button>
              </div>
              <div className="mt-3">
                <Input
                  type="text"
                  autoFocus
                  maxLength={80}
                  disabled={renaming}
                  value={renameTarget.draft}
                  onChange={(event) =>
                    setRenameTarget((prev) => (prev ? { ...prev, draft: event.target.value } : null))
                  }
                  placeholder="输入新的会话名称"
                />
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-[33px] rounded-[9px] px-[15px]"
                  disabled={renaming}
                  onClick={() => setRenameTarget(null)}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-[33px] rounded-[9px] px-[15px]"
                  disabled={renaming || !renameTarget.draft.trim()}
                >
                  {renaming ? '保存中…' : '保存'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </DialogRoot>
      )}

      {/* Delete / Leave Room Confirmation AlertDialog */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => {
          if (!next && !deleting) setDeleteTarget(null);
        }}
        variant="destructive"
        loading={deleting}
        title={deleteTarget && isRoomOwnerOrSoleMember(deleteTarget) ? '删除会话' : '退出会话'}
        description={
          deleteTarget
            ? isRoomOwnerOrSoleMember(deleteTarget)
              ? `确认删除「${deleteTarget.title}」？该会话的所有聊天记录将被清空，无法恢复。`
              : `确认退出「${deleteTarget.title}」？退出后将不再接收该会话的消息。`
            : ''
        }
        cancelText="取消"
        confirmText={deleteTarget && isRoomOwnerOrSoleMember(deleteTarget) ? '确认删除' : '确认退出'}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}

function WorkmateHighlightedText({
  text,
  mentions,
  knownLabels,
}: {
  text: string;
  mentions: readonly WorkmateMention[];
  knownLabels: readonly string[];
}) {
  const segments = useMemo(
    () => splitTextWithWorkmateMentions(text, mentions, knownLabels),
    [knownLabels, mentions, text],
  );
  return (
    <>
      {segments.map((seg, i) =>
        seg.isMention ? (
          <span
            key={i}
            className="font-medium text-blue-600 dark:text-blue-400"
          >
            {seg.text}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
}

function MessageBubble({
  message,
  isSelf,
  isLatest,
  grouped,
  replyTarget,
  roomMentionLabels,
  senderExternalOrgName,
  senderIcon,
  senderAvatarUrl,
  locale,
  copyLabel,
  copiedLabel,
  busyReceiptId,
  onDecideReceipt,
  onRevokeReceipt,
}: {
  message: WorkmateMessage;
  isSelf: boolean;
  isLatest: boolean;
  grouped: boolean;
  replyTarget: WorkmateMessage | null;
  roomMentionLabels: readonly string[];
  senderExternalOrgName?: string;
  senderIcon?: string;
  senderAvatarUrl?: string;
  locale: string;
  copyLabel: string;
  copiedLabel: string;
  busyReceiptId: string | null;
  onDecideReceipt: (
    receipt: WorkmateReceipt,
    status: 'accepted' | 'deferred' | 'rejected',
  ) => Promise<void>;
  onRevokeReceipt: (receipt: WorkmateReceipt) => Promise<void>;
}) {
  if (message.kind === 'system' || message.kind === 'receipt_update') {
    return (
      <div className="flex justify-center py-1">
        <span className="max-w-[85%] rounded-full bg-muted/65 px-3 py-1 text-center text-[11.5px] text-muted-foreground">
          {message.body}
        </span>
      </div>
    );
  }

  const isWorkbench = message.sender_kind === 'workbench';
  const receipt = message.receipt ?? null;
  const parsedTime = Date.parse(message.created_at);
  const timestamp = Number.isFinite(parsedTime) ? parsedTime : undefined;
  const redactionApplied = Boolean(
    message.redaction_summary &&
      (message.redaction_summary as { applied?: boolean }).applied,
  );
  const strippedFields = Array.isArray(
    (message.redaction_summary as { stripped_fields?: unknown }).stripped_fields,
  )
    ? ((message.redaction_summary as { stripped_fields: string[] }).stripped_fields)
    : [];

  const attachments = message.attachments ?? [];

  if (isSelf) {
    return (
      <Message from="user" className={grouped ? '-mt-2' : ''}>
        {attachments.length > 0 && (
          <WorkmateMessageAttachments roomId={message.room_id} attachments={attachments} align="end" />
        )}
        {message.body && (
          <MessageContent from="user">
            <WorkmateHighlightedText
              text={message.body}
              mentions={message.mentions}
              knownLabels={roomMentionLabels}
            />
          </MessageContent>
        )}
        <MessageToolbar
          from="user"
          timestamp={timestamp}
          copyText={message.body || undefined}
          alwaysVisible={isLatest}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
          locale={locale}
        />
      </Message>
    );
  }

  const receiptCard =
    message.kind === 'receipt_request' && receipt ? (
      <WorkmateReceiptCard
        receipt={receipt}
        messageBody={message.body}
        busy={busyReceiptId === receipt.id}
        onDecide={onDecideReceipt}
        onRevoke={onRevokeReceipt}
      />
    ) : null;

  return (
    <Message from="assistant" className={grouped ? '-mt-2' : ''}>
      <div className="flex w-full items-start gap-2.5">
        {grouped ? (
          <div className="w-8 shrink-0" aria-hidden="true" />
        ) : isWorkbench ? (
          <span
            aria-hidden="true"
            title={
              senderExternalOrgName
                ? `${message.sender_name} · ${senderExternalOrgName}`
                : message.sender_name
            }
            className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] border border-black/[0.06] bg-black/[0.04] text-foreground dark:border-white/[0.08] dark:bg-white/[0.08]"
          >
            <WorkbenchCopilotAvatar
              icon={senderIcon}
              size={16.5}
              className="h-[16.5px] w-[16.5px] shrink-0"
            />
          </span>
        ) : (
          <UserAvatar
            name={message.sender_name}
            imageUrl={senderAvatarUrl}
            className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-[11.5px] font-medium text-foreground"
          />
        )}

        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          {!grouped && (
            <div className="flex min-h-[16px] flex-wrap items-center gap-1.5 leading-4">
              <span className="text-[12.5px] font-semibold leading-4 text-foreground">
                {message.sender_name}
              </span>
              {isWorkbench && (
                <span className="inline-flex h-4 shrink-0 items-center rounded-full bg-blue-500/12 px-1.5 text-[10px] font-medium leading-none text-blue-700 dark:text-blue-300">
                  Agent
                </span>
              )}
              {senderExternalOrgName && (
                <span className="truncate text-[11px] leading-4 text-muted-foreground">
                  @{senderExternalOrgName}
                </span>
              )}
              {redactionApplied && (
                <span className="inline-flex h-4 items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 text-[10px] leading-none text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck size={10} />
                  已服务端脱敏{strippedFields.length > 0 ? ` (${strippedFields.length} 字段)` : ''}
                </span>
              )}
            </div>
          )}

          {replyTarget && (
            <div
              data-slot="workmate-reply-context"
              className="flex max-w-full items-center gap-1.5 rounded-md border-l-2 border-foreground/20 bg-muted/45 px-2 py-1 text-[11.5px] text-muted-foreground"
            >
              <CornerDownRight size={11} className="shrink-0 opacity-65" aria-hidden="true" />
              <span className="shrink-0 font-medium text-foreground/75">
                {replyTarget.sender_name}
              </span>
              <span className="min-w-0 truncate">
                {formatWorkmateReplyPreview(replyTarget)}
              </span>
            </div>
          )}

          {isWorkbench ? (
            <MessageContent from="assistant">
              {attachments.length > 0 && (
                <WorkmateMessageAttachments roomId={message.room_id} attachments={attachments} align="start" />
              )}
              {message.body && <MessageResponse>{message.body}</MessageResponse>}
              {receiptCard}
            </MessageContent>
          ) : (
            <div className="flex max-w-[85%] flex-col items-start gap-1.5">
              {attachments.length > 0 && (
                <WorkmateMessageAttachments roomId={message.room_id} attachments={attachments} align="start" />
              )}
              {message.body && (
                <div className="select-text whitespace-pre-wrap break-words rounded-2xl rounded-tl-sm bg-muted/70 px-3.5 py-2 text-[13px] leading-relaxed text-foreground">
                  <WorkmateHighlightedText
                    text={message.body}
                    mentions={message.mentions}
                    knownLabels={roomMentionLabels}
                  />
                </div>
              )}
            </div>
          )}

          <MessageToolbar
            from="assistant"
            timestamp={timestamp}
            copyText={message.body || undefined}
            alwaysVisible={isLatest}
            copyLabel={copyLabel}
            copiedLabel={copiedLabel}
            locale={locale}
          />
        </div>
      </div>
    </Message>
  );
}

function WorkmateImageAttachment({
  roomId,
  attachment,
}: {
  roomId: string;
  attachment: WorkmateAttachment;
}) {
  const cacheKey = `${roomId}:${attachment.id}`;
  const [dataUrl, setDataUrl] = useState<string | null>(() => attachmentDataUrlCache.get(cacheKey) ?? null);
  const [failed, setFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (dataUrl || failed) return;
    let cancelled = false;
    void window.motusSeed
      .workmateReadAttachment(roomId, attachment.id)
      .then((res) => {
        if (cancelled) return;
        const url = `data:${res.mimeType};base64,${res.dataBase64}`;
        attachmentDataUrlCache.set(cacheKey, url);
        setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attachment.id, cacheKey, dataUrl, failed, roomId]);

  const handleSave = async () => {
    try {
      const res = await window.motusSeed.workmateSaveAttachment(
        roomId,
        attachment.id,
        attachment.filename,
      );
      if (res.saved) toast.success('已保存图片');
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    }
  };

  if (failed) {
    return (
      <div className="inline-flex items-center gap-2 rounded-xl border border-border/75 bg-card px-3 py-2 text-[12px] text-muted-foreground">
        <FileText size={14} />
        <span className="max-w-[180px] truncate">{attachment.filename}</span>
        <button
          type="button"
          onClick={() => void handleSave()}
          className="rounded-md p-1 hover:bg-muted hover:text-foreground"
          title="下载"
        >
          <Download size={13} />
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="group/img relative overflow-hidden rounded-xl border border-border/70 bg-muted/30">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={attachment.filename}
            onClick={() => setPreviewOpen(true)}
            className="block max-h-[220px] max-w-[280px] cursor-zoom-in object-cover"
          />
        ) : (
          <div className="flex h-[120px] w-[180px] items-center justify-center text-muted-foreground">
            <Loader2 size={16} className="animate-spin" />
          </div>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void handleSave();
          }}
          title={`下载 ${attachment.filename}`}
          className="absolute right-2 bottom-2 grid size-7 place-items-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover/img:opacity-100 hover:bg-black/75"
        >
          <Download size={13} />
        </button>
      </div>
      {previewOpen && dataUrl && (
        <ImagePreview
          images={[{ src: dataUrl, alt: attachment.filename }]}
          initialIndex={0}
          title={attachment.filename}
          labels={{
            close: '关闭预览',
            loadFailed: '无法加载图片预览',
          }}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </>
  );
}

function WorkmateMessageAttachments({
  roomId,
  attachments,
  align,
}: {
  roomId: string;
  attachments: WorkmateAttachment[];
  align: 'start' | 'end';
}) {
  const [savingId, setSavingId] = useState<string | null>(null);

  const handleDownload = async (att: WorkmateAttachment) => {
    setSavingId(att.id);
    try {
      const res = await window.motusSeed.workmateSaveAttachment(roomId, att.id, att.filename);
      if (res.saved) toast.success(`已保存「${att.filename}」`);
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div
      className={`flex max-w-[86%] flex-wrap gap-2 ${
        align === 'end' ? 'justify-end' : 'justify-start'
      }`}
    >
      {attachments.map((att) =>
        att.kind === 'image' ? (
          <WorkmateImageAttachment key={att.id} roomId={roomId} attachment={att} />
        ) : (
          <div
            key={att.id}
            className="inline-flex max-w-[260px] items-center gap-2.5 rounded-xl border border-border/75 bg-card px-3 py-2 text-[12.5px] text-foreground shadow-2xs"
          >
            <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted/70 text-muted-foreground">
              <FileText size={15} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={att.filename}>
                {att.filename}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {formatFileSize(att.size_bytes)}
              </div>
            </div>
            <button
              type="button"
              disabled={savingId === att.id}
              onClick={() => void handleDownload(att)}
              title={`下载 ${att.filename}`}
              className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45"
            >
              {savingId === att.id ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Download size={13.5} />
              )}
            </button>
          </div>
        ),
      )}
    </div>
  );
}
