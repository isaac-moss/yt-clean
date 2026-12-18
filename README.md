# yt-clean

Cleanup for YouTube in Safari on iOS, made for wBlock alongside its built-in Tube Cleaner script.

Import this one URL into wBlock:

    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/YouTube-Clean.user.js

What it does:

- Liquid Glass and iOS-menu styling for Tube Cleaner's SB and quality buttons, its quality menu, SponsorBlock panel and skip notice (and for the SponsorBlock extension's notices, if you use that instead)
- Opens Shorts in the normal player
- Removes ad data before YouTube's player sees it, and skips any ad that still plays

Settings are at the top of the file. Native-controls mode is off by default because Tube Cleaner already does it.

## X (Twitter)

Import this URL into wBlock too:

    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/X-Clean.user.js

It strips promoted posts, promoted accounts and promoted trends out of X's data before the page draws them (no gaps), and hides any post that still shows up as an ad: no timestamp (only ads lack one), an ad link (`twclid=`), X's ad marker or an "Ad" label. It works with X's strict Content-Security-Policy: wBlock runs it in its content world and it puts its data filter into the page itself.

Outbound links skip X's t.co redirect, and youtu.be links go straight to youtube.com/watch.

Backup that works even if the userscript isn't running — add this as a custom filter list in wBlock:

    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/X-Clean-filters.txt

## Skip short links (every site)

Import this URL into wBlock:

    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/Skip-Short-Links.user.js

On any site, `youtu.be` links are rewritten to `www.youtube.com/watch?v=…` (keeping the start time, dropping the `si=` tracking), so they skip the youtu.be redirect that often never loads on iOS.

## Meituan mini app (WeChat)

Import this URL into wBlock:

    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/Meituan-MiniApp.user.js

Opening a `dpurl.cn` share link lands on Dianping's "open in app" page. The script catches that page's attempt to open the Meituan app and shows a sheet to open the same page in the Meituan mini program in WeChat instead (or the app, or copy the link). Set `autoOpen: true` at the top of the file to skip the sheet.
