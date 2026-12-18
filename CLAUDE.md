# YouTube Clean (iOS) — project notes for Claude Code

This file carries over the context from a long claude.ai chat where the script was built (v4.0 → v4.25).

## What this is
`YouTube-Clean.user.js` is a userscript loaded into **wBlock** on iOS Safari (by raw GitHub URL, auto-updates from `main`).
It restyles wBlock's built-in **Tube Cleaner** YouTube UI so it looks and behaves like native iOS 26 (Liquid Glass):
- SponsorBlock settings button (sliders glyph) + quality button, centred at the top of Safari's native video player, synced exactly with Safari's control visibility (fade in 0.1 s / out 0.25 s, instant hide on fullscreen).
- Quality picker = Safari's **native** `<select>` menu (optgroup "Video Quality"), opened from a 1 px-tall strip across the button row (avoids the black snapshot box).
- SponsorBlock panel = Tube Cleaner's `.wblock-tc-sponsor-menu`, restyled as an iOS glass popover; value dropdowns open Safari's **native** select menu docked to the panel's right edge (iOS centres a select's menu on the point it opens from; point = panel.right − menuWidth/2, min width 250).
- Native "Video Quality" submenu inside Safari's ⋯ player menu via a `<track kind="chapters" label="Video Quality">` (only shows when the video has no real chapters).
- Plus ad pruning, Shorts → /watch redirect (sessionStorage loop guard).

Deploy = edit, bump `@version` + `VERSION` const together, commit, push to `main`. wBlock pulls the raw URL.
Every commit message ends with the attribution lines Claude Code adds.

## Code layout (single file)
- CSS lives in one JSON string `const CSS = "..."`. Edit it by parsing: `json.loads` the string, replace, `json.dumps` back (see git history for the pattern). Tube Cleaner styles inline, so rules need `!important`; WAAPI animations can't override `!important`, which is why the panel's radius/blur/fill go through registered `@property` vars (`--ytc-rx/--ytc-ry/--ytc-blur/--ytc-fk`).
- Menu motion: `morphIn` (waits 2 rAF for the panel to settle, then `morphInNow`) and `morphOut` (ghost clone).
- `openSelectAt(sel, x, y, w, h)`: moves a select out to the page as a tiny fixed element, focuses it; a top scrim swallows the dismiss tap without blurring (blurring killed iOS's dismiss animation).

## User preferences (hard-won — keep them)
- Native iOS menus wherever possible. Do NOT replace native selects with drawn menus (user reacted strongly).
- One settings panel only (gear/sliders opens it). No close button. Header pinned with hairline; "Reset to Defaults" red, scrolls with list.
- iOS sizes: 17 pt body, 44 pt rows, 50 pt switch rows, 63×28 switches; selected = checkmark only, not bold.
- Dismiss taps must only dismiss (never press anything underneath, never toggle video controls).
- Button glyph colour = Safari's: rgba(255,255,255,0.75) + `mix-blend-mode: plus-lighter`.
- Goal: 1:1 with Safari's native menu (glass, corners, open/close motion). User compares screen recordings frame by frame.

## Measured from the user's iPhone screen recordings (iOS 26, 3× screen, 60 fps)
- Corner radius of native menu: **34 pt** (circular fit).
- Glass over dark video: composite ≈ 0.40 × backdrop(blurred ≈ 14.5–15.5 pt) + ~29.6/255 grey, neutral-warm. Current CSS: `blur(14.5px) saturate(160%)`, fill `rgba(61,60,59,0.61)`. User's last note: blur bleed slightly too soft → sharper.
- Native open (≈440 ms): grows from the tapped button; bottom edge leads, top dips ~16% of height then rises; sides overshoot ~3%, bottom ~6%. Starts as a near-clear **oval** that thickens into frosted glass and eases into the 34 pt rect over ~200–230 ms; items come in soft and sharpen. Table `OPEN_TRACE` in the script.
- Native close: uniform shrink about its own centre to ~0.28 in ~100 ms while fading (`CLOSE_S`/`CLOSE_O`).
- Native select menu over the panel opens from the tap point, centred horizontally, top ≈ point + 2 pt.

## Where it stands / next step
User feels the open animation is still far off and wants a faster loop. Plan agreed: **automate on this Mac with the iOS Simulator**:
1. Boot an iPhone 17 Pro / iOS 26 simulator (`xcrun simctl`).
2. Drive Safari via `safaridriver` (Remote Automation) or `simctl openurl`; inject Tube Cleaner (https://raw.githubusercontent.com/0xCUB3/wBlock-userscripts/main/packages/tube-cleaner/dist/tube-cleaner.user.js) + this script at page load (wBlock can't be installed in the simulator).
3. Tap with `idb ui tap` (or XCUITest): quality button (native menu) and the sliders button (our panel), plus outside-tap dismissals.
4. Record with `xcrun simctl io booted recordVideo`, extract frames with ffmpeg (keep per-frame pts), trace both menus with `tools/trace_menu.py` (diff vs a menu-free frame → per-frame L/R/T/B, also measure corner radius, glass transmission slope/intercept vs a blurred background).
5. Adjust the script until the numbers match; verify on the real iPhone at the end.

`tools/trace_menu.py` usage: extract frames `ffmpeg -i rec.mp4 -vsync 0 f_%04d.png`, timestamps `ffprobe -select_streams v -show_entries frame=pts_time -of csv=p=0 rec.mp4 | tr -d , > pts.txt`, then `python3 tools/trace_menu.py <firstFrame> <lastFrame>` (frame 1 must be menu-free; prints bounds in pt).

## Device test loop (built 2026-12-05, replaces the simulator plan above)
Phone on USB, Web Inspector on, a YouTube watch page open.
- `ios_webkit_debug_proxy -c <UDID>:9222` → `node tools/cdp_eval.mjs '<js>'` runs JS in the visible YouTube tab (WebKit protocol: commands wrapped in `Target.sendMessageToTarget`; promises are polled via a page global).
- `loadDevBuild()` in `tools/cdp_eval.mjs` (`--dev` flag on the tools) reloads the tab with the local `YouTube-Clean.user.js` via `Page.setBootstrapScript` (needs `Page.enable` first); it runs before wBlock's copy, which then quits. Lasts until the next reload without the tool.
- `node tools/trace_panel.mjs open|close [--dev]`: clicks the sliders button / dismisses, samples the panel every frame (Safari runs rAF at 120 Hz), compares with `OPEN_TRACE`/`CLOSE_S`.
- `node tools/timeline_open.mjs`: WebKit Timeline around an open.
- `tools/record_iphone out.mov SECONDS iPhone` (build: `swiftc -O tools/record_iphone.swift -o tools/record_iphone`): live 60 fps 3× screen capture (CoreMediaIO screen-capture device, as QuickTime). `tools/capture.sh out.mov [--dev]` records while opening and closing the panel.
- Analysis: `tools/find_events.py` (when menus open/close), `tools/open_shape.py` (per-frame box + corner roundness), `tools/corner_trace.py --profile` (resting corner profile). Use ffmpeg `-fps_mode passthrough` so frame numbers match.
- Native "Video Quality" menu measured 2026-12-05 (iOS 27.0.1): resting corner ≈ 31 pt circular; open is a true ellipse for ~100 ms then rounds off by ~320 ms (`OPEN_ELLIPSE`); it grows from near its own centre (not the button), full width ~100–130 ms, bottom overshoot ~8 %. Its shadow is much smaller than ours.

## 2026-12-18 (4.36–4.37)
- iOS menus now open *below* the buttons (panel centred on the pair, quality menu centred under its own button), 4 pt below like Safari's. Panel labels follow the Mac cleanup in iOS title case; no title row (user asked for the Mac changes on iOS).
- Open/close re-traced from Safari's quality menu opened below its button: `OPEN_W/T/B/M/S/O/Z`, `CLOSE_SX/SY/O`. The shadow is drawn by `.ytc-open-shadow` while the clip-path animation runs (a clip-path cuts off box-shadow).
- `tools/native_session.mjs out.mov`: waits for the user's first tap on the quality button, then records until the taps are done or the tab leaves the screen. Frame grids: crop y 300–1740 px, native row on top.
- Mac: Safari's player menus open in one frame and fade out over ~230 ms (`MAC_FADE`); the Mac popups copy that.
- The inspector proxy can drop while record_iphone runs; restart it (it reports "Unable to attach … inspector" when the phone is locked).
