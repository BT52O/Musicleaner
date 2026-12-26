// Decides whether a song found on QQ Music, NetEase or Apple Music is the one YouTube Music shows.
import { TRAD, SIMP } from "./hanzi.js";

const toSimple = new Map([...TRAD].map((c, i) => [c, [...SIMP][i]]));

// one plain spelling: simplified characters, lower case, no accents, punctuation as single spaces
export function norm(s) {
  return [...String(s || "").normalize("NFKC")].map(c => toSimple.get(c) || c).join("")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase()
    .replace(/['’`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const LATIN = /[a-z0-9]/;
// where `needle` stands in `hay` as whole words (Chinese has no spaces, so anywhere will do there)
function find(hay, needle) {
  if (!needle) return -1;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    const a = hay[i - 1] || " ", b = hay[i + needle.length] || " ";
    if (!(LATIN.test(a) && LATIN.test(needle[0])) && !(LATIN.test(b) && LATIN.test(needle.at(-1)))) return i;
  }
  return -1;
}
const size = s => s.replace(/ /g, "").length;

// "歌名 (feat. X)" -> "歌名": what is in brackets is dropped, unless nothing else is left
export const bare = t => norm(String(t).replace(/[(（\[【].*?[)）\]】]/g, " ").replace(/\s(?:feat|ft)\.?\s.*$/i, "")) || norm(t);
// "周杰伦 (Jay Chou)" is known by both names
function names(artist) {
  const out = new Set([norm(artist)]);
  for (const p of String(artist).split(/[()（）\/、,，&]/)) if (size(norm(p)) > 1) out.add(norm(p));
  return [...out].filter(Boolean);
}
// the same release, not just one like it: a deluxe edition came out on another day
const edition = t => norm(String(t).replace(/ - (single|ep)$/i, "").replace(/\s*[(（[][^)）\]]*remaster[^)）\]]*[)）\]]/gi, ""));
export const sameRelease = (v, title, artist) => !!edition(v.album) && edition(v.album) === edition(title) && names(artist).some(n => names(v.artist).includes(n));
// A song from YouTube Music. The two covers are compared afterwards, so this only
// throws out what can't be it, and puts the likeliest first.
export function scoreSong(v, c) {
  const a = bare(v.title), b = bare(c.title);
  if (!a || !b || (a !== b && find(a, b) < 0 && find(b, a) < 0)) return 0;
  const mine = norm(v.artist), same = c.artists.flatMap(names).some(n => find(mine, n) >= 0 || find(n, mine) >= 0);
  return 50 + (a === b ? 20 : 0) + (same ? 20 : 0) + (v.album && bare(v.album) === bare(c.album) ? 15 : 0) - c.rank * 2;
}
// An album: its own name is what is compared
export function scoreAlbum(v, c) {
  return scoreSong({ ...v, album: "" }, { ...c, title: c.album });
}

export function queryFor(v) {
  const clean = bare(v.kind === "album" ? v.title.replace(/ - (?:single|ep)$/i, "") : v.title), who = norm(v.artist).replace(/ (?:topic|official|vevo)$/, "");
  return [...new Set([`${clean} ${who}`.trim(), clean])];
}
