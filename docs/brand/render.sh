#!/usr/bin/env bash
# Renders the Namelien icon and banner to PNG with headless Chrome (fonts come from Next.js's Geist).
set -euo pipefail
cd "$(dirname "$0")"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
shot() { "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor="$4" \
  --window-size="$2" --virtual-time-budget=2000 --screenshot="$PWD/$3" "file://$PWD/$1" 2>/dev/null; }
printf '<html><body style="margin:0"><img src="../icon.svg" style="display:block;width:512px;height:512px"></body></html>' > src/icon.html
shot src/icon.html 512,512 icon-512.png 1
shot src/icon.html 512,512 icon-1024.png 2
shot src/banner.html 1200,630 banner.png 2
shot src/banner-light.html 1200,630 banner-light.png 2
magick icon-512.png -resize 32x32 ../../packages/nextjs/public/favicon.png
# The link-preview (Open Graph) image the site metadata points at.
magick banner.png -resize 1200x630 -quality 90 ../../packages/nextjs/public/thumbnail.jpg
rm src/icon.html
echo "Rendered icon-512.png, icon-1024.png, banner.png, the site favicon and its link-preview image."
