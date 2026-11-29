import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  BOT_LANGUAGES,
  CONTENT_LANGUAGES,
  SYSTEM_LANGUAGES,
  isRtlLanguage,
} from '@qisso/shared';
import { prisma } from '../src/lib/db.js';
import { makeApp, registerUser, resetDb } from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb();
});

describe('language options', () => {
  it('offers exactly Hindi and English as the system language', () => {
    expect(SYSTEM_LANGUAGES.map((language) => language.code)).toEqual(['hi', 'en']);
  });

  it('offers the PRD\'s eighteen languages as the rachana language', () => {
    expect(CONTENT_LANGUAGES.map((language) => language.code)).toEqual([
      'hi',
      'en',
      'ur',
      'bn',
      'mr',
      'gu',
      'pa',
      'ta',
      'te',
      'kn',
      'ml',
      'or',
      'as',
      'ne',
      'es',
      'fr',
      'ar',
      'pt',
    ]);
    for (const language of SYSTEM_LANGUAGES) {
      expect(CONTENT_LANGUAGES.some((entry) => entry.code === language.code)).toBe(true);
    }
    expect(CONTENT_LANGUAGES.map((language) => language.code)).not.toContain('sa');
  });

  it('marks the right-to-left scripts so readers can flip the layout', () => {
    expect(isRtlLanguage('ur')).toBe(true);
    expect(isRtlLanguage('ar')).toBe(true);
    expect(isRtlLanguage('hi')).toBe(false);
    expect(isRtlLanguage('es')).toBe(false);
  });

  it('gives the bot the same eighteen languages as the writing picker', () => {
    expect(BOT_LANGUAGES.map((language) => language.code)).toEqual(
      CONTENT_LANGUAGES.map((language) => language.code),
    );
  });
});

describe('account languages', () => {
  it('keeps the two picks apart on register', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        email: 'tamil@qisso.test',
        password: 'password123',
        displayName: 'தமிழ் பாடகர்',
        locale: 'en',
        contentLocale: 'ta',
      },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json() as { user: { locale: string; contentLocale: string } };
    expect(body.user.locale).toBe('en');
    expect(body.user.contentLocale).toBe('ta');
  });

  it('refuses an interface language outside Hindi and English', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        email: 'marathi-ui@qisso.test',
        password: 'password123',
        displayName: 'मराठी UI',
        locale: 'mr',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toContain('locale');
  });

  it('still accepts Marathi as a rachana language', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        email: 'marathi-story@qisso.test',
        password: 'password123',
        displayName: 'मराठी लेखक',
        locale: 'hi',
        contentLocale: 'mr',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().user.contentLocale).toBe('mr');
  });

  it('updates the rachana language without touching the interface language', async () => {
    const reader = await registerUser(app, { email: 'switch@qisso.test' });

    const patched = await app.inject({
      method: 'PATCH',
      url: '/me',
      headers: reader.auth,
      payload: { locale: 'en', contentLocale: 'bn' },
    });

    expect(patched.statusCode).toBe(200);
    expect(patched.json().locale).toBe('en');
    expect(patched.json().contentLocale).toBe('bn');

    const me = await app.inject({ method: 'GET', url: '/me', headers: reader.auth });
    expect(me.json().contentLocale).toBe('bn');
  });

  it('rejects an unknown rachana language', async () => {
    const reader = await registerUser(app);

    const patched = await app.inject({
      method: 'PATCH',
      url: '/me',
      headers: reader.auth,
      payload: { contentLocale: 'xx' },
    });

    expect(patched.statusCode).toBe(400);
    expect(patched.json().error.code).toBe('unknown_language');
  });

  it('defaults both languages for accounts created without them', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'plain@qisso.test', password: 'password123', displayName: 'Plain' },
    });

    const body = response.json() as { user: { locale: string; contentLocale: string } };
    expect(body.user.locale).toBe('en');
    expect(body.user.contentLocale).toBe('en');
  });
});
