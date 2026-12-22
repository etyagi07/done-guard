/**
 * Per-project policy and human acceptance rules (pure logic: no Forge imports, unit tested).
 *
 * Breathing space without giving up the core rule ("the worker never grades its
 * own result"):
 *   - Mode per project: enforce (block Done), warn (show the verdict, never block)
 *     or off (Done Guard steps aside).
 *   - Only the issue types a project admin picks are guarded; the rest move freely.
 *   - Anyone who can move the work item, except its assignee, can accept it with
 *     a reason. Acceptance is shown on the panel and written to the audit log.
 */
import { STATES } from './verdict-logic.js';

export const MODES = Object.freeze({ ENFORCE: 'enforce', WARN: 'warn', OFF: 'off' });

export const MODE_LABELS = Object.freeze({
  enforce: 'Enforce: block Done until the check passes',
  warn: 'Warn only: show the verdict, never block Done',
  off: 'Off: Done Guard steps aside in this project',
});

/** Until a project admin chooses otherwise: enforce, on every issue type. */
export const DEFAULT_POLICY = Object.freeze({ mode: MODES.ENFORCE, issueTypeIds: null });

/**
 * Cleans a stored policy. Anything unreadable falls back to the strict default
 * (enforce, all types), so corrupt settings never loosen the guard.
 * `issueTypeIds: null` means every issue type is guarded.
 */
export const normalisePolicy = (stored) => {
  const mode = Object.values(MODES).includes(stored?.mode) ? stored.mode : MODES.ENFORCE;
  const ids = stored?.issueTypeIds;
  const issueTypeIds = Array.isArray(ids) && ids.every((id) => typeof id === 'string' || typeof id === 'number') ? ids.map(String) : null;
  return { mode, issueTypeIds };
};

/** True when Done Guard checks this issue type in this project. */
export const isGuardedType = (policy, issueTypeId) =>
  policy.issueTypeIds === null || policy.issueTypeIds.includes(String(issueTypeId));

/**
 * Whether the project's policy lets a move to Done through without looking at
 * the verdict, and why. Returns null when the verdict must decide.
 * An unknown issue type is treated as guarded (fail closed).
 */
export const policyBypass = (policy, issueTypeId) => {
  if (policy.mode === MODES.OFF) return 'off';
  if (issueTypeId != null && !isGuardedType(policy, issueTypeId)) return 'unguarded';
  if (policy.mode === MODES.WARN) return 'warn';
  return null;
};

/** Human-readable note for the panel when the policy changes what the verdict means. */
export const POLICY_NOTES = Object.freeze({
  off: 'Done Guard is off for this project, so moving to Done is not checked.',
  unguarded: "This issue type isn't guarded in this project, so moving to Done is not checked.",
  warn: "Warn only: this project shows Done Guard's verdict but doesn't block Done.",
});

/** Validates policy input from the project settings page. */
export const validatePolicyInput = (input, availableTypeIds) => {
  const mode = input?.mode;
  if (!Object.values(MODES).includes(mode)) return { ok: false, message: 'Choose Enforce, Warn only or Off.' };
  const available = new Set((availableTypeIds || []).map(String));
  const raw = input?.issueTypeIds;
  if (raw === null || raw === undefined || raw === 'all') return { ok: true, value: { mode, issueTypeIds: null } };
  if (!Array.isArray(raw)) return { ok: false, message: 'Choose which issue types Done Guard checks.' };
  const ids = [...new Set(raw.map(String))];
  if (ids.some((id) => !available.has(id))) return { ok: false, message: 'One of the chosen issue types is not in this project.' };
  return { ok: true, value: { mode, issueTypeIds: ids.length === available.size ? null : ids } };
};

// --- Human acceptance --------------------------------------------------------------

/** States a person may accept. Done needs no acceptance; Evaluating must finish first. */
const ACCEPTABLE_STATES = new Set([STATES.NOT_DONE, STATES.NO_EVIDENCE, STATES.BLOCKED, STATES.STALE, STATES.NEEDS_HUMAN]);

export const REASON_MIN = 10;
export const REASON_MAX = 500;

/**
 * Whether this viewer may accept the work item, and if not, why.
 * The assignee can never accept their own work: that is the core rule.
 */
export const acceptEligibility = ({ viewerId, assigneeId, canTransition, state }) => {
  if (!ACCEPTABLE_STATES.has(state)) return { ok: false, why: 'state' };
  // With nobody assigned, Done Guard can't tell who did the work, so it can't
  // make sure the acceptor isn't the worker. Assign it first.
  if (!assigneeId) {
    return { ok: false, why: 'unassigned', message: 'Assign this work item first; then someone other than the assignee can accept it.' };
  }
  if (viewerId && viewerId === assigneeId) {
    return { ok: false, why: 'assignee', message: "You're the assignee, so someone else has to accept this work item." };
  }
  if (!canTransition) return { ok: false, why: 'permission', message: 'Only people who can move this work item can accept it.' };
  return { ok: true };
};

/**
 * Whether this viewer may start a new check. Running a check replaces the
 * current verdict, so:
 *   - only people who can move the work item may run one;
 *   - the assignee can't wipe out a teammate's acceptance by re-running.
 */
export const runEligibility = ({ viewerId, assigneeId, canTransition, hasAcceptance }) => {
  if (!canTransition) return { ok: false, message: 'Only people who can move this work item can run a check.' };
  if (hasAcceptance && viewerId && viewerId === assigneeId) {
    return { ok: false, message: 'A teammate accepted this work item. Only someone other than the assignee can replace that with a new check.' };
  }
  return { ok: true };
};

/** Validates the acceptance reason. */
export const validateReason = (reason) => {
  const text = String(reason ?? '').trim();
  if (text.length < REASON_MIN) return { ok: false, message: `Give a reason of at least ${REASON_MIN} characters.` };
  if (text.length > REASON_MAX) return { ok: false, message: `Keep the reason under ${REASON_MAX} characters.` };
  return { ok: true, value: text };
};
