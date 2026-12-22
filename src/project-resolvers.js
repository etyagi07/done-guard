/**
 * Resolvers for the Done Guard page in each project's settings.
 *
 * Project admins (and Jira admins) choose how strict Done Guard is in their
 * project: the mode (enforce / warn only / off) and which issue types are
 * guarded. Every resolver re-checks the permission server-side, and every
 * change is written to the audit log.
 */
import Resolver from '@forge/resolver';
import { readPolicy, writePolicy } from './policy-store';
import { validatePolicyInput, MODE_LABELS } from './policy';
import { myPermissions, projectIssueTypes } from './jira';
import { appendAudit } from './audit';

const resolver = new Resolver();

/** The project comes from Forge's trusted context, never from the browser. */
const projectFrom = (context) => {
  const project = context?.extension?.project;
  if (!project?.id) throw new Error('Done Guard project settings opened without a project.');
  return { id: String(project.id), key: project.key ? String(project.key) : String(project.id) };
};

/** Throws unless the person administers this project or all of Jira. */
const requireProjectAdmin = async (projectId) => {
  const perms = await myPermissions({ projectId, permissions: ['ADMINISTER_PROJECTS', 'ADMINISTER'] });
  if (!perms.ADMINISTER_PROJECTS && !perms.ADMINISTER) {
    throw new Error('Only project admins can change Done Guard settings for this project.');
  }
};

/** The page's state: current policy plus the project's issue types to choose from. */
const pageState = async (projectId) => {
  const [policy, types] = await Promise.all([readPolicy(projectId), projectIssueTypes(projectId)]);
  return {
    mode: policy.mode,
    // null means "every type"; the page shows that as every box ticked.
    guardedTypeIds: policy.issueTypeIds ?? types.map((t) => t.id),
    issueTypes: types,
    modeLabels: MODE_LABELS,
  };
};

resolver.define('getProjectPolicy', async ({ context }) => {
  const project = projectFrom(context);
  await requireProjectAdmin(project.id);
  return pageState(project.id);
});

resolver.define('saveProjectPolicy', async ({ context, payload }) => {
  const project = projectFrom(context);
  await requireProjectAdmin(project.id);
  const types = await projectIssueTypes(project.id);
  const result = validatePolicyInput(payload, types.map((t) => t.id));
  if (!result.ok) return { ok: false, message: result.message };

  await writePolicy(project.id, result.value);
  const guarded = result.value.issueTypeIds === null
    ? 'all issue types'
    : types.filter((t) => result.value.issueTypeIds.includes(t.id)).map((t) => t.name).join(', ') || 'no issue types';
  await appendAudit({
    action: 'project_policy',
    detail: `${project.key}: ${result.value.mode}, guarding ${guarded}`,
    accountId: context.accountId,
  });
  return { ok: true, message: 'Saved. The next move to Done in this project uses these settings.', state: await pageState(project.id) };
});

export const projectHandler = resolver.getDefinitions();
