import { canAdmin } from '@qisso/shared';

/**
 * PRD §32: reading an account and reading a person's data are two different
 * permissions. Support needs to recognise the account in front of them; only an
 * admin who has been trusted with PII sees the address, the phone or the PAN.
 */
export function canSeePii(role: string | null | undefined): boolean {
  return canAdmin(role, 'PII');
}

/** `writer360@qisso.test` becomes `wr••••••@qisso.test`; the domain stays legible. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '•••';
  const name = email.slice(0, at);
  const domain = email.slice(at);
  const head = name.slice(0, 2);
  return `${head}${'•'.repeat(Math.max(2, name.length - head.length))}${domain}`;
}

/** The last three digits are enough for a support call, not enough to dial. */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  return `••••••${phone.slice(-3)}`;
}
