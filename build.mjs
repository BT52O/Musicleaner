// Builds the Musicleaner Chrome extension from the files in src/:
//   node build.mjs <version>
// Edit the files in src/; nothing in extension/ is edited by hand.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, "src");
const out = path.join(here, "extension");
const version = process.argv[2];
if (!/^\d+(\.\d+)+$/.test(version || "")) throw new Error("usage: node build.mjs 3.21");

const HOSTS = ["u.y.qq.com", "y.gtimg.cn", "qpic.y.qq.com", "music-file.y.qq.com", "music.163.com", "*.music.126.net", "*.kuwo.cn", "www.melon.com", "cdnimg.melon.co.kr",
  "itunes.apple.com", "music.apple.com", "mvod.itunes.apple.com", "*.mzstatic.com", "api.deezer.com", "*.dzcdn.net", "*.googleusercontent.com", "*.ggpht.com",
  "docs.google.com"];      // the Feedback page's Google Form (feedback.js)

const css = fs.readFileSync(path.join(src, "theme.css"), "utf8");
const script = fs.readFileSync(path.join(src, "script.js"), "utf8");
fs.mkdirSync(out, { recursive: true });

fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify({
  manifest_version: 3,
  name: "Musicleaner for YouTube Music",
  version,
  description: "A cleaner look for YouTube Music, with full-size covers and lyrics that follow the song.",
  minimum_chrome_version: "135",
  icons: { 16: "icon-16.png", 48: "icon-48.png", 128: "icon-128.png" },
  // covers from other music services, and the Google Form for feedback: only these sites are ever asked, and only by covers.js and feedback.js
  permissions: ["storage"],
  host_permissions: HOSTS.map(h => `https://${h}/*`),
  background: { service_worker: "covers.js", type: "module" },
  content_scripts: [
    { matches: ["https://music.youtube.com/*"], js: ["bridge.js"], run_at: "document_start" },
    { matches: ["https://music.youtube.com/*"], js: ["theme.js"], run_at: "document_start" },
    // MAIN world: the script reads YouTube Music's own page data, and the covers you uploaded live
    // in the page's storage (IndexedDB "musicleaner"), the same place the Tampermonkey script used
    { matches: ["https://music.youtube.com/*"], js: ["script.js"], run_at: "document_start", world: "MAIN" },
  ],
}, null, 2) + "\n");

// The theme goes in as the page's last <style>, where Better Lyrics put it: a "css" entry in the
// manifest would load before YouTube Music's own styles and lose every tie with them.
fs.writeFileSync(path.join(out, "theme.js"), `(() => {
  "use strict";
  const CSS = ${JSON.stringify(css)};
  const style = document.createElement("style");
  style.id = "musicleaner-style";
  style.textContent = CSS;

  let moves = 0;
  function place() {
    const head = document.head;
    if (!head) { if (!style.isConnected) document.documentElement.append(style); return; }
    // stay after every other stylesheet; the cap stops a tug of war with another extension
    let last = head.lastElementChild;
    while (last && last !== style && !last.matches("style, link[rel~=stylesheet]")) last = last.previousElementSibling;
    if (last !== style && (style.parentNode !== head || moves++ < 200)) head.append(style);
    // an old copy of the theme still pasted in Better Lyrics is switched off
    const old = document.getElementById("blyrics-custom-style");
    if (old && old.textContent.slice(0, 400).includes("Musicleaner")) old.media = "not all";
  }
  place();
  const watch = new MutationObserver(place);
  watch.observe(document.documentElement, { childList: true });
  const onHead = () => {
    if (!document.head) return;
    place();
    watch.disconnect();
    watch.observe(document.head, { childList: true, subtree: true });   // subtree: Better Lyrics rewrites its style's text
  };
  if (document.head) onHead();
  else {
    const wait = new MutationObserver(() => { if (document.head) { wait.disconnect(); onHead(); } });
    wait.observe(document.documentElement, { childList: true });
  }
})();
`);
for (const f of ["covers.js", "sources.js", "match.js", "hanzi.js", "pictures.js", "feedback.js", "bridge.js"]) fs.copyFileSync(path.join(src, f), path.join(out, f));
for (const n of [16, 48, 128]) fs.copyFileSync(path.join(src, `icon-${n}.png`), path.join(out, `icon-${n}.png`));
fs.writeFileSync(path.join(out, "script.js"), `// Musicleaner for YouTube Music ${version}\n` + script);
console.log("built", version, fs.readdirSync(out).join(" "));
