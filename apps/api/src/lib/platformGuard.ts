import type { FastifyInstance } from 'fastify';
import { compareVersions, getPlatformSettings } from './platformSettings.js';

/**
 * PRD §49 enforcement, split from the settings themselves so the values can be
 * edited from the panel while these two checks run on every request.
 */

/**
 * Paths that must keep working during maintenance: the probe, the metrics scrape,
 * sign-in (staff have to be able to reach the panel) and the panel itself, whose
 * own capability checks decide who gets in.
 */
const MAINTENANCE_BYPASS = ['/health', '/metrics', '/auth/', '/admin/'];

function bypassesMaintenance(url: string): boolean {
  const path = url.split('?')[0] ?? url;
  return MAINTENANCE_BYPASS.some((prefix) =>
    prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix,
  );
}

export function registerPlatformGuard(app: FastifyInstance): void {
  app.addHook('onRequest', async (req) => {
    const settings = await getPlatformSettings().catch(() => null);
    if (!settings) return;

    if (settings.maintenance.on && !bypassesMaintenance(req.url)) {
      const error = new Error(
        settings.maintenance.message ?? 'Qisso is under maintenance. Please try again shortly.',
      );
      Object.assign(error, {
        statusCode: 503,
        code: 'maintenance',
        payload: { until: settings.maintenance.until },
      });
      throw error;
    }

    /**
     * Only clients that identify their build are checked, so the web app and any
     * integration without a version header are unaffected. A build below the
     * minimum is told to update rather than left to fail in confusing ways.
     */
    const clientVersion = req.headers['x-app-version'];
    const version = Array.isArray(clientVersion) ? clientVersion[0] : clientVersion;
    if (!version || !settings.app.forceUpdate) return;
    if (bypassesMaintenance(req.url)) return;
    if (compareVersions(version, settings.app.minVersion) >= 0) return;

    const error = new Error('Please update Qisso to keep using it.');
    Object.assign(error, {
      statusCode: 426,
      code: 'app_update_required',
      payload: {
        minimumVersion: settings.app.minVersion,
        latestVersion: settings.app.latestVersion,
      },
    });
    throw error;
  });
}
