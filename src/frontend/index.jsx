/**
 * Done Guard issue panel (UI Kit).
 *
 * Shows the stored verdict for this work item (status lozenge, reasons, when it
 * was evaluated) and a "Run check" button. The button only asks the backend to
 * start a check; the verdict itself is always decided by Done Guard's evaluator.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  List,
  ListItem,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
  User,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/** Maps each verdict state to a lozenge colour. Only DONE is green. */
const LOZENGE_APPEARANCE = {
  DONE: 'success',
  NOT_DONE: 'removed',
  NO_EVIDENCE: 'default',
  BLOCKED: 'moved',
  STALE: 'moved',
  NEEDS_HUMAN: 'new',
  EVALUATING: 'inprogress',
};

/** How often to re-read the verdict while a check is running, and for how long at most. */
const POLL_INTERVAL_MS = 2000;
const POLL_LIMIT_MS = 6 * 60 * 1000;

/** Formats the evaluation time, or explains that no check has finished. */
const describeEvaluatedAt = (verdict) => {
  if (verdict.state === 'EVALUATING') return 'Check in progress';
  return verdict.evaluatedAt ? `Last evaluated ${new Date(verdict.evaluatedAt).toLocaleString()}` : 'Never evaluated';
};

const App = () => {
  const [verdict, setVerdict] = useState(null);
  const [error, setError] = useState(null);
  const [starting, setStarting] = useState(false);
  const [prInput, setPrInput] = useState('');
  const [showAccept, setShowAccept] = useState(false);
  const [reason, setReason] = useState('');
  const pollStartedAt = useRef(null);

  /** Reads the verdict from the backend. The issue comes from Forge's context. */
  const loadVerdict = useCallback(
    () =>
      invoke('getVerdict')
        .then((v) => {
          setVerdict(v);
          setError(null);
        })
        .catch((err) => setError(err?.message || String(err))),
    []
  );

  // Load once when the panel opens.
  useEffect(() => {
    loadVerdict();
  }, [loadVerdict]);

  // While a check is running, poll until it finishes (or we give up waiting).
  useEffect(() => {
    if (verdict?.state !== 'EVALUATING') {
      pollStartedAt.current = null;
      return undefined;
    }
    if (pollStartedAt.current === null) pollStartedAt.current = Date.now();
    if (Date.now() - pollStartedAt.current > POLL_LIMIT_MS) return undefined;
    const timer = setTimeout(loadVerdict, POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [verdict, loadVerdict]);

  /** Calls a panel resolver that returns the new panel state, and shows it. */
  const act = (name, payload) => {
    setStarting(true);
    invoke(name, payload)
      .then((v) => {
        setVerdict(v);
        setError(null);
      })
      .catch((err) => setError(err?.message || String(err)))
      .finally(() => setStarting(false));
  };

  /** Asks the backend to start a check, then shows the EVALUATING verdict it returns. */
  const runCheck = () => act('runCheck');

  /** Jira admins: pin or unpin the pull request this work item is judged on. */
  const linkPr = () => {
    act('linkPr', { prNumber: prInput.replace('#', '').trim() });
    setPrInput('');
  };
  const unlinkPr = () => act('unlinkPr');

  /** Accept the work item with a reason (anyone who can move it, except its assignee). */
  const accept = () => {
    act('acceptVerdict', { reason });
    setReason('');
    setShowAccept(false);
  };

  if (error && !verdict) {
    return (
      <SectionMessage appearance="error" title="Done Guard couldn't load the verdict">
        <Text>{error}</Text>
        <Text>Until it loads, this work item cannot move to Done.</Text>
      </SectionMessage>
    );
  }

  if (!verdict) {
    return <Spinner label="Loading Done Guard verdict" />;
  }

  const evaluating = verdict.state === 'EVALUATING';

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Inline space="space.100" alignBlock="center">
          <Heading size="small">Verdict</Heading>
          <Lozenge appearance={LOZENGE_APPEARANCE[verdict.state] || 'default'} isBold>
            {verdict.label}
          </Lozenge>
          {evaluating && <Spinner size="small" label="Check in progress" />}
        </Inline>
        <Button appearance="primary" onClick={runCheck} isDisabled={starting || !verdict.canRun}>
          {evaluating ? 'Checking…' : 'Run check'}
        </Button>
      </Inline>
      {verdict.acceptance && (
        <Inline space="space.050" alignBlock="center">
          <Text>Accepted by</Text>
          <User accountId={verdict.acceptance.by} />
          <Text>{`on ${new Date(verdict.acceptance.at).toLocaleString()}`}</Text>
        </Inline>
      )}
      {verdict.policyNote && (
        <SectionMessage appearance="information">
          <Text>{verdict.policyNote}</Text>
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="warning">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {verdict.notice && (
        <SectionMessage appearance="information">
          <Text>{verdict.notice}</Text>
        </SectionMessage>
      )}
      {verdict.reasons.length > 0 && (
        <List type="unordered">
          {verdict.reasons.map((reason, i) => (
            <ListItem key={`${i}-${reason}`}>{reason}</ListItem>
          ))}
        </List>
      )}
      {verdict.evidence?.prNumber && (
        <Text>
          {`Evidence: ${verdict.evidence.repo} PR #${verdict.evidence.prNumber}` +
            (verdict.evidence.headSha ? ` at ${verdict.evidence.headSha.slice(0, 7)}` : '')}
        </Text>
      )}
      <Text>{describeEvaluatedAt(verdict)}</Text>
      {verdict.state !== 'DONE' && !verdict.policyNote && (
        <Text>
          With Done Guard's rule on this workflow's Done transition, this work item can't move to Done until the check
          passes or someone other than the assignee accepts it.
        </Text>
      )}
      {verdict.runNote && <Text>{verdict.runNote}</Text>}
      {verdict.canAccept && !showAccept && (
        <Button appearance="subtle" onClick={() => setShowAccept(true)} isDisabled={starting}>
          Accept anyway…
        </Button>
      )}
      {verdict.canAccept && showAccept && (
        <Stack space="space.100">
          <Text>
            Accepting lets this work item move to Done despite the verdict. Your name, your reason and Done Guard's own
            verdict stay visible here and in the audit log.
          </Text>
          <TextArea
            id="done-guard-accept-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why is this done? For example: docs-only change, or the old test was obsolete after the refactor."
            minimumRows={2}
          />
          <Inline space="space.100">
            <Button appearance="primary" onClick={accept} isDisabled={starting || reason.trim().length < 10}>
              Accept and allow Done
            </Button>
            <Button appearance="subtle" onClick={() => setShowAccept(false)}>
              Cancel
            </Button>
          </Inline>
        </Stack>
      )}
      {!verdict.canAccept && verdict.acceptNote && verdict.state !== 'DONE' && <Text>{verdict.acceptNote}</Text>}
      <Text>
        {verdict.link
          ? `Evidence pull request: ${verdict.link.repo} #${verdict.link.prNumber} (pinned by a Jira admin).`
          : 'Evidence pull request: found by this work item\'s key in a pull request title or branch name.'}
      </Text>
      {verdict.canLink && (
        <Inline space="space.100" alignBlock="center">
          <Textfield
            id="done-guard-pr"
            value={prInput}
            onChange={(e) => setPrInput(e.target.value)}
            placeholder="PR number"
            width={140}
          />
          <Button onClick={linkPr} isDisabled={starting || !prInput.trim()}>
            Pin PR
          </Button>
          {verdict.link && (
            <Button appearance="subtle" onClick={unlinkPr} isDisabled={starting}>
              Unpin
            </Button>
          )}
        </Inline>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
