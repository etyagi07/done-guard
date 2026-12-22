/**
 * Pure verdict logic for Done Guard.
 *
 * This file deliberately imports nothing from Forge, so it can be unit tested
 * with plain Node (see test/verdict-logic.test.mjs). Everything that touches
 * storage lives in verdict-store.js.
 *
 * Core rule: the worker never grades its own result. A verdict is only ever
 * written by Done Guard itself, and anything unexpected means "not Done".
 */

/**
 * Every state a verdict can be in. Only DONE lets a ticket into Done.
 * EVALUATING is a transient state used while a check is running.
 */
export const STATES = Object.freeze({
  DONE: 'DONE',
  NOT_DONE: 'NOT_DONE',
  NO_EVIDENCE: 'NO_EVIDENCE',
  BLOCKED: 'BLOCKED',
  STALE: 'STALE',
  NEEDS_HUMAN: 'NEEDS_HUMAN',
  EVALUATING: 'EVALUATING',
});

/** Human-readable labels, shared by the panel and the validator message. */
export const STATE_LABELS = Object.freeze({
  DONE: 'Done',
  NOT_DONE: 'Not done',
  NO_EVIDENCE: 'No evidence',
  BLOCKED: 'Blocked',
  STALE: 'Stale',
  NEEDS_HUMAN: 'Needs human',
  EVALUATING: 'Evaluating',
});

/** Message shown when the validator itself fails. Failing closed means blocking. */
export const FAIL_CLOSED_MESSAGE =
  'Done Guard could not read the verdict, so Done is blocked (fail closed). Try again, or ask a project admin.';

/** The KVS key for one work item's verdict. Keyed by the stable issue ID, never the key (keys change on move). */
export const verdictKey = (issueId) => `verdict:${issueId}`;

/**
 * The verdict a ticket has before any check has run.
 * Absence of evidence is never treated as success.
 */
export const defaultVerdict = (issueId) => ({
  issueId: String(issueId),
  state: STATES.NO_EVIDENCE,
  reasons: ['No check has run on this work item yet.'],
  evaluatedAt: null,
});

/**
 * Returns the stored verdict if it is well formed and belongs to this issue,
 * otherwise the default "No evidence" verdict. Malformed data never upgrades
 * a ticket; at worst it downgrades it to "No evidence".
 */
export const normaliseVerdict = (stored, issueId) => {
  const id = String(issueId);
  if (!stored || typeof stored !== 'object') return defaultVerdict(id);
  if (String(stored.issueId) !== id) return defaultVerdict(id);
  if (!Object.values(STATES).includes(stored.state)) return defaultVerdict(id);
  return {
    issueId: id,
    state: stored.state,
    reasons: Array.isArray(stored.reasons) ? stored.reasons.map(String) : [],
    evaluatedAt: stored.evaluatedAt ?? null,
    startedAt: stored.startedAt ?? null,
    runId: stored.runId ?? null,
    evidence: stored.evidence && typeof stored.evidence === 'object' ? stored.evidence : null,
    failedGates: Array.isArray(stored.failedGates) ? stored.failedGates.map(String) : [],
    rulesVersion: stored.rulesVersion ?? null,
    acceptance: normaliseAcceptance(stored.acceptance),
  };
};

/**
 * A human acceptance: {by, byName, reason, at, fromState}. Only kept when it is
 * well formed and attached to a DONE verdict; anything else is dropped.
 */
const normaliseAcceptance = (a) =>
  a && typeof a === 'object' && typeof a.by === 'string' && a.by && typeof a.reason === 'string' && a.reason
    ? {
        by: a.by,
        byName: String(a.byName ?? ''),
        reason: a.reason,
        at: a.at ?? null,
        fromState: a.fromState ?? null,
        linkedPr: Number.isInteger(a.linkedPr) ? a.linkedPr : null,
      }
    : null;

/** Reason shown when a verdict was computed under different rules or settings. */
export const STALE_RULES_REASON =
  "Done Guard's rules or repository settings changed since this verdict was computed.";

/**
 * The verdict as it applies now. A stored DONE only stands if it was computed
 * under the current rules (gate version + repository settings); otherwise it is
 * STALE and must be re-checked. Both the validator and the panel use this, so
 * what people see always matches what the validator enforces.
 *
 * @param {object|undefined} stored         raw verdict from KVS
 * @param {string|number} issueId
 * @param {string|undefined} currentRules   rulesVersionFor(current settings); unknown counts as changed
 * @param {number|null|undefined} currentLinkedPr  the admin-pinned PR now (null = none); undefined skips this check
 */
export const effectiveVerdict = (stored, issueId, currentRules, currentLinkedPr) => {
  const verdict = normaliseVerdict(stored, issueId);
  if (verdict.state !== STATES.DONE) return { ...verdict, acceptance: null };
  // A person's acceptance is a judgement about this work item, so upgrading the
  // gate rules doesn't undo it. Changing the pinned PR still does (below).
  if (!verdict.acceptance && (!currentRules || verdict.rulesVersion !== currentRules)) {
    return { ...verdict, state: STATES.STALE, reasons: [STALE_RULES_REASON], failedGates: ['stale_rules'] };
  }
  if (currentLinkedPr !== undefined) {
    const linkedNow = currentLinkedPr ?? null;
    let linkChanged;
    if (verdict.acceptance) {
      // An acceptance remembers which PR (if any) was pinned when it was given.
      linkChanged = (verdict.acceptance.linkedPr ?? null) !== linkedNow;
    } else {
      const verdictWasLinked = verdict.evidence?.linkSource === 'admin';
      linkChanged = linkedNow !== null ? verdict.evidence?.prNumber !== linkedNow || !verdictWasLinked : verdictWasLinked;
    }
    if (linkChanged) {
      return { ...verdict, acceptance: null, state: STATES.STALE, reasons: [STALE_LINK_REASON], failedGates: ['stale_link'] };
    }
  }
  return verdict;
};

/** Reason shown when the admin-linked pull request changed after the verdict. */
export const STALE_LINK_REASON = 'The pull request linked to this work item changed since this verdict was computed.';

/**
 * How long a check may stay in EVALUATING before the panel lets someone start
 * a new one. The evaluator has a 300 s budget, so anything older has died.
 * While EVALUATING, the validator still blocks (fail closed).
 */
export const EVALUATING_TIMEOUT_MS = 6 * 60 * 1000;

/**
 * Builds a verdict object in the one shape Done Guard stores.
 * Every verdict carries the runId of the check that produced it, so a slow,
 * superseded check can never overwrite a newer result.
 */
export const buildVerdict = ({ issueId, state, reasons, runId, startedAt, evaluatedAt, evidence, failedGates, rulesVersion, acceptance }) => ({
  issueId: String(issueId),
  state,
  reasons: reasons ?? [],
  runId: runId ?? null,
  startedAt: startedAt ?? null,
  evaluatedAt: evaluatedAt ?? null,
  // What the verdict was computed from: {repo, prNumber, prUrl, headSha, mergeSha}.
  evidence: evidence ?? null,
  // Stable IDs of the gates that failed (empty when DONE).
  failedGates: failedGates ?? [],
  // The rules this verdict was computed under; a mismatch later makes it Stale.
  rulesVersion: rulesVersion ?? null,
  // Set only when a person (never the assignee) accepted the work item with a reason.
  acceptance: acceptance ?? null,
});

/**
 * True when a new check may start: anything except a check that is still
 * running. A check stuck in EVALUATING past the timeout can be restarted.
 */
export const canStartCheck = (verdict, nowMs) => {
  if (verdict.state !== STATES.EVALUATING) return true;
  const started = Date.parse(verdict.startedAt ?? '');
  return Number.isNaN(started) || nowMs - started > EVALUATING_TIMEOUT_MS;
};


/**
 * Decides whether a transition into Done may proceed.
 *
 * @param {object|undefined} stored       the raw value read from KVS (may be missing or junk)
 * @param {string|number} issueId          the ID of the issue being transitioned
 * @param {string|undefined} currentRules  rulesVersionFor(current settings); a DONE verdict under other rules is Stale
 * @param {number|null|undefined} currentLinkedPr  the admin-pinned PR now (null = none); a changed link makes DONE Stale
 * @returns {{result: boolean, errorMessage?: string}} the shape Jira's workflow validator expects
 */
export const decideTransition = (stored, issueId, currentRules, currentLinkedPr) => {
  // No issue ID means we cannot know which verdict applies: block.
  if (issueId === undefined || issueId === null || issueId === '') {
    return { result: false, errorMessage: FAIL_CLOSED_MESSAGE };
  }

  const verdict = effectiveVerdict(stored, issueId, currentRules, currentLinkedPr);

  // Exactly one state lets a ticket through. Everything else is a block.
  if (verdict.state === STATES.DONE) {
    return { result: true };
  }

  const label = STATE_LABELS[verdict.state];
  const firstReason = verdict.reasons[0];
  // Suggest running a check only when that is the next step: nothing has been
  // evaluated yet, or the last result no longer matches the work item.
  const neverChecked = verdict.state === STATES.NO_EVIDENCE && !verdict.evaluatedAt;
  const hint = neverChecked || verdict.state === STATES.STALE ? ' Run a Done Guard check first.' : '';
  return {
    result: false,
    errorMessage: `Done Guard: ${label}.${firstReason ? ` ${firstReason}` : ''}${hint}`,
  };
};
