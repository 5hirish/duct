"use client";

// After Apply: the file, and what goes beside it when it is published.
//
// The render is made on this computer from the list that was applied, saved
// next to the recording under a name of its own. The kit (titles, a
// description, tags) is written by one model call from the words that are
// left, so a title never promises a part that was cut; every field is the
// person's to change, and each has a Copy because for now publishing is a
// paste into YouTube.

import { useEffect, useState } from "react";
import { Check, Circle, Copy, Film, PenLine, RotateCw } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { EditorPhase } from "@/hooks/useEditorVideo";
import { clock, cutTotals, proposalsKept, renderIsCurrent } from "@/lib/editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import JobProgress from "./JobProgress";
import { Stat } from "./VideoHero";

function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      disabled={!text}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        } catch {
          /* the clipboard is the browser's to refuse */
        }
      }}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? <Trans>Copied</Trans> : label}
    </Button>
  );
}

/**
 * What a render is made of, as it goes: the list that was applied, the file
 * being written, and where it lands. Only steps this version runs.
 */
function RenderSteps({ video }) {
  const cuts = cutTotals(video.applied?.cut).on;
  const row = "flex items-start gap-2";
  return (
    <ul className="flex flex-col gap-1.5 text-xs">
      <li className={row}>
        <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
        <span><Plural value={cuts} one="# cut applied" other="# cuts applied" /></span>
      </li>
      <li className={`${row} font-medium`}>
        <Spinner className="mt-0.5 size-3.5 shrink-0 text-info" />
        <span><Trans>Writing the video and its audio</Trans></span>
      </li>
      <li className={`${row} text-muted-foreground`}>
        <Circle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span><Trans>Saved beside your recording</Trans></span>
      </li>
    </ul>
  );
}

/**
 * The applied cut in three figures: how long it is now, how many cuts went
 * in, and how much of what Duct proposed the person kept. One card, because
 * three boxes side by side in a narrow column are mostly border.
 */
export function CutStats({ video }) {
  const applied = video.applied;
  if (!applied) return null;
  const cuts = cutTotals(applied.cut).on;
  const kept = proposalsKept(applied.cut);
  const source = clock(video.probe?.seconds);
  return (
    <Card size="sm" className="grid grid-cols-3 gap-2 text-center">
      <Stat value={clock(applied.compiled.seconds.cut)} label={<Trans>from {source}</Trans>} />
      <Stat value={cuts} label={<Plural value={cuts} one="cut applied" other="cuts applied" />} />
      {kept != null && <Stat value={`${kept}%`} label={<Trans>of Duct's cuts kept</Trans>} />}
    </Card>
  );
}

/**
 * The render: start it, watch it, or see where the file is.
 *
 * @param video      The video, with a list applied.
 * @param phase, progress, startedAt  From `useEditorVideo`.
 * @param canRender  False where there is no editor (a browser).
 */
export function RenderCard({ video, phase, progress, startedAt, canRender, onRender, onCancel }) {
  const current = renderIsCurrent(video);
  if (phase === EditorPhase.RENDERING) {
    return (
      <JobProgress phase={phase} progress={progress} startedAt={startedAt} onCancel={onCancel}>
        <RenderSteps video={video} />
      </JobProgress>
    );
  }
  return (
    <Card size="sm">
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold"><Trans>The edited video</Trans></p>
        {current && <Badge variant="success"><Trans>Rendered</Trans></Badge>}
      </div>
      {current ? (
        <>
          <p className="font-mono text-xs [overflow-wrap:anywhere]">{video.folder?.name}/{video.render.out}</p>
          <p className="text-xs text-muted-foreground">
            <Trans>{clock(video.render.seconds)} long, saved beside your recording. The original is untouched.</Trans>
          </p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {video.render?.out ? (
            <Trans>The cut list changed since the last render. Render again to get a file that matches it.</Trans>
          ) : (
            <Trans>Rendered on this computer and saved beside your recording. The original is untouched.</Trans>
          )}
        </p>
      )}
      {canRender && (
        <div>
          <Button size="sm" variant={current ? "outline" : "default"} disabled={Boolean(phase)} onClick={onRender}>
            <Film aria-hidden="true" /> {video.render?.out ? <Trans>Render again</Trans> : <Trans>Render</Trans>}
          </Button>
        </div>
      )}
    </Card>
  );
}

const toForm = (kit) => ({
  title: kit?.titles?.[0] || "",
  others: (kit?.titles || []).slice(1),
  description: kit?.description || "",
  tags: (kit?.tags || []).join(", "),
});

const toKit = (form) => ({
  titles: [form.title, ...form.others].map((s) => s.trim()).filter(Boolean),
  description: form.description,
  tags: form.tags.split(",").map((s) => s.trim()).filter(Boolean),
});

/**
 * The publishing kit.
 *
 * @param video    The video, with a list applied.
 * @param writing  While the model is writing it.
 * @param onWrite  Asks for a kit (again); replaces what is there.
 * @param onSave   (kit) => void, when a field is left changed.
 */
export function KitPanel({ video, writing, disabled, onWrite, onSave }) {
  const { t } = useLingui();
  const [form, setForm] = useState(() => toForm(video.kit));
  // Reset only when the kit itself changed, not each time the video is read
  // again (a render finishing would otherwise wipe a sentence being typed).
  const stored = JSON.stringify(video.kit || null);
  useEffect(() => {
    setForm(toForm(JSON.parse(stored)));
  }, [stored]);

  const chapters = video.applied?.compiled?.chapters || [];
  const withChapters = chapters.length ? `${form.description}\n\n${chapters.join("\n")}` : form.description;
  const set = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  const save = (next = form) => {
    if (JSON.stringify(toKit(next)) !== JSON.stringify(toKit(toForm(video.kit)))) onSave(toKit(next));
  };
  const promote = (other) => {
    const next = { ...form, title: other, others: [form.title, ...form.others.filter((o) => o !== other)].filter(Boolean) };
    setForm(next);
    save(next);
  };

  if (!video.kit) {
    return (
      <Card size="sm">
        <p className="font-semibold"><Trans>Publishing kit</Trans></p>
        <p className="text-xs text-muted-foreground">
          <Trans>Three titles, a description and tags, written from what is still said after the cuts. One call on your own model key.</Trans>
        </p>
        <div>
          <Button size="sm" variant="outline" disabled={disabled || writing} onClick={onWrite}>
            {writing ? <Spinner /> : <PenLine aria-hidden="true" />} <Trans>Write the kit</Trans>
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card size="sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-semibold"><Trans>Publishing kit</Trans></p>
          <p className="text-xs text-muted-foreground"><Trans>Written by Duct from the cut. Edit anything.</Trans></p>
        </div>
        <Button size="sm" variant="ghost" disabled={disabled || writing} onClick={onWrite}>
          {writing ? <Spinner /> : <RotateCw aria-hidden="true" />} <Trans>Write again</Trans>
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="kit-title"><Trans>Title</Trans></Label>
          <CopyButton text={form.title} label={<Trans>Copy</Trans>} />
        </div>
        <Input id="kit-title" value={form.title} onChange={set("title")} onBlur={() => save()} disabled={disabled} />
        {form.others.length > 0 && (
          <div className="flex flex-col items-start gap-1">
            <p className="text-xs text-muted-foreground"><Trans>Or use</Trans></p>
            {form.others.map((other) => (
              <Button key={other} type="button" size="sm" variant="ghost" className="h-auto justify-start py-1 text-left whitespace-normal" disabled={disabled} onClick={() => promote(other)}>
                {other}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="kit-description"><Trans>Description</Trans></Label>
          <CopyButton text={withChapters} label={chapters.length ? <Trans>Copy with chapters</Trans> : <Trans>Copy</Trans>} />
        </div>
        <Textarea id="kit-description" rows={7} value={form.description} onChange={set("description")} onBlur={() => save()} disabled={disabled} />
      </div>

      {chapters.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium"><Trans>Chapters</Trans></p>
          <ul className="flex flex-col gap-0.5 text-sm tabular-nums">
            {chapters.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p className="flex items-start gap-1.5 text-xs text-success">
            <Check className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <Trans>Timed on the cut video. They go under the description when you copy it.</Trans>
          </p>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="kit-tags"><Trans>Tags</Trans></Label>
          <CopyButton text={form.tags} label={<Trans>Copy</Trans>} />
        </div>
        <Input id="kit-tags" value={form.tags} onChange={set("tags")} onBlur={() => save()} disabled={disabled} aria-describedby="kit-tags-help" />
        <p id="kit-tags-help" className="text-xs text-muted-foreground">{t`Separated by commas.`}</p>
      </div>
    </Card>
  );
}
