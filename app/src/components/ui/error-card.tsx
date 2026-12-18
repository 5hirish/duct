import * as React from "react"
import { CircleAlert } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Something failed, said where it happened: what happened, why in plain words
 * (with whether anything was lost), and the one thing to do about it. Never a
 * status code or an exception's own text; `lib/loadError.js` turns a failed
 * request into these words.
 */
function ErrorCard({
  title,
  children,
  action,
  className,
}: {
  title: React.ReactNode
  children?: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  return (
    <div
      role="alert"
      data-slot="error-card"
      className={cn("flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-sm text-card-foreground", className)}
    >
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive">
        <CircleAlert className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        {children && <p className="mt-0.5 text-muted-foreground">{children}</p>}
        {action && <div className="mt-2.5">{action}</div>}
      </div>
    </div>
  )
}

export { ErrorCard }
