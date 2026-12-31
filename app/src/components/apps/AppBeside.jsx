"use client";

/**
 * An app with Duct's chat beside it (#981): the split every workspace uses,
 * with the app as its right pane and the chat as its left, closed until Ask
 * Duct is pressed.
 *
 * The app is `children` and stays mounted where it is whether the chat is
 * open or not: its frame is never reloaded by opening or closing the chat,
 * so what the person had open in the app is still open. Closed, the app is
 * drawn exactly as the page drew it before there was a chat.
 *
 * Open, the split runs to the edges of the window as Canvas does (`.app-beside`
 * in styles/app-shell.css, which also lifts the page's width cap); the app
 * keeps the page's gutter inside its pane. On a phone the split's own two
 * buttons switch between the chat and the app, one at a time.
 *
 * `bring` counts the times the chat was asked for (Ask Duct, a request an app
 * typed), so a phone switches to it. `working` puts the split's dot on the
 * app's tab while Duct works and the person is reading the chat.
 */
import { MessageSquare } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { BarButton } from "@/components/ui/app-bar";
import SplitWorkspace from "@/components/workspace/SplitWorkspace";

// Ask Duct while the chat is open: lit, as a pinned app's Pin is.
const ASKING = "border-transparent bg-primary/10 text-brand hover:bg-primary/15 hover:text-brand dark:bg-primary/15 dark:hover:bg-primary/20";

/** Ask Duct, in the page's top bar: it opens and closes the chat, and stays on a phone where the bar's other controls fold. */
export function AskDuctButton({ open, onToggle }) {
  const { t } = useLingui();
  return (
    <BarButton icon={MessageSquare} keep aria-pressed={open} onClick={onToggle} className={open ? ASKING : undefined}>
      {t`Ask Duct`}
    </BarButton>
  );
}

export default function AppBeside({ name, open, bring = 0, working = false, chat, children }) {
  const { t } = useLingui();
  return (
    <div className="app-beside flex min-h-0 flex-1 flex-col" data-app-chat={open ? "open" : "closed"}>
      <SplitWorkspace
        storageKey="app_chat_split_w"
        leftHidden={!open}
        bringLeft={bring}
        leftLabel={t`Chat`}
        rightLabel={name}
        rightStatus={working ? "busy" : "idle"}
        left={chat}
        right={<div className="app-beside-app flex min-h-0 flex-1 flex-col">{children}</div>}
      />
    </div>
  );
}
