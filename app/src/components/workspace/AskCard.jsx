/**
 * How Duct asks before something runs: whose tool, the question, and the
 * reason in one line. One look for the agent's card in the thread
 * (insights/ToolApproval.jsx) and an app's card over its frame
 * (artifacts/host/AppAccess.jsx), so a question is recognised wherever it is
 * asked.
 */

/** The tint that says a card is waiting on the person. */
export const ASK_TINT = "border-warning/30 bg-warning/5";

export function AskHeading({ mark, reason, children }) {
  return (
    <div className="flex items-start gap-2.5">
      {mark}
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-semibold break-words">{children}</p>
        {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
      </div>
    </div>
  );
}
