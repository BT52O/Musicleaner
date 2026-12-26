// Musicleaner's background part: finds a sharper cover for a song or album, and its animated cover
// if there is one. The page can't ask other sites itself; this can.
import { sameRelease, scoreSong, scoreAlbum, queryFor, bare, norm } from "./match.js";
import { PLAYLISTS, motionOn, releaseDays, SOURCES } from "./sources.js";
import { sendFeedback } from "./feedback.js";
import { picture, print, alike, detail, dataUrl } from "./pictures.js";

const SAME = 0.93;                       // how alike two pictures must be to count as one cover
const SAME_PLAYLIST = 0.985;             // the same for playlist covers, whose names say nothing about the picture
const SHARPER = 1.25;                    // how much more fine detail a new cover must have
const BLURRY = 0.75;                     // a cover whose finest layer is this weak may be a blown-up one
const DAY = 864e5;
const OURS = /^https:\/\/(lh\d|yt\d)\.(googleusercontent\.com|ggpht\.com)\//;

// only those whose picture really is the one YouTube Music shows
async function sameCover(v, list) {
  const mine = print((await picture(v.now)).bmp);
  const ok = await Promise.all(list.map(c => picture(c.small).then(p => alike(mine, print(p.bmp)) >= SAME, () => false)));
  return list.filter((c, i) => ok[i]);
}

const large = v => v.now.replace(/=[^=/]*$/, "=s1200");

// Everything runs at once and each picture is looked at as soon as its address is known: small copy
// (is it the same picture?), then one of about 1200 pixels (is it sharper?). The first that is sharp
// through and through ends the search a moment later; slow or busy services aren't waited for.
// Covers whose song or playlist is named like the song go first.
const GRACE = 1200, ENOUGH = 15000, LAST = 30000;
async function look(v) {
  const score = v.kind === "album" ? scoreAlbum : scoreSong, [q, wider] = queryFor(v);
  const failed = [], seen = [], known = new Set(), todo = [];
  let answered = 0, good = 0, busy = 0, searching = 0, over = false, finish;
  const ended = new Promise(r => { finish = () => { over = true; r(); }; });
  const own = Promise.all([picture(v.now).then(p => print(p.bmp)), picture(large(v)).then(p => detail(p.blob))]);
  own.catch(finish);

  async function check(c) {
    const [mine, now] = await own, small = await picture(c.small);
    if (over || (c.score ? alike(mine, print(small.bmp)) < SAME : alike(mine, print(small.bmp), 12) < SAME_PLAYLIST)) return;
    const p = await picture(c.mid);
    p.bmp.close();
    if (over || p.width < 480 || Math.abs(p.width / p.height - 1) > 0.06) return;
    const d = await detail(p.blob);
    if (d.fine <= now.fine * SHARPER) return;
    seen.push({ ...c, blob: p.blob, width: p.width, fine: d.fine });
    if (d.ratio >= BLURRY) setTimeout(finish, GRACE);
  }
  const idle = () => { if (!busy && !searching && !todo.length) finish(); };
  function work() {
    while (busy < 16 && todo.length && !over) { busy++; check(todo.shift()).catch(() => {}).finally(() => { busy--; work(); idle(); }); }
  }
  function add(list) {
    for (const c of list) if (!known.has(c.small)) { known.add(c.small); todo.push(c); }
    todo.sort((a, b) => (b.score || b.named) - (a.score || a.named));
    work();
  }
  const search = job => { searching++; return job.catch(() => {}).finally(() => { searching--; idle(); }); };
  const songs = query => Promise.all(Object.keys(SOURCES).map(n => search(SOURCES[n](query).then(list => {
    answered++;
    const fit = list.map((c, rank) => { c = { ...c, artists: c.artists.filter(Boolean), rank, source: n }; return { ...c, score: score(v, c) }; }).filter(c => c.score > 0);
    good += fit.length;
    add(fit);
  }, e => { failed.push(`${n}: ${e?.message || e}`); }))));

  search(songs(q).then(() => { if (good < 3 && wider && !over) { answered = 0; return songs(wider); } }));
  // a blown-up cover: people often use a cover they like for a playlist, from a better copy
  // (成都: every service had the same small picture, a NetEase playlist had it at 2448px)
  search(own.then(([, now]) => now.ratio < BLURRY && Promise.all(PLAYLISTS.map(p => search(p.find(q).then(list => {
    const title = bare(v.title);
    add(list.map(c => ({ ...c, source: p.name, named: norm(c.title).includes(title) ? 60 : 10 })));
  }, e => { failed.push(`${p.name}: ${e?.message || e}`); }))))));
  const soon = setTimeout(() => { if (seen.length) finish(); }, ENOUGH), late = setTimeout(finish, LAST);
  await ended;
  clearTimeout(soon); clearTimeout(late);
  if (searching) failed.push("some were slow");
  await own;                                 // YouTube Music's own picture didn't load: an error, not "nothing found"
  return { best: await largest(seen), answered, failed };
}

// Among about equally sharp ones the largest wins. Only these are fetched at full size.
async function largest(seen) {
  const top = Math.max(0, ...seen.map(p => p.fine));
  const close = seen.filter(p => p.fine >= top * 0.85).sort((a, b) => b.fine - a.fine).slice(0, 3);
  const full = await Promise.all(close.map(async c => {
    for (const url of c.big) {
      try { const p = await picture(url); p.bmp.close(); if (p.width >= 480) return { url, width: p.width, blob: p.blob, source: c.source }; } catch (e) { /* next size */ }
    }
    return { url: c.mid, width: c.width, blob: c.blob, source: c.source };
  }));
  return full.sort((a, b) => b.width - a.width || b.blob.size - a.blob.size)[0] || null;
}

// The address found is remembered; "nothing found" is asked again after a week,
// or a day if a service didn't answer. For the many covers
// in lists the services are only asked when YouTube Music's picture looks blurry; the song that is
// playing and the album that is open (`first`) are always looked up.
async function cover(v, first) {
  // c1: = found or not before 3.28, which also looks at playlist covers: only what was found still counts
  const id = "c2:" + v.key, was = "c1:" + v.key, old = (await chrome.storage.local.get(was))[was];
  const had = (await chrome.storage.local.get(id))[id] || (old?.url || old?.fine ? old : null);
  const keep = r => chrome.storage.local.set({ [id]: { ...r, at: Date.now() } });
  if (had?.url) {
    try { const p = await picture(had.url); return { url: await dataUrl(p.blob), width: p.width, source: had.source }; } catch (e) { /* moved: look again */ }
  } else if (had && !(had.fine && first) && Date.now() - had.at < (had.again || 7) * DAY) return null;
  if (!first && (await detail((await picture(large(v))).blob)).ratio >= BLURRY) { await keep({ fine: true }); return null; }
  const { best, answered, failed } = await look(v);
  if (failed.length) console.info("Musicleaner covers, no answer from", failed.join("; "));
  if (best) await keep({ url: best.url, source: best.source });
  else if (answered >= 4) await keep(failed.length ? { again: 1 } : {});   // a service was busy: try tomorrow
  return best && { url: await dataUrl(best.blob), width: best.width, source: best.source };
}

// The animated cover of the album a song is on, from Apple Music: { films: [its versions, best first] }.
// Same rules for remembering. "m1:" is from before 4.66, when only the 1080 version was kept: a "none" there
// still counts, an address is looked up again and used only when Apple doesn't answer.
async function motion(v) {
  const id = "m2:" + v.key, old = "m1:" + v.key, kept = await chrome.storage.local.get([id, old]), had = kept[id] || (kept[old]?.url ? null : kept[old]);
  if (had && (had.films || Date.now() - had.at < 7 * DAY)) return had.films ? { films: had.films } : null;
  const pages = new Set(); let answered = false;
  for (const name of Object.keys(SOURCES).filter(n => n.startsWith("Apple"))) {
    for (const q of queryFor(v)) {
      const found = await SOURCES[name](q).catch(() => null);
      if (!found) continue;
      answered = true;
      const good = found.map((c, rank) => ({ ...c, rank })).filter(c => c.page && scoreSong(v, c) > 0);
      for (const c of await sameCover(v, good)) {
        if (pages.has(c.page) || pages.size >= 4) continue;
        pages.add(c.page);
        const films = await motionOn(c.page).catch(() => null);
        if (films) { await chrome.storage.local.set({ [id]: { films, at: Date.now() } }); await chrome.storage.local.remove(old); return { films }; }
      }
      if (good.length) break;
    }
  }
  if (kept[old]?.url) return { films: [{ url: kept[old].url }] };
  if (answered) await chrome.storage.local.set({ [id]: { at: Date.now() } });
  return null;
}

// The day an album came out: { day: "2025-08-27" }, or { day: "" } when no release, or two different ones, fit.
// The page remembers it.
async function released(v) {
  const fit = (await releaseDays(v, (title, artist) => sameRelease(v, title, artist || ""))).filter(r => r.day.startsWith(v.year + "-") && !r.day.endsWith("-01-01"));
  let days = new Set(fit.map(r => r.day));
  // a single and an album of the same name: the number of songs tells them apart
  if (days.size > 1 && v.tracks) days = new Set(fit.filter(r => r.tracks === v.tracks).map(r => r.day));
  return { day: days.size === 1 ? [...days][0] : "" };
}

// covers in lists wait their turn, two at a time; the song that is playing never waits
let running = 0; const line = [];
const turn = () => { while (running < 2 && line.length) { running++; line.shift()().finally(() => { running--; turn(); }); } };

function clean(v) {
  if (!v || !["song", "album"].includes(v.kind)) return null;
  const s = x => String(x || "").slice(0, 200);
  const out = { kind: v.kind, key: s(v.key), title: s(v.title), artist: s(v.artist), album: s(v.album), seconds: +v.seconds || 0, now: s(v.now) };
  if (!out.key || !out.title || !OURS.test(out.now)) return null;
  return out;
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "ml-feedback") {
    sendFeedback(msg.v).then(reply, e => { console.info("Musicleaner feedback:", e); reply(false); });
    return true;
  }
  if (msg?.type === "ml-date") {
    const s = x => String(x || "").slice(0, 200), v = { artist: s(msg.v?.artist), album: s(msg.v?.album), year: s(msg.v?.year), tracks: +msg.v?.tracks || 0 };
    if (!v.artist || !v.album || !/^\d{4}$/.test(v.year)) return false;
    released(v).then(reply, e => { console.info("Musicleaner dates:", e); reply(null); });
    return true;
  }
  const find = { "ml-cover": cover, "ml-motion": motion }[msg?.type], v = find && clean(msg.v);
  if (!v) return false;
  const job = () => find(v, !!msg.first).then(reply, e => { console.info("Musicleaner covers:", e); reply(null); });
  if (msg.first) job(); else { line.push(job); turn(); }
  return true;
});
