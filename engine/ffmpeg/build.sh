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
# Needs a C compiler, make, git, curl, nasm (x86_64 targets), meson and ninja.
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
    # x86_64 assembly goes through nasm, which knows no such flag.
    [ "$ARCH" = x86_64 ] || ASFLAGS="$FLAGS"
    cat > "$OUT/meson-$TARGET.ini" <<INI
[binaries]
c = 'clang'
ar = 'ar'
strip = 'strip'
[built-in options]
c_args = ['-arch', '$MAC_ARCH', '-mmacosx-version-min=$MACOS_MINIMUM']
c_link_args = ['-arch', '$MAC_ARCH', '-mmacosx-version-min=$MACOS_MINIMUM']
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
git init -q "$WORK/src/x264"
git -C "$WORK/src/x264" fetch -q --depth 1 https://code.videolan.org/videolan/x264.git "$X264_COMMIT"
git -C "$WORK/src/x264" -c advice.detachedHead=false -c core.autocrlf=false checkout -q FETCH_HEAD
git -C "$WORK/src/x264" archive --format=tar.gz --prefix="x264-$X264_COMMIT/" -o "$SOURCES/x264-$X264_COMMIT.tar.gz" FETCH_HEAD
for archive in ffmpeg-$FFMPEG_VERSION.tar.xz dav1d-$DAV1D_VERSION.tar.xz lame-$LAME_VERSION.tar.gz; do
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
  --enable-gpl --enable-zlib --enable-libx264 --enable-libmp3lame --enable-libdav1d \
  ${FFMPEG_PLATFORM[@]+"${FFMPEG_PLATFORM[@]}"} \
  && make -j"$JOBS" ffmpeg"$EXE" ffprobe"$EXE")

for program in ffmpeg ffprobe; do
  cp "$WORK/src/ffmpeg-$FFMPEG_VERSION/$program$EXE" "$OUT/duct-$program-$TARGET$EXE"
done
mkdir -p "$OUT/licenses"
cp "$WORK/src/ffmpeg-$FFMPEG_VERSION/COPYING.GPLv2" "$OUT/licenses/ffmpeg-and-x264-GPL-2.0.txt"
cp "$WORK/src/lame-$LAME_VERSION/COPYING" "$OUT/licenses/lame-LGPL-2.0.txt"
cp "$WORK/src/dav1d-$DAV1D_VERSION/COPYING" "$OUT/licenses/dav1d-BSD-2-Clause.txt"
rm -rf "$WORK" "$OUT/meson-$TARGET.ini"
ls -l "$OUT"
