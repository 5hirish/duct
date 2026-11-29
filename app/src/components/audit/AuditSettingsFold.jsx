"use client";

/**
 * The full audit's optional context and settings, behind one disclosure
 * (NN/g: progressive disclosure, one level). It was seven fields, two switches
 * and an "Advanced" fold, all open above the button. The values live with the
 * page, which sends them; this only draws and edits them.
 */

import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const CONTENT_TYPES = [
  { value: "blog", label: msg`Blog / Articles` },
  { value: "landing_pages", label: msg`Landing Pages` },
  { value: "product_pages", label: msg`Product Pages` },
  { value: "docs", label: msg`Docs / Help` },
];

const EFFORT_OPTIONS = [
  { value: "low",    label: msg`Low`,    hint: msg`Faster, lighter` },
  { value: "medium", label: msg`Medium`, hint: msg`Balanced` },
  { value: "high",   label: msg`High`,   hint: msg`Deeper analysis` },
];

const field = "flex flex-col gap-2";
const label = "text-sm font-medium";

/**
 * @param context        The audit's context fields (businessName, description,
 *                       goals, keywords, competitors, contentType, effort,
 *                       adaptiveThinking, remember).
 * @param onChange       (name, value) for one field.
 * @param activeProject  The project the audit belongs to, when there is one.
 * @param useProject     Whether the project's own context fills the fields.
 * @param onUseProject   The switch for that.
 */
export default function AuditSettingsFold({ context, onChange, activeProject, useProject, onUseProject }) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const projectName = activeProject?.name || t`this project`;
  const set = (name) => (value) => onChange(name, value);

  return (
    <Card variant="quiet" size="sm" className="gap-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 rounded-md text-left text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
      >
        <span>
          <Trans>Context and settings</Trans>
          <span className="ml-2 font-normal text-muted-foreground">
            {activeProject && useProject ? <Trans>Using {projectName}</Trans> : <Trans>Optional</Trans>}
          </span>
        </span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open && (
        <div className="mt-5 flex flex-col gap-5">
          {activeProject && (
            <label className="flex items-start justify-between gap-4">
              <span className="flex flex-col gap-0.5">
                <span className={label}><Trans>Use {projectName}&apos;s context</Trans></span>
                <span className="text-sm text-muted-foreground">
                  <Trans>Off to audit a competitor or another business.</Trans>
                </span>
              </span>
              <Switch className="mt-0.5 shrink-0" checked={useProject} onCheckedChange={onUseProject} />
            </label>
          )}

          {activeProject && useProject && (
            <label className="flex items-start justify-between gap-4">
              <span className="flex flex-col gap-0.5">
                <span className={label}><Trans>Remember this audit</Trans></span>
                <span className="text-sm text-muted-foreground">
                  {context.remember
                    ? <Trans>Reads project memory and writes back what it learns.</Trans>
                    : <Trans>A one-off. The report is still saved.</Trans>}
                </span>
              </span>
              <Switch
                className="mt-0.5 shrink-0"
                checked={context.remember}
                aria-label={t`Remember this audit`}
                onCheckedChange={set("remember")}
              />
            </label>
          )}

          <div className="grid grid-cols-1 gap-5 @md:grid-cols-2">
            <div className={field}>
              <label className={label} htmlFor="biz-name"><Trans>Business name</Trans></label>
              <Input id="biz-name" type="text" placeholder={activeProject?.name || t`Your business`}
                value={context.businessName} onChange={(e) => set("businessName")(e.target.value)} />
            </div>
            <div className={field}>
              <label className={label} htmlFor="content-type"><Trans>Primary content type</Trans></label>
              <Select value={context.contentType || undefined} onValueChange={set("contentType")}>
                <SelectTrigger id="content-type" className="w-full">
                  <SelectValue placeholder={t`Choose one`} />
                </SelectTrigger>
                <SelectContent position="popper">
                  {CONTENT_TYPES.map((ct) => (
                    <SelectItem key={ct.value} value={ct.value}>{i18n._(ct.label)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className={field}>
            <label className={label} htmlFor="description"><Trans>What the business does</Trans></label>
            <Input id="description" type="text" placeholder={t`One sentence`}
              value={context.description} onChange={(e) => set("description")(e.target.value)} />
          </div>

          <div className={field}>
            <label className={label} htmlFor="keywords"><Trans>Target keywords</Trans></label>
            <Input id="keywords" type="text" placeholder={t`Comma-separated`}
              value={context.keywords} onChange={(e) => set("keywords")(e.target.value)} />
          </div>

          <div className={field}>
            <label className={label} htmlFor="competitors"><Trans>Competitors</Trans></label>
            <Input id="competitors" type="text" placeholder={t`rival.com, other.com`}
              value={context.competitors} onChange={(e) => set("competitors")(e.target.value)} />
          </div>

          <div className={field}>
            <label className={label} htmlFor="goals"><Trans>Primary SEO goal</Trans></label>
            <Textarea id="goals" rows={2} placeholder={t`e.g. More trial signups from organic search`}
              value={context.goals} onChange={(e) => set("goals")(e.target.value)} />
          </div>

          <div className={field}>
            <p className={label}><Trans>Analysis effort</Trans></p>
            <div role="radiogroup" aria-label={t`Analysis effort`} className="grid grid-cols-3 gap-2">
              {EFFORT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={context.effort === opt.value}
                  onClick={() => set("effort")(opt.value)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                    context.effort === opt.value
                      ? "border-primary bg-primary/5 text-foreground"
                      : "border-border bg-card text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span className="block text-sm font-medium">{i18n._(opt.label)}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{i18n._(opt.hint)}</span>
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-start justify-between gap-4">
            <span className="flex flex-col gap-0.5">
              <span className={label}><Trans>Adaptive thinking</Trans></span>
              <span className="text-sm text-muted-foreground">
                <Trans>Reasons before answering. Better on complex sites.</Trans>
              </span>
            </span>
            <Switch
              className="mt-0.5 shrink-0"
              checked={context.adaptiveThinking}
              aria-label={t`Adaptive thinking`}
              onCheckedChange={set("adaptiveThinking")}
            />
          </label>
        </div>
      )}
    </Card>
  );
}
