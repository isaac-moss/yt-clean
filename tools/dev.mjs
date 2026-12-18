// Reload the phone's visible YouTube tab with the local YouTube-Clean.user.js (see loadDevBuild).
//   node tools/dev.mjs
import { youtubeTab, loadDevBuild } from './cdp_eval.mjs';
const c = await youtubeTab();
console.log('dev build loaded', await loadDevBuild(c));
c.close(); process.exit(0);
