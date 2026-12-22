/**
 * Done Guard evaluator: the only code that produces a final verdict.
 *
 * It runs as a Forge queue consumer (see manifest.yml), not inside the 25 s
 * resolver limit, because it fetches GitHub evidence (and later calls a model).
 *
 * Flow:
 *   1. The "Run check" resolver writes an EVALUATING verdict with a new runId
 *      and pushes { issueId, issueKey, runId } onto the queue.
 *   2. This consumer checks settings, fetches evidence from GitHub, applies the
 *      gates (gates.js) and writes the verdict, but only if its runId is still
 *      the latest one for that issue.
 *   3. Any failure writes BLOCKED. A crash never leaves a passing verdict behind.
 */
import { readStoredVerdict, writeVerdict } from './verdict-store';
import { readGithubConfig, readGithubToken } from './config-store';
import { listRecentPulls, listCheckRuns, getPull, listPullFiles, GitHubError } from './github';
import { preflight, findLinkedPulls, evaluateGithubEvidence, verdictForGithubError, rulesVersionFor } from './gates';
import { STATES, buildVerdict } from './verdict-logic';
import { readLink, currentLinkedPr } from './link-store';

/**
 * Collects evidence and applies the gates. Every fact is fetched by Done Guard
 * itself; nothing comes from the work item's assignee.
 */
const evaluate = async (issueId, issueKey) => {
  const config = await readGithubConfig();
  const rulesVersion = rulesVersionFor(config);
  const linkedPrNumber = currentLinkedPr(await readLink(issueId), `${config.owner}/${config.repo}`);
  return { ...(await applyGates(issueKey, config, linkedPrNumber)), rulesVersion };
};

/**
 * Fetches a single PR by number, or returns [] if GitHub says it doesn't exist.
 * Used for admin-pinned links, so they work however old the PR is.
 */
const fetchPinnedPull = async (token, config, prNumber) => {
  try {
    return [await getPull(token, config, prNumber)];
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) return [];
    throw error;
  }
};

/** Fetches evidence for one issue under the given settings and applies every gate. */
const applyGates = async (issueKey, config, linkedPrNumber) => {
  const token = await readGithubToken();
  const blocked = preflight({ tokenPresent: Boolean(token), config });
  if (blocked) return blocked;

  try {
    // An admin-pinned PR is the only candidate; otherwise search recent PRs by issue key.
    const pulls = linkedPrNumber
      ? await fetchPinnedPull(token, config, linkedPrNumber)
      : await listRecentPulls(token, config);
    const linked = linkedPrNumber ? pulls : findLinkedPulls(pulls, issueKey);
    // Fetch CI and diff evidence whenever exactly one PR is linked, so every
    // failing gate (not merged AND a skipped test, say) is reported together.
    const pr = linked.length === 1 ? linked[0] : null;
    let checkRuns = null;
    let files = null;
    let changedFiles;
    if (pr && pr.head?.sha) {
      checkRuns = await listCheckRuns(token, config, pr.head.sha, config.requiredCheck);
      changedFiles = (await getPull(token, config, pr.number)).changed_files;
      files = await listPullFiles(token, config, pr.number);
    }
    return evaluateGithubEvidence({ issueKey, config, pulls, checkRuns, files, changedFiles, linkedPrNumber });
  } catch (error) {
    if (error instanceof GitHubError) {
      console.warn(`Done Guard GitHub error ${error.status} for ${issueKey}`);
      return verdictForGithubError(error.status, `${config.owner}/${config.repo}`);
    }
    throw error;
  }
};

/**
 * Returns true if this run has been superseded by a newer "Run check" click,
 * in which case its result must be thrown away.
 */
const isSuperseded = async (issueId, runId) => {
  const current = await readStoredVerdict(issueId);
  return current?.runId !== runId;
};

/** Queue consumer handler. Forge passes the pushed event; our data is in event.body. */
export const run = async (event) => {
  const { issueId, issueKey, runId } = event?.body ?? {};
  const startedAt = event?.body?.startedAt ?? null;

  if (!issueId || !runId) {
    console.error('Done Guard evaluator received an event without issueId/runId; ignoring', event?.body);
    return;
  }

  try {
    if (await isSuperseded(issueId, runId)) {
      console.log(`Done Guard run ${runId} for issue ${issueId} was superseded; discarding`);
      return;
    }
    if (!issueKey) throw new Error('Event has no issue key');

    const { state, reasons, evidence, failedGates, rulesVersion } = await evaluate(issueId, issueKey);

    // Re-check right before writing: a newer run may have started meanwhile.
    if (await isSuperseded(issueId, runId)) {
      console.log(`Done Guard run ${runId} for issue ${issueId} was superseded before writing; discarding`);
      return;
    }

    await writeVerdict(
      buildVerdict({
        issueId,
        state,
        reasons,
        evidence,
        failedGates,
        rulesVersion,
        runId,
        startedAt,
        evaluatedAt: new Date().toISOString(),
      })
    );
    console.log(`Done Guard run ${runId} for ${issueKey} (${issueId}) -> ${state} [${(failedGates || []).join(', ')}]`);
  } catch (error) {
    // Fail closed: record that the check could not finish.
    console.error(`Done Guard run ${runId} for issue ${issueId} failed`, error);
    await writeVerdict(
      buildVerdict({
        issueId,
        state: STATES.BLOCKED,
        reasons: ["Done Guard's check could not finish, so the work item stays blocked. Run the check again."],
        runId,
        startedAt,
        evaluatedAt: new Date().toISOString(),
      })
    );
  }
};
