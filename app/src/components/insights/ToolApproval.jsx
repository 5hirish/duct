"use client";

// The agent wants to run a tool on an MCP server the user connected, and either
// the server does not mark the tool read-only or it is a server added by
// address, whose "read-only" Duct does not take on trust. The run is parked
// until someone says yes or no; `why` says which rule stopped it (backend
// agents/core/mcp_tools.py). Two content tools park on the same card, each
// with its own words: the TikTok search, because it spends the project's
// Apify credits (agents/tools/discover.py), and every publish, because a
// post in front of people is the one thing the agent cannot take back
// (agents/content/publishing.publish_card). And two decisions about a folder
// the person attached (#603, agents/core/device_backend.py): moving a file to
// the Trash, and changing a file Duct did not make. There the "server" is the
// folder and the "tool" the file, a name inside the folder, never a path.
//
// A publish card shows every word that goes out, whole, and carries a
// fingerprint of it; Approve sends the fingerprint back, so an edit made
// after the card appeared is shown again instead of sent.
//
// The card shows what the person needs to decide and nothing else: whose tool,
// which tool, the agent's one-sentence reason, and exactly what would be sent.
// The arguments start folded, because most of the time the reason is enough,
// and are one click away when it is not. They arrive whole: the backend
// refuses a call too long to show rather than cutting it, so what is approved
// is what was shown. Skip is a real button: the agent is told, carries on
// without the call and says what it could not do.
//
// One more decision parks here and is drawn by a card of its own: changing
// how an app works, asked beside that app (#982, apps/AppChangeCard.jsx).
//
// With `answer` it is the card after the yes or the skip: the question and
// what would have been sent still readable, no buttons, and a line saying
// which it was.

import { useState } from "react";
import { ChevronRight, Folder } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { AnalyticsEvent, trackEvent } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { ASK_TINT, AskHeading } from "../workspace/AskCard";
import { PauseDecision, pauseFrame } from "../workspace/DecisionLine";
import AppChangeCard from "@/components/apps/AppChangeCard";
import EntityAvatar from "@/components/connections/EntityAvatar";
import { WHY_CHANGES_APP } from "@/lib/ownVersion";
import { serverSite } from "@/lib/mcpServers";

const EMPTY_ARGUMENTS = new Set(["", "{}"]);
// Backend WHY_ADDED_BY_ADDRESS and WHY_ALWAYS_ASKS (agents/core/mcp_tools.py).
const WHY_ADDED_BY_ADDRESS = "added_by_address";
const WHY_ALWAYS_ASKS = "always_asks";
// Backend WHY_SPENDS_CREDITS (agents/tools/discover.py).
const WHY_SPENDS_CREDITS = "spends_credits";
// Backend WHY_PUBLISHES (agents/content/publishing.py).
const WHY_PUBLISHES = "publishes";
// Backend WHY_TRASHES and WHY_EDITS (agents/core/device_backend.py).
const WHY_TRASHES = "trashes_file";
const WHY_EDITS = "edits_their_file";

export default function ToolApproval(props) {
  // Its own card: what will change and what it costs are the decision, not a server and a tool.
  if (props.request.why === WHY_CHANGES_APP) return <AppChangeCard {...props} />;
  return <ToolCard {...props} />;
}

function ToolCard({ request, onAnswer, disabled, answer = null }) {
  const answered = answer != null;
  // A publish opens with what goes out showing: where and when are the
  // decision, not a detail behind a click. So does an edit to someone's
  // file: the change is the decision. Decided, it folds like the rest.
  const [open, setOpen] = useState((request.why === WHY_PUBLISHES || request.why === WHY_EDITS) && !answered);
  const serverName = request.server_name || request.server || "";
  const toolName = request.tool_title || request.tool || "";
  const preview = String(request.arguments || "").trim();
  const hasArguments = !EMPTY_ARGUMENTS.has(preview);
  const spends = request.why === WHY_SPENDS_CREDITS;
  const publishes = request.why === WHY_PUBLISHES;
  const trashes = request.why === WHY_TRASHES;
  const edits = request.why === WHY_EDITS;
  const inFolder = trashes || edits;

  // A read through a vendor's one-tool gateway (PostHog's `exec`): the card
  // can also say yes to every read from that server in this project
  // (backend service/mcp/gateway.py). Writes keep asking.
  const readCall = request.read_call || "";
  const allowReads = () => onAnswer({ approved: true, allow_reads: true });

  const respond = (approved) => {
    // #603's question: does a person trust the agent with a delete at all.
    if (trashes) trackEvent(approved ? AnalyticsEvent.FolderDeleteApproved : AnalyticsEvent.FolderDeleteDeclined);
    // A card that carries a fingerprint (a publish) sends it back with the
    // yes: the backend sends only the version this card showed.
    onAnswer(approved && request.fingerprint ? { approved, fingerprint: request.fingerprint } : { approved });
  };

  const heading = (
    // The reason is the agent's own sentence, in the language it is writing to
    // them in, or for a publish the post's own topic. Not translated: it was
    // never ours.
    <AskHeading
      reason={request.reason}
      mark={
        inFolder ? (
          <span className="conn-entity-avatar grid place-items-center text-muted-foreground" aria-hidden="true">
            <Folder className="size-3.5" />
          </span>
        ) : (
          <EntityAvatar url={serverSite(request.server_url)} name={serverName} />
        )
      }
    >
      {trashes ? (
        <Trans>Move {toolName} from {serverName} to the Trash?</Trans>
      ) : edits ? (
        <Trans>Change {toolName} in {serverName}?</Trans>
      ) : publishes ? (
        <Trans>Publish this post through {serverName}?</Trans>
      ) : spends ? (
        <Trans>Search TikTok with {serverName}?</Trans>
      ) : (
        <Trans>Run {toolName} on {serverName}?</Trans>
      )}
    </AskHeading>
  );

  const sent = hasArguments && (
    <div className="pl-7.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex min-h-6 items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRight className={`size-3 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />
        {/* Decided, the fold is the record of what the person saw: a yes
            does not promise it was sent, and a skip sent nothing. */}
        {answered ? (
          <Trans>What you were shown</Trans>
        ) : edits ? (
          <Trans>What it will change</Trans>
        ) : publishes ? (
          <Trans>What goes out, and when</Trans>
        ) : (
          <Trans>What it will send</Trans>
        )}
      </button>
      {open && (
        <pre className="mt-1.5 max-h-56 overflow-auto rounded-md border border-border bg-card p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
          {preview}
        </pre>
      )}
    </div>
  );

  if (answered) {
    return (
      <div className={`${pauseFrame(ASK_TINT, true)} space-y-3`}>
        {heading}
        {sent}
        <PauseDecision declined={!answer.approved}>
          {answer.approved && answer.allow_reads ? (
            <Trans>You allowed reads from {serverName} in this project</Trans>
          ) : answer.approved ? (
            <Trans>You approved this</Trans>
          ) : inFolder ? (
            <Trans>You kept it as it was</Trans>
          ) : (
            <Trans>You skipped this</Trans>
          )}
        </PauseDecision>
      </div>
    );
  }

  return (
    <div className={`${pauseFrame(ASK_TINT, false)} space-y-3`}>
      {heading}
      {sent}

      <div className="flex flex-wrap items-center gap-2 pl-7.5">
        <Button size="sm" onClick={() => respond(true)} disabled={disabled}>
          {trashes ? <Trans>Move to Trash</Trans> : edits ? <Trans>Make the change</Trans> : <Trans>Approve</Trans>}
        </Button>
        {readCall && (
          <Button size="sm" variant="outline" onClick={allowReads} disabled={disabled}>
            <Trans>Allow all reads in this project</Trans>
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={() => respond(false)} disabled={disabled}>
          {inFolder ? <Trans>Keep it</Trans> : <Trans>Skip</Trans>}
        </Button>
      </div>
      <p className="pl-7.5 text-xs text-pretty text-muted-foreground">
        {readCall ? (
          <Trans>
            This only reads from {serverName}. Allow all reads and Duct stops asking for look-ups and queries
            here; anything that changes data still asks. Turn it off any time in the Toolbox.
          </Trans>
        ) : trashes ? (
          <Trans>
            Duct never deletes your files for good: this one goes to the Trash, where you can put it back. Keep
            it and nothing moves.
          </Trans>
        ) : edits ? (
          <Trans>Duct didn&rsquo;t make this file, so it asks before changing it. Keep it and the file stays as it is.</Trans>
        ) : publishes ? (
          <Trans>
            Publishing puts this post in front of people, so Duct asks every time. Skip and nothing is sent; the
            post stays as it is.
          </Trans>
        ) : spends ? (
          <Trans>
            Each search uses this project&rsquo;s {serverName} credits, so Duct asks first. Skip and the agent
            carries on from what you saved.
          </Trans>
        ) : request.why === WHY_ADDED_BY_ADDRESS ? (
          <Trans>
            You added {serverName} by address, so Duct asks before every call to it. Skip and the agent
            carries on without it.
          </Trans>
        ) : request.why === WHY_ALWAYS_ASKS ? (
          <Trans>
            {serverName} can reach your account&rsquo;s secrets, so Duct asks before every call to it. Skip and
            the agent carries on without it.
          </Trans>
        ) : (
          <Trans>
            {serverName} doesn’t mark this tool as read-only, so Duct asks first. Skip and the agent
            carries on without it.
          </Trans>
        )}
      </p>
    </div>
  );
}
