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

It strips promoted posts, promoted accounts and promoted trends out of X's data before the page draws them (no gaps), and hides any post drawn without a timestamp (only ads lack one) or with X's ad marker or an "Ad" label.

Backup that works even if the userscript isn't running — add this as a custom filter list in wBlock:

    https://raw.githubusercontent.com/isaac-moss/yt-clean/main/X-Clean-filters.txt
