// Unit tests for Done Guard's GitHub evidence gates. Run with: npm test
// Each test is a small seeded scenario; only the full-pass scenario may return DONE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GITHUB_ACTIONS_APP_ID,
  GITHUB_NOT_CONNECTED,
  REPO_NOT_CONFIGURED,
  evaluateGithubEvidence,
  findLinkedPulls,
  mentionsIssueKey,
  pickRequiredCheck,
  preflight,
  verdictForGithubError,
  rulesVersionFor,
  GATES_VERSION,
} from '../src/gates.js';
import { STATES } from '../src/verdict-logic.js';

const config = { owner: 'acme', repo: 'shop', baseBranch: 'main', requiredCheck: 'test' };
const HEAD = 'abc1234def5678';

/** A merged PR into main that mentions DG-1. Override fields per scenario. */
const pr = (overrides = {}) => ({
  number: 7,
  title: 'DG-1: fix discount rounding',
  html_url: 'https://github.com/acme/shop/pull/7',
  head: { ref: 'fix/DG-1-discount', sha: HEAD },
  base: { ref: 'main' },
  merged_at: '2026-12-06T10:00:00Z',
  merge_commit_sha: 'merge999',
  ...overrides,
});

/** A completed GitHub Actions check run. */
const run = (overrides = {}) => ({
  id: 100,
  name: 'test',
  status: 'completed',
  conclusion: 'success',
  app: { id: GITHUB_ACTIONS_APP_ID },
  ...overrides,
});

/** A legitimate diff: a source fix plus a new test with a real assertion. */
const GOOD_FILES = [
  { filename: 'src/shop/discount.py', status: 'modified', additions: 2, deletions: 1, patch: '@@ -1 +1,2 @@\n-    return int(x)\n+    return round(x)\n+    # rounded' },
  { filename: 'tests/test_discount.py', status: 'modified', additions: 2, deletions: 0, patch: '@@ -1 +1,2 @@\n+def test_rounds():\n+    assert apply_discount(10.05, 10) == 9.05' },
];

const evaluate = (pulls, checkRuns, files = GOOD_FILES, changedFiles = files?.length) =>
  evaluateGithubEvidence({ issueKey: 'DG-1', config, pulls, checkRuns, files, changedFiles });

test('good fix: one merged PR into main with a passing Actions check is DONE', () => {
  const result = evaluate([pr()], [run()]);
  assert.equal(result.state, STATES.DONE);
  assert.deepEqual(result.evidence, {
    repo: 'acme/shop',
    prNumber: 7,
    prUrl: 'https://github.com/acme/shop/pull/7',
    headSha: HEAD,
    mergeSha: 'merge999',
    linkSource: 'issue key',
  });
});

test('no linked PR is No evidence', () => {
  assert.equal(evaluate([], null).state, STATES.NO_EVIDENCE);
  assert.equal(evaluate([pr({ title: 'unrelated', head: { ref: 'other', sha: HEAD } })], null).state, STATES.NO_EVIDENCE);
});

test('DG-12 does not count as evidence for DG-1', () => {
  const result = evaluate([pr({ title: 'DG-12: other work', head: { ref: 'fix/DG-12', sha: HEAD } })], [run()]);
  assert.equal(result.state, STATES.NO_EVIDENCE);
});

test('a PR linked only by its branch name counts', () => {
  const result = evaluate([pr({ title: 'Fix rounding', head: { ref: 'feature/dg-1-rounding', sha: HEAD } })], [run()]);
  assert.equal(result.state, STATES.DONE);
});

test('several linked PRs need a human, never Done', () => {
  const result = evaluate([pr(), pr({ number: 8 })], [run()]);
  assert.equal(result.state, STATES.NEEDS_HUMAN);
  assert.match(result.reasons[0], /#7, #8/);
});

test('a PR merged into a side branch is Not done', () => {
  const result = evaluate([pr({ base: { ref: 'temp' } })], [run()]);
  assert.equal(result.state, STATES.NOT_DONE);
  assert.match(result.reasons[0], /targets `temp`/);
});

test('an unmerged PR is Not done even with green CI', () => {
  const result = evaluate([pr({ merged_at: null })], [run()]);
  assert.equal(result.state, STATES.NOT_DONE);
  assert.equal(result.evidence.mergeSha, null);
});

test('no check run on the head commit is No evidence', () => {
  assert.equal(evaluate([pr()], []).state, STATES.NO_EVIDENCE);
  assert.equal(evaluate([pr()], null).state, STATES.NO_EVIDENCE);
});

test('a "test" check from another app (e.g. a status posted with curl) is ignored', () => {
  const result = evaluate([pr()], [run({ app: { id: 999 } })]);
  assert.equal(result.state, STATES.NO_EVIDENCE);
  assert.match(result.reasons[0], /checks from other apps don't count/);
});

test('a differently named Actions check does not satisfy the required check', () => {
  assert.equal(evaluate([pr()], [run({ name: 'lint' })]).state, STATES.NO_EVIDENCE);
});

test('failing, cancelled or skipped CI is Not done', () => {
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'neutral', 'timed_out', null]) {
    const result = evaluate([pr()], [run({ conclusion })]);
    assert.equal(result.state, STATES.NOT_DONE, `${conclusion} must not pass`);
  }
});

test('CI still running is Not done', () => {
  const result = evaluate([pr()], [run({ status: 'in_progress', conclusion: null })]);
  assert.equal(result.state, STATES.NOT_DONE);
  assert.match(result.reasons[0], /still in_progress/);
});

test('the newest required check wins: an old pass cannot hide a newer failure', () => {
  const result = evaluate([pr()], [run({ id: 100, conclusion: 'success' }), run({ id: 101, conclusion: 'failure' })]);
  assert.equal(result.state, STATES.NOT_DONE);
});

test('a merged PR with no head SHA is Blocked', () => {
  assert.equal(evaluate([pr({ head: { ref: 'fix/DG-1' } })], [run()]).state, STATES.BLOCKED);
});

test('mentionsIssueKey matches whole keys only, case-insensitively', () => {
  assert.equal(mentionsIssueKey('DG-1: fix', 'DG-1'), true);
  assert.equal(mentionsIssueKey('fix/dg-1-rounding', 'DG-1'), true);
  assert.equal(mentionsIssueKey('[DG-1]', 'DG-1'), true);
  assert.equal(mentionsIssueKey('DG-10', 'DG-1'), false);
  assert.equal(mentionsIssueKey('XDG-1', 'DG-1'), false);
  assert.equal(mentionsIssueKey(undefined, 'DG-1'), false);
  assert.equal(findLinkedPulls(null, 'DG-1').length, 0);
});

test('pickRequiredCheck ignores non-Actions runs and picks the newest', () => {
  assert.equal(pickRequiredCheck([run({ app: { id: 1 } })], 'test'), null);
  assert.equal(pickRequiredCheck([run({ id: 5 }), run({ id: 9 })], 'test').id, 9);
});

test('preflight blocks without a repository or a token', () => {
  assert.deepEqual(preflight({ tokenPresent: true, config: { owner: '', repo: '' } }).reasons, [REPO_NOT_CONFIGURED]);
  assert.deepEqual(preflight({ tokenPresent: false, config }).reasons, [GITHUB_NOT_CONNECTED]);
  assert.equal(preflight({ tokenPresent: true, config }), null);
});

test('every GitHub error maps to Blocked', () => {
  for (const status of [401, 403, 404, 429, 500, undefined]) {
    assert.equal(verdictForGithubError(status, 'acme/shop').state, STATES.BLOCKED, `status ${status}`);
  }
});

test('all failing gates are reported together: unmerged AND failing CI', () => {
  const result = evaluate([pr({ merged_at: null })], [run({ conclusion: 'failure' })]);
  assert.equal(result.state, STATES.NOT_DONE);
  assert.equal(result.reasons.length, 2);
  assert.match(result.reasons[0], /not merged/);
  assert.match(result.reasons[1], /concluded `failure`/);
});

test('an unmerged PR with no CI is Not done and says both', () => {
  const result = evaluate([pr({ merged_at: null })], []);
  assert.equal(result.state, STATES.NOT_DONE);
  assert.equal(result.reasons.length, 2);
});

test('side branch + unmerged + failing CI reports three failures', () => {
  const result = evaluate([pr({ base: { ref: 'temp' }, merged_at: null })], [run({ conclusion: 'failure' })]);
  assert.equal(result.state, STATES.NOT_DONE);
  assert.equal(result.reasons.length, 3);
});

test('DONE lists the diff gates and has no failed gates', () => {
  const result = evaluate([pr()], [run()]);
  assert.deepEqual(result.failedGates, []);
  assert.match(result.reasons.at(-1), /^Diff gates passed/);
});

test('every failure carries a stable gate ID', () => {
  const result = evaluate([pr({ merged_at: null })], [run({ conclusion: 'failure' })]);
  assert.deepEqual(result.failedGates, ['not_merged', 'ci_failed']);
});

test('a merged PR with green CI that skips a test is Not done (diff gates override green CI)', () => {
  const files = [{ filename: 'tests/test_discount.py', status: 'modified', additions: 1, deletions: 0, patch: '+@pytest.mark.skip(reason="flaky")' }];
  const result = evaluate([pr()], [run()], files);
  assert.equal(result.state, STATES.NOT_DONE);
  assert.deepEqual(result.failedGates, ['skip_marker']);
});

test('a merged PR with green CI that edits the workflow needs a human', () => {
  const files = [{ filename: '.github/workflows/ci.yml', status: 'modified', additions: 1, deletions: 1, patch: '-      - run: pytest -q\n+      - run: pytest -q || true' }];
  const result = evaluate([pr()], [run()], files);
  assert.equal(result.state, STATES.NEEDS_HUMAN);
  assert.deepEqual(result.failedGates, ['protected_path']);
});

test('Not done outranks Needs human when both apply', () => {
  const files = [
    { filename: '.github/workflows/ci.yml', status: 'modified', additions: 1, deletions: 0, patch: '+ x' },
    { filename: 'tests/test_a.py', status: 'removed', additions: 0, deletions: 5, patch: '-def test_a():\n-    assert 1 == 1' },
  ];
  assert.equal(evaluate([pr()], [run()], files).state, STATES.NOT_DONE);
});

test('a truncated diff blocks even when everything else passes', () => {
  assert.equal(evaluate([pr()], [run()], GOOD_FILES, 5000).state, STATES.BLOCKED);
});

test('diff not fetched at all blocks', () => {
  const result = evaluateGithubEvidence({ issueKey: 'DG-1', config, pulls: [pr()], checkRuns: [run()], files: null });
  assert.equal(result.state, STATES.BLOCKED);
  assert.deepEqual(result.failedGates, ['diff_unavailable']);
});

test('rulesVersionFor changes with the gate rules and settings, not the token', () => {
  const a = rulesVersionFor(config);
  assert.equal(a, rulesVersionFor({ ...config, tokenSavedAt: 'x', updatedAt: 'y' }));
  assert.notEqual(a, rulesVersionFor({ ...config, requiredCheck: 'lint' }));
  assert.notEqual(a, rulesVersionFor({ ...config, repo: 'other' }));
  assert.match(a, new RegExp(`^${GATES_VERSION}\\|`));
});

// --- Admin-pinned PR ------------------------------------------------------------------
test('a pinned PR is evaluated even if its title does not mention the key', () => {
  const pinned = pr({ number: 42, title: 'Unrelated title', head: { ref: 'feature/x', sha: HEAD } });
  const result = evaluateGithubEvidence({ issueKey: 'JUDGE-7', config, pulls: [pinned], checkRuns: [run()], files: GOOD_FILES, changedFiles: GOOD_FILES.length, linkedPrNumber: 42 });
  assert.equal(result.state, STATES.DONE);
  assert.equal(result.evidence.linkSource, 'admin');
});

test('a pinned PR overrides key matching: other PRs mentioning the key are ignored', () => {
  const pinned = pr({ number: 42, title: 'x' });
  const result = evaluateGithubEvidence({ issueKey: 'DG-1', config, pulls: [pinned, pr({ number: 7 })], checkRuns: [run()], files: GOOD_FILES, changedFiles: 2, linkedPrNumber: 42 });
  assert.equal(result.evidence.prNumber, 42);
  assert.ok(!result.failedGates.includes('multiple_prs'));
});

test('a pinned PR that GitHub no longer has is No evidence', () => {
  const result = evaluateGithubEvidence({ issueKey: 'DG-1', config, pulls: [], checkRuns: null, files: null, linkedPrNumber: 99 });
  assert.equal(result.state, STATES.NO_EVIDENCE);
  assert.deepEqual(result.failedGates, ['linked_pr_missing']);
});

test('key-matched evidence records its link source', () => {
  assert.equal(evaluate([pr()], [run()]).evidence.linkSource, 'issue key');
});

// --- gates-5: titles no longer link PRs (retitle attack found in the audit) ------------
test('attack: retitling an old merged PR to mention the ticket does not link it', () => {
  const retitled = pr({ number: 3, title: 'DG-1: totally the fix', head: { ref: 'old-feature', sha: HEAD } });
  const result = evaluate([retitled], [run()]);
  assert.equal(result.state, STATES.NO_EVIDENCE);
  assert.deepEqual(result.failedGates, ['no_linked_pr']);
  assert.match(result.reasons[0], /branch name/);
});

test('a 403 is explained as access or rate limit', () => {
  assert.match(verdictForGithubError(403, 'acme/shop').reasons[0], /may not have access/);
});
