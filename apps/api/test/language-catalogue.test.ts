import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { prisma } from '../src/lib/db.js';
import { addChapter, makeApp, publishStory, registerUser, resetDb, type TestUser } from './helpers.js';

let app: FastifyInstance;
let admin: TestUser;

beforeAll(async () => {
  app = await makeApp();
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDb();
  admin = await registerUser(app, { email: 'languages-admin@qisso.test' });
  await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
});

type Language = { code: string; label: string; english: string; rtl: boolean; enabled: boolean };

async function catalogue(): Promise<{ system: Language[]; content: Language[] }> {
  const response = await app.inject({ method: 'GET', url: '/languages' });
  expect(response.statusCode).toBe(200);
  return response.json() as { system: Language[]; content: Language[] };
}

describe('GET /languages', () => {
  it('serves the eighteen writing languages and the two interface languages', async () => {
    const body = await catalogue();
    expect(body.content).toHaveLength(18);
    expect(body.content.map((language) => language.code)).toContain('ar');
    expect(body.content.map((language) => language.code)).not.toContain('sa');
    expect(body.system.map((language) => language.code)).toEqual(['hi', 'en']);
  });

  it('carries the right-to-left flag and the native name for each language', async () => {
    const body = await catalogue();
    const arabic = body.content.find((language) => language.code === 'ar');
    expect(arabic).toMatchObject({ label: 'العربية', english: 'Arabic', rtl: true });
    const spanish = body.content.find((language) => language.code === 'es');
    expect(spanish).toMatchObject({ label: 'Español', english: 'Spanish', rtl: false });
  });

  it('does not need a signed-in reader', async () => {
    const response = await app.inject({ method: 'GET', url: '/languages' });
    expect(response.statusCode).toBe(200);
  });
});

describe('admin language catalogue', () => {
  it('lets an admin add a language and offers it to writers straight away', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/admin/languages',
      headers: admin.auth,
      payload: { code: 'sw', label: 'Kiswahili', english: 'Swahili' },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ code: 'sw', label: 'Kiswahili', enabled: true });

    const body = await catalogue();
    expect(body.content.map((language) => language.code)).toContain('sw');

    const story = await app.inject({
      method: 'POST',
      url: '/stories',
      headers: admin.auth,
      payload: {
        title: 'Hadithi ndogo',
        description: 'Hadithi fupi kuhusu taa ndogo gizani.',
        language: 'sw',
        categories: ['drama', 'social', 'life'],
      },
    });
    expect(story.statusCode).toBe(201);
    expect(story.json().language).toBe('sw');
  });

  it('refuses a duplicate code', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/admin/languages',
      headers: admin.auth,
      payload: { code: 'es', label: 'Español', english: 'Spanish' },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('language_exists');
  });

  it('hides a switched-off language from the pickers but keeps the row', async () => {
    const patched = await app.inject({
      method: 'PATCH',
      url: '/admin/languages/pt',
      headers: admin.auth,
      payload: { enabled: false },
    });
    expect(patched.statusCode).toBe(200);

    const body = await catalogue();
    expect(body.content.map((language) => language.code)).not.toContain('pt');

    const rows = await app.inject({ method: 'GET', url: '/admin/languages', headers: admin.auth });
    expect((rows.json() as Language[]).find((row) => row.code === 'pt')?.enabled).toBe(false);
  });

  it('refuses to switch off a language stories are already written in', async () => {
    await app.inject({
      method: 'POST',
      url: '/stories',
      headers: admin.auth,
      payload: {
        title: 'Una historia',
        description: 'Una historia corta sobre una lámpara en la oscuridad.',
        language: 'es',
        categories: ['drama', 'social', 'life'],
      },
    });

    const response = await app.inject({
      method: 'PATCH',
      url: '/admin/languages/es',
      headers: admin.auth,
      payload: { enabled: false },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('language_in_use');
  });

  it('renames a language without touching its code', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/admin/languages/ne',
      headers: admin.auth,
      payload: { label: 'नेपाली भाषा' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ code: 'ne', label: 'नेपाली भाषा' });
  });

  it('keeps readers out of the admin catalogue', async () => {
    const reader = await registerUser(app, { email: 'reader-langs@qisso.test' });
    const response = await app.inject({
      method: 'GET',
      url: '/admin/languages',
      headers: reader.auth,
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('story language filter', () => {
  it('narrows search to one language', async () => {
    const writer = await registerUser(app, { email: 'filter-writer@qisso.test' });
    for (const [language, title] of [
      ['es', 'Una lámpara'],
      ['fr', 'Une lampe'],
    ] as const) {
      const story = await app.inject({
        method: 'POST',
        url: '/stories',
        headers: writer.auth,
        payload: {
          title,
          description: 'Una historia corta sobre una lámpara en la oscuridad.',
          language,
          categories: ['drama', 'social', 'life'],
        },
      });
      expect(story.statusCode).toBe(201);
      const storyId = story.json().id as string;
      await addChapter(app, writer, storyId, { publish: true });
      await publishStory(app, writer, storyId);
    }

    const spanish = await app.inject({ method: 'GET', url: '/stories?language=es' });
    expect(spanish.statusCode).toBe(200);
    const items = spanish.json().items as Array<{ language: string; title: string }>;
    expect(items.map((item) => item.title)).toEqual(['Una lámpara']);
    expect(items.every((item) => item.language === 'es')).toBe(true);
  });
});
