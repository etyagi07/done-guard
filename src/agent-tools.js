/**
 * Tools for AI agents (Rovo agents, and external coding agents over MCP).
 *
 *   check-done  reads the current verdict for a work item.
 *   run-check   starts a fresh check and waits briefly for the result.
 *
 * An agent can see why work isn't done, but it can't change the answer: neither
 * tool can set a verdict, accept a work item, pin a pull request or edit
 * settings. All Jira access uses the calling person's own permissions.
 */
import { readStoredVerdict } from './verdict-store';
import { readGithubConfig } from './config-store';
import { rulesVersionFor } from './gates';
import { STATES, effectiveVerdict } from './verdict-logic';
import { readLink, currentLinkedPr } from './link-store';
import { readPolicy } from './policy-store';
import { POLICY_NOTES, policyBypass } from './policy';
import { findWorkItemAsUser } from './jira';
import { startCheck } from './start-check';
import { describeForAgent, parseWorkItemKey } from './agent-view';

const WAIT_MS = 20_000;
const POLL_MS = 1_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Finds the work item the agent asked about, or returns an error it can act on. */
const resolveWorkItem = async (payload) => {
  const issueKey = parseWorkItemKey(payload?.workItemKey);
  if (!issueKey) return { error: 'Give a Jira work item key, for example DG-12.' };
  const item = await findWorkItemAsUser(issueKey);
  if (!item) return { error: `${issueKey} doesn't exist, or you don't have permission to see it.` };
  return { item };
};

/** The verdict exactly as the workflow validator would apply it. */
const currentView = async (item, notice) => {
  const [stored, config, link, policy] = await Promise.all([
    readStoredVerdict(item.id),
    readGithubConfig(),
    readLink(item.id),
    readPolicy(item.projectId),
  ]);
  const verdict = effectiveVerdict(
    stored,
    item.id,
    rulesVersionFor(config),
    currentLinkedPr(link, `${config.owner}/${config.repo}`)
  );
  const bypass = policyBypass(policy, item.issueTypeId);
  return describeForAgent({ issueKey: item.key, verdict, policyNote: bypass ? POLICY_NOTES[bypass] : null, notice });
};

export const checkDone = async (payload) => {
  const { item, error } = await resolveWorkItem(payload);
  return error ? { error } : currentView(item);
};

export const runCheckTool = async (payload, context) => {
  const { item, error } = await resolveWorkItem(payload);
  if (error) return { error };

  // Without knowing who is asking, Done Guard can't apply the assignee rule.
  const viewerId = context?.accountId ?? context?.principal?.accountId ?? payload?.context?.accountId;
  if (!viewerId) return { error: "Done Guard couldn't tell who is asking, so it did not start a check. Run it from the Jira panel." };

  const { runId, notice } = await startCheck({ issueId: item.id, issueKey: item.key, viewerId });
  if (runId) {
    const deadline = Date.now() + WAIT_MS;
    while (Date.now() < deadline) {
      const stored = await readStoredVerdict(item.id);
      if (stored?.runId !== runId || stored.state !== STATES.EVALUATING) break;
      await sleep(POLL_MS);
    }
  }
  return currentView(item, notice);
};
