"use client";

/**
 * The tools of a document that is edited where it is read: one bar at its
 * foot for what to put in, and a small one over the words that are picked.
 * Drawn inside the editor (DocEditorInner.jsx), whose commands they publish;
 * what the document knows about itself (its comments, its picture uploads,
 * who to ask) comes through `DocToolsContext`.
 */

import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  applyBlockType$, applyFormat$, applyListType$, activeEditor$, currentFormat$, insertCodeBlock$, insertImage$, insertTable$,
  insertThematicBreak$, openLinkEditDialog$, useCellValue, usePublisher,
} from "@mdxeditor/editor";
import { REDO_COMMAND, UNDO_COMMAND } from "lexical";
import {
  Bold, Bookmark, ChevronDown, Code, Copy, Ellipsis, Heading1, Heading2, Image as ImageIcon, Images, Italic, Link2, List,
  ListChecks, ListOrdered, MessageSquarePlus, Minus, Pilcrow, Plus, Redo2, Table, TextQuote, Type, Undo2, ImagePlus,
} from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { measureText } from "@/lib/docText";
import { formatShortcut } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { AssetPicker } from "./AssetPicker";
import { DocToolsContext } from "./docToolsContext";

// Lexical's own bits for a format.
const IS_BOLD = 1;
const IS_ITALIC = 2;

const KEYS = {
  "mod+alt+1": ["block", "h1"],
  "mod+alt+2": ["block", "h2"],
  "mod+alt+0": ["block", "paragraph"],
  "mod+shift+8": ["list", "bullet"],
  "mod+shift+7": ["list", "number"],
  "mod+shift+9": ["list", "check"],
};

/** Every command the bar has, run where the person last was in the text, or
 *  at its end when they have not been in it. */
function useCommands() {
  const { focusText } = useContext(DocToolsContext);
  const editor = useCellValue(activeEditor$);
  const block = usePublisher(applyBlockType$);
  const list = usePublisher(applyListType$);
  const table = usePublisher(insertTable$);
  const rule = usePublisher(insertThematicBreak$);
  const code = usePublisher(insertCodeBlock$);
  const image = usePublisher(insertImage$);
  return {
    block: (type) => focusText(() => block(type)),
    list: (type) => focusText(() => list(type)),
    table: () => focusText(() => table({ rows: 3, columns: 3 })),
    rule: () => focusText(() => rule()),
    code: () => focusText(() => code({ code: "", language: "" })),
    file: (file) => focusText(() => image({ file })),
    asset: (asset) => focusText(() => image({ src: `duct://assets/${asset.id}`, altText: asset.params?.title || "" })),
    undo: () => editor?.dispatchCommand(UNDO_COMMAND, undefined),
    redo: () => editor?.dispatchCommand(REDO_COMMAND, undefined),
  };
}

function BarMenu({ icon: Icon, label, iconOnly = false, children, width = "w-56" }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={cn("gap-1.5 px-2.5 pointer-coarse:h-11", iconOnly && "px-2")} aria-label={label} title={iconOnly ? label : undefined}>
          <Icon />
          {!iconOnly && <span className="hidden @lg:inline">{label}</span>}
          {!iconOnly && <ChevronDown className="hidden opacity-60 @lg:block" />}
        </Button>
      </DropdownMenuTrigger>
      {/* The text keeps the cursor, not the button that was pressed. */}
      <DropdownMenuContent side="top" align="start" sideOffset={10} className={width} onCloseAutoFocus={(e) => e.preventDefault()}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Item({ icon: Icon, keys = "", onSelect, children }) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <Icon />
      {children}
      {keys && <DropdownMenuShortcut>{formatShortcut(keys)}</DropdownMenuShortcut>}
    </DropdownMenuItem>
  );
}

/** The bar at the foot of the document. */
export function DocBar() {
  const { i18n, t } = useLingui();
  const { projectId, comments, describePicture, onAsk, markdown, root } = useContext(DocToolsContext);
  const run = useCommands();
  const file = useRef(null);
  const [picking, setPicking] = useState(false);
  const [length, setLength] = useState({ words: 0, minutes: 1 });
  const { words, minutes } = length;

  const keys = useRef(run);
  keys.current = run;
  useEffect(() => {
    const el = root.current;
    // Read off the key's place: Option changes the character it types.
    const down = (e) => {
      const digit = e.code?.match(/^Digit(\d)$/)?.[1];
      if (!digit || !(e.metaKey || e.ctrlKey) || e.altKey === e.shiftKey) return;
      const found = KEYS[`mod+${e.altKey ? "alt" : "shift"}+${digit}`];
      if (!found) return;
      e.preventDefault();
      keys.current[found[0]](found[1]);
    };
    el?.addEventListener("keydown", down, true);
    return () => el?.removeEventListener("keydown", down, true);
  }, [root]);

  return (
    <div className="@container pointer-events-none sticky bottom-4 z-20 mt-auto px-3 print:hidden">
      <div role="toolbar" aria-label={t`Add to this document`} className="pointer-events-auto mx-auto flex w-fit max-w-full items-center gap-0.5 rounded-2xl border border-border bg-popover p-1.5 font-sans text-popover-foreground shadow-lg">
        <BarMenu icon={Type} label={t`Text`}>
          <Item icon={Heading1} keys="mod+alt+1" onSelect={() => run.block("h1")}><Trans>Heading</Trans></Item>
          <Item icon={Heading2} keys="mod+alt+2" onSelect={() => run.block("h2")}><Trans>Subheading</Trans></Item>
          <Item icon={Pilcrow} keys="mod+alt+0" onSelect={() => run.block("paragraph")}><Trans>Text</Trans></Item>
        </BarMenu>
        <BarMenu icon={List} label={t`List`}>
          <Item icon={List} keys="mod+shift+8" onSelect={() => run.list("bullet")}><Trans>Bulleted</Trans></Item>
          <Item icon={ListOrdered} keys="mod+shift+7" onSelect={() => run.list("number")}><Trans>Numbered</Trans></Item>
          <Item icon={ListChecks} keys="mod+shift+9" onSelect={() => run.list("check")}><Trans>Checklist</Trans></Item>
        </BarMenu>
        <Button variant="ghost" size="sm" className="gap-1.5 px-2.5 pointer-coarse:h-11" aria-label={t`Table`} onClick={run.table}>
          <Table />
          <span className="hidden @lg:inline"><Trans>Table</Trans></span>
        </Button>
        {projectId && (
          <BarMenu icon={ImageIcon} label={t`Media`}>
            <Item icon={ImageIcon} onSelect={() => file.current?.click()}><Trans>From this computer…</Trans></Item>
            <Item icon={Images} onSelect={() => setPicking(true)}><Trans>From your library…</Trans></Item>
            {comments && <Item icon={ImagePlus} onSelect={describePicture}><Trans>Describe it, Duct makes it…</Trans></Item>}
          </BarMenu>
        )}
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
        <BarMenu icon={Plus} label={t`More to add`} iconOnly width="w-44">
          <Item icon={TextQuote} onSelect={() => run.block("quote")}><Trans>Quote</Trans></Item>
          <Item icon={Minus} onSelect={run.rule}><Trans>Divider</Trans></Item>
          <Item icon={Code} onSelect={run.code}><Trans>Code</Trans></Item>
        </BarMenu>
        <DropdownMenu modal={false} onOpenChange={(open) => open && setLength(measureText(markdown(), i18n.locale))}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="px-2 pointer-coarse:h-11" aria-label={t`More`} title={t`More`}><Ellipsis /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" sideOffset={10} className="w-56" onCloseAutoFocus={(e) => e.preventDefault()}>
            <Item icon={Undo2} keys="mod+z" onSelect={run.undo}><Trans>Undo</Trans></Item>
            <Item icon={Redo2} keys="mod+shift+z" onSelect={run.redo}><Trans>Redo</Trans></Item>
            <Item icon={Copy} onSelect={() => navigator.clipboard?.writeText(markdown())}><Trans>Copy as Markdown</Trans></Item>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="font-normal">
              <Plural value={words} one="# word" other="# words" /> · <Trans>{minutes} min read</Trans>
            </DropdownMenuLabel>
          </DropdownMenuContent>
        </DropdownMenu>
        {onAsk && <Button size="sm" className="ml-1 pointer-coarse:h-11" onClick={onAsk}><Trans>Ask Duct</Trans></Button>}
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => {
        const [picked] = e.target.files;
        e.target.value = "";
        if (picked) run.file(picked);
      }} />
      {picking && <AssetPicker projectId={projectId} onClose={() => setPicking(false)} onPick={(asset) => { setPicking(false); run.asset(asset); }} />}
    </div>
  );
}

/** Over picked words: bold, italic, link, and a comment on them. */
export function DocBubble() {
  const { t } = useLingui();
  const { root, comments, commentOn, remember } = useContext(DocToolsContext);
  const format = useCellValue(currentFormat$);
  const apply = usePublisher(applyFormat$);
  const link = usePublisher(openLinkEditDialog$);
  const [spot, setSpot] = useState(null);

  useEffect(() => {
    let held = false;
    const look = () => {
      const picked = window.getSelection();
      const page = root.current;
      const range = picked?.rangeCount ? picked.getRangeAt(0) : null;
      const text = range && !range.collapsed ? picked.toString().trim() : "";
      const within = range?.commonAncestorContainer;
      const el = within?.nodeType === Node.ELEMENT_NODE ? within : within?.parentElement;
      const inText = text && page?.contains(el) && el.closest('[contenteditable="true"]');
      if (!inText || held) {
        setSpot(null);
        return;
      }
      const at = range.getClientRects()[0] || range.getBoundingClientRect();
      const box = page.getBoundingClientRect();
      const half = 88;
      setSpot({ left: Math.min(Math.max(at.left + at.width / 2 - box.left, half), box.width - half), top: at.top - box.top });
    };
    // Not while the mouse is still drawing the selection.
    const press = (e) => { held = Boolean(root.current?.contains(e.target)) && !e.target.closest?.("[data-doc-bubble]"); };
    const lift = () => { held = false; setTimeout(look, 0); };
    document.addEventListener("selectionchange", look);
    document.addEventListener("pointerdown", press);
    document.addEventListener("pointerup", lift);
    return () => {
      document.removeEventListener("selectionchange", look);
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("pointerup", lift);
    };
  }, [root]);

  if (!spot) return null;
  const tool = (label, Icon, onClick, on = false) => (
    <Button variant="ghost" size="icon-sm" className={cn("pointer-coarse:size-11", on && "bg-muted")} aria-label={label} aria-pressed={on || undefined} title={label} onClick={onClick}>
      <Icon />
    </Button>
  );
  return createPortal(
    <div
      data-doc-bubble
      role="toolbar"
      aria-label={t`The words you picked`}
      // A press here must not take the selection it is about.
      onMouseDown={(e) => e.preventDefault()}
      style={{ left: spot.left, top: spot.top - 8 }}
      className="absolute z-20 flex -translate-x-1/2 -translate-y-full items-center gap-0.5 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg print:hidden"
    >
      {tool(t`Bold`, Bold, () => apply("bold"), Boolean(format & IS_BOLD))}
      {tool(t`Italic`, Italic, () => apply("italic"), Boolean(format & IS_ITALIC))}
      {tool(t`Link`, Link2, () => link())}
      {(comments || remember) && <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />}
      {comments && tool(t`Comment`, MessageSquarePlus, commentOn)}
      {remember && tool(t`Remember this`, Bookmark, () => remember(window.getSelection().toString()))}
    </div>,
    root.current,
  );
}
