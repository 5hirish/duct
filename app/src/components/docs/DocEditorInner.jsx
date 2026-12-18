"use client";

/** MDXEditor set up for a document's page: no toolbar of its own, the tools
 *  in DocTools.jsx instead, diagrams drawn, pictures by their id. Loaded only
 *  where a document can be edited (DocEditor.jsx). */

import { useState } from "react";
import {
  MDXEditor, addBottomAreaChild$, addComposerChild$, codeBlockPlugin, headingsPlugin, imagePlugin, linkDialogPlugin, linkPlugin, listsPlugin,
  markdownShortcutPlugin, quotePlugin, realmPlugin, tablePlugin, thematicBreakPlugin,
} from "@mdxeditor/editor";
import "@mdxeditor/editor/style.css";
import { Trans } from "@lingui/react/macro";
import { MermaidView } from "@/components/artifacts/ArtifactRenderer";
import { PlainCodeEditor, plainCodeDescriptor } from "@/components/content/PlainCodeEditor";
import { Button } from "@/components/ui/button";
import { uploadAsset } from "@/lib/contentApi";
import { assetIdOf, loadAssetHydration } from "@/lib/mediaAssets";
import { DocBar, DocBubble } from "./DocTools";

/** A diagram reads as one, and its source is a press away. */
function DiagramEditor(props) {
  const [open, setOpen] = useState(false);
  return (
    <div className="not-prose my-4">
      {open ? <PlainCodeEditor {...props} /> : <MermaidView source={props.code} />}
      <Button size="sm" variant="ghost" onClick={() => setOpen((was) => !was)}>
        {open ? <Trans>Show the diagram</Trans> : <Trans>Edit the diagram</Trans>}
      </Button>
    </div>
  );
}

const diagramDescriptor = { priority: 1, match: (language) => language === "mermaid", Editor: DiagramEditor };

const toolsPlugin = realmPlugin({
  init: (realm) => {
    realm.pub(addBottomAreaChild$, DocBar);
    realm.pub(addComposerChild$, DocBubble);
  },
});

// Nothing is fetched from an address a model wrote (lib/mediaAssets.js): a
// picture that is not the project's own stays an empty one.
const NOTHING = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const shown = new Map();
async function showPicture(src) {
  const id = assetIdOf(src);
  if (!id) return NOTHING;
  if (!shown.has(id)) {
    const file = await loadAssetHydration(id).catch(() => null);
    const still = file?.mimeType?.startsWith("image/") ? [file.buffer, file.mimeType] : [file?.posterBuffer, file?.posterMime];
    if (!still[0]) return NOTHING;
    shown.set(id, URL.createObjectURL(new Blob([still[0]], { type: still[1] })));
  }
  return shown.get(id);
}

export default function DocEditorInner({ value, onChange, onFail, editorRef, projectId, placeholder, className }) {
  return (
    <MDXEditor
      ref={editorRef}
      markdown={value}
      onChange={onChange}
      onError={onFail}
      placeholder={placeholder}
      contentEditableClassName={className}
      plugins={[
        headingsPlugin({ allowedHeadingLevels: [1, 2, 3, 4] }),
        listsPlugin(),
        quotePlugin(),
        thematicBreakPlugin(),
        tablePlugin(),
        linkPlugin(),
        linkDialogPlugin(),
        imagePlugin({
          imagePreviewHandler: showPicture,
          imageUploadHandler: projectId ? async (file) => `duct://assets/${(await uploadAsset(projectId, "upload", file)).id}` : null,
          disableImageResize: true,
          disableImageSettingsButton: true,
        }),
        codeBlockPlugin({ codeBlockEditorDescriptors: [diagramDescriptor, plainCodeDescriptor] }),
        markdownShortcutPlugin(),
        toolsPlugin(),
      ]}
    />
  );
}
