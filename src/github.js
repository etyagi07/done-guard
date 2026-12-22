/**
 * Minimal GitHub REST client for Done Guard's evaluator.
 *
 * Egress to api.github.com is declared in manifest.yml
 * (permissions.external.fetch.backend). The token comes from Forge secret
 * storage and is only ever sent to GitHub.
 */
import { fetch } from '@forge/api';

const API = 'https://api.github.com';

/** Error carrying GitHub's HTTP status, so the evaluator can explain it. */
export class GitHubError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

/** GET a GitHub API path and return parsed JSON, or throw GitHubError. */
const getJson = async (token, path) => {
  const response = await fetch(`${API}${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'done-guard-forge-app',
    },
  });
  if (!response.ok) {
    throw new GitHubError(response.status, `GitHub ${path} returned ${response.status}`);
  }
  return response.json();
};

const enc = encodeURIComponent;

/**
 * The 100 most recently updated pull requests (open and closed) in the repo.
 * Enough for a team repo's active work; older PRs simply won't be found, which
 * produces "No evidence", never a pass.
 */
export const listRecentPulls = (token, { owner, repo }) =>
  getJson(token, `/repos/${enc(owner)}/${enc(repo)}/pulls?state=all&sort=updated&direction=desc&per_page=100`);

/** One pull request in full (includes `changed_files`, which the list endpoint omits). */
export const getPull = (token, { owner, repo }, number) =>
  getJson(token, `/repos/${enc(owner)}/${enc(repo)}/pulls/${enc(number)}`);

/**
 * Every file a pull request changes, with patches, 100 per page.
 * Stops after `maxPages`; the diff gates then see fewer files than
 * `changed_files` and block the verdict as truncated.
 */
export const listPullFiles = async (token, { owner, repo }, number, maxPages = 10) => {
  const files = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const batch = await getJson(token, `/repos/${enc(owner)}/${enc(repo)}/pulls/${enc(number)}/files?per_page=100&page=${page}`);
    files.push(...batch);
    if (batch.length < 100) break;
  }
  return files;
};

/** Repository metadata; used by the settings page to test that the token can read the repo. */
export const getRepository = (token, { owner, repo }) => getJson(token, `/repos/${enc(owner)}/${enc(repo)}`);

/** Check runs with the given name on a commit (GitHub returns the latest per name). */
export const listCheckRuns = async (token, { owner, repo }, sha, checkName) => {
  const body = await getJson(
    token,
    `/repos/${enc(owner)}/${enc(repo)}/commits/${enc(sha)}/check-runs?check_name=${enc(checkName)}&per_page=100`
  );
  return body.check_runs || [];
};
