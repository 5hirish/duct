# Shipping the desktop app

**Author:** Shirish Kadam · **Updated:** 2026-12-11

How a desktop release is signed, published and updated, and the traps that
break one quietly. Read it before changing the release workflow, signing, the
updater or an installer name.

## At a glance

- **One workflow ships every platform**, from main only: it builds macOS,
  Windows and Linux and publishes one GitHub release.
- **No version bump, no release.** The run skips the builds and stays green
  with a warning, so it never holds up a backend deploy.
- **A release that has started finishes.** A merge behind it waits its turn,
  then releases only if it brings a new version number.
- **The updater key cannot be replaced.** Lose it and no installed copy ever
  accepts another update.
- **Installer names are a contract with the site.** Six fixed names; renaming
  one breaks a download link and nothing here fails.
- **Three traps drop updates** for a whole platform with a green build. Each
  now has a guard; keep them.

## One channel per platform

| Platform | Bundles | Signed | Installs |
|---|---|---|---|
| macOS | Universal `.app` + DMG | Developer ID, notarized, stapled | Drag to Applications |
| Windows | NSIS `-setup.exe` | **Not yet**: SmartScreen warns on first run | Per user, no admin |
| Linux | deb + AppImage, x86_64 and arm64 | Updater signature only | Package or portable |

Each platform builds on its own runner, since Tauri bundles do not
cross-compile; a self-host build also freezes the backend per platform.

> **Rule:** the Mac App Store channel is retired (2026-09-06; its config,
> entitlements and TestFlight workflow are deleted) and stays that way. Its
> sandbox cannot host a frozen Python backend: that is structural, not a
> config gap.

## macOS signs with Developer ID, nothing else

- **Notarization uses the App Store Connect API key**, not an Apple ID. Despite
  the name, it is Apple's developer API credential, not a store token.
- **The App Store certificates left from TestFlight cannot sign the DMG.**
  Gatekeeper trusts store builds because Apple re-signs them. A download needs
  a Developer ID Application certificate, which the notary also requires.
- **The executable is named `desktop`**, after the Cargo package. Read it from
  the bundle's Info.plist rather than hardcode it.
- **Entitlements are per build.** The official file holds two, the
  microphone and the camera, for the recorder; the self-host file adds the
  four exceptions embedded Python needs. Neither sandboxes.

**Why split them:** trimming the one shared file kept thin builds green and
broke every self-host build at launch. Each key is a hole in the hardened
runtime, so the official file gets one only beside a named binary that fails
without it, copied from the self-host file.

## The updater key is the one thing you cannot replace

Installed copies check every update's minisign signature against a compiled-in
public key. **The private key is not recoverable.**

- **Its passphrase is empty, on purpose.** The unset password secret renders
  as the empty string, the correct value. KDF bytes in the key file prove
  nothing; signing with an empty password does.
- **The manifest is `latest.json`** on the release, assembled by
  `build-updater-manifest.mjs`.

## Three traps drop updates without failing a build

| Trap | What happened | Guard now |
|---|---|---|
| macOS needs the app bundle listed beside the DMG | Updater archives come only from app, AppImage, MSI and NSIS bundles. DMG alone gave a notarized DMG, no archive, and exit 0: Macs would poll forever | The workflow builds `app,dmg,updater`, with the reason beside it. Nothing else catches a missing archive |
| Windows signature file renamed | Tauri now signs the installer directly, not a zip. v0.4.0 uploaded only the zip's signature, and the upload's missing-file check passed because the installer matched | An explicit signature check in the Windows job; the manifest script accepts both names |
| Updater archives in a dev build | `createUpdaterArtifacts` covers the app bundle too. With no signing key a dev build failed after writing the app; the archive alone costs about 85 s | The dev config turns it off |

## The video editor comes inside every installer

Its three programs (the engine, ffmpeg and ffprobe) are compiled by the
`editor-programs` action before any signing key is on the machine, then signed
with the app. [`engine/ffmpeg/README.md`](../../engine/ffmpeg/README.md) says
how, and how to move to a new ffmpeg.

## Installer names are a contract with the site

GitHub's "latest release" download links need a name that never changes, and
Tauri versions every filename. So the publish job copies each installer to a
fixed name, which getduct.ai links to with no edit per release.

| Platform | Fixed name | On the site |
|---|---|---|
| macOS | `Duct-macOS-universal.dmg` | yes |
| Windows | `Duct-Windows-x64-setup.exe` | yes |
| Linux x86_64 | `Duct-Linux-x86_64.AppImage` | yes |
| Linux x86_64 | `Duct-Linux-amd64.deb` | yes |
| Linux arm64 | `Duct-Linux-aarch64.AppImage` | **no** |
| Linux arm64 | `Duct-Linux-arm64.deb` | **no** |

> **Gotcha:** a rename 404s the site's link and fails nothing here. A new
> platform needs a copy in the publish job and a card on the download page.

**Known gap (2026-11-29):** the site's download page and
`site/assets/duct-download.js` list four of the six, so arm64 Linux has no
link. A name check would fail today, so none exists yet.

## Windows installs per user

The NSIS install mode is `currentUser`: installs land in the user's local app data, so an update
never asks for admin. Up to 0.7.1 it was per machine, and every update raised
UAC under an unsigned publisher.

The first update moves an old install: `installer-hooks.nsh` runs the old
uninstaller silently, for one last UAC prompt. User data stays, as it was
always per user. Declined, both copies work and the old one is asked again at
its next update.

Off Windows the hook only compiles: `makensis` with a stub defining
`UNINSTKEY` catches syntax. The real test is updating a 0.7.1 install on
Windows.

## Stage the release secrets

1. **Fill the gitignored `desktop/.env.test`** from `desktop/.env.example`. It
   is a staging area: a runner reads only GitHub secrets.
2. **Push the updater key and its password first, alone:**
   `scripts/push_env_to_github.py`. Linux and Windows need no Apple credential,
   so those two turn two platforms green.
3. **Push the rest.** The full list, and what each is for, heads
   `desktop-release.yml`.

Check it worked: the next release run on main publishes six installers and a
`latest.json` entry per platform.

## Go deeper

- [`desktop-release.yml`](../../.github/workflows/desktop-release.yml): every secret and variable, and why
- [`desktop/README.md`](../../desktop/README.md): "Build your own", unsigned fork builds
- [Credential storage](credential-storage.md): the three changes that orphan every install
