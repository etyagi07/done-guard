/**
 * Done Guard page in a project's settings (UI Kit).
 *
 * Lets project admins choose how strict Done Guard is here:
 *   - Mode: Enforce (block Done), Warn only (show, never block) or Off.
 *   - Which issue types are checked; unticked types move to Done freely.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Checkbox,
  Heading,
  Label,
  RadioGroup,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [state, setState] = useState(null);
  const [mode, setMode] = useState('enforce');
  const [guarded, setGuarded] = useState([]);
  const [message, setMessage] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);

  /** Copies the saved policy into the form. */
  const apply = (s) => {
    setState(s);
    setMode(s.mode);
    setGuarded(s.guardedTypeIds);
  };

  useEffect(() => {
    invoke('getProjectPolicy')
      .then(apply)
      .catch((err) => setLoadError(err?.message || String(err)));
  }, []);

  /** Ticks or unticks one issue type. */
  const toggleType = (id) => setGuarded((g) => (g.includes(id) ? g.filter((x) => x !== id) : [...g, id]));

  const save = () => {
    setBusy(true);
    setMessage(null);
    invoke('saveProjectPolicy', { mode, issueTypeIds: guarded })
      .then((res) => {
        setMessage({ ok: res.ok, text: res.message });
        if (res.ok) apply(res.state);
      })
      .catch((err) => setMessage({ ok: false, text: err?.message || String(err) }))
      .finally(() => setBusy(false));
  };

  if (loadError) {
    return (
      <SectionMessage appearance="error" title="Done Guard settings are unavailable">
        <Text>{loadError}</Text>
      </SectionMessage>
    );
  }
  if (!state) return <Spinner label="Loading Done Guard project settings" />;

  return (
    <Stack space="space.300">
      <Text>
        Choose how strict Done Guard is in this project. Whatever you choose, a work item's assignee can never accept
        their own work: someone else who can move the work item has to.
      </Text>

      <Stack space="space.100">
        <Heading size="small">Mode</Heading>
        <RadioGroup
          name="mode"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          options={[
            { name: 'mode', value: 'enforce', label: state.modeLabels.enforce },
            { name: 'mode', value: 'warn', label: state.modeLabels.warn },
            { name: 'mode', value: 'off', label: state.modeLabels.off },
          ]}
        />
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Issue types Done Guard checks</Heading>
        <Label labelFor="types">Unticked types move to Done without a check, for example tasks that never involve code.</Label>
        {state.issueTypes.map((t) => (
          <Checkbox
            key={t.id}
            id={`type-${t.id}`}
            value={t.id}
            label={t.subtask && !/sub-?task/i.test(t.name) ? `${t.name} (sub-task)` : t.name}
            isChecked={guarded.includes(t.id)}
            onChange={() => toggleType(t.id)}
          />
        ))}
      </Stack>

      {message && (
        <SectionMessage appearance={message.ok ? 'success' : 'warning'}>
          <Text>{message.text}</Text>
        </SectionMessage>
      )}

      <Button appearance="primary" onClick={save} isDisabled={busy}>
        Save
      </Button>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
