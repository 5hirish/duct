"use client";

import { useEffect, useMemo, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import StageView from "@/components/artifacts/host/StageView";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { brandValues } from "@/lib/carouselBrand";

const CAROUSEL = "duct/artifacts/carousel";

/**
 * The brand's own version of the carousel template, in the Brand tab: one
 * switch, one choice, and the slides as they will look.
 *
 * It asks for nothing new. The colours are the brand's primary and secondary,
 * set just above; the ink on each is worked out (lib/carouselBrand.js), so no
 * pair can make a slide unreadable. The preview is the template itself, drawn
 * with those values: what a new carousel post will look like.
 *
 * @param on         Whether new carousels use the brand's look.
 * @param headline   "sans" or "serif".
 * @param primary    The brand's primary colour, as typed.
 * @param secondary  The brand's secondary colour, as typed.
 */
export default function CarouselLook({ on, onOn, headline, onHeadline, primary, secondary }) {
  const { t } = useLingui();
  // The template loads only once the look is switched on.
  const [artifact, setArtifact] = useState(null);
  useEffect(() => {
    if (!on || artifact) return undefined;
    let live = true;
    import("@/artifacts/index.gen").then((m) => live && setArtifact(m.ARTIFACTS[CAROUSEL]));
    return () => {
      live = false;
    };
  }, [on, artifact]);
  const values = useMemo(() => brandValues({ primary, secondary, headline }), [primary, secondary, headline]);
  const run = useMemo(
    () => ({
      slides: [
        { kind: "text", headline: t`Your headline goes here`, subtext: t`with a line under it` },
        { kind: "photo", caption: "pill", headline: t`A caption over a photo`, subtext: t`in your second color` },
      ],
    }),
    [t],
  );
  const plain = !values.ground && !values.accent;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Label htmlFor="carousel-look" className="text-sm font-medium">
            <Trans>Use these colors on carousels</Trans>
          </Label>
          <p className="mt-1 text-xs text-muted-foreground">
            <Trans>New carousel posts take your primary color as the ground of text slides and your secondary behind pill captions. Posts already made keep their look.</Trans>
          </p>
        </div>
        <Switch id="carousel-look" checked={on} onCheckedChange={onOn} />
      </div>

      {on && (
        <div className="grid grid-cols-1 items-start gap-4 @lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="carousel-headline" className="text-xs font-medium text-muted-foreground">
                <Trans>Headlines</Trans>
              </Label>
              <Select value={headline} onValueChange={onHeadline}>
                <SelectTrigger id="carousel-headline">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sans"><Trans>Sans serif</Trans></SelectItem>
                  <SelectItem value="serif"><Trans>Serif</Trans></SelectItem>
                </SelectContent>
              </Select>
            </div>
            {plain && (
              <p className="text-xs text-muted-foreground">
                <Trans>Add a primary or secondary color above to see it on the slides.</Trans>
              </p>
            )}
          </div>
          {artifact && <StageView artifact={artifact} run={run} values={values} maxHeight={360} />}
        </div>
      )}
    </div>
  );
}
