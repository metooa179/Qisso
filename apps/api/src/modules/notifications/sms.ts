import { config } from '../../config.js';

export interface SmsDelivery {
  sent: boolean;
  provider: 'msg91' | 'twilio' | 'none';
  /** Set when the gateway answered with an id we can chase in their dashboard. */
  reference?: string;
}

/** MSG91 and Twilio both want a bare number with the country code. */
export function e164(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

export function smsConfigured(): boolean {
  if (config.sms.provider === 'msg91') {
    return Boolean(config.sms.msg91.authKey && config.sms.msg91.templateId);
  }
  if (config.sms.provider === 'twilio') {
    const { accountSid, authToken, from } = config.sms.twilio;
    return Boolean(accountSid && authToken && from);
  }
  return false;
}

async function sendMsg91(phone: string, code: string): Promise<SmsDelivery> {
  const { authKey, templateId, senderId } = config.sms.msg91;
  const url = new URL('https://control.msg91.com/api/v5/otp');
  url.searchParams.set('template_id', templateId ?? '');
  url.searchParams.set('mobile', e164(phone).replace('+', ''));
  url.searchParams.set('authkey', authKey ?? '');
  url.searchParams.set('otp', code);
  if (senderId) url.searchParams.set('sender', senderId);

  const response = await fetch(url, { method: 'POST' });
  const body = (await response.json().catch(() => ({}))) as { type?: string; message?: string };
  if (!response.ok || body.type === 'error') {
    throw new Error(`MSG91 rejected the OTP: ${body.message ?? response.status}`);
  }
  return { sent: true, provider: 'msg91', reference: body.message };
}

async function sendTwilio(phone: string, code: string): Promise<SmsDelivery> {
  const { accountSid, authToken, from } = config.sms.twilio;
  const body = new URLSearchParams({
    To: e164(phone),
    From: from ?? '',
    Body: `${code} is your Qisso code. It expires in 5 minutes.`,
  });
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    },
  );
  const payload = (await response.json().catch(() => ({}))) as { sid?: string; message?: string };
  if (!response.ok) throw new Error(`Twilio rejected the OTP: ${payload.message ?? response.status}`);
  return { sent: true, provider: 'twilio', reference: payload.sid };
}

/**
 * Sends a login OTP. With no gateway configured this throws in production — a
 * silent "code sent" that never arrives is worse than a loud failure — and in
 * development it reports `sent: false` so the route can hand the code back.
 */
export async function sendOtp(phone: string, code: string): Promise<SmsDelivery> {
  if (config.sms.provider === 'msg91' && smsConfigured()) return sendMsg91(phone, code);
  if (config.sms.provider === 'twilio' && smsConfigured()) return sendTwilio(phone, code);
  if (config.isProduction) {
    throw new Error('No SMS gateway configured: set SMS_PROVIDER plus its credentials');
  }
  return { sent: false, provider: 'none' };
}
