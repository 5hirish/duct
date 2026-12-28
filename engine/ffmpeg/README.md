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

Moving ffmpeg or a library to a new version means a new number and SHA-256
(or commit) in `build.sh`. Take it only from a file whose signature you checked.

## Who vouches for each source

The script pins every source, so a build can only compile the files that were
checked. This is what was checked, and against whose key.

| Source | Pinned by | Checked against | Signing key |
|---|---|---|---|
| ffmpeg 9.0.3 | SHA-256 | The `.asc` beside the archive | FFmpeg release key, `FCF9 86EA 15E6 E293 A564 4F10 B432 2F04 D676 58D8` |
| FreeType 2.15.0 | SHA-256 | The `.sig` beside the archive | Werner Lemberg, `E306 7470 7856 409F F194 8010 BE6C 3AAC 63AD 8E3F` |
| libass 0.17.5 | SHA-256 | The `.asc` beside the archive | Oneric, `5EE6 3F2A 71BF 132C FE35 67E1 DFFE 615F 2824 C720` |
| FriBidi 1.0.18 | Commit | Its signed release tag | Dov Grobgeld, `0AD0 41B2 7CA1 66DD A1FE 3BAE A7B3 409C 0CA4 ED14` |
| HarfBuzz 15.2.0 | SHA-256 | Its signed release tag: the archive holds the tag's files, all 4,200, byte for byte | Behdad Esfahbod, `2277 650A 4E8B DFE4 B7F6 BE41 9FEE 04E5 D353 1115` |
| x264, dav1d, LAME | Commit or SHA-256 | Nothing: no signature was checked | |

Checked on 29 Dec 2026. For the four caption libraries, the key is also the
one Arch Linux trusts for the same package. ffmpeg's key came from ffmpeg.org
alone.

Three things to know before the next bump:

- **FriBidi comes from its tag, not its release archive.** The 1.0.18 archive
  carries tables made from Unicode 14, and a build compiles those, not the
  Unicode 18 ones it makes itself.
- **HarfBuzz publishes no signature for its archive**, only a signed tag.
  Compare a new archive with the tag's tree.
- **HarfBuzz's key is a 1024-bit DSA key from 2003.** It proves less than the
  others; the byte-for-byte match with the public repository is the stronger
  check.
