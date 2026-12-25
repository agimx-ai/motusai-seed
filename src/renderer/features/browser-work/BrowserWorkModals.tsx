import { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Copy,
  Download,
  FolderOpen,
  Globe,
  History,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from '@motus-ai/seed-sdk';
import {
  Button,
  Checkbox,
  DialogContent,
  DialogRoot,
  DialogTitle,
  Input,
  SearchInput,
} from '@motus-ai/seed-sdk/react';
import type {
  BrowserCredentialSummary,
  BrowserHistoryEntry,
  BrowserPlaybook,
  BrowserPlaybookStepSnapshot,
  BrowserWorkStateSnapshot,
} from '../../../shared/browser-work';
import { PlaybookStepThumbnail } from './PlaybookStepThumbnail';

function SavePlaybookDialog({
  draftPlaybook,
  snapshots,
}: {
  draftPlaybook: BrowserPlaybook;
  snapshots: Record<string, BrowserPlaybookStepSnapshot>;
}) {
  const [name, setName] = useState(draftPlaybook.name);
  const [description, setDescription] = useState(draftPlaybook.description || '');
  const [saveWithSnapshots, setSaveWithSnapshots] = useState(true);
  const [previewStepId, setPreviewStepId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const lastDraftIdRef = useRef(draftPlaybook.id);

  useEffect(() => {
    if (lastDraftIdRef.current !== draftPlaybook.id) {
      lastDraftIdRef.current = draftPlaybook.id;
      setName(draftPlaybook.name);
      setDescription(draftPlaybook.description || '');
      setSaveWithSnapshots(true);
      setPreviewStepId(null);
      setSaving(false);
      setError('');
    }
  }, [draftPlaybook.description, draftPlaybook.id, draftPlaybook.name]);

  const hasAnySnapshot = Object.values(snapshots).some((s) => Boolean(s.data_url || s.redacted_reason));
  const zoomedStep = previewStepId
    ? draftPlaybook.steps.find((s) => s.id === previewStepId) ?? null
    : null;
  const hasMetadataPills =
    draftPlaybook.inputs.length > 0 ||
    draftPlaybook.outputs.length > 0 ||
    draftPlaybook.steps.some((s) => s.action === 'handover_login');

  const handleDiscard = () => {
    if (saving) return;
    void window.motusSeed.browserWorkRecordingCancel();
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请输入剧本名称。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await window.motusSeed.browserWorkPlaybookSave({
        playbook: {
          ...draftPlaybook,
          name: trimmedName,
          description: description.trim() || draftPlaybook.description,
        },
        includeSnapshots: saveWithSnapshots,
      });
      toast.success('代劳剧本已保存');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存剧本失败，请重试。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogRoot
      open
      onOpenChange={(open) => {
        if (!open && !saving) handleDiscard();
      }}
    >
      <DialogContent
        hideClose
        aria-describedby={undefined}
        className="max-w-lg gap-0 bg-card p-5"
        onEscapeKeyDown={(event) => {
          if (saving) {
            event.preventDefault();
            return;
          }
          if (previewStepId) {
            event.preventDefault();
            setPreviewStepId(null);
          }
        }}
        onPointerDownOutside={(event) => {
          if (saving) event.preventDefault();
        }}
      >
        <form onSubmit={(event) => void handleSave(event)} className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <DialogTitle className="m-0 text-sm font-semibold text-foreground">
                保存代劳剧本
              </DialogTitle>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  draftPlaybook.risk_level === 'external_impact'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : draftPlaybook.risk_level === 'write'
                      ? 'bg-blue-500/12 text-blue-700 dark:text-blue-300'
                      : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {draftPlaybook.risk_level === 'external_impact'
                  ? '含提交/发送'
                  : draftPlaybook.risk_level === 'write'
                    ? '含页面写入'
                    : '只读抓取'}
              </span>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={handleDiscard}
              aria-label="关闭"
              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <X size={15} />
            </button>
          </div>

          <div className="mt-3.5 max-h-[calc(88vh-132px)] space-y-3 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div className="space-y-2.5">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">剧本名称</span>
                <Input
                  type="text"
                  autoFocus
                  maxLength={80}
                  disabled={saving}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (error) setError('');
                  }}
                  placeholder="例如：每日抓取待发货订单"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  用途说明
                  <span className="ml-1 font-normal text-muted-foreground/70">（选填）</span>
                </span>
                <Input
                  type="text"
                  maxLength={200}
                  disabled={saving}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="简述这个流程做什么、产出什么数据"
                />
              </label>
            </div>

            {hasMetadataPills && (
              <div className="flex flex-wrap items-center gap-1.5">
                {draftPlaybook.inputs.map((param) => (
                  <span
                    key={param.key}
                    className="inline-flex items-center gap-1 rounded-full border border-border/75 bg-muted/60 px-2 py-0.5 text-[11px] text-foreground/85"
                  >
                    <span className="text-muted-foreground">参数</span>
                    <code className="font-mono text-[10.5px]">{`{{${param.key}}}`}</code>
                  </span>
                ))}
                {draftPlaybook.outputs.map((out) => (
                  <span
                    key={out.key}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300"
                  >
                    <span>
                      输出 · {out.kind === 'file' ? '下载文件' : out.kind === 'table' ? '结构化表格' : '文本/回执'}
                    </span>
                  </span>
                ))}
                {draftPlaybook.steps.some((s) => s.action === 'handover_login') && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-[11px] text-blue-700 dark:text-blue-300">
                    <ShieldCheck size={11.5} />
                    <span>密码已脱敏隔离，回放时由你安全登录</span>
                  </span>
                )}
              </div>
            )}

            <div className="rounded-xl border border-border/70 bg-muted/25 p-3">
              <div className="mb-2 text-xs font-medium text-muted-foreground">
                已提纯步骤（共 {draftPlaybook.steps.length} 步）
              </div>
              <div className="space-y-2">
                {zoomedStep && (
                  <div className="rounded-xl border border-border/75 bg-background p-2">
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-foreground">{zoomedStep.intent}</span>
                      <button
                        type="button"
                        aria-label="收起预览"
                        onClick={() => setPreviewStepId(null)}
                        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <PlaybookStepThumbnail
                      step={zoomedStep}
                      snapshot={snapshots[zoomedStep.id]}
                      size="lg"
                    />
                  </div>
                )}

                {hasAnySnapshot ? (
                  <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {draftPlaybook.steps.map((step, idx) => {
                      const snap = snapshots[step.id];
                      const activeZoom = previewStepId === step.id;
                      return (
                        <button
                          key={step.id}
                          type="button"
                          onClick={() =>
                            setPreviewStepId((prev) => (prev === step.id ? null : step.id))
                          }
                          className={`flex w-[138px] shrink-0 cursor-pointer flex-col gap-1.5 rounded-xl border bg-background p-1.5 text-left transition-colors ${
                            activeZoom
                              ? 'border-foreground/45 ring-1 ring-foreground/20'
                              : 'border-border/70 hover:border-foreground/25'
                          }`}
                        >
                          <PlaybookStepThumbnail step={step} snapshot={snap} size="sm" />
                          <div className="flex items-start gap-1 px-0.5">
                            <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums text-muted-foreground">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="line-clamp-2 min-w-0 flex-1 text-[11px] leading-snug text-foreground/90">
                              {step.intent}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <ol className="m-0 max-h-[148px] space-y-1.5 overflow-y-auto p-0 text-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {draftPlaybook.steps.map((step, idx) => (
                      <li key={step.id} className="flex items-start gap-2 text-foreground/90">
                        <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-[10px] font-semibold tabular-nums text-foreground/75">
                          {idx + 1}
                        </span>
                        <span className="min-w-0 flex-1 leading-snug">{step.intent}</span>
                      </li>
                    ))}
                  </ol>
                )}

                {hasAnySnapshot && (
                  <div className="pt-1">
                    <Checkbox
                      checked={saveWithSnapshots}
                      disabled={saving}
                      onCheckedChange={(checked) => setSaveWithSnapshots(Boolean(checked))}
                      label="随剧本保存步骤快照图（可随时清除）"
                    />
                  </div>
                )}
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                {error}
              </div>
            )}
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              disabled={saving}
              onClick={handleDiscard}
            >
              放弃
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              disabled={saving || !name.trim()}
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              <span>{saving ? '保存中…' : '保存剧本'}</span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </DialogRoot>
  );
}

export function BrowserWorkModals({ state }: { state: BrowserWorkStateSnapshot }) {
  const panel = state.modalPanel;
  const [credentials, setCredentials] = useState<BrowserCredentialSummary[]>([]);
  const [historyItems, setHistoryItems] = useState<BrowserHistoryEntry[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [deleteSourceCsv, setDeleteSourceCsv] = useState(true);
  const [importing, setImporting] = useState(false);

  // Manual add credential form
  const [newUrl, setNewUrl] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Clear data checkboxes
  const [clearCookies, setClearCookies] = useState(false);
  const [clearCache, setClearCache] = useState(true);
  const [clearStorage, setClearStorage] = useState(false);
  const [clearHistory, setClearHistory] = useState(true);
  const [clearDownloads, setClearDownloads] = useState(false);

  useEffect(() => {
    if (panel === 'passwords') {
      void window.motusSeed.browserWorkListCredentials().then(setCredentials).catch(() => undefined);
    } else if (panel === 'history') {
      void window.motusSeed.browserWorkListHistory(historyQuery, 150).then(setHistoryItems).catch(() => undefined);
    }
  }, [panel, historyQuery]);

  useEffect(() => {
    if (!panel || panel === 'save-playbook') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        void window.motusSeed.browserWorkSetModalPanel(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [panel]);

  if (!panel) return null;

  if (panel === 'save-playbook') {
    const draftPlaybook = !state.recording?.active ? (state.recording?.draftPlaybook ?? null) : null;
    if (!draftPlaybook) return null;
    return (
      <SavePlaybookDialog
        draftPlaybook={draftPlaybook}
        snapshots={state.recording?.snapshots ?? {}}
      />
    );
  }

  const close = () => void window.motusSeed.browserWorkSetModalPanel(null);

  const handleImportBookmarks = async (source: 'chrome' | 'edge') => {
    setImporting(true);
    try {
      const res = await window.motusSeed.browserWorkImportBookmarks(source);
      toast.success(`已从 ${source === 'chrome' ? 'Chrome' : 'Edge'} 导入 ${res.importedCount} 条书签`);
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导入书签失败');
    } finally {
      setImporting(false);
    }
  };

  const handlePickAndImportCsv = async () => {
    setImporting(true);
    try {
      const picked = await window.motusSeed.browserWorkPickCsvFile();
      if (!picked.filePath) return;
      const res = await window.motusSeed.browserWorkImportPasswordsCsv({
        filePath: picked.filePath,
        deleteSourceAfterImport: deleteSourceCsv,
      });
      toast.success(
        `已加密导入 ${res.importedCount} 条、更新 ${res.updatedCount} 条密码${
          res.deletedSourceFile ? '，并已删除原明文 CSV' : ''
        }`,
      );
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导入密码 CSV 失败');
    } finally {
      setImporting(false);
    }
  };

  const handleSaveManualCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUrl.trim() || !newPassword) return;
    try {
      await window.motusSeed.browserWorkSaveCredential({
        url: newUrl.trim(),
        label: newLabel.trim() || undefined,
        username: newUsername.trim(),
        password: newPassword,
      });
      setNewUrl('');
      setNewLabel('');
      setNewUsername('');
      setNewPassword('');
      setCredentials(await window.motusSeed.browserWorkListCredentials());
      toast.success('已加密保存到本机密码本');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败');
    }
  };

  const handleCopySettingsUrl = (url: string) => {
    void window.motusWindow.copyText(url);
    toast.success(`已复制 ${url}，请粘贴到对应浏览器地址栏打开`);
  };

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="flex max-h-[82vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-2xl">
        {/* Modal Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/70 px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            {panel === 'import-bookmarks' && (
              <>
                <Bookmark size={16} /> 导入浏览器书签
              </>
            )}
            {panel === 'import-passwords' && (
              <>
                <Upload size={16} /> 导入书签与浏览器密码 CSV
              </>
            )}
            {panel === 'passwords' && (
              <>
                <KeyRound size={16} /> 密码和自动填充（本机加密）
              </>
            )}
            {panel === 'downloads' && (
              <>
                <Download size={16} /> 下载记录
              </>
            )}
            {panel === 'history' && (
              <>
                <History size={16} /> 历史记录
              </>
            )}
            {panel === 'clear-data' && (
              <>
                <Trash2 size={16} /> 清除浏览数据
              </>
            )}
          </div>
          <button
            type="button"
            onClick={close}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X size={15} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 text-[13px]">
          {(panel === 'import-bookmarks' || panel === 'import-passwords') && (
            <div className="space-y-4">
              {/* Bookmarks section */}
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5">
                <div className="font-medium">一键导入明文书签（Chrome / Edge）</div>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  仅只读解析收藏夹书签，不触碰外部浏览器加密 Cookie 或系统钥匙串。
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => void handleImportBookmarks('chrome')}
                    className="rounded-full border border-border bg-background px-3.5 py-1.5 text-[12.5px] font-medium hover:bg-muted disabled:opacity-50"
                  >
                    从 Chrome 导入书签
                  </button>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => void handleImportBookmarks('edge')}
                    className="rounded-full border border-border bg-background px-3.5 py-1.5 text-[12.5px] font-medium hover:bg-muted disabled:opacity-50"
                  >
                    从 Edge 导入书签
                  </button>
                </div>
              </div>

              {/* CSV Password Migration Wizard */}
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5">
                <div className="font-medium">3 步迁移浏览器已保存密码（官方 CSV 合规导入）</div>
                <ol className="mt-2 space-y-2 text-[12px] text-muted-foreground">
                  <li className="flex items-center justify-between gap-2">
                    <span>1. 在原浏览器打开密码设置页，点击「导出密码 → 下载文件」</span>
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        onClick={() => handleCopySettingsUrl('chrome://password-manager/settings')}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted"
                      >
                        <Copy size={10.5} /> Chrome
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopySettingsUrl('edge://wallet/passwords')}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-foreground hover:bg-muted"
                      >
                        <Copy size={10.5} /> Edge
                      </button>
                    </div>
                  </li>
                  <li>2. 点击下方按钮选择导出的 CSV（兼容 Chrome / Edge / Safari / 1Password / Bitwarden）</li>
                  <li>3. Seed 将使用操作系统级加密存储入库，自动填充时明文密码绝不发给 AI</li>
                </ol>

                <div className="mt-3">
                  <Checkbox
                    checked={deleteSourceCsv}
                    onCheckedChange={(checked) => setDeleteSourceCsv(Boolean(checked))}
                    label="导入完成后立即删除磁盘上的原明文 CSV 文件（推荐）"
                  />
                </div>

                <Button
                  type="button"
                  size="sm"
                  disabled={importing}
                  onClick={() => void handlePickAndImportCsv()}
                  className="mt-3"
                >
                  <Upload size={13.5} /> 选择密码 CSV 文件并加密导入
                </Button>
              </div>
            </div>
          )}

          {panel === 'passwords' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-muted-foreground">
                  已安全保存 {credentials.length} 条（明文密码不展示且不向大模型暴露）
                </span>
                <button
                  type="button"
                  onClick={() => void window.motusSeed.browserWorkSetModalPanel('import-passwords')}
                  className="text-[12px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  批量导入 CSV
                </button>
              </div>

              <form onSubmit={handleSaveManualCredential} className="grid grid-cols-2 gap-2 rounded-xl border border-border/70 bg-muted/20 p-3">
                <Input
                  type="text"
                  size="sm"
                  required
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="网站地址（如 oa.company.com）"
                />
                <Input
                  type="text"
                  size="sm"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="站点名称（可选）"
                />
                <Input
                  type="text"
                  size="sm"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="账号 / 邮箱 / 手机号"
                />
                <Input
                  type="password"
                  size="sm"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="密码"
                />
                <Button type="submit" size="sm" className="col-span-2">
                  <Plus size={13} /> 添加凭据到本机加密库
                </Button>
              </form>

              <div className="space-y-1.5">
                {credentials.map((cred) => (
                  <div
                    key={cred.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border/65 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{cred.label}</div>
                      <div className="truncate text-[11.5px] text-muted-foreground">
                        {cred.username || '(无用户名)'} · {cred.origin}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await window.motusSeed.browserWorkDeleteCredential(cred.id);
                        setCredentials(await window.motusSeed.browserWorkListCredentials());
                      }}
                      className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
                {credentials.length === 0 && (
                  <div className="py-6 text-center text-[12px] text-muted-foreground">暂无已保存密码</div>
                )}
              </div>
            </div>
          )}

          {panel === 'downloads' && (
            <div className="space-y-2">
              {state.downloads.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-muted-foreground">本次会话暂无下载记录</div>
              ) : (
                state.downloads.map((dl) => (
                  <div
                    key={dl.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border/65 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{dl.filename}</div>
                      <div className="text-[11.5px] text-muted-foreground">
                        {dl.state === 'completed'
                          ? '已完成'
                          : dl.state === 'progressing'
                            ? `下载中 ${Math.round((dl.receivedBytes / Math.max(1, dl.totalBytes)) * 100)}%`
                            : '已中断'}
                      </div>
                    </div>
                    {dl.savePath && (
                      <button
                        type="button"
                        onClick={() => void window.motusSeed.browserWorkRevealDownload(dl.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[12px] hover:bg-muted"
                      >
                        <FolderOpen size={13} /> 显示文件
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {panel === 'history' && (
            <div className="space-y-3">
              <SearchInput
                size="sm"
                value={historyQuery}
                onValueChange={setHistoryQuery}
                placeholder="搜索访问过的网址或标题..."
              />
              <div className="space-y-1">
                {historyItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      close();
                      void window.motusSeed.browserWorkNavigate({ url: item.url });
                    }}
                    className="flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-muted"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {item.faviconUrl ? (
                        <img
                          src={item.faviconUrl}
                          alt=""
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = 'none';
                          }}
                          className="h-4 w-4 shrink-0 rounded-[4px] object-contain"
                        />
                      ) : (
                        <Globe size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground/65" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate font-medium">{item.title}</div>
                        <div className="truncate text-[11.5px] text-muted-foreground">{item.url}</div>
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {new Date(item.visitedAt).toLocaleDateString()}
                    </span>
                  </button>
                ))}
                {historyItems.length === 0 && (
                  <div className="py-8 text-center text-[12px] text-muted-foreground">暂无历史记录</div>
                )}
              </div>
            </div>
          )}

          {panel === 'clear-data' && (
            <div className="space-y-3">
              <p className="text-[12.5px] text-muted-foreground">
                仅清理「代劳」内置浏览器的独立分区数据，不会影响系统 Chrome/Edge 或 Seed 账号登录态。
              </p>
              <div className="space-y-2.5 rounded-xl border border-border/70 p-3">
                {[
                  { label: '缓存与临时文件', checked: clearCache, set: setClearCache },
                  { label: '浏览历史记录', checked: clearHistory, set: setClearHistory },
                  { label: '网站登录 Cookie（清理后需重新登录网站）', checked: clearCookies, set: setClearCookies },
                  { label: 'LocalStorage / IndexedDB 站点数据', checked: clearStorage, set: setClearStorage },
                  { label: '下载列表记录（不删已下载文件）', checked: clearDownloads, set: setClearDownloads },
                ].map((opt) => (
                  <div key={opt.label}>
                    <Checkbox
                      checked={opt.checked}
                      onCheckedChange={(checked) => opt.set(Boolean(checked))}
                      label={opt.label}
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={close}
                  className="rounded-full px-3.5 py-1.5 text-[12.5px] text-muted-foreground hover:bg-muted"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await window.motusSeed.browserWorkClearData({
                      cookies: clearCookies,
                      cache: clearCache,
                      storage: clearStorage,
                      history: clearHistory,
                      downloads: clearDownloads,
                    });
                    toast.success('已清理选中的浏览数据');
                    close();
                  }}
                  className="rounded-full bg-destructive px-4 py-1.5 text-[12.5px] font-medium text-destructive-foreground hover:opacity-90"
                >
                  立即清理
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
