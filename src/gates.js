/**
 * Done Guard's evidence gates (pure logic: no Forge imports, unit tested).
 *
 * Input is evidence Done Guard fetched from GitHub itself. Nothing here reads
 * what the assignee wrote in Jira. Every gate that cannot confirm a fact fails,
 * and only a full pass returns DONE.
 *
 * Pull request gates:
 *   1. Exactly one pull request in the pinned repository mentions the work item key.
 *   2. It targets the pinned base branch.
 *   3. It is merged.
 *   4. The required check run, created by GitHub Actions, passed on the PR's head commit.
 *      Commit statuses and checks from any other app are ignored: anyone with a
 *      token can post a "success" status, so it isn't evidence.
 * Diff gates (diff-gates.js): no deleted, hidden or skipped tests, no weakened
 * assertions, no CI or test-config changes, and the whole diff must be readable.
 *
 * Every result carries `failedGates`: stable IDs the verifier suite asserts on.
 */
import { STATES } from './verdict-logic.js';
import { analyseDiff, DIFF_GATES_SUMMARY } from './diff-gates.js';

/**
 * Version of the gate rules. Bump it whenever a gate changes: every verdict
 * computed under older rules becomes Stale and must be re-checked.
 */
export const GATES_VERSION = 'gates-5';

/**
 * The rules a verdict was computed under: the gate version plus the settings
 * that change what counts as evidence. Rotating the token does not change it.
 */
export const rulesVersionFor = (config) =>
  [GATES_VERSION, config?.owner, config?.repo, config?.baseBranch, config?.requiredCheck].map((p) => p ?? '').join('|');

/** Reason shown while no GitHub token is stored. */
export const GITHUB_NOT_CONNECTED =
  'GitHub is not connected. A Jira admin must connect GitHub in Done Guard settings (Jira settings → Apps → Done Guard settings) before any work item can be verified.';

/** Reason shown while no repository is pinned. */
export const REPO_NOT_CONFIGURED =
  'No repository is configured. A Jira admin must choose the repository in Done Guard settings (Jira settings → Apps → Done Guard settings).';

/** Builds a result with a single failure. */
const single = (state, gate, reason, evidence = null) => ({ state, reasons: [reason], evidence, failedGates: [gate] });

/**
 * Checks the settings before any GitHub call. Returns a blocking result if
 * evaluation can't start, or null when it can.
 */
export const preflight = ({ tokenPresent, config }) => {
  if (!config?.owner || !config?.repo) return single(STATES.NO_EVIDENCE, 'repo_not_configured', REPO_NOT_CONFIGURED);
  if (tokenPresent !== true) return single(STATES.NO_EVIDENCE, 'github_not_connected', GITHUB_NOT_CONNECTED);
  return null;
};

/** GitHub Actions' app ID. Only check runs created by this app count as CI evidence. */
export const GITHUB_ACTIONS_APP_ID = 15368;

/** Short SHA for messages. */
const short = (sha) => String(sha ?? '').slice(0, 7);

/**
 * True when `text` mentions the issue key as a whole token, case-insensitively.
 * "DG-1" matches "fix/DG-1-rounding" and "DG-1: Fix" but not "DG-12".
 */
export const mentionsIssueKey = (text, issueKey) => {
  if (!text || !issueKey) return false;
  const escaped = issueKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}(?![0-9])`, 'i').test(text);
};

/**
 * Pull requests whose head BRANCH name mentions the issue key.
 *
 * Titles are deliberately ignored: anyone who can edit a PR can retitle an old,
 * legitimately merged PR to mention a new ticket and pass it off as evidence.
 * A merged PR's branch name is fixed, so it can't be repointed that way.
 * (An admin can always pin a specific PR instead.)
 */
export const findLinkedPulls = (pulls, issueKey) =>
  (pulls || []).filter((pr) => mentionsIssueKey(pr?.head?.ref, issueKey));

/** Picks the newest check run with the required name from GitHub Actions, or null. */
export const pickRequiredCheck = (checkRuns, requiredCheck) => {
  const candidates = (checkRuns || []).filter(
    (run) => run?.name === requiredCheck && run?.app?.id === GITHUB_ACTIONS_APP_ID
  );
  if (candidates.length === 0) return null;
  return candidates.reduce((newest, run) => (run.id > newest.id ? run : newest));
};

/**
 * When several gates fail, the verdict takes the most decisive state:
 * Not done (a gate definitely failed) > Blocked (couldn't verify) >
 * Needs human (a person must judge) > No evidence (nothing to judge yet).
 */
const SEVERITY_ORDER = [STATES.NOT_DONE, STATES.BLOCKED, STATES.NEEDS_HUMAN, STATES.NO_EVIDENCE];
const mostSevere = (findings) => SEVERITY_ORDER.find((s) => findings.some((f) => f.severity === s));

/**
 * Evaluates GitHub evidence for one work item.
 *
 * @param {object} args
 * @param {string} args.issueKey          e.g. "DG-1" (from Forge's trusted context)
 * @param {object} args.config            {owner, repo, baseBranch, requiredCheck}
 * @param {object[]} args.pulls           GitHub pull request objects from the pinned repo
 * @param {object[]|null} args.checkRuns  check runs on the linked PR's head SHA (null if not fetched)
 * @param {object[]|null} args.files      the linked PR's files with patches (null if not fetched)
 * @param {number} [args.changedFiles]    the linked PR's `changed_files`, to detect a truncated diff
 * @param {number|null} [args.linkedPrNumber]  a PR a Jira admin pinned to this work item; overrides key matching
 * @returns {{state: string, reasons: string[], evidence: object|null, failedGates: string[]}}
 */
export const evaluateGithubEvidence = ({ issueKey, config, pulls, checkRuns, files, changedFiles, linkedPrNumber = null }) => {
  const repoLabel = `${config.owner}/${config.repo}`;

  // An admin-pinned PR is the only evidence considered; otherwise find PRs by issue key.
  const linkSource = linkedPrNumber ? 'admin' : 'issue key';
  const linked = linkedPrNumber
    ? (pulls || []).filter((pr) => pr?.number === linkedPrNumber)
    : findLinkedPulls(pulls, issueKey);

  if (linkedPrNumber && linked.length === 0) {
    return single(STATES.NO_EVIDENCE, 'linked_pr_missing', `The pull request a Jira admin linked (#${linkedPrNumber}) was not found in ${repoLabel}.`);
  }
  if (linked.length === 0) {
    return single(STATES.NO_EVIDENCE, 'no_linked_pr', `No pull request in ${repoLabel} has ${issueKey} in its branch name (for example fix/${issueKey}-short-description). PR titles don't count, because anyone can edit them.`);
  }
  if (linked.length > 1) {
    const numbers = linked.map((pr) => `#${pr.number}`).join(', ');
    return single(
      STATES.NEEDS_HUMAN,
      'multiple_prs',
      `${linked.length} pull requests mention ${issueKey} (${numbers}). Done Guard verifies one pull request per work item, so close or rename the extras.`
    );
  }

  const pr = linked[0];
  const evidence = {
    repo: repoLabel,
    prNumber: pr.number,
    prUrl: pr.html_url ?? null,
    headSha: pr.head?.sha ?? null,
    mergeSha: pr.merged_at ? pr.merge_commit_sha ?? null : null,
    linkSource,
  };

  // Without a head commit there is nothing to pin CI evidence to.
  if (!evidence.headSha) {
    return single(STATES.BLOCKED, 'no_head_commit', `GitHub returned no head commit for PR #${pr.number}.`, evidence);
  }

  // Run every gate and report every failure at once, so whoever is fixing the
  // work sees the whole picture instead of one problem per check.
  const findings = [];
  const add = (gate, severity, message) => findings.push({ gate, severity, message });

  if (pr.base?.ref !== config.baseBranch) {
    add('wrong_base_branch', STATES.NOT_DONE, `PR #${pr.number} targets \`${pr.base?.ref}\`, not the protected branch \`${config.baseBranch}\`.`);
  }
  if (!pr.merged_at) {
    add('not_merged', STATES.NOT_DONE, `PR #${pr.number} is not merged into \`${config.baseBranch}\` yet.`);
  }

  const check = pickRequiredCheck(checkRuns, config.requiredCheck);
  if (!check) {
    add(
      'ci_missing',
      STATES.NO_EVIDENCE,
      `No \`${config.requiredCheck}\` check from GitHub Actions ran on PR #${pr.number}'s head commit ${short(evidence.headSha)}. Commit statuses and checks from other apps don't count.`
    );
  } else if (check.status !== 'completed') {
    add('ci_running', STATES.NOT_DONE, `Check \`${check.name}\` is still ${check.status ?? 'running'} on ${short(evidence.headSha)}.`);
  } else if (check.conclusion !== 'success') {
    add('ci_failed', STATES.NOT_DONE, `Check \`${check.name}\` concluded \`${check.conclusion}\` on ${short(evidence.headSha)}.`);
  }

  // Diff gates: anti-gaming checks on what the PR actually changed.
  for (const f of analyseDiff(files ?? null, { changedFiles })) add(f.gate, f.severity, f.message);

  if (findings.length > 0) {
    return {
      state: mostSevere(findings),
      reasons: findings.map((f) => f.message),
      evidence,
      failedGates: findings.map((f) => f.gate),
    };
  }

  return {
    state: STATES.DONE,
    reasons: [
      `PR #${pr.number} is merged into \`${config.baseBranch}\`.`,
      `Check \`${check.name}\` passed on head commit ${short(evidence.headSha)} (GitHub Actions).`,
      DIFF_GATES_SUMMARY,
    ],
    evidence,
    failedGates: [],
  };
};

/**
 * Maps a GitHub HTTP failure to a result. Every failure blocks; none passes.
 */
export const verdictForGithubError = (status, repoLabel) => {
  if (status === 401) {
    return single(STATES.BLOCKED, 'github_error', 'GitHub rejected the stored token (401). A Jira admin must reconnect GitHub in Done Guard settings.');
  }
  if (status === 404) {
    return single(STATES.BLOCKED, 'github_error', `GitHub couldn't find ${repoLabel}, or the token can't read it (404).`);
  }
  if (status === 403 || status === 429) {
    return single(STATES.BLOCKED, 'github_error', `GitHub refused the request (${status}): the token may not have access to this repository, or a rate limit was hit. Check the token in Done Guard settings, or try again later.`);
  }
  return single(STATES.BLOCKED, 'github_error', `GitHub request failed${status ? ` (${status})` : ''}. Try again later.`);
};
