import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Plus,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from '@motus-ai/seed-sdk';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import type { WorkbenchWorkmateGovernance } from '../../../shared/workmate-contracts';
import { LiquidGlassSection } from '../../components/LiquidGlass';
import { copyTextToClipboard } from '../../lib/clipboard';
import { userFacingErrorMessage } from '../../lib/errors';

const PRESET_REDACTION_FIELDS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'unit_cost', label: '成本' },
  { key: 'gross_margin', label: '毛利' },
  { key: 'internal_price', label: '内部价' },
  { key: 'unit_price', label: '单价' },
  { key: 'customer_phone', label: '手机号' },
  { key: 'contract_amount', label: '合同额' },
  { key: 'supplier_price', label: '采购价' },
];

type WorkbenchWorkmateGovernanceSubViewProps = {
  workbenchId: string;
  governance: WorkbenchWorkmateGovernance | null;
  loading: boolean;
  onUpdatePolicy: (patch: {
    externalJoinApproval?: boolean;
    externalRedactionFields?: string[];
  }) => Promise<void>;
  onRefresh: () => Promise<void>;
};

export function WorkbenchWorkmateGovernanceSubView({
  workbenchId,
  governance,
  loading,
  onUpdatePolicy,
  onRefresh,
}: WorkbenchWorkmateGovernanceSubViewProps) {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [redactionExpanded, setRedactionExpanded] = useState(false);
  const [customFieldDraft, setCustomFieldDraft] = useState('');
  const [showCreateCode, setShowCreateCode] = useState(false);
  const [partnerLabel, setPartnerLabel] = useState('');
  const [partnerExpiryDays, setPartnerExpiryDays] = useState<string>('never');
  const [creatingCode, setCreatingCode] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const card = governance?.share_card ?? null;
  const redactionFields = card?.external_redaction_fields ?? [];
  const activeInviteCodes = (governance?.invite_codes ?? []).filter((c) => !c.revoked_at);
  const pendingRequests = governance?.pending_join_requests ?? [];
  const externalRooms = (governance?.connected_rooms ?? []).filter(
    (room) => room.room_scope === 'cross_org',
  );

  const handleCopy = async (code: string) => {
    try {
      await copyTextToClipboard(code);
      setCopiedCode(code);
      toast.success('已复制邀请码');
      window.setTimeout(() => {
        setCopiedCode((cur) => (cur === code ? null : cur));
      }, 1800);
    } catch {
      toast.error('写入剪贴板失败');
    }
  };

  const handleRotatePrimary = async () => {
    if (rotating) return;
    setRotating(true);
    try {
      await window.motusSeed.workmateRotateShareCode({ workbenchId });
      await onRefresh();
      toast.success('已重置邀请码，旧码立即失效');
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setRotating(false);
    }
  };

  const toggleRedactionField = (fieldKey: string) => {
    const exists = redactionFields.includes(fieldKey);
    const next = exists
      ? redactionFields.filter((f) => f !== fieldKey)
      : [...redactionFields, fieldKey];
    void onUpdatePolicy({ externalRedactionFields: next });
  };

  const handleAddCustomField = () => {
    const clean = customFieldDraft.trim();
    if (!clean) return;
    if (redactionFields.includes(clean)) {
      setCustomFieldDraft('');
      return;
    }
    setCustomFieldDraft('');
    void onUpdatePolicy({ externalRedactionFields: [...redactionFields, clean] });
  };

  const handleCreatePartnerCode = async () => {
    const cleanLabel = partnerLabel.trim();
    if (!cleanLabel) {
      toast.info('请输入伙伴名称');
      return;
    }
    setCreatingCode(true);
    try {
      const expiresInDays =
        partnerExpiryDays === '7' ? 7 : partnerExpiryDays === '30' ? 30 : null;
      await window.motusSeed.workmateCreateInviteCode({
        workbenchId,
        label: cleanLabel,
        interactionMode: 'inherit',
        expiresInDays,
      });
      setPartnerLabel('');
      setPartnerExpiryDays('never');
      setShowCreateCode(false);
      await onRefresh();
      toast.success(`已生成「${cleanLabel}」专属码`);
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setCreatingCode(false);
    }
  };

  const handleRevokeCode = async (codeId: string) => {
    setBusyId(codeId);
    try {
      const res = await window.motusSeed.workmateRevokeInviteCode({
        codeId,
        disconnectRooms: true,
      });
      await onRefresh();
      toast.success(
        res.disconnected_room_ids.length > 0
          ? `已撤销邀请码并移出 ${res.disconnected_room_ids.length} 个外部群`
          : '已撤销专属邀请码',
      );
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewRequest = async (requestId: string, decision: 'approved' | 'rejected') => {
    setBusyId(requestId);
    try {
      await window.motusSeed.workmateReviewJoinRequest({ requestId, decision });
      await onRefresh();
      toast.success(decision === 'approved' ? '已同意接入' : '已拒绝申请');
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnectRoom = async (roomId: string) => {
    setBusyId(roomId);
    try {
      await window.motusSeed.workmateDisconnectRoom({ workbenchId, roomId });
      await onRefresh();
      toast.success('已移出该外部群');
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !governance) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
        <Loader2 size={14} className="animate-spin" />
        <span>加载中…</span>
      </div>
    );
  }

  return (
    <div className="max-h-[72vh] space-y-3 overflow-y-auto p-3.5 text-xs">
      {/* Pending approvals — shown ONLY when there are real pending requests */}
      {pendingRequests.length > 0 && (
        <div>
          <div className="mb-1 px-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
            待确认申请（{pendingRequests.length}）
          </div>
          <LiquidGlassSection divided padded={false}>
            {pendingRequests.map((req) => (
              <div key={req.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium text-foreground">
                    {req.requester_name}
                    {req.requester_org_name ? (
                      <span className="ml-1 font-normal text-muted-foreground">
                        @{req.requester_org_name}
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {req.requested_room_title || '外部协作群'}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busyId === req.id}
                    onClick={() => void handleReviewRequest(req.id, 'rejected')}
                  >
                    拒绝
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={busyId === req.id}
                    onClick={() => void handleReviewRequest(req.id, 'approved')}
                  >
                    同意
                  </Button>
                </div>
              </div>
            ))}
          </LiquidGlassSection>
        </div>
      )}

      {/* Compact external security — 2 clean rows; redaction details collapse by default */}
      <div>
        <div className="mb-1 px-1 text-[11px] text-muted-foreground">安全设置</div>
        <LiquidGlassSection divided padded={false}>
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <span className="text-[12px] text-foreground">加入需我确认</span>
            <Switch
              checked={Boolean(card?.external_join_approval)}
              disabled={!card}
              aria-label="加入需我确认"
              onCheckedChange={(checked) => void onUpdatePolicy({ externalJoinApproval: checked })}
            />
          </div>

          <div>
            <button
              type="button"
              onClick={() => setRedactionExpanded((prev) => !prev)}
              className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"
            >
              <span className="text-[12px] text-foreground">敏感信息屏蔽</span>
              <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
                <span>
                  {redactionFields.length > 0 ? `已选 ${redactionFields.length} 项` : '未设置'}
                </span>
                {redactionExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </span>
            </button>

            {redactionExpanded && (
              <div className="space-y-2 border-t border-black/[0.05] px-3 pt-2 pb-2.5 dark:border-white/[0.06]">
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_REDACTION_FIELDS.map((preset) => {
                    const active = redactionFields.includes(preset.key);
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        disabled={!card}
                        onClick={() => toggleRedactionField(preset.key)}
                        className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11px] transition-colors ${
                          active
                            ? 'bg-foreground text-background'
                            : 'bg-black/[0.05] text-foreground/75 hover:bg-black/[0.09] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]'
                        }`}
                      >
                        {active && <Check size={10} />}
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                  {redactionFields
                    .filter((k) => !PRESET_REDACTION_FIELDS.some((p) => p.key === k))
                    .map((customKey) => (
                      <span
                        key={customKey}
                        className="inline-flex h-6 items-center gap-1 rounded-full bg-foreground px-2.5 text-[11px] text-background"
                      >
                        <span>{customKey}</span>
                        <button
                          type="button"
                          disabled={!card}
                          onClick={() => toggleRedactionField(customKey)}
                          aria-label={`移除 ${customKey}`}
                          className="opacity-75 hover:opacity-100"
                        >
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddCustomField();
                  }}
                  className="flex h-8 items-center gap-1 rounded-[9px] border border-input/90 bg-background pl-2.5 pr-1 dark:bg-input/25"
                >
                  <input
                    type="text"
                    value={customFieldDraft}
                    onChange={(e) => setCustomFieldDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && e.nativeEvent.isComposing) {
                        e.preventDefault();
                      }
                    }}
                    placeholder="添加其他屏蔽字段"
                    aria-label="添加其他屏蔽字段"
                    className="h-full min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!card || !customFieldDraft.trim()}
                    className="inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] bg-foreground px-2.5 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-35"
                  >
                    添加
                  </button>
                </form>
              </div>
            )}
          </div>
        </LiquidGlassSection>
      </div>

      {/* Invite codes — single clean default row + on-demand "+ 专属码" disclosure */}
      <div>
        <div className="mb-1 flex items-center justify-between px-1">
          <span className="text-[11px] text-muted-foreground">邀请码</span>
          <button
            type="button"
            onClick={() => setShowCreateCode((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-0.5 text-[11px] font-medium text-primary hover:opacity-80"
          >
            {!showCreateCode && <Plus size={11.5} />}
            <span>{showCreateCode ? '收起' : '专属码'}</span>
          </button>
        </div>

        <LiquidGlassSection divided padded={false}>
          {showCreateCode && (
            <div className="px-3 py-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCreatePartnerCode();
                }}
                className="flex h-8 items-center gap-1 rounded-[9px] border border-input/90 bg-background pr-1 pl-1 dark:bg-input/25"
              >
                <Select value={partnerExpiryDays} onValueChange={setPartnerExpiryDays}>
                  <SelectTrigger
                    size="sm"
                    aria-label="邀请码有效期"
                    className="h-6 w-auto shrink-0 gap-0.5 rounded-[6px] border-transparent bg-transparent px-1.5 text-[11.5px] text-muted-foreground shadow-none hover:bg-accent/60 hover:text-foreground dark:bg-transparent"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent
                    align="start"
                    className="w-max min-w-[var(--radix-select-trigger-width)] whitespace-nowrap"
                  >
                    <SelectItem value="never">长期</SelectItem>
                    <SelectItem value="7">7 天</SelectItem>
                    <SelectItem value="30">30 天</SelectItem>
                  </SelectContent>
                </Select>
                <span className="h-3.5 w-px shrink-0 bg-border" aria-hidden="true" />
                <input
                  type="text"
                  autoFocus
                  value={partnerLabel}
                  disabled={creatingCode}
                  onChange={(e) => setPartnerLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setShowCreateCode(false);
                      return;
                    }
                    if (e.key === 'Enter' && e.nativeEvent.isComposing) {
                      e.preventDefault();
                    }
                  }}
                  placeholder="伙伴名称"
                  aria-label="伙伴名称"
                  className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-[12px] text-foreground placeholder:text-muted-foreground outline-none"
                />
                <button
                  type="submit"
                  disabled={creatingCode || !partnerLabel.trim()}
                  className="inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-[6px] bg-foreground px-2.5 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-35"
                >
                  {creatingCode ? <Loader2 size={11} className="animate-spin" /> : '生成'}
                </button>
              </form>
            </div>
          )}

          {card?.share_code && (
            <div className="flex items-center justify-between gap-2 px-3 py-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="shrink-0 text-[11.5px] text-muted-foreground">通用</span>
                <span className="truncate font-mono text-[12px] font-medium text-foreground">
                  {card.share_code}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Tooltip content="复制">
                  <button
                    type="button"
                    onClick={() => void handleCopy(card.share_code)}
                    className="rounded p-1 text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                    aria-label="复制默认邀请码"
                  >
                    {copiedCode === card.share_code ? (
                      <Check size={13} className="text-emerald-600" />
                    ) : (
                      <Copy size={13} />
                    )}
                  </button>
                </Tooltip>
                <Tooltip content="重置（旧码立即失效）">
                  <button
                    type="button"
                    disabled={rotating}
                    onClick={() => void handleRotatePrimary()}
                    className="rounded p-1 text-muted-foreground hover:bg-black/[0.05] hover:text-foreground disabled:opacity-40 dark:hover:bg-white/[0.08]"
                    aria-label="重置默认邀请码"
                  >
                    <RotateCw size={13} className={rotating ? 'animate-spin' : ''} />
                  </button>
                </Tooltip>
              </div>
            </div>
          )}

          {activeInviteCodes.map((ic) => (
            <div key={ic.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[12px] font-medium text-foreground">{ic.label}</span>
                  {ic.expires_at && (
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">
                      至 {new Date(ic.expires_at).toLocaleDateString('zh-CN')}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                  {ic.code}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Tooltip content="复制">
                  <button
                    type="button"
                    onClick={() => void handleCopy(ic.code)}
                    className="rounded p-1 text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                    aria-label={`复制 ${ic.label}`}
                  >
                    {copiedCode === ic.code ? (
                      <Check size={12.5} className="text-emerald-600" />
                    ) : (
                      <Copy size={12.5} />
                    )}
                  </button>
                </Tooltip>
                <Tooltip content="撤销邀请码">
                  <button
                    type="button"
                    disabled={busyId === ic.id}
                    onClick={() => void handleRevokeCode(ic.id)}
                    className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                    aria-label={`撤销 ${ic.label}`}
                  >
                    {busyId === ic.id ? (
                      <Loader2 size={12.5} className="animate-spin" />
                    ) : (
                      <Trash2 size={12.5} />
                    )}
                  </button>
                </Tooltip>
              </div>
            </div>
          ))}
        </LiquidGlassSection>
      </div>

      {/* Connected external rooms — hidden completely when empty (zero noise!) */}
      {externalRooms.length > 0 && (
        <div>
          <div className="mb-1 px-1 text-[11px] text-muted-foreground">
            已接入外部群（{externalRooms.length}）
          </div>
          <LiquidGlassSection divided padded={false}>
            {externalRooms.map((room) => (
              <div
                key={room.room_id}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium text-foreground">
                    {room.room_title}
                  </div>
                  {room.external_org_names.length > 0 && (
                    <div className="truncate text-[10.5px] text-muted-foreground">
                      {room.external_org_names.join('、')}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busyId === room.room_id}
                  onClick={() => void handleDisconnectRoom(room.room_id)}
                  className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-45"
                >
                  {busyId === room.room_id ? '处理中…' : '移除'}
                </button>
              </div>
            ))}
          </LiquidGlassSection>
        </div>
      )}
    </div>
  );
}
