"use client";

// After Apply: the video as it will go out, and the words that go with it.
//
// The tab leads with a picture: a frame of the rendered file, taken on this
// computer, with the title under it, the way a platform shows a video. The
// description, the chapters and the tags are one quiet card beside it. The
// kit is written by one model call from the words that are left, so a title
// never promises a part that was cut; every field is the person's to change,
// and each has a Copy for a platform Duct cannot post to.
//
// Nothing here explains the screen. A sentence that is not about this video
// is a sentence the person reads instead of looking at it.

import { useEffect, useState } from "react";
import { Check, ChevronsUpDown, Copy, PenLine, RotateCw } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { captionFileOn, cutTotals } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import RecordingThumb from "./RecordingThumb";
import StepList from "./StepList";

/** Copies `text`. An icon alone, named by `label`: three of them sit on this tab. */
function CopyButton({ text, label }) {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const says = copied ? t`Copied` : label;
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      className="shrink-0 text-muted-foreground"
      disabled={!text}
      aria-label={says}
      title={says}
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
    </Button>
  );
}

/**
 * What a render is made of, as it goes: the list that was applied, the file
 * being written, and where it lands. Only steps this version runs.
 */
export function RenderSteps({ video }) {
  const cuts = cutTotals(video.applied?.cut).on;
  return (
    <StepList
      steps={[
        { key: "cuts", label: cuts ? <Plural value={cuts} one="# cut applied" other="# cuts applied" /> : <Trans>Long pauses shortened</Trans>, state: "done" },
        { key: "write", label: <Trans>Writing the video and its audio</Trans>, state: "now" },
        { key: "save", label: <Trans>Saved beside your recording</Trans>, state: "next" },
      ]}
    />
  );
}

/**
 * The video's picture and the file it is of.
 *
 * @param video      The video, with a list applied.
 * @param glance     A frame from `glanceRecordings`: undefined while the helper
 *                   looks, null where it cannot (a browser), so no box is drawn.
 * @param current    Whether the rendered file is of the applied list as it reads now (`renderIsCurrent`).
 * @param canRender  False where there is no editor.
 *
 * Under a current render sits the caption file that render wrote beside it, by name: it is the one
 * thing in the folder the person did not ask for, and what they add by hand on a platform Duct
 * cannot post to.
 */
export function VideoFrame({ video, glance, current, canRender, disabled, onRender }) {
  const out = video.render?.out;
  // Before a render the picture is the recording's, with the length the cut will have.
  const path = current ? out : video.path;
  const seconds = current ? video.render.seconds : video.applied?.compiled?.seconds?.cut;
  const srt = current ? captionFileOn(video.render) : null;
  const captionFile = srt?.split("/").pop();
  // A browser has neither the picture nor the render: a file name alone says nothing there.
  if (glance === null && !canRender) return null;
  return (
    <figure className="flex flex-col gap-2">
      {glance !== null && <RecordingThumb path={path} glance={glance} seconds={seconds} className="rounded-xl" />}
      <figcaption className="flex flex-col gap-0.5 text-xs text-muted-foreground">
        <div className="flex min-h-6 items-center justify-between gap-3">
          {current ? (
            <span className="min-w-0 truncate font-mono" title={`${video.folder?.name}/${out}`}>{out.split("/").pop()}</span>
          ) : out ? (
            <span><Trans>The video changed since the last render.</Trans></span>
          ) : (
            <span><Trans>Not rendered yet. The file is saved beside your recording.</Trans></span>
          )}
          {canRender && current && (
            <Button size="xs" variant="ghost" className="shrink-0" disabled={disabled} onClick={onRender}>
              <RotateCw aria-hidden="true" /> <Trans>Render again</Trans>
            </Button>
          )}
        </div>
        {srt && (
          <p className="min-w-0 truncate" title={`${video.folder?.name}/${srt}`}>
            <Trans>Captions file: <span className="font-mono">{captionFile}</span></Trans>
          </p>
        )}
      </figcaption>
    </figure>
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
 * The kit as the person is editing it. One form for the tab: the title sits
 * under the picture and the rest in the card beside it.
 *
 * @param onSave  (kit) => void, when a field is left changed.
 */
export function useKitForm(video, onSave) {
  const [form, setForm] = useState(() => toForm(video.kit));
  // Reset only when the kit itself changed, not each time the video is read
  // again (a render finishing would otherwise wipe a sentence being typed).
  const stored = JSON.stringify(video.kit || null);
  useEffect(() => {
    setForm(toForm(JSON.parse(stored)));
  }, [stored]);

  const chapters = video.applied?.compiled?.chapters || [];
  const save = (next = form) => {
    if (JSON.stringify(toKit(next)) !== JSON.stringify(toKit(toForm(video.kit)))) onSave(toKit(next));
  };
  return {
    form,
    chapters,
    withChapters: chapters.length ? `${form.description}\n\n${chapters.join("\n")}` : form.description,
    set: (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value })),
    save,
    // Another of the kit's titles becomes the one that goes out.
    promote: (other) => {
      const next = { ...form, title: other, others: [form.title, ...form.others.filter((o) => o !== other)].filter(Boolean) };
      setForm(next);
      save(next);
    },
  };
}

/** The title that goes out, under the picture, with the kit's other titles one click away. */
export function VideoTitle({ video, kit, disabled }) {
  const { t } = useLingui();
  // Before a kit the page's own heading is the only title there is.
  if (!video.kit) return null;
  const { form } = kit;
  return (
    <div className="flex items-start gap-1">
      {/* Grows to show the whole title, the way it will be read; a title has no line breaks. */}
      <Textarea
        aria-label={t`Title`}
        rows={1}
        className="min-h-10 resize-none text-base! leading-snug font-semibold"
        value={form.title}
        onChange={(event) => kit.set("title")({ target: { value: event.target.value.replace(/\s*\n\s*/g, " ") } })}
        onBlur={() => kit.save()}
        disabled={disabled}
      />
      {form.others.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon-sm" variant="ghost" className="shrink-0 text-muted-foreground" disabled={disabled} aria-label={t`Other titles`} title={t`Other titles`}>
              <ChevronsUpDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-w-sm">
            {form.others.map((other) => (
              <DropdownMenuItem key={other} className="whitespace-normal" onSelect={() => kit.promote(other)}>{other}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <CopyButton text={form.title} label={t`Copy title`} />
    </div>
  );
}

/**
 * The words beside the video: its description, its chapters and its tags.
 *
 * @param kit      From `useKitForm`.
 * @param writing  While the model is writing it.
 * @param first    Writing the kit is the next step, so its button is the filled one.
 * @param onWrite  Asks for a kit (again); replaces what is there.
 */
export function KitDetails({ video, kit, writing, disabled, first, onWrite }) {
  const { t } = useLingui();
  if (!video.kit) {
    return (
      <Card size="sm">
        <p className="font-semibold"><Trans>Publishing kit</Trans></p>
        <p className="text-xs text-muted-foreground">
          <Trans>Three titles, a description and tags, written from what is still said after the cuts. One call on your own model key.</Trans>
        </p>
        <div>
          <Button size="sm" variant={first ? "default" : "outline"} disabled={disabled || writing} onClick={onWrite}>
            {writing ? <Spinner /> : <PenLine aria-hidden="true" />} <Trans>Write the kit</Trans>
          </Button>
        </div>
      </Card>
    );
  }

  const { form, chapters } = kit;
  return (
    <Card size="sm">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="kit-description"><Trans>Description</Trans></Label>
          <CopyButton text={kit.withChapters} label={chapters.length ? t`Copy description with chapters` : t`Copy description`} />
        </div>
        <Textarea id="kit-description" rows={8} value={form.description} onChange={kit.set("description")} onBlur={() => kit.save()} disabled={disabled} />
        {/* Straight under the description, because that is where they go when it is sent or copied. */}
        {chapters.length > 0 && (
          <div className="flex flex-col gap-0.5 px-3 pt-1 text-muted-foreground">
            <p className="text-xs"><Trans>Chapters</Trans></p>
            <ul className="flex flex-col gap-0.5 text-sm tabular-nums">
              {chapters.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="kit-tags"><Trans>Tags</Trans></Label>
          <CopyButton text={form.tags} label={t`Copy tags`} />
        </div>
        <Input id="kit-tags" value={form.tags} onChange={kit.set("tags")} onBlur={() => kit.save()} disabled={disabled} />
      </div>

      <div>
        <Button size="xs" variant="ghost" className="-ml-2 text-muted-foreground" disabled={disabled || writing} onClick={onWrite}>
          {writing ? <Spinner /> : <RotateCw aria-hidden="true" />} <Trans>Write again</Trans>
        </Button>
      </div>
    </Card>
  );
}
