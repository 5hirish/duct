# The ffmpeg inside Duct

Nobody installs ffmpeg or waits for a download: the three programs the editor
runs are packed with the app and signed with it.

| Program | Built from |
|---|---|
| `duct-engine` | `engine/helper.mjs`, compiled with Bun |
| `duct-ffmpeg`, `duct-ffprobe` | ffmpeg's official source, by `engine/ffmpeg/build.sh` |

1. **The release compiles them** in the `editor-programs` action, before any
   signing key is on the machine. ffmpeg takes minutes, so it is cached until
   its script changes.
2. **An overlay adds them to the bundle** (`tauri.editor.conf.json`). Without
   it the app builds as before and the editor says it is not included. Linux
   has its own (`tauri.editor-linux.conf.json`): the AppImage's packager breaks
   the ARM engine if it finds it among the app's programs.
3. **`check-editor.mjs` renders a video** with the copy in the finished bundle,
   because packagers rewrite the programs they pack.

**Why compile it:** ffmpeg.org publishes source and no programs. Every ready
build is somebody else's, with their patches and a hundred libraries we do not
use.

**The GPL asks for the source** of the ffmpeg we ship. The release attaches the
exact archives it compiled, and the notice inside the app points there.

## Try a change before a release

Open a pull request or run `editor-bundle.yml` by hand: it builds every
installer unsigned and renders from each. Its run page also has **Duct Test**,
a Mac app to try the change by hand, kept for a week.

Moving ffmpeg to a new version means a new number and SHA-256 in `build.sh`.
Take the hash from a file whose signature you checked.
