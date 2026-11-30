import { useState } from 'react';
import { REPORT_REASONS_BY_TARGET, type ReportReason, type ReportTarget, type StringKey } from '@qisso/shared';
import { api, errorMessage } from '../lib/api';
import { usePrefs } from '../lib/prefs';
import { Icon } from './Icon';
import { Modal } from './UI';

const REASON_LABEL: Record<ReportReason, StringKey> = {
  COPYRIGHT: 'reportReasonCopyright',
  PLAGIARISM: 'reportReasonPlagiarism',
  ABUSE: 'reportReasonAbuse',
  HARASSMENT: 'reportReasonHarassment',
  HATE_SPEECH: 'reportReasonHate',
  THREATS: 'reportReasonThreats',
  FRAUD: 'reportReasonFraud',
  ILLEGAL: 'reportReasonIllegal',
  SPAM: 'reportReasonSpam',
  ADULT: 'reportReasonAdult',
  SELF_HARM: 'reportReasonSelfHarm',
  MISINFORMATION: 'reportReasonMisinformation',
  IMPERSONATION: 'reportReasonImpersonation',
  OTHER: 'reportReasonOther',
};

const TARGET_TITLE: Record<ReportTarget, StringKey> = {
  STORY: 'reportStoryTitle',
  CHAPTER: 'reportChapterTitle',
  COMMENT: 'reportCommentTitle',
  POST: 'reportPostTitle',
  USER: 'reportProfile',
  GROUP: 'reportTitle',
  MESSAGE: 'reportMessageTitle',
};

/**
 * One dialog for every surface. The categories come from the shared table, so the
 * client cannot offer a reason the server would reject.
 */
export function ReportDialog({
  open,
  targetType,
  targetId,
  onClose,
}: {
  open: boolean;
  targetType: ReportTarget;
  targetId: string;
  onClose: () => void;
}) {
  const { t } = usePrefs();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const close = () => {
    setReason(null);
    setDetails('');
    setError('');
    setSent(false);
    onClose();
  };

  const submit = async () => {
    if (!reason || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.report({
        targetType,
        targetId,
        reason,
        details: details.trim().length >= 3 ? details.trim() : undefined,
      });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title={t(TARGET_TITLE[targetType])} onClose={close}>
      {sent ? (
        <div className="space-y-4">
          <p className="rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-400">
            {t('reportSent')}
          </p>
          <button onClick={close} className="btn-primary w-full py-2.5 text-sm">
            {t('closeAction')}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-ink-500">{t('reportReason')}</p>
          <div className="flex flex-wrap gap-1.5">
            {REPORT_REASONS_BY_TARGET[targetType].map((item) => (
              <button
                key={item}
                onClick={() => setReason(item)}
                aria-pressed={reason === item}
                className={`rounded-full px-3 py-1.5 text-[11px] font-semibold ${
                  reason === item
                    ? 'bg-coral-500/20 text-coral-400'
                    : 'bg-ink-200 text-ink-600 hover:text-ink-900'
                }`}
              >
                {t(REASON_LABEL[item])}
              </button>
            ))}
          </div>

          <label className="block text-xs text-ink-500" htmlFor="report-details">
            {t('reportDetailsLabel')}
          </label>
          <textarea
            id="report-details"
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            rows={3}
            maxLength={2000}
            placeholder={t('reportDetailsPlaceholder')}
            className="w-full rounded-xl border border-ink-300 bg-ink-100 px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
          />

          {error && <p className="text-[11px] text-coral-400">{error}</p>}

          <div className="flex gap-2">
            <button onClick={close} className="btn-quiet flex-1 py-2.5 text-sm">
              {t('cancel')}
            </button>
            <button
              onClick={() => void submit()}
              disabled={!reason || busy}
              className="flex-1 rounded-full bg-coral-500 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {t('reportSubmit')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** The small flag button that opens the dialog, so each surface stays a one-liner. */
export function ReportButton({
  targetType,
  targetId,
  label,
  className = 'btn-quiet px-2',
}: {
  targetType: ReportTarget;
  targetId: string;
  label?: string;
  className?: string;
}) {
  const { t } = usePrefs();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={className}
        aria-label={t(TARGET_TITLE[targetType])}
        title={t(TARGET_TITLE[targetType])}
      >
        <Icon name="alert" size={16} />
        {label ? <span className="ml-1 text-[11px]">{label}</span> : null}
      </button>
      <ReportDialog
        open={open}
        targetType={targetType}
        targetId={targetId}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
