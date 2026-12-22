/**
 * Pure validation for Done Guard's GitHub settings (no Forge imports, unit tested).
 */

// GitHub owner and repository names: letters, digits, '-', '_' and '.'.
const NAME_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;
// Branch names: a conservative subset of what git allows.
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]{1,200}$/;

/**
 * Validates settings submitted from the admin page.
 * Accepts the repository either as "owner/repo" or a github.com URL.
 *
 * @returns {{ok: true, value: {owner, repo, baseBranch, requiredCheck}} | {ok: false, errors: Record<string,string>}}
 */
export const validateGithubSettings = (input) => {
  const errors = {};
  const repository = String(input?.repository ?? '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  const [owner, repo, ...rest] = repository.split('/');
  if (!owner || !repo || rest.length > 0 || !NAME_PATTERN.test(owner) || !NAME_PATTERN.test(repo)) {
    errors.repository = 'Enter the repository as owner/name, for example acme/shop.';
  }

  const baseBranch = String(input?.baseBranch ?? '').trim() || 'main';
  if (!BRANCH_PATTERN.test(baseBranch) || baseBranch.includes('..')) {
    errors.baseBranch = 'Enter a valid branch name, for example main.';
  }

  const requiredCheck = String(input?.requiredCheck ?? '').trim() || 'test';
  if (requiredCheck.length > 100) {
    errors.requiredCheck = 'Check names are at most 100 characters.';
  }

  const token = String(input?.token ?? '').trim();
  if (token && (token.length < 20 || token.length > 255 || /\s/.test(token))) {
    errors.token = "That doesn't look like a GitHub token.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { owner, repo, baseBranch, requiredCheck, token } };
};
