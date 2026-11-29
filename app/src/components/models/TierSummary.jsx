"use client";

/**
 * What the Models page opens with: the setup you already have, in three lines.
 *
 * The page this replaces opened with the *decision* — three dropdowns of raw
 * model ids, a fallback diagram, and 300-odd words explaining them — and put
 * the thing almost everyone actually wants ("I have one key, use it") at the
 * bottom, phrased as a rescue: "Only have one key?". Most people bring one
 * key. So one key is the front door now, and the three-way choice is behind
 * Customise for the people who want it.
 *
 * Nothing was deleted from the model: the tiers are still real, still three,
 * still resolved by the server. This is the same state, read rather than
 * operated. Two rules the page had already lost once: say the credential
 * answer once (`sourcesAgree` decides whether this summary says it or each
 * card does), and state the fall-through rule once, in the drawn chain.
 *
 * The Images and Videos rows are pickers, not reports, and share one divider
 * because neither is a rung of the tier ladder. `image_model` / `video_model`
 * on `user_model_settings` is a preference: `resolve_image_run` /
 * `resolve_video_run` fall through to `IMAGE_PROVIDER_ORDER` /
 * `VIDEO_PROVIDER_ORDER` when the pick is unknown or its provider has no
 * spendable key. `/providers/status` takes the same argument and must keep
 * giving the same answer, because the row is a promise about what the run
 * will do.
 */

import { BadgeCheck, KeyRound, Server } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import ModelPicker, { ProviderMark } from "./ModelPicker";
import { planLabel } from "@/lib/chatgpt";
import {
  SOURCE_LABELS,
  SOURCE_SENTENCE,
  SOURCE_TONE,
  TIERS,
  agreedSource,
  modelLabel,
} from "@/lib/modelTiers";

const TONE_VARIANT = { ok: "success", info: "info", warn: "warning" };
// A plan and an open-model server are not keys, and the icon says so before
// the words are read.
const SOURCE_ICON = { subscription: BadgeCheck, instance: Server };

export default function TierSummary({
  picks,
  models,
  providersById,
  previewByTier,
  loading,
  expanded,
  onToggle,
  fillable = [],
  onFill,
  configuredCount = 0,
  onReset,
  images,
  imageModels = [],
  imagePick = "",
  onImageChange,
  videos,
  videoModels = [],
  videoPick = "",
  onVideoChange,
}) {
  const { t, i18n } = useLingui();
  // A ChatGPT plan that serves one model (Free, Go) runs every OpenAI tier
  // on it whatever was picked, so the rows show what runs, not the pick.
  const plan = providersById?.openai?.source === "subscription" ? providersById.openai : null;
  const planOnly = plan?.plan_only_model || "";
  const rows = TIERS.map((tier) => {
    const id = picks[tier.key];
    const picked = models.find((entry) => entry.id === id) || (id ? { id } : null);
    const served =
      planOnly && picked?.provider === "openai" && picked.id !== planOnly
        ? models.find((entry) => entry.id === planOnly) || { id: planOnly, provider: "openai" }
        : picked;
    return { tier, model: served, preview: previewByTier[tier.key] };
  });

  const providerIds = rows.map((row) => row.model?.provider).filter(Boolean);
  // One provider across all three is the ordinary case and the one worth
  // naming in the heading — it is the answer to "whose models am I on".
  const onePr = providerIds.length === TIERS.length && new Set(providerIds).size === 1;
  const provider = onePr ? providersById[providerIds[0]] : null;
  // Short on purpose: this is the one line that has to survive a phone width,
  // and "Models from more than one provider" truncated to "Models from more
  // than one…", which says less than nothing. The rows below carry a mark
  // each in this case, so the heading does not have to name them.
  const heading = loading
    ? t`Loading your models…`
    : provider?.label || (onePr ? providerIds[0] : t`Mixed providers`);

  const blocked = rows.find((row) => row.preview && !row.preview.runnable);
  // The credential answer, said once for the page. The tier cards repeat it
  // per-card only when the three disagree, and both sides read `sourcesAgree`
  // so the page cannot both say it once and say it three times.
  const shared = agreedSource(previewByTier, providersById);
  const resolved = rows.some((row) => row.preview);

  // The server answers with an id; this page says names everywhere else, and
  // switching to an id mid-sentence reads as a different kind of thing. Both
  // catalogues, because the image models are not in `models` and the first
  // version of this looked them up there and printed the id every time.
  const nameOf = (id) => {
    const model =
      models.find((entry) => entry.id === id) ||
      imageModels.find((entry) => entry.id === id) ||
      videoModels.find((entry) => entry.id === id);
    return model ? modelLabel(model) : id;
  };

  // The plan by name, and what it limits, said where the provider is named.
  const planName = plan?.plan_type ? planLabel(plan.plan_type) : "";
  const planModelName = planOnly ? nameOf(planOnly) : "";
  let planBadge = "";
  if (shared === "subscription" && planName) {
    planBadge = planOnly ? t`${planName} · ${planModelName} only` : t`Your ${planName} plan`;
  }

  let note = "";
  if (blocked) {
    const serves = blocked.preview.serves;
    const tierName = i18n._(blocked.tier.label);
    const servesName = serves ? nameOf(serves.model) : "";
    note = serves
      ? t`${tierName} has no key, so that work runs on ${servesName} instead.`
      : t`${tierName} has no key and nothing below it can run either.`;
  } else if (resolved && !shared) {
    note = t`Your three tiers run on different keys — open Customise to see which.`;
  }

  // What "let Duct choose" resolves to right now, said in the option itself —
  // a picker whose default option is the word "Auto" makes the reader open a
  // second surface to find out what Auto meant.
  const drawn = images?.model
    ? nameOf(images.model) || images.model
    : "";
  // "Auto" alone would send the reader somewhere else to find out what it
  // meant; the resolved name is the answer, so it is in the label. Kept short
  // because this shares its string with the trigger, which is one line wide.
  const autoImageLabel = drawn ? t`Auto · ${drawn}` : t`Auto — whichever key can draw`;

  // Only when something is wrong. A working image pick is already on screen.
  let imageNote = "";
  if (images && !images.provider) {
    // Naming the plan matters here: their OpenAI tile is green, so "no key of
    // yours can draw" reads as a bug rather than as an answer. The plan
    // reaches the Codex backend and the image API is a different door — see
    // agents/engines.resolve_image_run.
    imageNote =
      providersById?.openai?.source === "subscription"
        ? t`Your ChatGPT plan can run the chat models but cannot generate images — add an image key on the Providers tab.`
        : t`No key of yours can generate images yet — add one on the Providers tab.`;
  } else if (imagePick && images?.model && imagePick !== images.model) {
    // The server resolved past the pick: its provider has no spendable key.
    const picked = nameOf(imagePick) || imagePick;
    imageNote = t`No key for ${picked}, so images are drawn with ${drawn}.`;
  }

  // The same two answers for video, from the server's `videos` pick. Only a
  // Gemini or an OpenRouter key makes clips, so the no-key sentence names them.
  const made = videos?.model ? nameOf(videos.model) || videos.model : "";
  const autoVideoLabel = made ? t`Auto · ${made}` : t`Auto — whichever key can make video`;
  let videoNote = "";
  if (videos && !videos.provider) {
    videoNote = t`No key of yours can make video yet — add a Gemini or OpenRouter key on the Providers tab.`;
  } else if (videoPick && videos?.model && videoPick !== videos.model) {
    const picked = nameOf(videoPick) || videoPick;
    videoNote = t`No key for ${picked}, so clips are made with ${made}.`;
  }

  return (
    <>
      <article className={`mt-setup${blocked ? " mt-setup--blocked" : ""}`}>
        <div className="mt-setup-head">
          {onePr && <ProviderMark providerId={providerIds[0]} className="mt-mark mt-setup-mark" />}
          <h2>{heading}</h2>
          {/* What the three run on, as a label beside the provider rather
              than a sentence under the pickers: "whose account pays" is the
              second thing anyone opening this page asks, and a muted line at
              the bottom of the card went unread. The sentence stays as the
              label's title and accessible name. */}
          {shared && SOURCE_LABELS[shared] && !blocked && (
            <SourceLabel
              source={shared}
              label={planBadge || i18n._(SOURCE_LABELS[shared])}
              detail={i18n._(SOURCE_SENTENCE[shared])}
            />
          )}
          <Button type="button" variant="outline" size="sm" onClick={onToggle}>
            {expanded ? <Trans>Done</Trans> : <Trans>Customise</Trans>}
          </Button>
        </div>

        <dl className="mt-setup-list">
          {rows.map(({ tier, model, preview }) => (
            <div key={tier.key} className="mt-setup-row">
              <dt>{i18n._(tier.label)}</dt>
              <dd>
                {/* Marks only when they distinguish something. On a single-
                    provider setup the heading already carries the vendor, and
                    three copies of one logo is decoration. */}
                {!onePr && model?.provider && <ProviderMark providerId={model.provider} />}
                <span className={preview && !preview.runnable ? "mt-setup-dead" : undefined}>
                  {model ? modelLabel(model) : "—"}
                </span>
              </dd>
            </div>
          ))}

          {/* Images is the fourth thing Duct runs on your key, so it belongs in
              the list of what Duct runs on your key — it was in an Advanced
              fold, two clicks from the three rows it is a peer of.

              It is set apart by a rule because it is not a tier: nothing falls
              through to it and nothing falls through from it. An empty pick is
              "whichever of my keys can draw", which is why the picker offers
              `AUTO_IMAGE` as a real option rather than leaving the control
              blank — blank reads as broken, and this is the state most people
              are in and should stay in. */}
          <div className="mt-setup-row mt-setup-row--aside">
            <dt>
              <Trans>Images</Trans>
            </dt>
            <dd>
              <ModelPicker
                id="image-model"
                label={t`Model for generating images`}
                loading={loading}
                value={imagePick}
                models={imageModels}
                providersById={providersById}
                autoOption={autoImageLabel}
                onChange={onImageChange}
              />
            </dd>
          </div>
          {onVideoChange && (
            <div className="mt-setup-row mt-setup-row--aside">
              <dt>
                <Trans>Videos</Trans>
              </dt>
              <dd>
                <ModelPicker
                  id="video-model"
                  label={t`Model for generating videos`}
                  loading={loading}
                  value={videoPick}
                  models={videoModels}
                  providersById={providersById}
                  autoOption={autoVideoLabel}
                  onChange={onVideoChange}
                />
              </dd>
            </div>
          )}
        </dl>

        {note && <p className="mt-setup-note">{note}</p>}
        {imageNote && <p className="mt-setup-note">{imageNote}</p>}
        {videoNote && <p className="mt-setup-note">{videoNote}</p>}
      </article>

      <div className="mt-actions">
        <span className="mt-actions-label">
          <Trans>Use one provider for all three</Trans>
        </span>
        {fillable.map((entry) => {
          const current = onePr && entry.statusId === providerIds[0];
          return (
            <Button
              key={entry.id}
              type="button"
              variant={current ? "secondary" : "outline"}
              size="sm"
              // Not disabled: re-picking your current provider is how you get
              // back to its recommended triple after changing one tier by hand.
              onClick={() => onFill(entry.statusId)}
            >
              <ProviderMark providerId={entry.statusId} className="mt-mark mt-mark--sm" />
              {entry.label}
            </Button>
          );
        })}
        {configuredCount > 0 && (
          <Button type="button" variant="ghost" size="sm" onClick={onReset}>
            <Trans>Reset to defaults</Trans>
          </Button>
        )}
      </div>
    </>
  );
}

function SourceLabel({ source, label, detail }) {
  const Icon = SOURCE_ICON[source] || KeyRound;
  return (
    <Badge
      variant={TONE_VARIANT[SOURCE_TONE[source]] || "secondary"}
      className="mt-setup-source"
      title={detail}
      aria-label={detail}
    >
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}
