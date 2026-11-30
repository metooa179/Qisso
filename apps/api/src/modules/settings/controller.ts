import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../lib/db.js';
import { audit, requireCapability } from '../../lib/admin.js';
import { parse } from '../../lib/http.js';
import { REFERENCE_TTL_SECONDS, cacheRemember, referenceKeys } from '../../lib/cache.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { contentLanguages, ensureLanguages, languageView, systemLanguages } from './languages.js';

const codeSchema = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/, 'use a language code such as "ne" or "pt-BR"');

const createSchema = z.object({
  code: codeSchema,
  label: z.string().trim().min(1).max(60),
  english: z.string().trim().min(1).max(60),
  rtl: z.boolean().default(false),
  content: z.boolean().default(true),
  enabled: z.boolean().default(true),
});

const updateSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  english: z.string().trim().min(1).max(60).optional(),
  rtl: z.boolean().optional(),
  content: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

/**
 * The language catalogue. Clients read the enabled rows instead of shipping a
 * fixed list, so an admin can add a language without waiting for an app release.
 * Adding *interface* strings still needs a release — `system` stays Hindi/English.
 */
export async function languageRoutes(app: FastifyInstance): Promise<void> {
  app.get('/languages', async () =>
    cacheRemember(referenceKeys.languages, REFERENCE_TTL_SECONDS, async () => ({
      system: systemLanguages(),
      content: await contentLanguages(),
    })),
  );

  app.get('/admin/languages', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    await ensureLanguages();
    const rows = await prisma.language.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
    return rows.map(languageView);
  });

  app.post('/admin/languages', async (req) => {
    await app.authenticate(req);
    const input = parse(createSchema, req.body);
    const actor = await requireCapability(app, req, 'SYSTEM');
    await ensureLanguages();

    const existing = await prisma.language.findUnique({ where: { code: input.code } });
    if (existing) throw conflict('language_exists', `"${input.code}" is already in the catalogue`);

    const highest = await prisma.language.aggregate({ _max: { sortOrder: true } });
    const created = await prisma.language.create({
      data: { ...input, sortOrder: (highest._max.sortOrder ?? 0) + 1 },
    });
    await audit(actor.id, 'language.create', 'language', created.code, {
      label: created.label,
    });
    return languageView(created);
  });

  app.patch('/admin/languages/:code', async (req) => {
    await app.authenticate(req);
    const { code } = req.params as { code: string };
    const input = parse(updateSchema, req.body);
    const actor = await requireCapability(app, req, 'SYSTEM');
    await ensureLanguages();

    const row = await prisma.language.findUnique({ where: { code } });
    if (!row) throw notFound('No such language');

    // Switching off a language that stories already use would hide them from
    // search while their writers see nothing wrong, so it needs a forced retire.
    if (input.enabled === false && row.enabled) {
      const inUse = await prisma.story.count({ where: { language: code } });
      if (inUse > 0) {
        throw badRequest(
          'language_in_use',
          `${inUse} stories are written in this language; move or archive them first`,
        );
      }
    }

    const updated = await prisma.language.update({ where: { code }, data: input });
    await audit(actor.id, 'language.update', 'language', code, input);
    return languageView(updated);
  });
}
