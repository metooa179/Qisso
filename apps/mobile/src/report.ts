import { Alert } from 'react-native';
import {
  REPORT_REASONS_BY_TARGET,
  type ReportReason,
  type ReportTarget,
  type StringKey,
} from '@qisso/shared';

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

/**
 * The native shell has no room for a category form, so the reason is the first
 * tap and the report goes out immediately. Categories come from the shared table.
 */
export function askReportReason(
  targetType: ReportTarget,
  t: (key: StringKey) => string,
  onPick: (reason: ReportReason) => void,
): void {
  Alert.alert(t('reportTitle'), t('reportReason'), [
    ...REPORT_REASONS_BY_TARGET[targetType].map((reason) => ({
      text: t(REASON_LABEL[reason]),
      onPress: () => onPick(reason),
    })),
    { text: t('cancel'), style: 'cancel' as const },
  ]);
}
