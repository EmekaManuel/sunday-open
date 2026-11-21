#!/bin/sh
# Renders the brand assets from assets/*.html with headless Chrome (needs network for Google Fonts).
# Outputs: docs/img/banner.png, docs/img/social-preview.png, docs/img/mark.png, public/og.png, public/favicon.svg
set -e
cd "$(dirname "$0")/.."
CH="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
shot() { "$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=${4:-1} --window-size=$2 --virtual-time-budget=15000 --screenshot="$1" "file://$PWD/assets/$3" >/dev/null 2>&1; echo "wrote $1"; }
shot docs/img/banner.png 1600,400 banner.html
shot docs/img/social-preview.png 1280,640 social.html
shot docs/img/mark.png 512,512 mark.html
cp docs/img/social-preview.png public/og.png
