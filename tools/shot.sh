#!/bin/zsh
# Still of the iPhone screen (only while the YouTube tab is visible). usage: tools/shot.sh out.png [secs]
cd "${0:A:h}/.."
node tools/cdp_eval.mjs 'document.visibilityState' 2>/dev/null | grep -q visible || { echo "YouTube tab is not on screen"; exit 1; }
tmp=${1%.png}.mov
tools/record_iphone $tmp ${2:-1} iPhone >/dev/null 2>&1
ffmpeg -loglevel error -y -sseof -0.1 -i $tmp -frames:v 1 $1 && rm -f $tmp
