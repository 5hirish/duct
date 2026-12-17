"use client";

/**
 * A Markdown document, edited where it is read: click and type. There is no
 * edit mode and no Save; it saves itself (hooks/useAutosave.js) and the page
 * looks the same before, during and after.
 *
 * The same page in both places a document is opened: beside its chat, where
 * picked words take a comment and Duct changes the document, and in
 * Documents, where `onAsk` starts a chat about it.
 *
 * `doc` is the newest stored version: `{ id, groupId, version, title,
 * content }`. One without an id yet (Duct just wrote it) can be read until it
 * has one. A newer version replaces what is on screen unless something typed
 * is waiting to be saved; then the person is asked.
 *
 * Until the editor has loaded, and for a document it cannot show without
 * losing some of it, the read view stands in its place.
 */

import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { MarkdownView, PAGE_PROSE } from "@/components/artifacts/ArtifactRenderer";
import { CARD_PX, PinCard, PinMark } from "@/components/artifacts/PinCard";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { SaveState, useAutosave } from "@/hooks/useAutosave";
import { listArtifactVersions, reviseArtifact } from "@/lib/artifactsApi";
import { stripFrontMatter } from "@/lib/brief";
import { rangeOf } from "@/lib/docText";
import { newThreadId, quoteOf } from "@/lib/pins";
import { cn } from "@/lib/utils";
import { DocToolsContext } from "./docToolsContext";

const DocEditorInner = lazy(() => import("./DocEditorInner"));

/** The read view's padding; the editor's own is the same, in spec-editor.css. */
const PAGE = "max-w-none px-6 pb-24 pt-8 @2xl:px-12";
/** The part of a document a comment is on, as the backend's pin names one. */
const TEXT_BLOCK = "text";
const HIGHLIGHT = "doc-comment";

const newestStored = async (id) => (await listArtifactVersions(id)).reduce((a, b) => (b.version > a.version ? b : a));

// Lexical throws during render on a document it cannot model. The read view
// takes over, with the text intact.
class Boundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFail();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function mark(range) {
  if (typeof CSS === "undefined" || !CSS.highlights) return;
  if (range) CSS.highlights.set(HIGHLIGHT, new Highlight(range));
  else CSS.highlights.delete(HIGHLIGHT);
}

export default function DocEditor({
  doc, projectId = "", onSaved, onState, onNewer, comments = null, onAsk, remember,
  revise = reviseArtifact, newest = newestStored,
}) {
  const { t } = useLingui();
  const root = useRef(null);
  const editor = useRef(null);
  // What is in the editor, and which document that is: another one, or a
  // newer version of this one, is a new editor.
  const [page, setPage] = useState({ n: 0, content: doc.content });
  const front = page.content.slice(0, page.content.length - stripFrontMatter(page.content).length);
  const body = page.content.slice(front.length);
  const text = useRef(body);
  const [cannot, setCannot] = useState(false);
  const [plain, setPlain] = useState(false);
  // The editor writes the document in its own Markdown as it opens, which is
  // not a change anybody made: typing counts from the first key or press.
  const touched = useRef(false);

  const save = useAutosave({ doc, revise, newest, onSaved });
  const { state, change, adopt, flush, keepMine, drop } = save;
  useEffect(() => { onState?.(state); }, [state, onState]);

  useEffect(() => {
    if (!adopt(doc)) return;
    touched.current = false;
    text.current = stripFrontMatter(doc.content);
    setCannot(false);
    setPlain(false);
    setPage((was) => ({ n: was.n + 1, content: doc.content }));
  }, [doc, adopt]);

  const typed = (next) => {
    text.current = next;
    if (touched.current) change(front + next);
  };

  // ---- comments ----------------------------------------------------------
  const [card, setCard] = useState(null); // { quote, range, picture } being written, or { thread }
  const [words, setWords] = useState("");
  const [marks, setMarks] = useState([]);
  const threads = comments?.threads;
  const measure = useCallback(() => {
    const el = root.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setMarks((threads || []).map((thread, i) => {
      const found = rangeOf(el, thread.pin.quote);
      return { thread, n: i + 1, top: found ? found.getBoundingClientRect().top - box.top + 12 : 24 + i * 36 };
    }));
  }, [threads]);
  useEffect(() => {
    if (!threads?.length) {
      setMarks([]);
      return undefined;
    }
    // Again whenever the page changes shape: typed in, resized, loaded.
    const watch = new ResizeObserver(measure);
    watch.observe(root.current);
    return () => watch.disconnect();
  }, [threads, measure, page.n]);
  useEffect(() => () => mark(null), []);

  const close = () => {
    setCard(null);
    setWords("");
    mark(null);
  };
  const writing = Boolean(card);
  useEffect(() => {
    if (!writing) return undefined;
    const key = (e) => { if (e.key === "Escape") close(); };
    const press = (e) => { if (!e.target.closest?.("[data-pin-ui]")) close(); };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", press);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", press);
    };
  }, [writing]);
  const openOn = (range, more) => {
    const box = root.current.getBoundingClientRect();
    const at = range.getBoundingClientRect();
    const width = Math.min(CARD_PX, box.width - 16);
    mark(more.picture ? null : range);
    setWords("");
    setCard({ ...more, left: Math.max(8, Math.min(at.left - box.left, box.width - width - 8)), top: at.bottom - box.top + 8, width });
  };
  const commentOn = () => {
    const picked = window.getSelection();
    if (!picked?.rangeCount) return;
    const range = picked.getRangeAt(0).cloneRange();
    openOn(range, { quote: quoteOf([picked.toString()]) });
  };
  const describePicture = () => {
    const picked = window.getSelection();
    const here = picked?.rangeCount && root.current.contains(picked.anchorNode) ? picked.getRangeAt(0).cloneRange() : null;
    const line = here?.startContainer.parentElement?.closest("p, li, h1, h2, h3, h4, td, blockquote") || root.current.querySelector(".doc-editor-content > :last-child");
    const range = document.createRange();
    range.selectNodeContents(line || root.current);
    openOn(range, { quote: quoteOf([line?.innerText || ""], 300), picture: true });
  };
  const send = async () => {
    const said = words.trim();
    if (!said) return;
    const pin = card.thread
      ? card.thread.pin
      : {
          thread_id: newThreadId(), artifact_id: doc.groupId || doc.id, block: TEXT_BLOCK, title: doc.title || "",
          label: card.picture ? "where they want a new picture, after these words" : "the words they picked", quote: card.quote,
        };
    if (card.thread) setWords("");
    else close();
    // What Duct reads is what is on screen.
    await flush();
    comments.onSend(said, pin);
  };
  const openThread = card?.thread && (threads || []).find((each) => each.id === card.thread.id);

  const tools = useMemo(() => ({
    root, projectId, comments: Boolean(comments), onAsk: onAsk && (async () => { await flush(); onAsk(); }), remember,
    markdown: () => text.current,
    focusText: (then) => {
      touched.current = true;
      const inText = root.current?.querySelector(".doc-editor-content")?.contains(window.getSelection()?.anchorNode);
      if (inText) then();
      else editor.current?.focus(then, { defaultSelection: "rootEnd" });
    },
  }), [projectId, comments, onAsk, remember, flush]);

  const title = doc.title || t`Document`;
  const reading = <MarkdownView source={body} page className={PAGE} />;
  const touch = () => { touched.current = true; };
  return (
    <section ref={root} aria-label={title} className="relative flex min-h-full flex-col" onKeyDownCapture={touch} onPointerDownCapture={touch} onPasteCapture={touch} onDropCapture={touch}>
      {state === SaveState.NEWER && (
        <Notice
          action={<>
            <Button size="sm" variant="outline" onClick={() => { drop(); onNewer?.(); }}><Trans>Show the newer one</Trans></Button>
            <Button size="sm" onClick={keepMine}><Trans>Keep mine</Trans></Button>
          </>}
        >
          <Trans>A newer version was written while you were typing. Both stay in the versions.</Trans>
        </Notice>
      )}
      {state === SaveState.FAILED && (
        <Notice action={<Button size="sm" variant="outline" onClick={flush}><Trans>Try again</Trans></Button>}>
          <Trans>Your last changes are not saved yet. They are still here.</Trans>
        </Notice>
      )}
      {plain ? (
        <Textarea
          aria-label={title}
          defaultValue={body}
          onChange={(e) => typed(e.target.value)}
          spellCheck={false}
          className="min-h-[70vh] flex-1 resize-none rounded-none border-0 bg-transparent px-6 py-8 font-mono focus-visible:ring-0"
        />
      ) : cannot || !doc.id ? (
        <>
          {reading}
          {cannot && (
            <div className="sticky bottom-4 mt-auto flex justify-center print:hidden">
              <Button size="sm" variant="outline" className="bg-popover shadow-lg" onClick={() => setPlain(true)}><Trans>Edit as text</Trans></Button>
            </div>
          )}
        </>
      ) : (
        <DocToolsContext.Provider value={{ ...tools, commentOn, describePicture }}>
          <Boundary key={page.n} onFail={() => setCannot(true)}>
            <Suspense fallback={reading}>
              <div className="doc-editor spec-editor">
                <DocEditorInner
                  value={body}
                  onChange={typed}
                  onFail={() => setCannot(true)}
                  editorRef={editor}
                  projectId={projectId}
                  placeholder={t`Start writing…`}
                  className={cn("doc-editor-content", PAGE_PROSE, PAGE)}
                />
              </div>
            </Suspense>
          </Boundary>
        </DocToolsContext.Provider>
      )}
      {marks.map(({ thread, n, top }) => (
        <PinMark
          key={thread.id}
          n={n}
          label={title}
          open={card?.thread?.id === thread.id}
          waiting={thread.waiting}
          style={{ right: 4, top: top + 14, transform: "translateY(-50%)" }}
          className="left-auto translate-x-0"
          onClick={() => {
            if (card?.thread?.id === thread.id) return close();
            const found = rangeOf(root.current, thread.pin.quote);
            mark(found);
            setWords("");
            const box = root.current.getBoundingClientRect();
            const width = Math.min(CARD_PX, box.width - 16);
            setCard({ thread, left: box.width - width - 8, top: top + 24, width });
          }}
        />
      ))}
      {card && (
        <PinCard
          key={card.thread?.id || "new"}
          label={title}
          thread={openThread || card.thread || null}
          text={words}
          onText={setWords}
          onSend={send}
          onResolve={() => { comments.onResolve(card.thread.pin); close(); }}
          onClose={close}
          disabled={comments?.disabled}
          placeholder={card.picture ? t`What should the picture show?` : ""}
          still
          style={{ left: card.left, top: card.top, width: card.width }}
        />
      )}
    </section>
  );
}

/** One line about the saving, where the person is looking, and what to do. */
function Notice({ action, children }) {
  return (
    <div role="alert" className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-warning/30 bg-popover px-4 py-2 text-sm print:hidden">
      <p className="min-w-0 flex-1 basis-56">{children}</p>
      <div className="flex gap-2">{action}</div>
    </div>
  );
}
