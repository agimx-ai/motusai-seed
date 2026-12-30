import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  CopyPlus,
  Eye,
  Globe,
  KeyRound,
  LayoutGrid,
  LayoutTemplate,
  Loader2,
  Lock,
  MessagesSquare,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  Badge,
  Button,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import type { WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import type { WorkbenchWebSnapshotPayload } from '../../../shared/workbench';
import type { WorkbenchAppTemplateStatus } from '../../../shared/workbench-templates';
import type { WorkbenchCloudProviderInfo } from '../../../shared/contracts';
import type {
  WorkbenchWorkmateGovernance,
  WorkmateInteractionMode,
  WorkmateInternalScope,
  WorkmatePublishMode,
  WorkmateShareCard,
} from '../../../shared/workmate-contracts';
import { LiquidGlassPopover, LiquidGlassSection } from '../../components/LiquidGlass';
import { copyTextToClipboard } from '../../lib/clipboard';
import { userFacingErrorMessage } from '../../lib/errors';
import { pluginSidebar } from '../plugins/plugin-sidebar';
import { WorkbenchScopePicker, type OrgDirectory } from './WorkbenchScopePicker';
import { WorkbenchTemplatePublishSubView } from './WorkbenchTemplatePublishSubView';
import { WorkbenchWorkmateGovernanceSubView } from './WorkbenchWorkmateGovernanceSubView';
import {
  isPublishedCloudWorkbench,
  workbenchSidebar,
  type WorkbenchPopoverAnchor,
} from './workbench-sidebar-store';

function getNotificationsSlotSignature(): string {
  return pluginSidebar
    .snapshot()
    .filter((entry) => entry.parent && 'host' in entry.parent && entry.parent.host === 'notifications')
    .map((entry) => `${entry.key}:${entry.badge ?? 0}:${entry.description ?? ''}`)
    .join('|');
}

function isCloudWorkbenchMissingError(message: string): boolean {
  return /workbench_not_found|目标工作台不存在|Workbench does not exist/i.test(message);
}

export type CloudWorkbenchSummary = {
  id: string;
  slug: string;
  title: string;
  description: string;
  owner_username: string;
  owner_display_name: string;
  data_space_id: string | null;
  head_seq: number;
  is_fork: boolean;
  upstream_title: string | null;
  ahead_count: number;
  behind_count: number;
  fork_count: number;
  share_count: number;
  data_record_count: number;
  workmate_mode?: WorkmatePublishMode;
  access?: {
    role: 'owner' | 'shared';
    permission: 'owner' | 'view_only' | 'allow_fork';
    data_access: 'read' | 'read_write';
  };
  updated_at: string;
};

type ShareRule = {
  id: string;
  target_type: 'user' | 'department' | 'org' | 'public';
  target_value: string;
  target_display_name?: string;
  target_username?: string;
  target_department?: string;
  permission: 'view_only' | 'allow_fork';
  data_access: 'read' | 'read_write';
};

type ScopeMode = 'private' | 'org' | 'custom';
type WebSnapshotAccessMode = 'public' | 'passcode';
type WebSnapshotExpiryPreset = '7' | '30' | 'never';
type WebDataAccess = 'read' | 'read_write';

type WebSnapshotSummary = {
  id: string;
  workbench_id: string;
  title: string;
  theme: 'light' | 'dark';
  size_bytes: number;
  access_mode: WebSnapshotAccessMode;
  passcode: string | null;
  expires_at: string | null;
  expired: boolean;
  created_at: string;
  share_path: string;
  share_url?: string;
};

const SNAPSHOT_PASSCODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateLocalSnapshotPasscode(length = 4): string {
  let out = '';
  const values = new Uint32Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(values);
    for (let i = 0; i < length; i += 1) {
      out += SNAPSHOT_PASSCODE_CHARS[values[i]! % SNAPSHOT_PASSCODE_CHARS.length];
    }
    return out;
  }
  for (let i = 0; i < length; i += 1) {
    out += SNAPSHOT_PASSCODE_CHARS[Math.floor(Math.random() * SNAPSHOT_PASSCODE_CHARS.length)];
  }
  return out;
}

function formatSnapshotTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type PublishChannelInfo = {
  id: string;
  name: string;
  icon_url?: string;
};

function isSafeChannelIconUrl(raw?: string): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return (
    /^data:image\/(svg\+xml|png|webp|jpeg)(;base64|;utf8)?,/i.test(trimmed) ||
    /^https?:\/\//i.test(trimmed)
  );
}

type ChannelVisibility = 'off' | 'org' | 'custom';

type ChannelPublication = {
  channel: string;
  visibility: ChannelVisibility;
  data_access: WebDataAccess;
  department_ids: string[];
  user_ids: string[];
  updated_at?: string | null;
};

type ScopePickerTarget =
  | { kind: 'share' }
  | { kind: 'workmate' }
  | { kind: 'template' }
  | { kind: 'channel'; channel: PublishChannelInfo };

function resolveUsernamesForScopeSelection(
  directory: OrgDirectory | null,
  selectedDepartments: readonly string[],
  selectedUserIds: readonly string[],
): string[] {
  if (!directory) return [];
  const deptSet = new Set(selectedDepartments);
  const userIdSet = new Set(selectedUserIds);
  const usernames = new Set<string>();

  // Expand selected departments to include all descendant departments
  const expandedDeptKeys = new Set<string>(deptSet);
  const byId = new Map<string, string>();
  const byParent = new Map<string, string[]>();
  for (const dept of directory.departments) {
    const key = dept.id?.trim() || dept.name;
    if (dept.id?.trim()) byId.set(dept.id.trim(), key);
    const parent = dept.parent_id?.trim();
    if (parent) {
      const list = byParent.get(parent) ?? [];
      list.push(key);
      byParent.set(parent, list);
    }
  }
  const queue = Array.from(deptSet);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const children = byParent.get(cur) ?? [];
    for (const child of children) {
      if (!expandedDeptKeys.has(child)) {
        expandedDeptKeys.add(child);
        queue.push(child);
      }
    }
  }

  for (const dept of directory.departments) {
    const key = dept.id?.trim() || dept.name;
    const deptMatched =
      expandedDeptKeys.has(key) ||
      expandedDeptKeys.has(dept.name) ||
      (dept.full_path ? expandedDeptKeys.has(dept.full_path) : false);
    for (const m of dept.members) {
      if (deptMatched || userIdSet.has(m.id)) {
        if (m.username?.trim()) usernames.add(m.username.trim().toLowerCase());
      }
    }
  }
  for (const m of directory.unassigned_members) {
    if (userIdSet.has(m.id) && m.username?.trim()) {
      usernames.add(m.username.trim().toLowerCase());
    }
  }
  return Array.from(usernames);
}

type WorkbenchCloudModalProps = {
  open: boolean;
  anchor?: WorkbenchPopoverAnchor | null;
  onClose: () => void;
  activeApp: WorkbenchManifestAppEntry | undefined;
  organizationName?: string | null;
  workmateEnabled?: boolean;
  canPublishOfficialTemplates?: boolean;
  pendingAdoptedUpstreamCommitId?: string | null;
  onCloudChanged: (openedAppId?: string) => Promise<void>;
  onAdoptedCommitPushed?: () => void;
  onCaptureWebSnapshot?: (
    appId: string,
  ) => Promise<{ payload: WorkbenchWebSnapshotPayload; theme: 'light' | 'dark' }>;
};

type SharePreset = 'preview_only' | 'collaborate' | 'collaborate_fork';
type CopyDataMode = 'isolated' | 'shared';

const SHARE_SELECT_TRIGGER_CLASS =
  'h-7 w-auto gap-1 rounded-lg border-transparent bg-transparent px-2 text-xs text-muted-foreground shadow-none hover:bg-black/[0.055] hover:text-foreground data-[state=open]:bg-black/[0.055] data-[state=open]:text-foreground dark:bg-transparent dark:hover:bg-white/[0.10] dark:data-[state=open]:bg-white/[0.10]';
const SHARE_SELECT_CONTENT_CLASS = 'w-max min-w-[var(--radix-select-trigger-width)] whitespace-nowrap';

const WORKBENCH_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORKBENCH_EMBEDDED_UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const WORKBENCH_PREFIX_ID_PATTERN = /^wb[-_][a-zA-Z0-9_-]{2,}$/i;
const OPEN_BY_LINK_ERROR_TOAST_ID = 'workbench-open-link-error';

function isValidWorkbenchId(candidate: string): boolean {
  return WORKBENCH_UUID_PATTERN.test(candidate) || WORKBENCH_PREFIX_ID_PATTERN.test(candidate);
}

/**
 * Extracts and validates a workbench identifier from a web share URL, client deep link,
 * UUID, or `wb-*` ID. Returns an empty string for invalid input such as `"1"`.
 */
export function parseWorkbenchIdFromInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const webMatch = trimmed.match(/https?:\/\/[^/\s]+\/w\/([^\s?#]+)/i);
  if (webMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(webMatch[1]);
      return isValidWorkbenchId(decoded) ? decoded : '';
    } catch {
      return '';
    }
  }

  const clientMatch = trimmed.match(/motusai-seed:\/\/workbench\/([^\s?#]+)/i);
  if (clientMatch?.[1]) {
    return isValidWorkbenchId(clientMatch[1]) ? clientMatch[1] : '';
  }

  const uuidMatch = trimmed.match(WORKBENCH_EMBEDDED_UUID_PATTERN);
  if (uuidMatch?.[0]) return uuidMatch[0];

  return WORKBENCH_PREFIX_ID_PATTERN.test(trimmed) ? trimmed : '';
}

function toSharePreset(permission: 'view_only' | 'allow_fork', dataAccess: 'read' | 'read_write'): SharePreset {
  if (permission === 'allow_fork') return 'collaborate_fork';
  return dataAccess === 'read_write' ? 'collaborate' : 'preview_only';
}

function fromSharePreset(preset: SharePreset): { permission: 'view_only' | 'allow_fork'; dataAccess: 'read' | 'read_write' } {
  if (preset === 'collaborate_fork') return { permission: 'allow_fork', dataAccess: 'read_write' };
  if (preset === 'collaborate') return { permission: 'view_only', dataAccess: 'read_write' };
  return { permission: 'view_only', dataAccess: 'read' };
}

function CopyWorkbenchMenuButton({
  label,
  size = 'xs',
  fullWidth = false,
  leadingIcon = false,
  loading = false,
  disabled = false,
  isolatedTitle,
  isolatedDesc,
  sharedTitle,
  sharedDesc,
  onSelectMode,
}: {
  label: string;
  size?: 'xs' | 'default';
  fullWidth?: boolean;
  leadingIcon?: boolean;
  loading?: boolean;
  disabled?: boolean;
  isolatedTitle: string;
  isolatedDesc: string;
  sharedTitle: string;
  sharedDesc: string;
  onSelectMode: (mode: CopyDataMode) => void;
}) {
  return (
    <DropdownMenuRoot>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size={size}
          disabled={disabled || loading}
          aria-busy={loading || undefined}
          className={fullWidth ? 'w-full' : 'shrink-0'}
        >
          {leadingIcon &&
            (loading ? (
              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            ) : (
              <CopyPlus size={13} />
            ))}
          <span>{label}</span>
          {!leadingIcon && loading ? (
            <Loader2 size={12} className="animate-spin" aria-hidden="true" />
          ) : (
            <ChevronDown size={12} className="opacity-75" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="z-[60] w-[264px] p-1">
        <DropdownMenuItem
          onSelect={() => onSelectMode('isolated')}
          className="items-start py-2 [&>span]:whitespace-normal [&>span]:overflow-visible"
        >
          <div className="space-y-0.5">
            <div className="text-[12px] font-medium leading-4 text-foreground">{isolatedTitle}</div>
            <div className="text-[11px] leading-snug text-muted-foreground">{isolatedDesc}</div>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => onSelectMode('shared')}
          className="items-start py-2 [&>span]:whitespace-normal [&>span]:overflow-visible"
        >
          <div className="space-y-0.5">
            <div className="text-[12px] font-medium leading-4 text-foreground">{sharedTitle}</div>
            <div className="text-[11px] leading-snug text-muted-foreground">{sharedDesc}</div>
          </div>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuRoot>
  );
}

const POPOVER_WIDTH = 344;
const PICKER_POPOVER_WIDTH = 540;

export function WorkbenchCloudModal({
  open,
  anchor,
  onClose,
  activeApp,
  organizationName,
  workmateEnabled = true,
  canPublishOfficialTemplates = false,
  pendingAdoptedUpstreamCommitId,
  onCloudChanged,
  onAdoptedCommitPushed,
  onCaptureWebSnapshot,
}: WorkbenchCloudModalProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [cloudAvailable, setCloudAvailable] = useState(true);
  const [cloudConnected, setCloudConnected] = useState(true);
  const [cloudProviders, setCloudProviders] = useState<WorkbenchCloudProviderInfo[]>([]);
  const [activeCloudProviderId, setActiveCloudProviderId] = useState<string | null>(null);
  const [detectedBoundProviderId, setDetectedBoundProviderId] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [unbinding, setUnbinding] = useState(false);
  const [cloudMissing, setCloudMissing] = useState(false);
  const [hasLocalChanges, setHasLocalChanges] = useState(false);
  const [localStatusChecked, setLocalStatusChecked] = useState(false);
  const [remoteHeadSeq, setRemoteHeadSeq] = useState<number | null>(null);
  const loadSeqRef = useRef(0);
  const workmatePolicySeqRef = useRef(0);
  const workmatePolicyQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const workmateCardRef = useRef<WorkmateShareCard | null>(null);
  const activeAppRef = useRef(activeApp);
  activeAppRef.current = activeApp;
  const detectedBoundRef = useRef(detectedBoundProviderId);
  detectedBoundRef.current = detectedBoundProviderId;
  const prevAppKeyRef = useRef('');
  const [showCommitInput, setShowCommitInput] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');

  const [shares, setShares] = useState<ShareRule[]>([]);
  const [scopeMode, setScopeMode] = useState<ScopeMode>('private');
  const [sharePreset, setSharePreset] = useState<SharePreset>('collaborate_fork');
  const [savingShare, setSavingShare] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<ScopePickerTarget | null>(null);
  const [directory, setDirectory] = useState<OrgDirectory | null>(null);
  const [loadingDirectory, setLoadingDirectory] = useState(false);

  const [publishChannels, setPublishChannels] = useState<PublishChannelInfo[]>([]);
  const [channelPubs, setChannelPubs] = useState<Record<string, ChannelPublication>>({});
  const [savingChannelId, setSavingChannelId] = useState<string | null>(null);

  const [webSnapshots, setWebSnapshots] = useState<WebSnapshotSummary[]>([]);
  const [webSnapshotsEnabled, setWebSnapshotsEnabled] = useState(true);
  const [snapshotAccessMode, setSnapshotAccessMode] = useState<'off' | WebSnapshotAccessMode>('off');
  const [snapshotPasscode, setSnapshotPasscode] = useState<string>(() => generateLocalSnapshotPasscode(4));
  const [snapshotExpiry, setSnapshotExpiry] = useState<WebSnapshotExpiryPreset>('7');
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [closingSnapshots, setClosingSnapshots] = useState(false);
  const [revokingSnapshotId, setRevokingSnapshotId] = useState<string | null>(null);
  const [copiedSnapshotId, setCopiedSnapshotId] = useState<string | null>(null);

  const [workmateMode, setWorkmateMode] = useState<WorkmatePublishMode>('off');
  const [workmateShareCard, setWorkmateShareCard] = useState<WorkmateShareCard | null>(null);
  const [workmateGovernance, setWorkmateGovernance] = useState<WorkbenchWorkmateGovernance | null>(null);
  const [loadingWorkmateGovernance, setLoadingWorkmateGovernance] = useState(false);
  const [workmateExternalSubViewOpen, setWorkmateExternalSubViewOpen] = useState(false);
  const [templateSubViewOpen, setTemplateSubViewOpen] = useState(false);
  const [templateStatus, setTemplateStatus] = useState<WorkbenchAppTemplateStatus | null>(null);
  const [loadingTemplateStatus, setLoadingTemplateStatus] = useState(false);
  const [templateAllOrg, setTemplateAllOrg] = useState(false);
  const [templateCustomDepartments, setTemplateCustomDepartments] = useState<string[]>([]);
  const [templateCustomUserIds, setTemplateCustomUserIds] = useState<string[]>([]);
  const [savingWorkmateMode, setSavingWorkmateMode] = useState(false);
  const [rotatingWorkmateCode, setRotatingWorkmateCode] = useState(false);

  const [webOrigin, setWebOrigin] = useState<string>('');
  const [sharedWithMe, setSharedWithMe] = useState<CloudWorkbenchSummary[]>([]);
  const [busyAction, setBusyAction] = useState<{
    workbenchId: string;
    kind: 'open' | 'fork';
  } | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'client' | 'workmate' | null>(null);
  const [pasteTarget, setPasteTarget] = useState('');
  const [openingByLink, setOpeningByLink] = useState(false);
  const anySharedActionBusy = openingByLink || busyAction !== null;

  const hasPublishedOrSharedBinding = Boolean(
    isPublishedCloudWorkbench(activeApp?.cloud) && !cloudMissing,
  );
  const orgMatchedProviderId = activeApp?.organizationId
    ? (cloudProviders.find((provider) => provider.organizationId === activeApp.organizationId)
        ?.pluginId ?? null)
    : null;
  const boundProviderId =
    activeApp?.cloud?.providerPluginId ?? detectedBoundProviderId ?? orgMatchedProviderId;
  const isBoundPublishView = Boolean(
    activeApp &&
      boundProviderId &&
      (hasPublishedOrSharedBinding ||
        Boolean(activeApp.organizationId) ||
        Boolean(activeApp.cloud?.providerPluginId)),
  );
  const displayedProviderId = isBoundPublishView ? boundProviderId : activeCloudProviderId;
  const displayedCloudProvider =
    cloudProviders.find((provider) => provider.pluginId === displayedProviderId) ??
    cloudProviders[0] ??
    null;
  const activeCloudProviderName = displayedCloudProvider?.displayName || 'MotusAI Seed Edge';

  const showPublishUpdateStrip = Boolean(pendingAdoptedUpstreamCommitId) || hasLocalChanges;

  const presetLabels: Record<SharePreset, string> = {
    preview_only: t('workbench.cloud.presetViewOnly', '仅查看'),
    collaborate: t('workbench.cloud.presetCollaborate', '可协作'),
    collaborate_fork: t('workbench.cloud.presetCollaborateCopy', '协作并允许复制'),
  };

  const formatSharePresetLabel = (permission?: string, dataAccess?: string): string => {
    if (permission === 'allow_fork') return presetLabels.collaborate_fork;
    if (dataAccess === 'read_write') return presetLabels.collaborate;
    return presetLabels.preview_only;
  };

  const loadCloudState = useCallback(async (options?: {
    silent?: boolean;
    workbenchId?: string;
    forceOwner?: boolean;
  }) => {
    const reqSeq = ++loadSeqRef.current;
    const currentApp = activeAppRef.current;
    const isPublishMode = Boolean(currentApp);
    const targetWorkbenchId = options?.workbenchId ?? currentApp?.cloud?.workbenchId;
    const isTargetOwner = Boolean(
      currentApp && targetWorkbenchId && (options?.forceOwner || currentApp.cloud?.role === 'owner'),
    );
    const hasActiveBinding = Boolean(
      currentApp &&
        targetWorkbenchId &&
        (Boolean(options?.workbenchId) || isPublishedCloudWorkbench(currentApp.cloud)),
    );
    const silent = options?.silent === true;
    if (!silent) setLoading(true);
    try {
      const avail = await window.motusSeed.workbenchCall<{
        available: boolean;
        activeProviderPluginId?: string | null;
        providers?: WorkbenchCloudProviderInfo[];
      }>({
        type: 'cloud.available',
      });
      if (reqSeq !== loadSeqRef.current) return;
      const nextProviders = Array.isArray(avail?.providers) ? avail.providers : [];
      setCloudProviders(nextProviders);
      const selectedActiveProviderId =
        avail?.activeProviderPluginId ??
        nextProviders[0]?.pluginId ??
        null;
      setActiveCloudProviderId(selectedActiveProviderId);
      setCloudAvailable(Boolean(avail?.available));
      if (!avail?.available) return;

      const orgMatchedInNext = currentApp?.organizationId
        ? (nextProviders.find((p) => p.organizationId === currentApp.organizationId)?.pluginId ?? null)
        : null;
      const knownBoundProviderId =
        currentApp?.cloud?.providerPluginId ?? detectedBoundRef.current ?? orgMatchedInNext ?? null;
      const shouldUseBoundProvider =
        isPublishMode &&
        Boolean(knownBoundProviderId) &&
        (hasActiveBinding ||
          Boolean(currentApp?.organizationId) ||
          Boolean(currentApp?.cloud?.providerPluginId)) &&
        (nextProviders.length === 0 ||
          nextProviders.some((p) => p.pluginId === knownBoundProviderId));
      let targetProviderId = shouldUseBoundProvider
        ? knownBoundProviderId
        : selectedActiveProviderId;

      const listWithChannels = async (providerId: string | null) => {
        const providerArg = providerId ? { providerPluginId: providerId } : {};
        return await Promise.all([
          window.motusSeed.workbenchCall<{
            owned: CloudWorkbenchSummary[];
            shared_with_me: CloudWorkbenchSummary[];
            web_origin?: string;
          }>({ type: 'cloud.list', ...providerArg }),
          window.motusSeed
            .workbenchCall<{ channels?: PublishChannelInfo[] }>({
              type: 'cloud.publish_channels',
              ...providerArg,
            })
            .catch(() => ({ channels: [] as PublishChannelInfo[] })),
        ]);
      };

      let [listRes, channelsRes] = await listWithChannels(targetProviderId);
      if (reqSeq !== loadSeqRef.current) return;

      let ownedList = Array.isArray(listRes?.owned) ? listRes.owned : [];
      let sharedList = Array.isArray(listRes?.shared_with_me) ? listRes.shared_with_me : [];

      if (
        isPublishMode &&
        hasActiveBinding &&
        currentApp &&
        targetWorkbenchId &&
        !currentApp.cloud?.providerPluginId &&
        nextProviders.length > 1
      ) {
        const matchedInitial = isTargetOwner
          ? ownedList.some((w) => w.id === targetWorkbenchId)
          : sharedList.some((w) => w.id === targetWorkbenchId);
        if (!matchedInitial) {
          for (const candidate of nextProviders) {
            if (candidate.pluginId === targetProviderId) continue;
            try {
              const candListRes = await window.motusSeed.workbenchCall<{
                owned: CloudWorkbenchSummary[];
                shared_with_me: CloudWorkbenchSummary[];
                web_origin?: string;
              }>({ type: 'cloud.list', providerPluginId: candidate.pluginId });
              if (reqSeq !== loadSeqRef.current) return;
              const candOwned = Array.isArray(candListRes?.owned) ? candListRes.owned : [];
              const candShared = Array.isArray(candListRes?.shared_with_me)
                ? candListRes.shared_with_me
                : [];
              const found = isTargetOwner
                ? candOwned.some((w) => w.id === targetWorkbenchId)
                : candShared.some((w) => w.id === targetWorkbenchId);
              if (found) {
                targetProviderId = candidate.pluginId;
                detectedBoundRef.current = candidate.pluginId;
                setDetectedBoundProviderId(candidate.pluginId);
                listRes = candListRes;
                ownedList = candOwned;
                sharedList = candShared;
                channelsRes = await window.motusSeed
                  .workbenchCall<{ channels?: PublishChannelInfo[] }>({
                    type: 'cloud.publish_channels',
                    providerPluginId: candidate.pluginId,
                  })
                  .catch(() => ({ channels: [] as PublishChannelInfo[] }));
                if (reqSeq !== loadSeqRef.current) return;
                void window.motusSeed
                  .workbenchCall({
                    type: 'cloud.bind_provider',
                    appId: currentApp.id,
                    providerPluginId: candidate.pluginId,
                  })
                  .catch(() => undefined);
                break;
              }
            } catch {
              // Ignore disconnected/unavailable fallback provider while probing
            }
          }
        } else if (targetProviderId && !detectedBoundRef.current) {
          detectedBoundRef.current = targetProviderId;
          setDetectedBoundProviderId(targetProviderId);
          void window.motusSeed
            .workbenchCall({
              type: 'cloud.bind_provider',
              appId: currentApp.id,
              providerPluginId: targetProviderId,
            })
            .catch(() => undefined);
        }
      }

      setPublishChannels(Array.isArray(channelsRes?.channels) ? channelsRes.channels : []);
      setCloudConnected(true);
      if (typeof listRes?.web_origin === 'string' && listRes.web_origin.trim()) {
        setWebOrigin(listRes.web_origin.trim().replace(/\/+$/, ''));
      }
      setSharedWithMe(sharedList);

      if (isTargetOwner && currentApp && targetWorkbenchId) {
        const currentOwned = ownedList.find((w) => w.id === targetWorkbenchId);
        if (!currentOwned) {
          setCloudMissing(true);
          setShares([]);
          setHasLocalChanges(false);
          setLocalStatusChecked(false);
          setRemoteHeadSeq(null);
          setScopeMode('private');
          setWebSnapshots([]);
          setWebSnapshotsEnabled(true);
          setSnapshotAccessMode('off');
          setWorkmateMode('off');
          setWorkmateShareCard(null);
          setWorkmateGovernance(null);
          workmateCardRef.current = null;
          setLoadingWorkmateGovernance(false);
          workbenchSidebar.setAppCloudDirty(currentApp.id, false);
          return;
        }
        setCloudMissing(false);
        const derivedWorkmateMode: WorkmatePublishMode =
          currentOwned.workmate_mode === 'org' || currentOwned.workmate_mode === 'cross_org'
            ? currentOwned.workmate_mode
            : 'off';
        setWorkmateMode(derivedWorkmateMode);
        if (typeof window.motusSeed.workmateGetGovernance === 'function') {
          setLoadingWorkmateGovernance(true);
          void window.motusSeed
            .workmateGetGovernance({ workbenchId: targetWorkbenchId })
            .then((gov) => {
              if (
                reqSeq !== loadSeqRef.current ||
                activeAppRef.current?.cloud?.workbenchId !== targetWorkbenchId
              ) {
                return;
              }
              setWorkmateGovernance(gov);
              if (gov.share_card) {
                workmateCardRef.current = gov.share_card;
                setWorkmateShareCard(gov.share_card);
                const syncedMode: WorkmatePublishMode = !gov.share_card.active
                  ? 'off'
                  : gov.share_card.external_enabled
                    ? 'cross_org'
                    : 'org';
                setWorkmateMode(syncedMode);
              } else if (derivedWorkmateMode !== 'off' && typeof window.motusSeed.workmateUpsertShareCard === 'function') {
                const copilotIcon =
                  workbenchSidebar.snapshot().copilotConfigsByAppId[currentApp.id]?.icon?.trim();
                const resolvedWorkbenchIcon =
                  copilotIcon ||
                  (currentApp.icon && currentApp.icon !== 'layout-grid' ? currentApp.icon : null);
                void window.motusSeed
                  .workmateUpsertShareCard({
                    workbenchId: targetWorkbenchId,
                    workbenchTitle: currentOwned.title || currentApp.name,
                    workbenchIcon: resolvedWorkbenchIcon,
                    scope: derivedWorkmateMode,
                  })
                  .then((card) => {
                    if (
                      reqSeq === loadSeqRef.current &&
                      activeAppRef.current?.cloud?.workbenchId === targetWorkbenchId
                    ) {
                      workmateCardRef.current = card;
                      setWorkmateShareCard(card);
                      setWorkmateGovernance((prev) => (prev ? { ...prev, share_card: card } : prev));
                    }
                  })
                  .catch(() => undefined);
              } else {
                workmateCardRef.current = null;
                setWorkmateShareCard(null);
              }
            })
            .catch(() => {
              if (
                reqSeq !== loadSeqRef.current ||
                activeAppRef.current?.cloud?.workbenchId !== targetWorkbenchId
              ) {
                return;
              }
              setWorkmateGovernance(null);
              if (derivedWorkmateMode === 'off') {
                workmateCardRef.current = null;
                setWorkmateShareCard(null);
              }
            })
            .finally(() => {
              if (
                reqSeq === loadSeqRef.current &&
                activeAppRef.current?.cloud?.workbenchId === targetWorkbenchId
              ) {
                setLoadingWorkmateGovernance(false);
              }
            });
        } else {
          setWorkmateGovernance(null);
          if (derivedWorkmateMode === 'off') {
            workmateCardRef.current = null;
            setWorkmateShareCard(null);
          }
        }

        const [shareRes, localStatusRes, channelPubsRes, snapshotsRes] = await Promise.all([
          window.motusSeed.workbenchCall<{ shares: ShareRule[] }>({
            type: 'cloud.shares',
            appId: currentApp.id,
          }),
          window.motusSeed
            .workbenchCall<{ published?: boolean; hasLocalChanges?: boolean; headSeq?: number }>({
              type: 'cloud.local_status',
              appId: currentApp.id,
            })
            .catch(() => null),
          window.motusSeed
            .workbenchCall<{ publications?: ChannelPublication[] }>({
              type: 'cloud.channel_publications',
              appId: currentApp.id,
            })
            .catch(() => ({ publications: [] as ChannelPublication[] })),
          window.motusSeed
            .workbenchCall<{ enabled?: boolean; snapshots?: WebSnapshotSummary[] }>({
              type: 'cloud.list_web_snapshots',
              appId: currentApp.id,
            })
            .catch(() => ({ enabled: true, snapshots: [] as WebSnapshotSummary[] })),
        ]);
        if (reqSeq !== loadSeqRef.current) return;
        const loadedSnapshots = Array.isArray(snapshotsRes?.snapshots) ? snapshotsRes.snapshots : [];
        const loadedEnabled = snapshotsRes?.enabled !== false;
        setWebSnapshots(loadedSnapshots);
        setWebSnapshotsEnabled(loadedEnabled);
        setSnapshotAccessMode(
          loadedEnabled && loadedSnapshots.length > 0 ? loadedSnapshots[0]!.access_mode : 'off',
        );
        const pubMap: Record<string, ChannelPublication> = {};
        for (const pub of Array.isArray(channelPubsRes?.publications) ? channelPubsRes.publications : []) {
          if (pub?.channel) {
            pubMap[pub.channel] = pub;
          }
        }
        setChannelPubs(pubMap);
        const resolvedHeadSeq =
          typeof currentOwned.head_seq === 'number'
            ? currentOwned.head_seq
            : typeof localStatusRes?.headSeq === 'number'
              ? localStatusRes.headSeq
              : null;
        setRemoteHeadSeq(resolvedHeadSeq);
        if (localStatusRes && typeof localStatusRes.hasLocalChanges === 'boolean') {
          setHasLocalChanges(localStatusRes.hasLocalChanges);
          setLocalStatusChecked(true);
          workbenchSidebar.setAppCloudDirty(currentApp.id, localStatusRes.hasLocalChanges);
        } else {
          setHasLocalChanges(false);
          setLocalStatusChecked(false);
        }
        const rules = (Array.isArray(shareRes?.shares) ? shareRes.shares : []).filter(
          (r) => r.target_type !== 'public',
        );
        setShares(rules);
        const orgRule = rules.find((r) => r.target_type === 'org');
        const primary = orgRule ?? rules[0];
        if (!primary) {
          setScopeMode('private');
        } else if (orgRule) {
          setScopeMode('org');
          setSharePreset(toSharePreset(orgRule.permission, orgRule.data_access));
        } else {
          setScopeMode('custom');
          setSharePreset(toSharePreset(primary.permission, primary.data_access));
        }
      } else {
        setCloudMissing(false);
        setShares([]);
        setChannelPubs({});
        setHasLocalChanges(false);
        setLocalStatusChecked(false);
        setRemoteHeadSeq(null);
        setScopeMode('private');
        setWebSnapshots([]);
        setWebSnapshotsEnabled(true);
        setSnapshotAccessMode('off');
        setWorkmateMode('off');
        setWorkmateShareCard(null);
        setWorkmateGovernance(null);
        workmateCardRef.current = null;
        setLoadingWorkmateGovernance(false);
      }
    } catch (error) {
      if (reqSeq !== loadSeqRef.current) return;
      const msg = userFacingErrorMessage(error);
      if (/not connected|not_connected|尚未连接/i.test(msg)) {
        setCloudConnected(false);
      } else if (isTargetOwner && currentApp && isCloudWorkbenchMissingError(msg)) {
        setCloudMissing(true);
        setShares([]);
        setHasLocalChanges(false);
        setLocalStatusChecked(false);
        setRemoteHeadSeq(null);
        workbenchSidebar.setAppCloudDirty(currentApp.id, false);
      } else if (!silent) {
        toast.error(msg);
      }
    } finally {
      if (!silent && reqSeq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  const openScopePicker = useCallback(
    async (target: ScopePickerTarget = { kind: 'share' }) => {
      setPickerTarget(target);
      setLoadingDirectory(true);
      try {
        const res = await window.motusSeed.workbenchCall<OrgDirectory>({
          type: 'cloud.directory',
          ...(displayedProviderId ? { providerPluginId: displayedProviderId } : {}),
        });
        if (res && typeof res === 'object') {
          setDirectory(res);
        }
      } catch (error) {
        toast.error(userFacingErrorMessage(error));
      } finally {
        setLoadingDirectory(false);
      }
    },
    [displayedProviderId],
  );

  const prefetchedDirectoryKeyRef = useRef('');

  useEffect(() => {
    if (!open) {
      prefetchedDirectoryKeyRef.current = '';
      setDirectory(null);
      return;
    }
    if (!cloudAvailable || !cloudConnected || loadingDirectory) return;
    const needsDeptLabel = shares.some(
      (s) => s.target_type === 'department' && !s.target_display_name,
    );
    if (!needsDeptLabel) return;
    const key = displayedProviderId ?? 'default';
    if (prefetchedDirectoryKeyRef.current === key) return;
    prefetchedDirectoryKeyRef.current = key;
    let cancelled = false;
    void window.motusSeed
      .workbenchCall<OrgDirectory>({
        type: 'cloud.directory',
        ...(displayedProviderId ? { providerPluginId: displayedProviderId } : {}),
      })
      .then((res) => {
        if (!cancelled && res && typeof res === 'object') {
          setDirectory(res);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, cloudAvailable, cloudConnected, directory, loadingDirectory, shares, displayedProviderId]);

  const departmentLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const dept of directory?.departments ?? []) {
      if (dept.id) map.set(dept.id, dept.name);
      map.set(dept.name, dept.name);
    }
    return map;
  }, [directory]);

  const lastNotificationsSigRef = useRef('');

  const activeAppKey = `${activeApp?.id ?? ''}:${activeApp?.cloud?.workbenchId ?? ''}:${activeApp?.cloud?.role ?? ''}:${activeApp?.organizationId ?? ''}`;

  useEffect(() => {
    if (!open) {
      loadSeqRef.current += 1;
      workmatePolicySeqRef.current += 1;
      prevAppKeyRef.current = '';
      detectedBoundRef.current = null;
      setDetectedBoundProviderId(null);
      setShowCommitInput(false);
      setPickerTarget(null);
      setWorkmateExternalSubViewOpen(false);
      setWorkmateMode('off');
      setWorkmateShareCard(null);
      setWorkmateGovernance(null);
      workmateCardRef.current = null;
      setLoadingWorkmateGovernance(false);
      setSavingWorkmateMode(false);
      return;
    }
    if (prevAppKeyRef.current === activeAppKey) {
      return;
    }
    prevAppKeyRef.current = activeAppKey;
    workmatePolicySeqRef.current += 1;
    detectedBoundRef.current = null;
    setDetectedBoundProviderId(null);
    setShowCommitInput(false);
    setPickerTarget(null);
    setWorkmateExternalSubViewOpen(false);
    setWorkmateMode('off');
    setWorkmateShareCard(null);
    setWorkmateGovernance(null);
    workmateCardRef.current = null;
    setLoadingWorkmateGovernance(false);
    setSavingWorkmateMode(false);
    setChannelPubs({});
    setHasLocalChanges(
      Boolean(
        isPublishedCloudWorkbench(activeAppRef.current?.cloud) &&
          activeAppRef.current?.cloud?.role === 'owner' &&
          workbenchSidebar.snapshot().cloudDirtyAppIds.includes(activeAppRef.current.id),
      ),
    );
    setCloudMissing(false);
    setLocalStatusChecked(false);
    setRemoteHeadSeq(null);
    lastNotificationsSigRef.current = getNotificationsSlotSignature();
    void loadCloudState();
  }, [open, activeAppKey, loadCloudState]);

  useEffect(() => {
    if (!open) return;
    lastNotificationsSigRef.current = getNotificationsSlotSignature();
    return pluginSidebar.subscribe(() => {
      const nextSig = getNotificationsSlotSignature();
      if (nextSig === lastNotificationsSigRef.current) return;
      lastNotificationsSigRef.current = nextSig;
      void loadCloudState({ silent: true });
    });
  }, [open, loadCloudState]);

  const refreshTemplateStatus = useCallback(async (targetAppId?: string) => {
    const id = targetAppId ?? activeAppRef.current?.id;
    if (!id || typeof window.motusSeed?.workbenchTemplateCall !== 'function') {
      setTemplateStatus(null);
      return;
    }
    setLoadingTemplateStatus(true);
    try {
      const next = await window.motusSeed.workbenchTemplateCall<WorkbenchAppTemplateStatus>({
        kind: 'app_status',
        appId: id,
      });
      if (activeAppRef.current?.id !== id) return;
      setTemplateStatus(next);
      setTemplateAllOrg(next.edgeTemplate?.visibility === 'org');
      setTemplateCustomDepartments(next.edgeTemplate?.departmentIds ?? []);
      setTemplateCustomUserIds(next.edgeTemplate?.userIds ?? []);
    } catch {
      if (activeAppRef.current?.id === id) {
        setTemplateStatus(null);
      }
    } finally {
      if (activeAppRef.current?.id === id) {
        setLoadingTemplateStatus(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open || !activeApp) {
      setTemplateSubViewOpen(false);
      setTemplateStatus(null);
      return;
    }
    void refreshTemplateStatus(activeApp.id);
  }, [open, activeAppKey, refreshTemplateStatus]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (
        (event.target instanceof Element &&
          event.target.closest(
            '[data-radix-popper-content-wrapper], [role="listbox"], [role="menu"], [data-slot="select-content"], [data-slot="dropdown-menu-content"]',
          )) ||
        document.querySelector(
          '[data-slot="select-content"][data-state="open"], [data-slot="dropdown-menu-content"][data-state="open"]',
        )
      ) {
        return;
      }
      if (pickerTarget !== null) {
        event.preventDefault();
        setPickerTarget(null);
      } else if (templateSubViewOpen) {
        event.preventDefault();
        setTemplateSubViewOpen(false);
      } else if (workmateExternalSubViewOpen) {
        event.preventDefault();
        setWorkmateExternalSubViewOpen(false);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, pickerTarget, templateSubViewOpen, workmateExternalSubViewOpen, onClose]);

  const buildClientShareLink = (workbenchId: string): string => `motusai-seed://workbench/${workbenchId}`;

  const resolveSnapshotUrl = (snap: WebSnapshotSummary): string => {
    if (snap.share_url?.trim()) return snap.share_url.trim();
    const base = webOrigin.replace(/\/+$/, '');
    if (base && /^https?:\/\//i.test(base)) {
      return `${base}${snap.share_path || `/s/${encodeURIComponent(snap.id)}`}`;
    }
    return '';
  };

  const formatSnapshotExpiryLabel = (snap: WebSnapshotSummary): string => {
    if (snap.expired) return t('workbench.cloud.snapshotExpired', '已过期');
    if (!snap.expires_at) return t('workbench.cloud.snapshotExpiryNever', '永久');
    const diffMs = Date.parse(snap.expires_at) - Date.now();
    if (!Number.isFinite(diffMs) || diffMs <= 0) {
      return t('workbench.cloud.snapshotExpired', '已过期');
    }
    const days = Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
    return t('workbench.cloud.snapshotExpiresInDays', {
      count: days,
      defaultValue: `${days}天后过期`,
    });
  };

  const handleCopyClientLink = async () => {
    if (!activeApp?.cloud?.workbenchId) return;
    const link = buildClientShareLink(activeApp.cloud.workbenchId);
    try {
      await copyTextToClipboard(link);
      setCopiedTarget('client');
      toast.success(t('workbench.cloud.toastCopiedClientLink', '已复制客户端链接'));
      setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      toast.error(t('workbench.cloud.toastCopyFailed', '写入剪贴板失败'));
    }
  };

  const handleCopySnapshot = async (snap: WebSnapshotSummary, notify = true) => {
    const url = resolveSnapshotUrl(snap);
    if (!url) {
      if (notify) {
        toast.error(t('workbench.cloud.toastWebUrlNotReady', '网页链接尚未就绪，请点击刷新重试'));
      }
      return;
    }
    const copyText =
      snap.access_mode === 'passcode' && snap.passcode
        ? t('workbench.cloud.snapshotShareCopyWithCode', {
            title: snap.title,
            url,
            passcode: snap.passcode,
            defaultValue: `${snap.title}\n${url}\n访问码：${snap.passcode}`,
          })
        : url;
    try {
      await copyTextToClipboard(copyText);
      setCopiedSnapshotId(snap.id);
      if (notify) {
        toast.success(
          snap.access_mode === 'passcode' && snap.passcode
            ? t('workbench.cloud.toastCopiedSnapshotWithCode', '已复制快照链接和访问码')
            : t('workbench.cloud.toastCopiedSnapshotLink', '已复制快照链接，无需登录即可打开'),
        );
      }
      setTimeout(() => {
        setCopiedSnapshotId((current) => (current === snap.id ? null : current));
      }, 1800);
    } catch {
      if (notify) {
        toast.error(t('workbench.cloud.toastCopyFailed', '写入剪贴板失败'));
      }
    }
  };

  const handleCreateWebSnapshot = async () => {
    if (!activeApp?.cloud || snapshotAccessMode === 'off') return;
    if (!onCaptureWebSnapshot) {
      toast.error(t('workbench.cloud.snapshotFrameNotReady', '当前工作台页面尚未就绪，请先打开页面后重试'));
      return;
    }
    const normalizedPasscode = snapshotPasscode.trim().toUpperCase();
    if (snapshotAccessMode === 'passcode' && !/^[A-Z0-9]{4,16}$/.test(normalizedPasscode)) {
      toast.error(t('workbench.cloud.snapshotPasscodeInvalid', '访问码需为 4 到 16 位字母或数字'));
      return;
    }
    setCreatingSnapshot(true);
    try {
      const captured = await onCaptureWebSnapshot(activeApp.id);
      const expiresInDays =
        snapshotExpiry === '7' ? 7 : snapshotExpiry === '30' ? 30 : null;
      const res = await window.motusSeed.workbenchCall<{ snapshot: WebSnapshotSummary }>({
        type: 'cloud.create_web_snapshot',
        appId: activeApp.id,
        payload: captured.payload,
        title: activeApp.name,
        theme: captured.theme,
        accessMode: snapshotAccessMode,
        ...(snapshotAccessMode === 'passcode' ? { passcode: normalizedPasscode } : {}),
        expiresInDays,
      });
      const created = res?.snapshot;
      if (created) {
        setWebSnapshotsEnabled(true);
        setWebSnapshots((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
        await handleCopySnapshot(created, false);
        toast.success(
          created.access_mode === 'passcode' && created.passcode
            ? t('workbench.cloud.toastSnapshotCreatedWithCode', {
                passcode: created.passcode,
                defaultValue: `已生成快照并复制链接（访问码：${created.passcode}）`,
              })
            : t('workbench.cloud.toastSnapshotCreatedPublic', '已生成公开快照并复制链接'),
        );
      }
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleRevokeWebSnapshot = async (snapshotId: string) => {
    if (!activeApp?.cloud) return;
    setRevokingSnapshotId(snapshotId);
    try {
      await window.motusSeed.workbenchCall({
        type: 'cloud.revoke_web_snapshot',
        appId: activeApp.id,
        snapshotId,
      });
      setWebSnapshots((prev) => prev.filter((item) => item.id !== snapshotId));
      toast.success(t('workbench.cloud.toastSnapshotRevoked', '已撤销该快照链接'));
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setRevokingSnapshotId((current) => (current === snapshotId ? null : current));
    }
  };

  const handleCloseWebSnapshots = async () => {
    if (!activeApp?.cloud) return;
    if (webSnapshots.length === 0 && webSnapshotsEnabled) {
      setSnapshotAccessMode('off');
      return;
    }
    setClosingSnapshots(true);
    try {
      await window.motusSeed.workbenchCall({
        type: 'cloud.set_web_snapshots_enabled',
        appId: activeApp.id,
        enabled: false,
      });
      setWebSnapshotsEnabled(false);
      setSnapshotAccessMode('off');
      toast.success(t('workbench.cloud.toastWebSnapshotsClosed', '已关闭网页快照，历史快照已保留'));
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setClosingSnapshots(false);
    }
  };

  const handleResumeWebSnapshots = async (nextMode: WebSnapshotAccessMode) => {
    if (!activeApp?.cloud) return;
    setSnapshotAccessMode(nextMode);
    if (nextMode === 'passcode' && !snapshotPasscode.trim()) {
      setSnapshotPasscode(generateLocalSnapshotPasscode(4));
    }
    if (!webSnapshotsEnabled && webSnapshots.length > 0) {
      setClosingSnapshots(true);
      try {
        await window.motusSeed.workbenchCall({
          type: 'cloud.set_web_snapshots_enabled',
          appId: activeApp.id,
          enabled: true,
        });
        setWebSnapshotsEnabled(true);
        toast.success(t('workbench.cloud.toastWebSnapshotsResumed', '已重新开启网页快照'));
      } catch (error) {
        setSnapshotAccessMode('off');
        toast.error(userFacingErrorMessage(error));
      } finally {
        setClosingSnapshots(false);
      }
    }
  };

  const handlePublishOrPush = async (options?: { recreate?: boolean }) => {
    if (!activeApp) return;
    setPublishing(true);
    const targetPublishProviderId = displayedProviderId;
    try {
      const res = await window.motusSeed.workbenchCall<{
        mode: 'created' | 'committed';
        notified_forks?: number;
        cloud?: { workbenchId?: string; headSeq?: number; providerPluginId?: string };
      }>({
        type: 'cloud.publish',
        appId: activeApp.id,
        ...(targetPublishProviderId ? { providerPluginId: targetPublishProviderId } : {}),
        commitMessage:
          commitMessage.trim() ||
          (pendingAdoptedUpstreamCommitId
            ? t('workbench.cloud.defaultMergeNote', '合并原工作台更新并发布')
            : undefined),
        ...(pendingAdoptedUpstreamCommitId
          ? { adoptedUpstreamCommitId: pendingAdoptedUpstreamCommitId }
          : {}),
        ...(options?.recreate ? { recreate: true } : {}),
      });
      const persistedProviderId = res?.cloud?.providerPluginId ?? targetPublishProviderId ?? null;
      if (persistedProviderId) {
        detectedBoundRef.current = persistedProviderId;
        setDetectedBoundProviderId(persistedProviderId);
      }
      setCommitMessage('');
      setShowCommitInput(false);
      setCloudMissing(false);
      setHasLocalChanges(false);
      setLocalStatusChecked(true);
      if (typeof res?.cloud?.headSeq === 'number') {
        setRemoteHeadSeq(res.cloud.headSeq);
      }
      workbenchSidebar.setAppCloudDirty(activeApp.id, false);
      if (pendingAdoptedUpstreamCommitId) onAdoptedCommitPushed?.();
      toast.success(
        res.mode === 'created'
          ? t('workbench.cloud.toastPublished', {
              name: activeApp.name,
              defaultValue: `已发布「${activeApp.name}」到企业云端`,
            })
          : res.notified_forks && res.notified_forks > 0
            ? t('workbench.cloud.toastUpdatedWithCopies', {
                count: res.notified_forks,
                defaultValue: `已发布更新，并提醒 ${res.notified_forks} 个基于此复制的工作台`,
              })
            : t('workbench.cloud.toastUpdated', '已同步最新版本到云端'),
      );
      await onCloudChanged();
      await loadCloudState({
        workbenchId: res?.cloud?.workbenchId,
        forceOwner: true,
      });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setPublishing(false);
    }
  };

  const handleUnbindCloud = async () => {
    if (!activeApp) return;
    setUnbinding(true);
    try {
      await window.motusSeed.workbenchCall({ type: 'cloud.unbind', appId: activeApp.id });
      detectedBoundRef.current = null;
      setDetectedBoundProviderId(null);
      setCloudMissing(false);
      setHasLocalChanges(false);
      setLocalStatusChecked(false);
      setRemoteHeadSeq(null);
      workbenchSidebar.setAppCloudDirty(activeApp.id, false);
      toast.success(
        t('workbench.cloud.toastUnbound', '已解除旧的云端关联，本地工作台已保留'),
      );
      await onCloudChanged();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setUnbinding(false);
    }
  };

  const applyShareChange = async (next: {
    scope: ScopeMode;
    preset: SharePreset;
  }) => {
    if (!activeApp?.cloud) return;
    setSavingShare(true);
    try {
      const mapped = fromSharePreset(next.preset);
      let targets: Array<{ targetType: 'org' | 'department' | 'user'; targetValue: string }> = [];
      if (next.scope === 'org') {
        targets = [{ targetType: 'org', targetValue: '*' }];
      } else if (next.scope === 'custom') {
        targets = shares
          .filter((s): s is ShareRule & { target_type: 'department' | 'user' } =>
            s.target_type === 'department' || s.target_type === 'user',
          )
          .map((s) => ({ targetType: s.target_type, targetValue: s.target_value }));
      }
      await window.motusSeed.workbenchCall({
        type: 'cloud.sync_shares',
        appId: activeApp.id,
        targets,
        permission: mapped.permission,
        dataAccess: mapped.dataAccess,
      });
      toast.success(
        next.scope === 'private'
          ? t('workbench.cloud.toastSetPrivate', '已设为仅自己可访问')
          : t('workbench.cloud.toastShareUpdated', '团队协作权限已更新'),
      );
      await loadCloudState();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setSavingShare(false);
    }
  };

  const applyCustomSelection = async (selection: { departments: string[]; userIds: string[] }) => {
    if (!activeApp?.cloud) return;
    setSavingShare(true);
    try {
      const mapped = fromSharePreset(sharePreset);
      const targets: Array<{ targetType: 'org' | 'department' | 'user'; targetValue: string }> = [
        ...selection.departments.map((d) => ({ targetType: 'department' as const, targetValue: d })),
        ...selection.userIds.map((id) => ({ targetType: 'user' as const, targetValue: id })),
      ];
      await window.motusSeed.workbenchCall({
        type: 'cloud.sync_shares',
        appId: activeApp.id,
        targets,
        permission: mapped.permission,
        dataAccess: mapped.dataAccess,
      });
      setPickerTarget(null);
      toast.success(
        targets.length > 0
          ? t('workbench.cloud.toastScopeUpdated', {
              count: targets.length,
              defaultValue: `已更新指定范围（${targets.length} 项）`,
            })
          : t('workbench.cloud.toastScopeCleared', '未选择任何成员或部门，已恢复为仅自己可见'),
      );
      await loadCloudState();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setSavingShare(false);
    }
  };

  const refreshWorkmateGovernance = useCallback(async () => {
    const workbenchId = activeApp?.cloud?.workbenchId;
    if (!workbenchId || typeof window.motusSeed.workmateGetGovernance !== 'function') return;
    const reqSeq = loadSeqRef.current;
    setLoadingWorkmateGovernance(true);
    try {
      const gov = await window.motusSeed.workmateGetGovernance({ workbenchId });
      if (
        reqSeq !== loadSeqRef.current ||
        activeAppRef.current?.cloud?.workbenchId !== workbenchId
      ) {
        return;
      }
      setWorkmateGovernance(gov);
      workmateCardRef.current = gov.share_card;
      setWorkmateShareCard(gov.share_card);
      const syncedMode: WorkmatePublishMode = !gov.share_card?.active
        ? 'off'
        : gov.share_card.external_enabled
          ? 'cross_org'
          : 'org';
      setWorkmateMode(syncedMode);
    } catch {
      // Ignore refresh errors
    } finally {
      if (
        reqSeq === loadSeqRef.current &&
        activeAppRef.current?.cloud?.workbenchId === workbenchId
      ) {
        setLoadingWorkmateGovernance(false);
      }
    }
  }, [activeApp?.cloud?.workbenchId]);

  const activeCloudWorkbenchId = activeApp?.cloud?.workbenchId ?? null;
  const candidateWorkmateCard = workmateGovernance?.share_card ?? workmateShareCard;
  workmateCardRef.current =
    candidateWorkmateCard &&
    activeCloudWorkbenchId &&
    candidateWorkmateCard.workbench_id === activeCloudWorkbenchId
      ? candidateWorkmateCard
      : null;

  const applyWorkmatePolicyChange = async (patch: {
    internalScope?: WorkmateInternalScope;
    interactionMode?: WorkmateInteractionMode;
    externalEnabled?: boolean;
    externalInteractionMode?: WorkmateInteractionMode;
    externalJoinApproval?: boolean;
    externalRedactionFields?: string[];
    allowedDepartmentIds?: string[];
    allowedUserIds?: string[];
    allowedUsernames?: string[];
    toastMessage?: string;
  }): Promise<boolean> => {
    const currentApp = activeAppRef.current;
    if (!currentApp?.cloud) return false;
    const targetWorkbenchId = currentApp.cloud.workbenchId;
    const seq = ++workmatePolicySeqRef.current;
    const rawPrevCard = workmateCardRef.current;
    const prevCard =
      rawPrevCard && rawPrevCard.workbench_id === targetWorkbenchId ? rawPrevCard : null;
    const prevEdgeMode = prevCard ? workmateMode : 'off';

    const nextInternalScope: WorkmateInternalScope =
      patch.internalScope ??
      (prevCard?.active ? (prevCard.internal_scope ?? 'org') : 'off');
    const nextExternalEnabled: boolean =
      patch.externalEnabled ??
      (prevCard?.active ? Boolean(prevCard.external_enabled) : false);
    const nextEdgeMode: WorkmatePublishMode =
      nextInternalScope === 'off' && !nextExternalEnabled
        ? 'off'
        : nextExternalEnabled
          ? 'cross_org'
          : 'org';

    // Apply optimistic state immediately for crisp toggles (redaction pills, switches, selects)
    if (prevCard) {
      const optimisticCard: WorkmateShareCard = {
        ...prevCard,
        active: nextEdgeMode !== 'off',
        scope: nextEdgeMode === 'cross_org' ? 'cross_org' : 'org',
        internal_scope: nextInternalScope,
        interaction_mode: patch.interactionMode ?? prevCard.interaction_mode,
        external_enabled: nextExternalEnabled,
        external_interaction_mode:
          patch.externalInteractionMode ?? prevCard.external_interaction_mode,
        external_join_approval:
          patch.externalJoinApproval ?? prevCard.external_join_approval,
        external_redaction_fields:
          patch.externalRedactionFields ?? prevCard.external_redaction_fields,
        allowed_department_ids:
          patch.allowedDepartmentIds ?? prevCard.allowed_department_ids,
        allowed_user_ids: patch.allowedUserIds ?? prevCard.allowed_user_ids,
        allowed_usernames: patch.allowedUsernames ?? prevCard.allowed_usernames,
      };
      workmateCardRef.current = optimisticCard;
      setWorkmateShareCard(optimisticCard);
      setWorkmateMode(nextEdgeMode);
      setWorkmateGovernance((prev) => (prev ? { ...prev, share_card: optimisticCard } : prev));
    }

    setSavingWorkmateMode(true);
    const runTask = async (): Promise<boolean> => {
      try {
        const copilotIcon =
          workbenchSidebar.snapshot().copilotConfigsByAppId[currentApp.id]?.icon?.trim();
        const resolvedWorkbenchIcon =
          copilotIcon ||
          (currentApp.icon && currentApp.icon !== 'layout-grid' ? currentApp.icon : null);

        const card = await window.motusSeed.workmateUpsertShareCard({
          workbenchId: currentApp.cloud!.workbenchId,
          workbenchTitle: currentApp.name,
          workbenchIcon: resolvedWorkbenchIcon,
          scope: nextEdgeMode,
          internalScope: nextInternalScope,
          ...(patch.interactionMode !== undefined ? { interactionMode: patch.interactionMode } : {}),
          externalEnabled: nextExternalEnabled,
          ...(patch.externalInteractionMode !== undefined
            ? { externalInteractionMode: patch.externalInteractionMode }
            : {}),
          ...(patch.externalJoinApproval !== undefined
            ? { externalJoinApproval: patch.externalJoinApproval }
            : {}),
          ...(patch.externalRedactionFields !== undefined
            ? { externalRedactionFields: patch.externalRedactionFields }
            : {}),
          ...(patch.allowedDepartmentIds !== undefined
            ? { allowedDepartmentIds: patch.allowedDepartmentIds }
            : {}),
          ...(patch.allowedUserIds !== undefined ? { allowedUserIds: patch.allowedUserIds } : {}),
          ...(patch.allowedUsernames !== undefined
            ? { allowedUsernames: patch.allowedUsernames }
            : {}),
        });

        const modeChanged = nextEdgeMode !== prevEdgeMode;
        if (modeChanged) {
          await window.motusSeed
            .workbenchCall({
              type: 'cloud.workmate_mode',
              appId: currentApp.id,
              workmateMode: nextEdgeMode,
            })
            .catch(() => undefined);
        }

        if (
          seq === workmatePolicySeqRef.current &&
          activeAppRef.current?.cloud?.workbenchId === targetWorkbenchId
        ) {
          workmateCardRef.current = card;
          setWorkmateShareCard(card);
          setWorkmateMode(nextEdgeMode);
          setWorkmateGovernance((prev) => (prev ? { ...prev, share_card: card } : prev));
        }
        if (patch.toastMessage) {
          toast.success(patch.toastMessage, { id: 'workmate-policy' });
        }
        if (modeChanged) {
          await onCloudChanged();
        }
        return true;
      } catch (error) {
        if (
          seq === workmatePolicySeqRef.current &&
          activeAppRef.current?.cloud?.workbenchId === targetWorkbenchId
        ) {
          workmateCardRef.current = prevCard;
          setWorkmateShareCard(prevCard);
          setWorkmateMode(prevEdgeMode);
          setWorkmateGovernance((prev) => (prev ? { ...prev, share_card: prevCard } : prev));
        }
        toast.error(userFacingErrorMessage(error));
        return false;
      } finally {
        if (
          seq === workmatePolicySeqRef.current &&
          activeAppRef.current?.cloud?.workbenchId === targetWorkbenchId
        ) {
          setSavingWorkmateMode(false);
        }
      }
    };

    const queued = workmatePolicyQueueRef.current.then(runTask, runTask);
    workmatePolicyQueueRef.current = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  };

  const handleRotatePrimaryWorkmateCode = async () => {
    if (!activeApp?.cloud || rotatingWorkmateCode) return;
    setRotatingWorkmateCode(true);
    try {
      const updated = await window.motusSeed.workmateRotateShareCode({
        workbenchId: activeApp.cloud.workbenchId,
      });
      setWorkmateShareCard(updated);
      setWorkmateGovernance((prev) => (prev ? { ...prev, share_card: updated } : prev));
      toast.success('已重置邀请码，旧码立即失效');
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setRotatingWorkmateCode(false);
    }
  };

  const handleCopyWorkmateCode = async () => {
    if (!workmateShareCard?.share_code) return;
    try {
      await copyTextToClipboard(workmateShareCard.share_code);
      setCopiedTarget('workmate');
      toast.success('已复制搭子邀请码');
      window.setTimeout(() => {
        setCopiedTarget((cur) => (cur === 'workmate' ? null : cur));
      }, 1800);
    } catch {
      toast.error(t('workbench.cloud.toastCopyFailed', '写入剪贴板失败'));
    }
  };

  const applyChannelPublication = async (
    channel: PublishChannelInfo,
    next: {
      visibility: ChannelVisibility;
      dataAccess: WebDataAccess;
      departmentIds?: string[];
      userIds?: string[];
    },
    options?: { toastKind?: 'scope' | 'permission' },
  ) => {
    if (!activeApp?.cloud) return;
    setSavingChannelId(channel.id);
    try {
      const res = await window.motusSeed.workbenchCall<{
        publication?: ChannelPublication;
        publications?: ChannelPublication[];
      }>({
        type: 'cloud.update_channel_publication',
        appId: activeApp.id,
        channel: channel.id,
        visibility: next.visibility,
        dataAccess: next.dataAccess,
        ...(next.visibility === 'custom'
          ? {
              departmentIds: next.departmentIds ?? [],
              userIds: next.userIds ?? [],
            }
          : {}),
      });
      if (Array.isArray(res?.publications)) {
        const nextMap: Record<string, ChannelPublication> = {};
        for (const pub of res.publications) {
          if (pub?.channel) nextMap[pub.channel] = pub;
        }
        setChannelPubs(nextMap);
      } else if (res?.publication) {
        setChannelPubs((prev) => ({ ...prev, [channel.id]: res.publication! }));
      }
      if (pickerTarget?.kind === 'channel' && pickerTarget.channel.id === channel.id) {
        setPickerTarget(null);
      }

      if (options?.toastKind === 'permission') {
        toast.success(
          t('workbench.cloud.toastChannelPermissionUpdated', {
            name: channel.name,
            defaultValue: `${channel.name}工作台权限已更新`,
          }),
        );
      } else {
        const effectiveVisibility = res?.publication?.visibility ?? next.visibility;
        if (effectiveVisibility === 'off') {
          toast.success(
            next.visibility === 'custom'
              ? t('workbench.cloud.toastChannelScopeCleared', {
                  name: channel.name,
                  defaultValue: `未选择任何成员或部门，已从${channel.name}下架`,
                })
              : t('workbench.cloud.toastChannelOff', {
                  name: channel.name,
                  defaultValue: `已取消发布到${channel.name}`,
                }),
          );
        } else if (effectiveVisibility === 'org') {
          toast.success(
            t('workbench.cloud.toastChannelOrg', {
              name: channel.name,
              defaultValue: `已发布到${channel.name}（企业全员可见）`,
            }),
          );
        } else {
          const totalCount = (next.departmentIds?.length ?? 0) + (next.userIds?.length ?? 0);
          toast.success(
            t('workbench.cloud.toastChannelCustom', {
              name: channel.name,
              count: totalCount,
              defaultValue: `已更新${channel.name}可见范围（${totalCount} 项）`,
            }),
          );
        }
      }
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setSavingChannelId(null);
    }
  };

  const handleRevokeShare = async (shareId: string) => {
    if (!activeApp) return;
    try {
      await window.motusSeed.workbenchCall({
        type: 'cloud.revoke_share',
        appId: activeApp.id,
        shareId,
      });
      toast.success(t('workbench.cloud.toastShareRevoked', '已移除授权'));
      await loadCloudState();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  };

  const handleOpenShared = async (wb: CloudWorkbenchSummary) => {
    if (anySharedActionBusy) return;
    setBusyAction({ workbenchId: wb.id, kind: 'open' });
    try {
      const res = await window.motusSeed.workbenchCall<{ appId: string }>({
        type: 'cloud.open_shared',
        workbenchId: wb.id,
        ...(activeCloudProviderId ? { providerPluginId: activeCloudProviderId } : {}),
      });
      toast.success(
        t('workbench.cloud.toastOpenedNamed', {
          title: wb.title,
          defaultValue: `已打开「${wb.title}」`,
        }),
      );
      await onCloudChanged(res.appId);
      onClose();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleFork = async (
    wb: CloudWorkbenchSummary,
    dataMode: CopyDataMode,
    providerPluginId?: string,
  ) => {
    if (anySharedActionBusy) return;
    setBusyAction({ workbenchId: wb.id, kind: 'fork' });
    const resolvedProviderId = providerPluginId ?? activeCloudProviderId;
    try {
      const res = await window.motusSeed.workbenchCall<{ appId: string }>({
        type: 'cloud.fork',
        workbenchId: wb.id,
        dataMode,
        ...(resolvedProviderId ? { providerPluginId: resolvedProviderId } : {}),
      });
      toast.success(
        dataMode === 'isolated'
          ? t('workbench.cloud.toastCopiedIsolatedNamed', {
              title: wb.title,
              defaultValue: `已将「${wb.title}」复制为你的独立工作台`,
            })
          : t('workbench.cloud.toastCopiedSharedNamed', {
              title: wb.title,
              defaultValue: `已为「${wb.title}」创建自定义视图（沿用原数据）`,
            }),
      );
      await onCloudChanged(res.appId);
      onClose();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenByLink = async () => {
    if (anySharedActionBusy) return;
    const workbenchId = parseWorkbenchIdFromInput(pasteTarget);
    if (!workbenchId) {
      toast.error(t('workbench.cloud.toastInvalidLink', '请先粘贴有效的分享链接或工作台编号'), {
        id: OPEN_BY_LINK_ERROR_TOAST_ID,
      });
      return;
    }
    setOpeningByLink(true);
    try {
      const res = await window.motusSeed.workbenchCall<{ appId: string }>({
        type: 'cloud.open_shared',
        workbenchId,
        ...(activeCloudProviderId ? { providerPluginId: activeCloudProviderId } : {}),
      });
      toast.success(t('workbench.cloud.toastOpened', '已打开工作台'));
      setPasteTarget('');
      await onCloudChanged(res.appId);
      onClose();
    } catch (error) {
      toast.error(userFacingErrorMessage(error), { id: OPEN_BY_LINK_ERROR_TOAST_ID });
    } finally {
      setOpeningByLink(false);
    }
  };

  const pickerOpen = pickerTarget !== null;
  const subViewOpen = pickerOpen || workmateExternalSubViewOpen || templateSubViewOpen;
  const activeWidth = pickerOpen
    ? PICKER_POPOVER_WIDTH
    : templateSubViewOpen
      ? Math.max(POPOVER_WIDTH, 372)
      : Math.max(POPOVER_WIDTH, 348);

  const rawEffectiveWorkmateCard = workmateGovernance?.share_card ?? workmateShareCard;
  const effectiveWorkmateCard =
    rawEffectiveWorkmateCard &&
    activeCloudWorkbenchId &&
    rawEffectiveWorkmateCard.workbench_id === activeCloudWorkbenchId
      ? rawEffectiveWorkmateCard
      : null;
  const workmateControlsDisabled = loading || loadingWorkmateGovernance || savingWorkmateMode;
  const effectiveWorkmateInternalScope: WorkmateInternalScope = effectiveWorkmateCard?.active
    ? (effectiveWorkmateCard.internal_scope ?? 'org')
    : workmateMode === 'off'
      ? 'off'
      : 'org';
  const effectiveWorkmateInteractionMode: WorkmateInteractionMode =
    effectiveWorkmateCard?.interaction_mode ?? 'propose_mutations';
  const effectiveWorkmateExternalEnabled = Boolean(
    effectiveWorkmateCard?.active
      ? effectiveWorkmateCard.external_enabled
      : workmateMode === 'cross_org',
  );
  const workmateCustomDepartments = effectiveWorkmateCard?.allowed_department_ids ?? [];
  const workmateCustomUserIds = effectiveWorkmateCard?.allowed_user_ids ?? [];
  const orgAllowsExternalWorkmate = workmateGovernance?.org_allow_external_workmate !== false;
  const pendingWorkmateJoinCount = workmateGovernance?.pending_join_requests.length ?? 0;
  const activePartnerCodeCount = (workmateGovernance?.invite_codes ?? []).filter(
    (c) => !c.revoked_at,
  ).length;

  const isOwner = !activeApp?.cloud || activeApp.cloud.role === 'owner';
  const customDepartments = shares
    .filter((s) => s.target_type === 'department')
    .map((s) => s.target_value);
  const customUserIds = shares
    .filter((s) => s.target_type === 'user')
    .map((s) => s.target_value);

  const copyMenuProps = {
    isolatedTitle: t('workbench.cloud.copyIsolatedTitle', '复制为独立工作台'),
    isolatedDesc: t('workbench.cloud.copyIsolatedDesc', '只复制界面模板，使用独立数据'),
    sharedTitle: t('workbench.cloud.copySharedTitle', '自定义视图（沿用原数据）'),
    sharedDesc: t('workbench.cloud.copySharedDesc', '自由修改界面，共用原工作台数据'),
  };

  const publishedTemplateSummaries = [
    ...(templateStatus?.officialTemplate ? [templateStatus.officialTemplate] : []),
    ...(templateStatus?.edgeTemplate ? [templateStatus.edgeTemplate] : []),
    ...(templateStatus?.localTemplate ? [templateStatus.localTemplate] : []),
  ];
  const anyTemplateHasUpdate = publishedTemplateSummaries.some((tpl) => tpl.hasSourceUpdate);

  const templateLibraryCardNode =
    activeApp && isOwner ? (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-1.5 px-1 pt-0.5 text-[11px] text-muted-foreground">
          <span>{t('workbench.templates.sectionHeader', '模板库')}</span>
          {anyTemplateHasUpdate && (
            <Badge variant="secondary" className="border-info-border bg-info-soft px-1.5 py-0 text-[10px] text-info">
              {t('workbench.templates.updateAvailableBadge', '有新版可同步')}
            </Badge>
          )}
        </div>
        <LiquidGlassSection padded={false}>
          <button
            type="button"
            onClick={() => setTemplateSubViewOpen(true)}
            className="group/tpl flex w-full cursor-pointer items-center justify-between gap-2 rounded-[14px] px-3 py-2.5 text-left focus-visible:outline-none"
          >
            {(() => {
              const singleTpl = publishedTemplateSummaries.length === 1 ? publishedTemplateSummaries[0] : null;
              const statusLabel =
                publishedTemplateSummaries.length === 0
                  ? t('workbench.templates.statusUnpublished', '未发布')
                  : singleTpl
                    ? singleTpl.source === 'official'
                      ? t('workbench.templates.tierOfficial', '官方模板')
                      : singleTpl.source === 'team'
                        ? t('workbench.templates.tierTeam', '团队模板')
                        : t('workbench.templates.tierPersonal', '个人模板')
                    : Array.from(
                        new Set(
                          publishedTemplateSummaries.map((tpl) =>
                            tpl.source === 'official'
                              ? t('workbench.templates.tierOfficialShort', '官方')
                              : tpl.source === 'team'
                                ? t('workbench.templates.tierTeamShort', '团队')
                                : t('workbench.templates.tierPersonalShort', '个人'),
                          ),
                        ),
                      ).join(' · ');

              return (
                <>
                  <div className="flex min-w-0 items-center gap-2 text-[12px] text-foreground">
                    <LayoutTemplate size={14} className="shrink-0 text-muted-foreground" />
                    <span className="truncate">{t('workbench.templates.publishAsTemplate', '发布为模板')}</span>
                    {loadingTemplateStatus && <Loader2 size={11} className="animate-spin text-muted-foreground" />}
                  </div>
                  <span className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground transition-colors group-hover/tpl:bg-black/[0.055] group-hover/tpl:text-foreground dark:group-hover/tpl:bg-white/[0.10]">
                    <span className="max-w-[140px] truncate">{statusLabel}</span>
                    <ChevronRight size={13} className="shrink-0" />
                  </span>
                </>
              );
            })()}
          </button>
        </LiquidGlassSection>
      </div>
    ) : null;

  return (
    <LiquidGlassPopover
      open={open}
      anchor={anchor}
      width={activeWidth}
      closeOnEscape={false}
      onClose={onClose}
      ariaLabel={
        pickerTarget?.kind === 'channel'
          ? t('workbench.cloud.ariaSelectChannelScope', {
              name: pickerTarget.channel.name,
              defaultValue: `选择${pickerTarget.channel.name}可见范围`,
            })
          : pickerOpen
            ? t('workbench.cloud.ariaSelectScope', '选择可查看范围')
            : templateSubViewOpen
              ? t('workbench.templates.subviewAria', '发布为模板')
              : workmateExternalSubViewOpen
                ? '外部协作'
                : activeApp
                  ? t('workbench.cloud.ariaPublishAndShare', '发布与分享')
                  : t('workbench.cloud.ariaTeamShare', '团队分享')
      }
      headerLeft={
        pickerOpen ? (
          <button
            type="button"
            onClick={() => setPickerTarget(null)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <ChevronLeft size={15} />
            <span>
              {pickerTarget?.kind === 'channel'
                ? t('workbench.cloud.channelSelectScopeTitle', {
                    name: pickerTarget.channel.name,
                    defaultValue: `选择${pickerTarget.channel.name}可见范围`,
                  })
                : pickerTarget?.kind === 'workmate'
                  ? '选择搭子内部可用范围'
                  : pickerTarget?.kind === 'template'
                    ? t('workbench.templates.selectTeamScopeTitle', '选择企业模板可见范围')
                    : t('workbench.cloud.selectScopeTitle', '选择可查看范围')}
            </span>
          </button>
        ) : templateSubViewOpen ? (
          <button
            type="button"
            onClick={() => setTemplateSubViewOpen(false)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <ChevronLeft size={15} />
            <span>{t('workbench.templates.publishSectionTitle', '发布为模板')}</span>
          </button>
        ) : workmateExternalSubViewOpen ? (
          <button
            type="button"
            onClick={() => setWorkmateExternalSubViewOpen(false)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <ChevronLeft size={15} />
            <span>外部协作</span>
          </button>
        ) : (
          <div className="flex items-center gap-3 text-[13px]">
            {activeApp ? (
              <span className="font-semibold text-foreground">
                {t('workbench.cloud.tabPublish', '发布')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                <span>{t('workbench.cloud.tabTeamShare', '团队分享')}</span>
                {sharedWithMe.length > 0 && (
                  <span className="rounded-full bg-black/[0.06] px-1.5 text-[10px] font-medium text-foreground dark:bg-white/[0.12]">
                    {sharedWithMe.length}
                  </span>
                )}
              </span>
            )}
          </div>
        )
      }
      headerRight={
        subViewOpen ? undefined : (
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadCloudState()}
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
            aria-label={t('workbench.cloud.refresh', '刷新')}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        )
      }
      bodyClassName="p-0"
    >
      {/* Secondary Panel: Enterprise Department & Member Picker */}
      {pickerOpen && (
        <WorkbenchScopePicker
          directory={directory}
          organizationName={organizationName}
          loading={loadingDirectory}
          allowSelectSelf={
            pickerTarget?.kind === 'channel' ||
            pickerTarget?.kind === 'workmate' ||
            pickerTarget?.kind === 'template'
          }
          allowSelectAllOrg={pickerTarget?.kind === 'template'}
          initialAllOrg={pickerTarget?.kind === 'template' ? templateAllOrg : false}
          initialDepartments={
            pickerTarget?.kind === 'channel'
              ? (channelPubs[pickerTarget.channel.id]?.department_ids ?? [])
              : pickerTarget?.kind === 'workmate'
                ? workmateCustomDepartments
                : pickerTarget?.kind === 'template'
                  ? templateCustomDepartments
                  : customDepartments
          }
          initialUserIds={
            pickerTarget?.kind === 'channel'
              ? (channelPubs[pickerTarget.channel.id]?.user_ids ?? [])
              : pickerTarget?.kind === 'workmate'
                ? workmateCustomUserIds
                : pickerTarget?.kind === 'template'
                  ? templateCustomUserIds
                  : customUserIds
          }
          saving={
            pickerTarget?.kind === 'channel'
              ? savingChannelId === pickerTarget.channel.id
              : pickerTarget?.kind === 'workmate'
                ? savingWorkmateMode
                : pickerTarget?.kind === 'template'
                  ? false
                  : savingShare
          }
          onCancel={() => {
            if (pickerTarget?.kind === 'share' && customDepartments.length === 0 && customUserIds.length === 0) {
              setScopeMode(shares.some((s) => s.target_type === 'org') ? 'org' : 'private');
            }
            setPickerTarget(null);
          }}
          onConfirm={(sel) => {
            if (pickerTarget?.kind === 'template') {
              const allOrg = Boolean(sel.allOrg);
              setTemplateAllOrg(allOrg);
              setTemplateCustomDepartments(allOrg ? [] : sel.departments);
              setTemplateCustomUserIds(allOrg ? [] : sel.userIds);
              setPickerTarget(null);
              return;
            }
            if (pickerTarget?.kind === 'channel') {
              const targetChannel = pickerTarget.channel;
              const existingAccess = channelPubs[targetChannel.id]?.data_access ?? 'read';
              void applyChannelPublication(targetChannel, {
                visibility: 'custom',
                dataAccess: existingAccess,
                departmentIds: sel.departments,
                userIds: sel.userIds,
              });
              return;
            }
            if (pickerTarget?.kind === 'workmate') {
              const usernames = resolveUsernamesForScopeSelection(
                directory,
                sel.departments,
                sel.userIds,
              );
              void applyWorkmatePolicyChange({
                internalScope:
                  sel.departments.length === 0 && sel.userIds.length === 0 ? 'owner' : 'custom',
                allowedDepartmentIds: sel.departments,
                allowedUserIds: sel.userIds,
                allowedUsernames: usernames,
                toastMessage:
                  sel.departments.length === 0 && sel.userIds.length === 0
                    ? '未勾选部门或成员，已设为仅自己可用'
                    : `已更新搭子内部可用范围（${sel.departments.length + sel.userIds.length} 项）`,
              }).then((ok) => {
                if (ok) setPickerTarget(null);
              });
              return;
            }
            void applyCustomSelection(sel);
          }}
        />
      )}
      {templateSubViewOpen && activeApp && (
        <div className={pickerOpen ? 'hidden' : undefined}>
          <WorkbenchTemplatePublishSubView
            app={activeApp}
            status={templateStatus}
            canPublishOfficial={canPublishOfficialTemplates}
            teamAllOrg={templateAllOrg}
            teamDepartmentIds={templateCustomDepartments}
            teamUserIds={templateCustomUserIds}
            onOpenTeamScopePicker={() => {
              void openScopePicker({ kind: 'template' });
            }}
            onPublishedOrRemoved={async () => {
              await onCloudChanged();
              await refreshTemplateStatus(activeApp.id);
            }}
            onDone={() => setTemplateSubViewOpen(false)}
          />
        </div>
      )}
      {!pickerOpen && !(templateSubViewOpen && activeApp) && (workmateExternalSubViewOpen && activeApp?.cloud ? (
        <WorkbenchWorkmateGovernanceSubView
          workbenchId={activeApp.cloud.workbenchId}
          governance={workmateGovernance}
          loading={loadingWorkmateGovernance}
          onUpdatePolicy={async (patch) => {
            await applyWorkmatePolicyChange(patch);
          }}
          onRefresh={refreshWorkmateGovernance}
        />
      ) : (
        /* Scrollable Compact Grouped Cards */
        <div className="max-h-[74vh] space-y-2.5 overflow-y-auto p-3.5 text-xs">
          {!cloudAvailable ? (
            <div className="space-y-3">
              <div className="px-2 py-3 text-center">
                <Cloud size={20} className="mx-auto text-muted-foreground" />
                <div className="mt-1.5 text-[13px] font-semibold text-foreground">
                  {t('workbench.cloud.pluginDisabledTitle', '未启用企业云端插件')}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                  {t('workbench.cloud.pluginDisabledDesc', '请先在「插件」中启用并登录企业连接器插件')}
                </p>
              </div>
              {templateLibraryCardNode}
            </div>
          ) : !cloudConnected ? (
            <div className="space-y-3">
              <div className="px-2 py-3 text-center">
                <Cloud size={20} className="mx-auto text-muted-foreground" />
                <div className="mt-1.5 text-[13px] font-semibold text-foreground">
                  {t('workbench.cloud.notConnectedTitle', {
                    name: activeCloudProviderName,
                    defaultValue: `尚未登录 ${activeCloudProviderName}`,
                  })}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                  {t('workbench.cloud.notConnectedDesc', {
                    name: activeCloudProviderName,
                    defaultValue: `请前往左侧「插件 → ${activeCloudProviderName}」点击「登录并连接」完成授权`,
                  })}
                </p>
              </div>
              {templateLibraryCardNode}
            </div>
          ) : activeApp ? (
            !isOwner ? (
              <div className="space-y-3 px-0.5 py-0.5">
                <div className="flex items-start gap-2.5">
                  <Eye size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-foreground">
                      {(() => {
                        const sharedOwner =
                          activeApp.cloud?.ownerDisplayName?.trim() || activeApp.cloud?.ownerUsername?.trim();
                        return sharedOwner
                          ? t('workbench.cloud.sharedPreviewTitleBy', {
                              owner: sharedOwner,
                              defaultValue: `正在使用 ${sharedOwner} 分享的工作台`,
                            })
                          : t('workbench.cloud.sharedPreviewTitle', '正在使用同事分享的工作台');
                      })()}
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                      {t(
                        'workbench.cloud.sharedPreviewDesc',
                        '当前数据与原工作台实时同步。如需按自己习惯调整界面，可复制一份归你所有，原工作台删除也不受影响',
                      )}
                    </p>
                  </div>
                </div>
                {activeApp.cloud?.permission === 'allow_fork' && (
                  <CopyWorkbenchMenuButton
                    label={t('workbench.cloud.copyAsMine', '复制为我的工作台')}
                    size="default"
                    fullWidth
                    leadingIcon
                    loading={
                      busyAction?.workbenchId === activeApp.cloud.workbenchId &&
                      busyAction.kind === 'fork'
                    }
                    disabled={anySharedActionBusy}
                    {...copyMenuProps}
                    onSelectMode={(mode) =>
                      void handleFork(
                        {
                          id: activeApp.cloud!.workbenchId,
                          slug: activeApp.id,
                          title: activeApp.name,
                          description: activeApp.description,
                          owner_username: '',
                          owner_display_name: '',
                          data_space_id: activeApp.cloud!.dataSpaceId ?? null,
                          head_seq: activeApp.cloud!.headSeq,
                          is_fork: false,
                          upstream_title: null,
                          ahead_count: 0,
                          behind_count: 0,
                          fork_count: 0,
                          share_count: 0,
                          data_record_count: 0,
                          updated_at: activeApp.updatedAt,
                        },
                        mode,
                        boundProviderId ?? displayedProviderId ?? undefined,
                      )
                    }
                  />
                )}
              </div>
            ) : !isPublishedCloudWorkbench(activeApp.cloud) ? (
              /* Unpublished State — Compact Setting Card Matching Published State */
              <div className="space-y-2.5">
                <LiquidGlassSection padded={false} className="px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 text-[12px] leading-4 font-medium text-foreground">
                        <Cloud size={14} className="shrink-0 text-muted-foreground" />
                        <span className="truncate">{t('workbench.cloud.publishToCloud', '发布到企业云端')}</span>
                      </div>
                      <p className="m-0 pl-[22px] text-[11px] leading-4 text-muted-foreground">
                        {t('workbench.cloud.unpublishedDesc', '分享给同事使用、复制或多人实时协作')}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      disabled={publishing}
                      aria-label={t('workbench.cloud.publishToCloud', '发布到企业云端')}
                      onClick={() => void handlePublishOrPush()}
                      className="h-7 shrink-0 px-3"
                    >
                      {publishing ? <Loader2 size={12} className="animate-spin" /> : null}
                      <span>
                        {publishing
                          ? t('workbench.cloud.publishing', '发布中…')
                          : t('workbench.cloud.publish', '发布')}
                      </span>
                    </Button>
                  </div>
                </LiquidGlassSection>
                {templateLibraryCardNode}
              </div>
            ) : cloudMissing ? (
              /* Stale Local Cloud Binding — Remote Record Deleted or Switched Node/Account */
              <div className="space-y-3 px-0.5 py-0.5">
                <div className="flex items-start gap-2.5">
                  <CloudOff size={16} className="mt-0.5 shrink-0 text-amber-500" />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-foreground">
                      {t('workbench.cloud.missingRemoteTitle', '云端工作台已不存在')}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                      {t(
                        'workbench.cloud.missingRemoteDesc',
                        '原云端记录可能已被删除，或当前切换了企业账号 / 节点。你的本地工作台代码与数据完好无损，可重新发布或解除旧关联。',
                      )}
                    </p>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Button
                    size="default"
                    disabled={publishing || unbinding}
                    onClick={() => void handlePublishOrPush({ recreate: true })}
                    className="w-full"
                  >
                    {publishing ? <Loader2 size={14} className="animate-spin" /> : <CloudUpload size={14} />}
                    <span>{t('workbench.cloud.republishToCloud', '重新发布到企业云端')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="default"
                    disabled={publishing || unbinding}
                    onClick={() => void handleUnbindCloud()}
                    className="w-full"
                  >
                    {unbinding ? <Loader2 size={14} className="animate-spin" /> : null}
                    <span>{t('workbench.cloud.unbindCloud', '解除云端关联')}</span>
                  </Button>
                </div>
              </div>
            ) : (
              /* Published State — Clean Translucent Frosted Sections */
              <>
                {/* Card 1: Publish Status + Conditional Re-publish strip */}
                <LiquidGlassSection padded={false} className="p-2.5">
                  {showPublishUpdateStrip && (
                    <>
                      <div className="flex items-center justify-between gap-2 rounded-[9px] bg-black/[0.04] px-2.5 py-1.5 text-[12px] dark:bg-white/[0.06]">
                        <span className="truncate text-foreground/85">
                          {pendingAdoptedUpstreamCommitId
                            ? t('workbench.cloud.pendingUpstreamSync', '已合并原工作台更新，待发布')
                            : t('workbench.cloud.localChangesReady', '本地有新修改，可同步到云端')}
                        </span>
                        <button
                          type="button"
                          disabled={publishing}
                          onClick={() => {
                            if (showCommitInput) void handlePublishOrPush();
                            else setShowCommitInput(true);
                          }}
                          className="inline-flex h-[22px] shrink-0 cursor-pointer items-center rounded-[6px] bg-white/90 px-2 text-[11.5px] font-medium leading-none text-[#007aff] shadow-[0_1px_1.5px_rgba(10,10,12,0.06)] transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/30 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/[0.12] dark:text-[#0a84ff] dark:hover:bg-white/[0.18]"
                        >
                          {publishing
                            ? t('workbench.cloud.publishing', '发布中…')
                            : t('workbench.cloud.publishUpdate', '发布更新')}
                        </button>
                      </div>

                      {showCommitInput && (
                        <div className="mt-2 flex items-center gap-1.5 px-0.5">
                          <Input
                            type="text"
                            size="xs"
                            autoFocus
                            value={commitMessage}
                            onChange={(e) => setCommitMessage(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handlePublishOrPush();
                            }}
                            placeholder={t('workbench.cloud.updateNotePlaceholder', '更新说明（可选，回车直接发布）')}
                            className="min-w-0 flex-1 focus-visible:border-input"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={publishing}
                            onClick={() => void handlePublishOrPush()}
                            className="h-7 shrink-0 rounded-md border-input bg-background px-2.5 text-xs font-medium text-[#007aff] shadow-xs hover:bg-accent hover:text-[#007aff] dark:border-white/[0.14] dark:bg-white/[0.10] dark:text-[#0a84ff] dark:hover:bg-white/[0.16] dark:hover:text-[#0a84ff]"
                          >
                            {t('workbench.cloud.publish', '发布')}
                          </Button>
                        </div>
                      )}
                    </>
                  )}

                  <div className={`${showPublishUpdateStrip ? 'mt-2 ' : ''}flex items-center justify-between px-1 py-1 text-[12px]`}>
                    <div className="flex items-center gap-2 font-medium text-foreground">
                      <Cloud size={14} className="text-muted-foreground" />
                      <span>{t('workbench.cloud.publishedBadge', '已发布到企业云端')}</span>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      v{remoteHeadSeq ?? activeApp.cloud.headSeq}
                      {!showPublishUpdateStrip && localStatusChecked
                        ? ` · ${t('workbench.cloud.upToDate', '已是最新')}`
                        : ''}
                    </span>
                  </div>
                </LiquidGlassSection>

                {/* Section 1: 企业云端分享（Seed 客户端内使用） */}
                <div className="px-1 pt-0.5 text-[11px] text-muted-foreground">
                  {t('workbench.cloud.teamShareSection', '团队协作')}
                </div>

                <LiquidGlassSection divided padded={false}>
                  {/* Row 1: 访问范围 (仅自己 / 指定范围 -> 二级选人面板；存量企业全员仅回显) */}
                  <div className="px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[12px] text-foreground">
                        <Lock size={14} className="text-muted-foreground" />
                        <span>{t('workbench.cloud.whoCanView', '访问范围')}</span>
                      </div>
                      <Select
                        disabled={savingShare}
                        value={scopeMode}
                        onValueChange={(val) => {
                          const next = val as ScopeMode;
                          if (next === 'custom') {
                            setScopeMode('custom');
                            void openScopePicker();
                            return;
                          }
                          if (next === 'org') return;
                          setScopeMode(next);
                          void applyShareChange({ scope: next, preset: sharePreset });
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          className={SHARE_SELECT_TRIGGER_CLASS}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                          <SelectItem value="private">{t('workbench.cloud.scopePrivate', '仅自己')}</SelectItem>
                          {scopeMode === 'org' && (
                            <SelectItem value="org">{t('workbench.cloud.scopeOrg', '企业全员')}</SelectItem>
                          )}
                          <SelectItem value="custom">{t('workbench.cloud.scopeCustom', '指定范围')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {scopeMode === 'custom' && (
                      <button
                        type="button"
                        onClick={() => void openScopePicker()}
                        className="mt-2 flex w-full cursor-pointer items-center justify-between rounded-[10px] bg-black/[0.04] px-2.5 py-1.5 text-[11px] text-foreground transition-colors hover:bg-black/[0.07] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                          <Users size={12} className="shrink-0 text-muted-foreground" />
                          <span className="truncate">
                            {customDepartments.length === 0 && customUserIds.length === 0
                              ? t('workbench.cloud.pickMembersOrDepts', '点击勾选部门或成员')
                              : [
                                  customDepartments.length > 0
                                    ? t('workbench.cloud.deptCount', {
                                        count: customDepartments.length,
                                        defaultValue: `${customDepartments.length} 个部门`,
                                      })
                                    : '',
                                  customUserIds.length > 0
                                    ? t('workbench.cloud.memberCount', {
                                        count: customUserIds.length,
                                        defaultValue: `${customUserIds.length} 位成员`,
                                      })
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join('、')}
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary">
                          <span>{t('workbench.cloud.adjust', '调整')}</span>
                          <ChevronRight size={12} />
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Row 2: Unified Collaboration Permission (Seed client) */}
                  {scopeMode !== 'private' && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div className="flex items-center gap-2 text-[12px] text-foreground">
                        <ShieldCheck size={14} className="text-muted-foreground" />
                        <span className="inline-flex items-center gap-1">
                          <span>{t('workbench.cloud.collabPermission', '协作权限')}</span>
                          <Tooltip
                            delayMs={150}
                            content={
                              <div className="space-y-1 text-left text-[11px] leading-relaxed">
                                <div>
                                  <strong>{presetLabels.preview_only}</strong>：
                                  {t('workbench.cloud.presetViewOnlyDesc', '只能查看页面与数据，不可修改或复制')}
                                </div>
                                <div>
                                  <strong>{presetLabels.collaborate}</strong>：
                                  {t('workbench.cloud.presetCollaborateDesc', '使用当前页面，支持多人实时填写和编辑数据')}
                                </div>
                                <div>
                                  <strong>{presetLabels.collaborate_fork}</strong>：
                                  {t(
                                    'workbench.cloud.presetCollaborateCopyDesc',
                                    '可多人协作编辑，也可复制一份按自己习惯调整（原工作台更新时自动提醒）',
                                  )}
                                </div>
                              </div>
                            }
                          >
                            <span
                              tabIndex={0}
                              aria-label={t('workbench.cloud.collabPermissionHelp', '协作权限说明')}
                              className="grid h-4 w-4 shrink-0 cursor-help place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none"
                            >
                              <CircleHelp size={12} strokeWidth={1.8} aria-hidden="true" />
                            </span>
                          </Tooltip>
                        </span>
                      </div>
                      <Select
                        disabled={savingShare}
                        value={sharePreset}
                        onValueChange={(val) => {
                          const nextPreset = val as SharePreset;
                          setSharePreset(nextPreset);
                          void applyShareChange({ scope: scopeMode, preset: nextPreset });
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          className={SHARE_SELECT_TRIGGER_CLASS}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                          <SelectItem value="preview_only">{presetLabels.preview_only}</SelectItem>
                          <SelectItem value="collaborate">{presetLabels.collaborate}</SelectItem>
                          <SelectItem value="collaborate_fork">{presetLabels.collaborate_fork}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {/* Row 3: Client Share Link (only when shared in Seed) */}
                  {scopeMode !== 'private' && (
                    <div className="px-3 py-2">
                      <div className="flex items-center gap-1.5 rounded-[10px] bg-black/[0.04] px-2.5 py-1.5 dark:bg-white/[0.07]">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                          {buildClientShareLink(activeApp.cloud.workbenchId)}
                        </span>
                        <Tooltip content={t('workbench.cloud.copyClientLink', '复制客户端链接')}>
                          <button
                            type="button"
                            onClick={() => void handleCopyClientLink()}
                            className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                            aria-label={t('workbench.cloud.copyClientLink', '复制客户端链接')}
                          >
                            {copiedTarget === 'client' ? (
                              <Check size={13} className="text-emerald-600" />
                            ) : (
                              <Copy size={13} />
                            )}
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                  )}
                </LiquidGlassSection>

                {/* Active fine-grained share chips (department / user with human-readable names) */}
                {shares.some((s) => s.target_type !== 'org') && (
                  <div className="flex flex-wrap gap-1.5 px-0.5">
                    {shares
                      .filter((s) => s.target_type !== 'org')
                      .map((s) => (
                        <span
                          key={s.id}
                          className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] text-muted-foreground dark:bg-white/[0.1]"
                        >
                          <span>
                            {s.target_type === 'department'
                              ? t('workbench.cloud.departmentChip', {
                                  name:
                                    s.target_display_name ||
                                    departmentLabelMap.get(s.target_value) ||
                                    s.target_value,
                                  defaultValue: `部门 · ${
                                    s.target_display_name ||
                                    departmentLabelMap.get(s.target_value) ||
                                    s.target_value
                                  }`,
                                })
                              : s.target_display_name || s.target_username || s.target_value}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleRevokeShare(s.id)}
                            className="hover:text-destructive"
                            aria-label={t('workbench.cloud.revokeShare', '移除该授权')}
                          >
                            <Trash2 size={10} />
                          </button>
                        </span>
                      ))}
                  </div>
                )}

                {/* Section 2: 网页快照（静态只读快照：公开 / 访问码，无需登录，可独立撤销） */}
                <div className="flex items-center justify-between gap-1.5 px-1 pt-0.5 text-[11px] text-muted-foreground">
                  <span>{t('workbench.cloud.webShareSection', '网页快照')}</span>
                  {webSnapshots.length > 0 && (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {webSnapshotsEnabled
                        ? t('workbench.cloud.snapshotCount', {
                            count: webSnapshots.length,
                            defaultValue: `${webSnapshots.length} 条快照`,
                          })
                        : t('workbench.cloud.snapshotCountPaused', {
                            count: webSnapshots.length,
                            defaultValue: `${webSnapshots.length} 条快照 · 已暂停`,
                          })}
                    </span>
                  )}
                </div>

                <LiquidGlassSection divided padded={false}>
                  {/* Row 1: 访问方式（关闭 / 公开访问 / 凭访问码） */}
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <div className="flex items-center gap-2 text-[12px] text-foreground">
                      {snapshotAccessMode === 'passcode' ? (
                        <KeyRound size={14} className="text-muted-foreground" />
                      ) : (
                        <Globe size={14} className="text-muted-foreground" />
                      )}
                      <span>{t('workbench.cloud.webAccess', '访问方式')}</span>
                    </div>
                    <Select
                      disabled={creatingSnapshot || closingSnapshots}
                      value={snapshotAccessMode}
                      onValueChange={(val) => {
                        const nextMode = val as 'off' | WebSnapshotAccessMode;
                        if (nextMode === 'off') {
                          void handleCloseWebSnapshots();
                          return;
                        }
                        void handleResumeWebSnapshots(nextMode);
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        className={SHARE_SELECT_TRIGGER_CLASS}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                        <SelectItem value="off">{t('workbench.cloud.webOff', '关闭')}</SelectItem>
                        <SelectItem value="public">
                          {t('workbench.cloud.snapshotAccessPublic', '公开访问')}
                        </SelectItem>
                        <SelectItem value="passcode">
                          {t('workbench.cloud.snapshotAccessPasscode', '凭访问码')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {snapshotAccessMode !== 'off' && (
                    <>
                      {/* Optional Row: 访问码 */}
                      {snapshotAccessMode === 'passcode' && (
                        <div className="flex items-center justify-between gap-2 px-3 py-2">
                          <span className="text-[12px] text-muted-foreground">
                            {t('workbench.cloud.snapshotPasscodeLabel', '访问码')}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Input
                              type="text"
                              size="xs"
                              disabled={creatingSnapshot || closingSnapshots}
                              value={snapshotPasscode}
                              maxLength={16}
                              onChange={(e) =>
                                setSnapshotPasscode(e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase())
                              }
                              placeholder={t('workbench.cloud.snapshotPasscodePlaceholder', '4-16位字符')}
                              aria-label={t('workbench.cloud.snapshotPasscodeLabel', '访问码')}
                              className="h-7 w-24 text-center font-mono text-[12px] tracking-[0.18em] uppercase"
                            />
                            <Tooltip content={t('workbench.cloud.snapshotRefreshPasscode', '随机生成访问码')}>
                              <button
                                type="button"
                                disabled={creatingSnapshot || closingSnapshots}
                                onClick={() => setSnapshotPasscode(generateLocalSnapshotPasscode(4))}
                                className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
                                aria-label={t('workbench.cloud.snapshotRefreshPasscode', '随机生成访问码')}
                              >
                                <RotateCw size={12.5} />
                              </button>
                            </Tooltip>
                          </div>
                        </div>
                      )}

                      {/* Row 2: 有效期 */}
                      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <span className="text-[12px] text-foreground">
                          {t('workbench.cloud.snapshotExpiry', '有效期')}
                        </span>
                        <Select
                          disabled={creatingSnapshot || closingSnapshots}
                          value={snapshotExpiry}
                          onValueChange={(val) => setSnapshotExpiry(val as WebSnapshotExpiryPreset)}
                        >
                          <SelectTrigger
                            size="sm"
                            className={SHARE_SELECT_TRIGGER_CLASS}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                            <SelectItem value="7">{t('workbench.cloud.snapshotExpiry7d', '7 天')}</SelectItem>
                            <SelectItem value="30">{t('workbench.cloud.snapshotExpiry30d', '30 天')}</SelectItem>
                            <SelectItem value="never">{t('workbench.cloud.snapshotExpiryNever', '永久')}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Row 3: 生成快照 */}
                      <div className="px-3 py-2.5">
                        <Button
                          type="button"
                          size="sm"
                          disabled={creatingSnapshot || closingSnapshots}
                          onClick={() => void handleCreateWebSnapshot()}
                          className="w-full"
                        >
                          {creatingSnapshot ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Globe size={13} />
                          )}
                          <span>
                            {creatingSnapshot
                              ? t('workbench.cloud.snapshotCreating', '正在生成快照…')
                              : t('workbench.cloud.snapshotCreateAction', '生成页面快照')}
                          </span>
                        </Button>
                      </div>
                    </>
                  )}
                </LiquidGlassSection>

                {/* Active snapshots list — each independently revocable */}
                {webSnapshots.length > 0 && (
                  <LiquidGlassSection divided padded={false}>
                    {webSnapshots.map((snap) => {
                      const snapUrl = resolveSnapshotUrl(snap);
                      const revoking = revokingSnapshotId === snap.id;
                      return (
                        <div
                          key={snap.id}
                          className="flex items-center justify-between gap-2 px-3 py-2"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] font-medium text-foreground">
                                {formatSnapshotTimestamp(snap.created_at)}
                              </span>
                              <span
                                className={
                                  !webSnapshotsEnabled
                                    ? 'rounded-full bg-black/[0.06] px-1.5 py-0.2 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.10]'
                                    : snap.access_mode === 'passcode'
                                      ? 'rounded-full bg-blue-500/15 px-1.5 py-0.2 font-mono text-[10px] font-medium text-blue-600 dark:text-blue-400'
                                      : 'rounded-full bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-medium text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {!webSnapshotsEnabled
                                  ? t('workbench.cloud.snapshotPausedBadge', '已暂停')
                                  : snap.access_mode === 'passcode'
                                    ? t('workbench.cloud.snapshotPasscodeBadge', {
                                        code: snap.passcode || '****',
                                        defaultValue: `访问码 ${snap.passcode || '****'}`,
                                      })
                                    : t('workbench.cloud.snapshotPublicBadge', '公开')}
                              </span>
                            </div>
                            <div
                              className={`text-[10.5px] ${
                                snap.expired ? 'text-destructive' : 'text-muted-foreground'
                              }`}
                            >
                              {formatSnapshotExpiryLabel(snap)}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            {snapUrl && !snap.expired && webSnapshotsEnabled && (
                              <Tooltip content={t('workbench.cloud.openWebLink', '在浏览器中打开')}>
                                <a
                                  href={snapUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="grid h-6 w-6 place-items-center rounded text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                                  aria-label={t('workbench.cloud.openWebLink', '在浏览器中打开')}
                                >
                                  <ArrowUpRight size={13.5} />
                                </a>
                              </Tooltip>
                            )}
                            <Tooltip
                              content={
                                snap.access_mode === 'passcode'
                                  ? t('workbench.cloud.copySnapshotWithCode', '复制链接和访问码')
                                  : t('workbench.cloud.copyWebLink', '复制网页链接')
                              }
                            >
                              <button
                                type="button"
                                disabled={!snapUrl}
                                onClick={() => void handleCopySnapshot(snap)}
                                className="grid h-6 w-6 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-40 dark:hover:bg-white/[0.08]"
                                aria-label={
                                  snap.access_mode === 'passcode'
                                    ? t('workbench.cloud.copySnapshotWithCode', '复制链接和访问码')
                                    : t('workbench.cloud.copyWebLink', '复制网页链接')
                                }
                              >
                                {copiedSnapshotId === snap.id ? (
                                  <Check size={12} className="text-emerald-600" />
                                ) : (
                                  <Copy size={12} />
                                )}
                              </button>
                            </Tooltip>
                            <Tooltip content={t('workbench.cloud.revokeSnapshot', '撤销此快照')}>
                              <button
                                type="button"
                                disabled={revoking}
                                onClick={() => void handleRevokeWebSnapshot(snap.id)}
                                className="grid h-6 w-6 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                                aria-label={t('workbench.cloud.revokeSnapshot', '撤销此快照')}
                              >
                                {revoking ? (
                                  <Loader2 size={11} className="animate-spin" />
                                ) : (
                                  <Trash2 size={12} />
                                )}
                              </button>
                            </Tooltip>
                          </div>
                        </div>
                      );
                    })}
                  </LiquidGlassSection>
                )}

                {/* Section 2.5: 搭子（企业级分层治理：内部范围 + 交互权限 + 外部策略与多伙伴邀请码） */}
                {workmateEnabled && (
                  <>
                <div className="flex items-center gap-1.5 px-1 pt-0.5 text-[11px] text-muted-foreground">
                  <span>{t('workbench.cloud.workmateSection', '搭子协作')}</span>
                  {effectiveWorkmateExternalEnabled && (
                    <span className="rounded-full bg-blue-500/15 px-1.5 py-0.2 text-[10px] font-medium text-blue-600 dark:text-blue-400">
                      {(effectiveWorkmateCard?.external_redaction_fields?.length ?? 0) > 0
                        ? t('workbench.cloud.workmateCrossOrgBadge', '外部脱敏')
                        : '外部协作'}
                    </span>
                  )}
                  {pendingWorkmateJoinCount > 0 && (
                    <span className="rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                      {pendingWorkmateJoinCount} 待审批
                    </span>
                  )}
                </div>

                <LiquidGlassSection divided padded={false}>
                  {/* Row 1: Internal Scope */}
                  <div className="px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[12px] text-foreground">
                        <MessagesSquare size={14} className="text-muted-foreground" />
                        <span>{t('workbench.cloud.workmateScopeLabel', '可用范围')}</span>
                      </div>
                      <Select
                        disabled={workmateControlsDisabled}
                        value={effectiveWorkmateInternalScope}
                        onValueChange={(val) => {
                          const nextScope = val as WorkmateInternalScope;
                          if (nextScope === 'custom') {
                            void openScopePicker({ kind: 'workmate' });
                            return;
                          }
                          if (nextScope === 'org') return;
                          void applyWorkmatePolicyChange({
                            internalScope: nextScope,
                            ...(nextScope === 'off' ? { externalEnabled: false } : {}),
                            toastMessage:
                              nextScope === 'off'
                                ? '已关闭搭子协作'
                                : '已设为仅自己可用搭子',
                          });
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          className={SHARE_SELECT_TRIGGER_CLASS}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                          <SelectItem value="off">关闭</SelectItem>
                          <SelectItem value="owner">仅自己</SelectItem>
                          {effectiveWorkmateInternalScope === 'org' && (
                            <SelectItem value="org">{t('workbench.cloud.scopeOrg', '企业全员')}</SelectItem>
                          )}
                          <SelectItem value="custom">指定范围</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {effectiveWorkmateInternalScope === 'custom' && (
                      <button
                        type="button"
                        disabled={workmateControlsDisabled}
                        onClick={() => void openScopePicker({ kind: 'workmate' })}
                        className="mt-2 flex w-full cursor-pointer items-center justify-between rounded-[10px] bg-black/[0.04] px-2.5 py-1.5 text-[11px] text-foreground transition-colors hover:bg-black/[0.07] disabled:opacity-60 dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                          <Users size={12} className="shrink-0 text-muted-foreground" />
                          <span className="truncate">
                            {workmateCustomDepartments.length === 0 && workmateCustomUserIds.length === 0
                              ? '点击勾选部门或成员'
                              : [
                                  workmateCustomDepartments.length > 0
                                    ? `${workmateCustomDepartments.length} 个部门`
                                    : '',
                                  workmateCustomUserIds.length > 0
                                    ? `${workmateCustomUserIds.length} 位成员`
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join('、')}
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary">
                          <span>调整</span>
                          <ChevronRight size={12} />
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Row 2: Unified Collaboration Permission (governs both internal & external) */}
                  {(effectiveWorkmateInternalScope !== 'off' || effectiveWorkmateExternalEnabled) && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div className="flex items-center gap-2 text-[12px] text-foreground">
                        <ShieldCheck size={14} className="text-muted-foreground" />
                        <span>协作权限</span>
                      </div>
                      <Select
                        disabled={workmateControlsDisabled}
                        value={effectiveWorkmateInteractionMode}
                        onValueChange={(val) => {
                          const mode = val as WorkmateInteractionMode;
                          void applyWorkmatePolicyChange({
                            interactionMode: mode,
                            externalInteractionMode: mode,
                            toastMessage:
                              mode === 'read_only'
                                ? '已设为仅查询（禁止发起数据变更）'
                                : '已设为可提变更（需负责人确认回执）',
                          });
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          className={SHARE_SELECT_TRIGGER_CLASS}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                          <SelectItem value="read_only">仅查询</SelectItem>
                          <SelectItem value="propose_mutations">可提变更（需确认）</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {/* Row 3: External Collaboration Toggle + Strategy Sub-View + Primary Invite Code */}
                  {(effectiveWorkmateInternalScope !== 'off' || effectiveWorkmateExternalEnabled) && (
                    <div className="space-y-2 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[12px] text-foreground">
                            <Globe size={14} className="shrink-0 text-muted-foreground" />
                            <span>外部协作</span>
                          </div>
                          {!orgAllowsExternalWorkmate && (
                            <div className="mt-0.5 pl-[22px] text-[10.5px] text-amber-600 dark:text-amber-400">
                              组织管理员已关闭外部协作
                            </div>
                          )}
                        </div>
                        <Switch
                          checked={effectiveWorkmateExternalEnabled}
                          disabled={
                            workmateControlsDisabled ||
                            (!effectiveWorkmateExternalEnabled && !orgAllowsExternalWorkmate)
                          }
                          aria-label="外部协作"
                          onCheckedChange={(checked) => {
                            const shouldPreselectRedaction =
                              checked &&
                              !effectiveWorkmateExternalEnabled &&
                              (effectiveWorkmateCard?.external_redaction_fields?.length ?? 0) === 0;
                            void applyWorkmatePolicyChange({
                              externalEnabled: checked,
                              ...(checked
                                ? {
                                    externalInteractionMode: effectiveWorkmateInteractionMode,
                                  }
                                : {}),
                              ...(shouldPreselectRedaction
                                ? {
                                    externalRedactionFields: [
                                      'unit_cost',
                                      'gross_margin',
                                      'internal_price',
                                    ],
                                  }
                                : {}),
                              toastMessage: checked
                                ? shouldPreselectRedaction
                                  ? '已开启外部协作（已预选屏蔽成本、毛利、内部价）'
                                  : '已开启外部协作'
                                : '已关闭外部协作',
                            });
                          }}
                        />
                      </div>

                      {effectiveWorkmateExternalEnabled && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setWorkmateExternalSubViewOpen(true);
                              void refreshWorkmateGovernance();
                            }}
                            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] bg-black/[0.04] px-2.5 py-2 text-left transition-colors hover:bg-black/[0.07] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
                          >
                            <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-foreground">
                              <SlidersHorizontal size={12.5} className="shrink-0 text-muted-foreground" />
                              <span className="truncate">
                                {(() => {
                                  const parts: string[] = [];
                                  const redactionCount =
                                    effectiveWorkmateCard?.external_redaction_fields?.length ?? 0;
                                  if (redactionCount > 0) parts.push(`屏蔽 ${redactionCount} 项`);
                                  if (effectiveWorkmateCard?.external_join_approval) {
                                    parts.push('加入需确认');
                                  }
                                  if (activePartnerCodeCount > 0) {
                                    parts.push(`${activePartnerCodeCount} 个专属码`);
                                  }
                                  return parts.length > 0 ? parts.join(' · ') : '安全与专属码';
                                })()}
                              </span>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary">
                              {pendingWorkmateJoinCount > 0 ? (
                                <span className="rounded-full bg-amber-500/18 px-1.5 py-0.2 text-[10px] text-amber-700 dark:text-amber-300">
                                  {pendingWorkmateJoinCount} 待批
                                </span>
                              ) : (
                                <span>管理</span>
                              )}
                              <ChevronRight size={12} />
                            </span>
                          </button>

                          <div className="flex items-center justify-between gap-2 rounded-[10px] bg-black/[0.04] px-2.5 py-1.5 dark:bg-white/[0.07]">
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <span className="shrink-0 text-[11px] text-muted-foreground">邀请码</span>
                              <span className="truncate font-mono text-[12px] font-medium text-foreground">
                                {effectiveWorkmateCard?.share_code || '正在生成…'}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <Tooltip content={t('workbench.cloud.copyWorkmateCode', '复制邀请码')}>
                                <button
                                  type="button"
                                  disabled={!effectiveWorkmateCard?.share_code}
                                  onClick={() => void handleCopyWorkmateCode()}
                                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-black/[0.05] hover:text-foreground disabled:opacity-40 dark:hover:bg-white/[0.08]"
                                  aria-label={t('workbench.cloud.copyWorkmateCode', '复制邀请码')}
                                >
                                  {copiedTarget === 'workmate' ? (
                                    <Check size={13} className="text-emerald-600" />
                                  ) : (
                                    <Copy size={13} />
                                  )}
                                </button>
                              </Tooltip>
                              <Tooltip content="重置邀请码（旧码立刻失效）">
                                <button
                                  type="button"
                                  disabled={!effectiveWorkmateCard?.share_code || rotatingWorkmateCode}
                                  onClick={() => void handleRotatePrimaryWorkmateCode()}
                                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-black/[0.05] hover:text-foreground disabled:opacity-40 dark:hover:bg-white/[0.08]"
                                  aria-label="重置邀请码"
                                >
                                  <RotateCw
                                    size={13}
                                    className={rotatingWorkmateCode ? 'animate-spin' : ''}
                                  />
                                </button>
                              </Tooltip>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </LiquidGlassSection>
                  </>
                )}

                {publishChannels.length > 0 && (
                  <>
                    <div className="px-1 pt-0.5 text-[11px] text-muted-foreground">
                      {t('workbench.cloud.externalWorkbenchesSection', '外部工作台')}
                    </div>

                    <LiquidGlassSection divided padded={false}>
                      {publishChannels.map((ch) => {
                        const pub = channelPubs[ch.id];
                        const visibility: ChannelVisibility = pub?.visibility ?? 'off';
                        const dataAccess: WebDataAccess = pub?.data_access ?? 'read';
                        const depts = pub?.department_ids ?? [];
                        const uids = pub?.user_ids ?? [];
                        const savingThis = savingChannelId === ch.id;

                        return (
                          <div key={ch.id} className="px-3 py-2.5" data-channel-row={ch.id}>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-[12px] text-foreground">
                                {isSafeChannelIconUrl(ch.icon_url) ? (
                                  <img src={ch.icon_url} alt="" className="size-4 shrink-0 object-contain" />
                                ) : (
                                  <LayoutGrid size={14} className="shrink-0 text-muted-foreground" />
                                )}
                                <span>{ch.name}</span>
                              </div>
                              <Select
                                disabled={savingThis}
                                value={visibility}
                                onValueChange={(val) => {
                                  const nextVis = val as ChannelVisibility;
                                  if (nextVis === 'custom') {
                                    void openScopePicker({ kind: 'channel', channel: ch });
                                    return;
                                  }
                                  if (nextVis === 'org') return;
                                  void applyChannelPublication(ch, {
                                    visibility: nextVis,
                                    dataAccess,
                                  });
                                }}
                              >
                                <SelectTrigger
                                  size="sm"
                                  aria-label={t('workbench.cloud.channelScopeAria', {
                                    name: ch.name,
                                    defaultValue: `${ch.name}可见范围`,
                                  })}
                                  className={SHARE_SELECT_TRIGGER_CLASS}
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                                  <SelectItem value="off">{t('workbench.cloud.channelOff', '未发布')}</SelectItem>
                                  {visibility === 'org' && (
                                    <SelectItem value="org">{t('workbench.cloud.channelOrg', '企业全员')}</SelectItem>
                                  )}
                                  <SelectItem value="custom">
                                    {t('workbench.cloud.channelCustom', '指定范围')}
                                  </SelectItem>
                                </SelectContent>
                              </Select>
                            </div>

                            {visibility === 'custom' && (
                              <button
                                type="button"
                                disabled={savingThis}
                                onClick={() => void openScopePicker({ kind: 'channel', channel: ch })}
                                className="mt-2 flex w-full cursor-pointer items-center justify-between rounded-[10px] bg-black/[0.04] px-2.5 py-1.5 text-[11px] text-foreground transition-colors hover:bg-black/[0.07] disabled:opacity-60 dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
                              >
                                <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                                  <Users size={12} className="shrink-0 text-muted-foreground" />
                                  <span className="truncate">
                                    {depts.length === 0 && uids.length === 0
                                      ? t('workbench.cloud.pickMembersOrDepts', '点击勾选部门或成员')
                                      : [
                                          depts.length > 0
                                            ? t('workbench.cloud.deptCount', {
                                                count: depts.length,
                                                defaultValue: `${depts.length} 个部门`,
                                              })
                                            : '',
                                          uids.length > 0
                                            ? t('workbench.cloud.memberCount', {
                                                count: uids.length,
                                                defaultValue: `${uids.length} 位成员`,
                                              })
                                            : '',
                                        ]
                                          .filter(Boolean)
                                          .join('、')}
                                  </span>
                                </span>
                                <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary">
                                  <span>{t('workbench.cloud.adjust', '调整')}</span>
                                  <ChevronRight size={12} />
                                </span>
                              </button>
                            )}

                            {visibility !== 'off' && (
                              <div className="mt-1.5 flex items-center justify-between gap-2 pl-[24px]">
                                <span className="text-[11.5px] text-muted-foreground">
                                  {t('workbench.cloud.channelPermission', '访问权限')}
                                </span>
                                <Select
                                  disabled={savingThis}
                                  value={dataAccess}
                                  onValueChange={(val) => {
                                    void applyChannelPublication(
                                      ch,
                                      {
                                        visibility,
                                        dataAccess: val as WebDataAccess,
                                        ...(visibility === 'custom'
                                          ? { departmentIds: depts, userIds: uids }
                                          : {}),
                                      },
                                      { toastKind: 'permission' },
                                    );
                                  }}
                                >
                                  <SelectTrigger
                                    size="sm"
                                    aria-label={t('workbench.cloud.channelPermissionAria', {
                                      name: ch.name,
                                      defaultValue: `${ch.name}访问权限`,
                                    })}
                                    className={SHARE_SELECT_TRIGGER_CLASS}
                                  >
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                                    <SelectItem value="read">{presetLabels.preview_only}</SelectItem>
                                    <SelectItem value="read_write">{presetLabels.collaborate}</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </LiquidGlassSection>
                  </>
                )}

                {templateLibraryCardNode}
              </>
            )
          ) : (
            /* Tab 2: 团队分享给我 */
            <>
              <LiquidGlassSection padded={false} className="p-3">
                <div className="text-[11px] font-medium text-foreground">
                  {t('workbench.cloud.openViaLink', '通过链接打开')}
                </div>
                <form
                  className="mt-1.5 flex gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!anySharedActionBusy && pasteTarget.trim()) {
                      void handleOpenByLink();
                    }
                  }}
                >
                  <Input
                    type="text"
                    size="xs"
                    disabled={anySharedActionBusy}
                    value={pasteTarget}
                    onChange={(e) => setPasteTarget(e.target.value)}
                    placeholder={t('workbench.cloud.linkPlaceholder', '粘贴链接或编号')}
                    className="min-w-0 flex-1 focus-visible:border-input"
                  />
                  <Button
                    type="submit"
                    size="xs"
                    disabled={anySharedActionBusy || !pasteTarget.trim()}
                    aria-busy={openingByLink || undefined}
                    className="relative shrink-0"
                  >
                    <span className={openingByLink ? 'invisible' : undefined}>
                      {t('workbench.cloud.openAction', '打开')}
                    </span>
                    {openingByLink && (
                      <Loader2 size={12} className="absolute inset-0 m-auto animate-spin" aria-hidden="true" />
                    )}
                  </Button>
                </form>
              </LiquidGlassSection>

              <LiquidGlassSection divided padded={false}>
                {sharedWithMe.length === 0 ? (
                  <div className="p-4 text-center text-[11px] text-muted-foreground">
                    {t('workbench.cloud.noSharedWorkbenches', '暂无同事分享给你的工作台')}
                  </div>
                ) : (
                  sharedWithMe.map((wb) => {
                    const isOpeningRow =
                      busyAction?.workbenchId === wb.id && busyAction.kind === 'open';
                    const isForkingRow =
                      busyAction?.workbenchId === wb.id && busyAction.kind === 'fork';
                    return (
                      <div key={wb.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-foreground">{wb.title}</div>
                          <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                            {wb.owner_display_name || wb.owner_username} ·{' '}
                            {formatSharePresetLabel(wb.access?.permission, wb.access?.data_access)}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={anySharedActionBusy}
                            aria-busy={isOpeningRow || undefined}
                            className="relative"
                            onClick={() => void handleOpenShared(wb)}
                          >
                            <span className={isOpeningRow ? 'invisible' : undefined}>
                              {t('workbench.cloud.openAction', '打开')}
                            </span>
                            {isOpeningRow && (
                              <Loader2
                                size={12}
                                className="absolute inset-0 m-auto animate-spin"
                                aria-hidden="true"
                              />
                            )}
                          </Button>
                          {wb.access?.permission === 'allow_fork' && (
                            <CopyWorkbenchMenuButton
                              label={t('workbench.cloud.copyAction', '复制一份')}
                              size="xs"
                              loading={isForkingRow}
                              disabled={anySharedActionBusy}
                              {...copyMenuProps}
                              onSelectMode={(mode) => void handleFork(wb, mode)}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </LiquidGlassSection>
            </>
          )}
        </div>
      ))}
    </LiquidGlassPopover>
  );
}
