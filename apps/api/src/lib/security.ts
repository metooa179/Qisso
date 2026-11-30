import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { recordRequestEvent } from './securityEvents.js';

/**
 * PRD §43. Two different jobs live here:
 *
 * - headers that stop a browser from reinterpreting what we sent (nosniff, CSP,
 *   frame-ancestors), which matter most on `/uploads/*` where user bytes are served;
 * - the transport rules — HSTS and a redirect — that keep a bearer token off a
 *   plaintext hop, since anyone on the path would otherwise read it in full.
 */

const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
/** Uploads are images and video: they may render, they may not run anything. */
const UPLOAD_CSP = "default-src 'none'; img-src 'self'; media-src 'self'; sandbox";

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isUploadPath(url: string): boolean {
  return url.startsWith('/uploads/') || url.startsWith('/api/uploads/');
}

/** `req.protocol` already honours X-Forwarded-Proto because trustProxy is on. */
function isSecure(req: FastifyRequest): boolean {
  if (req.protocol === 'https') return true;
  const forwarded = req.headers['x-forwarded-proto'];
  const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return value?.split(',')[0]?.trim() === 'https';
}

function originAllowed(origin: string): boolean {
  const allowed = config.security.allowedOrigins;
  if (allowed.includes('*')) return true;
  return allowed.some((candidate) => candidate === origin);
}

/**
 * PRD §43 "CSRF protection where applicable". The API authenticates with a bearer
 * header, which a cross-site form cannot set, so there is no cookie to ride — but a
 * browser will happily attach an `Origin` header we did not ask for, and refusing
 * the mismatch costs nothing and closes the door if a cookie session is ever added.
 */
async function checkOrigin(req: FastifyRequest): Promise<void> {
  if (SAFE_METHODS.has(req.method)) return;
  const origin = req.headers.origin;
  if (!origin || originAllowed(origin)) return;
  // Webhooks are machine-to-machine and prove themselves with an HMAC instead.
  if (req.url.startsWith('/payments/webhook')) return;
  await recordRequestEvent(req, 'ORIGIN_REJECTED', {
    metadata: { origin, method: req.method, url: req.url.split('?')[0] },
  });
  const error = new Error(`Origin ${origin} is not allowed to change state here`);
  Object.assign(error, { statusCode: 403, code: 'origin_rejected' });
  throw error;
}

export function registerSecurity(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    if (config.security.forceHttps && !isSecure(req)) {
      // A redirect would replay a request body over the wire, so only reads are
      // moved; a write over plaintext is refused outright.
      if (SAFE_METHODS.has(req.method)) {
        const host = req.headers.host ?? '';
        reply.redirect(`https://${host}${req.url}`, 308);
        return;
      }
      const error = new Error('HTTPS is required for this request');
      Object.assign(error, { statusCode: 403, code: 'https_required' });
      throw error;
    }
    await checkOrigin(req);
  });

  app.addHook('onSend', async (req, reply: FastifyReply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header(
      'Permissions-Policy',
      'geolocation=(), microphone=(), camera=(), payment=(), usb=(), magnetometer=()',
    );
    reply.header('Content-Security-Policy', isUploadPath(req.url) ? UPLOAD_CSP : API_CSP);
    if (config.security.forceHttps) {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });
}

export { isSecure };
