#!/usr/bin/env node
// Put the dev build where macOS can find it.
//
// Nothing in `tauri.conf.json` decides where an app lives — Tauri produces a
// .app (and a .dmg for real distribution); *installing* it is the user dragging
// it to /Applications. So a dev bundle sitting in `target/debug/bundle/macos/`
// is invisible to Spotlight and Launchpad, and the only way to launch it is by
// path.
//
// /Applications, not ~/Applications: Spotlight indexes the former and — on at
// least some machines, this one included — not the latter, so a copy in the
// home folder shows up in Launchpad but never in a Cmd-Space search, which is
// the whole point. /Applications is group-writable by admin users, so this
// needs no sudo.
//
// `ditto`, not `cp -R`: it preserves the bundle's symlinks, resource forks and
// extended attributes. `cp -R` can flatten framework symlinks into copies and
// produce a bundle that no longer launches.
//
// Wired as `postbuild:dev`, so every dev build refreshes the installed copy
// instead of leaving a stale one to confuse you later. Never fatal: failing to
// install a convenience copy must not fail a build that otherwise succeeded.
//
// Then the build's own copy is deleted, so Spotlight and Launchpad show one
// Duct Dev, not two that look the same and run different builds.
//
// And it signs the installed copy with this Mac's "Apple Development"
// certificate when there is one. Tauri signs a debug build ad hoc, an identity
// taken from the binary, so every rebuild is a stranger to the keychain and
// asks for each saved item again. A certificate's identity outlives rebuilds:
// "Always Allow" once and it holds (also for camera and microphone grants).
// DUCT_DEV_SIGNING_IDENTITY names another identity, or "-" to keep ad hoc.
// No certificate (a fork, CI) keeps the ad-hoc signature, as before.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const APP_NAME = "Duct Dev.app";
const source = resolve(here, "..", "src-tauri", "target", "debug", "bundle", "macos", APP_NAME);
const target = join("/Applications", APP_NAME);

if (process.platform !== "darwin") {
  // Linux .desktop entries and the Windows Start menu are written by their
  // installers (deb/AppImage, NSIS), not by a dev build.
  process.exit(0);
}

if (!existsSync(source)) {
  console.warn(`No dev bundle at ${source} — skipping the /Applications install.`);
  process.exit(0);
}

// Never swap the bundle out from under a running copy.
//
// macOS grants keychain access per application signature, and a dev build is
// ad-hoc signed — its identity is derived from the binary, so every build has a
// different one. Replacing the bundle while the app runs leaves a process whose
// on-disk identity no longer matches the one its keychain items were saved
// under, and the first symptom is a ChatGPT sign-in that stores fine and then
// reads back as "not signed in". Merging instead of replacing does not help:
// either way the Mach-O on disk changes underneath the process.
//
// So this refuses, loudly, rather than producing an app that looks installed
// and has quietly lost its credentials. Still exit 0 — the build succeeded, and
// only the convenience copy was skipped.
const running = spawnSync("pgrep", ["-f", `${target}/Contents/MacOS/`], { encoding: "utf8" });
if (running.status === 0 && running.stdout.trim()) {
  console.warn(
    `\n${APP_NAME} is running (pid ${running.stdout.trim().split("\n").join(", ")}).\n` +
      `Not replacing it: swapping the bundle under a running app changes its code\n` +
      `signature on disk, and macOS then refuses that process the keychain items it\n` +
      `saved — a ChatGPT sign-in survives the write and vanishes on the next read.\n\n` +
      `Quit ${APP_NAME}, then run:  npm --prefix desktop run install:dev-app\n`,
  );
  process.exit(0);
}

try {
  // Replace, never merge. `ditto` onto an existing bundle copies the new files
  // in and leaves everything else where it was — so a resource the build has
  // stopped shipping survives from whatever was installed before. That is how
  // the sidecar frozen on 2026-09-07 outlived the thin-client change: every
  // later dev build was clean, every install kept the old
  // Resources/duct-sidecar, and sidecar.rs prefers a bundled copy over the
  // fresh backend/dist fallback, so the app ran weeks-old Python while the
  // build log said otherwise.
  rmSync(target, { recursive: true, force: true });
  execFileSync("ditto", [source, target], { stdio: "inherit" });
  rmSync(source, { recursive: true, force: true });
  const signedAs = signWithStableIdentity(target);
  console.log(
    `Installed ${APP_NAME} to /Applications — searchable in Spotlight` +
      (signedAs ? `, signed as ${signedAs}.` : ", signed ad hoc."),
  );
} catch (err) {
  console.warn(
    `Could not install ${APP_NAME} to /Applications: ${err.message}\n` +
      "The build is fine — launch it from the bundle path, or copy it by hand.",
  );
}

/** The identity to sign with: DUCT_DEV_SIGNING_IDENTITY, else the first
 * "Apple Development" certificate in the keychain, else none (ad hoc). */
function stableIdentity() {
  const chosen = process.env.DUCT_DEV_SIGNING_IDENTITY;
  if (chosen) return chosen === "-" ? null : chosen;
  const found = spawnSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
  const line = (found.stdout || "").split("\n").find((l) => l.includes('"Apple Development:'));
  return line ? line.match(/"(.+)"/)[1] : null;
}

/** Re-sign the installed bundle; returns the identity used, or null when it
 * stays ad hoc. A failure keeps the ad-hoc copy, which still runs. */
function signWithStableIdentity(app) {
  const identity = stableIdentity();
  if (!identity) return null;
  const signed = spawnSync(
    "codesign",
    ["--force", "--deep", "--sign", identity, "--preserve-metadata=entitlements,flags", app],
    { encoding: "utf8" },
  );
  if (signed.status === 0) return identity;
  console.warn(`Could not sign ${APP_NAME} as ${identity}; it stays ad hoc.\n${signed.stderr}`);
  return null;
}
