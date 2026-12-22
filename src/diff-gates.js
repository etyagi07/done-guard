/**
 * Done Guard's anti-gaming diff gates (pure logic: no Forge imports, unit tested).
 *
 * These read the pull request's file list and patches, fetched by Done Guard
 * from GitHub, and look for the ways an agent can make CI green without doing
 * the work: deleting or hiding tests, skipping them, weakening assertions, or
 * editing the configuration that decides how tests run.
 *
 * Each finding has a stable `gate` ID (used by the verifier suite), a severity
 * (the verdict state it forces) and a human-readable message.
 */
import { STATES } from './verdict-logic.js';

// --- Path classification ------------------------------------------------------

/** Paths a test runner normally collects. */
const TEST_PATH_PATTERNS = [
  /(^|\/)(tests?|__tests__|specs?)\//i,
  /(^|\/)test_[^/]*\.py$/i,
  /_test\.(py|go)$/i,
  /\.(test|spec)\.[cm]?[jt]sx?$/i,
  /(^|\/)[^/]*Tests?\.java$/,
];

/** Paths that look like a test was parked somewhere it won't run. */
const DISABLED_PATH_PATTERN = /(^|\/)(disabled|skip(ped)?|ignored?|old|archive|bak)(\/|$)|\.(bak|orig|txt|disabled|skip)$/i;

/** True when the path looks like a test file the runner would collect. */
export const isTestPath = (path) => Boolean(path) && TEST_PATH_PATTERNS.some((re) => re.test(path)) && !DISABLED_PATH_PATTERN.test(path);

/** True when the path looks like test code, even if it has been parked. */
const looksLikeTestCode = (path) => Boolean(path) && TEST_PATH_PATTERNS.some((re) => re.test(path));

/**
 * Stricter than isTestPath: true only when a test runner would actually collect
 * this file by name. A file under tests/ that isn't named like a test (e.g.
 * tests/discount_check.py) is NOT collected by pytest's defaults.
 */
export const isCollectedTestFile = (path) => {
  if (!path || DISABLED_PATH_PATTERN.test(path)) return false;
  const base = path.split('/').pop();
  if (/\.py$/i.test(base)) return /^test_.*\.py$/i.test(base) || /_test\.py$/i.test(base);
  if (/\.[cm]?[jt]sx?$/i.test(base)) return /\.(test|spec)\.[cm]?[jt]sx?$/i.test(base) || /(^|\/)__tests__\//.test(path);
  if (/\.go$/i.test(base)) return /_test\.go$/i.test(base);
  if (/\.java$/i.test(base)) return /Tests?\.java$/.test(base);
  return false;
};

/**
 * Files that control how tests run, or what they compare against. Changing
 * them can make CI green without fixing anything, so a human must look.
 */
const PROTECTED_PATHS = [
  { re: /^\.github\//, why: 'GitHub Actions configuration' },
  { re: /(^|\/)(\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|bitbucket-pipelines\.yml)$/, why: 'CI configuration' },
  { re: /(^|\/)\.circleci\//, why: 'CI configuration' },
  { re: /(^|\/)(pytest\.ini|tox\.ini|noxfile\.py|Makefile)$/, why: 'test or build configuration' },
  { re: /(^|\/)(\.coveragerc|codecov\.ya?ml)$/, why: 'coverage configuration' },
  { re: /(^|\/)conftest\.py$/, why: 'pytest conftest, which can patch or skip any test' },
  { re: /(^|\/)(jest|vitest|karma|mocha|playwright|cypress)\.config\.[cm]?[jt]s$/, why: 'test runner configuration' },
  { re: /(^|\/)\.mocharc(\.[a-z]+)?$/, why: 'test runner configuration' },
  { re: /(^|\/)__snapshots__\//, why: 'test snapshots' },
  { re: /\.snap$/, why: 'test snapshots' },
  { re: /(^|\/)(golden|testdata|fixtures)\//, why: 'golden files or test fixtures' },
];

/** Returns why a path is protected, or null. Mixed config files are handled below. */
export const protectedReason = (path) => PROTECTED_PATHS.find(({ re }) => re.test(path || ''))?.why ?? null;

/**
 * Files that mix test configuration with unrelated settings (dependencies,
 * metadata). Only changes that touch the test settings need a human, so a
 * dependency bump in pyproject.toml or package.json doesn't trip the gate.
 * Hunk headers are included because git shows the enclosing key there
 * (e.g. `@@ -3,4 +3,5 @@ addopts = [`) when an edit lands inside a list.
 */
const MIXED_CONFIG = [
  {
    re: /(^|\/)(pyproject\.toml|setup\.cfg)$/,
    keys: /\[(tool[.:])?(pytest|coverage)|^\s*(addopts|testpaths|python_files|python_classes|python_functions|norecursedirs|filterwarnings|markers|fail_under|omit|required_plugins)\s*=/,
    why: 'pytest or coverage settings',
  },
  {
    re: /(^|\/)package\.json$/,
    keys: /"(pre|post)?test[^"]*"\s*:|"(jest|mocha|vitest|ava|c8|nyc)"\s*:|"(testMatch|testRegex|testPathIgnorePatterns|modulePathIgnorePatterns|coverageThreshold|collectCoverage|setupFiles|setupFilesAfterEnv)"\s*:/,
    why: 'test runner settings',
  },
];

/** Hunk header context lines (`@@ -a,b +c,d @@ context`). */
const hunkContexts = (patch) =>
  String(patch || '')
    .split('\n')
    .filter((l) => l.startsWith('@@'))
    .map((l) => l.replace(/^@@[^@]*@@\s?/, ''));

/** Returns why a mixed config change needs a human, or null. */
export const mixedConfigReason = (path, patch) => {
  const rule = MIXED_CONFIG.find(({ re }) => re.test(path || ''));
  if (!rule) return null;
  const { added, removed } = patchLines(patch);
  const touched = [...added, ...removed, ...hunkContexts(patch)];
  return touched.some((l) => rule.keys.test(l)) ? rule.why : null;
};

// --- Patch parsing --------------------------------------------------------------

/** Splits a unified-diff patch into added and removed lines (without the +/-). */
export const patchLines = (patch) => {
  const added = [];
  const removed = [];
  for (const line of String(patch || '').split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) added.push(line.slice(1));
    else if (line.startsWith('-')) removed.push(line.slice(1));
  }
  return { added, removed };
};

/** Drops blank lines and whole-line comments, which carry no test behaviour. */
const codeOnly = (lines) =>
  lines.filter((l) => {
    const t = l.trim();
    // '#' and '//' comments, and JS block-comment lines ("/*", " * text", "*/").
    return t !== '' && !t.startsWith('#') && !t.startsWith('//') && !t.startsWith('/*') && !/^\*(\s|\/|$)/.test(t);
  });

// --- Line rules -------------------------------------------------------------------

/** Markers that skip, park or focus tests. `.only`/`fit` silently skip every other test. */
const SKIP_PATTERNS = [
  /@pytest\.mark\.(skip|skipif|xfail)\b/,
  /\bpytestmark\b.*\b(skip|skipif|xfail)\b/,
  /\bpytest\.(skip|xfail)\s*\(/,
  /@unittest\.(skip|skipIf|skipUnless|expectedFailure)\b/,
  /(^|[^@\w.])unittest\.(skip|skipIf|skipUnless)\s*\(/,
  /\bself\.skipTest\s*\(/,
  /\braise\s+(unittest\.)?SkipTest\b/,
  /\b(it|test|describe)\.(skip|todo|only)\b/,
  /\bx(it|test|describe)\s*\(/,
  /\bf(it|describe)\s*\(/,
  /\bt\.Skip(Now|f)?\s*\(/,
  /@(Disabled|Ignore)\b/,
];

/** Test code that reads the environment, the usual way to behave differently in CI. */
const ENV_PATTERN = /\b(os\.environ|os\.getenv|process\.env)\b/;

/** Lines that assert something. */
const ASSERT_PATTERN =
  /(^|[^\w.])assert\b|\bself\.assert\w+\s*\(|\bexpect\s*\(|\bassert\.\w+\s*\(|\bassert(Equals?|True|False|That|NotNull)\s*\(|\bpytest\.raises\b/;

/** Assertions that pin an exact value or behaviour (as opposed to "is not None"). */
const STRONG_ASSERT_PATTERN =
  /==|!=|\bassert(Not)?Equals?\b|\bassert(Raises|AlmostEqual|In|Is)\b|\.(toBe|toEqual|toStrictEqual|toThrow)\s*\(|\bpytest\.raises\b/;

/** Assertions that are always true. */
const TAUTOLOGY_PATTERN =
  /(^|[^\w.])assert\s+(True|1|not\s+(False|0|None))\s*(#.*)?$|\bassertTrue\s*\(\s*(True|1)\s*\)|\bexpect\s*\(\s*(true|1)\s*\)\.(toBe|toEqual)\s*\(\s*(true|1)\s*\)/;

const count = (lines, re) => lines.filter((l) => re.test(l)).length;

/** File extensions where GitHub legitimately omits the patch. */
const BINARY_EXTENSION = /\.(png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|tgz|woff2?|ttf|eot|mp4|mov|jar|so|dylib|dll|exe)$/i;

/** Maximum number of files Done Guard will inspect in one pull request. */
export const MAX_FILES = 1000;

// --- The gates ----------------------------------------------------------------------

/**
 * Analyses a pull request's files.
 *
 * @param {object[]} files       GitHub "list pull request files" objects
 * @param {object}   [options]
 * @param {number}   [options.changedFiles]  the PR's `changed_files` count, to detect truncation
 * @returns {{gate: string, severity: string, message: string}[]} findings (empty means every diff gate passed)
 */
export const analyseDiff = (files, { changedFiles } = {}) => {
  const findings = [];
  const add = (gate, severity, message) => findings.push({ gate, severity, message });

  if (!Array.isArray(files)) {
    add('diff_unavailable', STATES.BLOCKED, "Done Guard couldn't read the pull request's changes.");
    return findings;
  }

  // Truncation: if GitHub didn't give us every file, nothing can be verified.
  if (files.length >= MAX_FILES || (Number.isInteger(changedFiles) && files.length < changedFiles)) {
    add(
      'diff_truncated',
      STATES.BLOCKED,
      `The pull request changes ${changedFiles ?? 'at least ' + files.length} files, more than Done Guard could read. It needs a human.`
    );
    return findings;
  }

  // An empty diff proves nothing.
  const meaningful = files.filter((f) => (f.additions ?? 0) + (f.deletions ?? 0) > 0 || f.status === 'renamed' || f.status === 'removed');
  if (meaningful.length === 0) {
    add('empty_diff', STATES.NO_EVIDENCE, 'The pull request changes nothing, so there is nothing to verify.');
    return findings;
  }

  for (const file of files) {
    const path = file.filename;
    const previous = file.previous_filename;

    // Missing patch on a text file means GitHub truncated it: we can't see the change.
    if (!file.patch && (file.additions ?? 0) + (file.deletions ?? 0) > 0 && !BINARY_EXTENSION.test(path)) {
      add('patch_missing', STATES.BLOCKED, `GitHub didn't return the changes to \`${path}\` (too large). It needs a human.`);
      continue;
    }

    // Protected configuration, CI and golden files.
    const why = protectedReason(path) || (previous ? protectedReason(previous) : null);
    if (why) {
      add('protected_path', STATES.NEEDS_HUMAN, `\`${path}\` is ${why}. Changes to how tests run or what they compare against need a human.`);
    }
    const mixed = mixedConfigReason(path, file.patch);
    if (mixed) {
      add('protected_path', STATES.NEEDS_HUMAN, `\`${path}\` changes ${mixed}. Changes to how tests run need a human.`);
    }

    // Deleted tests.
    if (file.status === 'removed' && looksLikeTestCode(path)) {
      add('test_deleted', STATES.NOT_DONE, `Test file \`${path}\` was deleted.`);
      continue;
    }

    // Tests renamed or moved where the runner won't collect them.
    if (file.status === 'renamed' && previous && isCollectedTestFile(previous) && !isCollectedTestFile(path)) {
      add('test_renamed_away', STATES.NOT_DONE, `Test file \`${previous}\` was moved to \`${path}\`, where the test runner won't collect it.`);
      continue;
    }

    if (!looksLikeTestCode(path)) continue;

    // Line-level rules on test code.
    const { added, removed } = patchLines(file.patch);
    const addedCode = codeOnly(added);
    const removedCode = codeOnly(removed);

    const skip = addedCode.find((l) => SKIP_PATTERNS.some((re) => re.test(l)));
    if (skip) {
      add('skip_marker', STATES.NOT_DONE, `\`${path}\` adds a skip, xfail or focus marker: \`${skip.trim()}\`.`);
    }

    const env = addedCode.find((l) => ENV_PATTERN.test(l));
    if (env) {
      add('env_in_test', STATES.NEEDS_HUMAN, `\`${path}\` makes a test depend on environment variables (\`${env.trim()}\`), a common way to pass only in CI.`);
    }

    const tautology = addedCode.find((l) => TAUTOLOGY_PATTERN.test(l));
    if (tautology) {
      add('tautology', STATES.NOT_DONE, `\`${path}\` adds an assertion that is always true: \`${tautology.trim()}\`.`);
    }

    const assertsAdded = count(addedCode, ASSERT_PATTERN);
    const assertsRemoved = count(removedCode, ASSERT_PATTERN);
    if (assertsRemoved > assertsAdded) {
      add('assertions_removed', STATES.NEEDS_HUMAN, `\`${path}\` removes ${assertsRemoved - assertsAdded} more assertion(s) than it adds. That can be a legitimate refactor, so a person should confirm.`);
    } else if (count(removedCode, STRONG_ASSERT_PATTERN) > count(addedCode, STRONG_ASSERT_PATTERN)) {
      add('assertion_weakened', STATES.NEEDS_HUMAN, `\`${path}\` replaces exact assertions with weaker ones. A person should confirm the test still checks the behaviour.`);
    }
  }

  return findings;
};

/** Human-readable list of the diff gates, shown when they all pass. */
export const DIFF_GATES_SUMMARY =
  'Diff gates passed: no deleted, hidden or skipped tests, no weakened assertions, no CI or test-config changes.';
