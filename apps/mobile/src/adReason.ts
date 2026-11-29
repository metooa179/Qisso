import type { StringKey } from '@qisso/shared';

type Translate = (key: StringKey) => string;

/** Server reason codes from `/ads/reward-eligibility`, in the reader's words. */
export function adReason(reason: string | null, t: Translate): string {
  switch (reason) {
    case 'ad_free':
      return t('adUnlockAdFree');
    case 'daily_limit':
      return t('adUnlockDailyLimit');
    case 'placement_disabled':
    case 'writer_disabled':
      return t('adUnlockOff');
    default:
      return t('adUnlockFailed');
  }
}
