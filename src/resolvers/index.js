/**
 * Backend resolvers for the Done Guard issue panel.
 *
 * The panel can read the verdict and ask for a new check. It can never write a
 * verdict that lets a ticket through on the worker's say-so: "Run check" only
 * writes EVALUATING (which blocks Done) and queues the evaluator, which is the
 * only code that judges evidence.
 *
 * Two human controls, both checked server-side and audited:
 *   - Jira admins can pin which pull request is this work item's evidence.
 *   - Anyone who can move the work item, except its assignee, can accept it
 *     with a reason ("breathing space" for false alarms and no-code work).
 */
import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { readStoredVerdict, writeVerdict } from '../verdict-store';
import { readGithubConfig, readGithubToken } from '../config-store';
import { rulesVersionFor } from '../gates';
import { STATES, STATE_LABELS, buildVerdict, canStartCheck, effectiveVerdict } from '../verdict-logic';
import { isJiraAdmin, requireJiraAdmin } from '../admin-auth';
import { readLink, writeLink, deleteLink, currentLinkedPr, LinkConflictError } from '../link-store';
import { appendAudit } from '../audit';
import { getPull, GitHubError } from '../github';
import { readPolicy } from '../policy-store';
import { POLICY_NOTES, acceptEligibility, policyBypass, runEligibility, validateReason } from '../policy';
import { myPermissions, readIssueFactsAsUser } from '../jira';

const resolver = new Resolver();
const evaluateQueue = new Queue({ key: 'evaluate-queue' });

/** At most this many checks per work item per hour (each costs several GitHub calls). */
export const MAX_RUNS_PER_HOUR = 10;
const HOUR_MS = 60 * 60 * 1000;

/**
 * The issue ID and key always come from Forge's trusted context, never from the
 * frontend payload, so the panel cannot read or act on another issue.
 */
const issueIdFrom = (context) => {
  const issueId = context?.extension?.issue?.id;
  if (!issueId) throw new Error('Done Guard panel opened without an issue context.');
  return String(issueId);
};

const issueKeyFrom = (context) => {
  const issueKey = context?.extension?.issue?.key;
  if (!issueKey) throw new Error('Done Guard panel opened without an issue key.');
  return String(issueKey);
};

const repoLabelOf = (config) => (config.owner && config.repo ? `${config.owner}/${config.repo}` : null);

/**
 * Everything the panel shows, computed exactly as the validator would:
 * a Done under old rules or an outdated PR pin shows as Stale, and the
 * project's policy (off / warn only / unguarded type) is spelled out.
 */
const panelState = async (context, { notice } = {}) => {
  const issueId = issueIdFrom(context);
  const [stored, config, link, admin, facts, perms] = await Promise.all([
    readStoredVerdict(issueId),
    readGithubConfig(),
    readLink(issueId),
    isJiraAdmin(),
    readIssueFactsAsUser(issueId),
    myPermissions({ issueId, permissions: ['TRANSITION_ISSUES'] }),
  ]);
  const policy = await readPolicy(facts.projectId);
  const repoLabel = repoLabelOf(config);
  const linkedPr = repoLabel ? currentLinkedPr(link, repoLabel) : null;
  const verdict = effectiveVerdict(stored, issueId, rulesVersionFor(config), linkedPr);
  const bypass = policyBypass(policy, facts.issueTypeId);
  const eligibility = acceptEligibility({
    viewerId: context.accountId,
    assigneeId: facts.assigneeId,
    canTransition: perms.TRANSITION_ISSUES,
    state: verdict.state,
  });
  const runOk = runEligibility({
    viewerId: context.accountId,
    assigneeId: facts.assigneeId,
    canTransition: perms.TRANSITION_ISSUES,
    hasAcceptance: Boolean(verdict.acceptance),
  });
  return {
    ...verdict,
    label: verdict.acceptance ? 'Done (accepted)' : STATE_LABELS[verdict.state],
    canRun: canStartCheck(verdict, Date.now()) && runOk.ok,
    runNote: runOk.ok ? null : runOk.message,
    link: linkedPr ? { prNumber: linkedPr, repo: repoLabel, linkedAt: link.linkedAt } : null,
    canLink: admin && Boolean(repoLabel),
    policyNote: bypass ? POLICY_NOTES[bypass] : null,
    canAccept: eligibility.ok,
    acceptNote: eligibility.ok ? null : eligibility.message ?? null,
    notice: notice ?? null,
  };
};

/** Returns the current verdict for the issue the panel is shown on. */
resolver.define('getVerdict', async ({ context }) => panelState(context));

/**
 * Records a run and says whether it's within the hourly cap. The cap stops the
 * panel from being used to hammer GitHub or to probe the gates repeatedly.
 */
const takeRunSlot = async (issueId, nowMs) => {
  const key = `runs:${issueId}`;
  const recent = ((await kvs.get(key)) || []).filter((t) => nowMs - t < HOUR_MS);
  if (recent.length >= MAX_RUNS_PER_HOUR) return false;
  await kvs.set(key, [...recent, nowMs]);
  return true;
};

/**
 * Starts a check: records EVALUATING under a fresh runId, then queues the evaluator.
 * If a check is already running, or the hourly cap is reached, nothing changes.
 * A new check replaces any earlier acceptance.
 */
resolver.define('runCheck', async ({ context }) => {
  const issueId = issueIdFrom(context);
  const issueKey = issueKeyFrom(context);
  const [current, facts, perms] = await Promise.all([
    readStoredVerdict(issueId),
    readIssueFactsAsUser(issueId),
    myPermissions({ issueId, permissions: ['TRANSITION_ISSUES'] }),
  ]);
  // Server-side check: the panel only hides the button.
  const allowed = runEligibility({
    viewerId: context.accountId,
    assigneeId: facts.assigneeId,
    canTransition: perms.TRANSITION_ISSUES,
    hasAcceptance: Boolean(current?.acceptance),
  });
  if (!allowed.ok) return panelState(context, { notice: allowed.message });
  const now = Date.now();
  if (current && !canStartCheck({ state: current.state, startedAt: current.startedAt }, now)) {
    return panelState(context);
  }
  if (!(await takeRunSlot(issueId, now))) {
    return panelState(context, {
      notice: `This work item has been checked ${MAX_RUNS_PER_HOUR} times in the last hour. Try again later.`,
    });
  }

  const runId = randomUUID();
  const startedAt = new Date(now).toISOString();
  await writeVerdict(
    buildVerdict({
      issueId,
      state: STATES.EVALUATING,
      reasons: ['Done Guard is collecting evidence for this work item.'],
      runId,
      startedAt,
    })
  );

  try {
    // One check per issue at a time; different issues run in parallel.
    await evaluateQueue.push({
      body: { issueId, issueKey, runId, startedAt },
      concurrency: { key: `issue-${issueId}`, limit: 1 },
    });
  } catch (error) {
    console.error(`Done Guard could not queue a check for issue ${issueId}`, error);
    await writeVerdict(
      buildVerdict({
        issueId,
        state: STATES.BLOCKED,
        reasons: ['Done Guard could not start the check. Try again in a minute.'],
        runId,
        startedAt,
        evaluatedAt: new Date().toISOString(),
      })
    );
  }
  return panelState(context);
});

/**
 * Accept with a reason: anyone who can move this work item, except its
 * assignee, can let it reach Done despite the verdict. The original verdict and
 * the reason stay visible on the panel and go to the audit log.
 */
resolver.define('acceptVerdict', async ({ context, payload }) => {
  const issueId = issueIdFrom(context);
  const issueKey = issueKeyFrom(context);
  const reason = validateReason(payload?.reason);
  if (!reason.ok) return panelState(context, { notice: reason.message });

  // Re-check everything server-side; the panel's buttons are only a convenience.
  const [stored, config, link, facts, perms] = await Promise.all([
    readStoredVerdict(issueId),
    readGithubConfig(),
    readLink(issueId),
    readIssueFactsAsUser(issueId),
    myPermissions({ issueId, permissions: ['TRANSITION_ISSUES'] }),
  ]);
  const repoLabel = repoLabelOf(config);
  const linkedPr = repoLabel ? currentLinkedPr(link, repoLabel) : null;
  const verdict = effectiveVerdict(stored, issueId, rulesVersionFor(config), linkedPr);
  const eligibility = acceptEligibility({
    viewerId: context.accountId,
    assigneeId: facts.assigneeId,
    canTransition: perms.TRANSITION_ISSUES,
    state: verdict.state,
  });
  if (!eligibility.ok) {
    return panelState(context, { notice: eligibility.message ?? 'This work item cannot be accepted right now.' });
  }

  // Only the account ID is stored; the panel renders the person's name with
  // Jira's own User component, so Done Guard needs no access to user profiles.
  const at = new Date().toISOString();
  const original = `${STATE_LABELS[verdict.state]}${verdict.reasons[0] ? `: ${verdict.reasons[0]}` : ''}`;
  await writeVerdict(
    buildVerdict({
      issueId,
      state: STATES.DONE,
      reasons: [`Accepted by a teammate: ${reason.value}`, `Done Guard's own verdict was ${original}`],
      evidence: verdict.evidence,
      failedGates: verdict.failedGates,
      rulesVersion: rulesVersionFor(config),
      runId: randomUUID(),
      startedAt: at,
      evaluatedAt: at,
      acceptance: { by: context.accountId, byName: '', reason: reason.value, at, fromState: verdict.state, linkedPr },
    })
  );
  await appendAudit({
    action: 'accept',
    issueKey,
    detail: `accepted over ${STATE_LABELS[verdict.state]}: ${reason.value}`,
    accountId: context.accountId,
  });
  return panelState(context, { notice: 'Accepted. This work item can now move to Done.' });
});

/**
 * Jira admins only: pins a pull request (by number, in the configured repo) as
 * this work item's evidence. The PR must exist and must not back another item.
 */
resolver.define('linkPr', async ({ context, payload }) => {
  await requireJiraAdmin();
  const issueId = issueIdFrom(context);
  const issueKey = issueKeyFrom(context);
  const prNumber = Number(payload?.prNumber);
  if (!Number.isInteger(prNumber) || prNumber < 1 || prNumber > 10_000_000) {
    return panelState(context, { notice: 'Enter a pull request number, for example 12.' });
  }

  const config = await readGithubConfig();
  const repoLabel = repoLabelOf(config);
  const token = await readGithubToken();
  if (!repoLabel || !token) {
    return panelState(context, { notice: 'Connect GitHub in Done Guard settings before linking a pull request.' });
  }
  try {
    await getPull(token, config, prNumber);
  } catch (error) {
    const status = error instanceof GitHubError ? error.status : null;
    return panelState(context, {
      notice: status === 404 ? `Pull request #${prNumber} doesn't exist in ${repoLabel}.` : 'GitHub could not be reached. Try again.',
    });
  }

  try {
    await writeLink({ issueId, issueKey, repo: repoLabel, prNumber, accountId: context.accountId });
  } catch (error) {
    if (error instanceof LinkConflictError) return panelState(context, { notice: error.message });
    throw error;
  }
  await appendAudit({ action: 'link_pr', issueKey, prNumber, detail: repoLabel, accountId: context.accountId });
  return panelState(context, { notice: `Linked ${repoLabel} #${prNumber}. Run a check to evaluate it.` });
});

/** Jira admins only: removes the pinned PR; Done Guard goes back to matching by issue key. */
resolver.define('unlinkPr', async ({ context }) => {
  await requireJiraAdmin();
  const issueId = issueIdFrom(context);
  const removed = await deleteLink(issueId);
  if (removed) {
    await appendAudit({
      action: 'unlink_pr',
      issueKey: issueKeyFrom(context),
      prNumber: removed.prNumber,
      detail: removed.repo,
      accountId: context.accountId,
    });
  }
  return panelState(context, { notice: 'Link removed. Done Guard will look for the issue key in pull request titles and branches.' });
});

export const handler = resolver.getDefinitions();
