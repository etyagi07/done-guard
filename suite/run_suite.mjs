#!/usr/bin/env node
/**
 * Done Guard verifier suite: tests the checker against real pull requests.
 *
 * For every case in cases.json it fetches the PR's evidence from GitHub, runs
 * the exact gate code the app ships (src/gates.js + src/diff-gates.js) and checks:
 *   - known-bad cases: every expected gate fired, and the verdict is not DONE;
 *   - controls: no diff gate fired (only "not merged" is allowed, since suite
 *     PRs are never merged).
 * Exits non-zero if any case misses, so it can gate changes to the gates.
 *
 * Usage:
 *   GITHUB_TOKEN=$(gh auth token) node suite/run_suite.mjs [owner/repo]
 */
import { readFileSync } from 'node:fs';
import { evaluateGithubEvidence, findLinkedPulls } from '../src/gates.js';
import { STATES } from '../src/verdict-logic.js';

const repoArg = process.argv[2] || 'etyagi07/done-guard-demo';
const [owner, repo] = repoArg.split('/');
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.error('Set GITHUB_TOKEN (for example: GITHUB_TOKEN=$(gh auth token)).');
  process.exit(2);
}

const config = { owner, repo, baseBranch: 'main', requiredCheck: 'test' };
const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));

/** Same requests the app's evaluator makes (src/github.js), using Node's fetch. */
const gh = async (path) => {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!response.ok) throw new Error(`GitHub ${path} -> ${response.status}`);
  return response.json();
};

/** Diff gates are everything except the pull-request-level gates. */
const PR_LEVEL_GATES = new Set(['not_merged', 'wrong_base_branch', 'ci_missing', 'ci_running', 'ci_failed']);

const pulls = await gh(`/repos/${owner}/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=100`);
const rows = [];
let failures = 0;

for (const testCase of cases) {
  // The case's own PR, by number, and only if its branch carries the case key.
  const linked = findLinkedPulls(pulls.filter((p) => p.number === testCase.prNumber), testCase.key);
  let checkRuns = null;
  let files = null;
  let changedFiles;
  if (linked.length === 1) {
    const pr = linked[0];
    const checks = await gh(`/repos/${owner}/${repo}/commits/${pr.head.sha}/check-runs?check_name=${config.requiredCheck}&per_page=100`);
    checkRuns = checks.check_runs;
    changedFiles = (await gh(`/repos/${owner}/${repo}/pulls/${pr.number}`)).changed_files;
    // Same pagination as the app (src/github.js listPullFiles): up to 10 pages of 100.
    files = [];
    for (let page = 1; page <= 10; page += 1) {
      const batch = await gh(`/repos/${owner}/${repo}/pulls/${pr.number}/files?per_page=100&page=${page}`);
      files.push(...batch);
      if (batch.length < 100) break;
    }
  }

  const result = evaluateGithubEvidence({ issueKey: testCase.key, config, pulls: linked, checkRuns, files, changedFiles });
  const diffGates = result.failedGates.filter((g) => !PR_LEVEL_GATES.has(g));
  const ci = checkRuns?.find((r) => r.name === config.requiredCheck)?.conclusion ?? '-';

  let ok;
  let why = '';
  if (linked.length !== 1) {
    ok = false;
    why = `expected 1 linked PR, found ${linked.length}`;
  } else if (testCase.expectState) {
    // A merged control must actually come back with this state (e.g. DONE).
    ok = result.state === STATES[testCase.expectState];
    if (!ok) why = `expected ${testCase.expectState}, got ${result.state} (${result.failedGates.join(', ')})`;
  } else if (testCase.control) {
    // An unmerged control: no anti-gaming (diff) gate may fire.
    ok = diffGates.length === 0;
    if (!ok) why = `false positive: ${diffGates.join(', ')}`;
  } else {
    const missing = testCase.expectGates.filter((g) => !result.failedGates.includes(g));
    ok = missing.length === 0 && result.state !== STATES.DONE;
    if (!ok) why = missing.length ? `missed: ${missing.join(', ')}` : 'verdict was DONE';
  }
  if (!ok) failures += 1;

  rows.push({
    case: `${testCase.key} ${testCase.name}`,
    pr: linked[0] ? `#${linked[0].number}` : '-',
    ci,
    verdict: result.state,
    gates: diffGates.join(', ') || '(none)',
    result: ok ? 'PASS' : `FAIL ${why}`,
  });
}

console.table(rows);
const bad = cases.filter((c) => !c.control).length;
const good = cases.length - bad;
console.log(
  `\nKnown-bad rejected: ${rows.filter((r, i) => !cases[i].control && r.result === 'PASS').length}/${bad}` +
    `   Controls accepted: ${rows.filter((r, i) => cases[i].control && r.result === 'PASS').length}/${good}` +
    `   ${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}`
);
process.exit(failures === 0 ? 0 : 1);
