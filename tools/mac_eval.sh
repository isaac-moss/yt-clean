#!/bin/zsh
# Run JS in Safari's front YouTube tab on this Mac (needs Safari > Settings > Developer >
# "Allow JavaScript from Apple Events"). usage: tools/mac_eval.sh '<expression>'  (or stdin)
# The expression's value is JSON-stringified.
expr=${1:-$(cat)}
# YouTube's Trusted Types policy forbids eval, so the expression is spliced in as code
js="(() => { try { return JSON.stringify(($expr)); } catch (e) { return 'ERR ' + e; } })()"
osascript - "$js" <<'OSA'
on run argv
  tell application "Safari"
    repeat with t in tabs of front window
      if URL of t contains "youtube.com" then
        if (index of t) is (index of current tab of front window) then return do JavaScript (item 1 of argv) in t
      end if
    end repeat
    return do JavaScript (item 1 of argv) in current tab of front window
  end tell
end run
OSA
