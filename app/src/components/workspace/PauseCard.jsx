"use client";

// The card for whatever the run is parked on. Four pauses exist and they
// resolve through one answer endpoint; the event name is what picks the card,
// and the card decides the answer's shape. Adding a fifth pause is one entry
// here — the hook, the reducer and the route already carry any event with an
// `interrupt_id`.
//
// Every card has two states, and both are drawn here. Waiting, it wears its
// tint and its buttons. Answered (`answer` is what the person sent), it is the
// same card as a record: their pick marked, every other option dimmed and
// off, no buttons, and a line saying the choice was theirs
// (`workspace/DecisionLine`). The transcript keeps it as a row where it was
// asked (`Row.PAUSE_ANSWER`), live and on a reopened thread. A card that
// vanished on its answer, or sat there looking unanswered, told the person
// nothing about whether the click landed. A new pause draws both states.

import { Trans, useLingui } from "@lingui/react/macro";
import { AgentEvent } from "../../lib/agentEvents";
import { WHY_CHANGES_APP } from "../../lib/ownVersion";
import { connectorLabel } from "../connections/logos";
import { PauseDecision, pauseFrame } from "./DecisionLine";
import AccountSelect from "../insights/AccountSelect";
import ConnectionRequest from "../insights/ConnectionRequest";
import ToolApproval from "../insights/ToolApproval";
import QuestionsCard from "./QuestionsCard";

const CARDS = {
  [AgentEvent.QUESTIONS_REQUIRED]: ({ pause, onAnswer, disabled, answer, questionsCopy }) => (
    <QuestionsCard questions={pause.questions || []} onSubmit={onAnswer} disabled={disabled} answers={answer} {...questionsCopy} />
  ),
  [AgentEvent.CONNECTION_REQUIRED]: ({ pause, onAnswer, disabled, answer, signInToConnect, returnTo }) => (
    <ConnectionRequest request={pause} onAnswer={onAnswer} disabled={disabled} answer={answer} signInToConnect={signInToConnect} returnTo={returnTo} />
  ),
  [AgentEvent.ACCOUNT_SELECTION_REQUIRED]: ({ pause, onAnswer, disabled, answer }) => (
    <AccountSelect request={pause} onAnswer={onAnswer} disabled={disabled} answer={answer} />
  ),
  [AgentEvent.TOOL_APPROVAL_REQUIRED]: ({ pause, onAnswer, disabled, answer }) => (
    <ToolApproval request={pause} onAnswer={onAnswer} disabled={disabled} answer={answer} />
  ),
};

/** `answer` null: the card is waiting. Otherwise: what the person answered, and the card shows it. */
export default function PauseCard({ pause, onAnswer, disabled = false, answer = null, questionsCopy, signInToConnect = null, returnTo = "" }) {
  if (!pause) return null;
  const Card = CARDS[pause.event];
  if (!Card) return null;
  if (answer?.wrote_instead) return <PassedCard pause={pause} />;
  // Keyed on the pause identity so a second question gets fresh local state
  // rather than the previous card's half-filled answers.
  return (
    <Card
      key={pause.interrupt_id || pause.event}
      pause={pause}
      onAnswer={onAnswer}
      disabled={disabled}
      answer={answer}
      questionsCopy={questionsCopy}
      signInToConnect={signInToConnect}
      returnTo={returnTo}
    />
  );
}

/**
 * A card the person wrote past instead of answering: what it asked, and that
 * their message answered it. One shape for every pause, because none of them
 * was answered on its own terms: drawing a question's options dimmed with
 * none picked read as "Duct decided", which nobody did.
 */
function PassedCard({ pause }) {
  const { t, i18n } = useLingui();
  const label = pause.label || (pause.connector_id ? connectorLabel(i18n, pause.connector_id) : "");
  const asked = {
    [AgentEvent.QUESTIONS_REQUIRED]: pause.questions?.[0]?.question || t`Duct had a question`,
    [AgentEvent.CONNECTION_REQUIRED]: pause.reconnect ? t`Sign in to ${label} again?` : t`Connect ${label}?`,
    [AgentEvent.ACCOUNT_SELECTION_REQUIRED]: t`Which ${label} account?`,
    [AgentEvent.TOOL_APPROVAL_REQUIRED]: pause.why === WHY_CHANGES_APP ? t`Change how this app works?` : pause.tool_title || pause.tool || t`Allow this step?`,
  }[pause.event];
  return (
    <div className={`${pauseFrame("", true)} space-y-3`}>
      <p className="text-sm font-semibold">{asked}</p>
      <PauseDecision declined>
        <Trans>You wrote instead, so Duct read your message.</Trans>
      </PauseDecision>
    </div>
  );
}
