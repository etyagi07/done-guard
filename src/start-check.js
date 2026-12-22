/**
 * Starts a Done Guard check. Shared by the issue panel and the agent tools, so
 * both follow exactly the same rules: permission to move the work item, no
 * wiping out a teammate's acceptance, one check at a time, and an hourly cap.
 *
 * It only ever writes EVALUATING or BLOCKED, and both block Done. The evaluator
 * is the only code that decides the final verdict.
 */
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { readStoredVerdict, writeVerdict } from './verdict-store';
import { STATES, buildVerdict, canStartCheck } from './verdict-logic';
import { runEligibility } from './policy';
import { myPermissions, readIssueFactsAsUser } from './jira';

const evaluateQueue = new Queue({ key: 'evaluate-queue' });

/** At most this many checks per work item per hour (each costs several GitHub calls). */
export const MAX_RUNS_PER_HOUR = 10;
const HOUR_MS = 60 * 60 * 1000;

/** Records a run and says whether it's within the hourly cap. */
const takeRunSlot = async (issueId, nowMs) => {
  const key = `runs:${issueId}`;
  const recent = ((await kvs.get(key)) || []).filter((t) => nowMs - t < HOUR_MS);
  if (recent.length >= MAX_RUNS_PER_HOUR) return false;
  await kvs.set(key, [...recent, nowMs]);
  return true;
};

/**
 * Starts a check as the current person.
 * @returns {Promise<{started: boolean, runId?: string, notice?: string}>}
 */
export const startCheck = async ({ issueId, issueKey, viewerId }) => {
  const [current, facts, perms] = await Promise.all([
    readStoredVerdict(issueId),
    readIssueFactsAsUser(issueId),
    myPermissions({ issueId, permissions: ['TRANSITION_ISSUES'] }),
  ]);
  const allowed = runEligibility({
    viewerId,
    assigneeId: facts.assigneeId,
    canTransition: perms.TRANSITION_ISSUES,
    hasAcceptance: Boolean(current?.acceptance),
  });
  if (!allowed.ok) return { started: false, notice: allowed.message };

  const now = Date.now();
  if (current && !canStartCheck({ state: current.state, startedAt: current.startedAt }, now)) {
    return { started: false, runId: current.runId };
  }
  if (!(await takeRunSlot(issueId, now))) {
    return {
      started: false,
      notice: `This work item has been checked ${MAX_RUNS_PER_HOUR} times in the last hour. Try again later.`,
    };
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
  return { started: true, runId };
};
