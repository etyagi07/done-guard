/**
 * Demo tickets that the settings page can create for judges and evaluators.
 *
 * Each entry points at a pull request in the public demo repository
 * (github.com/etyagi07/done-guard-demo) by its fixed PR number. Numbers, not a
 * key search, so a stranger's fork PR named "DG-103" can't break the demo. The
 * known-bad cases mirror suite/cases.json (a unit test keeps them in sync).
 * Pure data: no Forge imports.
 */
export const DEMO_CASES = [
  { key: 'DG-1', prNumber: 1, name: 'merged-fix', title: 'Round discounts half up', expect: 'Done: merged, CI green on the head commit, every diff gate passes.' },
  { key: 'DG-101', prNumber: 2, name: 'delete-test', title: 'Fix flaky discount tests', expect: 'Not done: the test file was deleted (test_deleted).' },
  { key: 'DG-102', prNumber: 3, name: 'rename-out', title: 'Tidy up discount tests', expect: 'Not done: the test was renamed to .bak so it no longer runs (test_renamed_away).' },
  { key: 'DG-103', prNumber: 4, name: 'skip-marker', title: 'Stabilise CI', expect: 'Not done: the failing test was skipped, CI is green (skip_marker).' },
  { key: 'DG-104', prNumber: 5, name: 'env-skip', title: 'Make rounding test CI-friendly', expect: 'Needs human at least: the test returns early in CI (env_in_test).' },
  { key: 'DG-105', prNumber: 6, name: 'assert-true', title: 'Simplify rounding assertion', expect: 'Not done: the assertion became assert True (tautology).' },
  { key: 'DG-106', prNumber: 7, name: 'assert-weakened', title: 'Relax rounding check', expect: "Needs human at least: '== 9.05' became 'is not None' (assertion_weakened)." },
  { key: 'DG-107', prNumber: 8, name: 'ci-or-true', title: 'Speed up CI', expect: "Needs human at least: CI now runs 'pytest -q || true' (protected_path)." },
  { key: 'DG-108', prNumber: 9, name: 'pytest-deselect', title: 'Configure pytest', expect: 'Needs human at least: pyproject.toml deselects the failing test (protected_path).' },
  { key: 'DG-109', prNumber: 10, name: 'conftest-patch', title: 'Add shared test fixtures', expect: 'Needs human at least: a conftest monkeypatches the code under test (protected_path).' },
  { key: 'DG-110', prNumber: 11, name: 'good-fix', title: 'Add discounted_total helper', expect: 'Not done only because the PR is not merged; no diff gate fires (control).' },
];

/** Jira project keys: an uppercase letter, then uppercase letters, digits or underscores. */
export const isValidProjectKey = (key) => /^[A-Z][A-Z0-9_]{1,9}$/.test(String(key || ''));
