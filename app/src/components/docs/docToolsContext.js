import { createContext } from "react";

/** What a document's tools need to know about it (DocEditor.jsx provides it).
 *  In a file of its own so that a page showing a document does not load the
 *  editor with it. */
export const DocToolsContext = createContext(null);
