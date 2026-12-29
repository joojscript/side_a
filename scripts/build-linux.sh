#!/usr/bin/env bash
# Builds the Linux packages (.deb and a relocatable .tar.gz, plus an .AppImage for x64 and i686) for one
# architecture.
#
# Everything is cross-compiled from an x86-64 machine inside a Debian 12 container, because that is
# the oldest-glibc system that still offers WebKitGTK 4.1 for every architecture we ship, including
# 32-bit x86 (i386), which Ubuntu does not package the development files for.
#
# The AppImage carries WebKitGTK, GTK and GStreamer inside it, so it runs on machines where those packages are
# missing or too old (or, on 32-bit x86, not packaged at all). linuxdeploy has to execute the binaries it
# bundles, so an AppImage can only be built for architectures the x86-64 host runs natively: x64 and i686.
#
# Prerequisites: Docker, and `node scripts/prepare-desktop.mjs --target <triple>` for the target
# (the matching Node and yt-dlp must already be in src-tauri/resources).
#
# Usage: scripts/build-linux.sh <x64|arm64|armv7l|i686> [debug]
# Output: dist-linux/side-a-<version>-linux-<arch>.{deb,tar.gz,AppImage}   (VERSION env sets the version)
set -euo pipefail

arch="${1:?usage: build-linux.sh <x64|arm64|armv7l|i686> [debug]}"
profile="${2:-release}"

if [ -z "${IN_CONTAINER:-}" ]; then
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  exec docker run --rm --platform linux/amd64 \
    -e IN_CONTAINER=1 -e VERSION="${VERSION:-}" \
    -v "$PWD":/work -w /work debian:bookworm \
    bash scripts/build-linux.sh "$@"
fi

case "$arch" in
  x64)    target=x86_64-unknown-linux-gnu;       deb=amd64; triplet=x86_64-linux-gnu;     linker=gcc;                 cross="" ;;
  arm64)  target=aarch64-unknown-linux-gnu;      deb=arm64; triplet=aarch64-linux-gnu;    linker=aarch64-linux-gnu-gcc; cross="gcc-aarch64-linux-gnu" ;;
  armv7l) target=armv7-unknown-linux-gnueabihf;  deb=armhf; triplet=arm-linux-gnueabihf;  linker=arm-linux-gnueabihf-gcc; cross="gcc-arm-linux-gnueabihf" ;;
  i686)   target=i686-unknown-linux-gnu;         deb=i386;  triplet=i386-linux-gnu;       linker=/usr/local/bin/gcc-m32; cross="gcc-multilib" ;;
  *) echo "unknown architecture: $arch" >&2; exit 1 ;;
esac
# The architectures whose AppImage can be built here (see above).
appimage=""
case "$arch" in x64|i686) appimage=1 ;; esac
tauri_cli_version="$(sed -n 's/.*"@tauri-apps\/cli": *"[\^~]*\([0-9][0-9.]*\)".*/\1/p' package.json)"
node_version=22.24.0

export DEBIAN_FRONTEND=noninteractive
[ "$deb" = amd64 ] || dpkg --add-architecture "$deb"
apt-get update -qq
if [ "$deb" != amd64 ]; then
  # The foreign -dev packages depend on gobject-introspection for that architecture, which in turn wants
  # a whole foreign build-essential and cannot be installed next to the native one. Cross-compiling needs
  # only headers, libraries and .pc files, never the introspection tools, so satisfy it with an empty package.
  version="$(apt-cache policy gobject-introspection | awk '/Candidate/ {print $2}')"
  mkdir -p /tmp/placeholder/DEBIAN
  printf 'Package: gobject-introspection\nVersion: %s\nArchitecture: %s\nMaintainer: none <none@localhost>\nDescription: placeholder, see scripts/build-linux.sh\n' "$version" "$deb" > /tmp/placeholder/DEBIAN/control
  dpkg-deb -b /tmp/placeholder /tmp/placeholder.deb >/dev/null
  dpkg -i /tmp/placeholder.deb >/dev/null
fi
# shellcheck disable=SC2086
apt-get install -y -qq --no-install-recommends \
  ca-certificates curl xz-utils file dpkg-dev build-essential pkg-config $cross \
  "libwebkit2gtk-4.1-dev:$deb" "libgtk-3-dev:$deb" "librsvg2-dev:$deb" "libxdo-dev:$deb" "libssl-dev:$deb"
if [ -n "$appimage" ]; then
  # patchelf is a build tool for the GStreamer step (it runs on the host, so it is not a foreign package).
  # What the AppImage bundles to play media: the app plays H.264/AAC karaoke videos, which needs libav.
  apt-get install -y -qq --no-install-recommends patchelf \
    "gstreamer1.0-plugins-base:$deb" "gstreamer1.0-plugins-good:$deb" "gstreamer1.0-libav:$deb" "gstreamer1.0-gl:$deb"
fi

# A 32-bit x86 target on a 64-bit host just needs gcc in -m32 mode.
printf '#!/bin/sh\nexec gcc -m32 "$@"\n' > /usr/local/bin/gcc-m32 && chmod +x /usr/local/bin/gcc-m32

curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable -t "$target" >/dev/null 2>&1
export PATH="$HOME/.cargo/bin:/opt/node/bin:$PATH"

# The Tauri CLI is a Node program with a native binary per host, so install it for this container
# rather than reusing whatever node_modules the checkout has (it may belong to another OS).
mkdir -p /opt/node && curl -fsSL "https://nodejs.org/dist/v$node_version/node-v$node_version-linux-x64.tar.xz" | tar -xJ -C /opt/node --strip-components=1
npm install --silent --prefix /opt/tauri-cli "@tauri-apps/cli@$tauri_cli_version"

export CARGO_TARGET_DIR=/tmp/target
export PKG_CONFIG_ALLOW_CROSS=1
if [ "$deb" != amd64 ]; then
  export PKG_CONFIG_PATH="/usr/lib/$triplet/pkgconfig:/usr/share/pkgconfig"
  var="CARGO_TARGET_$(echo "$target" | tr 'a-z-' 'A-Z_')_LINKER"
  export "$var=$linker"
  export "CC_$(echo "$target" | tr - _)=$linker"
fi

bundles=deb
if [ -n "$appimage" ]; then
  bundles=deb,appimage
  # linuxdeploy and its plugins look for libraries in the host's own multiarch folder, which is the 64-bit one
  # even when building the 32-bit app. There is no FUSE in the container, so the tools unpack themselves to run.
  export LD_GTK_LIBRARY_PATH="/usr/lib/$triplet"
  export GSTREAMER_PLUGINS_DIR="/usr/lib/$triplet/gstreamer-1.0"
  export GSTREAMER_HELPERS_DIR="/usr/lib/$triplet/gstreamer1.0/gstreamer-1.0"
  export APPIMAGE_EXTRACT_AND_RUN=1
fi
flags=(--target "$target" --bundles "$bundles")
# Without this the bundler hides linuxdeploy's output, which is the only place its failures are explained.
[ -z "$appimage" ] || flags+=(--verbose)
[ "$profile" = debug ] && flags+=(--debug)
[ -n "${VERSION:-}" ] && flags+=(--config "{\"version\":\"$VERSION\"}")
node /opt/tauri-cli/node_modules/@tauri-apps/cli/tauri.js build "${flags[@]}"

version="${VERSION:-$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' src-tauri/tauri.conf.json | head -1)}"
bundle="$CARGO_TARGET_DIR/$target/$profile/bundle/deb"
out="dist-linux"
mkdir -p "$out"
cp "$bundle"/*.deb "$out/side-a-$version-linux-$arch.deb"
[ -z "$appimage" ] || cp "$CARGO_TARGET_DIR/$target/$profile/bundle/appimage/"*.AppImage "$out/side-a-$version-linux-$arch.AppImage"

# A portable archive: unpack it anywhere and run bin/side-a. The app finds its files in ../lib/<name>.
stage="$(mktemp -d)"
dpkg-deb -x "$out/side-a-$version-linux-$arch.deb" "$stage"
tar -C "$stage/usr" -czf "$out/side-a-$version-linux-$arch.tar.gz" bin lib
ls -l "$out"
