/**
 * Done Guard audit log: who changed what Done Guard trusts, and when.
 *
 * Kept in Forge KVS as one capped list (newest first). It records admin
 * actions that change what counts as evidence: PR links, demo ticket creation,
 * and (later) overrides.
 */
import { kvs } from '@forge/kvs';

const AUDIT_KEY = 'audit:log';
const MAX_ENTRIES = 200;

/** Appends an entry: {action, issueKey?, prNumber?, detail?, accountId}. */
export const appendAudit = async (entry) => {
  const log = (await kvs.get(AUDIT_KEY)) || [];
  log.unshift({ ...entry, at: new Date().toISOString() });
  await kvs.set(AUDIT_KEY, log.slice(0, MAX_ENTRIES));
};

/** Returns the most recent entries, newest first. */
export const readAudit = async (limit = 50) => ((await kvs.get(AUDIT_KEY)) || []).slice(0, limit);
