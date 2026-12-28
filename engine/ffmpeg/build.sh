#!/usr/bin/env bash
# Compile the ffmpeg and ffprobe that ship inside Duct Desktop, from the
# projects' own source code.
#
#   engine/ffmpeg/build.sh <rust-target-triple> <output-dir>
#
# ffmpeg.org publishes source and no programs, so somebody has to compile it.
# Doing it here means Duct ships the official code with no one's patches, only
# the codecs the engine uses, and can hand over the exact source it was built
# from (the GPL asks for that: `sources` keeps the archives for the release).
#
# Needs a C and a C++ compiler, make, git, curl, pkg-config, nasm (x86_64
# targets), meson and ninja.
# The release runs it on each platform's own runner; a Mac builds both Mac
# targets. Windows runs it in MSYS2's CLANG64 shell.
set -euo pipefail

FFMPEG_VERSION=9.0.3
FFMPEG_SHA256=ca9648b3add91f598ae8fecdddc18d8e58adc210efff22fd14a3ed39664aa7da
# x264 makes no releases; this is the tip of its `stable` branch. A commit id
# is its own checksum.
X264_COMMIT=b35605ace3ddf7c1a5d67a2eb553f034aef41d55
DAV1D_VERSION=1.5.5
DAV1D_SHA256=ca96b1d0ba3f01f55de7231d775892b64994ba061aaeeaaa4f662a390b3abf9e
LAME_VERSION=4.1
LAME_SHA256=9e429838b6f7d222c1c8b13aba22adf51a3dbb5e85ef835a1a9dc3d17967bb11
# Captions drawn on the video (#965): libass lays the text out, and it needs the
# other three (FreeType reads the font, FriBidi orders mixed-direction text,
# HarfBuzz shapes it). How each was checked is in README.md beside this script.
FREETYPE_VERSION=2.15.0
FREETYPE_SHA256=93cd47eb719c325107f2d3cf087d06299e944c3b48a40b55537302304dea1dd5
# FriBidi is taken from its signed tag, like x264, and not from its release
# archive: the 1.0.18 archive carries tables made by an older FriBidi from
# Unicode 14, and a build compiles those in place of the ones it makes itself
# from the Unicode 18 files of the same release. This is tag v1.0.18.
FRIBIDI_COMMIT=15393e4937aa95bcf865d92143735746aeb654fa
HARFBUZZ_VERSION=15.2.0
HARFBUZZ_SHA256=e2ec49090744383cdbe7df808c1cedaafba06a97be8dc4211fe546ba585f12cb
LIBASS_VERSION=0.17.5
LIBASS_SHA256=2dca25c0e0c837ddf00b52011b3f82cac1e4ddd3ad018227806b0c2288864acc
# The oldest macOS Duct opens on (`minimumSystemVersion` in tauri.conf.json).
MACOS_MINIMUM=13.0

TARGET="${1:?usage: build.sh <target-triple> <output-dir>}"
mkdir -p "${2:?usage: build.sh <target-triple> <output-dir>}"
OUT="$(cd "$2" && pwd)"
WORK="$OUT/work-$TARGET"
SOURCES="$OUT/sources"
PREFIX="$WORK/prefix"
JOBS="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"

case "$TARGET" in
  aarch64-*) ARCH=aarch64 ;;
  x86_64-*) ARCH=x86_64 ;;
  *) echo "no recipe for $TARGET" >&2; exit 1 ;;
esac

EXE=""
CC_BIN="${CC:-cc}"
FLAGS=""
ASFLAGS=""
FFMPEG_PLATFORM=()
X264_PLATFORM=()
LAME_PLATFORM=()
LIBASS_PLATFORM=()
MESON_PLATFORM=()
case "$TARGET" in
  *-apple-darwin)
    CC_BIN=clang
    MAC_ARCH="${ARCH/aarch64/arm64}"
    FLAGS="-arch $MAC_ARCH -mmacosx-version-min=$MACOS_MINIMUM"
    export MACOSX_DEPLOYMENT_TARGET="$MACOS_MINIMUM"
    # Apple's own encoders, which are what the engine renders with on a Mac.
    FFMPEG_PLATFORM=(--enable-videotoolbox --enable-cross-compile --target-os=darwin --arch="$ARCH")
    X264_PLATFORM=(--host="$ARCH-apple-darwin")
    LAME_PLATFORM=(--host="$ARCH-apple-darwin")
    LIBASS_PLATFORM=(--host="$ARCH-apple-darwin")
    # x86_64 assembly goes through nasm, which knows no such flag.
    [ "$ARCH" = x86_64 ] || ASFLAGS="$FLAGS"
    cat > "$OUT/meson-$TARGET.ini" <<INI
[binaries]
c = 'clang'
cpp = 'clang++'
ar = 'ar'
strip = 'strip'
pkg-config = 'pkg-config'
[built-in options]
c_args = ['-arch', '$MAC_ARCH', '-mmacosx-version-min=$MACOS_MINIMUM']
c_link_args = ['-arch', '$MAC_ARCH', '-mmacosx-version-min=$MACOS_MINIMUM']
cpp_args = ['-arch', '$MAC_ARCH', '-mmacosx-version-min=$MACOS_MINIMUM']
cpp_link_args = ['-arch', '$MAC_ARCH', '-mmacosx-version-min=$MACOS_MINIMUM']
[host_machine]
system = 'darwin'
cpu_family = '$ARCH'
cpu = '$ARCH'
endian = 'little'
INI
    MESON_PLATFORM=(--cross-file "$OUT/meson-$TARGET.ini")
    ;;
  *-linux-gnu) FFMPEG_PLATFORM=(--extra-ldexeflags=-pie --enable-pic) ;;
  *-pc-windows-msvc)
    EXE=.exe
    CC_BIN=clang
    # MSYS2's shell says /d/a, which a Windows program (meson, pkgconf) cannot open.
    PREFIX="$(cygpath -m "$PREFIX")"
    # Nothing beside the two programs: every library, the C runtime included,
    # goes into the file.
    FFMPEG_PLATFORM=(--target-os=mingw64 --arch="$ARCH" --extra-ldflags=-static)
    ;;
  *) echo "no recipe for $TARGET" >&2; exit 1 ;;
esac

# An x86_64 build without nasm is several times slower at the one thing people
# wait for, and x264 and dav1d only warn about it.
if [ "$ARCH" = x86_64 ] && ! command -v nasm >/dev/null; then
  echo "nasm is needed to build for x86_64" >&2
  exit 1
fi

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

# fetch <file> <sha256> <url>: the archive, checked, in $SOURCES.
fetch() {
  local file="$SOURCES/$1"
  [ -f "$file" ] || curl -fsSL --retry 3 -o "$file.part" "$3"
  [ -f "$file" ] || mv "$file.part" "$file"
  if [ "$(sha256 "$file")" != "$2" ]; then
    echo "$1 is not the file this script was written for" >&2
    rm -f "$file"
    exit 1
  fi
}

rm -rf "$WORK"
mkdir -p "$SOURCES" "$PREFIX" "$WORK/src"
fetch "ffmpeg-$FFMPEG_VERSION.tar.xz" "$FFMPEG_SHA256" "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz"
fetch "dav1d-$DAV1D_VERSION.tar.xz" "$DAV1D_SHA256" "https://downloads.videolan.org/pub/videolan/dav1d/$DAV1D_VERSION/dav1d-$DAV1D_VERSION.tar.xz"
fetch "lame-$LAME_VERSION.tar.gz" "$LAME_SHA256" "https://downloads.sourceforge.net/project/lame/lame/$LAME_VERSION/lame-$LAME_VERSION.tar.gz"
fetch "freetype-$FREETYPE_VERSION.tar.xz" "$FREETYPE_SHA256" "https://download.savannah.gnu.org/releases/freetype/freetype-$FREETYPE_VERSION.tar.xz"
fetch "harfbuzz-$HARFBUZZ_VERSION.tar.xz" "$HARFBUZZ_SHA256" "https://github.com/harfbuzz/harfbuzz/releases/download/$HARFBUZZ_VERSION/harfbuzz-$HARFBUZZ_VERSION.tar.xz"
fetch "libass-$LIBASS_VERSION.tar.xz" "$LIBASS_SHA256" "https://github.com/libass/libass/releases/download/$LIBASS_VERSION/libass-$LIBASS_VERSION.tar.xz"
# checkout <name> <commit> <url>: one commit of a repository, in $WORK/src/<name>,
# and the same files as an archive in $SOURCES. git refuses a commit whose id
# is not the hash of what it got, so the id is the check.
checkout() {
  git init -q "$WORK/src/$1"
  git -C "$WORK/src/$1" fetch -q --depth 1 "$3" "$2"
  git -C "$WORK/src/$1" -c advice.detachedHead=false -c core.autocrlf=false checkout -q FETCH_HEAD
  git -C "$WORK/src/$1" archive --format=tar.gz --prefix="$1-$2/" -o "$SOURCES/$1-$2.tar.gz" FETCH_HEAD
}
checkout x264 "$X264_COMMIT" https://code.videolan.org/videolan/x264.git
checkout fribidi "$FRIBIDI_COMMIT" https://github.com/fribidi/fribidi.git
for archive in ffmpeg-$FFMPEG_VERSION.tar.xz dav1d-$DAV1D_VERSION.tar.xz lame-$LAME_VERSION.tar.gz \
  freetype-$FREETYPE_VERSION.tar.xz harfbuzz-$HARFBUZZ_VERSION.tar.xz libass-$LIBASS_VERSION.tar.xz; do
  tar -xf "$SOURCES/$archive" -C "$WORK/src"
done

export PKG_CONFIG_LIBDIR="$PREFIX/lib/pkgconfig"

# H.264 video, the encoder every render on Windows and Linux uses.
(cd "$WORK/src/x264" && CC="$CC_BIN" ./configure --prefix="$PREFIX" --enable-static --enable-pic --disable-cli \
  --disable-opencl --extra-cflags="$FLAGS" --extra-asflags="$ASFLAGS" --extra-ldflags="$FLAGS" ${X264_PLATFORM[@]+"${X264_PLATFORM[@]}"} \
  && make -j"$JOBS" && make install)

# MP3, the sound that goes to the speech model.
(cd "$WORK/src/lame-$LAME_VERSION" && CC="$CC_BIN" CFLAGS="-O2 $FLAGS" LDFLAGS="$FLAGS" ./configure --prefix="$PREFIX" \
  --disable-shared --enable-static --disable-frontend --disable-decoder ${LAME_PLATFORM[@]+"${LAME_PLATFORM[@]}"} \
  && make -j"$JOBS" && make install)

# AV1 recordings. ffmpeg reads every other format the engine takes by itself.
(cd "$WORK/src/dav1d-$DAV1D_VERSION" && CC="$CC_BIN" meson setup build --prefix="$PREFIX" --libdir=lib --buildtype=release \
  --default-library=static -Denable_tools=false -Denable_tests=false ${MESON_PLATFORM[@]+"${MESON_PLATFORM[@]}"} \
  && ninja -C build install)

# Text for captions. Each is built with every optional part off, so none of them
# finds a library on the build machine: no PNG or compressed fonts in FreeType,
# no ICU, glib or Core Text in HarfBuzz. libass gets no way to look for a font
# on the computer either (no fontconfig, Core Text or DirectWrite): it draws
# with the font file the engine hands it, so a caption looks the same everywhere.
MESON_LIB=(--prefix="$PREFIX" --libdir=lib --buildtype=release --default-library=static --auto-features=disabled)
(cd "$WORK/src/freetype-$FREETYPE_VERSION" && CC="$CC_BIN" meson setup build "${MESON_LIB[@]}" \
  ${MESON_PLATFORM[@]+"${MESON_PLATFORM[@]}"} && ninja -C build install)
(cd "$WORK/src/fribidi" && CC="$CC_BIN" meson setup build "${MESON_LIB[@]}" -Ddocs=false -Dbin=false -Dtests=false \
  ${MESON_PLATFORM[@]+"${MESON_PLATFORM[@]}"} && ninja -C build install)
# HarfBuzz's own programs, tests and its drawing and subsetting libraries are on unless told otherwise.
(cd "$WORK/src/harfbuzz-$HARFBUZZ_VERSION" && CC="$CC_BIN" meson setup build "${MESON_LIB[@]}" \
  -Dutilities=disabled -Dtests=disabled -Dgpu=disabled -Draster=disabled -Dvector=disabled -Dsubset=disabled \
  ${MESON_PLATFORM[@]+"${MESON_PLATFORM[@]}"} && ninja -C build install)
# libass has no switch for iconv, which it would use to read caption files that are not UTF-8. The
# engine writes its own, in UTF-8, so configure is told there is none: on a Mac it would otherwise
# link the system's, and on Windows it would need one more library built.
(cd "$WORK/src/libass-$LIBASS_VERSION" && CC="$CC_BIN" CFLAGS="-O2 $FLAGS" LDFLAGS="$FLAGS" ac_cv_header_iconv_h=no ./configure --prefix="$PREFIX" \
  --disable-shared --enable-static --disable-fontconfig --disable-coretext --disable-directwrite --disable-libunibreak \
  --disable-require-system-font-provider ${LIBASS_PLATFORM[@]+"${LIBASS_PLATFORM[@]}"} \
  && make -j"$JOBS" && make install)

# `--disable-autodetect` is the important one: without it configure links
# whatever the build machine happens to have, and the program then looks for
# that library on a computer that does not. `lavfi` is the one input device
# the engine uses (its colour, silence and test sources). No network: the
# engine uploads by itself, and a program that cannot open an address cannot
# be talked into it by a file.
(cd "$WORK/src/ffmpeg-$FFMPEG_VERSION" && ./configure --prefix="$PREFIX" --cc="$CC_BIN" \
  --pkg-config=pkg-config --pkg-config-flags=--static \
  --extra-cflags="$FLAGS -I$PREFIX/include" --extra-ldflags="$FLAGS -L$PREFIX/lib" \
  --disable-autodetect --disable-network --disable-ffplay --disable-doc --disable-debug \
  --disable-indevs --enable-indev=lavfi --disable-outdevs \
  --enable-gpl --enable-zlib --enable-libx264 --enable-libmp3lame --enable-libdav1d --enable-libass \
  ${FFMPEG_PLATFORM[@]+"${FFMPEG_PLATFORM[@]}"} \
  && make -j"$JOBS" ffmpeg"$EXE" ffprobe"$EXE")

for program in ffmpeg ffprobe; do
  cp "$WORK/src/ffmpeg-$FFMPEG_VERSION/$program$EXE" "$OUT/duct-$program-$TARGET$EXE"
done
mkdir -p "$OUT/licenses"
cp "$WORK/src/ffmpeg-$FFMPEG_VERSION/COPYING.GPLv2" "$OUT/licenses/ffmpeg-and-x264-GPL-2.0.txt"
cp "$WORK/src/lame-$LAME_VERSION/COPYING" "$OUT/licenses/lame-LGPL-2.0.txt"
cp "$WORK/src/dav1d-$DAV1D_VERSION/COPYING" "$OUT/licenses/dav1d-BSD-2-Clause.txt"
# FreeType offers two licences; beside GPL code it is taken under the GPL, and its own file says so.
cp "$WORK/src/freetype-$FREETYPE_VERSION/LICENSE.TXT" "$OUT/licenses/freetype-FTL-or-GPL-2.0.txt"
cp "$WORK/src/fribidi/COPYING" "$OUT/licenses/fribidi-LGPL-2.1.txt"
cp "$WORK/src/harfbuzz-$HARFBUZZ_VERSION/COPYING" "$OUT/licenses/harfbuzz-MIT.txt"
cp "$WORK/src/libass-$LIBASS_VERSION/COPYING" "$OUT/licenses/libass-ISC.txt"
rm -rf "$WORK" "$OUT/meson-$TARGET.ini"
ls -l "$OUT"
