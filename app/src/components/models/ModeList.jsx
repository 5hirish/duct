"use client";

/**
 * Thinking and writing, opened: Heavy, Standard and Light, one row each, with
 * the model that runs it.
 *
 * This was two views of the same three settings stacked on one screen: a
 * summary card that read them back, then, behind Customise, a card per mode
 * with a picker, the model's raw id, a chip for whose key pays, a drawn chain
 * of the fall-through rule and a sentence restating it. Every part had been
 * added to fix a real confusion, and together they were the confusion: a
 * person opening this screen to change one model met six kinds of thing.
 *
 * So one list. A row is a mode's name, one line under it, and the model. The
 * line is the mode's own tagline until something needs saying: the mode
 * cannot run on its pick (then: what runs it instead, the fall-through rule
 * said only where it applies), or a ChatGPT plan that serves one model runs
 * that one whatever is picked. Whose account pays is on the cards of the
 * first tab; the model's id is the picker's tooltip, for a support thread.
 *
 * The modes are still real, still three and still resolved by the server:
 * `preview` is `/models/preview`'s answer, so the line under a name is a
 * promise the run keeps.
 */

import { Anvil, Feather, Scale } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import ModelPicker from "./ModelPicker";
import { planLabel } from "@/lib/chatgpt";
import { TIERS, modelLabel } from "@/lib/modelTiers";
import { cn } from "@/lib/utils";

/** The mode's own mark. Anvil, balance scale, feather: heaviest to lightest. */
const TIER_ICONS = { anvil: Anvil, scale: Scale, feather: Feather };

export default function ModeList({ picks, models, providersById, previewByTier, engine, loading, onChange }) {
  const { t, i18n } = useLingui();
  const nameOf = (id) => {
    const model = models.find((entry) => entry.id === id);
    return model ? modelLabel(model) : id;
  };
  // A ChatGPT plan that serves one model (Free, Go) runs every OpenAI mode on
  // it whatever was picked, so the row says what runs, not only the pick.
  const plan = providersById?.openai?.source === "subscription" ? providersById.openai : null;
  const planOnly = plan?.plan_only_model || "";
  const planName = plan ? planLabel(plan.plan_type) : "";
  const planModel = planOnly ? nameOf(planOnly) : "";

  return (
    <Card className="gap-0 p-0">
      <ul className="divide-y divide-border">
        {TIERS.map((tier) => {
          const Icon = TIER_ICONS[tier.icon] || Scale;
          const name = i18n._(tier.label);
          const value = picks[tier.key] || "";
          const picked = models.find((entry) => entry.id === value);
          const preview = previewByTier[tier.key];
          const blocked = Boolean(preview && !preview.runnable);
          const runsOn = preview?.serves ? nameOf(preview.serves.model) : "";

          let line = i18n._(tier.tagline);
          if (blocked) {
            line = runsOn ? t`No key for this model, so ${runsOn} does this work` : t`Nothing can run this yet. Add a key.`;
          } else if (planOnly && picked?.provider === "openai" && picked.id !== planOnly) {
            line = t`Your ${planName} plan runs ${planModel} here`;
          }

          return (
            <li key={tier.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 @md:px-6">
              <span
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
              >
                <Icon className="size-4" strokeWidth={1.75} />
              </span>
              <div className="min-w-0 flex-[1_1_10rem]">
                <h2 className="text-sm font-medium">{name}</h2>
                {/* Amber and a word, never colour alone: the sentence says what is wrong. */}
                <p className={cn("text-xs leading-snug", blocked ? "text-warning" : "text-muted-foreground")}>{line}</p>
              </div>
              {/* Beside the name where there is room, under it where there is
                  not: the picker fills its box, so the box sets the width. */}
              <div className="w-full min-w-0 @2xl:w-80">
                <ModelPicker
                  id={`tier-${tier.key}`}
                  label={t`Model for ${name}`}
                  loading={loading}
                  value={value}
                  models={models}
                  providersById={providersById}
                  engine={engine}
                  onChange={(next) => onChange(tier.key, next)}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
