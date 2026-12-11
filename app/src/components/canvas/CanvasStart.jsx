"use client";

/**
 * A blank tab on the canvas: say what you want done, or pick a session up.
 *
 * Nothing is created until the first message is sent. The insights page opens
 * a session the moment it mounts, which is right for a link that carries a
 * question and wrong for an empty tab: a tab opened and closed should cost
 * nothing on the person's key. Opened from another screen the request is
 * already typed (`ask`), the cursor at its end, and `about` says it is about
 * the post beside it.
 */

import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { TabStatus, tabStatus } from "@/lib/canvasTabs";
import { relativeTime } from "@/lib/format";
import { isComposing } from "@/lib/shortcuts";

export default function CanvasStart({ recent = [], onStart, onOpen, ask = "", about = false }) {
  const { i18n, t } = useLingui();
  const [text, setText] = useState(ask);
  const box = useRef(null);
  useEffect(() => {
    box.current?.setSelectionRange(ask.length, ask.length);
  }, [ask]);
  const ready = Boolean(text.trim());

  function submit() {
    if (ready) onStart(text);
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-10 @md:py-16">
        <div className="flex flex-col gap-2">
          {/* The page's title is the app header's "Canvas"; this is the tab's question. */}
          <h2 className="text-xl font-semibold tracking-tight">
            {about ? <Trans>What should change in this post?</Trans> : <Trans>What should this session get done?</Trans>}
          </h2>
          <p className="measure text-sm text-muted-foreground">
            {about ? (
              <Trans>Say it in your own words. Duct changes the post, and it goes out only when you publish it.</Trans>
            ) : ask ? (
              <Trans>Finish this or change it. Nothing runs until you press Start.</Trans>
            ) : (
            <Trans>
              One session reads your tools, writes the report and proposes the fix. Everything it
              writes lands on this page, and you correct any part by clicking on it.
            </Trans>
            )}
          </p>
        </div>

        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Textarea
            ref={box}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) {
                e.preventDefault();
                submit();
              }
            }}
            rows={3}
            autoFocus
            aria-label={about ? t`What should change in this post?` : t`What should this session get done?`}
            placeholder={about ? t`Make the first line shorter.` : t`Google Ads costs me $1,500 a month. When do I stop?`}
            className="md:text-sm"
          />
          <div className="flex justify-end">
            <Button type="submit" disabled={!ready}>
              <Trans>Start</Trans>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </form>

        {recent.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Trans>Or pick one up</Trans>
            </h3>
            <ul className="divide-y divide-border/60 rounded-xl border border-border bg-card">
              {recent.map((conv) => {
                const status = tabStatus({ conversationId: conv.id }, { conversations: [conv] });
                const when = relativeTime(conv.last_active_at || conv.created_at, { locale: i18n.locale });
                return (
                  <li key={conv.id}>
                    <button
                      type="button"
                      onClick={() => onOpen(conv)}
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {conv.title || t`Untitled session`}
                      </span>
                      {status === TabStatus.NEEDS_YOU ? (
                        <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium">
                          <span className="size-2 rounded-full bg-brand" aria-hidden="true" />
                          <Trans>Needs you</Trans>
                        </span>
                      ) : status === TabStatus.WORKING ? (
                        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <Spinner className="size-3" aria-hidden="true" />
                          <Trans>Working</Trans>
                        </span>
                      ) : (
                        <span className="shrink-0 text-xs text-muted-foreground">{when}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
