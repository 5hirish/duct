import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../shell.js", () => ({ getShellInfo: vi.fn() }));

import {
  MAX_FOLDERS,
  folderBody,
  folderReachable,
  foldersFromMeta,
  foldersSupported,
  listGrants,
  pickFolder,
  recentFolders,
  revokeGrant,
  withFolder,
  withoutFolder,
} from "../folders.js";

const grant = (id, over = {}) => ({ grant_id: id, name: id.toUpperCase(), available: true, last_used: 10, ...over });

afterEach(() => {
  delete globalThis.window;
});

function withShell(answers) {
  const invoke = vi.fn(async (command) => answers[command]);
  globalThis.window = { __TAURI__: { core: { invoke } } };
  return invoke;
}

describe("whether this window can attach folders", () => {
  it("asks the shell's capability, so a shell from before 0.8.0 offers no Folder item", async () => {
    expect(await foldersSupported(async () => ({ capabilities: { attachedFolders: true } }))).toBe(true);
    expect(await foldersSupported(async () => ({ capabilities: {} }))).toBe(false);
    expect(await foldersSupported(async () => null)).toBe(false);
    expect(await foldersSupported(async () => { throw new Error("no shell"); })).toBe(false);
  });
});

describe("the shell's folder commands", () => {
  it("keeps a picked folder's grant id and name, and nothing that could be a path", async () => {
    withShell({ folder_pick: { grant_id: "g1", name: "Exports", last_used: 5, available: true, path: "/Users/maya/Exports" } });
    expect(await pickFolder()).toEqual({ grant_id: "g1", name: "Exports", available: true, last_used: 5 });
  });

  it("reads a cancelled dialog as no folder", async () => {
    withShell({ folder_pick: null });
    expect(await pickFolder()).toBeNull();
  });

  it("lists grants and drops a row without an id", async () => {
    withShell({ folder_grants: [grant("g1"), { name: "broken" }, grant("g2", { available: false })] });
    expect((await listGrants()).map((g) => [g.grant_id, g.available])).toEqual([["g1", true], ["g2", false]]);
  });

  it("revokes by grant id, in the shape Tauri maps onto the command's argument", async () => {
    const invoke = withShell({ folder_revoke: true });
    expect(await revokeGrant("g1")).toBe(true);
    expect(invoke).toHaveBeenCalledWith("folder_revoke", { grantId: "g1" });
  });
});

describe("a chat's list of folders", () => {
  it("adds a folder once and stops at the backend's cap", () => {
    let list = withFolder([], grant("g1"));
    list = withFolder(list, grant("g1"));
    expect(list).toEqual([{ grant_id: "g1", name: "G1" }]);
    for (let i = 0; i < MAX_FOLDERS + 3; i++) list = withFolder(list, grant(`x${i}`));
    expect(list).toHaveLength(MAX_FOLDERS);
  });

  it("removes by grant id", () => {
    expect(withoutFolder([grant("g1"), grant("g2")], "g1").map((f) => f.grant_id)).toEqual(["g2"]);
  });

  it("sends the route a grant id and a name each, nothing more", () => {
    expect(folderBody([grant("g1"), { grant_id: " g2 ", name: "" }])).toEqual([
      { grant_id: "g1", name: "G1" },
      { grant_id: "g2", name: "g2" },
    ]);
  });

  it("reads a stored conversation's folders and ignores anything malformed", () => {
    expect(foldersFromMeta(null)).toEqual([]);
    expect(foldersFromMeta({ folders: "Exports" })).toEqual([]);
    expect(foldersFromMeta({ folders: [1, { name: "no id" }, { grant_id: "g1", name: "Exports" }] })).toEqual([
      { grant_id: "g1", name: "Exports" },
    ]);
  });
});

describe("what the paperclip offers and what a chip warns about", () => {
  it("offers recent folders still on this computer and not already on the chat, at most three", () => {
    const grants = [grant("a"), grant("b", { available: false }), grant("c"), grant("d"), grant("e")];
    expect(recentFolders(grants, [{ grant_id: "c" }]).map((g) => g.grant_id)).toEqual(["a", "d", "e"]);
    expect(recentFolders(null, [])).toEqual([]);
  });

  it("warns only about a folder this computer really lacks", () => {
    expect(folderReachable({ grant_id: "g1" }, null)).toBeNull();
    expect(folderReachable({ grant_id: "g1" }, [grant("g1")])).toBe(true);
    expect(folderReachable({ grant_id: "g1" }, [grant("g1", { available: false })])).toBe(false);
    expect(folderReachable({ grant_id: "g9" }, [grant("g1")])).toBe(false);
  });
});
