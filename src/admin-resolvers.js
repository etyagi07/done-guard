/**
 * Resolvers for the Done Guard settings page (Jira admin page).
 *
 * Every resolver re-checks that the caller is a Jira admin. The GitHub token is
 * write-only from the browser's point of view: it can be saved or removed, but
 * no resolver ever returns it.
 */
import Resolver from '@forge/resolver';
import { requireJiraAdmin } from './admin-auth';
import {
  readGithubConfig,
  writeGithubConfig,
  readGithubToken,
  writeGithubToken,
  deleteGithubToken,
} from './config-store';
import { validateGithubSettings } from './settings-logic';
import { getRepository, listRecentPulls, GitHubError } from './github';
import api, { route } from '@forge/api';
import { findLinkedPulls } from './gates';
import { DEMO_CASES, isValidProjectKey } from './demo-cases';
import { readPrIndex, writeLink } from './link-store';
import { appendAudit, readAudit } from './audit';

const resolver = new Resolver();

/** Settings as shown on the page. Never includes the token. */
const publicSettings = async () => {
  const config = await readGithubConfig();
  const token = await readGithubToken();
  return {
    repository: config.owner && config.repo ? `${config.owner}/${config.repo}` : '',
    baseBranch: config.baseBranch,
    requiredCheck: config.requiredCheck,
    tokenSaved: Boolean(token),
    tokenSavedAt: token ? config.tokenSavedAt : null,
    updatedAt: config.updatedAt,
  };
};

/**
 * Tests whether the stored token can read the pinned repository.
 * Returns a short, human-readable result; never throws.
 */
const testConnection = async () => {
  const config = await readGithubConfig();
  const token = await readGithubToken();
  if (!config.owner || !config.repo) return { ok: false, message: 'Choose a repository first.' };
  if (!token) return { ok: false, message: 'No token saved yet.' };
  try {
    const repo = await getRepository(token, config);
    return { ok: true, message: `Connected: the token can read ${repo.full_name}.` };
  } catch (error) {
    const status = error instanceof GitHubError ? error.status : null;
    if (status === 401) return { ok: false, message: 'GitHub rejected the token (401).' };
    if (status === 404) return { ok: false, message: `GitHub couldn't find ${config.owner}/${config.repo}, or the token can't read it (404).` };
    return { ok: false, message: `GitHub request failed${status ? ` (${status})` : ''}.` };
  }
};

resolver.define('getSettings', async () => {
  await requireJiraAdmin();
  return publicSettings();
});

/**
 * Saves the repository pin and, if provided, a new token. An empty token field
 * keeps the existing token. Returns the settings plus a connection test.
 */
resolver.define('saveSettings', async ({ payload }) => {
  await requireJiraAdmin();
  const result = validateGithubSettings(payload);
  if (!result.ok) return { ok: false, errors: result.errors };

  const { owner, repo, baseBranch, requiredCheck, token } = result.value;
  const previous = await readGithubConfig();
  const now = new Date().toISOString();
  if (token) await writeGithubToken(token);
  await writeGithubConfig({
    owner,
    repo,
    baseBranch,
    requiredCheck,
    tokenSavedAt: token ? now : previous.tokenSavedAt,
    updatedAt: now,
  });

  return { ok: true, settings: await publicSettings(), connection: await testConnection() };
});

resolver.define('testConnection', async () => {
  await requireJiraAdmin();
  return testConnection();
});

/** Issue type to use for demo tickets: Task if the project has it, else the first non-subtask type. */
const pickIssueType = async (projectKey) => {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  if (!response.ok) throw new Error(`Can't read issue types for ${projectKey} (${response.status}). Check the project key and your permissions.`);
  const body = await response.json();
  const types = (body.issueTypes || body.values || []).filter((t) => !t.subtask);
  return types.find((t) => t.name === 'Task') || types[0] || null;
};

/** Atlassian Document Format paragraph(s) for a demo ticket's description. */
const describeDemo = (demo, repoLabel, prNumber) => ({
  type: 'doc',
  version: 1,
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: `Done Guard demo ticket. Evidence: ${repoLabel} pull request #${prNumber} (case ${demo.key}, ${demo.name}).` }] },
    { type: 'paragraph', content: [{ type: 'text', text: `Expected result: ${demo.expect}` }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Open the Done Guard panel, click Run check, then try moving this work item to Done.' }] },
  ],
});

/**
 * Creates one work item per demo case in the given project and pins each to its
 * pull request in the configured repository, so anyone can see Done Guard's
 * verdicts on their own site without matching issue keys.
 */
resolver.define('createDemoTickets', async ({ payload, context }) => {
  await requireJiraAdmin();
  const projectKey = String(payload?.projectKey || '').trim().toUpperCase();
  if (!isValidProjectKey(projectKey)) return { ok: false, message: 'Enter a Jira project key, for example DG.' };

  const config = await readGithubConfig();
  const token = await readGithubToken();
  if (!config.owner || !config.repo || !token) return { ok: false, message: 'Connect GitHub and choose the repository first.' };
  const repoLabel = `${config.owner}/${config.repo}`;

  let pulls;
  let issueType;
  try {
    pulls = await listRecentPulls(token, config);
    issueType = await pickIssueType(projectKey);
  } catch (error) {
    return { ok: false, message: error instanceof GitHubError ? `GitHub request failed (${error.status}).` : error.message };
  }
  if (!issueType) return { ok: false, message: `Project ${projectKey} has no issue type Done Guard can use.` };

  const results = [];
  for (const demo of DEMO_CASES) {
    // Fixed PR numbers, checked against the branch name, so fork PRs that
    // merely mention a demo key can't hijack the demo.
    const pr = pulls.find((p) => p.number === demo.prNumber);
    if (!pr || !findLinkedPulls([pr], demo.key).length) {
      results.push({ case: demo.key, ok: false, message: `PR #${demo.prNumber} in ${repoLabel} isn't the ${demo.key} demo PR. Use etyagi07/done-guard-demo as the repository.` });
      continue;
    }
    const prNumber = pr.number;
    const owner = await readPrIndex(repoLabel, prNumber);
    if (owner) {
      results.push({ case: demo.key, ok: false, message: `PR #${prNumber} is already linked to ${owner.issueKey}` });
      continue;
    }
    const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          project: { key: projectKey },
          issuetype: { id: issueType.id },
          summary: `[Done Guard demo] ${demo.title} (${demo.name})`,
          description: describeDemo(demo, repoLabel, prNumber),
        },
      }),
    });
    if (!response.ok) {
      results.push({ case: demo.key, ok: false, message: `Jira refused to create the work item (${response.status})` });
      continue;
    }
    const created = await response.json();
    await writeLink({ issueId: created.id, issueKey: created.key, repo: repoLabel, prNumber, accountId: context.accountId });
    results.push({ case: demo.key, ok: true, issueKey: created.key, prNumber });
  }

  const createdCount = results.filter((r) => r.ok).length;
  await appendAudit({ action: 'create_demo_tickets', detail: `${createdCount} in ${projectKey} from ${repoLabel}`, accountId: context.accountId });
  return { ok: createdCount > 0, message: `Created ${createdCount} of ${DEMO_CASES.length} demo work items in ${projectKey}.`, results };
});

/** Recent audit entries for the settings page. */
resolver.define('getAudit', async () => {
  await requireJiraAdmin();
  return readAudit(20);
});

resolver.define('disconnectGithub', async () => {
  await requireJiraAdmin();
  await deleteGithubToken();
  return publicSettings();
});

export const adminHandler = resolver.getDefinitions();
