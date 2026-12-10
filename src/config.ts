import { existsSync, readFileSync } from 'node:fs';
import type { Config } from './types.js';
import { isGithubName } from './server/params.js';

const REQUIRED = [
  'me', 'botLogins', 'pollIntervalMs', 'staleAfterHours',
] as const;

const LEGACY_KEYS = ['owner', 'name', 'repoPath', 'scope'] as const;
const isRepoSlug = (value: unknown): boolean => {
  if (typeof value !== 'string') return false;
  const parts = value.split('/');
  return parts.length === 2 && parts.every(isGithubName);
};
const isPlaceholder = (value: unknown): boolean =>
  typeof value === 'string' && /^<.+>$/.test(value);

function checkNameList(
  parsed: Record<string, unknown>,
  key: 'orgs' | 'repos',
  valid: (entry: unknown) => boolean,
  shape: string,
): void {
  const list = parsed[key];
  if (list === undefined) return;
  if (!Array.isArray(list) || !list.every(valid)) {
    throw new Error(`Config "${key}" must be an array of ${shape}.`);
  }
}

function checkPaths(parsed: Record<string, unknown>, key: 'localRepoRoots' | 'localRepoPaths'): void {
  const list = parsed[key];
  if (list === undefined) return;
  if (!Array.isArray(list) || !list.every((p) => typeof p === 'string' && p !== '')) {
    throw new Error(`Config "${key}" must be an array of paths.`);
  }
  for (const p of list as string[]) {
    if (!existsSync(p)) throw new Error(`Config "${key}" entry does not exist: ${p}.`);
  }
}

export function loadConfig(path: string): Config {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new Error(
      `No config at ${path}. Copy config.example.json to config.json and edit it.`,
    );
  }

  const parsed = JSON.parse(raw) as Record<string, unknown>;
  for (const key of REQUIRED) {
    if (parsed[key] === undefined) throw new Error(`Config is missing "${key}".`);
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (isPlaceholder(value) || (Array.isArray(value) && value.some(isPlaceholder))) {
      throw new Error(`Config "${key}" is still the example placeholder. Edit ${path}.`);
    }
  }
  const legacy = LEGACY_KEYS.filter((key) => parsed[key] !== undefined);
  if (legacy.length > 0) {
    let message =
      `Config key${legacy.length > 1 ? 's' : ''} ${legacy.map((k) => `"${k}"`).join(', ')} no longer ` +
      `exist; use ${parsed.scope === 'org' ? '"orgs"' : '"orgs", "repos"'} and "localRepoRoots" instead.`;
    if (typeof parsed.owner === 'string' && typeof parsed.name === 'string') {
      message += parsed.scope === 'org'
        ? ` Replace owner/name/scope with "orgs": ["${parsed.owner}"] to keep searching the whole org`
        : ` Replace owner/name with "repos": ["${parsed.owner}/${parsed.name}"]`;
      message += ` and add "homeRepo": "${parsed.owner}/${parsed.name}" to keep your existing Discord "posted" stamps`;
      if (typeof parsed.repoPath === 'string') {
        message += `, and replace repoPath with "localRepoPaths": [${JSON.stringify(parsed.repoPath)}]`;
      }
      message += '.';
    }
    throw new Error(message);
  }
  checkNameList(parsed, 'orgs', (o) => typeof o === 'string' && isGithubName(o), 'GitHub org names');
  checkNameList(parsed, 'repos', isRepoSlug, '"owner/name" strings');
  const scopeCount = ((parsed.orgs as string[] | undefined)?.length ?? 0)
    + ((parsed.repos as string[] | undefined)?.length ?? 0);
  if (scopeCount === 0) {
    throw new Error('Config must name at least one entry in "orgs" or "repos".');
  }
  checkPaths(parsed, 'localRepoRoots');
  checkPaths(parsed, 'localRepoPaths');
  if (parsed.homeRepo !== undefined && !isRepoSlug(parsed.homeRepo)) {
    throw new Error('Config "homeRepo" must be "owner/name".');
  }
  if ((parsed.pollIntervalMs as number) < 30_000) {
    throw new Error('Config "pollIntervalMs" must be at least 30000 (30s).');
  }
  const quiet = parsed.quietAfterDays;
  if (quiet !== undefined && !(typeof quiet === 'number' && Number.isFinite(quiet) && quiet > 0)) {
    throw new Error('Config "quietAfterDays" must be a positive number.');
  }
  return parsed as unknown as Config;
}
