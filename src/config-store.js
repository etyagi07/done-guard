/**
 * Done Guard settings storage.
 *
 * - The GitHub token is stored with kvs.setSecret (encrypted at rest) and is
 *   never returned to any frontend. Code can only ask "is one stored?".
 * - The repository pin (owner, repo, base branch, required check name) is plain
 *   config in KVS. Only Jira admins can change it (see admin-resolvers.js).
 */
import { kvs } from '@forge/kvs';

export const GITHUB_TOKEN_SECRET = 'github:token';
const GITHUB_CONFIG_KEY = 'config:github';

/** Defaults used until an admin saves settings. */
export const DEFAULT_GITHUB_CONFIG = Object.freeze({
  owner: '',
  repo: '',
  baseBranch: 'main',
  requiredCheck: 'test',
  tokenSavedAt: null,
  updatedAt: null,
});

/** Reads the repository pin, merged over defaults. */
export const readGithubConfig = async () => ({ ...DEFAULT_GITHUB_CONFIG, ...((await kvs.get(GITHUB_CONFIG_KEY)) || {}) });

/** Saves the repository pin. Callers must have validated and authorised the change. */
export const writeGithubConfig = async (config) => kvs.set(GITHUB_CONFIG_KEY, config);

/** Reads the GitHub token for server-side use only. Never send this to a frontend. */
export const readGithubToken = async () => kvs.getSecret(GITHUB_TOKEN_SECRET);

/** Stores a new GitHub token. */
export const writeGithubToken = async (token) => kvs.setSecret(GITHUB_TOKEN_SECRET, token);

/** Removes the GitHub token. */
export const deleteGithubToken = async () => kvs.deleteSecret(GITHUB_TOKEN_SECRET);
