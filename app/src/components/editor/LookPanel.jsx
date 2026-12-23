"use client";

// The Look tab (issue #905): how the video is framed. Plain is the screen as
// it was recorded; every other look is one the helper on this computer listed
// for this recording, drawn here from the same numbers the render uses
// (`lookGeometry`), so the small picture, the player and the file agree.
//
// A look is part of what is applied, like a cut or a kept zoom: choosing one
// changes the player at once and the video only after Apply.

import { Check } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { PLAIN_LOOK, lookGeometry, lookRows, lookWords } from "@/lib/editorLooks";
import { Card, cardLinkClass } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { LOOK_WORDS } from "./copy";

const WIDESCREEN = 16 / 9;

/** A screen with nothing on it but the shape of one: a bar and a few lines. */
function Screen({ className, style }) {
  return (
    <div className={cn("flex flex-col gap-[6%] overflow-hidden bg-card p-[5%]", className)} style={style}>
      <span className="h-[9%] w-2/5 rounded-full bg-foreground/25" />
      <span className="h-[7%] w-4/5 rounded-full bg-foreground/10" />
      <span className="h-[7%] w-3/5 rounded-full bg-foreground/10" />
    </div>
  );
}

/**
 * One look as a small picture of its layout: what is behind, the screen, and
 * the camera where the recording has one.
 *
 * @param look    A listed look, or null for Plain.
 * @param ratio   The recording's width over its height: Plain's own shape.
 * @param camera  Whether the recording has a camera of its own.
 */
function LookDrawing({ look, ratio, camera }) {
  const drawn = look ? lookGeometry(look) : null;
  const shape = drawn ? drawn.ratio : ratio;
  return (
    // Every drawing has the same box, so a row of them lines up whatever each look's picture is.
    <div aria-hidden="true" className="relative aspect-video overflow-hidden rounded-md border bg-muted">
      {/* The picture at its own shape, whole and in the middle. A container, because a look's shadow and Plain's camera are sized from it. */}
      <div className="absolute inset-0 m-auto overflow-hidden [container-type:size]" style={{ aspectRatio: shape, [shape >= WIDESCREEN ? "width" : "height"]: "100%" }}>
        {drawn?.image && <span className="recording-sky" style={{ backgroundImage: `url(${drawn.image})` }} />}
        <Screen className={cn("absolute", !drawn && "inset-0")} style={drawn?.screen} />
        {camera && <span className={cn("bg-muted-foreground", drawn?.camera ? "absolute" : "recording-camera")} style={drawn?.camera || undefined} />}
      </div>
    </div>
  );
}

/**
 * @param looks     The looks the helper listed for this recording (`readLooks`).
 * @param value     The look on screen, by id (`lookOf(cut)`).
 * @param onChoose  (id) => void.
 * @param ratio     The recording's width over its height.
 * @param camera    Whether the recording has a camera of its own.
 * @param pending   Whether the look on screen is not the one that was applied.
 * @param disabled  While a step runs, or without the desktop app.
 */
export default function LookPanel({ looks, value, onChoose, ratio = WIDESCREEN, camera, pending, disabled }) {
  const { i18n, t } = useLingui();
  const say = (words) => (typeof words === "string" ? words : words && i18n._(words));

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <p className="measure text-sm text-muted-foreground">
        <Trans>A look is only the frame around your video. Your cuts, words and zooms stay as they are.</Trans>
      </p>
      <div role="radiogroup" aria-label={t({ message: "Look", context: "how a video is framed" })} className="grid gap-3 @sm:grid-cols-2">
        {lookRows(looks).map((row) => {
          const chosen = row.id === value;
          const { name, says } = lookWords(row.id, LOOK_WORDS);
          return (
            <Card key={row.id} size="sm" variant="interactive" className={cn(chosen && "border-primary bg-primary/5 hover:border-primary hover:bg-primary/5")}>
              <LookDrawing look={row.id === PLAIN_LOOK ? null : row} ratio={ratio} camera={camera} />
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  data-card-link
                  disabled={disabled}
                  onClick={() => onChoose(row.id)}
                  className={cn(cardLinkClass, "flex items-center justify-between gap-2 text-left font-medium disabled:cursor-default")}
                >
                  {say(name)}
                  {chosen && <Check aria-hidden="true" className="size-4 shrink-0 text-brand" />}
                </button>
                {says && <p className="text-xs text-pretty text-muted-foreground">{say(says)}</p>}
              </div>
            </Card>
          );
        })}
      </div>
      {pending && (
        <p className="text-xs text-muted-foreground">
          <Trans>Apply to put this look into the video.</Trans>
        </p>
      )}
    </div>
  );
}
