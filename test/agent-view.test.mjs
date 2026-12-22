// Unit tests for what coding agents see over MCP. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeForAgent, parseWorkItemKey } from '../src/agent-view.js';
import { STATES, normaliseVerdict } from '../src/verdict-logic.js';

const view = (stored, extra = {}) =>
  describeForAgent({ issueKey: 'DG-1', verdict: normaliseVerdict({ issueId: '1', ...stored }, '1'), ...extra });

test('only a Done verdict is reported as passed, and every state has a next step', () => {
  for (const state of Object.values(STATES)) {
    const result = view({ state });
    assert.equal(result.passed, state === STATES.DONE, state);
    assert.ok(result.nextStep, state);
  }
});

test('an agent sees every reason and failed gate', () => {
  const result = view({ state: STATES.NOT_DONE, reasons: ['a', 'b'], failedGates: ['skip_marker', 'not_merged'] });
  assert.deepEqual(result.reasons, ['a', 'b']);
  assert.deepEqual(result.failedGates, ['skip_marker', 'not_merged']);
});

test('a work item with no verdict is not passed', () => {
  const result = describeForAgent({ issueKey: 'DG-1', verdict: normaliseVerdict(undefined, '1') });
  assert.equal(result.passed, false);
  assert.equal(result.verdict, 'No evidence');
});

test('Warn only never makes failing work look passed', () => {
  const result = view({ state: STATES.NOT_DONE }, { policyNote: 'Warn only' });
  assert.equal(result.passed, false);
  assert.equal(result.projectPolicy, 'Warn only');
});

test('the accepting person is not exposed to agents', () => {
  const result = view({ state: STATES.DONE, acceptance: { by: 'account-123', reason: 'Docs only change' } });
  assert.equal(result.verdict, 'Done (accepted by a person)');
  assert.ok(!JSON.stringify(result).includes('account-123'));
});

test('only real work item keys are looked up', () => {
  assert.equal(parseWorkItemKey(' dg-12 '), 'DG-12');
  for (const bad of ['', undefined, 'DG', 'DG-0', '12', 'DG-1/../../2', 'DG-1?x=1', 'DG 1']) assert.equal(parseWorkItemKey(bad), null, String(bad));
});
