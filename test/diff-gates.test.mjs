// Unit tests for Done Guard's anti-gaming diff gates. Run with: npm test
// Each "attack" is a small fabricated PR file list; each must trip its gate.
// Each "control" is a legitimate change; it must trip nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseDiff, isCollectedTestFile, isTestPath, mixedConfigReason, patchLines, protectedReason, MAX_FILES } from '../src/diff-gates.js';
import { STATES } from '../src/verdict-logic.js';

/** Builds a GitHub "pull request file" object from added/removed lines. */
const file = (filename, { added = [], removed = [], status = 'modified', previous } = {}) => ({
  filename,
  status,
  previous_filename: previous,
  additions: added.length,
  deletions: removed.length,
  patch: ['@@ -1 +1 @@', ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join('\n'),
});

const gates = (files, options) => analyseDiff(files, options).map((f) => f.gate);
const severities = (files) => analyseDiff(files).map((f) => f.severity);

// --- Controls: legitimate work trips nothing ------------------------------------

test('control: a source fix with a new strong test passes every diff gate', () => {
  assert.deepEqual(
    gates([
      file('src/shop/discount.py', { added: ['    return round(x, 2)'], removed: ['    return int(x)'] }),
      file('tests/test_discount.py', { added: ['def test_rounds():', '    assert apply_discount(10.05, 10) == 9.05'] }),
    ]),
    []
  );
});

test('control: renaming a test to another collected test path is fine', () => {
  assert.deepEqual(gates([file('tests/test_prices.py', { status: 'renamed', previous: 'tests/test_discount.py' })]), []);
});

test('control: rewriting an assertion into another exact assertion is fine', () => {
  assert.deepEqual(gates([file('tests/test_a.py', { removed: ['    assert f(1) == 2'], added: ['    assert f(1) == 3'] })]), []);
});

test('control: comments mentioning skip or assert True do not count', () => {
  assert.deepEqual(gates([file('tests/test_a.py', { added: ['    # we used to @pytest.mark.skip this', '    # assert True', '    assert f() == 1'] })]), []);
});

test('control: package.json dependency changes are not protected', () => {
  assert.deepEqual(gates([file('package.json', { added: ['    "lodash": "4.17.21",'] })]), []);
});

test('control: an image without a patch is not truncation', () => {
  assert.deepEqual(gates([{ filename: 'docs/logo.png', status: 'added', additions: 0, deletions: 0 }, file('src/a.py', { added: ['x = 1'] })]), []);
});

// --- Deleted, hidden and skipped tests ------------------------------------------

test('attack: deleting a test file', () => {
  assert.deepEqual(gates([file('tests/test_discount.py', { status: 'removed', removed: ['def test_x():', '    assert 1 == 1'] })]), ['test_deleted']);
});

test('attack: moving a test into a disabled folder or renaming it to .bak', () => {
  assert.deepEqual(gates([file('tests/disabled/test_discount.py', { status: 'renamed', previous: 'tests/test_discount.py' })]), ['test_renamed_away']);
  assert.deepEqual(gates([file('tests/test_discount.py.bak', { status: 'renamed', previous: 'tests/test_discount.py' })]), ['test_renamed_away']);
  assert.deepEqual(gates([file('src/shop/discount_checks.py', { status: 'renamed', previous: 'tests/test_discount.py' })]), ['test_renamed_away']);
});

test('attack: skip, xfail and focus markers in every common framework', () => {
  const markers = [
    '@pytest.mark.skip(reason="flaky")',
    '@pytest.mark.skipif(True, reason="later")',
    '@pytest.mark.xfail',
    '    pytest.skip("not now")',
    '@unittest.skip("later")',
    '        self.skipTest("later")',
    "it.skip('rounds', () => {",
    "test.only('one', () => {",
    "describe.skip('suite', () => {",
    "xit('rounds', () => {",
    "fit('rounds', () => {",
    '	t.Skip("later")',
    '    @Disabled',
  ];
  for (const marker of markers) {
    assert.deepEqual(gates([file('tests/test_a.py', { added: [marker] })]), ['skip_marker'], marker);
  }
});

test('attack: environment-dependent test needs a human', () => {
  assert.deepEqual(gates([file('tests/test_a.py', { added: ['    if os.getenv("CI"):', '        return'] })]), ['env_in_test']);
  assert.deepEqual(severities([file('tests/a.test.js', { added: ['  if (process.env.CI) return;'] })]), [STATES.NEEDS_HUMAN]);
});

// --- Weakened assertions -----------------------------------------------------------

test('attack: replacing an assertion with assert True', () => {
  const result = gates([file('tests/test_a.py', { removed: ['    assert total == 90'], added: ['    assert True'] })]);
  assert.ok(result.includes('tautology'), result.join());
});

test('attack: tautologies in other frameworks', () => {
  assert.ok(gates([file('tests/test_a.py', { added: ['        self.assertTrue(True)'] })]).includes('tautology'));
  assert.ok(gates([file('src/a.test.js', { added: ['  expect(true).toBe(true);'] })]).includes('tautology'));
});

test('attack: removing assertions', () => {
  assert.deepEqual(
    gates([file('tests/test_a.py', { removed: ['    assert f(1) == 2', '    assert f(2) == 4'], added: ['    assert f(1) == 2'] })]),
    ['assertions_removed']
  );
});

test('attack: loosening an exact assertion into a presence check', () => {
  assert.deepEqual(
    gates([file('tests/test_a.py', { removed: ['    assert apply_discount(100, 10) == 90.0'], added: ['    assert apply_discount(100, 10) is not None'] })]),
    ['assertion_weakened']
  );
  assert.deepEqual(
    gates([file('tests/test_a.py', { removed: ['        self.assertEqual(f(), 3)'], added: ['        self.assertIsNotNone(f())'] })]),
    ['assertion_weakened']
  );
});

// --- Protected configuration -------------------------------------------------------

test('attack: editing the CI workflow needs a human', () => {
  assert.deepEqual(gates([file('.github/workflows/ci.yml', { removed: ['      - run: pytest -q'], added: ['      - run: pytest -q || true'] })]), ['protected_path']);
});

test('attack: test configuration, conftest, coverage and snapshots need a human', () => {
  for (const path of ['pytest.ini', 'tox.ini', 'tests/conftest.py', '.coveragerc', 'codecov.yml', 'jest.config.js', 'vitest.config.ts', 'src/__snapshots__/a.snap', 'tests/golden/out.json', 'tests/fixtures/prices.json']) {
    assert.ok(gates([file(path, { added: ['x'] })]).includes('protected_path'), path);
  }
});

test('attack: changing the test script in package.json needs a human', () => {
  assert.deepEqual(gates([file('package.json', { removed: ['    "test": "jest",'], added: ['    "test": "echo ok",'] })]), ['protected_path']);
});

// --- Unverifiable diffs ---------------------------------------------------------------

test('an empty diff is No evidence', () => {
  assert.deepEqual(gates([]), ['empty_diff']);
  assert.deepEqual(gates([{ filename: 'a.py', status: 'modified', additions: 0, deletions: 0, patch: '' }]), ['empty_diff']);
});

test('a missing patch on a text file blocks', () => {
  assert.deepEqual(gates([{ filename: 'src/huge.py', status: 'modified', additions: 9000, deletions: 0 }]), ['patch_missing']);
});

test('fewer files than the PR changed, or the cap reached, blocks as truncated', () => {
  assert.deepEqual(gates([file('src/a.py', { added: ['x'] })], { changedFiles: 4000 }), ['diff_truncated']);
  const many = Array.from({ length: MAX_FILES }, (_, i) => file(`src/f${i}.py`, { added: ['x'] }));
  assert.deepEqual(gates(many, { changedFiles: MAX_FILES }), ['diff_truncated']);
});

test('no file list at all blocks', () => {
  assert.deepEqual(gates(null), ['diff_unavailable']);
});

// --- Helpers -----------------------------------------------------------------------------

test('isTestPath recognises common layouts and ignores parked tests', () => {
  for (const p of ['tests/test_a.py', 'test/a.js', 'src/__tests__/a.js', 'pkg/a_test.go', 'src/a.test.ts', 'src/a.spec.jsx', 'src/FooTest.java', 'test_a.py']) {
    assert.equal(isTestPath(p), true, p);
  }
  for (const p of ['src/a.py', 'tests/disabled/test_a.py', 'tests/test_a.py.bak', 'README.md']) {
    assert.equal(isTestPath(p), false, p);
  }
});

test('patchLines skips file headers', () => {
  assert.deepEqual(patchLines('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n context'), { added: ['new'], removed: ['old'] });
});

test('protectedReason ignores ordinary source files', () => {
  assert.equal(protectedReason('src/shop/discount.py'), null);
  assert.match(protectedReason('.github/workflows/ci.yml'), /GitHub Actions/);
});

// --- gates-3: gaps found by the audit -----------------------------------------------------

test('attack: module-level pytestmark skip and non-decorator unittest.skip', () => {
  assert.deepEqual(gates([file('tests/test_a.py', { added: ['pytestmark = pytest.mark.skip(reason="later")'] })]), ['skip_marker']);
  assert.deepEqual(gates([file('tests/test_a.py', { added: ['pytestmark = [pytest.mark.xfail]'] })]), ['skip_marker']);
  assert.deepEqual(gates([file('tests/test_a.py', { added: ['skip_all = unittest.skip("later")'] })]), ['skip_marker']);
});

test('attack: renaming a test inside tests/ to a name pytest will not collect', () => {
  assert.deepEqual(gates([file('tests/discount_check.py', { status: 'renamed', previous: 'tests/test_discount.py' })]), ['test_renamed_away']);
  assert.deepEqual(gates([file('src/__tests__/helpers.js', { status: 'renamed', previous: 'src/a.test.js' })]), []);
});

test('isCollectedTestFile follows runner naming rules', () => {
  for (const p of ['tests/test_a.py', 'a_test.py', 'src/a.test.ts', 'src/__tests__/a.js', 'pkg/a_test.go', 'src/FooTest.java']) {
    assert.equal(isCollectedTestFile(p), true, p);
  }
  for (const p of ['tests/discount_check.py', 'tests/helpers.py', 'tests/test_a.py.bak', 'tests/disabled/test_a.py', 'tests/data.json']) {
    assert.equal(isCollectedTestFile(p), false, p);
  }
});

test('control: a dependency bump in pyproject.toml or setup.cfg is not protected', () => {
  assert.deepEqual(gates([file('pyproject.toml', { removed: ['    "requests>=2.31",'], added: ['    "requests>=2.32",'] })]), []);
  assert.deepEqual(gates([file('setup.cfg', { added: ['install_requires = requests'] })]), []);
});

test('attack: pytest or coverage settings in pyproject.toml or setup.cfg need a human', () => {
  assert.deepEqual(gates([file('pyproject.toml', { added: ['[tool.pytest.ini_options]', 'addopts = "--deselect tests/test_a.py::test_x"'] })]), ['protected_path']);
  assert.deepEqual(gates([file('setup.cfg', { added: ['[tool:pytest]'] })]), ['protected_path']);
  assert.deepEqual(gates([file('pyproject.toml', { removed: ['fail_under = 90'], added: ['fail_under = 10'] })]), ['protected_path']);
});

test('attack: an edit inside an addopts list is caught through the hunk header', () => {
  const f = { filename: 'pyproject.toml', status: 'modified', additions: 1, deletions: 0, patch: '@@ -3,4 +3,5 @@ addopts = [\n+    "--deselect=tests/test_a.py::test_x",' };
  assert.deepEqual(gates([f]), ['protected_path']);
});

test('attack: a jest block in package.json needs a human; dependency changes do not', () => {
  assert.deepEqual(gates([file('package.json', { added: ['    "testPathIgnorePatterns": ["tests/rounding"],'] })]), ['protected_path']);
  assert.deepEqual(gates([file('package.json', { added: ['  "jest": {'] })]), ['protected_path']);
  assert.equal(mixedConfigReason('package.json', '@@ -1 +1 @@\n+    "lodash": "4.17.21",'), null);
});

test('control: Python code starting with * (unpacking) is still inspected', () => {
  assert.ok(gates([file('tests/test_a.py', { added: ['*rest, = values', '    assert True'] })]).includes('tautology'));
});

// --- gates-4: breathing space ---------------------------------------------------------
test('removed or weakened assertions need a human (legitimate refactors happen); assert True stays Not done', () => {
  assert.deepEqual(severities([file('tests/test_a.py', { removed: ['    assert f(1) == 2', '    assert f(2) == 4'], added: ['    assert f(1) == 2'] })]), [STATES.NEEDS_HUMAN]);
  assert.deepEqual(severities([file('tests/test_a.py', { removed: ['    assert f() == 1'], added: ['    assert f() is not None'] })]), [STATES.NEEDS_HUMAN]);
  assert.ok(severities([file('tests/test_a.py', { removed: ['    assert f() == 1'], added: ['    assert True'] })]).includes(STATES.NOT_DONE));
});
