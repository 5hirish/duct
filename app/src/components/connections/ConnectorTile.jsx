"use client";

// The one tile on the Toolbox (and the model providers), in three looks:
//
//   connected  a card: the mark on a warm square with its state dot on the
//              corner (green working, amber needs you), the name, what kind
//              of source it is, and, only when something is wrong, what is
//              wrong in words at the right. Then what it does, two lines.
//   to add     quiet: no border, no box, a mark, the name, one line of what
//              it does and its kind. A list to scan, under the person's own.
//   featured   the large starter tile for the first day: what the source
//              will let Duct answer, and a real Connect button.
//
// A tile is one target: the name is the button and stretches over it
// (`cardLinkClass`), so there is one tab stop with a readable name, and
// everything that acts on a connection (reconnect, disconnect, where its key
// is kept) lives in its dialog. The old tile also carried a chevron, a
// "Needs attention ·" prefix, a storage glyph and an MCP badge beside the
// name: seven things a card, no two tiles the same shape, so a row never
// lined up.

import { useContext } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Card, cardLinkClass } from "@/components/ui/card";
import { ConnectorKind } from "@/lib/connectorSource";
import { cn } from "@/lib/utils";
import ConnectorDot from "./ConnectorDot";
import { TileKind } from "./tileKind";

/**
 * @param tag  Optional short capability label ("Works with ChatGPT"), said
 *   in the kind line.
 * @param source  `{ kind, publisher }` (lib/connectorSource.js). An MCP
 *   source says so in the kind line; native is the default and says nothing.
 * @param tone  "on" | "info" | "partial" | "off": the state dot's colour, and
 *   which look the tile takes (off is a source still to add).
 * @param status  The state in words. Shown on the tile only when something is
 *   wrong ("Sign-in expired"); otherwise it is the dot's accessible name.
 * @param storage  Kept for the dialogs; where a key lives is said there.
 * @param kind  The line under the name, when the page does not set it through
 *   `TileKind` (the category, on the Toolbox).
 * @param featured  Large starter tile with `benefit` and a Connect button.
 */
export default function ConnectorTile({
  logo,
  title,
  description,
  benefit,
  tag,
  source,
  tone = "off",
  status,
  kind,
  onClick,
  disabled = false,
  featured = false,
}) {
  const { t } = useLingui();
  const category = useContext(TileKind);
  const mcp = source?.kind === ConnectorKind.MCP;
  // "Notion · MCP · Notion" says the name twice; the publisher is worth a word
  // only when it is not the product (a vendor's server for someone else's).
  const publisher =
    source?.publisher && source.publisher.toLowerCase() !== String(title || "").toLowerCase() ? source.publisher : "";
  const kindLine = [mcp ? (publisher ? t`MCP · ${publisher}` : t`MCP`) : "", kind ?? category, tag]
    .filter(Boolean)
    .join(" · ");
  const connected = tone === "on" || tone === "info" || tone === "partial";
  const problem = tone === "partial";

  // The visible text is the title, so the accessible name contains it
  // verbatim (WCAG 2.5.3): "Configure X", not "Open settings".
  const name = disabled ? (
    <span className="block truncate text-sm font-semibold">{title}</span>
  ) : (
    <button
      type="button"
      data-card-link
      onClick={onClick}
      aria-label={t`Configure ${title}`}
      className={cn("block min-w-0 max-w-full truncate text-left text-sm font-semibold", cardLinkClass)}
    >
      {title}
    </button>
  );

  if (featured) {
    // The connected card's shape, with Connect where a problem would sit: on
    // day one the action is the point of the tile, and a footer of its own
    // left the button stranded under a gap.
    return (
      <Card variant={disabled ? "quiet" : "interactive"} size="sm" className={cn("shadow-xs", disabled && "opacity-60")}>
        <div className="flex min-w-0 items-center gap-3">
          <Mark logo={logo} size="md" />
          <div className="min-w-0 flex-1">
            {name}
            {kindLine && <p className="truncate text-xs text-muted-foreground">{kindLine}</p>}
          </div>
          {!disabled && !connected && (
            // Above the stretched title link, so it is its own target.
            // Outline, not orange: four starters side by side were four
            // primary buttons, and the page's one orange action is the hero's.
            <Button size="xs" variant="outline" className="relative z-10 shrink-0" onClick={onClick} tabIndex={-1}>
              <Trans>Connect</Trans>
            </Button>
          )}
        </div>
        <p className="line-clamp-2 min-h-[2.6em] text-sm leading-snug text-muted-foreground">{benefit || description}</p>
      </Card>
    );
  }

  if (!connected) {
    return (
      <div
        data-slot="tile"
        className={cn(
          "group/tile relative flex min-w-0 items-start gap-3 rounded-xl p-3 text-sm transition-colors",
          disabled ? "opacity-60" : "hover:bg-muted/60 has-[[data-card-link]:focus-visible]:ring-3 has-[[data-card-link]:focus-visible]:ring-ring/40"
        )}
      >
        <Mark logo={logo} size="sm" />
        <div className="min-w-0 flex-1">
          {name}
          {description && (
            <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">{description}</p>
          )}
          {kindLine && <p className="mt-1 truncate text-xs text-muted-foreground">{kindLine}</p>}
        </div>
      </div>
    );
  }

  return (
    <Card variant={disabled ? "quiet" : "interactive"} size="sm" className={cn("shadow-xs", disabled && "opacity-60")}>
      <div className="flex min-w-0 items-center gap-3">
        <Mark
          logo={logo}
          size="md"
          dot={
            <span className="tile-mark-dot">
              {/* Named only when no words say it: a problem is spelled out at the right. */}
              <ConnectorDot tone={tone} label={problem ? undefined : status} />
            </span>
          }
        />
        <div className="min-w-0 flex-1">
          {name}
          {kindLine && <p className="truncate text-xs text-muted-foreground">{kindLine}</p>}
        </div>
        {problem && status && (
          // The word stays beside the dot: colour is never the only channel
          // (WCAG 1.4.1), and under deuteranopia green and amber converge.
          <span className="max-w-[45%] shrink-0 truncate text-xs font-medium text-warning" title={status}>
            {status}
          </span>
        )}
      </div>
      {description && <p className="line-clamp-2 min-h-[2.6em] text-sm leading-snug text-muted-foreground">{description}</p>}
    </Card>
  );
}

const MARK_SIZE = {
  sm: "size-8 [&_img]:size-5 [&_svg]:size-4",
  md: "size-10 [&_img]:size-6 [&_svg]:size-5",
  lg: "size-12 [&_img]:size-7 [&_svg]:size-6",
};

/** The mark on a warm square, the same frame for a logo, a favicon, a
 *  letter or an icon, so a row of them reads as one set. */
function Mark({ logo, size, dot = null }) {
  return (
    <span
      className={cn("tile-mark relative flex shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground", MARK_SIZE[size])}
      aria-hidden={dot ? undefined : "true"}
    >
      <span aria-hidden="true" className="contents">
        {logo}
      </span>
      {dot}
    </span>
  );
}
