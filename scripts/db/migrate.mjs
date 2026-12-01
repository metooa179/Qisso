#!/usr/bin/env node
/**
 * PRD §52 "Database Migration Process". One entry point for every environment:
 *
 *   node scripts/db/migrate.mjs plan    # the SQL this database still needs
 *   node scripts/db/migrate.mjs check   # exit 1 on a destructive change
 *   node scripts/db/migrate.mjs apply   # run it
 *
 * The schema file is the single source of truth and its provider is SQLite, which is
 * what local work uses. For any other database the provider is rewritten into a
 * temporary copy, so the same command produces Postgres SQL without a second schema
 * file to keep in sync.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');
const SCHEMA = join(ROOT, 'apps/api/prisma/schema.prisma');

const DESTRUCTIVE = [
  /^\s*DROP\s+TABLE/im,
  /^\s*DROP\s+COLUMN/im,
  /^\s*ALTER\s+TABLE\s+\S+\s+DROP/im,
  /^\s*TRUNCATE/im,
];

function arg(name, fallback = undefined) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const command = process.argv[2];
const url = arg('url') ?? process.env.DATABASE_URL ?? '';
const allowDestructive = process.argv.includes('--allow-destructive');

if (!['plan', 'check', 'apply'].includes(command ?? '')) {
  console.error('usage: migrate.mjs <plan|check|apply> [--url <database-url>] [--allow-destructive]');
  process.exit(2);
}
if (!url) {
  console.error('migrate: DATABASE_URL is not set');
  process.exit(2);
}

const provider = url.startsWith('file:') ? 'sqlite' : 'postgresql';

/** The same models, retargeted at this database. */
function schemaFor(target) {
  const source = readFileSync(SCHEMA, 'utf8');
  const retargeted = source
    .replace(/provider\s*=\s*"sqlite"/, `provider = "${target}"`)
    .replace(/provider\s*=\s*"postgresql"/, `provider = "${target}"`);
  // The container entrypoint flips the provider before this runs, so an already
  // retargeted schema is the normal production case, not an error.
  const declaresTarget = new RegExp(`provider\\s*=\\s*"${target}"`).test(source);
  if (retargeted === source && !declaresTarget) {
    console.error(`migrate: ${SCHEMA} declares neither provider = "sqlite" nor "${target}"`);
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), 'qisso-migrate-'));
  const file = join(dir, 'schema.prisma');
  writeFileSync(file, retargeted);
  return file;
}

function plan() {
  try {
    return execFileSync(
      'npx',
      [
        'prisma',
        'migrate',
        'diff',
        '--from-url',
        url,
        '--to-schema-datamodel',
        schemaFor(provider),
        '--script',
      ],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  } catch (error) {
    const detail = String(error.stderr ?? error.message).trim();
    console.error(`migrate: could not read the current schema from ${provider}\n${detail}`);
    process.exit(1);
  }
}

function destructiveStatements(sql) {
  return DESTRUCTIVE.filter((pattern) => pattern.test(sql)).length > 0;
}

const sql = plan();
const empty = sql === '' || /^--\s*This is an empty migration\.?$/m.test(sql) && sql.split('\n').every((line) => !line.trim() || line.trim().startsWith('--'));

if (command === 'plan') {
  if (empty) {
    console.log(`migrate: ${provider} schema is up to date`);
    process.exit(0);
  }
  console.log(sql);
  if (destructiveStatements(sql)) {
    console.error('\nmigrate: this plan drops something. Review it before apply.');
  }
  process.exit(0);
}

if (command === 'check') {
  if (empty) {
    console.log(`migrate: ${provider} schema is up to date`);
    process.exit(0);
  }
  if (!destructiveStatements(sql)) {
    console.log(`migrate: ${provider} needs an additive migration, nothing is dropped`);
    process.exit(0);
  }
  console.error(`migrate: ${provider} needs a destructive change:\n\n${sql}\n`);
  if (allowDestructive) {
    console.error('migrate: continuing because --allow-destructive was passed');
    process.exit(0);
  }
  console.error('migrate: refusing. Take a backup, then re-run with --allow-destructive.');
  process.exit(1);
}

if (empty) {
  console.log(`migrate: ${provider} schema is up to date, nothing to apply`);
  process.exit(0);
}
if (destructiveStatements(sql) && !allowDestructive) {
  console.error('migrate: refusing to apply a destructive change without --allow-destructive');
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), 'qisso-migrate-sql-'));
const file = join(dir, 'plan.sql');
writeFileSync(file, `${sql}\n`);
execFileSync('npx', ['prisma', 'db', 'execute', '--url', url, '--file', file], {
  cwd: ROOT,
  stdio: 'inherit',
});
console.log(`migrate: applied to ${provider}`);
