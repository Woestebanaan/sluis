#!/bin/bash
# Signs a built sluis app the way each place it's published asks (PLAN.md milestone 25;
# docs/notes/desktop.md, "What the try found"). `cargo tauri build` signs Node with the app's
# own entitlements and an identifier of its own, which is neither shape, so this runs after
# every build: build.mjs does it.
#
#   ./sign.sh store "path/to/sluis.app"   the Mac App Store's: sandboxed. Node gets just
#                                         app-sandbox and inherit, without the hardened runtime.
#   ./sign.sh cask  "path/to/sluis.app"   a Homebrew cask's: not sandboxed, the hardened runtime
#                                         on both, and Node with allow-jit, which it needs there.
#
# SIGN_IDENTITY names the certificate; without it the signature is ad hoc ("-"), which runs on
# this Mac only. `pnpm desktop:app cask --dmg` sets it to the Developer ID in the Keychain.
set -euo pipefail

shape="${1:-}"
app="${2:-}"
if [[ "$shape" != "store" && "$shape" != "cask" ]] || [[ ! -d "$app" ]]; then
  echo "Use: ./sign.sh store|cask path/to/the.app" >&2
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)/src-tauri"
identity="${SIGN_IDENTITY:--}"
# Notarizing asks for Apple's own timestamp in each signature; an ad hoc one can't have it.
timestamp="--timestamp"
if [[ "$identity" == "-" ]]; then timestamp="--timestamp=none"; fi
id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")"
node="$app/Contents/MacOS/sluis-node"
if [[ ! -x "$node" ]]; then
  echo "There's no Node at $node: this isn't a built sluis app." >&2
  exit 1
fi

# Inside out: the app's signature covers Node's, so Node is signed first.
if [[ "$shape" == "store" ]]; then
  codesign --force --sign "$identity" "$timestamp" --identifier "$id.node" --entitlements "$here/Node.entitlements" "$node"
  codesign --force --sign "$identity" "$timestamp" --entitlements "$here/Entitlements.plist" "$app"
else
  codesign --force --sign "$identity" "$timestamp" --options runtime --identifier "$id.node" --entitlements "$here/Node-jit.entitlements" "$node"
  codesign --force --sign "$identity" "$timestamp" --options runtime "$app"
fi

codesign --verify --strict --verbose=2 "$app"
echo "Signed for the $shape: $app"
