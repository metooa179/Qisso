import { config } from '../../config.js';

export interface MailResult {
  sent: boolean;
  provider: 'resend' | 'log';
  /** Link is logged in development so the flow can be finished without a mailbox. */
  link?: string;
}

async function deliver(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<MailResult> {
  if (config.mail.provider === 'resend' && config.mail.resendApiKey) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.mail.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.mail.from,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Resend rejected the mail: ${response.status} ${detail}`);
    }
    return { sent: true, provider: 'resend' };
  }

  if (config.isProduction) {
    throw new Error('No mail provider configured: set MAIL_PROVIDER=resend and RESEND_API_KEY');
  }
  return { sent: false, provider: 'log' };
}

function shell(title: string, body: string, action: { label: string; href: string }): string {
  return `<div style="font-family:Georgia,serif;max-width:520px;margin:0 auto;padding:24px">
  <p style="letter-spacing:.3em;color:#b8860b;font-size:12px;margin:0 0 8px">QISSO</p>
  <h1 style="font-size:22px;margin:0 0 12px">${title}</h1>
  <p style="line-height:1.6;color:#333">${body}</p>
  <p style="margin:24px 0"><a href="${action.href}" style="background:#b8860b;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">${action.label}</a></p>
  <p style="font-size:12px;color:#888">If the button does not work, open ${action.href}</p>
</div>`;
}

export async function sendVerificationMail(to: string, token: string): Promise<MailResult> {
  const link = `${config.appUrl}/verify-email?token=${encodeURIComponent(token)}`;
  const result = await deliver({
    to,
    subject: 'Confirm your Qisso email',
    text: `Confirm your Qisso email: ${link}`,
    html: shell(
      'Confirm your email',
      'One tap confirms this address, so password resets and payout receipts reach you.',
      { label: 'Confirm email', href: link },
    ),
  });
  return { ...result, link };
}

export async function sendPasswordResetMail(to: string, token: string): Promise<MailResult> {
  const link = `${config.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const result = await deliver({
    to,
    subject: 'Reset your Qisso password',
    text: `Reset your Qisso password: ${link} (valid for 30 minutes)`,
    html: shell('Reset your password', 'This link works once and expires in 30 minutes.', {
      label: 'Choose a new password',
      href: link,
    }),
  });
  return { ...result, link };
}

/**
 * Sent when an account signs in from a device it has never used. The owner is the
 * only person who can act on it, so the mail says what to do rather than only
 * what happened.
 */
export async function sendNewDeviceMail(
  to: string,
  info: { device: string; ip?: string | null },
): Promise<MailResult> {
  const when = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const where = info.ip ? ` from ${info.ip}` : '';
  return deliver({
    to,
    subject: 'New sign-in to your Qisso account',
    text: `A new device signed in to your Qisso account: ${info.device}${where} at ${when} UTC. If this was not you, change your password and sign out every device.`,
    html: shell(
      'New sign-in to your account',
      `A new device signed in: <b>${escapeHtml(info.device)}</b>${escapeHtml(where)} at ${when} UTC.
       If this was not you, change your password and use "sign out everywhere".`,
      { label: 'Review your account', href: `${config.appUrl}/settings` },
    ),
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
