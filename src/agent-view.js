/**
 * What a coding agent sees when it asks Done Guard about a work item.
 * Pure logic: no Forge imports, unit tested.
 */
import { STATES, STATE_LABELS } from './verdict-logic.js';

/** Jira work item keys such as DG-12. Anything else is rejected before any lookup. */
export const parseWorkItemKey = (value) => {
  const key = String(value ?? '').trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]{1,30}-[1-9][0-9]{0,9}$/.test(key) ? key : null;
};

const NEXT_STEP = Object.freeze({
  [STATES.DONE]: 'Done Guard allows this work item to move to Done.',
  [STATES.NOT_DONE]: 'Fix the listed problems in the pull request itself, then run the check again. Do not delete, skip or weaken tests to pass.',
  [STATES.NEEDS_HUMAN]: 'Stop and ask a person to review. Someone other than the assignee can accept this work item in Jira.',
  [STATES.NO_EVIDENCE]: 'Provide the missing evidence listed in the reasons, then run the check again.',
  [STATES.BLOCKED]: 'Done Guard could not verify this work item. Tell a person if running the check again does not help.',
  [STATES.STALE]: 'Run the check again: the last verdict no longer applies.',
  [STATES.EVALUATING]: 'A check is still running. Ask for the verdict again in a few seconds.',
});

/** Shapes a verdict for an agent. `policyNote` is set when the project does not enforce the verdict. */
export const describeForAgent = ({ issueKey, verdict, policyNote = null, notice = null }) => ({
  workItem: issueKey,
  verdict: verdict.acceptance ? 'Done (accepted by a person)' : STATE_LABELS[verdict.state],
  passed: verdict.state === STATES.DONE,
  failedGates: verdict.state === STATES.DONE ? [] : verdict.failedGates,
  reasons: verdict.reasons,
  evidence: verdict.evidence
    ? { repository: verdict.evidence.repo, pullRequest: verdict.evidence.prNumber, commit: verdict.evidence.headSha }
    : null,
  lastEvaluated: verdict.evaluatedAt,
  nextStep: NEXT_STEP[verdict.state],
  ...(policyNote ? { projectPolicy: policyNote } : {}),
  ...(notice ? { notice } : {}),
});
