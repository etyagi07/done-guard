/**
 * Verdict storage for Done Guard.
 *
 * Verdicts live ONLY in Forge's key-value store (KVS). Users, admins and
 * agents cannot read or write it through Jira's REST API, unlike issue
 * entity properties, which anyone with "Edit issues" permission can overwrite.
 * That is what keeps the verdict out of the assignee's reach.
 */
import { kvs } from '@forge/kvs';
import { verdictKey } from './verdict-logic';

/**
 * Reads the raw stored verdict for an issue. Returns undefined when none exists.
 * Callers decide what "missing" means (it always means "not Done"); use
 * effectiveVerdict() from verdict-logic.js to apply the rules binding.
 */
export const readStoredVerdict = async (issueId) => kvs.get(verdictKey(issueId));

/**
 * Writes a verdict. Only two places call this: the "Run check" resolver, which
 * may only write EVALUATING or BLOCKED (both block Done), and the evaluator itself.
 */
export const writeVerdict = async (verdict) => kvs.set(verdictKey(verdict.issueId), verdict);
