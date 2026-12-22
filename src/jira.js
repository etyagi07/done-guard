/**
 * Small helpers for the Jira REST calls Done Guard makes.
 *
 * asUser calls run with the current person's own Jira permissions (Jira checks
 * them). asApp calls run as the app and are used only where no person is
 * involved: the workflow validator reading which project and issue type a work
 * item belongs to.
 */
import api, { route } from '@forge/api';

/** Turns a Jira issue response into the few fields Done Guard needs. */
const issueFacts = (body) => ({
  projectId: body?.fields?.project?.id ? String(body.fields.project.id) : null,
  issueTypeId: body?.fields?.issuetype?.id ? String(body.fields.issuetype.id) : null,
  assigneeId: body?.fields?.assignee?.accountId ?? null,
});

/** Project, issue type and assignee of a work item, as the app (validator use). */
export const readIssueFactsAsApp = async (issueId) => {
  const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}?fields=project,issuetype,assignee`);
  if (!response.ok) throw new Error(`Jira returned ${response.status} for issue ${issueId}`);
  return issueFacts(await response.json());
};

/** Project, issue type and assignee of a work item, as the current person. */
export const readIssueFactsAsUser = async (issueId) => {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}?fields=project,issuetype,assignee`);
  if (!response.ok) throw new Error(`Jira returned ${response.status} for issue ${issueId}`);
  return issueFacts(await response.json());
};

/**
 * Looks up a work item by key as the current person. Returns null when it
 * doesn't exist or they can't see it (Jira answers 404 for both).
 */
export const findWorkItemAsUser = async (issueKey) => {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=project,issuetype,assignee`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Jira returned ${response.status} for ${issueKey}`);
  const body = await response.json();
  return { id: String(body.id), key: body.key, ...issueFacts(body) };
};

/**
 * Which of the given permissions the current person holds, for an issue or a
 * project. Returns a map such as { TRANSITION_ISSUES: true }.
 */
export const myPermissions = async ({ issueId, projectId, permissions }) => {
  const keys = permissions.join(',');
  const response = issueId
    ? await api.asUser().requestJira(route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=${keys}`)
    : await api.asUser().requestJira(route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=${keys}`);
  if (!response.ok) return Object.fromEntries(permissions.map((p) => [p, false]));
  const body = await response.json();
  return Object.fromEntries(permissions.map((p) => [p, body?.permissions?.[p]?.havePermission === true]));
};

/** A project's issue types (excluding sub-tasks first in the list order Jira gives). */
export const projectIssueTypes = async (projectId) => {
  const response = await api.asUser().requestJira(route`/rest/api/3/project/${projectId}`);
  if (!response.ok) throw new Error(`Jira returned ${response.status} for project ${projectId}`);
  const body = await response.json();
  return (body.issueTypes || []).map((t) => ({ id: String(t.id), name: t.name, subtask: Boolean(t.subtask) }));
};
