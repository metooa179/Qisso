import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';

/**
 * PRD §52. The deployment itself has to be tested, not just documented: a workflow
 * that forgot the migration step, an alert naming a metric nobody writes, or a
 * rollback that cannot run is the kind of failure that only shows up on the night
 * you need it.
 */

const ROOT = resolve(import.meta.dirname, '../../..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
const load = (path: string): Record<string, any> => yaml.load(read(path)) as Record<string, any>;

function run(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    env: { ...process.env, ...options.env },
    encoding: 'utf8',
  });
}

function stubBin(dir: string, name: string): void {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\necho "${name} $*" >> "$STUB_LOG"\nexit 0\n`);
  chmodSync(file, 0o755);
}

describe('migrations are guarded (PRD §52)', () => {
  const migrate = join(ROOT, 'scripts/db/migrate.mjs');

  it('refuses to drop something without --allow-destructive', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qisso-mig-'));
    const db = join(dir, 'test.db');
    writeFileSync(db, '');
    const url = `file:${db}`;

    expect(run('node', [migrate, 'check', '--url', url]).status).toBe(0);
    expect(run('node', [migrate, 'apply', '--url', url]).status).toBe(0);
    expect(run('node', [migrate, 'check', '--url', url]).stdout).toContain('up to date');

    // A table the schema no longer describes is exactly what a rename looks like
    // to a diff: the plan drops it.
    const sqlFile = join(dir, 'stray.sql');
    writeFileSync(sqlFile, 'CREATE TABLE "StrayTable" ("id" TEXT NOT NULL PRIMARY KEY);\n');
    expect(run('npx', ['prisma', 'db', 'execute', '--url', url, '--file', sqlFile]).status).toBe(0);

    const refused = run('node', [migrate, 'check', '--url', url]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('destructive');
    expect(refused.stderr).toContain('DROP TABLE');

    const allowed = run('node', [migrate, 'check', '--url', url, '--allow-destructive']);
    expect(allowed.status).toBe(0);
  });

  it('never lets the production entrypoint run db push on SQLite', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qisso-entry-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    stubBin(bin, 'npx');
    stubBin(bin, 'node');
    mkdirSync(join(dir, 'prisma'));
    writeFileSync(join(dir, 'prisma/schema.prisma'), 'provider = "sqlite"\n');
    const log = join(dir, 'calls.log');
    writeFileSync(log, '');

    const entrypoint = join(ROOT, 'apps/api/docker-entrypoint.sh');
    const result = run('sh', [entrypoint], {
      cwd: dir,
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        STUB_LOG: log,
        NODE_ENV: 'production',
        DB_PROVIDER: 'sqlite',
        MIGRATION_MODE: 'auto',
      },
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('refusing db push');
    expect(readFileSync(log, 'utf8')).not.toContain('db push');
  });

  it('checks before it applies, and never pushes, on Postgres', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qisso-entry-pg-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    for (const name of ['npx', 'node', 'sed']) stubBin(bin, name);
    mkdirSync(join(dir, 'prisma'));
    writeFileSync(join(dir, 'prisma/schema.prisma'), 'provider = "sqlite"\n');
    const log = join(dir, 'calls.log');
    writeFileSync(log, '');

    const result = run('sh', [join(ROOT, 'apps/api/docker-entrypoint.sh')], {
      cwd: dir,
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        STUB_LOG: log,
        NODE_ENV: 'production',
        DB_PROVIDER: 'postgresql',
        MIGRATION_MODE: 'auto',
      },
    });

    const calls = readFileSync(log, 'utf8');
    expect(result.status).toBe(0);
    expect(calls).toContain('migrate.mjs check');
    expect(calls).toContain('migrate.mjs apply');
    expect(calls.indexOf('migrate.mjs check')).toBeLessThan(calls.indexOf('migrate.mjs apply'));
    expect(calls).not.toContain('db push');
    expect(calls).toContain('dist/server.js');
  });

  it('can be told to leave the schema alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qisso-entry-off-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    stubBin(bin, 'npx');
    stubBin(bin, 'node');
    const log = join(dir, 'calls.log');
    writeFileSync(log, '');

    const result = run('sh', [join(ROOT, 'apps/api/docker-entrypoint.sh')], {
      cwd: dir,
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        STUB_LOG: log,
        NODE_ENV: 'production',
        MIGRATION_MODE: 'off',
      },
    });

    expect(result.status).toBe(0);
    const calls = readFileSync(log, 'utf8');
    expect(calls).toContain('dist/server.js');
    expect(calls).not.toContain('migrate.mjs');
  });
});

describe('release versioning (PRD §52)', () => {
  const version = join(ROOT, 'scripts/version.mjs');

  it('keeps one version across every manifest', () => {
    const result = run('node', [version, 'current']);
    expect(result.status).toBe(0);
    const reported = result.stdout.trim().split('\n').pop() ?? '';
    const value = reported.replace('version: ', '');
    expect(value).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('accepts the tag that matches and rejects one that does not', () => {
    const current = run('node', [version, 'current']).stdout.trim().split('\n').pop()!.replace('version: ', '');
    expect(run('node', [version, 'check', `v${current}`]).status).toBe(0);

    const wrong = run('node', [version, 'check', 'v999.0.0']);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain('does not match');

    expect(run('node', [version, 'check', 'not-a-version']).status).toBe(2);
  });

  it('has a changelog that starts at the released version', () => {
    const changelog = read('CHANGELOG.md');
    const current = run('node', [version, 'current']).stdout.trim().split('\n').pop()!.replace('version: ', '');
    expect(changelog).toContain(`## ${current}`);
  });
});

describe('the pipeline itself (PRD §52)', () => {
  const ci = load('.github/workflows/ci.yml');
  const release = load('.github/workflows/release.yml');
  const rollback = load('.github/workflows/rollback.yml');

  const steps = (job: any): string =>
    (job.steps ?? [])
      .map(
        (step: any) =>
          `${step.name ?? ''}\n${step.run ?? ''}\n${step.uses ?? ''}\n${JSON.stringify(step.with ?? {})}`,
      )
      .join('\n');

  it('runs tests, lint, typecheck and a build on every push', () => {
    const verify = steps(ci.jobs.verify);
    expect(verify).toContain('npm run typecheck');
    expect(verify).toContain('npm run lint');
    expect(verify).toContain('test:coverage');
    expect(verify).toContain('upload-artifact');
    expect(verify).toContain('npm run build -w @qisso/api');
    expect(verify).toContain('npm run build -w @qisso/web');
  });

  it('proves the migration against a real Postgres before releasing', () => {
    const migrations = ci.jobs.migrations;
    expect(migrations.services.postgres.image).toMatch(/^postgres:16/);
    expect(migrations.env.DATABASE_URL).toContain('postgresql://');
    const body = steps(migrations);
    expect(body).toContain('migrate.mjs check');
    expect(body).toContain('migrate.mjs apply');
  });

  it('builds the images in CI, not only in the release', () => {
    expect(steps(ci.jobs.images)).toContain('apps/api/Dockerfile');
    expect(steps(ci.jobs.images)).toContain('apps/web/Dockerfile');
  });

  it('brings the staging stack up and waits for health', () => {
    const body = steps(ci.jobs['staging-smoke']);
    expect(body).toContain('docker-compose.staging.yml');
    expect(body).toContain('/api/health');
  });

  it('refuses a tag that disagrees with the manifests, and gates production', () => {
    expect(steps(release.jobs.images)).toContain('scripts/version.mjs check');
    expect(release.jobs.deploy.environment).toContain('github.event.inputs.environment');
    const deploy = steps(release.jobs.deploy);
    expect(deploy).toContain('./scripts/backup.sh');
    expect(deploy).toContain('COMPOSE_FILES');
    expect(deploy).toContain('/health');
  });

  it('offers a rollback anyone on call can run', () => {
    const trigger = rollback.on.workflow_dispatch;
    expect(Object.keys(trigger.inputs)).toEqual(expect.arrayContaining(['environment', 'version']));
    const body = steps(rollback.jobs.rollback);
    expect(body).toContain('scripts/rollback.sh');
    expect(rollback.jobs.rollback.environment).toContain('github.event.inputs.environment');
  });

  it('keeps every shell script syntactically valid', () => {
    for (const script of [
      'scripts/rollback.sh',
      'scripts/backup.sh',
      'scripts/restore.sh',
      'apps/api/docker-entrypoint.sh',
    ]) {
      const result = run('sh', ['-n', join(ROOT, script)]);
      expect(result.status, `${script}: ${result.stderr}`).toBe(0);
    }
  });
});

describe('environments are separated (PRD §52)', () => {
  const prod = load('docker-compose.prod.yml');
  const staging = load('docker-compose.staging.yml');
  const dev = load('docker-compose.yml');

  it('never lets a demo switch reach production', () => {
    const env = prod.services.api.environment;
    expect(env.ALLOW_DEV_PAYMENTS).toBe('false');
    expect(env.ALLOW_DEMO_AUTH).toBe('false');
    expect(env.KYC_AUTO_VERIFY).toBe('false');
    expect(env.NODE_ENV).toBe('production');
  });

  it('gives staging its own project, port and volumes', () => {
    expect(staging.name).toBe('qisso-staging');
    expect(staging.name).not.toBe(prod.name ?? 'qisso');
    expect(staging.services.web.ports[0]).toContain('8081');
    expect(staging.services.api.environment.MIGRATION_MODE).toContain('apply');
  });

  it('has a development stack that stays cheap to run', () => {
    expect(Object.keys(dev.services)).toEqual(expect.arrayContaining(['db', 'api', 'web']));
    expect(dev.services.backup).toBeUndefined();
  });

  it('ships monitoring as an opt-in profile', () => {
    expect(staging.services.prometheus.profiles).toContain('monitoring');
    expect(staging.services.alertmanager.profiles).toContain('monitoring');
  });
});

describe('alerting watches metrics that exist (PRD §52)', () => {
  const rules = load('deploy/monitoring/alerts.yml');
  const prometheus = load('deploy/monitoring/prometheus.yml');
  const source = [
    'apps/api/src/app.ts',
    'apps/api/src/lib/metrics.ts',
    'apps/api/src/modules/admin/jobs.ts',
  ]
    .map(read)
    .join('\n');

  it('scrapes the API with the metrics token', () => {
    const job = prometheus.scrape_configs.find((entry: any) => entry.job_name === 'qisso-api');
    expect(job.metrics_path).toBe('/metrics');
    expect(job.authorization.credentials).toContain('METRICS_TOKEN');
    expect(prometheus.rule_files).toContain('/etc/prometheus/alerts.yml');
  });

  it('names only series the API emits', () => {
    const expressions = (rules.groups ?? [])
      .flatMap((group: any) => group.rules ?? [])
      .map((rule: any) => rule.expr)
      .join('\n');
    const names = new Set<string>(expressions.match(/qisso_[a-z0-9_]+/g) ?? []);
    expect(names.size).toBeGreaterThan(3);
    for (const name of names) {
      const base = name.replace(/_(bucket|sum|count)$/, '');
      expect(source, `${name} is not emitted by the API`).toContain(base);
    }
  });

  it('routes critical alerts faster than warnings', () => {
    const routes = load('deploy/monitoring/alertmanager.yml.tmpl');
    const critical = routes.route.routes.find((entry: any) =>
      String(entry.matchers).includes('critical'),
    );
    expect(critical.repeat_interval).toBe('1h');
    expect(routes.route.repeat_interval).toBe('4h');
    expect(routes.receivers[0].webhook_configs[0].url).toContain('__ALERT_WEBHOOK_URL__');
  });

  it('has an alert for every failure the PRD names', () => {
    const names = (rules.groups ?? []).flatMap((group: any) => (group.rules ?? []).map((rule: any) => rule.alert));
    expect(names).toEqual(
      expect.arrayContaining(['ApiDown', 'ErrorRateHigh', 'LatencyP95High', 'JobQueueBacklog', 'MemoryHigh']),
    );
  });
});

describe('the environment files exist', () => {
  it('documents every variable the stacks require', () => {
    const example = read('apps/api/.env.example');
    for (const key of ['DATABASE_URL', 'JWT_SECRET', 'DATA_ENCRYPTION_KEY', 'CORS_ORIGIN']) {
      expect(example).toContain(key);
    }
  });

  it('keeps the disaster-recovery runbook next to the scripts it names', () => {
    const runbook = read('docs/DISASTER-RECOVERY.md');
    for (const script of ['scripts/backup.sh', 'scripts/restore.sh']) {
      expect(runbook).toContain(script);
      expect(existsSync(join(ROOT, script))).toBe(true);
    }
  });
});
