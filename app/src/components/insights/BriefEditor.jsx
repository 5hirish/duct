"use client";

import { useEffect, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import SpecEditor from "@/components/content/SpecEditor";
import { listArtifactVersions, reviseArtifact } from "@/lib/artifactsApi";
import { stripFrontMatter } from "@/lib/brief";

const newestStored = async (id) => Math.max(...(await listArtifactVersions(id)).map((row) => row.version));

/**
 * A Markdown document, edited by the person in the pane it is read in. Saving
 * writes its next version, so nothing is lost and Duct is told what changed
 * (backend service/artifact_store.py, `person_edits`).
 *
 * If a newer version was written meanwhile, by Duct or by somebody else in the
 * project, nothing is overwritten unseen: the text stays here, and saving
 * again is a choice that puts it on top.
 *
 * `brief` is the stored version being edited: `{ id, version, title, content }`.
 */
export default function BriefEditor({ brief, onSaved, onClose, revise = reviseArtifact, newest = newestStored }) {
  const { t } = useLingui();
  // What Duct keeps at the top of the file for itself is not for editing, and
  // goes back on when it is saved.
  const start = stripFrontMatter(brief.content);
  const front = brief.content.slice(0, brief.content.length - start.length);
  const [text, setText] = useState(start);
  const [base, setBase] = useState(brief.version);
  const [state, setState] = useState("idle"); // idle | saving | newer | failed
  const { confirm, dialog } = useConfirm();
  // The editor writes the same document in its own Markdown as it opens, which
  // is not a change anybody made.
  const opened = useRef(false);
  const [dirty, setDirty] = useState(false);
  const change = (next) => {
    setText(next);
    if (opened.current) setDirty(true);
  };
  const touched = () => {
    opened.current = true;
  };

  useEffect(() => {
    if (!dirty) return undefined;
    const ask = (e) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);

  const save = async () => {
    setState("saving");
    try {
      onSaved(await revise(brief.id, { content: front + text, expectedVersion: base }));
    } catch (err) {
      if (err?.status !== 409) {
        setState("failed");
        return;
      }
      setBase(await newest(brief.id).catch(() => base + 1));
      setState("newer");
    }
  };
  const cancel = async () => {
    if (dirty && !(await confirm({ title: t`Leave without saving?`, description: t`Your changes to this document will be lost.`, action: t`Leave`, destructive: true }))) return;
    onClose();
  };
  const title = brief.title;
  const saving = state === "saving";

  return (
    <section aria-label={t`Editing ${title}`} className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-1.5">
        <p className="min-w-0 flex-1 truncate text-xs font-medium">{t`Editing ${title}`}</p>
        <Button size="sm" variant="ghost" onClick={cancel} disabled={saving}>
          <Trans>Cancel</Trans>
        </Button>
        <Button size="sm" onClick={save} disabled={!dirty || saving || !text.trim()}>
          {saving && <Spinner className="size-3.5" />}
          {state === "newer" ? <Trans>Save mine on top</Trans> : <Trans>Save</Trans>}
        </Button>
      </header>
      {state === "newer" && (
        <p role="alert" className="shrink-0 border-b border-border/60 bg-warning/10 px-3 py-2 text-xs">
          <Trans>A newer version was written while you were editing. Your text is still here. Saving puts it on top, and the other one stays in the versions.</Trans>
        </p>
      )}
      {state === "failed" && (
        <p role="alert" className="shrink-0 border-b border-border/60 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <Trans>That could not be saved. Your text is still here, so try again.</Trans>
        </p>
      )}
      {/* Anything the person does in the editor counts from the first key or press. */}
      <div className="min-h-0 flex-1 overflow-y-auto bg-muted/30" onKeyDownCapture={touched} onPointerDownCapture={touched} onPasteCapture={touched}>
        <SpecEditor value={text} onChange={change} className="brief-editor mx-auto min-h-full w-full max-w-3xl bg-card" />
      </div>
      {dialog}
    </section>
  );
}
