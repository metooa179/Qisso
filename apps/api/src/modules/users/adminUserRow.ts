import { userStatus, type AdminUserRow } from '@qisso/shared';
import { canSeePii, maskEmail } from '../../lib/pii.js';

/** The one shape every user-management response uses, list rows and action replies alike. */
export function adminUserRow(
  user: {
    id: string;
    email: string;
    displayName: string;
    role: string;
    locale: string;
    banned: boolean;
    bannedUntil: Date | null;
    deletedAt: Date | null;
    verified: boolean;
    verifiedTier: string | null;
    createdAt: Date;
  },
  options: { coins?: number; viewerRole?: string | null } = {},
): AdminUserRow {
  const piiVisible = canSeePii(options.viewerRole);
  return {
    id: user.id,
    email: piiVisible ? user.email : maskEmail(user.email),
    displayName: user.displayName,
    role: user.role,
    locale: user.locale,
    banned: user.banned,
    status: userStatus(user),
    piiVisible,
    verified: user.verified,
    verifiedTier: (user.verifiedTier as AdminUserRow['verifiedTier']) ?? null,
    coins: options.coins ?? 0,
    createdAt: user.createdAt.toISOString(),
  };
}
