/**
 * Server-side admin check for Done Guard settings.
 *
 * Forge hides the admin page from non-admins, but a hidden page is not a
 * security control: every settings resolver calls requireJiraAdmin() itself.
 */
import api, { route } from '@forge/api';

/** True when the current user holds Jira's global ADMINISTER permission. */
export const isJiraAdmin = async () => {
  const response = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  if (!response.ok) return false;
  const body = await response.json();
  return body?.permissions?.ADMINISTER?.havePermission === true;
};

/** Throws unless the current user is a Jira admin. */
export const requireJiraAdmin = async () => {
  if (!(await isJiraAdmin())) {
    throw new Error('Only Jira admins can view or change Done Guard settings.');
  }
};
