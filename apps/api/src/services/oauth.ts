import { config } from '../config.js';

export interface OAuthProfile {
  provider: 'google' | 'facebook';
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
