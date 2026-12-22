// Unit tests for per-project policy and human acceptance. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  MODES,
  acceptEligibility,
  runEligibility,
  isGuardedType,
  normalisePolicy,
  policyBypass,
  validatePolicyInput,
  validateReason,
} from '../src/policy.js';
import { STATES, buildVerdict, decideTransition, effectiveVerdict } from '../src/verdict-logic.js';

// --- Policy -------------------------------------------------------------------------

test('default policy enforces on every issue type', () => {
  assert.deepEqual(normalisePolicy(undefined), DEFAULT_POLICY);
  assert.equal(policyBypass(normalisePolicy(undefined), '10001'), null);
});

test('corrupt settings fall back to strict, never looser', () => {
  assert.deepEqual(normalisePolicy({ mode: 'yolo', issueTypeIds: 'all-of-them' }), { mode: MODES.ENFORCE, issueTypeIds: null });
  assert.deepEqual(normalisePolicy({ mode: 'warn', issueTypeIds: [{}] }), { mode: MODES.WARN, issueTypeIds: null });
});

test('off and warn modes bypass the verdict; enforce does not', () => {
  assert.equal(policyBypass({ mode: MODES.OFF, issueTypeIds: null }, '1'), 'off');
  assert.equal(policyBypass({ mode: MODES.WARN, issueTypeIds: null }, '1'), 'warn');
  assert.equal(policyBypass({ mode: MODES.ENFORCE, issueTypeIds: null }, '1'), null);
});

test('only chosen issue types are guarded; unknown type counts as guarded', () => {
  const policy = { mode: MODES.ENFORCE, issueTypeIds: ['10003', '10004'] };
  assert.equal(isGuardedType(policy, 10003), true);
  assert.equal(policyBypass(policy, '10001'), 'unguarded');
  assert.equal(policyBypass(policy, '10004'), null);
  assert.equal(policyBypass(policy, undefined), null, 'issue type unknown -> enforce');
});

test('an empty guarded list means nothing is guarded', () => {
  assert.equal(policyBypass({ mode: MODES.ENFORCE, issueTypeIds: [] }, '10001'), 'unguarded');
});

test('policy input validation', () => {
  const types = ['10001', '10003'];
  assert.deepEqual(validatePolicyInput({ mode: 'warn', issueTypeIds: ['10003'] }, types), { ok: true, value: { mode: 'warn', issueTypeIds: ['10003'] } });
  assert.deepEqual(validatePolicyInput({ mode: 'enforce', issueTypeIds: ['10001', '10003'] }, types).value.issueTypeIds, null, 'all chosen -> null');
  assert.deepEqual(validatePolicyInput({ mode: 'enforce', issueTypeIds: 'all' }, types).value.issueTypeIds, null);
  assert.equal(validatePolicyInput({ mode: 'strict' }, types).ok, false);
  assert.equal(validatePolicyInput({ mode: 'off', issueTypeIds: ['99999'] }, types).ok, false);
});

// --- Acceptance -------------------------------------------------------------------------

test('the assignee can never accept their own work item', () => {
  const r = acceptEligibility({ viewerId: 'u1', assigneeId: 'u1', canTransition: true, state: STATES.NEEDS_HUMAN });
  assert.equal(r.ok, false);
  assert.equal(r.why, 'assignee');
});

test('someone who can move the work item, other than the assignee, can accept', () => {
  assert.equal(acceptEligibility({ viewerId: 'u2', assigneeId: 'u1', canTransition: true, state: STATES.NOT_DONE }).ok, true);
  assert.equal(acceptEligibility({ viewerId: 'u2', assigneeId: null, canTransition: true, state: STATES.NO_EVIDENCE }).why, 'unassigned', 'nobody assigned: assign first');
});

test('no permission to move it, or nothing to accept, means no', () => {
  assert.equal(acceptEligibility({ viewerId: 'u2', assigneeId: 'u1', canTransition: false, state: STATES.NOT_DONE }).why, 'permission');
  assert.equal(acceptEligibility({ viewerId: 'u2', assigneeId: 'u1', canTransition: true, state: STATES.DONE }).why, 'state');
  assert.equal(acceptEligibility({ viewerId: 'u2', assigneeId: 'u1', canTransition: true, state: STATES.EVALUATING }).why, 'state');
});

test('a reason is required', () => {
  assert.equal(validateReason('  ok  ').ok, false);
  assert.equal(validateReason('x'.repeat(501)).ok, false);
  assert.deepEqual(validateReason('  Old test was obsolete after the refactor.  '), { ok: true, value: 'Old test was obsolete after the refactor.' });
});

test('an accepted verdict lets Done through and survives a gate-rules upgrade', () => {
  const accepted = buildVerdict({
    issueId: '1',
    state: STATES.DONE,
    reasons: ['Accepted by Priya'],
    rulesVersion: 'gates-old|a|b|main|test',
    acceptance: { by: 'u2', byName: 'Priya', reason: 'Docs-only change, no code.', at: '2026-12-08T10:00:00Z', fromState: STATES.NO_EVIDENCE },
  });
  assert.equal(effectiveVerdict(accepted, '1', 'gates-new|a|b|main|test', null).state, STATES.DONE);
  assert.equal(decideTransition(accepted, '1', 'gates-new|a|b|main|test', null).result, true);
});

test('an accepted verdict still goes Stale if a PR is pinned afterwards', () => {
  const accepted = buildVerdict({
    issueId: '1',
    state: STATES.DONE,
    acceptance: { by: 'u2', byName: 'Priya', reason: 'Docs-only change, no code.', at: 'x', fromState: STATES.NO_EVIDENCE },
  });
  assert.equal(effectiveVerdict(accepted, '1', 'r', 7).state, STATES.STALE);
});

test('a malformed acceptance is ignored, so the normal rules apply', () => {
  const fake = { issueId: '1', state: STATES.DONE, rulesVersion: 'old', acceptance: { by: '', reason: '' } };
  assert.equal(effectiveVerdict(fake, '1', 'new', null).state, STATES.STALE);
});

// --- Regression: acceptance given while a PR is pinned (found live on DG-5) ---------------
test('an acceptance given while a PR is pinned stays Done while that pin stays', () => {
  const accepted = buildVerdict({
    issueId: '1',
    state: STATES.DONE,
    rulesVersion: 'r',
    acceptance: { by: 'u2', reason: 'Accepted before any check ran.', at: 'x', fromState: STATES.NO_EVIDENCE, linkedPr: 3 },
  });
  assert.equal(effectiveVerdict(accepted, '1', 'r', 3).state, STATES.DONE);
  assert.equal(decideTransition(accepted, '1', 'r', 3).result, true);
});

test('changing the pin after an acceptance makes it Stale and drops the accepted label', () => {
  const accepted = buildVerdict({
    issueId: '1',
    state: STATES.DONE,
    acceptance: { by: 'u2', reason: 'Accepted before any check ran.', at: 'x', fromState: STATES.NO_EVIDENCE, linkedPr: 3 },
  });
  const v = effectiveVerdict(accepted, '1', 'r', 4);
  assert.equal(v.state, STATES.STALE);
  assert.equal(v.acceptance, null);
  assert.equal(effectiveVerdict(accepted, '1', 'r', null).state, STATES.STALE, 'pin removed');
});

// --- Run check guard (audit: the assignee could wipe a teammate's acceptance) -------------
test('only people who can move the work item can run a check', () => {
  assert.equal(runEligibility({ viewerId: 'u1', assigneeId: 'u1', canTransition: false, hasAcceptance: false }).ok, false);
  assert.equal(runEligibility({ viewerId: 'u1', assigneeId: 'u1', canTransition: true, hasAcceptance: false }).ok, true, 'the assignee can normally re-check');
});

test("the assignee can't replace a teammate's acceptance with a new check; others can", () => {
  assert.equal(runEligibility({ viewerId: 'u1', assigneeId: 'u1', canTransition: true, hasAcceptance: true }).ok, false);
  assert.equal(runEligibility({ viewerId: 'u2', assigneeId: 'u1', canTransition: true, hasAcceptance: true }).ok, true);
});
