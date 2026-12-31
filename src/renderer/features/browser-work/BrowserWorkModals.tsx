import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bookmark,
  Copy,
  Download,
  FolderOpen,
  Globe,
  History,
  KeyRound,
  Loader2,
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
  const { t } = useTranslation();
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
  const uniqueOutputKinds = Array.from(new Set(draftPlaybook.outputs.map((out) => out.kind)));

  const handleDiscard = () => {
    if (saving) return;
    void window.motusSeed.browserWorkRecordingCancel();
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t('browserWork.modals.playbookNameRequired'));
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
      toast.success(t('browserWork.modals.playbookSavedToast'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('browserWork.modals.playbookSaveFailed'));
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
                {t('browserWork.modals.savePlaybookTitle')}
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
                  ? t('browserWork.modals.riskExternalImpact')
                  : draftPlaybook.risk_level === 'write'
                    ? t('browserWork.modals.riskWrite')
                    : t('browserWork.modals.riskRead')}
              </span>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={handleDiscard}
              aria-label={t('browserWork.common.close')}
              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <X size={15} />
            </button>
          </div>

          <div className="mt-3.5 max-h-[calc(88vh-132px)] space-y-3 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div className="space-y-2.5">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {t('browserWork.modals.playbookNameLabel')}
                </span>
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
                  placeholder={t('browserWork.modals.playbookNamePlaceholder')}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {t('browserWork.modals.playbookDescLabel')}
                  <span className="ml-1 font-normal text-muted-foreground/70">
                    {t('browserWork.modals.optionalSuffix')}
                  </span>
                </span>
                <Input
                  type="text"
                  maxLength={200}
                  disabled={saving}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder={t('browserWork.modals.playbookDescPlaceholder')}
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
                    <span className="text-muted-foreground">{t('browserWork.modals.paramBadge')}</span>
                    <code className="font-mono text-[10.5px]">{`{{${param.key}}}`}</code>
                  </span>
                ))}
                {uniqueOutputKinds.map((kind) => (
                  <span
                    key={kind}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300"
                  >
                    <span>
                      {t('browserWork.modals.outputPrefix', {
                        kind:
                          kind === 'file'
                            ? t('browserWork.modals.outputFile')
                            : kind === 'table'
                              ? t('browserWork.modals.outputTable')
                              : t('browserWork.modals.outputText'),
                      })}
                    </span>
                  </span>
                ))}
                {draftPlaybook.steps.some((s) => s.action === 'handover_login') && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-[11px] text-blue-700 dark:text-blue-300">
                    <ShieldCheck size={11.5} />
                    <span>{t('browserWork.modals.noPasswordRecorded')}</span>
                  </span>
                )}
              </div>
            )}

            <div className="rounded-xl border border-border/70 bg-muted/25 p-3">
              <div className="mb-2 text-xs font-medium text-muted-foreground">
                {hasAnySnapshot
                  ? t('browserWork.modals.recordedStepsTitle', { count: draftPlaybook.steps.length })
                  : t('browserWork.modals.actionStepsTitle', { count: draftPlaybook.steps.length })}
              </div>
              <div className="space-y-2">
                {zoomedStep && (
                  <div className="rounded-xl border border-border/75 bg-background p-2">
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-foreground">{zoomedStep.intent}</span>
                      <button
                        type="button"
                        aria-label={t('browserWork.modals.collapsePreview')}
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
                      label={t('browserWork.modals.saveWithSnapshotsLabel')}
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
              {t('browserWork.modals.discard')}
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              disabled={saving || !name.trim()}
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              <span>
                {saving
                  ? t('browserWork.modals.saving')
                  : t('browserWork.modals.savePlaybookButton')}
              </span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </DialogRoot>
  );
}

export function BrowserWorkModals({ state }: { state: BrowserWorkStateSnapshot }) {
  const { t } = useTranslation();
  const panel = state.modalPanel;
  const [credentials, setCredentials] = useState<BrowserCredentialSummary[]>([]);
  const [historyItems, setHistoryItems] = useState<BrowserHistoryEntry[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [deleteSourceCsv, setDeleteSourceCsv] = useState(true);
  const [importing, setImporting] = useState(false);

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
      toast.success(
        t('browserWork.modals.importBookmarksSuccess', {
          source: source === 'chrome' ? 'Chrome' : 'Edge',
          count: res.importedCount,
        }),
      );
      close();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('browserWork.modals.importBookmarksFailed'),
      );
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
        res.deletedSourceFile
          ? t('browserWork.modals.importPasswordsSuccessDeleted', {
              imported: res.importedCount,
              updated: res.updatedCount,
            })
          : t('browserWork.modals.importPasswordsSuccess', {
              imported: res.importedCount,
              updated: res.updatedCount,
            }),
      );
      close();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('browserWork.modals.importPasswordsFailed'),
      );
    } finally {
      setImporting(false);
    }
  };

  const handleCopySettingsUrl = (url: string) => {
    void window.motusWindow.copyText(url);
    toast.success(t('browserWork.modals.copiedSettingsUrl'));
  };

  const modalMeta: Record<
    Exclude<NonNullable<BrowserWorkStateSnapshot['modalPanel']>, 'save-playbook'>,
    { title: string; icon: typeof Upload }
  > = {
    'import-bookmarks': { title: t('browserWork.modals.importBookmarksTitle'), icon: Bookmark },
    'import-passwords': { title: t('browserWork.modals.importPasswordsTitle'), icon: Upload },
    passwords: { title: t('browserWork.modals.passwordsTitle'), icon: KeyRound },
    downloads: { title: t('browserWork.modals.downloadsTitle'), icon: Download },
    history: { title: t('browserWork.modals.historyTitle'), icon: History },
    'clear-data': { title: t('browserWork.modals.clearDataTitle'), icon: Trash2 },
  };
  const { title: modalTitle, icon: ModalIcon } = modalMeta[panel];

  return (
    <DialogRoot
      open
      onOpenChange={(open) => {
        if (!open && !importing) close();
      }}
    >
      <DialogContent
        hideClose
        aria-describedby={undefined}
        className="max-w-[540px] gap-0 bg-card p-5"
        onEscapeKeyDown={(event) => {
          if (importing) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (importing) event.preventDefault();
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <DialogTitle className="m-0 flex items-center gap-2 text-sm font-semibold text-foreground">
            <ModalIcon size={15} strokeWidth={1.85} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{modalTitle}</span>
          </DialogTitle>
          <button
            type="button"
            disabled={importing}
            onClick={close}
            aria-label={t('browserWork.common.close')}
            className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <X size={15} />
          </button>
        </div>

        <div className="mt-3.5 max-h-[calc(88vh-100px)] overflow-y-auto text-[13px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(panel === 'import-bookmarks' || panel === 'import-passwords') && (
            <div className="space-y-3.5">
              {/* Bookmarks section */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/25 px-3.5 py-3">
                <div className="font-medium text-foreground">
                  {t('browserWork.modals.importBookmarksSection')}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={importing}
                    onClick={() => void handleImportBookmarks('chrome')}
                    className="h-[30px] rounded-[8px] px-3 text-xs"
                  >
                    {t('browserWork.modals.importFromChrome')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={importing}
                    onClick={() => void handleImportBookmarks('edge')}
                    className="h-[30px] rounded-[8px] px-3 text-xs"
                  >
                    {t('browserWork.modals.importFromEdge')}
                  </Button>
                </div>
              </div>

              {/* Password import section */}
              <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5">
                <div className="font-medium text-foreground">
                  {t('browserWork.modals.importSavedPasswordsSection')}
                </div>
                <ol className="mt-2 space-y-2 text-[12px] text-muted-foreground">
                  <li className="flex items-center justify-between gap-2">
                    <span>{t('browserWork.modals.importPasswordsStep1')}</span>
                    <div className="flex shrink-0 gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => handleCopySettingsUrl('chrome://password-manager/settings')}
                        className="h-6 gap-1 rounded-md px-2 text-[11px]"
                      >
                        <Copy size={10.5} /> Chrome
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => handleCopySettingsUrl('edge://wallet/passwords')}
                        className="h-6 gap-1 rounded-md px-2 text-[11px]"
                      >
                        <Copy size={10.5} /> Edge
                      </Button>
                    </div>
                  </li>
                  <li>{t('browserWork.modals.importPasswordsStep2')}</li>
                  <li>{t('browserWork.modals.importPasswordsStep3')}</li>
                </ol>

                <div className="mt-3">
                  <Checkbox
                    checked={deleteSourceCsv}
                    onCheckedChange={(checked) => setDeleteSourceCsv(Boolean(checked))}
                    label={t('browserWork.modals.deleteSourceCsvLabel')}
                  />
                </div>

                <Button
                  type="button"
                  size="sm"
                  disabled={importing}
                  onClick={() => void handlePickAndImportCsv()}
                  className="mt-3 h-[33px] rounded-[9px]"
                >
                  <Upload size={13.5} /> {t('browserWork.modals.pickCsvButton')}
                </Button>
              </div>
            </div>
          )}

          {panel === 'passwords' && (
            <div className="space-y-3">
              {credentials.length > 0 ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-muted-foreground">
                      {t('browserWork.modals.savedCredentialsCount', { count: credentials.length })}
                    </span>
                    <button
                      type="button"
                      onClick={() => void window.motusSeed.browserWorkSetModalPanel('import-passwords')}
                      className="cursor-pointer text-[12px] font-medium text-[#007aff] hover:underline dark:text-[#0a84ff]"
                    >
                      {t('browserWork.modals.batchImport')}
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {credentials.map((cred) => (
                      <div
                        key={cred.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border/65 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium">{cred.label}</div>
                          <div className="truncate text-[11.5px] text-muted-foreground">
                            {cred.username || t('browserWork.modals.missingUsername')} · {cred.origin}
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t('browserWork.modals.deleteCredentialAria')}
                          onClick={async () => {
                            await window.motusSeed.browserWorkDeleteCredential(cred.id);
                            setCredentials(await window.motusSeed.browserWorkListCredentials());
                          }}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center rounded-xl border border-border/70 bg-muted/25 px-4 py-8 text-center">
                  <div className="text-[13px] font-medium text-foreground">
                    {t('browserWork.modals.noCredentialsTitle')}
                  </div>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    {t('browserWork.modals.noCredentialsDesc')}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void window.motusSeed.browserWorkSetModalPanel('import-passwords')}
                    className="mt-3.5 h-[32px] rounded-[9px]"
                  >
                    <Upload size={13.5} /> {t('browserWork.modals.importFromBrowser')}
                  </Button>
                </div>
              )}
            </div>
          )}

          {panel === 'downloads' && (
            <div className="space-y-2">
              {state.downloads.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-muted-foreground">
                  {t('browserWork.modals.noDownloads')}
                </div>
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
                          ? t('browserWork.modals.downloadCompleted')
                          : dl.state === 'progressing'
                            ? t('browserWork.modals.downloadProgressing', {
                                percent: Math.round(
                                  (dl.receivedBytes / Math.max(1, dl.totalBytes)) * 100,
                                ),
                              })
                            : t('browserWork.modals.downloadInterrupted')}
                      </div>
                    </div>
                    {dl.savePath && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => void window.motusSeed.browserWorkRevealDownload(dl.id)}
                        className="shrink-0 gap-1 rounded-[8px]"
                      >
                        <FolderOpen size={13} /> {t('browserWork.modals.revealInFolder')}
                      </Button>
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
                placeholder={t('browserWork.modals.searchHistoryPlaceholder')}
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
                    className="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-muted"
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
                  <div className="py-8 text-center text-[12px] text-muted-foreground">
                    {t('browserWork.modals.noHistory')}
                  </div>
                )}
              </div>
            </div>
          )}

          {panel === 'clear-data' && (
            <div className="space-y-3">
              <p className="text-[12.5px] text-muted-foreground">
                {t('browserWork.modals.clearDataDescription')}
              </p>
              <div className="space-y-2.5 rounded-xl border border-border/70 p-3">
                {[
                  { key: 'cache', label: t('browserWork.modals.clearCache'), checked: clearCache, set: setClearCache },
                  { key: 'history', label: t('browserWork.modals.clearHistory'), checked: clearHistory, set: setClearHistory },
                  { key: 'cookies', label: t('browserWork.modals.clearCookies'), checked: clearCookies, set: setClearCookies },
                  { key: 'storage', label: t('browserWork.modals.clearStorage'), checked: clearStorage, set: setClearStorage },
                  { key: 'downloads', label: t('browserWork.modals.clearDownloads'), checked: clearDownloads, set: setClearDownloads },
                ].map((opt) => (
                  <div key={opt.key}>
                    <Checkbox
                      checked={opt.checked}
                      onCheckedChange={(checked) => opt.set(Boolean(checked))}
                      label={opt.label}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={close}
                  className="h-[33px] rounded-[9px] px-[15px]"
                >
                  {t('browserWork.common.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={async () => {
                    await window.motusSeed.browserWorkClearData({
                      cookies: clearCookies,
                      cache: clearCache,
                      storage: clearStorage,
                      history: clearHistory,
                      downloads: clearDownloads,
                    });
                    toast.success(t('browserWork.modals.clearDataSuccess'));
                    close();
                  }}
                  className="h-[33px] rounded-[9px] px-[15px]"
                >
                  {t('browserWork.modals.clearDataButton')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </DialogRoot>
  );
}
