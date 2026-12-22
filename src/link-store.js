/**
 * Admin-pinned pull request links, stored in Forge KVS.
 *
 * Normally Done Guard finds a work item's PR by the issue key in the PR title or
 * branch. A Jira admin can instead pin one PR to a work item (for example when
 * the key isn't in the PR, or for demo tickets). Rules:
 *   - only Jira admins can link or unlink (checked by the resolvers);
 *   - one PR backs at most one work item (a reverse index enforces it);
 *   - every change is written to the audit log;
 *   - changing the link makes an existing Done verdict Stale.
 */
import { kvs } from '@forge/kvs';

const linkKey = (issueId) => `link:${issueId}`;
// KVS keys can't contain '/', so the repo's slash becomes ':'.
const prIndexKey = (repo, prNumber) => `prlink:${repo.replace('/', ':')}:${prNumber}`;

/** Thrown when the PR is already linked to a different work item. */
export class LinkConflictError extends Error {
  constructor(issueKey) {
    super(`That pull request is already linked to ${issueKey}. One pull request can back only one work item.`);
    this.name = 'LinkConflictError';
  }
}

/** The stored link for a work item: {repo, prNumber, issueKey, linkedBy, linkedAt}, or undefined. */
export const readLink = async (issueId) => kvs.get(linkKey(issueId));

/**
 * The PR number that currently backs this work item for the given repo, or null.
 * A link made for a different repository is ignored.
 */
export const currentLinkedPr = (link, repoLabel) => (link && link.repo === repoLabel ? link.prNumber : null);

/** Which work item (if any) a PR is linked to. */
export const readPrIndex = async (repo, prNumber) => kvs.get(prIndexKey(repo, prNumber));

/** Pins a PR to a work item. Throws LinkConflictError if another item already has it. */
export const writeLink = async ({ issueId, issueKey, repo, prNumber, accountId }) => {
  const owner = await readPrIndex(repo, prNumber);
  if (owner && String(owner.issueId) !== String(issueId)) throw new LinkConflictError(owner.issueKey);

  // Release the PR this item was linked to before, if any.
  const previous = await readLink(issueId);
  if (previous && !(previous.repo === repo && previous.prNumber === prNumber)) {
    await kvs.delete(prIndexKey(previous.repo, previous.prNumber));
  }

  const link = { repo, prNumber, issueKey, linkedBy: accountId ?? null, linkedAt: new Date().toISOString() };
  await kvs.set(prIndexKey(repo, prNumber), { issueId: String(issueId), issueKey });
  await kvs.set(linkKey(issueId), link);
  return link;
};

/** Removes a work item's link (and its reverse index entry). Returns the removed link, if any. */
export const deleteLink = async (issueId) => {
  const previous = await readLink(issueId);
  if (previous) {
    await kvs.delete(prIndexKey(previous.repo, previous.prNumber));
    await kvs.delete(linkKey(issueId));
  }
  return previous;
};
