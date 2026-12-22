// Unit tests for Done Guard's verdict logic. Run with: npm test
// The rule under test: only a well-formed DONE verdict for THIS issue passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATES,
  FAIL_CLOSED_MESSAGE,
  decideTransition,
  normaliseVerdict,
  verdictKey,
} from '../src/verdict-logic.js';

const RULES = 'gates-test|acme|shop|main|test';

const doneVerdict = (issueId = '10000') => ({
  issueId,
  state: STATES.DONE,
  reasons: [],
  evaluatedAt: '2026-12-06T10:00:00.000Z',
  rulesVersion: RULES,
});

test('a DONE verdict for the same issue allows the transition', () => {
  assert.deepEqual(decideTransition(doneVerdict(), '10000', RULES), { result: true });
});

test('issue IDs are compared as strings (Jira may send numbers)', () => {
  assert.equal(decideTransition(doneVerdict('10000'), 10000, RULES).result, true);
});

test('no stored verdict blocks with "No evidence" and a hint', () => {
  const decision = decideTransition(undefined, '10000');
  assert.equal(decision.result, false);
  assert.match(decision.errorMessage, /^Done Guard: No evidence\./);
  assert.match(decision.errorMessage, /Run a Done Guard check first\.$/);
});

test('every state other than DONE blocks', () => {
  for (const state of Object.values(STATES).filter((s) => s !== STATES.DONE)) {
    const decision = decideTransition({ issueId: '10000', state, reasons: ['x'] }, '10000');
    assert.equal(decision.result, false, `${state} must block`);
    assert.ok(decision.errorMessage.startsWith('Done Guard: '), `${state} needs a message`);
  }
});

test('a DONE verdict belonging to another issue (e.g. a clone) blocks', () => {
  assert.equal(decideTransition(doneVerdict('99999'), '10000', RULES).result, false);
});

test('junk or unknown states never pass', () => {
  for (const junk of [null, 'DONE', 42, [], {}, { issueId: '10000', state: 'done' }, { issueId: '10000', state: 'APPROVED' }]) {
    assert.equal(decideTransition(junk, '10000').result, false, `${JSON.stringify(junk)} must block`);
  }
});

test('a missing issue ID fails closed', () => {
  for (const id of [undefined, null, '']) {
    assert.deepEqual(decideTransition(doneVerdict(), id, RULES), { result: false, errorMessage: FAIL_CLOSED_MESSAGE });
  }
});

test('the first reason is included in the message', () => {
  const decision = decideTransition(
    { issueId: '10000', state: STATES.NOT_DONE, reasons: ['Check `test` failed on abc123.'] },
    '10000'
  );
  assert.equal(decision.errorMessage, 'Done Guard: Not done. Check `test` failed on abc123.');
});

test('normaliseVerdict falls back to No evidence for malformed data', () => {
  assert.equal(normaliseVerdict({ issueId: '10000', state: 'BOGUS' }, '10000').state, STATES.NO_EVIDENCE);
  assert.deepEqual(normaliseVerdict({ issueId: '10000', state: STATES.BLOCKED, reasons: 'nope' }, '10000').reasons, []);
});

test('verdicts are keyed by issue ID', () => {
  assert.equal(verdictKey('10000'), 'verdict:10000');
});

// --- Step 4: running a check -------------------------------------------------
import { EVALUATING_TIMEOUT_MS, buildVerdict, canStartCheck } from '../src/verdict-logic.js';
import { GITHUB_NOT_CONNECTED } from '../src/gates.js';

test('an EVALUATING verdict blocks the transition (fail closed while a check runs)', () => {
  const evaluating = buildVerdict({ issueId: '10000', state: STATES.EVALUATING, runId: 'r1', startedAt: new Date().toISOString() });
  const decision = decideTransition(evaluating, '10000');
  assert.equal(decision.result, false);
  assert.match(decision.errorMessage, /^Done Guard: Evaluating\./);
});

test('a new check may start unless one is running and fresh', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  const running = (msAgo) =>
    normaliseVerdict(
      buildVerdict({ issueId: '1', state: STATES.EVALUATING, runId: 'r', startedAt: new Date(now - msAgo).toISOString() }),
      '1'
    );
  assert.equal(canStartCheck(running(10_000), now), false, 'fresh running check');
  assert.equal(canStartCheck(running(EVALUATING_TIMEOUT_MS + 1), now), true, 'stuck check can be restarted');
  assert.equal(canStartCheck(normaliseVerdict({ issueId: '1', state: STATES.EVALUATING }, '1'), now), true, 'no start time');
  assert.equal(canStartCheck(normaliseVerdict(undefined, '1'), now), true, 'no verdict yet');
});

test('normaliseVerdict keeps runId and timestamps so superseded runs can be detected', () => {
  const v = normaliseVerdict(buildVerdict({ issueId: '1', state: STATES.BLOCKED, runId: 'abc', startedAt: 's', evaluatedAt: 'e' }), '1');
  assert.equal(v.runId, 'abc');
  assert.equal(v.startedAt, 's');
  assert.equal(v.evaluatedAt, 'e');
});

test('the "run a check" hint appears only when no check has run or the verdict is stale', () => {
  const evaluated = buildVerdict({ issueId: '1', state: STATES.NO_EVIDENCE, reasons: [GITHUB_NOT_CONNECTED], evaluatedAt: 'e' });
  assert.equal(decideTransition(evaluated, '1').errorMessage, `Done Guard: No evidence. ${GITHUB_NOT_CONNECTED}`);
  assert.match(decideTransition(undefined, '1').errorMessage, /Run a Done Guard check first\.$/);
  assert.match(decideTransition({ issueId: '1', state: STATES.STALE, reasons: ['AC changed.'] }, '1').errorMessage, /Run a Done Guard check first\.$/);
});

// --- Rules binding: Stale -------------------------------------------------------
import { effectiveVerdict, STALE_RULES_REASON } from '../src/verdict-logic.js';

test('a DONE verdict computed under other rules is Stale and blocks', () => {
  const decision = decideTransition(doneVerdict(), '10000', 'gates-test|acme|shop|main|lint');
  assert.equal(decision.result, false);
  assert.equal(decision.errorMessage, `Done Guard: Stale. ${STALE_RULES_REASON} Run a Done Guard check first.`);
});

test('a DONE verdict with no recorded rules (older app version) is Stale', () => {
  const legacy = { ...doneVerdict(), rulesVersion: undefined };
  assert.equal(effectiveVerdict(legacy, '10000', RULES).state, STATES.STALE);
});

test('unknown current rules fail closed: DONE becomes Stale', () => {
  assert.equal(decideTransition(doneVerdict(), '10000', undefined).result, false);
});

test('non-DONE verdicts keep their own state and reasons under new rules', () => {
  const v = effectiveVerdict({ issueId: '1', state: STATES.NOT_DONE, reasons: ['x'], rulesVersion: 'old' }, '1', RULES);
  assert.equal(v.state, STATES.NOT_DONE);
  assert.deepEqual(v.reasons, ['x']);
});

// --- Admin PR link binding ----------------------------------------------------------
import { STALE_LINK_REASON } from '../src/verdict-logic.js';

const linkedDone = (prNumber, linkSource = 'admin') => ({ ...doneVerdict(), evidence: { prNumber, linkSource } });

test('a DONE verdict for the pinned PR stands while the pin is unchanged', () => {
  assert.equal(decideTransition(linkedDone(5), '10000', RULES, 5).result, true);
});

test('re-pinning to a different PR makes DONE Stale', () => {
  const decision = decideTransition(linkedDone(5), '10000', RULES, 6);
  assert.equal(decision.result, false);
  assert.equal(decision.errorMessage, `Done Guard: Stale. ${STALE_LINK_REASON} Run a Done Guard check first.`);
});

test('removing the pin makes a pin-based DONE Stale', () => {
  assert.equal(effectiveVerdict(linkedDone(5), '10000', RULES, null).state, STATES.STALE);
});

test('adding a pin makes a key-matched DONE Stale, even for the same PR', () => {
  assert.equal(effectiveVerdict(linkedDone(5, 'issue key'), '10000', RULES, 5).state, STATES.STALE);
});

test('a key-matched DONE with no pin stands', () => {
  assert.equal(decideTransition(linkedDone(5, 'issue key'), '10000', RULES, null).result, true);
});
