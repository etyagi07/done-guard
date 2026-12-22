// Keeps the app's demo tickets in sync with the verifier suite's cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEMO_CASES, isValidProjectKey } from '../src/demo-cases.js';

const suite = JSON.parse(readFileSync(new URL('../suite/cases.json', import.meta.url), 'utf8'));

test('every suite case has a demo ticket with the same key and name', () => {
  for (const c of suite) {
    const demo = DEMO_CASES.find((d) => d.key === c.key);
    assert.ok(demo, `missing demo case ${c.key}`);
    assert.equal(demo.name, c.name);
    assert.equal(demo.prNumber, c.prNumber, `${c.key} PR number`);
  }
});

test('demo cases have unique keys and an expected outcome', () => {
  assert.equal(new Set(DEMO_CASES.map((d) => d.key)).size, DEMO_CASES.length);
  for (const d of DEMO_CASES) assert.ok(d.expect.length > 10, d.key);
  assert.equal(new Set(DEMO_CASES.map((d) => d.prNumber)).size, DEMO_CASES.length, 'unique PR numbers');
});

test('project key validation', () => {
  for (const k of ['DG', 'JUDGE', 'AB_1']) assert.equal(isValidProjectKey(k), true, k);
  for (const k of ['', 'dg', '1DG', 'D', 'TOOLONGPROJECT', 'DG-1', '<x>']) assert.equal(isValidProjectKey(k), false, k);
});
