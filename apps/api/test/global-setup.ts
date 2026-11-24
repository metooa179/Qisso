import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const apiRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Build a clean SQLite database once per test run. */
export default function setup(): void {
  const dbPath = path.join(apiRoot, 'prisma', 'test.db');
  rmSync(dbPath, { force: true });
  rmSync(`${dbPath}-journal`, { force: true });

  execSync('npx prisma db push --skip-generate --force-reset', {
    cwd: apiRoot,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: 'file:./test.db' },
  });
}
