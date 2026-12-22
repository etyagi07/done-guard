// Unit tests for Done Guard settings validation. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateGithubSettings } from '../src/settings-logic.js';

test('accepts owner/name and fills defaults', () => {
  const result = validateGithubSettings({ repository: 'acme/shop' });
  assert.deepEqual(result, {
    ok: true,
    value: { owner: 'acme', repo: 'shop', baseBranch: 'main', requiredCheck: 'test', token: '' },
  });
});

test('accepts a github.com URL', () => {
  const result = validateGithubSettings({ repository: 'https://github.com/acme/shop.git/' });
  assert.equal(result.ok, true);
  assert.equal(result.value.owner, 'acme');
  assert.equal(result.value.repo, 'shop');
});

test('rejects malformed repositories', () => {
  for (const repository of ['', 'acme', 'acme/shop/extra', 'ac me/shop', '../etc/passwd', 'acme/']) {
    assert.equal(validateGithubSettings({ repository }).ok, false, repository);
  }
});

test('rejects bad branch names', () => {
  assert.equal(validateGithubSettings({ repository: 'a/b', baseBranch: 'main..evil' }).ok, false);
  assert.equal(validateGithubSettings({ repository: 'a/b', baseBranch: 'has space' }).ok, false);
});

test('rejects tokens that are obviously not tokens, accepts an empty token (keep existing)', () => {
  assert.equal(validateGithubSettings({ repository: 'a/b', token: 'short' }).ok, false);
  assert.equal(validateGithubSettings({ repository: 'a/b', token: 'github_pat_with space_xxxxxxxxxx' }).ok, false);
  assert.equal(validateGithubSettings({ repository: 'a/b', token: '' }).ok, true);
  assert.equal(validateGithubSettings({ repository: 'a/b', token: `github_pat_${'x'.repeat(40)}` }).ok, true);
});
