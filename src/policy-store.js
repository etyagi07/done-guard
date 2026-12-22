/**
 * Per-project Done Guard policy, stored in Forge KVS under `policy:<projectId>`.
 * Only the project settings page writes it (project admins or Jira admins).
 */
import { kvs } from '@forge/kvs';
import { normalisePolicy } from './policy';

const policyKey = (projectId) => `policy:${projectId}`;

/** The project's policy, cleaned; the strict default when none is saved. */
export const readPolicy = async (projectId) => normalisePolicy(projectId ? await kvs.get(policyKey(projectId)) : undefined);

/** Saves a validated policy for the project. */
export const writePolicy = async (projectId, policy) =>
  kvs.set(policyKey(projectId), { ...policy, updatedAt: new Date().toISOString() });
