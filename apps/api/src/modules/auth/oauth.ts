import { createPrivateKey, sign } from 'node:crypto';
import { config } from '../../config.js';

export interface OAuthProfile {
  provider: 'google' | 'facebook' | 'apple';
  providerId: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  emailVerified: boolean;
}

/**
 * Server-side code exchange. The client never sees a provider token and never
 * tells us who it is — we ask the provider, then trust only that answer.
 */
export async function exchangeGoogleCode(code: string, redirectUri?: string): Promise<OAuthProfile> {
  const { clientId, clientSecret, redirectUri: configuredRedirect } = config.oauth.google;
  if (!clientId || !clientSecret) {
    throw new Error('Google sign-in is not configured on this server');
  }

  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri ?? configuredRedirect ?? `${config.appUrl}/login`,
      grant_type: 'authorization_code',
    }),
  });
  const tokens = (await tokenResponse.json().catch(() => ({}))) as {
    access_token?: string;
    error_description?: string;
  };
  if (!tokenResponse.ok || !tokens.access_token) {
    throw new Error(`Google code exchange failed: ${tokens.error_description ?? tokenResponse.status}`);
  }

  const infoResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const info = (await infoResponse.json().catch(() => ({}))) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  if (!infoResponse.ok || !info.email || !info.sub) {
    throw new Error('Google did not return an email for this account');
  }
  return {
    provider: 'google',
    providerId: info.sub,
    email: info.email.toLowerCase(),
    displayName: info.name ?? info.email.split('@')[0]!,
    avatarUrl: info.picture,
    emailVerified: Boolean(info.email_verified),
  };
}

export async function exchangeFacebookCode(code: string, redirectUri?: string): Promise<OAuthProfile> {
  const { appId, appSecret, redirectUri: configuredRedirect } = config.oauth.facebook;
  if (!appId || !appSecret) {
    throw new Error('Facebook sign-in is not configured on this server');
  }

  const tokenUrl = new URL('https://graph.facebook.com/v20.0/oauth/access_token');
  tokenUrl.searchParams.set('client_id', appId);
  tokenUrl.searchParams.set('client_secret', appSecret);
  tokenUrl.searchParams.set('redirect_uri', redirectUri ?? configuredRedirect ?? `${config.appUrl}/login`);
  tokenUrl.searchParams.set('code', code);

  const tokenResponse = await fetch(tokenUrl);
  const tokens = (await tokenResponse.json().catch(() => ({}))) as {
    access_token?: string;
    error?: { message?: string };
  };
  if (!tokenResponse.ok || !tokens.access_token) {
    throw new Error(`Facebook code exchange failed: ${tokens.error?.message ?? tokenResponse.status}`);
  }

  const profileUrl = new URL('https://graph.facebook.com/me');
  profileUrl.searchParams.set('fields', 'id,name,email,picture');
  profileUrl.searchParams.set('access_token', tokens.access_token);

  const profileResponse = await fetch(profileUrl);
  const profile = (await profileResponse.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    email?: string;
    picture?: { data?: { url?: string } };
  };
  if (!profileResponse.ok || !profile.id) throw new Error('Facebook did not return a profile');
  if (!profile.email) {
    throw new Error('This Facebook account shares no email address with Qisso');
  }
  return {
    provider: 'facebook',
    providerId: profile.id,
    email: profile.email.toLowerCase(),
    displayName: profile.name ?? profile.email.split('@')[0]!,
    avatarUrl: profile.picture?.data?.url,
    // Facebook only hands out verified addresses, so an email here is trustworthy.
    emailVerified: true,
  };
}

const b64url = (input: string | Buffer) =>
  Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The .p8 key is stored with escaped newlines in env vars; put them back. */
function appleKey(): string {
  return config.oauth.apple.privateKey!.replace(/\\n/g, '\n');
}

/**
 * Apple wants a JWT signed with the team's .p8 key as the client secret, valid
 * for at most six months. Minting it per exchange keeps the key server-side and
 * means no cron has to rotate a stored secret.
 */
export function appleClientSecret(): string {
  const { clientId, teamId, keyId } = config.oauth.apple;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      iss: teamId,
      iat: now,
      exp: now + 300,
      aud: 'https://appleid.apple.com',
      sub: clientId,
    }),
  );
  // ES256 wants the raw R||S pair, which is what ieee-p1363 produces.
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), {
    key: createPrivateKey(appleKey()),
    dsaEncoding: 'ieee-p1363',
  });
  return `${header}.${payload}.${b64url(signature)}`;
}

interface AppleIdToken {
  sub?: string;
  email?: string;
  email_verified?: boolean | string;
  is_private_email?: boolean | string;
}

/** Reads the payload of an id_token we just received over TLS from Apple itself. */
export function decodeAppleIdToken(idToken: string): AppleIdToken {
  const payload = idToken.split('.')[1];
  if (!payload) throw new Error('Apple returned a malformed identity token');
  return JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) as AppleIdToken;
}

/**
 * Sign in with Apple. The client sends the authorization code Apple handed it;
 * the server trades it for an id_token using a client secret it signs itself.
 * Apple only sends the name on the very first consent, so the client passes the
 * display name through and we fall back to the address when it is missing.
 */
export async function exchangeAppleCode(
  code: string,
  options: { redirectUri?: string; displayName?: string } = {},
): Promise<OAuthProfile> {
  const { clientId, teamId, keyId, privateKey, redirectUri: configuredRedirect } = config.oauth.apple;
  if (!clientId || !teamId || !keyId || !privateKey) {
    throw new Error('Apple sign-in is not configured on this server');
  }

  const response = await fetch('https://appleid.apple.com/auth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: appleClientSecret(),
      code,
      grant_type: 'authorization_code',
      redirect_uri: options.redirectUri ?? configuredRedirect ?? `${config.appUrl}/login`,
    }),
  });
  const tokens = (await response.json().catch(() => ({}))) as {
    id_token?: string;
    error?: string;
  };
  if (!response.ok || !tokens.id_token) {
    throw new Error(`Apple code exchange failed: ${tokens.error ?? response.status}`);
  }

  const claims = decodeAppleIdToken(tokens.id_token);
  if (!claims.sub || !claims.email) {
    throw new Error('Apple did not return an email for this account');
  }
  return {
    provider: 'apple',
    providerId: claims.sub,
    email: claims.email.toLowerCase(),
    displayName: options.displayName ?? claims.email.split('@')[0]!,
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
  };
}
