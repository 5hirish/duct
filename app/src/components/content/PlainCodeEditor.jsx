"use client";

import { useCodeBlockEditorContext } from "@mdxeditor/editor";
import { Textarea } from "@/components/ui/textarea";

/**
 * A code block edits as a plain text box. CodeMirror would add syntax colours
 * and another quarter megabyte; a format spec's fenced blocks are prompt
 * templates, where colours mean nothing.
 */
export function PlainCodeEditor({ code = "" }) {
  const { setCode } = useCodeBlockEditorContext();
  return (
    <Textarea
      className="spec-editor-code field-sizing-content max-h-none font-mono text-xs"
      value={code}
      spellCheck={false}
      onChange={(e) => setCode(e.target.value)}
      rows={Math.min(16, Math.max(3, code.split("\n").length))}
    />
  );
}

export const plainCodeDescriptor = {
  priority: 0,
  match: () => true,
  Editor: PlainCodeEditor,
};
