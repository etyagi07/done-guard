/**
 * Done Guard settings page (Jira admin page, UI Kit).
 *
 * Lets a Jira admin pin the GitHub repository Done Guard trusts, the protected
 * base branch, the required CI check, and a read-only GitHub token. The token
 * field is write-only: the page never shows a saved token, only whether one exists.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  ButtonGroup,
  ErrorMessage,
  Heading,
  HelperMessage,
  Inline,
  Label,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  User,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState({ repository: '', baseBranch: 'main', requiredCheck: 'test', token: '' });
  const [errors, setErrors] = useState({});
  const [connection, setConnection] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [demoKey, setDemoKey] = useState('');
  const [demoResult, setDemoResult] = useState(null);
  const [audit, setAudit] = useState([]);

  /** Reloads the recent admin activity (links, demo tickets). */
  const loadAudit = () =>
    invoke('getAudit')
      .then(setAudit)
      .catch(() => setAudit([]));

  /** Copies saved settings into the page and the form (the token field stays empty). */
  const applySettings = (s) => {
    setSettings(s);
    setForm({ repository: s.repository, baseBranch: s.baseBranch, requiredCheck: s.requiredCheck, token: '' });
  };

  useEffect(() => {
    invoke('getSettings')
      .then(applySettings)
      .catch((err) => setLoadError(err?.message || String(err)));
    loadAudit();
  }, []);

  /** Creates the demo work items in the chosen project, each pinned to its pull request. */
  const createDemoTickets = () => {
    setBusy(true);
    setDemoResult(null);
    invoke('createDemoTickets', { projectKey: demoKey })
      .then((res) => {
        setDemoResult(res);
        loadAudit();
      })
      .catch((err) => setDemoResult({ ok: false, message: err?.message || String(err) }))
      .finally(() => setBusy(false));
  };

  /** Returns an onChange handler that updates one form field. */
  const update = (field) => (event) => setForm((f) => ({ ...f, [field]: event.target.value }));

  const save = () => {
    setBusy(true);
    setErrors({});
    setConnection(null);
    invoke('saveSettings', form)
      .then((res) => {
        if (!res.ok) {
          setErrors(res.errors || {});
          return;
        }
        applySettings(res.settings);
        setConnection(res.connection);
      })
      .catch((err) => setConnection({ ok: false, message: err?.message || String(err) }))
      .finally(() => setBusy(false));
  };

  const test = () => {
    setBusy(true);
    invoke('testConnection')
      .then(setConnection)
      .catch((err) => setConnection({ ok: false, message: err?.message || String(err) }))
      .finally(() => setBusy(false));
  };

  const disconnect = () => {
    setBusy(true);
    setConnection(null);
    invoke('disconnectGithub')
      .then(applySettings)
      .catch((err) => setConnection({ ok: false, message: err?.message || String(err) }))
      .finally(() => setBusy(false));
  };

  if (loadError) {
    return (
      <SectionMessage appearance="error" title="Done Guard settings are unavailable">
        <Text>{loadError}</Text>
      </SectionMessage>
    );
  }
  if (!settings) return <Spinner label="Loading Done Guard settings" />;

  return (
    <Stack space="space.300">
      <Text>
        Done Guard only trusts evidence it fetches itself. Choose the one GitHub repository it reads, the branch work
        must be merged into, and the CI check that must pass.
      </Text>

      <SectionMessage appearance="information" title="Setup checklist">
        <Text>1. Connect GitHub below (repository, branch, check, token), then click Save.</Text>
        <Text>
          2. Add the rule to your workflow: Jira settings → Work items → Workflows → edit the workflow → select the
          transition into Done → Rules → Add rule → "Done Guard verdict check" → Publish. Team-managed projects: Project
          settings → Workflow. Until this is done, Done Guard shows verdicts but cannot block Done.
        </Text>
        <Text>
          3. Show the Done Guard panel on every work item: open any work item → Apps → Done Guard, then in the panel's •••
          menu choose "Show for all work items" (Jira admins).
        </Text>
        <Text>4. Optional: create demo work items (below), or choose a mode per project under Space settings → Apps → Done Guard.</Text>
      </SectionMessage>

      <Stack space="space.050">
        <Label labelFor="repository">Repository</Label>
        <Textfield id="repository" value={form.repository} onChange={update('repository')} placeholder="owner/name" />
        {errors.repository ? (
          <ErrorMessage>{errors.repository}</ErrorMessage>
        ) : (
          <HelperMessage>Pull requests in any other repository are ignored.</HelperMessage>
        )}
      </Stack>

      <Stack space="space.050">
        <Label labelFor="baseBranch">Protected base branch</Label>
        <Textfield id="baseBranch" value={form.baseBranch} onChange={update('baseBranch')} />
        {errors.baseBranch ? (
          <ErrorMessage>{errors.baseBranch}</ErrorMessage>
        ) : (
          <HelperMessage>The pull request must be merged into this branch.</HelperMessage>
        )}
      </Stack>

      <Stack space="space.050">
        <Label labelFor="requiredCheck">Required CI check</Label>
        <Textfield id="requiredCheck" value={form.requiredCheck} onChange={update('requiredCheck')} />
        {errors.requiredCheck ? (
          <ErrorMessage>{errors.requiredCheck}</ErrorMessage>
        ) : (
          <HelperMessage>
            The GitHub Actions job name that must pass on the pull request's head commit. Commit statuses and checks
            from other apps never count.
          </HelperMessage>
        )}
      </Stack>

      <Stack space="space.050">
        <Label labelFor="token">GitHub token</Label>
        <Textfield
          id="token"
          type="password"
          autoComplete="off"
          value={form.token}
          onChange={update('token')}
          placeholder={settings.tokenSaved ? 'A token is saved. Paste a new one to replace it.' : 'github_pat_…'}
        />
        {errors.token ? (
          <ErrorMessage>{errors.token}</ErrorMessage>
        ) : (
          <HelperMessage>
            Any GitHub account can make one. For the public demo repository: a fine-grained token with "Public
            repositories (read-only)" access, or a classic token with no scopes. For your own private repository: a
            fine-grained token with read-only Contents and Pull requests access to it. Stored encrypted; never shown
            again.
          </HelperMessage>
        )}
      </Stack>

      {connection && (
        <SectionMessage appearance={connection.ok ? 'success' : 'warning'}>
          <Text>{connection.message}</Text>
        </SectionMessage>
      )}

      <Text>
        {settings.tokenSaved
          ? `GitHub token saved${settings.tokenSavedAt ? ` on ${new Date(settings.tokenSavedAt).toLocaleString()}` : ''}.`
          : 'No GitHub token saved. Until one is, every check returns "No evidence".'}
      </Text>

      <ButtonGroup>
        <Button appearance="primary" onClick={save} isDisabled={busy}>
          Save
        </Button>
        <Button onClick={test} isDisabled={busy || !settings.tokenSaved}>
          Test connection
        </Button>
        <Button appearance="danger" onClick={disconnect} isDisabled={busy || !settings.tokenSaved}>
          Remove token
        </Button>
      </ButtonGroup>

      <Stack space="space.100">
        <Heading size="medium">Demo work items</Heading>
        <Text>
          Creates 11 work items in a project of your choice, each pinned to a pull request in the demo repository: one
          real, merged fix (comes back Done), nine pull requests that game CI, and one legitimate unmerged change. Use
          etyagi07/done-guard-demo as the repository above.
        </Text>
        <Label labelFor="demoKey">Jira project key</Label>
        <Textfield id="demoKey" value={demoKey} onChange={(e) => setDemoKey(e.target.value)} placeholder="DG" width={160} />
        <Button onClick={createDemoTickets} isDisabled={busy || !settings.tokenSaved || !demoKey.trim()}>
          Create demo work items
        </Button>
        {demoResult && (
          <SectionMessage appearance={demoResult.ok ? 'success' : 'warning'}>
            <Text>{demoResult.message}</Text>
            {(demoResult.results || []).map((r) => (
              <Text key={r.case}>{r.ok ? `${r.issueKey} → PR #${r.prNumber} (${r.case})` : `${r.case}: ${r.message}`}</Text>
            ))}
          </SectionMessage>
        )}
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Recent admin activity</Heading>
        {audit.length === 0 ? (
          <Text>No changes yet.</Text>
        ) : (
          audit.map((a, i) => (
            <Inline key={`${i}-${a.at}`} space="space.050" alignBlock="center">
              {a.accountId && <User accountId={a.accountId} />}
              <Text>
                {`${new Date(a.at).toLocaleString()}: ${a.action.replace(/_/g, ' ')}` +
                  (a.issueKey ? ` ${a.issueKey}` : '') +
                  (a.prNumber ? ` → PR #${a.prNumber}` : '') +
                  (a.detail ? ` (${a.detail})` : '')}
              </Text>
            </Inline>
          ))
        )}
      </Stack>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
