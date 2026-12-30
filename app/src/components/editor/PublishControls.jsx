"use client";

// Sending the finished video out: who can see it, and one button.
//
// It sits under the video's picture and title, so it repeats neither. The
// file goes from this computer to a scheduler the person connected, which
// posts it; Duct's servers never hold it. So this offers only the accounts
// whose scheduler can carry a video this long, and it names that scheduler
// from what the backend says: no scheduler is written into the page.
//
// Publishing is the person's click and nothing else starts it. The
// description, the chapters and the tags go out as the kit beside it has
// them, and the thumbnail is the frame picked here (the tab's picture shows
// it). The render's caption file goes too, where the account's scheduler
// passes one on, so viewers can switch captions on; the one thing asked is
// the language it is in, because nothing here knows what was spoken. What
// became of it stays here: where it went, who can see it, whether captions
// went, how many have watched, and the scheduler's own words if it said no.

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { ExternalLink, TriangleAlert } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { EditorPhase } from "@/hooks/useEditorVideo";
import { captionLanguages, languageName, rememberLanguage, startingLanguage } from "@/lib/captionLanguage";
import { UNVERIFIED_SECONDS, VERIFIED_THUMBNAIL, captionFileOn, clock, destinationProblem, publishCard, renderIsCurrent, thumbnailBody } from "@/lib/editor";
import { PublishState } from "@/lib/editorEnums";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PlatformGlyph } from "@/components/content/platformGlyphs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import JobProgress from "./JobProgress";
import LevelPicker from "./LevelPicker";
import { ACCOUNTS_HREF, PUBLISH_STATE_LABEL, VISIBILITIES } from "./copy";

const BADGE = { [PublishState.PUBLISHED]: "success", [PublishState.PUBLISHING]: "info", [PublishState.FAILED]: "warning" };
// A state the person is shown as a record. `uploading` with no job running is
// a send that was stopped: there is nothing to show for it but the button.
const RECORDED = [PublishState.PUBLISHED, PublishState.PUBLISHING, PublishState.FAILED];

/** An account by the name its owner knows it by. */
const handle = (d) => d.username || d.platform_label;

/** What became of the file: up, going up, or refused in the scheduler's words. */
function Record({ publish, canAgain, onAgain }) {
  const { i18n } = useLingui();
  const platform = publish.platform_label;
  const scheduler = publish.publisher_label;
  const reason = publish.reason;
  const visibility = VISIBILITIES.find((v) => v.value === publish.visibility);
  const link = publish.state === PublishState.PUBLISHED && publish.url;
  const again = canAgain && publish.state !== PublishState.PUBLISHING;
  // What the scheduler last reported; absent while it has not, never shown as zero.
  const views = publish.state === PublishState.PUBLISHED && Number.isFinite(publish.views) ? publish.views : null;
  const read = relativeTime(publish.views_read_at, { locale: i18n.locale });
  // The language of the caption file that went with it; nothing where none did.
  const captions = publish.captions && publish.state !== PublishState.FAILED ? languageName(publish.captions, i18n.locale) : null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        <Badge variant={BADGE[publish.state]}>{i18n._(PUBLISH_STATE_LABEL[publish.state])}</Badge>
        <span className="flex min-w-0 items-center gap-1.5">
          <PlatformGlyph platform={publish.platform} className="size-4 shrink-0" />
          <span className="truncate">{handle(publish)}</span>
        </span>
        {visibility && publish.state !== PublishState.FAILED && <span className="text-muted-foreground">{i18n._(visibility.label)}</span>}
        {captions && <span className="text-muted-foreground"><Trans>Captions: {captions}</Trans></span>}
        {views !== null && (
          <span className="tabular-nums">
            <Plural value={views} one="# view" other="# views" />
            {read && <span className="text-xs text-muted-foreground"> · <Trans>checked {read}</Trans></span>}
          </span>
        )}
      </div>
      {publish.state === PublishState.PUBLISHING && (
        <p className="text-xs text-muted-foreground"><Trans>{platform} is taking it in. This page checks by itself.</Trans></p>
      )}
      {publish.state === PublishState.FAILED && (
        <div className="flex items-start gap-2 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <p className="min-w-0 [overflow-wrap:anywhere]">
            {reason ? <Trans>{scheduler} said: {reason}</Trans> : <Trans>{scheduler} could not publish it.</Trans>}
          </p>
        </div>
      )}
      {(link || again) && (
        <div className="flex flex-wrap gap-2">
          {link && (
            <Button asChild>
              <a href={link} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden="true" /> <Trans>Open on {platform}</Trans>
              </a>
            </Button>
          )}
          {again && (
            <Button variant={publish.state === PublishState.FAILED ? "default" : "ghost"} onClick={onAgain}>
              {publish.state === PublishState.FAILED ? <Trans>Try again</Trans> : <Trans>Publish again</Trans>}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The frames the thumbnail can be: the one the tab's picture shows first,
 * then moments across the video. One is always picked; a frame still on its
 * way is a placeholder at its final size.
 */
function ThumbnailPicker({ stills, picked, onPick, platform, verifiedOnly, disabled }) {
  const { t } = useLingui();
  const label = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <p id={label} className="text-xs text-muted-foreground"><Trans>Thumbnail</Trans></p>
      <div role="radiogroup" aria-labelledby={label} className="grid grid-cols-3 gap-2 @md:grid-cols-6">
        {stills.map((still, n) => {
          const at = clock(still.sec);
          const chosen = n === picked;
          return (
            <button
              key={still.sec}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-label={t`Frame at ${at}`}
              title={at}
              disabled={disabled || !still.image}
              onClick={() => onPick(n)}
              className={cn(
                "relative aspect-video overflow-hidden rounded-md border bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default",
                chosen && still.image && "ring-2 ring-brand ring-offset-2 ring-offset-background",
              )}
            >
              {still.image ? (
                // A data: URL from the helper, drawn as it is: no optimiser has anything to fetch.
                <img src={still.image} alt="" className="absolute inset-0 size-full object-contain" />
              ) : (
                <Skeleton className="absolute inset-0 rounded-none" />
              )}
            </button>
          );
        })}
      </div>
      {verifiedOnly && (
        <p className="text-xs text-muted-foreground"><Trans>{platform} shows it only on a channel that has verified a phone number.</Trans></p>
      )}
    </div>
  );
}

/**
 * The language the caption file is in. One is always picked (`startingLanguage`), so a person who
 * records in the language they read Duct in never touches it.
 */
function CaptionLanguage({ value, onChange, disabled }) {
  const { i18n } = useLingui();
  const label = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <p id={label} className="text-xs text-muted-foreground"><Trans>Captions are in</Trans></p>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-labelledby={label} className="w-full @md:w-72"><SelectValue /></SelectTrigger>
        <SelectContent>
          {captionLanguages(i18n.locale).map(({ code, name }) => <SelectItem key={code} value={code}>{name}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Nothing can take the file yet: one line on why, and the one thing to do about it. */
function NoOutlet({ outlets, onLoad }) {
  const { i18n } = useLingui();
  const carriers = new Intl.ListFormat(i18n.locale, { type: "disjunction" }).format(outlets.carriers || []);
  let says;
  let action;
  if (outlets.failed) {
    says = <Trans>Duct could not check where this video can go.</Trans>;
    action = <Button variant="outline" onClick={onLoad}><Trans>Check again</Trans></Button>;
  } else if (!outlets.connected?.length) {
    says = carriers ? <Trans>To publish from here, connect {carriers}.</Trans> : <Trans>To publish from here, connect a scheduler.</Trans>;
    action = <Button asChild variant="outline"><Link href={ACCOUNTS_HREF}><Trans>Connect a scheduler</Trans></Link></Button>;
  } else {
    says = carriers ? <Trans>No linked account can take a long video. Link a channel through {carriers}.</Trans> : <Trans>No linked account can take a long video.</Trans>;
    action = <Button asChild variant="outline"><Link href={ACCOUNTS_HREF}><Trans>Open accounts</Trans></Link></Button>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{says}</p>
      <div>{action}</div>
    </div>
  );
}

/**
 * @param video       The video; shown once its render is current, or a publish is on record.
 * @param outlets     `{ destinations, carriers, connected, failed? }` from `useEditorVideo`, null until asked.
 * @param stills      Frames the thumbnail can be (`useVideoStills`), null where there are none.
 * @param stillAt     Which of `stills` is picked; `onStill(n)` picks another.
 * @param phase, progress, startedAt  From `useEditorVideo`.
 * @param canPublish  Whether this window can send the file: the desktop app, helper ready.
 * @param canUpload   Whether the helper here has the upload job (an older desktop app does not).
 * @param quiet       Another step comes first (the kit is not written), so the button is not the filled one.
 * @param disabled    While another step runs.
 * @param onLoad      Asks where the video can go.
 * @param onPublish   ({ account, visibility, thumbnail, captions }) => void: the person's click. `captions` is the
 *                    language picked for the render's caption file, null where no file goes.
 * @param onCancel    Stops the send.
 */
export default function PublishControls({ video, outlets, stills = null, stillAt = 0, onStill, phase, progress, startedAt, canPublish, canUpload, quiet, disabled, onLoad, onPublish, onCancel }) {
  const { t, i18n } = useLingui();
  const [again, setAgain] = useState(false);
  const [picked, setPicked] = useState("");
  const [visibility, setVisibility] = useState("private");
  const [language, setLanguage] = useState(() => startingLanguage(i18n.locale));
  const rendered = renderIsCurrent(video);
  const out = video.render?.out;

  // Asked when there is a file to send, and again when that file changes.
  useEffect(() => {
    if (rendered) onLoad?.();
  }, [rendered, out, onLoad]);

  const publish = video.publish;
  const sending = phase === EditorPhase.UPLOADING || phase === EditorPhase.PUBLISHING;
  if (sending) {
    return <JobProgress phase={phase} progress={progress} startedAt={startedAt} onCancel={phase === EditorPhase.UPLOADING ? onCancel : undefined} />;
  }
  const recorded = publish && RECORDED.includes(publish.state);
  // A record of an older cut stays on screen until the person publishes this one.
  if (recorded && !(again && rendered)) {
    return <Record publish={publish} canAgain={canPublish && canUpload && rendered} onAgain={() => setAgain(true)} />;
  }
  if (!rendered || !canPublish) return null;

  if (!canUpload) {
    return <p className="text-sm text-muted-foreground"><Trans>Update Duct for desktop to publish from here.</Trans></p>;
  }
  if (!outlets) return <SkeletonText lines={2} />;
  const destinations = outlets.destinations || [];
  if (!destinations.length) return <NoOutlet outlets={outlets} onLoad={onLoad} />;

  const destination = destinations.find((d) => d.link_id === picked) || destinations[0];
  const platform = destination.platform_label;
  const scheduler = destination.publisher_label;
  const account = handle(destination);
  const tooLong = destinationProblem(video, destination) === "too_long";
  const long = (Number(video.render?.seconds) || 0) > (UNVERIFIED_SECONDS[destination.platform] ?? Infinity);
  const limit = clock(destination.max_seconds);
  const length = clock(video.render?.seconds);
  // Only an account whose scheduler sets a thumbnail is offered one; elsewhere the platform picks a frame.
  const offered = destination.thumbnail && stills?.length > 0 ? stills : null;
  // The caption file goes only where this render wrote one and the account's scheduler passes it on.
  const captioned = Boolean(destination.captions && captionFileOn(video.render));
  // Once this cut is on its way, this goes back to showing the record.
  const send = () => {
    setAgain(false);
    if (captioned) rememberLanguage(language);
    onPublish({ account: destination.link_id, visibility, thumbnail: thumbnailBody(offered?.[stillAt]?.image), captions: captioned ? language : null });
  };

  return (
    <div className="flex flex-col gap-3">
      {destinations.length > 1 && (
        <Select value={destination.link_id} onValueChange={setPicked} disabled={disabled}>
          <SelectTrigger aria-label={t`Where it goes`} className="w-full @md:w-72"><SelectValue /></SelectTrigger>
          <SelectContent>
            {destinations.map((d) => <SelectItem key={d.link_id} value={d.link_id}>{d.platform_label} · {handle(d)}</SelectItem>)}
          </SelectContent>
        </Select>
      )}

      {offered && (
        <ThumbnailPicker
          stills={offered}
          picked={stillAt}
          onPick={onStill}
          platform={platform}
          verifiedOnly={VERIFIED_THUMBNAIL.includes(destination.platform)}
          disabled={disabled}
        />
      )}

      {captioned && <CaptionLanguage value={language} onChange={setLanguage} disabled={disabled} />}

      <LevelPicker value={visibility} onChange={setVisibility} options={VISIBILITIES} label={t`Who can see it`} disabled={disabled} />

      {tooLong && (
        <p className="flex items-start gap-2 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span><Trans>This video is {length} long. {scheduler} carries up to {limit} to {platform}.</Trans></span>
        </p>
      )}
      {!tooLong && long && (
        <p className="text-xs text-muted-foreground">
          <Trans>Over 15 minutes: {platform} takes it only from a channel that has verified a phone number.</Trans>
        </p>
      )}

      <div>
        <Button variant={quiet ? "outline" : "default"} disabled={disabled || tooLong || !publishCard(video).title} onClick={send}>
          <PlatformGlyph platform={destination.platform} className="size-4" /> <Trans>Publish to {platform}</Trans>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        <Trans>To {account} from this computer, through {scheduler}. Duct never holds the file.</Trans>
      </p>
    </div>
  );
}
