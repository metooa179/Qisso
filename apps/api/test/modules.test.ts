import { readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { modules } from '../src/modules/registry.js';
import { buildApp } from '../src/app.js';

const modulesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'modules');

describe('module registry', () => {
  it('mounts every module folder that ships a controller', () => {
    const folders = readdirSync(modulesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => existsSync(join(modulesDir, name, 'controller.ts')));

    const registered = new Set(modules.map((entry) => entry.name.split('/')[0]));
    const missing = folders.filter((folder) => !registered.has(folder));

    expect(missing).toEqual([]);
  });

  it('names each entry once so two plugins cannot shadow each other', () => {
    const names = modules.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('gives every entry a plugin function', () => {
    for (const entry of modules) {
      expect(typeof entry.plugin).toBe('function');
    }
  });

  it('serves the routes those modules declare', async () => {
    const app = await buildApp({ logger: false });
    const routes = app.printRoutes({ commonPrefix: false });

    for (const path of ['stories', 'chapters', 'coin-packs', 'admin/audit', 'reports', 'library']) {
      expect(routes).toContain(path);
    }

    await app.close();
  });
});
