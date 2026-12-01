#!/usr/bin/env node
/**
 * PRD §52 "Release Versioning". One version for the whole monorepo, written by one
 * command so the tag, package.json files, the app manifest and the changelog can
 * never drift apart.
 *
 *   node scripts/version.mjs current
 *   node scripts/version.mjs check 1.2.3   # is the tag equal to the repo version?
 *   node scripts/version.mjs bump 1.2.3    # write 1.2.3 everywhere, add a changelog entry
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const MANIFESTS = [
  'package.json',
  'packages/shared/package.json',
  'apps/api/package.json',
  'apps/web/package.json',
  'apps/mobile/package.json',
  'apps/desktop/package.json',
];
const SEMVER = /^\d+\.\d+\.\d+$/;

const [command, argument] = process.argv.slice(2);

function readJson(path) {
  return JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
}

function versions() {
  return MANIFESTS.map((path) => ({ path, version: readJson(path).version }));
}

function current() {
  const all = versions();
  const distinct = [...new Set(all.map((entry) => entry.version))];
  return { all, distinct };
}

if (command === 'current') {
  const { all, distinct } = current();
  for (const entry of all) console.log(`${entry.version}  ${entry.path}`);
  if (distinct.length > 1) {
    console.error(`version: manifests disagree (${distinct.join(', ')})`);
    process.exit(1);
  }
  console.log(`version: ${distinct[0]}`);
  process.exit(0);
}

if (command === 'check') {
  const { distinct } = current();
  if (distinct.length > 1) {
    console.error(`version: manifests disagree (${distinct.join(', ')})`);
    process.exit(1);
  }
  const tag = (argument ?? '').replace(/^v/, '');
  if (!SEMVER.test(tag)) {
    console.error(`version: "${argument}" is not a version like 1.2.3`);
    process.exit(2);
  }
  if (tag !== distinct[0]) {
    console.error(`version: tag ${tag} does not match package.json ${distinct[0]}`);
    console.error('version: run `node scripts/version.mjs bump <version>` and commit it before tagging');
    process.exit(1);
  }
  console.log(`version: tag ${tag} matches every manifest`);
  process.exit(0);
}

if (command === 'bump') {
  if (!SEMVER.test(argument ?? '')) {
    console.error(`usage: version.mjs bump <major.minor.patch>`);
    process.exit(2);
  }
  for (const path of MANIFESTS) {
    const file = join(ROOT, path);
    const manifest = readJson(path);
    manifest.version = argument;
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  // The mobile manifest carries its own version for the stores.
  const appJsonPath = join(ROOT, 'apps/mobile/app.json');
  const appJson = JSON.parse(readFileSync(appJsonPath, 'utf8'));
  appJson.expo = { ...appJson.expo, version: argument };
  writeFileSync(appJsonPath, `${JSON.stringify(appJson, null, 2)}\n`);

  const changelogPath = join(ROOT, 'CHANGELOG.md');
  let changelog = '';
  try {
    changelog = readFileSync(changelogPath, 'utf8');
  } catch {
    changelog = '# Changelog\n\nEvery released version, newest first. Tags are `v<version>`.\n';
  }
  let log = '';
  try {
    log = execFileSync('git', ['log', '--no-merges', '--pretty=format:- %s', '-n', '40'], {
      cwd: ROOT,
      encoding: 'utf8',
    }).trim();
  } catch {
    log = '- (no git history available)';
  }
  const date = new Date().toISOString().slice(0, 10);
  const entry = `\n## ${argument} — ${date}\n\n${log}\n`;
  const [header, ...rest] = changelog.split('\n\n');
  writeFileSync(changelogPath, `${header}\n${entry}\n${rest.join('\n\n')}`.trimEnd() + '\n');

  console.log(`version: ${argument} written to ${MANIFESTS.length} manifests, app.json and CHANGELOG.md`);
  console.log('version: review the diff, commit it, then push the tag: git tag v' + argument);
  process.exit(0);
}

console.error('usage: version.mjs <current|check <tag>|bump <version>>');
process.exit(2);
