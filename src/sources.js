// The music services covers are looked up on. Each search returns
//   { title, artists, album, seconds, small, mid, big, source, page }
// small = a little picture for comparing, mid = one of about 1200 pixels for judging sharpness, big = addresses of the largest ones, best first.
const TIMEOUT = 9000;
async function get(url, params, init) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
  const r = await fetch(u, { credentials: "omit", signal: AbortSignal.timeout(TIMEOUT), ...init });
  if (!r.ok) throw new Error(`${u.host} ${r.status}`);
  return r;
}
const json = async (...a) => (await get(...a)).json();
const https = u => String(u || "").replace(/^http:/, "https:");
const text = s => String(s || "").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

// QQ Music often answers "busy" (code 2001, or an empty list) and is fine a moment later
async function qqSearch(q, type, count, part) {
  let d;
  for (let tries = 0; ; tries++) {
    d = await json("https://u.y.qq.com/cgi-bin/musicu.fcg", null, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comm: { ct: 19, cv: 1859, uin: "0" }, req: { module: "music.search.SearchCgiService", method: "DoSearchForQQMusicDesktop", param: { query: q, page_num: 1, num_per_page: count, search_type: type } } }),
    });
    if (d.req?.code === 0 && d.req.data?.body?.[part]?.list?.length) break;
    if (tries === 3) { if (d.req?.code) throw new Error("busy " + d.req.code); break; }
    await new Promise(r => setTimeout(r, 700 * (tries + 1)));
  }
  return d.req?.data?.body?.[part]?.list || [];
}

const qq = async q => {
  return (await qqSearch(q, 0, 10, "song")).filter(s => s.album?.mid).map(s => {
    const pic = n => `https://y.gtimg.cn/music/photo_new/T002R${n}x${n}M000${s.album.mid}.jpg`;
    return { title: s.title || s.name, artists: (s.singer || []).map(a => a.name), album: s.album.name, seconds: s.interval, small: pic(300), mid: pic(1200), big: [`https://y.gtimg.cn/music/photo_new/T002M000${s.album.mid}.jpg`, pic(1200), pic(800)] };
  });
};

const netease = async q => {
  const d = await json("https://music.163.com/api/cloudsearch/pc", { s: q, type: 1, limit: 10, offset: 0 });
  if (d.code && d.code !== 200) throw new Error("netease " + d.code);
  return (d.result?.songs || []).filter(s => s.al?.picUrl).map(s => {
    const pic = https(s.al.picUrl).split("?")[0];
    return { title: s.name, artists: (s.ar || []).flatMap(a => [a.name, ...(a.alias || [])]), album: s.al.name, seconds: Math.round((s.dt || 0) / 1000), small: pic + "?param=300y300", mid: pic + "?param=1200y1200", big: [pic] };
  });
};

const kuwo = async q => {
  const d = await json("https://www.kuwo.cn/search/searchMusicBykeyWord", { vipver: 1, client: "kt", ft: "music", cluster: 0, strategy: 2012, encoding: "utf8", rformat: "json", mobi: 1, issubtitle: 1, show_copyright_off: 1, pn: 0, rn: 10, all: q });
  return (d.abslist || []).filter(s => s.web_albumpic_short).map(s => {
    const rest = s.web_albumpic_short.replace(/^\d+\//, ""), pic = n => `https://img2.kuwo.cn/star/albumcover/${n}/${rest}`;
    return { title: text(s.SONGNAME || s.NAME), artists: text(s.ARTIST).split("&"), album: text(s.ALBUM), seconds: +s.DURATION || 0, small: pic(300), mid: pic(1200), big: [pic(0), pic(1000)] };
  });
};

// Melon has no search for other programs, so its search page is read: song, singer and album number
// per row. The picture's address is on the album's own page.
const melon = async q => {
  const page = await (await get("https://www.melon.com/search/song/index.htm", { q })).text();
  const rows = page.split(/<tr\s*>/).slice(1).map(r => ({
    title: text((r.match(/class="fc_gray" title="([^"]*)"/) || [])[1]),
    artists: [text((r.match(/goArtistDetail[^>]*title="([^"]*?) - 페이지 이동"/) || [])[1])],
    album: text((r.match(/goAlbumDetail[^>]*title="([^"]*?) - 페이지 이동"/) || [])[1]),
    id: (r.match(/goAlbumDetail\('(\d+)'\)/) || [])[1],
  })).filter(r => r.title && r.id);
  const ids = [...new Set(rows.map(r => r.id))].slice(0, 3), pics = {};
  await Promise.all(ids.map(async id => {
    const p = await (await get("https://www.melon.com/album/detail.htm", { albumId: id })).text();
    pics[id] = (p.match(/og:image" content="(https?:[^"?]*?)_500\.jpg/) || [])[1];
  }));
  return rows.filter(r => pics[r.id]).map(r => ({ title: r.title, artists: r.artists, album: r.album, seconds: 0, small: `${pics[r.id]}_500.jpg`, mid: `${pics[r.id]}_1000.jpg`, big: [`${pics[r.id]}_org.jpg`, `${pics[r.id]}_1000.jpg`] }));
};

// Apple has a separate catalogue per country
const apple = country => async q => {
  const d = await json("https://itunes.apple.com/search", { term: q, entity: "song", limit: 10, country });
  return (d.results || []).filter(s => s.artworkUrl100).map(s => {
    const pic = n => s.artworkUrl100.replace(/\/\d+x\d+[^/]*$/, `/${n}`);
    return { title: s.trackName, artists: [s.artistName], album: s.collectionName, seconds: Math.round((s.trackTimeMillis || 0) / 1000), small: pic("300x300bb.jpg"), mid: pic("1200x1200bb.jpg"), big: [pic("10000x10000bb.jpg"), pic("3000x3000bb.jpg")], page: (s.collectionViewUrl || "").split("?")[0] };
  });
};

const deezer = async q => {
  const d = await json("https://api.deezer.com/search", { q, limit: 10 });
  return (d.data || []).filter(s => s.album?.cover_big).map(s => {
    const pic = n => s.album.cover_big.replace(/\/\d+x\d+[^/]*$/, `/${n}x${n}-000000-80-0-0.jpg`);
    return { title: s.title, artists: [s.artist?.name], album: s.album.title, seconds: s.duration, small: pic(300), mid: pic(1200), big: [pic(1900), pic(1000)] };
  });
};

// albums with the day they came out, the label's own date (Apple's is a day early for releases from Japan and China)
export async function releaseDays({ artist, album }, same) {
  const ask = async (...a) => { const d = await json(...a); if (d.error) throw new Error("deezer " + d.error.message); return d; };
  const found = ((await ask("https://api.deezer.com/search/album", { q: `${artist} ${album}`, limit: 25 })).data || []).filter(a => same(a.title, a.artist?.name)).slice(0, 5);
  return Promise.all(found.map(async a => ({ day: (await ask("https://api.deezer.com/album/" + a.id)).release_date || "", tracks: a.nb_tracks })));
}

export const SOURCES = { "QQ Music": qq, NetEase: netease, Kuwo: kuwo, Melon: melon, "Apple Music TW": apple("tw"), "Apple Music US": apple("us"), Deezer: deezer };

// Covers of the playlists people made around a song. Only the picture tells whether one is any use.
export const PLAYLISTS = [
  { name: "NetEase playlist", find: async q => {
    const d = await json("https://music.163.com/api/cloudsearch/pc", { s: q, type: 1000, limit: 100, offset: 0 });
    if (d.code && d.code !== 200) throw new Error("netease " + d.code);
    return (d.result?.playlists || []).filter(p => p.coverImgUrl).map(p => {
      const pic = https(p.coverImgUrl).split("?")[0];
      return { title: p.name, small: pic + "?param=100y100", mid: pic + "?param=1200y1200", big: [pic] };
    });
  } },
  { name: "QQ Music playlist", find: async q => (await qqSearch(q, 3, 50, "songlist")).flatMap(p => {
    const [pic, rest] = https(p.imgurl).split("?"), title = p.dissname;
    if (pic.startsWith("https://qpic.")) { const at = n => pic.replace(/\/\d+$/, "/" + n) + "?" + rest; return [{ title, small: at(300), mid: at(600), big: [at(600)] }]; }
    if (pic.startsWith("https://music-file.")) return [{ title, small: `${pic}?imageView2/4/w/150/h/150`, mid: `${pic}?imageView2/4/w/1200/h/1200`, big: [pic] }];
    return [];
  }) },
];

// The animated cover on an album's public Apple Music page: a square, silent, looping video.
export async function motionOn(page) {
  const html = await (await get(page)).text();
  const data = JSON.parse((html.match(/id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/) || [])[1] || "null");
  const seek = o => {
    if (!o || typeof o !== "object") return null;
    if (o.videoArtwork?.dictionary) return o.videoArtwork.dictionary;
    for (const k in o) { const r = seek(o[k]); if (r) return r; }
    return null;
  };
  const art = seek(data), list = (art?.motionDetailSquare || art?.motionSquareVideo1x1)?.video;
  if (!list) return null;
  // its list of sizes. The sharpest ones (up to 2160 pixels) are only made as HEVC, which plays where the graphics chip
  // can do it; H.264 stops at 1080 but plays everywhere. So: every HEVC version of the largest size, best first, then the
  // best H.264 one. The page takes the first one that plays smoothly on this computer (part 10 of the script).
  const lines = (await (await get(list)).text()).split("\n"), sizes = [];
  lines.forEach((l, i) => {
    const m = l.startsWith("#EXT-X-STREAM-INF") && /avc1|hvc1/.test(l) && !/VIDEO-RANGE=(?:PQ|HLG)/.test(l) && l.match(/RESOLUTION=(\d+)x(\d+)/);
    if (m) sizes.push({ width: +m[1], codec: (l.match(/(?:avc1|hvc1)[\w.]*/) || [])[0], fps: +(l.match(/FRAME-RATE=([\d.]+)/) || [])[1] || 30, rate: +(l.match(/[:,]BANDWIDTH=(\d+)/) || [])[1] || 0, url: new URL(lines[i + 1].trim(), list).href });
  });
  sizes.sort((a, b) => b.width - a.width || b.rate - a.rate);
  const plain = sizes.find(s => s.codec.startsWith("avc1")), sharp = sizes.filter(s => s.codec.startsWith("hvc1") && s.width > (plain?.width || 0));
  const picked = [...sharp.filter(s => s.width === sharp[0].width), ...(plain ? [plain] : [])];
  const films = await Promise.all(picked.map(async s => {
    const parts = await (await get(s.url)).text(), file = (parts.match(/#EXT-X-MAP:URI="([^"]+)"/) || [])[1];
    return file && { ...s, url: new URL(file, s.url).href };
  }).map(p => p.catch(() => null)));
  return films.some(Boolean) ? films.filter(Boolean) : null;
}
