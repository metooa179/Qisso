import type { FastifyInstance } from 'fastify';
import {
  aiSettingsSchema,
  appVersionSchema,
  featureFlagUpdateSchema,
  maintenanceSchema,
  notificationTemplatesSchema,
  platformBrandSchema,
} from '@qisso/shared';
import { requireCapability } from '../../lib/admin.js';
import { badRequest } from '../../lib/errors.js';
import { listFlags, setFlag } from '../../lib/features.js';
import { parse } from '../../lib/http.js';
import { loadUserFromRequest } from '../../lib/auth.js';
import { featureStates } from '../../lib/features.js';
import { getPlatformSettings, publicPlatform, saveSettings } from '../../lib/platformSettings.js';

/**
 * PRD §48 and §49. Two audiences share this file: the public half answers what a
 * client needs before sign-in (branding, maintenance state, the version floor),
 * and the admin half is where an operator flips a flag or edits a setting.
 */
export async function platformRoutes(app: FastifyInstance): Promise<void> {
  /** Public: branding and the two gates a client has to honour. */
  app.get('/platform', async () => publicPlatform());

  /**
   * PRD §48: which features this caller may see. A client hides the button rather
   * than showing one that would answer 503, and a partial rollout is per user.
   */
  app.get('/features', async (req) => {
    const user = await loadUserFromRequest(req).catch(() => null);
    return { flags: await featureStates(user?.id ?? null) };
  });

  app.get('/admin/platform', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    return getPlatformSettings();
  });

  app.put('/admin/platform/brand', async (req) => {
    const actor = await requireCapability(app, req, 'SYSTEM');
    const input = parse(platformBrandSchema, req.body);
    return saveSettings('brand', input, actor.id);
  });

  app.put('/admin/platform/maintenance', async (req) => {
    const actor = await requireCapability(app, req, 'SYSTEM');
    const input = parse(maintenanceSchema, req.body);
    return saveSettings('maintenance', input, actor.id);
  });

  app.put('/admin/platform/app-version', async (req) => {
    const actor = await requireCapability(app, req, 'SYSTEM');
    const input = parse(appVersionSchema, req.body);
    if (input.minVersion === input.latestVersion && input.forceUpdate) {
      throw badRequest('invalid_version_policy', 'A forced update needs a newer latest version');
    }
    return saveSettings('app', input, actor.id);
  });

  app.put('/admin/platform/ai', async (req) => {
    const actor = await requireCapability(app, req, 'SYSTEM');
    const input = parse(aiSettingsSchema, req.body);
    return saveSettings('ai', input, actor.id);
  });

  app.put('/admin/platform/notification-templates', async (req) => {
    const actor = await requireCapability(app, req, 'SYSTEM');
    const input = parse(notificationTemplatesSchema, req.body);
    return saveSettings('notificationTemplates', input.templates, actor.id);
  });

  app.get('/admin/flags', async (req) => {
    await requireCapability(app, req, 'SYSTEM');
    return { flags: await listFlags() };
  });

  app.put('/admin/flags/:key', async (req) => {
    const actor = await requireCapability(app, req, 'SYSTEM');
    const { key } = req.params as { key: string };
    const input = parse(featureFlagUpdateSchema, req.body);
    return setFlag(key, input, actor.id);
  });
}
