#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "$(uname -s)" != Darwin ]]; then
  echo "请在 macOS 上运行打包脚本。" >&2
  exit 1
fi

mkdir -p "$root/.workflow"
stage="$(mktemp -d "$root/.workflow/launcher-build.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
cd "$root/launcher"
version="$(node -p 'require("../web/package.json").version')"
app="$stage/灵途快剪.app"
exe="$stage/Lingtu-QuickCut-Windows-x64.exe"
icon="$root/web/dashboard/quickcut-icon.png"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$stage/QuickCut.iconset" "$stage/windows"

sips -s format ico "$icon" --out "$stage/QuickCut.ico" >/dev/null
cp ./*.go go.mod "$stage/windows/"
go run github.com/akavel/rsrc@v0.10.2 -arch amd64 -ico "$stage/QuickCut.ico" -o "$stage/windows/rsrc_windows_amd64.syso"
(
  cd "$stage/windows"
  CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags '-s -w -H=windowsgui' -o "$exe" .
)
for arch in arm64 amd64; do
  CGO_ENABLED=0 GOOS=darwin GOARCH="$arch" go build -trimpath -ldflags '-s -w' -o "$stage/quickcut-$arch" .
done
lipo -create "$stage/quickcut-arm64" "$stage/quickcut-amd64" -output "$app/Contents/MacOS/quickcut"

for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$icon" --out "$stage/QuickCut.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$((size * 2))" "$((size * 2))" "$icon" --out "$stage/QuickCut.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$stage/QuickCut.iconset" -o "$app/Contents/Resources/QuickCut.icns"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDisplayName</key><string>灵途快剪</string>
  <key>CFBundleName</key><string>灵途快剪</string>
  <key>CFBundleExecutable</key><string>quickcut</string>
  <key>CFBundleIdentifier</key><string>cn.ailingtu.quickcut</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>CFBundleIconFile</key><string>QuickCut.icns</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
swift "$root/launcher/set-finder-icon.swift" "$app/Contents/Resources/QuickCut.icns" "$exe"

installed_app="$root/灵途快剪.app"
previous_app="$stage/previous.app"
if [[ -e "$installed_app" ]]; then
  mv "$installed_app" "$previous_app"
fi
if ! mv "$app" "$installed_app"; then
  if [[ -e "$previous_app" ]]; then
    mv "$previous_app" "$installed_app"
  fi
  exit 1
fi
mv -f "$exe" "$root/"
printf '%s\n' "$installed_app" "$root/Lingtu-QuickCut-Windows-x64.exe"
