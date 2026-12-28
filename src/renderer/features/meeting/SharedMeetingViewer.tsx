import { Clock, FileText, Users } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { MeetingDetail, MeetingSegment, SharedMeetingDetail } from '../../../shared/meeting';
import { MeetingSummaryPane } from './MeetingSummaryPane';

function formatTimestamp(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds > 0 ? `${seconds}s` : ''}`.trim();
  return `${seconds}s`;
}

type SharedMeetingViewerProps = {
  shared: SharedMeetingDetail;
  onSaveToLocal: () => void;
  savingToLocal: boolean;
  onOpenExternalUrl: (url: string) => void;
};

export function SharedMeetingViewer({
  shared,
  onSaveToLocal,
  savingToLocal,
  onOpenExternalUrl,
}: SharedMeetingViewerProps) {
  const { t, i18n } = useTranslation();

  const detailAdapter: MeetingDetail = useMemo(
    () => ({
      meeting: {
        id: shared.id,
        title: shared.title,
        source:
          shared.source === 'microphone' || shared.source === 'system' || shared.source === 'mixed'
            ? shared.source
            : 'mixed',
        status: 'completed',
        language: 'auto',
        translation_language: '',
        keep_audio: false,
        origin: 'import',
        audio_file_path: null,
        duration_ms: shared.duration_ms,
        summary: shared.summary,
        exports: [],
        cloud: null,
        error_message: null,
        created_at: shared.meeting_created_at || shared.created_at,
        updated_at: shared.updated_at,
        ended_at: shared.updated_at,
      },
      segments: shared.segments,
      suggestions: [],
    }),
    [shared],
  );

  const hasTranscript =
    shared.content_scope === 'summary_and_transcript' && shared.segments.length > 0;
  const ownerLabel =
    shared.owner_display_name || shared.owner_username || t('meeting.share.colleague');
  const createdLabel = new Date(shared.meeting_created_at || shared.created_at).toLocaleString(
    i18n.language,
    { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
  );

  const metaBanner = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-black/[0.06] bg-black/[0.02] px-6 py-2.5 text-[12px] text-muted-foreground dark:border-white/[0.08] dark:bg-white/[0.03]">
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground/80">
        <Users size={13} className="text-[#007aff] dark:text-[#0a84ff]" />
        <span>{t('meeting.share.sharedByInline', { owner: ownerLabel })}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <Clock size={12} />
        <span>{createdLabel}</span>
        {shared.duration_ms > 0 && <span>· {formatDuration(shared.duration_ms)}</span>}
      </span>
      <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] dark:bg-white/[0.08]">
        <FileText size={11} />
        <span>
          {hasTranscript ? t('meeting.share.scopeFull') : t('meeting.share.scopeSummaryOnly')}
        </span>
      </span>
    </div>
  );

  if (!hasTranscript) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {metaBanner}
        <div className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col overflow-hidden">
          <MeetingSummaryPane
            detail={detailAdapter}
            summarizing={false}
            readOnly
            onSaveToLocal={onSaveToLocal}
            savingToLocal={savingToLocal}
            exporters={[]}
            exportingTargetKey={null}
            preferredExportTarget="markdown"
            onUpdateSummary={() => undefined}
            onGenerateSummary={() => undefined}
            onExportToPlugin={() => undefined}
            onExportMarkdown={() => undefined}
            onOpenExternalUrl={onOpenExternalUrl}
            onRevealFile={() => undefined}
            onOpenPlugin={() => undefined}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {metaBanner}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left read-only transcript column */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-7 py-5">
          <h2 className="mb-4 text-[15px] font-semibold text-foreground">
            {t('meeting.share.transcriptTitle')}
          </h2>
          <div className="space-y-4">
            {shared.segments.map((seg: MeetingSegment) => (
              <div key={seg.id} className="space-y-1">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="font-medium text-foreground">{seg.speaker_name}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {formatTimestamp(seg.start_ms)}
                  </span>
                </div>
                <p className="text-[13.5px] leading-relaxed text-foreground/85">{seg.text}</p>
                {seg.translated_text && (
                  <p className="border-l-2 border-black/[0.10] pl-2.5 text-[12.5px] leading-relaxed text-muted-foreground dark:border-white/[0.14]">
                    {seg.translated_text}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Right summary column */}
        <div className="flex h-full min-h-0 w-[440px] max-w-[48%] shrink-0 overflow-hidden">
          <MeetingSummaryPane
            detail={detailAdapter}
            summarizing={false}
            readOnly
            onSaveToLocal={onSaveToLocal}
            savingToLocal={savingToLocal}
            exporters={[]}
            exportingTargetKey={null}
            preferredExportTarget="markdown"
            onUpdateSummary={() => undefined}
            onGenerateSummary={() => undefined}
            onExportToPlugin={() => undefined}
            onExportMarkdown={() => undefined}
            onOpenExternalUrl={onOpenExternalUrl}
            onRevealFile={() => undefined}
            onOpenPlugin={() => undefined}
          />
        </div>
      </div>
    </div>
  );
}
