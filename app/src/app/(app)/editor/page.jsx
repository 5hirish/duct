"use client";

// Editor Studio (#599): the active project's videos, and New video. A video
// here is a recording on this computer with a cut list a person approves;
// the list lives in the backend, the recording never does.
//
// A recording that lands in a watched folder while the person is away (any
// recorder, a phone, a camera's card) is offered the moment they come back.
// Where the desktop app can record (#701), Record starts one here, and the
// saved recording is one press from its cuts.
//
// Where there is no editor (a browser, or a desktop app from before it) the
// page says what the desktop app does and still lists the project's videos,
// read-only: the words and the cut list are the backend's, so they can be
// read anywhere.

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Circle, Plus, Square } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import EditorDesktopHero from "@/components/editor/EditorDesktopHero";
import EditorProblemNotice from "@/components/editor/EditorProblemNotice";
import FirstVideo from "@/components/editor/FirstVideo";
import NewTakeNotice from "@/components/editor/NewTakeNotice";
import RecordingDrop from "@/components/editor/RecordingDrop";
import NewVideoDialog, { probeRecording } from "@/components/editor/NewVideoDialog";
import RecordDialog from "@/components/editor/RecordDialog";
import RecordingShelf, { SHELF_TILES } from "@/components/editor/RecordingShelf";
import VideoCard from "@/components/editor/VideoCard";
import VideoHero from "@/components/editor/VideoHero";
import { HELPER_SAYS } from "@/components/editor/copy";
import LoadError from "@/components/LoadError";
import { BarButton } from "@/components/ui/app-bar";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Page, PageHeader, Section } from "@/components/ui/page";
import { SkeletonList } from "@/components/ui/skeleton";
import { useAddRecording } from "@/hooks/useAddRecording";
import { EditorProblem } from "@/hooks/useEditorVideo";
import { useFolderGrants } from "@/hooks/useFolderGrants";
import { recordingsHome } from "@/lib/folders";
import { glanceId, useRecordingGlances } from "@/hooks/useRecordingGlances";
import { useRecorder } from "@/hooks/useRecorder";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "@/lib/analytics";
import { clock, newTake, notEditedYet, probeBody, titleFromPath, waitingVideo } from "@/lib/editor";
import { addVideo, deleteVideo, listVideos } from "@/lib/editorApi";
import { CutLevel } from "@/lib/editorEnums";
import { HelperState, JobError, helperState, listRecordings } from "@/lib/editorShell";
import { getActiveProjectId, getProjectById } from "@/lib/projects";
import { RecordPhase, recorderSupported, shellRecorder } from "@/lib/recorder";
import { isDesktopShell } from "@/lib/shell";

// The folders a shelf reads: the ones this project's videos came from, the
// most recent first. More than a couple and opening the page walks a disk.
const SHELF_FOLDERS = 2;
// How many videos get a picture: with the shelf's tiles, two jobs for the helper.
const GLANCED_VIDEOS = 20;
const NO_PICTURE = Object.freeze({ image: null });

// When the person last looked at this project's recordings: a take written
// after it is new. Kept per project on this computer, where the files are.
const SEEN_KEY = "duct:editor-seen:";

function seenSince(projectId) {
  try {
    const at = Number(window.localStorage.getItem(SEEN_KEY + projectId));
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

function markSeen(projectId, at) {
  try {
    window.localStorage.setItem(SEEN_KEY + projectId, String(at));
  } catch {
    /* storage unavailable: a take is offered again next time, which is harmless */
  }
}

/**
 * The recordings in this project's folders that are not a video yet, as
 * `[{ grant, path, modified?, recorded? }]`, newest first where the shell gives a date.
 * Empty until the shell has answered, and where it cannot (a folder since
 * revoked): the shelf is a shortcut, never the only way in, so a folder that
 * does not answer is left out without a word.
 *
 * A project with no video yet reads the folder attached most recently, so the
 * first take can be offered too. `tick` reads the folders again.
 */
function useNotEditedYet(rows, grants, enabled, tick = 0) {
  const [found, setFound] = useState([]);
  // The folders as a string, so a list read again with the same videos asks nothing.
  const wanted = useMemo(() => {
    if (!enabled || !rows || !grants?.length) return "";
    const usable = grants.filter((g) => g.available).map((g) => g.grant_id);
    const ids = rows.length ? [...new Set(rows.map((row) => row.folder?.grant_id))] : usable.slice(0, 1);
    return ids.filter((id) => usable.includes(id)).slice(0, SHELF_FOLDERS).join(",");
  }, [enabled, rows, grants]);
  const taken = useMemo(() => (rows || []).map((row) => `${row.folder?.grant_id}/${row.path}`).join("\n"), [rows]);

  useEffect(() => {
    if (!wanted) {
      setFound([]);
      return undefined;
    }
    let alive = true;
    Promise.all(
      wanted.split(",").map(async (grantId) => {
        const grant = grants.find((g) => g.grant_id === grantId);
        const { files, stats = {}, recorded = [] } = await listRecordings(grantId).catch(() => ({ files: [] }));
        return notEditedYet(files, rows, grantId, stats).map((path) => ({ grant, path, modified: stats[path]?.modified, recorded: recorded.includes(path) }));
      }),
    ).then((lists) => alive && setFound(lists.flat().sort((a, b) => (b.modified || 0) - (a.modified || 0))));
    return () => {
      alive = false;
    };
    // `taken` stands for `rows` and `wanted` for `grants`: both are new arrays on every read.
  }, [wanted, taken, tick]);

  return found;
}

// The recorder's two marks, filled: a bar button draws its icon as given.
const StopMark = (props) => <Square className="fill-current" {...props} />;
const RecordMark = (props) => <Circle className="fill-current text-destructive" {...props} />;

export default function EditorPage() {
  const { i18n, t } = useLingui();
  const router = useRouter();
  const folders = useFolderGrants();
  const { confirm, dialog } = useConfirm();
  const [projectId, setProjectId] = useState(null);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [helper, setHelper] = useState(null);
  const [adding, setAdding] = useState(false);
  const [measuring, setMeasuring] = useState(null);
  const [shelfProblem, setShelfProblem] = useState(null);
  // A take written after this is new; null until the page knows the project.
  const [since, setSince] = useState(null);
  const [tick, setTick] = useState(0);
  // The shell's recorder, where this desktop app has one; null everywhere else.
  const [recorder, setRecorder] = useState(null);
  const [recordOpen, setRecordOpen] = useState(false);
  // The grant of this project's own recordings folder, once Record has asked for it.
  const [home, setHome] = useState(null);
  const recording = useRecorder(recorder);

  // One recording from anywhere: New video opens with it picked, so how hard to
  // cut is still the person's to say.
  const [chosen, setChosen] = useState(null);
  const adder = useAddRecording({
    project: getProjectById(projectId)?.name,
    onAdded: async (added) => {
      await folders.refresh();
      setChosen(added);
      setRecordOpen(false);
      setAdding(true);
    },
  });

  const load = useCallback(async (id) => {
    try {
      setRows(await listVideos(id));
      setError("");
    } catch (e) {
      setError(e?.message || "");
    }
  }, []);

  useEffect(() => {
    const id = getActiveProjectId();
    setProjectId(id);
    if (id) {
      // The first visit has nothing new by definition; every later one offers what landed since.
      const now = Date.now();
      setSince(seenSince(id) ?? now);
      markSeen(id, now);
    }
    if (id) load(id);
    else setRows([]);
    helperState().then((state) => {
      setHelper(state);
      // A link to "/editor#new" opens the dialog, where there is an editor to open it for.
      if (state === HelperState.READY && window.location.hash === "#new") setAdding(true);
    });
    recorderSupported().then((can) => {
      if (!can) return;
      setRecorder(shellRecorder());
    });
  }, [load]);

  async function remove(video) {
    const ok = await confirm({
      title: t`Remove this video from the editor?`,
      description: t`Its transcript and cut list are deleted. The recording and anything rendered stay in your folder.`,
      action: t`Remove`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteVideo(video.id);
      setRows((prev) => prev.filter((r) => r.id !== video.id));
    } catch (e) {
      setError(e?.message || "");
    }
  }

  const ready = helper === HelperState.READY;
  const noEditor = helper === HelperState.NO_DESKTOP;
  const count = Array.isArray(rows) ? rows.length : 0;
  // In a browser the screen's hero is the desktop app; the cuts wait there.
  const waiting = noEditor ? null : waitingVideo(rows);
  const shelf = useNotEditedYet(rows, folders?.grants, ready, tick);
  const take = newTake(shelf, since);
  // The take the card offers is not offered twice.
  const recordings = take ? shelf.filter((r) => r !== take) : shelf;
  const others = (rows || []).filter((video) => video.id !== waiting?.id);
  // One look for everything the page shows: the shelf's tiles, then the videos.
  const looked = useMemo(
    () => [
      ...(take ? [{ grantId: take.grant.grant_id, path: take.path, modified: take.modified }] : []),
      ...recordings.slice(0, SHELF_TILES).map((r) => ({ grantId: r.grant.grant_id, path: r.path, modified: r.modified })),
      ...(rows || []).slice(0, GLANCED_VIDEOS).map((video) => ({ grantId: video.folder?.grant_id, path: video.path })),
    ],
    [take, recordings, rows],
  );
  const glances = useRecordingGlances(looked, { enabled: ready });
  const thumbs = Boolean(glances);
  // Nothing yet while a video is looked at. One far down a long list is not
  // looked at, and keeps the box with its icon so the rows stay in line.
  const glanceOf = (video) => {
    const grantId = video.folder?.grant_id;
    return glances?.[glanceId(grantId, video.path)] || (grantId && (rows || []).indexOf(video) < GLANCED_VIDEOS ? undefined : NO_PICTURE);
  };
  const list = others.length > 0 && (
    <div className="flex flex-col gap-3">
      {others.map((video) => <VideoCard key={video.id} video={video} thumb={thumbs} glance={glanceOf(video)} onDelete={() => remove(video)} />)}
    </div>
  );

  // The person comes back from recording: read the folders again when this
  // window is in front, not on a timer.
  useEffect(() => {
    if (!ready) return undefined;
    const again = () => {
      if (document.visibilityState !== "hidden") setTick((n) => n + 1);
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [ready]);

  // Recordings made here go where this project's last video came from, else
  // into the project's own folder, else (a shell that cannot make one) into
  // the folder attached most recently.
  const recordTo = useMemo(() => {
    const usable = (folders?.grants || []).filter((g) => g.available);
    const granted = (id) => id && usable.find((g) => g.grant_id === id);
    return granted(rows?.[0]?.folder?.grant_id) || granted(home) || usable[0] || null;
  }, [folders?.grants, rows, home]);
  const recordingNow = recording.phase === RecordPhase.RECORDING || recording.phase === RecordPhase.SAVING;

  // Stopped, from here or the bar on the Mac: the dialog says where it went.
  // It is not offered again as a new take, and the shelf reads the folder.
  const ended = recording.phase === RecordPhase.SAVED || recording.phase === RecordPhase.FAILED;
  useEffect(() => {
    if (!ended) return;
    setRecordOpen(true);
    if (recording.phase === RecordPhase.SAVED && projectId) {
      const at = Math.max(Date.now(), Number(recording.file?.modified) || 0);
      setSince(at);
      markSeen(projectId, at);
      setTick((n) => n + 1);
    }
    // Once per ending: the phase is what changes.
  }, [ended]);

  // Counted once a take, however often the page is drawn.
  const offered = useRef("");
  const takeKey = take ? `${take.grant.grant_id}/${take.path}/${take.modified}` : "";
  useEffect(() => {
    if (!takeKey || offered.current === takeKey) return;
    offered.current = takeKey;
    trackEvent(AnalyticsEvent.EditorNewTake, { [AnalyticsParam.Method]: "offered" });
  }, [takeKey]);

  // Not this one: it stays on the shelf, and the next take is offered.
  function passOver(seen) {
    setSince(seen.modified);
    if (projectId) markSeen(projectId, Math.max(seen.modified, seenSince(projectId) || 0));
  }

  // Edit on the shelf: measure the recording, then open it at the usual level.
  // False when it could not be opened; the shelf says why.
  async function edit(file) {
    const key = `${file.grant.grant_id}/${file.path}`;
    if (measuring || !projectId) return false;
    setMeasuring(key);
    setShelfProblem(null);
    try {
      const measured = await probeRecording(file.grant.grant_id, file.path);
      const video = await addVideo({
        projectId,
        title: titleFromPath(file.path),
        folder: file.grant,
        path: file.path,
        probe: probeBody(measured),
      });
      if (file === take) trackEvent(AnalyticsEvent.EditorNewTake, { [AnalyticsParam.Method]: "opened" });
      router.push(`/editor/${video.id}?start=${CutLevel.MEDIUM}`);
      return true;
    } catch (e) {
      setShelfProblem(e instanceof JobError ? { step: "probe", code: e.code } : { step: "probe", code: "save_failed", message: e?.message || "" });
      setMeasuring(null);
      return false;
    }
  }

  // Edit in Editor Studio on a recording made here. If it cannot be opened,
  // the dialog steps aside so the shelf's reason is what the person sees.
  async function editRecorded({ grantId, path, modified }) {
    const grant = (folders?.grants || []).find((g) => g.grant_id === grantId) || recordTo;
    if (!grant) return;
    if (!(await edit({ grant, path, modified }))) {
      setRecordOpen(false);
      recording.reset();
    }
  }

  // Record, wherever it is offered; undefined where this desktop app has no recorder.
  const record = recorder && !recordingNow ? openRecord : undefined;
  // Nothing made and nothing found: the page is the two ways in, so the header does not repeat them.
  const first = ready && rows !== null && count === 0 && recordings.length === 0 && !take;

  async function openRecord() {
    setAdding(false);
    // Made the first time Record is pressed, not by looking at the page, and
    // before the dialog opens, so it never asks for a folder it does not need.
    if (!home && !rows?.[0]?.folder) {
      const own = await recordingsHome(getProjectById(projectId)?.name || "");
      if (own) {
        await folders.refresh();
        setHome(own.grant_id);
      }
    }
    setRecordOpen(true);
  }

  // A link to "/editor#record", once the page knows the project's videos.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !record || rows === null || !projectId || window.location.hash !== "#record") return;
    asked.current = true;
    openRecord();
  }, [record, rows, projectId]);

  // The first folder: chosen in the system's own dialog, then its recordings to pick from.
  async function addRecordings() {
    if ((folders?.grants || []).some((g) => g.available) || (await folders.add())) setAdding(true);
  }

  // Not while one is being opened, or recorded: the page is about to change under the drop.
  const droppable = ready && adder.canDrop && Boolean(projectId) && !recordingNow && !measuring;

  const cuts = waiting?.cuts?.on || 0;
  const videos = <Plural value={count} one="# video" other="# videos" />;

  return (
    <Page>
      <PageHeader
        title={t`Editor Studio`}
        // What waits leads the line of state; which video it is, the first card says.
        status={rows === null || count === 0 ? undefined : waiting ? <><Plural value={cuts} one="# cut is ready to review" other="# cuts are ready to review" /> · {videos}</> : videos}
        help={t`Pick a recording on this computer and Duct proposes what to cut: fillers, retakes, long pauses. You review the list on the transcript and apply it, then the edit is rendered beside the original. The recording never leaves your computer; its audio goes to the speech model and its words to your own model, on your keys.`}
        actions={ready && (!first || recordingNow) && (
          <>
            {recorder && (recordingNow ? (
              // The shell's bar on top of the Mac stops it too; this is the same stop.
              <BarButton icon={StopMark} variant="destructive" keep onClick={recording.stop} disabled={recording.phase === RecordPhase.SAVING}>
                <Trans>Stop</Trans> <span className="tabular-nums">{clock(recording.seconds)}</span>
              </BarButton>
            ) : (
              <BarButton icon={RecordMark} onClick={openRecord} disabled={!projectId}><Trans>Record</Trans></BarButton>
            ))}
            {/* The cuts that wait, or Stop, lead; New video steps back for them. */}
            <BarButton icon={Plus} primary={!waiting && !recordingNow} keep onClick={() => setAdding(true)} disabled={!projectId}>
              <Trans>New video</Trans>
            </BarButton>
          </>
        )}
      />
      {dialog}
      <RecordingDrop enabled={droppable} busy={adder.busy} onDrop={adder.drop} />
      <EditorProblemNotice problem={adder.failed && !adding ? { step: "add", code: EditorProblem.NOT_ADDED } : null} onRetry={adder.canChoose ? adder.choose : undefined} />
      {noEditor && <EditorDesktopHero outdated={isDesktopShell()} />}
      {helper && !ready && !noEditor && (
        <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm">
          {i18n._(HELPER_SAYS[helper] || HELPER_SAYS[HelperState.FAILED])}
        </p>
      )}
      {ready && (
        <NewTakeNotice
          take={take}
          glance={take ? glances?.[glanceId(take.grant.grant_id, take.path)] : undefined}
          adding={Boolean(measuring)}
          onEdit={edit}
          onDismiss={() => passOver(take)}
        />
      )}
      {error && <LoadError what={t`your videos`} detail={error} onRetry={() => { setError(""); if (projectId) load(projectId); }} />}

      {rows === null || helper === null ? (
        <SkeletonList rows={2} />
      ) : noEditor ? (
        count > 0 && (
          <Section title={t`Edited on your desktop`}>
            <div className="flex flex-col gap-3">
              {rows.map((video) => <VideoCard key={video.id} video={video} onDelete={() => remove(video)} />)}
            </div>
          </Section>
        )
      ) : count > 0 ? (
        <>
          {waiting && <VideoHero video={waiting} thumb={thumbs} glance={glanceOf(waiting)} />}
          {ready && (
            <RecordingShelf
              recordings={recordings}
              total={recordings.length}
              glances={glances}
              adding={measuring}
              problem={shelfProblem}
              onEdit={edit}
              onBrowse={() => setAdding(true)}
              onRecord={record}
              drop={droppable}
            />
          )}
          {list && (waiting || recordings.length > 0 ? <Section title={waiting ? t`Other videos` : t`Videos`}>{list}</Section> : list)}
        </>
      ) : ready && recordings.length > 0 ? (
        // No video yet, and the folder attached last has recordings in it.
        <RecordingShelf
          recordings={recordings}
          total={recordings.length}
          glances={glances}
          adding={measuring}
          problem={shelfProblem}
          onEdit={edit}
          onBrowse={() => setAdding(true)}
          onRecord={record}
          drop={droppable}
        />
      ) : (
        ready && (
          <FirstVideo
            onRecord={recorder ? openRecord : undefined}
            onAdd={addRecordings}
            onFile={adder.canChoose ? adder.choose : undefined}
            drop={adder.canDrop}
            disabled={!projectId || recordingNow || adder.busy}
          />
        )
      )}

      {ready && projectId && recorder && (
        <RecordDialog
          open={recordOpen}
          onOpenChange={setRecordOpen}
          recorder={recorder}
          recording={recording}
          folder={recordTo}
          onAttach={() => folders.add()}
          opening={Boolean(measuring)}
          onEdit={editRecorded}
        />
      )}
      {ready && projectId && (
        <NewVideoDialog
          open={adding}
          onOpenChange={(open) => {
            setAdding(open);
            if (!open) setChosen(null);
          }}
          chosen={chosen}
          adder={adder}
          projectId={projectId}
          folders={folders}
          onRecord={record}
          onCreated={(video, level) => router.push(`/editor/${video.id}?start=${level}`)}
        />
      )}
    </Page>
  );
}
