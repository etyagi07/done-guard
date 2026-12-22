/**
 * Jira workflow validator: runs when someone (human, automation or AI agent)
 * tries to move a work item through a transition this validator is attached to,
 * typically the transition into Done.
 *
 * 1. It reads the project's Done Guard policy. If the project is Off or Warn
 *    only, or this issue type isn't guarded, the move goes through.
 * 2. Otherwise it reads the stored verdict and allows the move only if the
 *    verdict is Done (computed by Done Guard, or accepted by a person other
 *    than the assignee) and still applies under the current rules and PR pin.
 *
 * No GitHub or model calls happen here, so it stays far inside Forge's limits.
 * Fail closed: if the policy can't be read, Done Guard enforces; any other
 * error, missing data or unexpected input blocks the transition.
 */
import { readStoredVerdict } from './verdict-store';
import { readGithubConfig } from './config-store';
import { rulesVersionFor } from './gates';
import { readLink, currentLinkedPr } from './link-store';
import { readPolicy } from './policy-store';
import { policyBypass } from './policy';
import { readIssueFactsAsApp } from './jira';
import { decideTransition, FAIL_CLOSED_MESSAGE } from './verdict-logic';

/**
 * Returns why the project's policy lets this move through ('off', 'warn',
 * 'unguarded'), or null when the verdict must decide. Any failure to read the
 * policy returns null, i.e. enforce.
 */
const bypassFor = async (issueId) => {
  try {
    const facts = await readIssueFactsAsApp(issueId);
    return policyBypass(await readPolicy(facts.projectId), facts.issueTypeId);
  } catch (error) {
    console.warn(`Done Guard validator could not read the policy for issue ${issueId}; enforcing`, error);
    return null;
  }
};

/**
 * Forge calls this with the validator payload. The fields we use:
 *   args.issue.id  the ID of the work item being transitioned
 * It must return { result: boolean, errorMessage?: string }.
 */
export const validate = async (args) => {
  try {
    const issueId = args?.issue?.id;
    if (issueId) {
      const bypass = await bypassFor(issueId);
      if (bypass) {
        console.log(`Done Guard validator: issue ${issueId} -> allowed by project policy (${bypass})`);
        return { result: true };
      }
    }

    const [stored, config, link] = issueId
      ? await Promise.all([readStoredVerdict(issueId), readGithubConfig(), readLink(issueId)])
      : [undefined, undefined, undefined];
    const decision = decideTransition(
      stored,
      issueId,
      config ? rulesVersionFor(config) : undefined,
      config ? currentLinkedPr(link, `${config.owner}/${config.repo}`) : null
    );
    console.log(`Done Guard validator: issue ${issueId} -> ${decision.result ? 'allowed' : 'blocked'}`);
    return decision;
  } catch (error) {
    // Never let an exception turn into a pass. Log it and block.
    console.error('Done Guard validator failed; blocking transition', error);
    return { result: false, errorMessage: FAIL_CLOSED_MESSAGE };
  }
};
