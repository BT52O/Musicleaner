// Musicleaner for YouTube Music 4.74
(function () {
  "use strict";

  /* ---------- 23. the player bar never leaves, and remembers the last song ----------
     The bar is visible at all times, and after a refresh it shows the last song.
     The queue, the song and the second it was at are kept in this browser. After a refresh they go back
     into YouTube Music's own queue, paused (its own way of starting a song paused), so play, next and the queue
     card work as if the page had never closed. Addresses that open a song themselves (/watch) are left alone.
     This part comes first and starts with the page itself: the song is in the bar as soon as
     YouTube Music has a bar, before its player is ready. The player then picks the song up by itself. */
  {
    const SPOT = "ml-last-spot";      // which song and second; the queue itself is too big for localStorage
    const KEEP = 300;                 // songs of a very long queue that are kept, around the current one
    const barCss = document.createElement("style");
    barCss.textContent = `
      html ytmusic-app-layout > ytmusic-player-bar.ml-bar-empty { transform: none !important; visibility: visible !important; }
      html ytmusic-player-bar.ml-bar-empty > :not(#ml-bar-note) { opacity: 0 !important; pointer-events: none !important; }
      html ytmusic-player-bar.ml-bar-empty > :not(#ml-bar-note) * { pointer-events: none !important; }
      #ml-bar-note { display: none; position: absolute; left: 28px; top: 50%; translate: 0 -50%; font: 500 14px Roboto, sans-serif; color: rgba(255, 255, 255, .6); }
      ytmusic-player-bar.ml-bar-empty > #ml-bar-note { display: block; }`;
    const note = document.createElement("span"); note.id = "ml-bar-note"; note.textContent = "Pick a song and it stays here";

    // the first time the bar is simply there; sliding in would only cost time
    const instant = document.createElement("style");
    instant.textContent = 'html ytmusic-app-layout > [slot="player-bar"] { transition: none !important; } html ytmusic-app-layout > ytmusic-player-bar.ml-bar-now { transform: none !important; visibility: visible !important; }';

    const siteEl = () => { const a = document.querySelector("ytmusic-app"); return a?.inst || a; };
    const barSelf = () => { const b = document.querySelector("ytmusic-player-bar"); return b?.inst || b; };
    const account = () => String(window.ytcfg?.get?.("DATASYNC_ID") || "");
    const songIn = item => (item?.playlistPanelVideoRenderer || item?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer)?.videoId || "";
    const send = (store, type, payload) => store.dispatch({ type, payload });

    // --- the notebook: one record, the queue as it was ---
    const openBook = () => new Promise((ok, no) => {
      const r = indexedDB.open("musicleaner-last", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("queue");
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
    async function book(mode, work) {
      const db = await openBook();
      try {
        return await new Promise((ok, no) => {
          const t = db.transaction("queue", mode), r = work(t.objectStore("queue"));
          t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error);
        });
      } finally { db.close(); }
    }

    const readBook = () => book("readonly", s => s.get("last"));
    let ahead = readBook(); ahead.catch(() => {});      // asked for while the page is still loading
    // --- writing it down ---
    let wrote = null, writeTimer = 0;
    function writeQueue() {
      const store = siteEl()?.store; if (!store || fillRest) return;
      const q = store.getState().queue; if (!q.items.length) return;
      const from = Math.max(0, Math.min(q.selectedItemIndex - KEEP / 2, q.items.length - KEEP));
      const kept = {
        account: account(), items: q.items.slice(from, from + KEEP), index: q.selectedItemIndex - from,
        automix: q.automixItems.slice(0, 50), nextId: q.nextQueueItemId, header: q.header, mode: q.playbackContentMode,
        context: q.queueContextParams, infinite: q.isInfinite, repeat: q.repeatMode, shuffle: q.shuffleEnabled, shuffleWays: q.shuffleEndpoints, chips: q.steeringChips,
      };
      book("readwrite", s => s.put(JSON.stringify(kept), "last")).catch(e => console.info("Musicleaner last song:", e));
    }
    function writeSpot() {
      const store = siteEl()?.store, mp = document.querySelector("#movie_player"); if (!store || !mp?.getCurrentTime) return;
      const q = store.getState().queue, id = songIn(q.items[q.selectedItemIndex]);
      if (!id || mp.classList.contains("ad-showing") || mp.getVideoData?.()?.video_id !== id) return;      // an ad, or between two songs
      const t = Math.floor(mp.getCurrentTime() || 0), all = mp.getDuration?.() || 0;
      if (!t && ![1, 2].includes(mp.getPlayerState())) return;      // still loading: what is written stays
      localStorage.setItem(SPOT, JSON.stringify({ id, t: all && t > all - 5 ? 0 : t, account: account() }));
    }
    function watch() {
      const q = siteEl()?.store?.getState().queue; if (!q?.items.length || fillRest) return;
      if (q !== wrote) { wrote = q; clearTimeout(writeTimer); writeTimer = setTimeout(writeQueue, 800); }
      writeSpot();
    }

    // --- putting it back ---
    let fillRest = null;      // the rest of the queue, while only the song is in; a click or key brings it at once
    for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, () => fillRest?.(), true);
    function putQueue(kept, second) {
      const site = siteEl(), store = site.store, queue = site.queue, bar = barSelf(), mp = bar?.playerApi;
      const control = bar && Object.values(bar).find(x => x && typeof x.playEndpoint === "function");
      if (!control || !mp) return false;
      // paused from the start, until the first press on play (or another song)
      const events = ["onPlaybackPauseAtStart", "onAutoplayBlocked", "onError", "onPlaybackStartExternal"];
      const free = () => { queue.blockPlaybackAutostart = false; queue.unblockPlaybackAutostart = undefined; events.forEach(n => mp.removeEventListener(n, free)); };
      queue.blockPlaybackAutostart = true; queue.unblockPlaybackAutostart = free;
      events.forEach(n => mp.addEventListener(n, free));
      // it starts at the second it was at. The player loads it now, or by itself once it is ready
      const own = Object.prototype.hasOwnProperty.call(control, "playEndpoint") ? null : function (endpoint, at) {
        delete control.playEndpoint; return control.playEndpoint(endpoint, endpoint?.data?.videoId === id ? second : at);
      };
      if (own) control.playEndpoint = own;
      const index = Math.max(0, Math.min(kept.index || 0, kept.items.length - 1)), id = songIn(kept.items[index]), ready = !!mp.isReady?.();
      try {
        if (kept.mode) send(store, "SET_PLAYBACK_CONTENT_MODE", kept.mode);
        send(store, "CLEAR", kept.nextId ? [kept.nextId - 1] : undefined);
        // the song alone goes in first: drawing a long queue holds the page up for half a second
        const song = kept.items[index], more = kept.items.length > 1;
        send(store, "RESET_ITEMS", [song]);
        send(store, "SET_INDEX", 0);
        send(store, "SET_REPEAT", kept.repeat || "NONE");
        showBar(store);
        const fill = () => {
          if (fillRest !== fill) return; fillRest = null;
          const q = store.getState().queue; if (q.items.length !== 1 || songIn(q.items[0]) !== id) return;      // something else was picked meanwhile
          if (more) {
            const items = kept.items.slice(); items[index] = q.items[0];
            send(store, "RESET_SHUFFLE_ITEMS", { queueItems: items, currentItem: q.items[0] });      // songs around it, the song itself untouched
            if (store.getState().queue.selectedItemIndex !== index) send(store, "SET_INDEX", index);
          }
          if (kept.automix?.length) send(store, "REPLACE_AUTOMIX_ITEMS", { automixItems: kept.automix, nextQueueItemId: kept.nextId, shouldAssignIds: false });
          send(store, "SET_HEADER", kept.header || null);
          send(store, "SET_QUEUE_CONTEXT_PARAMS", kept.context || "");
          send(store, "SET_IS_INFINITE", !!kept.infinite);
          send(store, "SET_SHUFFLE_ENDPOINTS", kept.shuffleWays || null);
          send(store, "SET_SHUFFLE_ENABLED", !!kept.shuffle);
          if (kept.chips?.chips) send(store, "ADD_STEERING_CHIPS", kept.chips);
        };
        fillRest = fill;
        const soon = () => requestIdleCallback(fill, { timeout: 1200 });
        if (document.readyState === "complete") soon(); else { addEventListener("load", soon, { once: true }); setTimeout(fill, 2000); }
      } finally { if (ready && control.playEndpoint === own) delete control.playEndpoint; }
      if (!ready) {      // a button pressed before the player is there: it counts as soon as it can
        let next = null;
        const early = e => {
          if (mp.isReady?.()) return;
          const btn = e.composedPath().find(n => n.id === "play-pause-button" || n.classList?.contains("next-button")); if (!btn) return;
          e.stopImmediatePropagation(); e.preventDefault();
          if (btn.id) return free();
          if (!next) { next = btn; const wait = setInterval(() => { if (mp.isReady?.()) { clearInterval(wait); setTimeout(() => next.click(), 50); } }, 50); }
        };
        document.addEventListener("click", early, true); setTimeout(() => document.removeEventListener("click", early, true), 20000);
      }
      return true;
    }
    async function keptQueue() {
      const kept = JSON.parse(await (ahead || readBook()) || "null"); ahead = null;
      if (!kept?.items?.length || kept.account !== account()) return null;
      let spot = null; try { spot = JSON.parse(localStorage.getItem(SPOT) || "null"); } catch (e) { /* from the start then */ }
      let second = 0;
      if (spot && spot.account === kept.account) {      // the page can close before the queue is written: the spot is newer
        const at = songIn(kept.items[kept.index]) === spot.id ? kept.index : kept.items.findIndex(i => songIn(i) === spot.id);
        if (at >= 0) { kept.index = at; second = spot.t || 0; }
      }
      return [kept, second];
    }
    // the first time there is nothing written down yet: the newest song in the account's own history
    async function fromHistory() {
      if (!window.ytcfg?.get?.("LOGGED_IN")) return null;
      const net = siteEl().networkManager, find = (o, key) => {
        if (!o || typeof o !== "object") return null; if (o[key]) return o[key];
        for (const k in o) { const f = find(o[k], key); if (f) return f; } return null;
      };
      const row = find(await net.fetch("/browse", { browseId: "FEmusic_history" }), "musicResponsiveListItemRenderer");
      const id = row?.playlistItemData?.videoId || find(row, "watchEndpoint")?.videoId; if (!id) return null;
      const item = (await net.fetch("/music/get_queue", { videoIds: [id] }))?.queueDatas?.[0]?.content;
      return item ? [{ items: [item], index: 0 }, 0] : null;
    }

    // --- the bar itself ---
    function showBar(store) {
      if (store.getState().navigation.playerUiState === "INACTIVE") send(store, "SET_PLAYER_UI_STATE", store.getState().player.miniPlayerEnabled ? "MINIPLAYER" : "PLAYER_BAR_ONLY");
    }
    let tried = false, busy = false, hadSong = false, dismissed = false, leaving = 0;
    async function bringBack() {
      let put = true; busy = true;
      try {
        let last = null;
        try { last = await keptQueue(); } catch (e) { console.info("Musicleaner last song:", e); }
        if (last && dismissed) { const [kept, second] = last; last = [{ account: kept.account, items: [kept.items[kept.index]], index: 0 }, second]; }      // the song, not the queue that was sent away
        if (!last) {      // nothing written down: this one asks YouTube Music, which waits until the page has settled
          for (let i = 0; i < 100 && !barSelf()?.playerApi?.isReady?.(); i++) await new Promise(r => setTimeout(r, 100));
          last = await fromHistory();
        }
        if (last && !siteEl().store.getState().queue.items.length && !siteEl().store.getState().queue.isGenerating) put = putQueue(...last);      // nothing was picked meanwhile
      } catch (e) { console.info("Musicleaner last song:", e); }
      finally { busy = false; tried = put; }
    }
    function mountLast() {
      const store = siteEl()?.store, bar = barSelf(); if (!store || !bar) return;
      const q = store.getState().queue, some = q.items.length > 0;
      const opening = location.pathname === "/watch";
      if (!barCss.isConnected && document.head) document.head.append(barCss, ...(leaving ? [] : [instant]));
      if ((!opening || some) && (some || tried)) showBar(store);
      if (some) hadSong = true;
      else if (hadSong) { hadSong = false; tried = false; dismissed = true; }      // "Dismiss queue": the song comes back, the bar stays
      if (!some && !tried && !busy && !opening && !q.isGenerating && bar.playerApi && siteEl().queue) bringBack();
      const card = document.querySelector("ytmusic-player-bar"); if (note.parentNode !== card) card.append(note);
      card.classList.toggle("ml-bar-empty", !some && tried && !q.isGenerating);
      if (some && instant.isConnected) card.classList.add("ml-bar-now");
      if ((some || tried) && instant.isConnected && !leaving) leaving = setTimeout(() => { instant.remove(); card.classList.remove("ml-bar-now"); }, 2500);
      if (some && !busy) watch();
    }
    // quick looks until the song is in, then a calm pace
    const since = performance.now();
    (function look() {
      try { mountLast(); } catch (e) { console.info("Musicleaner last song:", e); }
      setTimeout(look, tried || hadSong || performance.now() - since > 15000 ? 250 : 25);
    })();
    addEventListener("pagehide", () => { clearTimeout(writeTimer); if (wrote && !fillRest) { writeSpot(); writeQueue(); } });
  }
})();

// everything else changes a page that has to be there first
(function () {
  "use strict";
  // opening an artist's address: the page can be drawn before part 1 is there to pick the sharp photo
  const early = document.createElement("style");
  early.textContent = "ytmusic-immersive-header-renderer picture img { opacity: 0 !important; }";
  if (document.documentElement) document.documentElement.append(early);
  else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); document.documentElement.append(early); } }).observe(document, { childList: true });
  setTimeout(() => early.remove(), 8000);

  /* ---------- 31. no page is ever seen half laid out ----------
     YouTube Music drew its page up to a second before this script and the theme were there, and after that
     each part only looked for new pages a few times a second. So:
     - the script starts as soon as YouTube Music's page exists, not when everything has loaded;
     - the theme is remembered, and stands in until Better Lyrics has put its own copy in;
     - a new page is unseen (it keeps its place) until every part has done its work and the pictures and icons on the screen are in,
       and then shows at once. Limits, whatever goes wrong: half a second for pictures, 1.2 for icons (2 when the site opens), 1.5 for the layout, and the
       style itself lets go after a few seconds even if the script has stopped;
     - what YouTube Music adds later is laid out before it is drawn. */
  // the likes of the first page's songs (part 32) are asked for the moment the site's own data is there: seconds later, when the songs are drawn, the page is too busy to wait for them
  // not fetch: its answer comes in several steps, and each has to wait its turn on a busy page. YouTube answers it as if signed out
  const likesOf = id => new Promise((done, no) => {
    const x = new XMLHttpRequest(); x.open("POST", "https://music.youtube.com/youtubei/v1/updated_metadata?prettyPrint=false"); x.withCredentials = false; x.setRequestHeader("content-type", "application/json");
    x.onload = () => done(x); x.onerror = x.ontimeout = () => no(new Error("no answer")); x.timeout = 20000;
    x.send(JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: "2.20261215.01.00", hl: "en", gl: "US" } }, videoId: id }));
  });
  const songsInText = (text, songFor) => {      // the first songs in a page's data; a video that shows as its song (part 29) counts as the song
    const ids = new Set();
    for (const [, v] of text.matchAll(/"watchEndpoint":\s*\{\s*"videoId":\s*"([\w-]{11})"(?:(?!"watchEndpoint":)[^]){0,900}?"MUSIC_VIDEO_TYPE_/g)) { ids.add(songFor(v) || v); if (ids.size >= 30) break; }
    return [...ids];
  };
  const likesIn = text => Number((/"likeCountIfIndifferentNumber":\s*"(\d+)"/.exec(text) || [, -1])[1]);      // -1: not told
  const likesSoon = new Set(), likesGot = new Map();      // asked early; and answered, for part 32 to pick up
  let likesLooked = false;
  function likesEarly() {
    const first = window.ytcfg?.get?.("YTMUSIC_INITIAL_DATA"); if (!first) return;
    likesLooked = true;
    try {
      const read = key => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } }, has = read("ml-likes"), songs = read("ml-song-of");
      for (const p of first) if (/browse|search/.test(p.path)) for (const id of songsInText(typeof p.data === "string" ? p.data : JSON.stringify(p.data), v => songs[v]?.id).slice(0, 15))
        if (!has[id]) { likesSoon.add(id); likesOf(id).then(r => { if (r.status === 200) likesGot.set(id, likesIn(r.responseText)); }).catch(() => {}).finally(() => likesSoon.delete(id)); }
    } catch (e) { console.info("Musicleaner likes:", e); }
  }

  /* ---------- 36. Settings: Original Song Names ----------
     On: a song's
     title is written the way it was released ("任天堂", "하루하루"), without the translation or romanization YouTube Music puts
     after it or in its place ("任天堂 - Play On", "Haru Haru"). Off, as it starts: YouTube Music's own titles. Only songs; artists,
     albums and videos keep their names.
     YouTube Music has a title for every language, so a song is asked for in five. Which one is the original:
     - "A - B" in English and only "A" in another language: A, B is a translation;
     - Korean letters in the Korean title: that one; Chinese characters in the Chinese title: that one;
     - Japan also has Japanese names for foreign songs ("ダンシング・クイーン"), so a Japanese title that nothing else
       confirms only counts when the artist's name is Japanese.
     Unsure = the English title. Only the words on the screen change: the data under them stays YouTube Music's, so covers, lyrics, likes and
     search go on working with it, and switching off puts everything back at once.
     The switch from one name to the other should never be seen, so this part runs from the very start, asks
     as soon as a page's data is there, looks at every title before it is painted, and leaves its place empty while the name isn't
     known yet, with a limit. The page itself waits for the names on the screen too (ready). The switches are in part 25's card, see part 36 near the end.
     Original Artist Names: the same for artists ("Jay Chou" is "周杰倫", "IU" is "아이유"), wherever YouTube Music links an artist. Each switch stands on its own.
     An artist's own page is asked for in the five languages, only its name and top songs, once. */
  const originals = (() => {
    const ON = "ml-original-names", KEY = "ml-names", MOST = 5000, LANGS = ["en", "ja", "ko", "zh-TW", "zh-CN"];
    const ON2 = "ml-original-artists", KEY2 = "ml-artists", MOST2 = 3000;
    let on = false, onA = false; try { on = localStorage.getItem(ON) === "1"; onA = localStorage.getItem(ON2) === "1"; } catch { /* stays off */ }
    let people; try { people = new Map(Object.entries(JSON.parse(localStorage.getItem(KEY2)) || {})); } catch { people = new Map(); }      // artist id -> [original name, all its names]
    let names; try { names = new Map(Object.entries(JSON.parse(localStorage.getItem(KEY)) || {})); } catch { names = new Map(); }

    // t: { en: { title, by }, ja: ... }, by: the artists as that language writes them
    const HANGUL = /\p{Script=Hangul}/u, KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u, HAN = /\p{Script=Han}/u;
    const alone = s => (s || "").replace(/\s*[(（](?:feat|ft|合作演出|合作音乐人)[^)）]*[)）]/giu, "");      // guests are written in the reader's language
    function original(t) {
      const en = t.en.title, bare = alone(en), of = k => t[k]?.title || "", is = (k, letters) => letters.test(alone(of(k)));
      const others = LANGS.slice(1).map(of).filter(Boolean);
      const first = others.filter(s => en.startsWith(s + " - ") || bare.startsWith(alone(s) + " - ")).sort((a, b) => a.length - b.length)[0];
      if (first) return first;
      const by = (t.ja?.by || "").split("、")[0], japanese = /[\p{Script=Han}\p{Script=Hiragana}]/u.test(by) && !by.includes("・");
      if (is("ko", HANGUL) && (HANGUL.test(bare) || ["ja", "zh-TW", "zh-CN"].some(k => is(k, HANGUL)) || !HAN.test(bare) && !KANA.test(bare) && !is("ja", KANA) && !japanese)) return of("ko");
      if (HANGUL.test(bare) || KANA.test(bare) || HAN.test(bare)) return en;
      if (is("zh-TW", HAN) && !is("ja", KANA)) return of("zh-TW");
      if (is("zh-CN", HAN) && !is("ja", KANA)) return of("zh-CN");
      return japanese && /[\p{Script=Han}\p{Script=Hiragana}]/u.test(alone(of("ja"))) ? of("ja") : en;      // only katakana is often a foreign name spelled out ("アモーレ")
    }

    // --- artists: which name is the original. t: { en: { name, songs: [titles of the top songs] }, ja: ... } ---
    // A name in another writing proves nothing by itself (Taiwan has "麥可傑克森" for Michael Jackson): the language of the artist's own songs decides.
    const EASTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
    const bareName = s => { s = (s || "").trim(); const cut = s.split(/\s+-\s+/)[0].replace(/\s*[(（][^)）]*[)）]\s*$/u, "").trim(); return cut || s; };      // "陳奕迅 - Eason Chan", "BTS(방탄소년단)"
    const asJapanese = t => { const ja = bareName(t.ja?.name); return HAN.test(ja) && !/\p{Script=Katakana}|・/u.test(ja) ? ja : ""; };      // "久石 譲"; foreign names are spelled in katakana
    function home(t) {
      const foreign = /\p{Script=Katakana}.*・|・.*\p{Script=Katakana}/u.test(t.ja?.name || "") && !(t.en.songs || []).some(s => HANGUL.test(alone(s)));      // Korea translates classical titles: "ロイヤル・フィルハーモニー管弦楽団" isn't Korean for that
      const n = { ko: 0, ja: 0, zh: 0, han: 0, tw: 0, cn: 0 };
      (t.en.songs || []).forEach((en, i) => {
        const [e, ja, ko, tw, cn] = [en, ...["ja", "ko", "zh-TW", "zh-CN"].map(k => t[k]?.songs?.[i] || "")].map(alone), cut = s => s && e.startsWith(s + " - ");
        if (KANA.test(e)) n.ja++;
        else if ([e, ja, tw, cn].some(s => HANGUL.test(s)) || HANGUL.test(ko) && !KANA.test(ja) && !HAN.test(e) && !asJapanese(t) && !foreign) n.ko++;
        else if (HAN.test(e)) {
          if (cut(ja) && !cut(tw) && !cut(cn)) n.ja++; else if (cut(tw) || cut(cn)) n.zh++; else n.han++;
          if (tw !== cn) { if (e.startsWith(tw)) n.tw++; else if (e.startsWith(cn)) n.cn++; }
        } else if (HAN.test(tw) && HAN.test(cn) && !KANA.test(ja)) n.zh++;
      });
      if (n.ja && n.ja >= n.zh) n.ja += n.han; else n.zh += n.han;      // characters alone can be either
      const top = Math.max(n.ko, n.ja, n.zh);
      return { is: !top ? "" : n.ja === top ? "ja" : n.zh === top ? "zh" : "ko", simple: n.cn > n.tw };
    }
    function originalArtist(t) {
      const of = k => bareName(t[k]?.name), en = of("en"), { is, simple } = home(t);
      if (is === "ko" && HANGUL.test(of("ko"))) return of("ko");
      if (is === "ja" && of("ja") && (EASTERN.test(of("ja")) || of("ja").toLowerCase() === en.toLowerCase())) return of("ja");
      if (is === "zh") {
        const tw = of("zh-TW"), cn = of("zh-CN"), said = ["en", "ja", "ko"].map(of).find(s => HAN.test(s) && (s === tw || s === cn));      // written that way for everybody
        const both = [simple ? cn : tw, simple ? tw : cn].filter(s => HAN.test(s));
        if (said || both.length) return said || both[0];
      }
      if (EASTERN.test(en)) return en;
      return !is && asJapanese(t) || t.en.name.trim();
    }

    // --- asking: at once, 50 songs in one go, three goes at a time ---
    const SONG = "playlistPanelVideoRenderer(videoId,title,longBylineText)", FIELDS = `queueDatas.content(${SONG},playlistPanelVideoWrapperRenderer.primaryRenderer.${SONG})`;      // a few KB in place of a megabyte
    const itemIn = c => c?.playlistPanelVideoRenderer || c?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;
    const text = t => (t?.runs || []).map(r => r.text).join("");
    const asked = new Set(), none = new Set(); let todo = [], going = 0, soon = 0, rest = 0, until = 0, saving = 0;
    // not fetch: on a busy page each of its steps waits its turn (as with the likes, part 31)
    const post = (path, fields, hl, body) => new Promise((done, no) => {
      const cfg = window.ytcfg, x = new XMLHttpRequest(); x.open("POST", `https://music.youtube.com/youtubei/v1/${path}?prettyPrint=false&fields=${fields}`); x.withCredentials = false; x.setRequestHeader("content-type", "application/json");
      x.onload = () => { try { if (x.status !== 200) throw new Error(x.status); done(JSON.parse(x.responseText)); } catch (e) { no(e); } };
      x.onerror = x.ontimeout = () => no(new Error("no answer")); x.timeout = 12000;
      x.send(JSON.stringify({ context: { client: { clientName: "WEB_REMIX", clientVersion: cfg?.get?.("INNERTUBE_CLIENT_VERSION") || "1.20261214.01.00", hl, gl: cfg?.get?.("GL") || "US" } }, ...body }));
    });
    const inLang = (hl, ids) => post("music/get_queue", FIELDS, hl, { videoIds: ids }).then(j => new Map((j.queueDatas || []).map(q => itemIn(q.content)).filter(Boolean).map(v => [v.videoId, { title: text(v.title), by: text(v.longBylineText).split(" • ")[0] }])));
    const save = () => { saving ||= setTimeout(() => { saving = 0; try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...names].slice(-MOST)))); } catch { /* no room: asked again next time */ } }, 500); };
    function go() {
      soon = 0;
      while (going < 3 && todo.length && Date.now() >= until) {
        const ids = todo.splice(0, 50); going++;
        Promise.all(LANGS.map(hl => inLang(hl, ids))).then(said => {
          for (const id of ids) {
            const t = Object.fromEntries(LANGS.map((hl, i) => [hl, said[i].get(id)]));
            if (t.en?.title) names.set(id, original(t)); else none.add(id);      // not told: not asked again until the next refresh
          }
          rest = 0;
          save();
        }, e => { rest = Math.min(rest * 2 || 3e4, 18e5); until = Date.now() + rest; todo = []; asked.clear(); console.info("Musicleaner names:", e); })
          .finally(() => { going--; for (const id of ids) asked.delete(id); write(); go(); });
      }
    }
    // artists: eight at a time, those on the screen first
    const HEAD = "title.runs.text", FIELDS2 = `header(musicImmersiveHeaderRenderer.${HEAD},musicVisualHeaderRenderer.${HEAD},musicHeaderRenderer.${HEAD}),contents.singleColumnBrowseResultsRenderer.tabs.tabRenderer.content.sectionListRenderer.contents.musicShelfRenderer.contents.musicResponsiveListItemRenderer.flexColumns.musicResponsiveListItemFlexColumnRenderer.text.runs.text`;
    const nobody = new Set(), askedA = new Set(), firstA = [], thenA = []; let goingA = 0, restA = 0, untilA = 0, savingA = 0, drawing = 0;
    const plainName = n => (n || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const artistIn = (hl, id) => post("browse", FIELDS2, hl, { browseId: id }).then(j => ({ name: text(Object.values(j.header || {})[0]?.title),
      songs: (j.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || []).map(c => c.musicShelfRenderer?.contents).find(Boolean)?.map(c => text(c.musicResponsiveListItemRenderer?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text)) || [] }));
    function goA() {
      while (goingA < 8 && (firstA.length || thenA.length) && Date.now() >= untilA) {
        const id = firstA.shift() || thenA.shift(); if (knownA(id)) { askedA.delete(id); continue; }
        goingA++;
        Promise.all(LANGS.map(hl => artistIn(hl, id))).then(said => {
          const t = Object.fromEntries(LANGS.map((hl, i) => [hl, said[i]]));
          if (t.en.name) people.set(id, [originalArtist(t), LANGS.map(k => plainName(t[k].name)).join(" ")]); else nobody.add(id);
          restA = 0;
          savingA ||= setTimeout(() => { savingA = 0; try { localStorage.setItem(KEY2, JSON.stringify(Object.fromEntries([...people].slice(-MOST2)))); } catch { /* no room */ } }, 500);
        }, e => { restA = Math.min(restA * 2 || 3e4, 18e5); untilA = Date.now() + restA; firstA.length = thenA.length = 0; askedA.clear(); console.info("Musicleaner artists:", e); })
          .finally(() => { goingA--; askedA.delete(id); drawing ||= setTimeout(() => { drawing = 0; write(); }, 0); goA(); });
      }
    }
    const knownA = id => people.has(id) || nobody.has(id);
    function wantA(id, now) {
      if (!onA || !id || knownA(id) || Date.now() < untilA) return;
      if (!askedA.has(id)) { askedA.add(id); (now ? firstA : thenA).push(id); if (goingA < 8) setTimeout(goA, 0); }
      else if (now) { const i = thenA.indexOf(id); if (i >= 0) { thenA.splice(i, 1); firstA.push(id); } }
    }

    const known = id => names.has(id) || none.has(id);
    function want(ids) {
      if (!on || Date.now() < until) return;
      for (const id of ids) if (id && !known(id) && !asked.has(id)) { asked.add(id); todo.push(id); }
      if (todo.length) soon ||= setTimeout(go, 0);
    }
    // the songs in a page's data, before YouTube Music has drawn them; a video that shows as its song (part 29) counts as the song
    function inText(t, songFor) {
      if (onA && t) { let n = 0; for (const [, id] of t.matchAll(/"browseId":\s*"(UC[\w-]{22})"(?:(?!"browseId":)[^]){0,300}?"MUSIC_PAGE_TYPE_ARTIST"/g)) wantA(id, n++ < 40); }
      if (!on || !t) return;
      const ids = new Set();
      for (const [, id, type] of t.matchAll(/"watchEndpoint":\s*\{\s*"videoId":\s*"([\w-]{11})"(?:(?!"watchEndpoint":)[^]){0,900}?"MUSIC_VIDEO_TYPE_(\w+)/g)) { const s = type === "ATV" ? id : songFor?.(id); if (s) ids.add(s); if (ids.size >= 200) break; }
      want(ids);
    }
    let first = false;
    function early() {      // the page the site opens with
      const data = window.ytcfg?.get?.("YTMUSIC_INITIAL_DATA"); if (first || !data) return;
      first = true; if (!on && !onA) return;
      let songs = {}; try { songs = JSON.parse(localStorage.getItem("ml-song-of")) || {}; } catch { /* none */ }
      for (const p of data) if (/browse|search|next/.test(p.path)) inText(typeof p.data === "string" ? p.data : JSON.stringify(p.data), v => songs[v]?.id);
    }

    // --- the titles: where they are, and which song each is ("" for a video, an album, an artist) ---
    const kinds = new WeakMap(), kind = o => {      // asked of every row again and again: remembered
      if (!o || typeof o !== "object") return (String(o || "").match(/MUSIC_VIDEO_TYPE_(\w+)/) || [])[1];
      if (!kinds.has(o)) kinds.set(o, (JSON.stringify(o).match(/MUSIC_VIDEO_TYPE_(\w+)/) || [])[1]);
      return kinds.get(o);
    };
    const song = (o, id) => kind(o) === "ATV" && id || "";
    const PLACES = {
      "ytmusic-responsive-list-item-renderer": [".title-column .title", d => song(d.overlay, d.mlSongId || d.playlistItemData?.videoId)],
      "ytmusic-player-queue-item": [".song-title", d => song(d.navigationEndpoint, d.videoId)],
      "ytmusic-two-row-item-renderer": [".details .title", d => song(d.navigationEndpoint, d.navigationEndpoint?.watchEndpoint?.videoId)],
      "ytmusic-card-shelf-renderer": [".main-card-container .title", d => song(d.title, d.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId)],
    };
    const HOSTS = Object.keys(PLACES).join(), BAR = "ytmusic-player-bar .content-info-wrapper .title";
    let swapping = () => null;      // set below: a video that is about to show as its song -> { id: the song or video its name is kept under, wait }
    const seen = el => { const r = el.getBoundingClientRect(); return r.height > 0 && r.width > 0 && r.bottom > -300 && r.top < innerHeight + 300 && r.right > -100 && r.left < innerWidth + 300; };
    const kept = new WeakMap();      // title on the page -> { was: YouTube Music's words, now: what stands there }
    const empty = new WeakMap();      // title that is waiting -> { was, since: on the screen since }
    function leaf(el) {
      let node = null; const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) if (walk.currentNode.data.trim()) { if (node) return null; node = walk.currentNode; }
      return node;
    }
    const late = new WeakMap();      // title that was shown in YouTube Music's words because the name took too long -> the song it was for
    // which: (YouTube Music's words) -> { now: the original name if there is one, wait: how long its place may stay empty, 0 = not at all }. key: the row's song, whatever version it shows
    function put(el, which, key) {
      const node = leaf(el); if (!node) { el.removeAttribute("ml-unnamed"); return; }
      const k = kept.get(el), was = k && node.data === k.now ? k.was : node.data, { now: said, wait } = which(was);
      // never a switch in plain sight: a name that came too late waits until the song is drawn or scrolled in again
      const stays = (said || wait) && late.has(el) && late.get(el) === (key || was) && seen(el); if (!stays) late.delete(el);
      const now = !stays && said || was;
      let hide = false;
      if (wait && !stays) {
        let w = empty.get(el); if (w?.was !== was) empty.set(el, w = { was, since: 0 });
        if (!w.since && seen(el)) w.since = performance.now();
        hide = !w.since || performance.now() - w.since < wait;
        if (!hide) late.set(el, key || was);
      }
      if (hide !== el.hasAttribute("ml-unnamed")) el.toggleAttribute("ml-unnamed", hide);
      if (node.data !== now) node.data = now;
      for (const e of [el, node.parentElement]) if (e.title && e.title !== now && (e.title === was || e.title === k?.now)) e.title = now;
      if (now !== was) kept.set(el, { was, now }); else kept.delete(el);
    }
    const AS_IS = { now: "", wait: 0 };
    const named = id => { if (!on || !id || known(id)) return { now: on && names.get(id) || "", wait: 0 }; want([id]); return { now: "", wait: Date.now() < until ? 1 : 5000 }; };
    // an artist credited under another name (Kenshi Yonezu as "HACHI") keeps that one
    const person = (id, was, el) => {
      if (!onA || !id) return AS_IS;
      const p = people.get(id); if (p) return { now: p[1].includes(plainName(was)) ? p[0] : "", wait: 0 };
      if (nobody.has(id)) return AS_IS;
      wantA(id, seen(el)); return { now: "", wait: Date.now() < untilA ? 1 : 5000 };
    };
    function rowOf(host, title) {
      const d = host.data, id = PLACES[host.localName][1](d);
      if (id && d.mlVideo && names.has(id) && names.get(d.mlVideo) !== names.get(id)) { names.set(d.mlVideo, names.get(id)); save(); }      // next time the row has it before the song is looked up
      const artist = id ? "" : artistOf(d.navigationEndpoint || d.title?.runs?.[0]?.navigationEndpoint);      // an artist's card or row
      if (artist) return put(title, was => person(artist, was, title));
      put(title, () => { if (id) return named(id); const s = on && swapping(host, d); return !s ? AS_IS : names.has(s.id) ? { now: names.get(s.id), wait: 0 } : { now: "", wait: s.wait }; }, d.mlVideo || id || d.playlistItemData?.videoId || d.videoId);
    }
    // the player bar gets its words a moment before or after the player knows the song: the queue's song with these words is the one
    function barName(was) {
      const a = document.querySelector("ytmusic-app"), st = (a?.inst || a)?.store || a?.store, state = (st?.getState ? st : st?.store)?.getState?.();
      const items = (state?.queue?.items || []).map(itemIn).filter(x => x && text(x.title) === was), it = items.find(x => x.selected) || items[0], v = state?.player?.playerResponse?.videoDetails;
      if (it) return named(song(it.navigationEndpoint, it.videoId));
      if (v?.title === was && v.musicVideoType) return named(song(v.musicVideoType, v.videoId));
      return { now: "", wait: 2500 };
    }
    // --- artists: YouTube Music's texts come in runs, and the one that is an artist links to the artist's page ---
    const artistOf = to => { const b = to?.browseEndpoint; return /^UC/.test(b?.browseId || "") && b.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType === "MUSIC_PAGE_TYPE_ARTIST" ? b.browseId : ""; };
    const HEADS = "ytmusic-immersive-header-renderer, ytmusic-visual-header-renderer, ytmusic-header-renderer", AROUND = HOSTS + ", ytmusic-responsive-header-renderer, ytmusic-player-bar, " + HEADS;
    const idOf = new Map(), runsOf = new WeakMap();      // a name as YouTube Music writes it -> the artist; a text's runs -> the artists in them
    const wordsOf = el => (el.text || el.inst?.text)?.runs;
    function artistsIn(el, host) {
      const runs = wordsOf(el); if (!runs?.length) return;
      let ids = runsOf.get(runs);
      if (!ids) {
        ids = runs.map(x => artistOf(x.navigationEndpoint));
        // the queue's names have no links, the longer text in its data has
        if (host?.localName === "ytmusic-player-queue-item" && el.classList.contains("byline")) { const long = host.data?.longBylineText?.runs || []; runs.forEach((x, i) => { ids[i] ||= artistOf(long.find(y => y.text === x.text && artistOf(y.navigationEndpoint))?.navigationEndpoint); }); }
        // the big name on an artist's own page
        if (host?.matches(HEADS) && el.classList.contains("title") && runs.length === 1) ids[0] ||= ((host.closest("ytmusic-browse-response")?.browseId || "").match(/^(?:MPAD)?(UC[\w-]{22})/) || [])[1] || "";
        runs.forEach((x, i) => { if (ids[i]) idOf.set(x.text.trim(), ids[i]); });
        runsOf.set(runs, ids = ids.some(Boolean) ? ids : 0);
      }
      if (!ids) return;
      const kids = el.children, alone = runs.length === 1 && !kids.length; if (!alone && kids.length !== runs.length) return;
      ids.forEach((id, i) => { if (id) put(alone ? el : kids[i], was => person(id, was, alone ? el : kids[i])); });
    }
    // for names the script writes itself: "IU & G-DRAGON"
    const artists = words => !onA || !words ? words : words.split(/(\s*(?:,|&|•|、)\s*)/).map(w => { const p = people.get(idOf.get(w)); return p && p[1].includes(plainName(w)) ? p[0] : w; }).join("");
    const one = title => {
      if (title.matches(BAR)) return put(title, on ? barName : () => AS_IS);
      const host = title.closest(AROUND); if (!host) return;
      if (PLACES[host.localName] && host.data && host.querySelector(PLACES[host.localName][0]) === title) rowOf(host, title); else artistsIn(title, host);
    };
    let touched = on || onA;      // off from the start: nothing on the page was ever changed
    function write(all = true) {      // all: every title, not just those that are waiting
      if (!touched) return;
      try {
        for (const el of document.querySelectorAll(all ? `:is(${AROUND}) yt-formatted-string` : "[ml-unnamed]")) { const t = el.closest("yt-formatted-string"); if (t) one(t); }
      } finally { watch.takeRecords(); if (!on && !onA) touched = false; }
    }
    // every title before it is painted
    const watch = new MutationObserver(muts => {
      early();
      const titles = new Set();
      for (const m of muts) {
        const at = m.target.nodeType === 1 ? m.target : m.target.parentElement, title = at?.closest("yt-formatted-string");
        if (title) titles.add(title);
        else for (const n of m.addedNodes) if (n.localName?.startsWith("ytmusic-")) for (const t of n.querySelectorAll("yt-formatted-string")) titles.add(t);
      }
      titles.delete(null);
      try { for (const t of titles) one(t); } finally { watch.takeRecords(); }
    });
    const look = () => { if (on || onA) watch.observe(document, { subtree: true, childList: true, characterData: true }); else watch.disconnect(); };
    look(); early();
    let told = () => {};
    function turn(which, to) { if (which === "artists") onA = to; else on = to; touched = true; if (to) first = false; look(); early(); write(); told(which, to); }
    addEventListener("storage", e => { if (e.key === ON) turn("songs", e.newValue === "1"); if (e.key === ON2) turn("artists", e.newValue === "1"); });      // switched in another tab
    // the observer sees every change; this is for places whose time is up, and now and then for all
    let round = 0; setInterval(() => write(++round % 5 === 0), 300);
    return {
      get on() { return on; }, get any() { return on || onA; }, write, want, inText, artists,
      name: (id, title) => on && names.get(id) || title,
      said: el => (wordsOf(el) || []).map(x => x.text).join("") || el.textContent,      // YouTube Music's own words, for looking things up
      waits: p => (on || onA) && [...p.querySelectorAll("[ml-unnamed]")].some(e => onView(e)),
      set swapping(f) { swapping = f; }, set told(f) { told = f; f("songs", on); f("artists", onA); },
      set(which, to) { try { localStorage.setItem(which === "artists" ? ON2 : ON, to ? "1" : "0"); } catch { /* only until the next refresh */ } turn(which, to); },
    };
  })();

  const dress = [], settle = [];      // every part that changes a page adds itself; settle: the ones that measure, run until nothing moves
  const PAGE = "ytmusic-browse-response:not([hidden]), ytmusic-search-page:not([hidden])";
  const gate = document.createElement("style");
  gate.textContent = `
    html [ml-unnamed] { visibility: hidden !important; }      /* a song's place while its original name isn't known yet (part 36) */
    /* the page's card stays, only what is on it waits. The clock runs on <html>, so the pages' own animations are left alone */
    @property --ml-hide { syntax: '<number>'; inherits: true; initial-value: 1; }
    html[ml-wait] { --ml-hide: 0; animation: ml-late 1ms linear 5s forwards; }
    html[ml-wait="all"] { animation: ml-late-all 1ms linear 7s forwards; }
    html[ml-wait] :is(ytmusic-browse-response > :not(.background-gradient), ytmusic-browse-response > .background-gradient > *, ytmusic-search-page),
    html[ml-wait="all"] :is(ytmusic-nav-bar, ytmusic-guide-renderer, ytmusic-player-page) { opacity: var(--ml-hide) !important; }
    /* the player bar always comes (part 23), a moment after the page: the page is laid out for the bar from the start, so it doesn't move when it comes */
    html[ml-bar-soon] ytmusic-app-layout[player-ui-state="INACTIVE"] ytmusic-browse-response:has(ytmusic-two-column-browse-results-renderer) #content-wrapper.ytmusic-browse-response { --al-ctr: 0px !important; transition: none !important; }
    @keyframes ml-late { to { --ml-hide: 1; } }
    @keyframes ml-late-all { to { --ml-hide: 1; } }`;
  let key = "", since = 0, filled = 0, laidOut = 0, dirty = true, lastPass = 0, took = 0, started = 0, ticking = false;
  const hold = how => document.documentElement?.setAttribute("ml-wait", how);
  const held = () => document.documentElement?.getAttribute("ml-wait");

  // the theme as Better Lyrics last had it. This kind of style sheet comes after all others, as Better Lyrics' own does
  const THEME = "ml-theme";
  let themed = false, stand = null, noTheme = false;      // noTheme: none was found last time, so nothing waits for it
  try { const css = localStorage.getItem(THEME); noTheme = css === ""; if (css) { stand = new CSSStyleSheet(); stand.replaceSync(css); document.adoptedStyleSheets = [...document.adoptedStyleSheets, stand]; } } catch (e) { stand = null; }
  const noStand = () => { if (stand) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(x => x !== stand); stand = null; };
  function theme() {
    const css = (document.getElementById("blyrics-custom-style") || document.getElementById("musicleaner-style"))?.textContent;
    if (!css || !css.includes("Musicleaner")) return;
    themed = true; noStand();
    try { if (localStorage.getItem(THEME) !== css) localStorage.setItem(THEME, css); } catch (e) { /* no room: the page waits for Better Lyrics then */ }
  }
  setTimeout(() => { if (!themed) { noStand(); try { localStorage.setItem(THEME, ""); } catch (e) { /* no room */ } } }, 20000);      // the theme was taken out of Better Lyrics

  function pass() {
    const from = performance.now(); dirty = false;
    try { lay(); } finally { lastPass = performance.now(); took = lastPass - from; }
  }
  function lay() {
    const run = f => { try { f(); } catch (e) { console.info("Musicleaner layout:", e); } };
    dress.forEach(run);
    const p = document.querySelector(PAGE), head = p?.querySelector("ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer"); if (!head) return;
    const where = () => [...head.children, p.querySelector("#secondary ytmusic-responsive-list-item-renderer")].map(e => e ? Math.round(e.getBoundingClientRect().top) : 0).join();
    for (let n = 0, was = where(); n < 4; n++) { settle.forEach(run); const now = where(); if (now === was) break; was = now; }
  }
  let opened = false;      // the first page has been shown
  const iconWait = () => opened ? 1200 : 2000;      // YouTube Music starts on its icons about a second after its first page
  const CONTENT = "ytmusic-responsive-list-item-renderer, ytmusic-two-row-item-renderer, ytmusic-navigation-button-renderer, ytmusic-message-renderer, ytmusic-card-shelf-renderer";
  function ready(p, now) {
    if (!filled && p.querySelector(CONTENT)) filled = now;
    const look = themed || stand || noTheme;
    if (now - since > 5000 || look && filled && !laidOut && now - Math.max(filled, started || now) > 1500) return true;
    if (!filled || !started || !look) return false;
    const head = p.querySelector("ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer");
    if (head) {
      const shelf = p.querySelector("#secondary ytmusic-playlist-shelf-renderer");
      if (!head.hasAttribute("ml-gap") || shelf && (!shelf.hasAttribute("ml-cols") || "VL" + shelf.data?.playlistId !== p.browseId || head.data?.facepile && !head.hasAttribute("ml-pl"))) return false;
    }
    if (!laidOut) laidOut = now;
    if (now - laidOut > iconWait()) return true;
    if (!drawn(p) || head && [...head.querySelectorAll("#action-buttons > :is(yt-button-renderer, ytmusic-toggle-button-renderer)")].some(b => b.offsetWidth && !b.querySelector("button[aria-label]"))) return false;
    if (originals.waits(p)) return false;      // names still being asked for
    return now - laidOut > 500 || !p.querySelector(":scope > .background-gradient > #ml-pl-bg:not([hidden], [tinted])") && ![...p.querySelectorAll("img")].some(i => !(i.complete && i.naturalWidth > 1 && !i.src.startsWith("data:")) && onView(i));
  }
  const onView = e => { const r = e.getBoundingClientRect(); return r.width > 8 && r.height > 8 && r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0; };
  // YouTube Music fetches its icons late: until then there are only empty squares
  const drawn = box => !box || ![...box.querySelectorAll("yt-icon")].some(i => !i.querySelector("svg, img") && onView(i) && i.checkVisibility({ visibilityProperty: true, opacityProperty: false }) && (i.icon || i.inst?.icon));
  function tick() {
    ticking = false;
    const now = performance.now();
    const wait = held(), p = document.querySelector(PAGE);
    if (!wait) { if (started && dirty) pass(); return; }
    // nothing to lay out before there are songs or cards, and a slow computer mustn't spend its time on this instead of on the page
    if (started && now - lastPass > Math.max(dirty ? 50 : 250, took * 3) && (!p || filled || p.querySelector(CONTENT))) pass();
    if (wait === "all" && started && (now - started > 2500 || (themed || stand || noTheme) && (now - started > iconWait() || drawn(document.querySelector("ytmusic-nav-bar")) && drawn(document.querySelector("ytmusic-guide-renderer"))))) hold("page");
    if (p ? key && ready(p, now) : started && now - started > 1500) { if (started) pass(); document.documentElement.removeAttribute("ml-wait"); opened = true; return; }      // the last touch, then the page
    ask();
  }
  function ask() { if (!ticking) { ticking = true; requestAnimationFrame(tick); } }
  function look(muts) {
    if (!gate.isConnected && document.documentElement) { document.documentElement.append(gate); hold("all"); document.documentElement.setAttribute("ml-bar-soon", ""); ask(); }
    if (!themed) theme();
    if (!likesLooked) likesEarly();
    const p = document.querySelector(PAGE);
    if (!started && !starting && document.querySelector("ytmusic-browse-response") && document.body) start();
    const k = !p ? "" : p.localName === "ytmusic-search-page" ? "search" + location.search : p.browseId || "";
    if (k && k !== key) { key = k; since = performance.now(); filled = laidOut = 0; dirty = true; if (!held()) hold("page"); ask(); }
    else if (!dirty && muts.some(m => m.target.nodeType === 1 && m.target.closest(PAGE) && [...m.addedNodes].some(n => n.localName?.startsWith("ytmusic-")))) {
      dirty = true;
      const soon = 150 - (performance.now() - lastPass);      // a long list comes in many pieces
      if (held() || soon <= 0) ask(); else setTimeout(ask, soon);
    }
  }
  setTimeout(() => document.documentElement.removeAttribute("ml-bar-soon"), 15000);
  let starting = false;
  function start() {
    if (starting) return; starting = true;
    setTimeout(() => { try { musicleaner(); } finally { started = performance.now(); dirty = true; ask(); } }, 0);
  }
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
  look([]);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();

  function musicleaner() {

  /* ---------- settings ---------- */
  // 0 = the original size of every picture. Covers are often 3840 x 3840 and artist banners
  // 5760 x 3240, which takes a lot of memory on a page full of them. If scrolling ever stutters,
  // set this to a size such as 1600 and pictures will be asked for at most that big.
  const MAX_SIZE = 0;

  const root = document.documentElement;
  const ownCovers = new Map();   // playlist id -> address of the original cover you uploaded (part 5)

  /* ---------- 1. every picture at full resolution ----------
     Google's picture servers (lh3 / yt3.googleusercontent.com, yt3.ggpht.com) take the size at the
     end of the address, like "=w544-h544-l90-rj"; "=s0" asks for the original upload. */
  const GOOGLE = /^https:\/\/(lh\d|yt\d)\.(googleusercontent\.com|ggpht\.com)\//;
  const VIDEO = /^https:\/\/i\.ytimg\.com\/vi(_webp)?\/([\w-]{11})\//;
  const PLAYLIST_COVER = /^https:\/\/i\.ytimg\.com\/pl_c\//;

  function googleSized(src, spec) {
    const at = src.lastIndexOf("=");
    if (at < 0 || src.indexOf("/", at) >= 0) return null;
    return src.slice(0, at) + spec;
  }

  // Video pictures: the biggest stills YouTube keeps. A missing one comes back as a 120 x 90 grey
  // placeholder, so check the size and fall back to the next.
  const VIDEO_SIZES = ["maxresdefault", "hq720", "sddefault", "hqdefault"];

  // Playlist covers you uploaded yourself: these addresses are signed, so they can't be resized.
  // The largest YouTube offers is listed in the page's own data (544 x 544); use that one.
  function largestListed(img) {
    for (let el = img; el && el !== document.body; el = el.parentElement || el.getRootNode().host) {
      const list = el.data?.thumbnail?.thumbnails || el.data?.thumbnails;
      if (Array.isArray(list) && list.length) {
        const best = [...list].sort((a, b) => (b.width || 0) - (a.width || 0))[0];
        return best?.url ? [best.url] : null;
      }
    }
    return null;
  }

  function candidates(img, src) {
    if (GOOGLE.test(src)) {
      const f = googleSized(src, MAX_SIZE ? `=s${MAX_SIZE}` : "=s0");
      return f && f !== src ? [f] : null;
    }
    const v = src.match(VIDEO);
    if (v) return MAX_SIZE && MAX_SIZE < 640 ? null : VIDEO_SIZES.map(n => `https://i.ytimg.com/vi/${v[2]}/${n}.jpg`);
    if (PLAYLIST_COVER.test(src)) {
      const own = ownCovers.get(src.split("/pl_c/")[1].split("/")[0]);   // the original you uploaded here (part 5)
      if (own) { img.dataset.mlPl = src.split("/pl_c/")[1].split("/")[0]; return [own]; }
      return largestListed(img);
    }
    return null;
  }

  // load quietly in the background, then swap, so the small picture shows until the big one is ready
  const tried = new Map();   // address -> Promise<width, or 0 if it failed>
  function probe(url) {
    if (!tried.has(url)) tried.set(url, new Promise(done => {
      const p = new Image();
      p.decoding = "async";
      p.onload = () => (p.decode ? p.decode().catch(() => {}) : Promise.resolve()).then(() => done(p.naturalWidth));
      p.onerror = () => done(0);
      p.src = url;
    }));
    return tried.get(url);
  }

  // The wide photo on an artist's page: YouTube Music picks it from a list of <source> sizes that looks at the
  // window's width but not at how sharp the screen is, and that list wins over the picture's own address. So one
  // address goes in front of the list before anything is drawn: the same crop, with a pixel for every pixel of
  // the screen. Google needs up to 2 seconds to make a size nobody
  // asked for lately, so it is asked for early: with the artist's card, when the mouse gets to an artist's
  // name, or as soon as the page's data is in.
  const CROP = /=w\d+-h\d+-p/;
  const photoOf = src => src.slice(0, src.lastIndexOf("="));
  const isBanner = img => CROP.test(img.src) && GOOGLE.test(img.src) && img.parentElement?.tagName === "PICTURE"
    && !!img.closest("ytmusic-immersive-header-renderer, ytmusic-visual-header-renderer");
  function bannerUrl(photo) {
    const need = Math.max(innerWidth, 480) * devicePixelRatio;
    let w = [1440, 1920, 2560, 2880, 3840, 5120].find(n => n >= need - 1) || 5120;   // a few fixed sizes, so they are found again
    if (MAX_SIZE) w = Math.min(w, MAX_SIZE);
    return `${photo}=w${w}-h${Math.round(w / 2.4)}-p-l95-rj`;
  }
  const warmed = new Map();   // address -> the loaded picture; the last ones are held on to, so going back is instant
  function warm(photo, soon) {
    const url = bannerUrl(photo);
    let p = warmed.get(url);
    if (p) warmed.delete(url);
    else {
      p = new Image();
      p.fetchPriority = soon ? "high" : "low";
      p.ready = new Promise(done => { p.onload = () => done(true); p.onerror = () => { warmed.delete(url); done(false); }; });
      p.src = url;
    }
    warmed.set(url, p);
    if (warmed.size > 24) warmed.delete(warmed.keys().next().value);
    return p;
  }
  // which photo belongs to which artist, kept in this browser for links that are only a name
  const FACES = "ml-artist-photos";
  let faces = {}, facesTimer = 0;
  try { faces = JSON.parse(localStorage.getItem(FACES)) || {}; } catch (e) { /* starts empty */ }
  function face(id, photo) {
    if (!/^UC[\w-]{22}$/.test(id || "") || faces[id] === photo) return;
    delete faces[id]; faces[id] = photo;
    clearTimeout(facesTimer);
    facesTimer = setTimeout(() => {
      for (const old of Object.keys(faces).slice(0, -400)) delete faces[old];
      try { localStorage.setItem(FACES, JSON.stringify(faces)); } catch (e) { /* no room: hovering a name just won't help */ }
    }, 2000);
  }
  // an artist's card carries the same photo as the artist's page
  function warmCard(img) {
    const card = img.closest("ytmusic-two-row-item-renderer, ytmusic-responsive-list-item-renderer, ytmusic-card-shelf-renderer");
    const data = card && (card.data || card.inst?.data);
    const id = (data?.navigationEndpoint || data?.title?.runs?.[0]?.navigationEndpoint)?.browseEndpoint?.browseId;
    if (!/^UC/.test(id || "") || !GOOGLE.test(img.src)) return;
    face(id, photoOf(img.src));
    warm(photoOf(img.src));
  }
  for (const type of ["pointerover", "pointerdown", "focusin"]) document.addEventListener(type, e => {
    const id = e.target.closest?.("a[href*='channel/UC']")?.getAttribute("href").match(/UC[\w-]{22}/)?.[0];
    if (id && faces[id]) warm(faces[id], true);
  }, { capture: true, passive: true });
  // the photo in an artist page's data, which arrives a good moment before the page is drawn
  const warmData = text => {
    const m = /yt3\.googleusercontent\.com\\?\/([\w-]+)(?:=|\\u003d|\\x3d)w540-h225-p-/.exec(text);   // only the wide photo comes in this shape
    if (m) warm("https://yt3.googleusercontent.com/" + m[1], true);
  };
  if (/^\/(channel\/|@)/.test(location.pathname)) for (const t of document.scripts) if (/initialData/.test(t.textContent)) warmData(t.textContent);

  // runs in the same moment YouTube Music sets the photo, before the browser draws it
  function banner(img) {
    const photo = photoOf(img.src), url = bannerUrl(photo), pic = img.parentElement;
    let own = pic.querySelector("source[data-ml-banner]");
    if (own?.dataset.mlBanner === url) return;
    const other = own?.dataset.mlPhoto !== photo;   // not just the window that grew
    if (!own) { own = document.createElement("source"); own.dataset.mlBanner = ""; }
    const p = warm(photo, true), had = p.complete && p.naturalWidth > 0;
    Object.assign(own.dataset, { mlBanner: url, mlPhoto: photo });
    img.decoding = "sync";
    const put = () => { own.srcset = url; if (pic.firstElementChild !== own) pic.prepend(own); };
    if (!other) { p.ready.then(ok => { if (ok && own.dataset.mlBanner === url) put(); }); return; }
    put();
    if (had) { img.style.removeProperty("opacity"); return; }
    img.style.setProperty("opacity", "0", "important");
    const show = () => {
      if (own.dataset.mlBanner !== url || !img.style.opacity) return;
      img.style.removeProperty("opacity");
      img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    };
    p.ready.then(async ok => {
      if (own.dataset.mlBanner !== url) return;   // another artist by now
      if (!ok) own.remove();                      // YouTube Music's own sizes then
      await img.decode().catch(() => {});
      show();
    });
    setTimeout(show, 6000);                       // never an empty page on a very slow line
  }
  let sizing = 0;
  addEventListener("resize", () => {
    clearTimeout(sizing);
    sizing = setTimeout(() => document.querySelectorAll("source[data-ml-banner]").forEach(o => { const i = o.parentElement?.querySelector("img"); if (i && isBanner(i)) banner(i); }), 400);
  });

  async function upgrade(img) {
    if (isBanner(img)) return banner(img);
    warmCard(img);
    const src = img.currentSrc || img.src || "";
    if (!src || src.startsWith("data:") || img.dataset.mlFull === src) return;
    delete img.dataset.mlCover;
    const had = await knownCover(coverKey(src));      // a better cover found before (part 9): straight to it
    if ((img.currentSrc || img.src) !== src) return;  // another picture by now, which is upgraded by itself
    if (had) { Object.assign(img.dataset, { mlFull: had, mlCover: "", mlFrom: src }); img.src = had; return; }
    const list = candidates(img, src);
    if (list) for (const url of list) {
      if (url === src) break;
      const w = await probe(url);
      if (w > 120 && (img.currentSrc || img.src) === src) {   // still the same picture (lists reuse rows)
        img.dataset.mlFull = url;
        img.src = url;
        improve(img, src);   // part 9
        return;
      }
    }
    img.dataset.mlFull = src;
    if ((img.currentSrc || img.src) === src) improve(img, src);
  }

  let running = 0;
  const queue = [];
  function pump() {
    while (running < 6 && queue.length) {
      running++;
      upgrade(queue.shift()).finally(() => { running--; pump(); });
    }
  }

  // only pictures on screen or about to be, so a long playlist doesn't download hundreds at once
  const near = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) { queue.push(e.target); pump(); }
  }, { rootMargin: "800px 0px" });
  const seen = new WeakSet();
  function watch(img) {
    if (seen.has(img)) return;
    seen.add(img);
    near.observe(img);
  }
  // when YouTube Music puts a new (small) address on a picture, upgrade it again
  new MutationObserver(muts => {
    for (const m of muts) {
      if (m.type === "attributes") {
        const img = m.target;
        if (img.tagName === "IMG" && isBanner(img)) banner(img);
        else if (img.tagName === "IMG" && img.dataset.mlFull !== img.src) { near.unobserve(img); near.observe(img); }
      } else for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        for (const i of n.tagName === "IMG" ? [n] : n.querySelectorAll?.("img") || []) { if (isBanner(i)) banner(i); watch(i); }
      }
    }
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  document.querySelectorAll("img").forEach(i => { if (isBanner(i)) banner(i); watch(i); });
  early.remove();

  /* ---------- 2. the Now Playing background, coloured from the cover ----------
     The cover's average colour (vivid, mid-bright pixels count a little more), then a lighter,
     soft version of it at the top and a deep one at the bottom. Worked out from a tiny copy. */
  const tintCache = new Map();
  function tintOf(url) {
    if (tintCache.has(url)) return tintCache.get(url);
    const p = new Promise(res => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = c.height = 16;
          const g = c.getContext("2d");
          g.drawImage(img, 0, 0, 16, 16);
          const d = g.getImageData(0, 0, 16, 16).data;
          let r = 0, gg = 0, b = 0, w = 0;
          for (let i = 0; i < d.length; i += 4) {
            const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
            const wt = 1 + (mx - mn) / 40 + (mx > 40 && mx < 235 ? 1 : 0);
            r += d[i] * wt; gg += d[i + 1] * wt; b += d[i + 2] * wt; w += wt;
          }
          res(`${Math.round(r / w)} ${Math.round(gg / w)} ${Math.round(b / w)}`);
        } catch (e) { res(null); }
      };
      img.onerror = () => res(null);
      img.src = url;
    });
    tintCache.set(url, p);
    return p;
  }
  // the same colour at a new lightness, with its saturation capped
  function shade(rgb, l, maxSat = 0.3, minSat = 0) {
    let [r, g, b] = rgb.split(" ").map(n => +n / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l0 = (mx + mn) / 2, d = mx - mn;
    let h = 0;
    const sat = d ? Math.max(minSat, Math.min(maxSat, d / (1 - Math.abs(2 * l0 - 1)))) : 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r1, g1, b1].map(v => Math.round((v + m) * 255)).join(" ");
  }
  let lastCover = "";
  function colourFrom(src) {
    if (!src || src.startsWith("data:")) return;
    const small = GOOGLE.test(src) ? googleSized(src, "=s32") || src : src;
    if (small === lastCover) return;
    lastCover = small;
    tintOf(small).then(rgb => {
      if (!rgb || small !== lastCover) return;
      root.style.setProperty("--al-bg-top", shade(rgb, 0.46));
      root.style.setProperty("--al-bg-bot", shade(rgb, 0.13, 0.25));
      root.setAttribute("al-tinted", "");
    });
  }
  // The blurred cover behind Now Playing gets its own layer. (The theme used YouTube's spare copy
  // of the cover for it, but that copy sits inside the cover's frame, so it jumped whenever the
  // cover tilted.) A small copy is plenty: it's blurred anyway.
  function backdrop(src) {
    const page = document.querySelector("ytmusic-player-page");
    if (!page || !src || src.startsWith("data:")) return;
    let bg = document.getElementById("ml-np-bg");
    if (!bg || bg.parentElement !== page) {
      bg = bg || document.createElement("div");
      bg.id = "ml-np-bg";
      page.prepend(bg);
    }
    const small = GOOGLE.test(src) ? googleSized(src, "=s256") || src : src;
    bg.style.backgroundImage = `url("${small}")`;
    root.setAttribute("ml-bg", "");
  }
  let barImg = null;
  const barWatcher = new MutationObserver(() => {
    if (!barImg) return;
    colourFrom(barImg.getAttribute("src"));
    backdrop(barImg.getAttribute("src"));
  });
  function hookBar() {
    const img = document.querySelector("ytmusic-player-bar .thumbnail-image-wrapper img");
    if (!img || img === barImg) return;
    barImg = img;
    colourFrom(img.getAttribute("src"));
    backdrop(img.getAttribute("src"));
    barWatcher.disconnect();
    barWatcher.observe(img, { attributes: true, attributeFilter: ["src"] });
  }
  hookBar();
  setInterval(hookBar, 2000);   // the bar can be rebuilt; checking now and then is cheap

  /* ---------- 3. the Now Playing cover leans toward the mouse and catches the light ----------
     Made to behave like TIDAL's Now Playing cover (measured on its web player):
     - the cover turns at most a few degrees, 24 degrees per full width of travel from the centre,
       in a 1000px perspective, with no zoom;
     - a soft white light (15% at its middle, gone by 80% of its radius) sits on the side opposite
       the pointer, at full strength in the middle of the cover;
     - near the edges (the outer 15%) the tilt and the light both fade out, so the cover settles
       flat as the pointer leaves it;
     - everything glides on a critically damped spring (no wobble), about a third of a second
       to arrive, timed in milliseconds so it feels the same on any screen. */
  const COVERS = 'ytmusic-app-layout[player-ui-state="PLAYER_PAGE_OPEN"] ytmusic-player-page #player #thumbnail';
  const DEG = 24;          // degrees per full width of pointer travel (scaled by the edge fade)
  const EDGE = 0.15;       // the outer part of the cover where tilt and light fade out
  const W = 15;            // spring speed (per second)
  const LIGHT = "rgba(255, 255, 255, 0.15) 0%, rgba(255, 255, 255, 0.12) 10%, rgba(255, 255, 255, 0.08) 20%, " +
                "rgba(255, 255, 255, 0.04) 35%, rgba(255, 255, 255, 0.02) 50%, rgba(255, 255, 255, 0.004) 65%, transparent 80%";
  const KEYS = ["rx", "ry", "gx", "gy", "op"];
  const cur = { rx: 0, ry: 0, gx: 50, gy: 50, op: 0 }, vel = { rx: 0, ry: 0, gx: 0, gy: 0, op: 0 };
  const goal = { rx: 0, ry: 0, gx: 50, gy: 50, op: 0 };
  let raf = 0, art = null, glare = null, last = 0;
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function glareFor(el) {
    let g = el.querySelector(":scope > .ml-glare");
    if (!g) {
      g = document.createElement("div");
      g.className = "ml-glare";
      el.appendChild(g);
    }
    return g;
  }
  function clear(el) {
    el.classList.remove("al-tilting");
    el.style.removeProperty("transform");
    const g = el.querySelector(":scope > .ml-glare");
    if (g) g.style.opacity = "0";
  }
  function draw(now) {
    let dt = Math.min(0.05, (now - (last || now - 16)) / 1000);
    last = now;
    // critically damped spring, in small steps so it stays stable on slow frames
    while (dt > 0) {
      const h = Math.min(dt, 1 / 240); dt -= h;
      for (const k of KEYS) {
        vel[k] += (W * W * (goal[k] - cur[k]) - 2 * W * vel[k]) * h;
        cur[k] += vel[k] * h;
      }
    }
    if (art) {
      art.style.setProperty("transform", `perspective(1000px) rotateX(${cur.rx.toFixed(4)}deg) rotateY(${cur.ry.toFixed(4)}deg)`, "important");
      glare.style.background = `radial-gradient(circle at ${cur.gx.toFixed(2)}% ${cur.gy.toFixed(2)}%, ${LIGHT})`;
      glare.style.opacity = Math.max(0, Math.min(1, cur.op)).toFixed(3);
    }
    const moving = KEYS.some(k => Math.abs(goal[k] - cur[k]) > 0.002 || Math.abs(vel[k]) > 0.002);
    if (!moving && goal.op === 0) {
      if (art) clear(art);
      art = null; raf = 0; last = 0;
      return;
    }
    raf = moving ? requestAnimationFrame(draw) : 0;
    if (!moving) last = 0;
  }
  const start = () => { if (!raf) raf = requestAnimationFrame(draw); };
  function letGo() {
    if (goal.op !== 0 || goal.rx !== 0 || goal.ry !== 0) { goal.rx = goal.ry = 0; goal.op = 0; start(); }
  }
  document.addEventListener("pointermove", e => {
    const t = e.target instanceof Element ? e.target : null;
    let cover = t && t.closest(COVERS);
    if (!cover && t) {   // on Now Playing the pointer is over the picture inside #player
      // only the album cover: a song that plays as its video gets no tilt or shine
      const p = t.closest('ytmusic-app-layout[player-ui-state="PLAYER_PAGE_OPEN"] ytmusic-player-page:not([video-mode]) #player');
      cover = p && p.querySelector("#thumbnail");
    }
    if (!cover || e.pointerType !== "mouse" || calm() || cover.offsetWidth === 0) return letGo();
    if (cover !== art) {
      if (art) clear(art);
      for (const k of KEYS) vel[k] = 0;
      cur.rx = cur.ry = cur.op = 0;
      art = cover;
      glare = glareFor(cover);
      cover.classList.add("al-tilting");
    }
    // where the pointer is on the cover, measured without the tilt
    const w = cover.offsetWidth, h = cover.offsetHeight;
    const r = cover.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - (r.left + r.width / 2)) / w + 0.5));
    const y = Math.min(1, Math.max(0, (e.clientY - (r.top + r.height / 2)) / h + 0.5));
    const fade = Math.min(1, Math.min(x, 1 - x, y, 1 - y) / EDGE);
    if (cur.op === 0 && goal.op === 0) { cur.gx = (1 - x) * 100; cur.gy = (1 - y) * 100; }   // the light starts where it belongs
    goal.ry = (x - 0.5) * DEG * fade;
    goal.rx = (0.5 - y) * DEG * fade;
    goal.gx = (1 - x) * 100;
    goal.gy = (1 - y) * 100;
    goal.op = fade;
    start();
  }, { passive: true });
  document.addEventListener("pointerleave", letGo);
  // the playlist / album cover has no shine: tidy up what an older version left there
  document.querySelectorAll("ytmusic-responsive-header-renderer .ml-glare").forEach(g => g.remove());

  /* ---------- 4. music video quality ----------
     A song that only plays as its video plays at the highest quality YouTube offers for it (4K when
     there is one), unless another is picked from the quality button in the player bar (part 19).
     The choice is remembered for the next videos too.
     Better Lyrics has its own video quality setting and applies it to every video, so the choice is
     handed to Better Lyrics the way its own settings page does it (it then holds on every video).
     "Auto" hands control back to Better Lyrics' own setting. Without Better Lyrics, the choice is
     written where YouTube Music's player keeps the viewer's preferred quality and the video reloads
     at the same moment (and stays paused if it was). */
  const QKEY = "ml-video-quality";                  // "max", "auto" or a height such as "1080"
  const NAMES = { hd4320: 4320, hd2880: 2880, hd2160: 2160, hd1440: 1440, hd1080: 1080, hd720: 720, large: 480, medium: 360, small: 240, tiny: 144 };
  const wanted = () => localStorage.getItem(QKEY) || "max";
  const player = () => document.querySelector("ytmusic-player#player #movie_player");
  const videoMode = () => !!document.querySelector("ytmusic-player-page[video-mode]");

  function storePreference() {
    const w = wanted(), now = Date.now();
    if (w === "auto") { localStorage.removeItem("yt-player-quality"); return; }
    const q = w === "max" ? 4320 : +w;
    localStorage.setItem("yt-player-quality", JSON.stringify({
      data: JSON.stringify({ quality: q, previousQuality: q }), expiration: now + 365 * 864e5, creation: now }));
  }
  // the height the current video should play at, or 0 when any is fine
  function target(mp) {
    const w = wanted(); if (w === "auto") return 0;
    const have = (mp.getAvailableQualityLevels() || []).map(n => NAMES[n]).filter(Boolean);
    if (!have.length) return 0;
    return w === "max" ? Math.max(...have) : (have.filter(h => h <= +w).sort((a, b) => b - a)[0] || Math.min(...have));
  }
  let reloadedFor = "";
  function enforce() {
    const mp = player(); if (!mp || !videoMode() || !mp.getVideoData) return;
    const id = mp.getVideoData().video_id, goal = target(mp), now = NAMES[mp.getPlaybackQuality()] || 0;
    if (!id || !goal || now === goal || reloadedFor === id + goal) return;
    reloadedFor = id + goal;                         // try once per video and choice, never in a loop
    const paused = mp.getPlayerState() === 2, t = mp.getCurrentTime();
    mp.loadVideoById({ videoId: id, startSeconds: t });
    if (paused) {
      const stop = () => { if (mp.getPlayerState() === 1) { mp.pauseVideo(); mp.removeEventListener("onStateChange", stop); } };
      mp.addEventListener("onStateChange", stop);
    }
  }
  // Better Lyrics: its page script takes settings from this event, and re-reads its stored ones
  // when asked; whenever it sends its stored ones, the Musicleaner choice is sent again after them
  const BL_SET = "blyrics-video-quality-settings", BL_ASK = "blyrics-request-video-quality-settings";
  function tellBetterLyrics() {
    const w = wanted();
    if (w === "auto") { document.dispatchEvent(new Event(BL_ASK)); return; }
    const pref = w === "max" ? "hd4320" : (Object.keys(NAMES).find(k => NAMES[k] === +w) || "hd4320");
    document.dispatchEvent(new CustomEvent(BL_SET, { detail: JSON.stringify({ isHighResolutionVideoEnabled: true, preferredVideoQuality: pref, musicleaner: true }) }));
  }
  document.addEventListener(BL_SET, e => {
    if (wanted() !== "auto" && !String(e.detail).includes('"musicleaner"')) setTimeout(tellBetterLyrics, 0);
  });
  storePreference();
  tellBetterLyrics();
  setInterval(enforce, 3000);                        // new videos, and the first one after the page loads

  // round buttons on the big cover (the choice of quality is in the player bar, part 19)
  const css = document.createElement("style");
  css.textContent = `
    .ml-q-btn { position: absolute; right: 14px; bottom: 14px; z-index: 30; width: 40px; height: 40px; border: 0; padding: 0;
      border-radius: 12px; background: rgba(0, 0, 0, .14); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
      color: #fff; cursor: pointer; display: grid; place-items: center; opacity: 0; transition: opacity .25s ease, background .2s ease; }
    ytmusic-player-page[video-mode] #player:hover .ml-q-btn, .ml-q-btn.open { opacity: 1; }
    .ml-q-btn:hover { background: rgba(0, 0, 0, .26); }
    .ml-q-btn svg { filter: drop-shadow(0 1px 3px rgba(0, 0, 0, .45)); }
    .ml-q-btn svg { width: 24px; height: 24px; overflow: visible; }
    ytmusic-app-layout:not([player-ui-state="PLAYER_PAGE_OPEN"]) .ml-q-btn, ytmusic-player-page:not([video-mode]) .ml-q-btn { display: none !important; }`;
  document.head.appendChild(css);
  // YouTube Music only accepts HTML that went through a Trusted Types policy
  const tt = window.trustedTypes && trustedTypes.createPolicy ? trustedTypes.createPolicy("musicleaner-" + Date.now(), { createHTML: s => s }) : null;
  const html = s => tt ? tt.createHTML(s) : s;
  function label(h) { return h >= 2160 ? `${h}p 4K`.replace("4320p 4K", "4320p 8K") : h + "p"; }

  /* ---------- 5. your own playlist covers, sharp ----------
     YouTube only ever hands back a 544 x 544 copy of a cover you upload. So when you upload one in
     YouTube Music the normal way (Edit thumbnail > Choose from library > crop > Done), the picture
     exactly as cropped, at full size, is also kept in this browser, and shown wherever that
     playlist's cover appears. Only in this browser: a cover uploaded on another device, or before
     this script, shows YouTube's copy until it is uploaded here once more. "Remove custom image"
     forgets the kept copy too. */
  const db = new Promise((done, fail) => {
    const req = indexedDB.open("musicleaner", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("covers");
    req.onsuccess = () => done(req.result);
    req.onerror = () => fail(req.error);
  });
  async function store(mode, fn) {
    const t = (await db).transaction("covers", mode), st = t.objectStore("covers");
    const r = fn(st);
    return new Promise((done, fail) => { t.oncomplete = () => done(r && r.result); t.onerror = () => fail(t.error); });
  }
  // put a cover on every picture of that playlist on the page now (and drop a stale one)
  function showOwn(id) {
    const url = ownCovers.get(id);
    document.querySelectorAll(`img[src*="/pl_c/${id}/"], img[data-ml-pl="${id}"]`).forEach(img => {
      if (url) { img.dataset.mlPl = id; img.dataset.mlFull = url; img.src = url; }
      else if (img.dataset.mlPl === id) { delete img.dataset.mlPl; delete img.dataset.mlFull; }   // YouTube puts its new picture in
    });
  }
  function keep(id, blob) {
    const old = ownCovers.get(id);
    if (blob) ownCovers.set(id, URL.createObjectURL(blob)); else ownCovers.delete(id);
    showOwn(id);
    if (old) setTimeout(() => URL.revokeObjectURL(old), 5000);
  }
  store("readonly", st => st.getAllKeys()).then(async ids => {
    for (const id of ids || []) if (!/^(song|found):/.test(id)) keep(id, await store("readonly", st => st.get(id)));
  }).catch(() => {});

  // a short record of what happened, so a cover that didn't stick can be looked into
  function note(text) {
    try {
      const log = JSON.parse(localStorage.getItem("ml-cover-log") || "[]");
      log.push(new Date().toISOString().slice(0, 19) + " " + text);
      localStorage.setItem("ml-cover-log", JSON.stringify(log.slice(-30)));
    } catch (e) { /* ignore */ }
  }
  // YouTube Music turns down pictures over 15 MB (a 4800 x 4800 PNG is often 30 MB). A bigger one
  // is sent to it as the best JPEG that fits: same size in pixels, at the highest quality that stays
  // under 15 MB. The original itself is remembered, so the copy kept here is cut from it, not from
  // the JPEG.
  const LIMIT = 15 * 1024 * 1024;
  let original = null;   // { bmp, forSize } of the picture picked last
  document.addEventListener("change", async e => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "file" || !input.closest("yt-image-editor-renderer")) return;
    const file = input.files && input.files[0];
    if (!file || !/^image\//.test(file.type) || input.dataset.mlShrunk === String(file.size)) return;
    if (file.size <= LIMIT) { original = null; return; }
    e.stopImmediatePropagation();
    try {
      note(`picture is ${(file.size / 1048576).toFixed(1)} MB, finding the best JPEG under 15 MB`);
      const bmp = await createImageBitmap(file);
      const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0);
      const jpeg = q => new Promise(done => c.toBlob(done, "image/jpeg", q));
      // the highest quality that fits: try the best first, then narrow it down
      let best = await jpeg(1);
      if (!best || best.size > LIMIT) {
        let lo = 0.5, hi = 1; best = null;
        for (let k = 0; k < 7; k++) {
          const mid = (lo + hi) / 2, b = await jpeg(mid);
          if (b && b.size <= LIMIT) { best = b; lo = mid; } else hi = mid;
        }
        best = best || await jpeg(0.5);
      }
      const small = new File([best], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
      const dt = new DataTransfer(); dt.items.add(small);
      input.files = dt.files;
      input.dataset.mlShrunk = String(small.size);
      original = { bmp };
      note(`sending ${(small.size / 1048576).toFixed(1)} MB, ${bmp.width} x ${bmp.height}`);
    } catch (err) { note("could not make it smaller: " + err); input.dataset.mlShrunk = String(file.size); }   // hand the file on as it is, once
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, true);
  // the editor's crop, cut from the original picture when there is one
  function cropOf(editor) {
    const pick = name => editor[Object.keys(editor).find(k => k === name || k.endsWith("$" + name) || k.endsWith("_" + name))];
    const left = pick("overlayMarginLeft"), top = pick("overlayMarginTop"), w = pick("overlayWidth"), h = pick("overlayHeight");
    if (!original || ![left, top, w, h, editor.scaledImageWidth].every(Number.isFinite) || !editor.image) return editor.crop(false, false);
    const k = original.bmp.width / editor.scaledImageWidth;
    const sx = (left - editor.horizontalMargin) * k, sy = (top - editor.canvasMargin) * k, sw = w * k, sh = h * k;
    const side = Math.round(Math.min(sw, sh));
    const c = document.createElement("canvas"); c.width = c.height = side;
    c.getContext("2d").drawImage(original.bmp, sx, sy, sw, sh, 0, 0, side, side);
    return c;
  }

  // YouTube Music crops the picture in the page and uploads the result. When Done is pressed, the
  // same crop is read from its editor (YouTube's own code is left untouched) and kept here.
  document.addEventListener("click", e => {
    const done = e.target instanceof Element && e.target.closest("yt-image-editor-renderer #update-button");
    if (!done) return;
    try {
      const host = done.closest("yt-image-editor-renderer"), data = host.data || {};
      const id = data.onUploadEndpoint?.playlistEditEndpoint?.playlistId;
      const editor = host.polymerController && host.polymerController.imageEditor;
      if (!id || data.imageType !== "IMAGE_TYPE_PLAYLIST_THUMBNAIL" || !editor) { note(`done pressed, nothing to keep (${id ? "" : "no playlist "}${editor ? "" : "no editor"})`); return; }
      const canvas = cropOf(editor);
      note(`done pressed: crop ${canvas.width} x ${canvas.height}`);
      canvas.toBlob(blob => {
        if (!blob) { note("could not make the picture"); return; }
        store("readwrite", st => st.put(blob, id))
          .then(() => { note("kept " + blob.size); setTimeout(() => { keep(id, blob); colourFromUpload(id, canvas); }, 4000); })
          .catch(err => note("could not keep: " + err));
      }, "image/png");
    } catch (err) { note("error: " + err); }
  }, true);
  // "Remove custom image"
  document.addEventListener("click", e => {
    const item = e.target instanceof Element && e.target.closest("ytmusic-menu-service-item-renderer");
    const edit = item && item.data?.serviceEndpoint?.playlistEditEndpoint;
    if (edit && (edit.actions || []).some(a => a.action === "ACTION_REMOVE_CUSTOM_THUMBNAIL")) {
      store("readwrite", st => st.delete(edit.playlistId)).catch(() => {});
      keep(edit.playlistId, null);
    }
  }, true);

  /* ---------- 6. playlist covers in the sidebar ----------
     YouTube Music's sidebar only lists playlist names, with no pictures. The covers come from
     the same list the Library > Playlists page loads, asked for in the background through YouTube
     Music's own connection, and each sidebar row gets its playlist's cover (the theme draws it in the
     row's picture square). The list is asked for again when it may have changed: a new playlist in
     the sidebar, a cover you just changed, or every few minutes while you browse. */
  const guideCovers = new Map();   // playlist id -> cover address
  const askedFor = new Set();     // ids that were missing when the list was last asked for
  let coversAt = 0, coversBusy = false;
  try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem("ml-guide-covers")) || {})) guideCovers.set(k, v); } catch (e) { /* asked for below */ }      // last time's, so the sidebar has its pictures at once
  function coverIn(m) {
    const list = m.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
    const best = [...list].sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    if (!best?.url) return null;
    return GOOGLE.test(best.url) ? googleSized(best.url, "=s240") || best.url : best.url;   // 240px: sharp in the cover view (part 13) too
  }
  async function loadGuideCovers() {
    const nm = document.querySelector("ytmusic-app")?.networkManager;
    if (!nm || coversBusy) return;
    coversBusy = true; coversAt = Date.now();
    try {
      const found = new Map();
      let res = await nm.fetch("/browse", { browseId: "FEmusic_liked_playlists" });
      for (let page = 0; res && page < 8; page++) {
        let next = null;
        const walk = o => {
          if (!o || typeof o !== "object") return;
          const m = o.musicTwoRowItemRenderer;
          if (m) {
            const id = m.navigationEndpoint?.browseEndpoint?.browseId;
            const url = coverIn(m);
            if (id && url && !/^VLLM$/.test(id)) found.set(id.replace(/^VL/, ""), url);
            return;
          }
          if (o.nextContinuationData?.continuation) next = o.nextContinuationData.continuation;
          if (o.continuationCommand?.token) next = o.continuationCommand.token;
          for (const k in o) walk(o[k]);
        };
        walk(res);
        if (!next) break;
        res = await nm.fetch("/browse", { continuation: next });
      }
      if (found.size) { guideCovers.clear(); found.forEach((v, k) => guideCovers.set(k, v)); try { localStorage.setItem("ml-guide-covers", JSON.stringify(Object.fromEntries(found))); } catch (e) { /* no room */ } }
      for (const e of document.querySelectorAll("ytmusic-guide-entry-renderer")) {
        const id = (e.data?.navigationEndpoint?.browseEndpoint?.browseId || "").replace(/^VL/, "");
        if (id && !guideCovers.has(id)) askedFor.add(id);
      }
    } catch (e) { /* try again later */ }
    coversBusy = false;
    paintGuide();
    coloursAhead();
  }
  function paintGuide() {
    let missing = false, fresh = false;
    for (const e of document.querySelectorAll("ytmusic-guide-section-renderer:not(:first-child) ytmusic-guide-entry-renderer")) {
      const id = (e.data?.navigationEndpoint?.browseEndpoint?.browseId || "").replace(/^VL/, "");
      if (!id || id === "LM") continue;   // Liked Music keeps its heart
      const url = guideCovers.get(id);
      const want = url ? `url("${url}")` : "";
      if (e.style.getPropertyValue("--ml-guide-cover") !== want) {
        if (want) e.style.setProperty("--ml-guide-cover", want); else e.style.removeProperty("--ml-guide-cover");
      }
      if (!url) { missing = true; if (!askedFor.has(id)) fresh = true; }
    }
    // a playlist the list didn't have (just made): ask once more, not more than once a minute.
    // Rows the list never has (such as Episodes for Later) keep the placeholder and aren't asked again.
    if (fresh && guideCovers.size && Date.now() - coversAt > 60e3) loadGuideCovers();
  }
  setTimeout(loadGuideCovers, 1500);
  dress.push(paintGuide);
  setInterval(() => { if (Date.now() - coversAt > 5 * 60e3) loadGuideCovers(); else paintGuide(); }, 3000);
  // a cover changed here: YouTube's copy is ready a few seconds after the upload
  document.addEventListener("click", e => {
    if (e.target instanceof Element && e.target.closest("yt-image-editor-renderer #update-button, ytmusic-menu-service-item-renderer"))
      setTimeout(loadGuideCovers, 8000);
  }, true);

  /* ---------- 7. playlist and album pages: a colourful background that stays put ----------
     Like YouTube Music's phone app: the cover's colour strong at the top, a soft blurred copy of
     the cover in it, fading to the dark card further down. It is a fixed layer the size of the card,
     so it stays in place while the songs scroll. The theme styles it (#ml-pl-bg). */
  // The colours of a page are worked out once and kept in this browser, with a tiny copy of the cover, so they are
  // there together with the page and never those of the page before. They come from
  // YouTube Music's small copy, never from an original you uploaded: one of those is up to 38 MB and took seconds.
  const COLOURS = "ml-pl-colours", colours = new Map();      // page id -> { of: address of the picture, top, mid, pic }
  try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(COLOURS)) || {})) colours.set(k, v); } catch (e) { /* starts empty */ }
  let coloursTimer = 0;
  function keepColour(id, c) {
    colours.delete(id); colours.set(id, c);      // the latest at the end
    while (colours.size > 150) colours.delete(colours.keys().next().value);
    clearTimeout(coloursTimer);
    coloursTimer = setTimeout(() => { try { localStorage.setItem(COLOURS, JSON.stringify(Object.fromEntries(colours))); } catch (e) { /* no room: worked out again next time */ } }, 1000);
  }
  // the cover's main colour: the most common vivid hue (a plain average of a colourful cover
  // comes out grey-brown), from a tiny copy
  const colourAsks = new Map();      // address -> Promise<{ of, top, mid, pic }, or null>
  function colourOf(url, soon) {
    if (colourAsks.has(url)) return colourAsks.get(url);
    const p = new Promise(res => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.fetchPriority = soon ? "high" : "low";
      img.onload = () => {
        try {
          const c = document.createElement("canvas"); c.width = c.height = 24;
          const g = c.getContext("2d"); g.drawImage(img, 0, 0, 24, 24);
          const d = g.getImageData(0, 0, 24, 24).data, bins = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
          let all = [0, 0, 0, 0];
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i], gg = d[i + 1], b = d[i + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), ch = mx - mn;
            all[0] += r; all[1] += gg; all[2] += b; all[3]++;
            if (ch < 28 || mx < 40) continue;   // greys, blacks and whites don't vote
            let h = mx === r ? ((gg - b) / ch) % 6 : mx === gg ? (b - r) / ch + 2 : (r - gg) / ch + 4;
            const k = Math.floor(((h * 60 + 360) % 360) / 30), w = ch / 255;
            bins[k][0] += r * w; bins[k][1] += gg * w; bins[k][2] += b * w; bins[k][3] += w;
          }
          const top = bins.reduce((a, b) => (b[3] > a[3] ? b : a));
          const pick = top[3] > 6 ? top : all;   // an almost grey cover keeps its own grey
          const rgb = pick.slice(0, 3).map(v => Math.round(v / pick[3])).join(" ");
          // the cover's colour, vivid; a dark or dull cover's colour is lifted to at least half
          // strength so its gradient isn't a faint grey-brown
          const lift = pick !== all ? 0.5 : 0;
          // the copy that is blurred on the page: 64 pixels are plenty under a 64px blur, and it needs no loading
          c.width = 64; c.height = Math.max(1, Math.round(64 * img.naturalHeight / img.naturalWidth));
          g.imageSmoothingQuality = "high"; g.drawImage(img, 0, 0, c.width, c.height);
          res({ of: url, top: shade(rgb, 0.42, 0.62, lift), mid: shade(rgb, 0.2, 0.45, lift * 0.8), pic: c.toDataURL("image/jpeg", 0.85) });
        } catch (e) { res(null); }
      };
      img.onerror = () => res(null);
      img.src = url;
    });
    colourAsks.set(url, p);
    p.then(c => { if (!c) colourAsks.delete(url); });      // failed: may be asked for again
    return p;
  }
  const hasColours = id => /^(VL|MPREb_)/.test(id || "");      // playlists and albums
  // the same picture as the sidebar's (coverIn above), so a page worked out ahead gets exactly the colour it gets when it is open
  const smallCover = list => coverIn({ thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: list } } } }) || "";
  const pageCover = head => smallCover((head.data || head.inst?.data)?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails);
  // worked out ahead: every playlist in the sidebar's list, and whatever the mouse is on
  function colourAhead(id, url, soon) {
    if (!hasColours(id) || !url || colours.has(id)) return null;
    return colourOf(url, soon).then(c => { if (c && !colours.has(id)) keepColour(id, c); });
  }
  // a cover you just changed: YouTube Music's own copy of it comes only with the next visit
  function colourFromUpload(id, canvas) {
    const c = document.createElement("canvas"); c.width = c.height = 128;
    c.getContext("2d").drawImage(canvas, 0, 0, 128, 128);
    colourOf(c.toDataURL("image/jpeg", 0.9), true).then(v => {
      if (!v) return;
      keepColour("VL" + id, { ...v, of: "" });
      for (const bg of document.querySelectorAll("#ml-pl-bg")) if (bg.mlAt === "VL" + id) wearColour(bg, v);
    });
  }
  let aheadBusy = false;
  async function coloursAhead() {
    if (aheadBusy) return; aheadBusy = true;
    for (const [id, url] of [...guideCovers].slice(0, 100)) {
      const work = colourAhead("VL" + id, url);
      if (work) { await work; await new Promise(r => setTimeout(r, 120)); }      // one at a time, out of the page's way
    }
    aheadBusy = false;
  }
  for (const type of ["pointerover", "pointerdown", "focusin"]) document.addEventListener(type, e => {
    const t = e.target instanceof Element ? e.target : null, box = t && t.closest("ytmusic-two-row-item-renderer, ytmusic-responsive-list-item-renderer, ytmusic-card-shelf-renderer");
    const d = box && (box.data || box.inst?.data); if (!d) return;
    const link = t.closest("a[href*='browse/MPREb_']")?.getAttribute("href").match(/MPREb_[\w-]+/)?.[0];      // a song's album has the song's cover
    const id = link || (d.navigationEndpoint || d.title?.runs?.[0]?.navigationEndpoint)?.browseEndpoint?.browseId;
    colourAhead(id, smallCover((d.thumbnailRenderer || d.thumbnail)?.musicThumbnailRenderer?.thumbnail?.thumbnails), true);
  }, { capture: true, passive: true });

  function wearColour(bg, c) {
    const set = (k, v) => { if (bg.style.getPropertyValue(k) !== v) bg.style.setProperty(k, v); };
    set("--ml-pl-art", `url("${c.pic}")`); set("--ml-pl-top", c.top); set("--ml-pl-mid", c.mid);
    bg.setAttribute("tinted", "");
  }
  css.textContent += `
    html #ml-pl-bg { transition: left .4s var(--al-ease); }      /* the colours come with the page, they don't fade in after it */
    html #ml-pl-bg[ml-late] { transition: opacity .4s ease, left .4s var(--al-ease); }`;
  function plBackdrop() {
    const page = document.querySelector("ytmusic-browse-response:not([hidden])");
    const holder = page && page.querySelector(":scope > .background-gradient");
    const head = page && page.querySelector("ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer");
    let bg = holder && holder.querySelector(":scope > #ml-pl-bg");
    const id = head && hasColours(page.browseId) ? page.browseId : "", known = colours.get(id), url = head ? pageCover(head) : "";
    if (!holder || !head || !url && !known) { if (bg) bg.hidden = true; return; }
    if (!bg) {
      bg = document.createElement("div");
      bg.id = "ml-pl-bg";
      bg.appendChild(document.createElement("i"));
      holder.prepend(bg);
    }
    bg.hidden = false;
    const at = id || url;
    if (bg.mlAt !== at) {      // another page: the last one's colours go at once
      bg.mlAt = at; bg.mlOf = "";
      bg.removeAttribute("tinted"); bg.removeAttribute("ml-late");
      if (known) wearColour(bg, known);
    }
    else if (known && !bg.hasAttribute("tinted")) wearColour(bg, known);      // worked out ahead in the meantime
    if (!url || bg.mlOf === url) return;
    bg.mlOf = url;
    if (known?.of === url) return;
    colourOf(url, true).then(c => {      // not seen before, or the cover has a new address
      if (bg.mlAt !== at || bg.mlOf !== url) return;
      if (!c) { setTimeout(() => { if (bg.mlOf === url) bg.mlOf = ""; }, 5000); return; }
      if (id) keepColour(id, c);
      if (!held()) bg.setAttribute("ml-late", "");
      wearColour(bg, c);
    });
  }
  dress.push(plBackdrop); setInterval(plBackdrop, 800);

  // the box at the end of every song row (part 28): the like button's room, then the bubbles icon that opens the four buttons of parts 28 and 33
  const ROOM = 18;      // kept free between a row's text and the heart
  const LIKE_W = 92, FOUR_W = 32, SIDE_W = LIKE_W + FOUR_W;      // FOUR_W: the bubbles icon of part 33
  root.style.setProperty("--ml-side-w", SIDE_W + "px");

  /* ---------- 8. music videos in song lists ----------
     A row whose track is a music video (not the song's own audio track) is marked, so the theme
     can crop its wide picture to the same rounded square as the songs and put a video icon before
     the artist (before the E when it's explicit too). YouTube Music says which kind each track is
     in the row's own data. */
  function markVideos() {
    for (const r of document.querySelectorAll("ytmusic-responsive-list-item-renderer")) {
      const d = r.data;
      if (!d || r.__mlFor === d) continue;
      r.__mlFor = d;
      const t = (JSON.stringify(d.overlay || d.flexColumns?.[0] || d).match(/MUSIC_VIDEO_TYPE_(\w+)/) || [])[1];
      r.toggleAttribute("ml-video", !!t && t !== "ATV" && t !== "PRIVATELY_OWNED_TRACK" && t !== "PODCAST_EPISODE");
    }
  }
  dress.push(markVideos); setInterval(markVideos, 1000);

  /* ---------- 9. better covers from other music services ----------
     Some covers on YouTube Music are blurry, small pictures blown up to 1500px. Such a song or album
     gets the sharpest copy of the same picture that QQ Music, NetEase, Kuwo, Melon, Apple Music or
     Deezer has, or that people use as a playlist cover on NetEase or QQ Music. Videos keep their own picture. The page works out which song a picture belongs to; the
     extension's background part looks it up (covers.js), checks it is the same picture, and hands it
     back. Without the extension nobody answers and nothing changes. */
  const better = new Map();        // cover key -> Promise<address of the better picture, or null>
  const waiting = new Map();       // question number -> what to do with its answer
  let asks = 0;
  document.addEventListener("ml-cover-answer", e => {
    const { id, r } = JSON.parse(e.detail), done = waiting.get(id);
    if (done) { waiting.delete(id); done(r); }
  });
  function coverKey(src) {
    return GOOGLE.test(src) ? "g:" + (googleSized(src, "") || src).replace(/^https:\/\/[^/]+\//, "") : null;
  }
  const words = t => (t?.runs || []).map(r => r.text).join("") || t?.simpleText || "";
  const pageOf = r => r.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || "";
  // On albums the player can still report the video while the song shows (part 12): then go by the
  // player bar. A video has its own still there, never a cover, so it stays out.
  function inBar() {
    const bar = document.querySelector("ytmusic-player-bar"), img = bar?.querySelector(".thumbnail-image-wrapper img");
    const pic = !img ? "" : img.src.startsWith("blob:") ? img.dataset.mlFrom || "" : img.src;
    const saidIn = c => { const e = bar?.querySelector(c); return e ? originals.said(e) : undefined; }, title = saidIn(".title")?.trim(), by = saidIn(".byline")?.split("•")[0].trim();
    return title && GOOGLE.test(pic) ? { type: "MUSIC_VIDEO_TYPE_ATV", title, artist: by || "", album: "", pic, key: coverKey(pic) } : null;
  }
  // the song that is playing, from the player itself (null for a video)
  function nowPlaying() {
    const d = player()?.getPlayerResponse?.()?.videoDetails;
    if (!d || !/_ATV$/.test(d.musicVideoType || "")) return inBar();
    const pic = (d.thumbnail?.thumbnails || []).map(t => t.url).find(u => GOOGLE.test(u));
    return pic ? { type: d.musicVideoType, title: d.title, artist: d.author, album: "", pic, key: coverKey(pic) } : null;
  }
  // null while the picture and the player are out of step
  const playing = key => [nowPlaying(), inBar()].find(s => s && s.key === key) || null;
  const HOLDERS = "ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item, ytmusic-two-row-item-renderer, ytmusic-card-shelf-renderer, ytmusic-responsive-header-renderer";
  function songOf(img, key) {
    if (img.closest("ytmusic-player-bar, ytmusic-player")) return playing(key);
    const el = img.closest(HOLDERS), d = el && (el.data || el.__data?.data);
    if (!d) return null;
    const cols = (d.flexColumns || []).map(c => c.musicResponsiveListItemFlexColumnRenderer?.text);
    const title = words(d.title) || words(cols[0]);
    const runs = [...cols.slice(1), d.subtitle, d.longBylineText, d.straplineTextOne].flatMap(t => t?.runs || (t?.simpleText ? [{ text: t.simpleText }] : []));
    const by = runs.filter(r => /ARTIST|USER_CHANNEL/.test(pageOf(r))).map(r => r.text);
    const type = (JSON.stringify([d.overlay, d.thumbnailOverlay, d.navigationEndpoint, d.title, d.buttons, cols[0]]).match(/MUSIC_VIDEO_TYPE_\w+/) || [])[0] || "";
    const isAlbum = el.localName === "ytmusic-responsive-header-renderer" ? /MPREb_/.test(location.search + location.pathname) || pageOf({ navigationEndpoint: el.closest("ytmusic-browse-response")?.navigationEndpoint }) === "MUSIC_PAGE_TYPE_ALBUM"
      : pageOf(d) === "MUSIC_PAGE_TYPE_ALBUM" || pageOf(d.title?.runs?.[0] || {}) === "MUSIC_PAGE_TYPE_ALBUM";
    const plain = runs.map(r => r.text.trim()).filter(t => t && t !== "•" && t !== "&" && !/^(song|video|album|single|ep)$/i.test(t) && !/^\d/.test(t));
    return { type: isAlbum ? "ALBUM" : type, title, artist: by.join(" & ") || plain[0] || "",
      album: runs.find(r => pageOf(r) === "MUSIC_PAGE_TYPE_ALBUM")?.text || "" };
  }
  // what to ask for this picture: null = leave it as it is
  function question(img, src, key) {
    const s = songOf(img, key);
    if (!s || !s.title) return null;
    const kind = s.type === "ALBUM" ? "album" : /_ATV$/.test(s.type) ? "song" : null;
    if (!kind) return null;
    return { kind, key, title: s.title, artist: s.artist, album: s.album, now: googleSized(src, "=s256") || src };
  }
  // Covers found before are kept in this browser (the last 300), so they show at once: asking for one
  // again took up to 7 seconds while the page was still loading.
  const KEPT = "ml-covers-found", kept = (() => { try { return JSON.parse(localStorage.getItem(KEPT)) || []; } catch (e) { return []; } })();
  const known = new Map();         // cover key -> Promise<address of the kept picture, or null>
  function knownCover(key) {
    if (!key) return null;
    if (ownCovers.has("song:" + key)) return ownCovers.get("song:" + key);
    if (!known.has(key) && kept.includes(key)) {
      known.set(key, store("readonly", st => st.get("found:" + key)).then(b => b ? URL.createObjectURL(b) : null, () => null));
      known.get(key).then(url => { if (url && !better.has(key)) better.set(key, Promise.resolve(url)); });
    }
    return known.get(key) || null;
  }
  // the newest are fetched right away, while YouTube Music is still loading
  for (const key of kept.slice(-40)) knownCover(key);
  function remember(key, blob, url) {
    known.set(key, Promise.resolve(url));
    store("readwrite", st => st.put(blob, "found:" + key)).then(() => {
      if (!kept.includes(key)) kept.push(key);
      while (kept.length > 300) { const old = kept.shift(); store("readwrite", st => st.delete("found:" + old)).catch(() => {}); }
      localStorage.setItem(KEPT, JSON.stringify(kept));
    }).catch(() => {});
  }
  const thorough = new Set();      // keys already looked up in full
  function ask(v, first) {
    if (first && v.title && !thorough.has(v.key)) {   // a list row only had the quick check: look again, in full
      thorough.add(v.key);
      const quick = better.get(v.key);
      if (quick) {       // and without waiting for that check, which may stand far back in the line
        better.delete(v.key);
        const full = ask(v, true), either = Promise.race([quick.then(url => url || full), full.then(url => url || quick)]);
        better.set(v.key, either);
        return either;
      }
    }
    if (!better.has(v.key)) better.set(v.key, new Promise(done => {
      const id = ++asks, stop = setTimeout(() => { waiting.delete(id); better.delete(v.key); done(null); }, 120e3);
      waiting.set(id, async r => {
        clearTimeout(stop);
        if (!r) return done(null);
        const blob = await (await fetch(r.url)).blob(), url = URL.createObjectURL(blob);
        if (!await probe(url)) return done(null);
        remember(v.key, blob, url);
        done(url);
      });
      document.dispatchEvent(new CustomEvent("ml-cover-ask", { detail: JSON.stringify({ id, v, first }) }));
    }));
    return better.get(v.key);
  }
  // called once a picture is at its best YouTube Music size
  function improve(img, src, tries = 0) {
    const key = coverKey(src);
    if (!key) return;
    const v = question(img, src, key) || (better.has(key) ? { key } : null);
    const bar = !!img.closest("ytmusic-player-bar, ytmusic-player");
    if (!v) {   // the player can lag a moment behind its picture
      if (bar && tries < 5 && !playing(key)) setTimeout(() => { if (img.isConnected && coverKey(img.src) === key) improve(img, src, tries + 1); }, 1000);
      return;
    }
    ask(v, bar || v.kind === "album" && !!img.closest("ytmusic-responsive-header-renderer")).then(url => {
      if (!url) return;
      // everywhere this cover shows now, so a list and the player never differ
      wear(key, ownCovers.get("song:" + key) || url);   // one you gave yourself always wins
    });
  }
  // the YouTube Music picture an <img> stands for, also while it shows a better one
  const standsFor = i => coverKey(i.src.startsWith("blob:") && i.dataset.mlFull === i.src ? i.dataset.mlFrom || "" : i.src);
  function wear(key, url) {
    for (const i of document.images) if (standsFor(i) === key && i.src !== url) {
      if (!i.src.startsWith("blob:")) i.dataset.mlFrom = i.src;
      i.dataset.mlFull = url; i.dataset.mlCover = ""; i.src = url;
    }
  }

  // Your own picture for a song: with the playback page open, paste a picture (Ctrl+V) or drop one on
  // the cover. It shows wherever that cover shows, and is kept in this browser next to the playlist
  // covers of part 5. Alt+click the cover to go back to the normal one.
  function wearOwn(key, blob) {
    const old = ownCovers.get("song:" + key), url = URL.createObjectURL(blob);
    ownCovers.set("song:" + key, url);
    better.set(key, Promise.resolve(url));
    wear(key, url);
    if (old) setTimeout(() => URL.revokeObjectURL(old), 5000);
  }
  store("readonly", st => st.getAllKeys()).then(async ids => {
    for (const id of ids || []) if (String(id).startsWith("song:")) wearOwn(id.slice(5), await store("readonly", st => st.get(id)));
  }).catch(() => {});
  const openPlayer = () => document.querySelector('ytmusic-app-layout[player-ui-state="PLAYER_PAGE_OPEN"] ytmusic-player-page:not([video-mode])');
  const onCover = e => { const r = openPlayer()?.querySelector("#player #song-image")?.getBoundingClientRect(); return !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
  async function takeOwn(data) {
    const file = [...(data?.files || [])].find(f => /^image\//.test(f.type)), s = file && nowPlaying();
    if (!s) return;
    const blob = new Blob([await file.arrayBuffer()], { type: file.type });
    if (!await createImageBitmap(blob).catch(() => null)) return;      // not a picture Chrome can show
    await store("readwrite", st => st.put(blob, "song:" + s.key));
    wearOwn(s.key, blob);
    note("own cover for " + s.title);
  }
  document.addEventListener("paste", e => {
    if (!openPlayer() || e.composedPath().some(n => n.matches?.("input, textarea, [contenteditable]"))) return;
    if ([...(e.clipboardData?.files || [])].some(f => /^image\//.test(f.type))) { e.preventDefault(); takeOwn(e.clipboardData); }
  }, true);
  document.addEventListener("dragover", e => { if (e.dataTransfer?.types.includes("Files") && onCover(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }, true);
  document.addEventListener("drop", e => { if (e.dataTransfer?.types.includes("Files") && onCover(e)) { e.preventDefault(); e.stopPropagation(); takeOwn(e.dataTransfer); } }, true);
  document.addEventListener("click", e => {
    const s = e.altKey && onCover(e) && nowPlaying(), url = s && ownCovers.get("song:" + s.key);
    if (!url) return;
    e.preventDefault(); e.stopPropagation();
    ownCovers.delete("song:" + s.key); better.delete(s.key); thorough.delete(s.key);
    store("readwrite", st => st.delete("song:" + s.key)).catch(() => {});
    for (const i of document.images) if (i.src === url) { const from = i.dataset.mlFrom; delete i.dataset.mlFull; i.src = from; }
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }, true);

  // A click on the big cover does nothing: YouTube Music would pause the song.
  // Buttons on it, and songs that play as their music video, work as before.
  for (const kind of ["click", "dblclick"]) document.addEventListener(kind, e => {
    const t = e.target instanceof Element && e.target.closest("ytmusic-player#player") ? e.target : null;
    if (!t || !openPlayer()?.contains(t) || t.closest("button, a, input, [role=button], yt-icon-button, tp-yt-paper-icon-button")) return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  css.textContent += `
    html ytmusic-app-layout[player-ui-state="PLAYER_PAGE_OPEN"] ytmusic-player-page:not([video-mode]) ytmusic-player#player :is(#song-image, #thumbnail, #song-media-window, .song-media-controls, #movie_player, img) { cursor: default !important; }`;

  /* ---------- 10. animated covers ----------
     Some albums have a moving cover on Apple Music. When the song that is playing has one, it plays
     (silent, looping) over the cover on the playback page, and leans and shines with it. It stops
     when the page is closed. Nothing is added when Better Lyrics Shaders already shows its own.
     It comes in several versions, best first: up to 2160 pixels as HEVC, then 1080 as H.264. The first
     one this computer says it plays smoothly is used. When it stutters anyway, or the connection can't
     keep up, the next one takes over, also for the songs after it until the page is loaded again. */
  const moving = new Map();        // cover key -> Promise<its versions, best first, or null>
  function askMotion(s) {
    if (!moving.has(s.key)) moving.set(s.key, new Promise(done => {
      const id = ++asks, stop = setTimeout(() => { waiting.delete(id); moving.delete(s.key); done(null); }, 120e3);
      waiting.set(id, r => { clearTimeout(stop); done(r?.films?.length ? r.films : null); });
      const v = { kind: "song", key: s.key, title: s.title, artist: s.artist, album: "", now: googleSized(s.pic, "=s256") || s.pic };
      document.dispatchEvent(new CustomEvent("ml-cover-ask", { detail: JSON.stringify({ id, v, first: true, motion: true }) }));
    }));
    return moving.get(s.key);
  }
  const film = document.createElement("video");
  film.className = "ml-motion"; film.muted = film.loop = film.playsInline = true; film.disablePictureInPicture = true;
  film.addEventListener("playing", () => film.classList.add("on"));
  let filmFor = "", movingOff = () => false;      // movingOff: switched off for the song that plays (part 33)
  let films = [], filmAt = 0, filmMost = Infinity;       // the versions of the one shown, which one plays, and the most bits a second that still went well
  let filmTick = 0, filmStuck = 0, filmBad = 0, filmSeen = { total: 0, dropped: 0 };
  async function filmPlays(f) {
    if (!f.codec || f.codec.startsWith("avc1")) return true;
    if (f.rate > filmMost) return false;
    try {
      const can = await navigator.mediaCapabilities.decodingInfo({ type: "file",
        video: { contentType: `video/mp4; codecs="${f.codec}"`, width: f.width, height: f.width, bitrate: f.rate, framerate: f.fps } });
      return can.supported && can.smooth && can.powerEfficient;      // not power efficient = worked out by the processor, which would heat up
    } catch (e) { return false; }
  }
  function startFilm() {
    filmTick = filmStuck = filmBad = 0; filmSeen = { total: 0, dropped: 0 };
    film.classList.remove("on"); film.src = films[filmAt].url; film.play().catch(() => {});
  }
  function nextFilm(slow) {
    if (!filmFor || filmAt + 1 >= films.length) return;
    if (slow) filmMost = films[filmAt].rate - 1;
    filmAt++; startFilm();
  }
  film.addEventListener("error", () => nextFilm(false));
  function watchFilm() {           // once a second while it shows
    if (filmAt + 1 >= films.length) return;
    filmTick++;
    filmStuck = film.readyState < 3 ? filmStuck + 1 : Math.max(0, filmStuck - .1);
    if (filmStuck >= (film.classList.contains("on") ? 3 : 8)) return nextFilm(true);
    if (filmTick % 5) return;
    const q = film.getVideoPlaybackQuality(), total = q.totalVideoFrames - filmSeen.total, dropped = q.droppedVideoFrames - filmSeen.dropped;
    filmSeen = { total: q.totalVideoFrames, dropped: q.droppedVideoFrames };
    if (filmTick > 5 && total > 30) filmBad = dropped / total > .1 ? filmBad + 1 : 0;      // the first seconds are busy with the page itself
    if (filmBad >= 2) nextFilm(true);
  }
  function dropFilm() {
    if (!filmFor) return;
    filmFor = ""; film.classList.remove("on"); film.pause(); film.removeAttribute("src"); film.load(); film.remove();
  }
  function motionCover() {
    const open = document.querySelector('ytmusic-app-layout[player-ui-state="PLAYER_PAGE_OPEN"] ytmusic-player-page:not([video-mode])');
    const s = open && !calm() && !document.hidden && !movingOff() && nowPlaying();
    if (!s || document.getElementById("bls-video")) return dropFilm();
    if (filmFor && filmFor !== s.key) dropFilm();
    const box = open.querySelector("#player #song-image #thumbnail");
    if (!box) return;
    if (filmFor && film.parentNode === box) return watchFilm();
    askMotion(s).then(async list => {
      if (!list) return;
      const good = [];
      for (const f of list) if (await filmPlays(f)) good.push(f);
      if (!good.length || nowPlaying()?.key !== s.key || film.parentNode === box) return;
      filmFor = s.key; films = good; filmAt = 0; box.append(film); startFilm();
    });
  }
  css.textContent += `
    .ml-motion { position: absolute; inset: 0; z-index: 1; width: 100%; height: 100%; object-fit: cover; border-radius: inherit;
      pointer-events: none; opacity: 0; transition: opacity .6s ease; }
    .ml-motion.on { opacity: 1; }`;
  setInterval(motionCover, 1000);
  document.addEventListener("visibilitychange", motionCover);

  /* ---------- 11. dragging songs and the select square ----------
     Two faults in YouTube Music's own playlist dragging:
     - A song picked up by its right half never moved: the picture that follows the mouse jumps left,
       out of the list, so the list ignored it. The theme now holds it over the list; this part tells
       it where the list is.
     - Any press that moves 2px counts as a drag, so a slightly moving click on the select square,
       the thumbs or the ⋮ did nothing. A press on those no longer starts a drag. */
  window.addEventListener("mousedown", e => {
    const path = e.composedPath();
    const row = path.find(n => n.localName === "ytmusic-responsive-list-item-renderer");
    if (!row || !row.closest("ytmusic-playlist-shelf-renderer")) return;
    // in select mode a see-through layer lies over the square, so go by where the mouse is
    const box = row.querySelector("yt-checkbox-renderer")?.getBoundingClientRect();
    const onBox = box && box.width && e.clientX >= box.left - 6 && e.clientX <= box.right + 6 && e.clientY >= box.top - 6 && e.clientY <= box.bottom + 6;
    if (onBox || path.some(n => n.localName === "ytmusic-menu-renderer")) { e.stopPropagation(); return; }
    const r = row.getBoundingClientRect(), root = document.documentElement.style;
    root.setProperty("--ml-drag-x", r.left + "px");
    root.setProperty("--ml-drag-w", r.width + "px");
    root.setProperty("--ml-drag-h", r.height + "px");
  }, true);

  /* ---------- 12. songs instead of music videos on albums ----------
     On an album or single, YouTube Music swaps some songs for their music video, on the page and in
     the queue . The song itself is still in the
     album's own playlist (OLAK5uy_...), at the same place, so the two lists are laid side by side
     and the song put back. Playlists: part 29. A video opened from search or Home stays one. */
  const songsOf = new Map();       // album playlist -> Promise<Map(video id -> [{ id, row }])>
  const ALBUM = /^OLAK5uy_/;
  const each = (o, key, f) => {
    if (!o || typeof o !== "object") return;
    for (const k in o) if (k === key) f(o[k]); else each(o[k], key, f);
  };
  const all = (o, key) => { const out = []; each(o, key, x => out.push(x)); return out; };
  const kindOf = o => (JSON.stringify(o || {}).match(/MUSIC_VIDEO_TYPE_(\w+)/) || [])[1];
  const tube = (path, body) => document.querySelector("ytmusic-app").networkManager.fetch(path, body);
  const queueIn = j => all(j, "playlistPanelRenderer")[0]?.contents || [];
  const itemOf = c => c.playlistPanelVideoRenderer || c.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;

  // the songs both lists share are the fixed points; videos between two of them are paired with the
  // songs between the same two, and only when there are equally many. One video can stand in for
  // several songs (a single and its instrumental), so each video gets its songs in order.
  function pair(shown, real) {
    const out = new Map(), at = new Map(real.map((r, i) => [r.id, i]));
    let from = 0, gap = [];
    const close = to => {
      if (gap.length && gap.length === to - from) gap.forEach((s, i) => {
        if (s.video && real[from + i].song) out.set(s.id, [...(out.get(s.id) || []), real[from + i]]);
      });
      gap = [];
    };
    for (const s of shown) {
      const i = at.get(s.id);
      if (i === undefined || i < from) gap.push(s); else { close(i); from = i + 1; }
    }
    close(real.length);
    return out;
  }
  function songs(list) {
    if (!songsOf.has(list)) songsOf.set(list, (async () => {
      // contentCheckOk marks this as the script's own question, see below
      const [album, queue] = await Promise.all([tube("/browse", { browseId: "VL" + list }), tube("/next", { playlistId: list, contentCheckOk: true })]);
      const shelf = all(album, "musicPlaylistShelfRenderer")[0];
      const real = all(shelf, "musicResponsiveListItemRenderer").map(row => ({ id: row.playlistItemData?.videoId, song: kindOf(row.overlay) === "ATV", row })).filter(r => r.id);
      const shown = queueIn(queue).map(itemOf).filter(Boolean).map(v => ({ id: v.videoId, video: kindOf(v.navigationEndpoint) !== "ATV" }));
      return pair(shown, real);
    })().catch(() => { setTimeout(() => songsOf.delete(list), 30e3); return new Map(); }));
    return songsOf.get(list);
  }

  const songsGot = new Map();      // album -> what songs() found, once it is there
  if (originals.on && /[?&]list=OLAK5uy_/.test(location.search) && document.querySelector("ytmusic-app")?.networkManager) songs(new URLSearchParams(location.search).get("list"));      // their titles wait for it

  const nameOf = row => row?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map(x => x.text).join("") || "";
  // draws a row again. With new data it stops following the selection, and only follows it again when its id there is a new one: so the old id is forgotten
  function redraw(r, d) {
    const row = r.inst || r.polymerController || r;
    if (row.multiSelectItem) row.multiSelectItem = "";
    r.data = { ...d };
  }
  // the rows on the album's page
  async function songRows() {
    if (!location.search.includes("list=OLAK5uy_")) return;
    const list = new URLSearchParams(location.search).get("list");
    const rows = [...document.querySelectorAll("ytmusic-browse-response ytmusic-responsive-list-item-renderer[ml-video]")]
      .filter(r => r.data && !r.data.mlSong && all(r.data.overlay, "watchEndpoint")[0]?.playlistId === list);
    if (!rows.length) return;
    const found = await songs(list); songsGot.set(list, found);
    for (const r of rows) {
      const d = r.data, list = (d && found.get(d.playlistItemData?.videoId)) || [], name = nameOf(d);
      const s = list.find(x => nameOf(x.row) === name) || (list.length === 1 ? list[0] : null);
      if (!s) continue;
      // the page keeps the same object in its own list, so change that one, then redraw the row
      if (kindOf(d.overlay) === "OMV") d.mlVideo = d.playlistItemData.videoId;      // the song's short comes from it (part 28)
      Object.assign(d, { mlSong: true, overlay: s.row.overlay, menu: s.row.menu, playlistItemData: s.row.playlistItemData });
      const from = all(s.row.flexColumns?.[0], "navigationEndpoint")[0], run = d.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0];
      if (from && run) run.navigationEndpoint = from;
      const tick = row => all(row.multiSelectCheckbox, "updateMultiSelectStateCommand")[0], its = tick(s.row), mine = tick(d);
      if (its?.multiSelectItem && mine) mine.multiSelectItem = its.multiSelectItem;      // ticking the row picks the song
      redraw(r, d);
    }
    markVideos();
  }
  dress.push(songRows); setInterval(songRows, 500);

  // the queue: YouTube Music fills it from its answer to "next", where the videos are again
  async function songQueue(j, body) {
    const swaps = queueIn(j).map(c => ({ c, v: itemOf(c) })).filter(x => x.v && kindOf(x.v.navigationEndpoint) !== "ATV");
    if (!swaps.length) return false;
    const found = await songs(body.playlistId);
    const used = new Map();
    for (const x of swaps) {
      const n = used.get(x.v.videoId) || 0;
      x.song = found.get(x.v.videoId)?.[n]?.id;
      used.set(x.v.videoId, n + 1);
    }
    const todo = swaps.filter(x => x.song);
    if (!todo.length) return false;
    // the one that is about to play: the song that was clicked, else the marked one, else the first
    const cur = j.currentVideoEndpoint?.watchEndpoint, mine = todo.filter(x => x.v.videoId === cur?.videoId);
    const clicked = todo.find(x => x.song === body.videoId), playNow = clicked || mine.find(x => x.v.selected) || mine[0];
    return putSongs(j, todo, clicked, playNow);
  }
  // the queue's own entries for these songs
  async function songItems(ids) {
    const got = await Promise.all(Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => tube("/music/get_queue", { videoIds: ids.slice(i * 50, i * 50 + 50) })));
    return new Map(got.flatMap(g => g.queueDatas || []).map(q => itemOf(q.content || {})).filter(Boolean).map(v => [v.videoId, v]));
  }
  // a song's entry in the place of the video's, or null
  function asItem(plain, v, any) {      // any: a video will do too (part 33)
    if (!plain || !any && kindOf(plain.navigationEndpoint) !== "ATV") return null;
    const song = JSON.parse(JSON.stringify(plain)), old = v.navigationEndpoint?.watchEndpoint, now = song.navigationEndpoint?.watchEndpoint;
    if (!old || !now) return null;
    for (const k of ["playlistId", "index", "playlistSetVideoId"]) if (k in old) now[k] = old[k];
    for (const k of ["selected", "playlistSetVideoId", "canReorder", "playlistEditParams", "queueNavigationEndpoint"]) if (k in v) song[k] = v[k]; else delete song[k];
    const target = song.queueNavigationEndpoint?.queueAddEndpoint?.queueTarget;
    if (target?.videoId) target.videoId = song.videoId;
    return song;
  }
  // todo: [{ c: the queue's entry, v: the video in it, song: the song's id }]
  async function putSongs(j, todo, clicked, playNow) {
    if (!todo.length) return false;
    const items = await songItems([...new Set(todo.map(x => x.song))]), cur = j.currentVideoEndpoint?.watchEndpoint;
    let done = false;
    for (const x of todo) {
      const song = asItem(items.get(x.song), x.v); if (!song) continue;
      const now = song.navigationEndpoint.watchEndpoint;
      if (clicked) song.selected = x === clicked;
      if (x === playNow && cur) { cur.videoId = x.song; if (now.watchEndpointMusicSupportedConfigs) cur.watchEndpointMusicSupportedConfigs = now.watchEndpointMusicSupportedConfigs; }
      delete x.c.playlistPanelVideoWrapperRenderer;
      x.c.playlistPanelVideoRenderer = song;
      done = true;
    }
    return done;
  }

  /* ---------- 29. songs instead of music videos on playlists ----------
     A playlist keeps
     the video itself, and which song belongs to it is only told to Premium accounts. So the song is looked up by title,
     artists, guests and length, without the account (nothing lands in the search history), and only a sure match counts: "(Live)" finds
     only a live one, and a video by a fan's channel or one nobody is sure of stays a video. The playlist itself is never changed: the
     row shows and plays the song, while like, remove and drag still mean what is saved there. An artist's Videos page,
     mixes and videos opened by themselves stay videos. Answers are kept in this browser. */
  const songIdOf = d => d?.mlSongId || d?.playlistItemData?.videoId || "";
  const mates = (() => {
    // traditional -> simplified characters, from OpenCC (Apache License 2.0)
    const TRAD = "㑯㑳㑶㓨㘚㜄㜏㠏㥮㩜㩳㩵䁻䃮䊷䋙䋚䋹䋻䍦䎱䙡䜀䝼䥇䥑䥱䦛䦟䯀䰾䱷䱽䲁䲘䴉丟並乾亂亙亞佇佈佔併來侖侶侷俁係俔俠俥俬倀倆倈倉個們倖倫倲偉偑側偵偽傌傑傖傘備傢傭傯傳傴債傷傾僂僅僉僑僕僞僥僨僱價儀儁儂億儈儉儎儐儔儕儘償優儲儷儸儺儻儼兇兌兒兗內兩冊冑冪凈凍凜凱別刪剄則剋剎剗剛剝剮剴創剷劃劄劇劉劊劌劍劏劑劚勁動務勛勝勞勢勩勱勳勵勸勻匭匯匱區協卹卻卽厙厠厤厭厲厴參叄叢吒吳吶呂咼員唄唸問啓啞啟啢喎喚喪喫喬單喲嗆嗇嗊嗎嗚嗩嗶嘆嘍嘓嘔嘖嘗嘜嘩嘮嘯嘰嘵嘸嘽噁噓噚噝噠噥噦噯噲噴噸噹嚀嚇嚌嚐嚕嚙嚥嚦嚨嚮嚲嚳嚴嚶囀囁囂囅囈囉囌囑囪圇國圍園圓圖團垻埡埰執堅堊堖堝堯報場塊塋塏塒塗塚塢塤塵塹墊墜墮墰墳墶墻墾壇壋壎壓壘壙壚壜壞壟壠壢壩壪壯壺壼壽夠夢夥夾奐奧奩奪奬奮奼妝姍姦娛婁婦婭媧媯媰媼媽嫋嫗嫵嫺嫻嫿嬀嬃嬈嬋嬌嬙嬡嬤嬪嬰嬸孃孋孌孫學孿宮寀寢實寧審寫寬寵寶將專尋對導尷屆屍屓屜屢層屨屬岡峯峴島峽崍崑崗崙崢崬嵐嵗嵾嶁嶄嶇嶔嶗嶠嶢嶧嶨嶮嶸嶺嶼嶽巋巒巔巖巰巹帥師帳帶幀幃幓幗幘幟幣幫幬幷幹幾庫廁廂廄廈廎廕廚廝廟廠廡廢廣廩廬廳弒弔弳張強彆彈彌彎彔彙彠彥彫彲彿後徑從徠復徵徹恆恥悅悞悵悶悽惡惱惲惻愛愜愨愴愷愾慄態慍慘慚慟慣慤慪慫慮慳慶慺慼慾憂憊憐憑憒憖憚憤憫憮憲憶懇應懌懍懞懟懣懤懨懲懶懷懸懺懼懾戀戇戔戧戩戰戱戲戶扞拋拚挩挱挾捨捫捱捲掃掄掆掗掙掛採揀揚換揮揯損搖搗搧搵搶摑摜摟摯摳摶摺摻撈撏撐撓撝撟撣撥撫撲撳撻撾撿擁擄擇擊擋擓擔據擠擡擣擬擯擰擱擲擴擷擺擻擼擽擾攄攆攏攔攖攙攛攜攝攢攣攤攪攬敎敓敗敘敵數斂斃斆斕斬斷於旂旣昇時晉晝暈暉暘暢暫曄曆曇曉曏曖曠曨曬書會朧朮東枴柵柺査桿梔梘條梟梲棄棊棖棗棟棡棧棲棶椏椲楊楓楨業極榘榦榪榮榲榿構槍槓槤槧槨槮槳槶槼樁樂樅樑樓標樞樢樣樧樫樳樸樹樺樿橈橋機橢橫檁檉檔檜檟檢檣檮檯檳檸檻櫃櫓櫚櫛櫝櫞櫟櫥櫧櫨櫪櫫櫬櫱櫳櫸櫻欄欅權欏欒欖欞欽歎歐歟歡歲歷歸歿殘殞殤殨殫殭殮殯殰殲殺殻殼毀毆毿氂氈氌氣氫氬氳氾汎汙決沒沖況泝洩洶浹涇涗涼淒淚淥淨淩淪淵淶淺渙減渢渦測渾湊湞湧湯溈準溝溫溮溳溼滄滅滌滎滙滬滯滲滷滸滻滾滿漁漊漚漢漣漬漲漵漸漿潁潑潔潙潚潛潤潯潰潷潿澀澆澇澐澗澠澤澦澩澮澱澾濁濃濄濕濘濚濛濜濟濤濧濫濰濱濺濼濾瀂瀅瀆瀇瀉瀋瀏瀕瀘瀝瀟瀠瀦瀧瀨瀰瀲瀾灃灄灑灕灘灝灡灣灤灧灩災為烏烴無煉煒煙煢煥煩煬煱熅熒熗熱熲熾燁燈燉燒燙燜營燦燬燭燴燶燻燼燾爍爐爛爭爲爺爾牀牆牘牴牽犖犛犢犧狀狹狽猙猶猻獁獃獄獅獎獨獪獫獮獰獱獲獵獷獸獺獻獼玀現琱琺琿瑋瑒瑣瑤瑩瑪瑲璉璡璣璦璫璯環璵璸璽璿瓊瓏瓔瓚甌甕產産畝畢畫異畵當疇疊痙痠痾瘂瘋瘍瘓瘞瘡瘧瘮瘲瘺瘻療癆癇癉癒癘癟癡癢癤癥癧癩癬癭癮癰癱癲發皁皚皰皸皺盃盜盞盡監盤盧盪眞眥眾睏睜睞瞘瞜瞞瞶瞼矇矓矚矯硃硜硤硨硯碕碩碭碸確碼碽磑磚磠磣磧磯磽磾礄礎礙礦礪礫礬礱祕祿禍禎禕禡禦禪禮禰禱禿秈稅稈稏稜稟種稱穀穇穌積穎穠穡穢穩穫穭窩窪窮窯窵窶窺竄竅竇竈竊竪競筆筍筧筴箇箋箏箚節範築篋篔篠篤篩篳簀簍簑簞簡簣簫簹簽簾籃籌籔籙籛籜籟籠籤籩籪籬籮籲粵糉糝糞糧糰糲糴糶糹糾紀紂約紅紆紇紈紉紋納紐紓純紕紖紗紘紙級紛紜紝紡紬紮細紱紲紳紵紹紺紼紿絀終絃組絅絆絎結絕絛絝絞絡絢給絨絰統絲絳絶絹綁綃綆綈綉綌綏綐綑經綜綞綠綢綣綫綬維綯綰綱網綳綴綵綸綹綺綻綽綾綿緄緇緊緋緑緒緓緔緗緘緙線緝緞締緡緣緦編緩緬緯緱緲練緶緹緻緼縈縉縊縋縐縑縕縗縛縝縞縟縣縧縫縭縮縱縲縳縴縵縶縷縹總績繃繅繆繒織繕繚繞繡繢繩繪繫繭繮繯繰繳繸繹繼繽繾繿纇纈纊續纍纏纓纔纖纘纜缽罃罈罌罎罰罵罷羅羆羈羋羣羥羨義羶習翫翬翹翽耬耮聖聞聯聰聲聳聵聶職聹聽聾肅脅脈脛脣脩脫脹腎腖腡腦腫腳腸膃膕膚膞膠膩膽膾膿臉臍臏臘臚臟臠臢臥臨臺與興舉舊舖舘艙艤艦艫艱艷芻苧茲荊莊莖莢莧華菴菸萇萊萬萴萵葉葒葤葦葯葷蒐蒓蒔蒕蒞蒼蓀蓆蓋蓮蓯蓴蓽蔔蔘蔞蔣蔥蔦蔭蕁蕆蕎蕒蕓蕕蕘蕢蕩蕪蕭蕷薀薈薊薌薑薔薘薟薦薩薳薴薵薹薺藍藎藝藥藪藭藴藶藹藺蘀蘄蘆蘇蘊蘋蘚蘞蘢蘭蘺蘿虆處虛虜號虧虯蛺蛻蜆蝕蝟蝦蝨蝸螄螞螢螮螻螿蟄蟈蟎蟣蟬蟯蟲蟶蟻蠁蠅蠆蠍蠐蠑蠔蠟蠣蠨蠱蠶蠻衆衊術衕衚衛衝袞袷裊裏補裝裡製複褌褘褲褳褸褻襇襉襏襖襝襠襤襪襬襯襲襴覈見覎規覓視覘覡覥覦親覬覯覲覷覺覽覿觀觴觶觸訁訂訃計訊訌討訐訒訓訕訖託記訛訝訟訢訣訥訩訪設許訴訶診註証詁詆詎詐詒詔評詖詗詘詛詞詠詡詢詣試詩詫詬詭詮詰話該詳詵詼詿誄誅誆誇誌認誑誒誕誘誚語誠誡誣誤誥誦誨說説誰課誶誹誼誾調諂諄談諉請諍諏諑諒論諗諛諜諝諞諡諢諤諦諧諫諭諮諱諳諶諷諸諺諼諾謀謁謂謄謅謊謎謐謔謖謗謙謚講謝謠謡謨謫謬謭謳謹謾譁證譎譏譖識譙譚譜譟譫譭譯議譴護譸譽譾讀讅變讋讌讎讒讓讕讖讚讜讞谿豈豎豐豔豬豶貍貓貙貝貞貟負財貢貧貨販貪貫責貯貰貲貳貴貶買貸貺費貼貽貿賀賁賂賃賄賅資賈賊賑賒賓賕賙賚賜賞賠賡賢賣賤賦賧質賫賬賭賰賴賵賺賻購賽賾贄贅贇贈贊贋贍贏贐贓贔贖贗贛贜赬趕趙趨趲跡踐踰踴蹌蹕蹟蹠蹣蹤蹺躂躉躊躋躍躎躑躒躓躕躚躡躥躦躪軀車軋軌軍軑軒軔軛軟軤軫軲軸軹軺軻軼軾較輅輇輈載輊輒輓輔輕輛輜輝輞輟輥輦輩輪輬輯輳輸輻輼輾輿轀轂轄轅轆轉轍轎轔轟轡轢轤辦辭辮辯農迴逕這連週進遊運過達違遙遜遞遠遡適遲遶遷選遺遼邁還邇邊邏邐郟郵鄆鄉鄒鄔鄖鄧鄭鄰鄲鄴鄶鄺酇酈醃醖醜醞醟醣醫醬醱釀釁釃釅釋釐釒釓釔釕釗釘釙針釣釤釦釧釩釵釷釹釺釾鈀鈁鈃鈄鈅鈈鈉鈍鈎鈐鈑鈒鈔鈕鈞鈡鈣鈥鈦鈧鈮鈰鈳鈴鈷鈸鈹鈺鈽鈾鈿鉀鉅鉆鉈鉉鉋鉍鉑鉕鉗鉚鉛鉞鉢鉤鉦鉬鉭鉳鉶鉸鉺鉻鉿銀銃銅銍銑銓銖銘銚銛銜銠銣銥銦銨銩銪銫銬銱銳銷銹銻銼鋁鋃鋅鋇鋌鋏鋒鋙鋝鋟鋣鋤鋥鋦鋨鋩鋪鋭鋮鋯鋰鋱鋶鋸鋼錁錄錆錇錈錏錐錒錕錘錙錚錛錟錠錡錢錦錨錩錫錮錯録錳錶錸錼鍀鍁鍃鍅鍆鍇鍈鍊鍋鍍鍔鍘鍚鍛鍠鍤鍥鍩鍬鍰鍵鍶鍺鍼鍾鎂鎄鎇鎊鎌鎔鎖鎘鎚鎛鎡鎢鎣鎦鎧鎩鎪鎬鎭鎮鎰鎲鎳鎵鎶鎸鎿鏃鏇鏈鏌鏍鏐鏑鏗鏘鏜鏝鏞鏟鏡鏢鏤鏨鏰鏵鏷鏹鏺鏽鐃鐋鐐鐒鐓鐔鐘鐙鐝鐠鐥鐦鐧鐨鐫鐮鐯鐲鐳鐵鐶鐸鐺鐿鑄鑊鑌鑑鑒鑔鑕鑞鑠鑣鑥鑭鑰鑱鑲鑷鑹鑼鑽鑾鑿钁钂長門閂閃閆閈閉開閌閎閏閑閒間閔閘閡閣閤閥閨閩閫閬閭閱閲閶閹閻閼閽閾閿闃闆闇闈闊闋闌闍闐闒闓闔闕闖關闞闠闡闢闤闥陘陝陞陣陰陳陸陽隉隊階隕際隨險隯隱隴隸隻雋雖雙雛雜雞離難雲電霑霢霧霽靂靄靆靈靉靚靜靝靦靨鞏鞝鞦鞽韁韃韆韉韋韌韍韓韙韜韝韞韻響頁頂頃項順頇須頊頌頎頏預頑頒頓頗領頜頡頤頦頭頮頰頲頴頷頸頹頻頽顆題額顎顏顒顓顔願顙顛類顢顥顧顫顬顯顰顱顳顴風颭颮颯颱颳颶颸颺颻颼飀飄飆飈飛飠飢飣飥飩飪飫飭飯飱飲飴飼飽飾飿餃餄餅餈餉養餌餎餏餑餒餓餕餖餘餚餛餜餞餡館餬餱餳餵餶餷餺餼餾餿饁饃饅饈饉饊饋饌饑饒饗饜饞饢馬馭馮馱馳馴馹駁駐駑駒駔駕駘駙駛駝駟駡駢駭駰駱駸駿騁騂騅騌騍騎騏騖騙騤騧騫騭騮騰騶騷騸騾驀驁驂驃驄驅驊驌驍驏驕驗驚驛驟驢驤驥驦驪驫骯髏髒體髕髖髮鬆鬍鬚鬢鬥鬧鬨鬩鬮鬱鬹魎魘魚魛魢魨魯魴魷魺鮁鮃鮊鮋鮍鮎鮐鮑鮒鮓鮚鮜鮝鮞鮣鮦鮪鮫鮭鮮鮳鮶鮺鯀鯁鯇鯉鯊鯒鯔鯕鯖鯗鯛鯝鯡鯢鯤鯧鯨鯪鯫鯰鯴鯷鯽鯿鰁鰂鰃鰆鰈鰉鰌鰍鰏鰐鰒鰓鰛鰜鰟鰠鰣鰥鰧鰨鰩鰭鰮鰱鰲鰳鰵鰷鰹鰺鰻鰼鰾鱂鱅鱈鱉鱒鱔鱖鱗鱘鱝鱟鱠鱣鱤鱧鱨鱭鱯鱷鱸鱺鳥鳧鳩鳬鳲鳳鳴鳶鳾鴆鴇鴉鴒鴕鴛鴝鴞鴟鴣鴦鴨鴯鴰鴴鴷鴻鴿鵁鵂鵃鵐鵑鵒鵓鵜鵝鵠鵡鵪鵬鵮鵯鵰鵲鵷鵾鶄鶇鶉鶊鶓鶖鶘鶚鶡鶥鶩鶪鶬鶯鶲鶴鶹鶺鶻鶼鶿鷀鷁鷂鷄鷉鷊鷓鷖鷗鷙鷚鷥鷦鷫鷯鷲鷳鷴鷸鷹鷺鷽鸂鸇鸊鸌鸏鸕鸘鸚鸛鸝鸞鹵鹹鹺鹼鹽麗麥麩麪麫麯麴麵麼麽黃黌點黨黲黴黶黷黽黿鼂鼉鼕鼴齊齋齎齏齒齔齕齗齙齜齟齠齡齣齦齧齪齬齲齶齷龍龎龐龑龔龕龜鿁鿓";
    const SIMP = "㑔㑇㐹刾㘎㚯㛣㟆㤘㨫㧐擜䀥鿎䌶䌺䌻䌿䌾䍠䎬䙌䜧䞍䦂鿏䥾䦶䦷䯅鲃䲣䲝鳚鳤鹮丢并干乱亘亚伫布占并来仑侣局俣系伣侠伡私伥俩俫仓个们幸伦㑈伟㐽侧侦伪㐷杰伧伞备家佣偬传伛债伤倾偻仅佥侨仆伪侥偾雇价仪俊侬亿侩俭傤傧俦侪尽偿优储俪㑩傩傥俨凶兑儿兖内两册胄幂净冻凛凯别删刭则克刹刬刚剥剐剀创铲划札剧刘刽刿剑㓥剂㔉劲动务勋胜劳势勚劢勋励劝匀匦汇匮区协恤却即厍厕历厌厉厣参叁丛咤吴呐吕呙员呗念问启哑启唡㖞唤丧吃乔单哟呛啬唝吗呜唢哔叹喽啯呕啧尝唛哗唠啸叽哓呒啴恶嘘㖊咝哒哝哕嗳哙喷吨当咛吓哜尝噜啮咽呖咙向亸喾严嘤啭嗫嚣冁呓啰苏嘱囱囵国围园圆图团坝垭采执坚垩垴埚尧报场块茔垲埘涂冢坞埙尘堑垫坠堕坛坟垯墙垦坛垱埙压垒圹垆坛坏垄垅坜坝塆壮壶壸寿够梦伙夹奂奥奁夺奖奋姹妆姗奸娱娄妇娅娲妫㛀媪妈袅妪妩娴娴婳妫媭娆婵娇嫱嫒嬷嫔婴婶娘㛤娈孙学孪宫采寝实宁审写宽宠宝将专寻对导尴届尸屃屉屡层屦属冈峰岘岛峡崃昆岗仑峥岽岚岁㟥嵝崭岖嵚崂峤峣峄峃崄嵘岭屿岳岿峦巅岩巯卺帅师帐带帧帏㡎帼帻帜币帮帱并干几库厕厢厩厦庼荫厨厮庙厂庑废广廪庐厅弑吊弪张强别弹弥弯录汇彟彦雕彨佛后径从徕复征彻恒耻悦悮怅闷凄恶恼恽恻爱惬悫怆恺忾栗态愠惨惭恸惯悫怄怂虑悭庆㥪戚欲忧惫怜凭愦慭惮愤悯怃宪忆恳应怿懔蒙怼懑㤽恹惩懒怀悬忏惧慑恋戆戋戗戬战戯戏户捍抛拼捝挲挟舍扪挨卷扫抡㧏挜挣挂采拣扬换挥搄损摇捣扇揾抢掴掼搂挚抠抟折掺捞挦撑挠㧑挢掸拨抚扑揿挞挝捡拥掳择击挡㧟担据挤抬捣拟摈拧搁掷扩撷摆擞撸㧰扰摅撵拢拦撄搀撺携摄攒挛摊搅揽教敚败叙敌数敛毙敩斓斩断于旗既升时晋昼晕晖旸畅暂晔历昙晓向暧旷昽晒书会胧术东拐栅拐查杆栀枧条枭棁弃棋枨枣栋㭎栈栖梾桠㭏杨枫桢业极矩干杩荣榅桤构枪杠梿椠椁椮桨椢椝桩乐枞梁楼标枢㭤样榝㭴桪朴树桦椫桡桥机椭横檩柽档桧槚检樯梼台槟柠槛柜橹榈栉椟橼栎橱槠栌枥橥榇蘖栊榉樱栏榉权椤栾榄棂钦叹欧欤欢岁历归殁残殒殇㱮殚僵殓殡㱩歼杀壳壳毁殴毵牦毡氇气氢氩氲泛泛污决没冲况溯泄汹浃泾涚凉凄泪渌净凌沦渊涞浅涣减沨涡测浑凑浈涌汤沩准沟温浉涢湿沧灭涤荥汇沪滞渗卤浒浐滚满渔溇沤汉涟渍涨溆渐浆颍泼洁沩㴋潜润浔溃滗涠涩浇涝沄涧渑泽滪泶浍淀㳠浊浓㳡湿泞溁蒙浕济涛㳔滥潍滨溅泺滤澛滢渎㲿泻沈浏濒泸沥潇潆潴泷濑弥潋澜沣滠洒漓滩灏㳕湾滦滟滟灾为乌烃无炼炜烟茕焕烦炀㶽煴荧炝热颎炽烨灯炖烧烫焖营灿毁烛烩㶶熏烬焘烁炉烂争为爷尔床墙牍抵牵荦牦犊牺状狭狈狰犹狲犸呆狱狮奖独狯猃狝狞㺍获猎犷兽獭献猕猡现雕珐珲玮玚琐瑶莹玛玱琏琎玑瑷珰㻅环玙瑸玺璇琼珑璎瓒瓯瓮产产亩毕画异画当畴叠痉酸疴痖疯疡痪瘗疮疟瘆疭瘘瘘疗痨痫瘅愈疠瘪痴痒疖症疬癞癣瘿瘾痈瘫癫发皂皑疱皲皱杯盗盏尽监盘卢荡真眦众困睁睐眍䁖瞒瞆睑蒙眬瞩矫朱硁硖砗砚埼硕砀砜确码䂵硙砖硵碜碛矶硗䃅硚础碍矿砺砾矾砻秘禄祸祯祎祃御禅礼祢祷秃籼税秆䅉棱禀种称谷䅟稣积颖秾穑秽稳获穞窝洼穷窑窎窭窥窜窍窦灶窃竖竞笔笋笕䇲个笺筝札节范筑箧筼筿笃筛筚箦篓蓑箪简篑箫筜签帘篮筹䉤箓篯箨籁笼签笾簖篱箩吁粤粽糁粪粮团粝籴粜纟纠纪纣约红纡纥纨纫纹纳纽纾纯纰纼纱纮纸级纷纭纴纺䌷扎细绂绁绅纻绍绀绋绐绌终弦组䌹绊绗结绝绦绔绞络绚给绒绖统丝绛绝绢绑绡绠绨绣绤绥䌼捆经综缍绿绸绻线绶维绹绾纲网绷缀彩纶绺绮绽绰绫绵绲缁紧绯绿绪绬绱缃缄缂线缉缎缔缗缘缌编缓缅纬缑缈练缏缇致缊萦缙缢缒绉缣缊缞缚缜缟缛县绦缝缡缩纵缧䌸纤缦絷缕缥总绩绷缫缪缯织缮缭绕绣缋绳绘系茧缰缳缲缴䍁绎继缤缱䍀颣缬纩续累缠缨才纤缵缆钵䓨坛罂坛罚骂罢罗罴羁芈群羟羡义膻习玩翚翘翙耧耢圣闻联聪声耸聩聂职聍听聋肃胁脉胫唇修脱胀肾胨脶脑肿脚肠腽腘肤䏝胶腻胆脍脓脸脐膑腊胪脏脔臜卧临台与兴举旧铺馆舱舣舰舻艰艳刍苎兹荆庄茎荚苋华庵烟苌莱万荝莴叶荭荮苇药荤搜莼莳蒀莅苍荪席盖莲苁莼荜卜参蒌蒋葱茑荫荨蒇荞荬芸莸荛蒉荡芜萧蓣蕰荟蓟芗姜蔷荙莶荐萨䓕苧䓓苔荠蓝荩艺药薮䓖蕴苈蔼蔺萚蕲芦苏蕴苹藓蔹茏兰蓠萝蔂处虚虏号亏虬蛱蜕蚬蚀猬虾虱蜗蛳蚂萤䗖蝼螀蛰蝈螨虮蝉蛲虫蛏蚁蚃蝇虿蝎蛴蝾蚝蜡蛎蟏蛊蚕蛮众蔑术同胡卫冲衮夹袅里补装里制复裈袆裤裢褛亵裥裥袯袄裣裆褴袜摆衬袭襕核见觃规觅视觇觋觍觎亲觊觏觐觑觉览觌观觞觯触讠订讣计讯讧讨讦讱训讪讫托记讹讶讼䜣诀讷讻访设许诉诃诊注证诂诋讵诈诒诏评诐诇诎诅词咏诩询诣试诗诧诟诡诠诘话该详诜诙诖诔诛诓夸志认诳诶诞诱诮语诚诫诬误诰诵诲说说谁课谇诽谊訚调谄谆谈诿请诤诹诼谅论谂谀谍谞谝谥诨谔谛谐谏谕咨讳谙谌讽诸谚谖诺谋谒谓誊诌谎谜谧谑谡谤谦谥讲谢谣谣谟谪谬谫讴谨谩哗证谲讥谮识谯谭谱噪谵毁译议谴护诪誉谫读谉变詟䜩雠谗让谰谶赞谠谳溪岂竖丰艳猪豮狸猫䝙贝贞贠负财贡贫货贩贪贯责贮贳赀贰贵贬买贷贶费贴贻贸贺贲赂赁贿赅资贾贼赈赊宾赇赒赉赐赏赔赓贤卖贱赋赕质赍账赌䞐赖赗赚赙购赛赜贽赘赟赠赞赝赡赢赆赃赑赎赝赣赃赪赶赵趋趱迹践逾踊跄跸迹跖蹒踪跷跶趸踌跻跃䟢踯跞踬蹰跹蹑蹿躜躏躯车轧轨军轪轩轫轭软轷轸轱轴轵轺轲轶轼较辂辁辀载轾辄挽辅轻辆辎辉辋辍辊辇辈轮辌辑辏输辐辒辗舆辒毂辖辕辘转辙轿辚轰辔轹轳办辞辫辩农回径这连周进游运过达违遥逊递远溯适迟绕迁选遗辽迈还迩边逻逦郏邮郓乡邹邬郧邓郑邻郸邺郐邝酂郦腌酝丑酝蒏糖医酱酦酿衅酾酽释厘钅钆钇钌钊钉钋针钓钐扣钏钒钗钍钕钎䥺钯钫钘钭钥钚钠钝钩钤钣钑钞钮钧钟钙钬钛钪铌铈钶铃钴钹铍钰钸铀钿钾巨钻铊铉铇铋铂钷钳铆铅钺钵钩钲钼钽锫铏铰铒铬铪银铳铜铚铣铨铢铭铫铦衔铑铷铱铟铵铥铕铯铐铞锐销锈锑锉铝锒锌钡铤铗锋铻锊锓铘锄锃锔锇铓铺锐铖锆锂铽锍锯钢锞录锖锫锩铔锥锕锟锤锱铮锛锬锭锜钱锦锚锠锡锢错录锰表铼镎锝锨锪钫钔锴锳炼锅镀锷铡钖锻锽锸锲锘锹锾键锶锗针钟镁锿镅镑镰镕锁镉锤镈镃钨蓥镏铠铩锼镐镇镇镒镋镍镓鿔镌镎镞旋链镆镙镠镝铿锵镗镘镛铲镜镖镂錾镚铧镤镪䥽锈铙铴镣铹镦镡钟镫镢镨䦅锎锏镄镌镰䦃镯镭铁镮铎铛镱铸镬镔鉴鉴镲锧镴铄镳镥镧钥镵镶镊镩锣钻銮凿镢镋长门闩闪闫闬闭开闶闳闰闲闲间闵闸阂阁合阀闺闽阃阆闾阅阅阊阉阎阏阍阈阌阒板暗闱阔阕阑阇阗阘闿阖阙闯关阚阓阐辟阛闼陉陕升阵阴陈陆阳陧队阶陨际随险陦隐陇隶只隽虽双雏杂鸡离难云电沾霡雾霁雳霭叇灵叆靓静靔腼靥巩绱秋鞒缰鞑千鞯韦韧韨韩韪韬鞲韫韵响页顶顷项顺顸须顼颂颀颃预顽颁顿颇领颌颉颐颏头颒颊颋颕颔颈颓频颓颗题额颚颜颙颛颜愿颡颠类颟颢顾颤颥显颦颅颞颧风飐飑飒台刮飓飔飏飖飕飗飘飙飚飞饣饥饤饦饨饪饫饬饭飧饮饴饲饱饰饳饺饸饼糍饷养饵饹饻饽馁饿馂饾余肴馄馃饯馅馆糊糇饧喂馉馇馎饩馏馊馌馍馒馐馑馓馈馔饥饶飨餍馋馕马驭冯驮驰驯驲驳驻驽驹驵驾骀驸驶驼驷骂骈骇骃骆骎骏骋骍骓骔骒骑骐骛骗骙䯄骞骘骝腾驺骚骟骡蓦骜骖骠骢驱骅骕骁骣骄验惊驿骤驴骧骥骦骊骉肮髅脏体髌髋发松胡须鬓斗闹哄阋阄郁鬶魉魇鱼鱽鱾鲀鲁鲂鱿鲄鲅鲆鲌鲉鲏鲇鲐鲍鲋鲊鲒鲘鲞鲕䲟鲖鲔鲛鲑鲜鲓鲪鲝鲧鲠鲩鲤鲨鲬鲻鲯鲭鲞鲷鲴鲱鲵鲲鲳鲸鲮鲰鲶鲺鳀鲫鳊鳈鲗鳂䲠鲽鳇䲡鳅鲾鳄鳆鳃鳁鳒鳑鳋鲥鳏䲢鳎鳐鳍鳁鲢鳌鳓鳘鲦鲣鲹鳗鳛鳔鳉鳙鳕鳖鳟鳝鳜鳞鲟鲼鲎鲙鳣鳡鳢鲿鲚鳠鳄鲈鲡鸟凫鸠凫鸤凤鸣鸢䴓鸩鸨鸦鸰鸵鸳鸲鸮鸱鸪鸯鸭鸸鸹鸻䴕鸿鸽䴔鸺鸼鹀鹃鹆鹁鹈鹅鹄鹉鹌鹏鹐鹎雕鹊鹓鹍䴖鸫鹑鹒鹋鹙鹕鹗鹖鹛鹜䴗鸧莺鹟鹤鹠鹡鹘鹣鹚鹚鹢鹞鸡䴘鹝鹧鹥鸥鸷鹨鸶鹪鹔鹩鹫鹇鹇鹬鹰鹭鸴㶉鹯䴙鹱鹲鸬鹴鹦鹳鹂鸾卤咸鹾碱盐丽麦麸面面曲曲面么么黄黉点党黪霉黡黩黾鼋鼌鼍冬鼹齐斋赍齑齿龀龁龂龅龇龃龆龄出龈啮龊龉龋腭龌龙厐庞䶮龚龛龟䜤鿒";
    const SIMPLE = new Map([...TRAD].map((c, i) => [c, [...SIMP][i]]));
    const flat = s => (s || "").normalize("NFKD").replace(/\p{Mn}+/gu, "").normalize("NFKC").toLowerCase().replace(/&/g, "and").replace(/\$/g, "s").replace(/[^\p{L}\p{N}]+/gu, "").replace(/\p{Script=Han}/gu, c => SIMPLE.get(c) || c);
    // words that only say "this is the video" (or "remastered") are left out of a title
    const LABEL = /^(?:(?:the|an?|official|original|full|music|lyrics?|video|videoclip|clip|audio|visuali[sz]er|visual|performance|choreography|m\/?v|hd|hq|uhd|4k|8k|\d+p|60fps|ver\.?|version|explicit|clean|uncensored|digital(?:ly)?|remaster(?:ed|ing)?|(?:19|20)\d\d|officiel|oficial|ufficiale|offizielles|clipe|vídeo|vidéo|teledysk|with|and|color coded|官方|完整版|高清|超清|高画质|动态|歌词|字幕|版|正式|音乐|影片|视频|拼音|公式|ミュージックビデオ|뮤직비디오|공식)|[^\p{L}\p{N}])+$/iu;
    const NOT_ALONE = /^(?:(?:the|an?|original|full|clean|with|and|ver\.?|version|版|(?:19|20)\d\d)|[^\p{L}\p{N}])*$/iu;      // these say it only together with one of the others
    const THEME = /主题曲|插曲|片尾曲|片头曲|推广曲|theme song|\bost\b/i;
    const easy = s => s.normalize("NFKC").replace(/\p{Script=Han}/gu, c => SIMPLE.get(c) || c);
    const isLabel = s => LABEL.test(easy(s)) && !NOT_ALONE.test(easy(s));
    // "(Live)", "(Remix)", "伴奏": a song that isn't the plain one. Both sides must say the same
    const KIND = /\b(?:live|remix|mix|acoustic|unplugged|instrumental|inst|karaoke|sped|slowed|reverb|nightcore|demo|cover|edit|extended|dj|piano|orchestral?|acapella|a cappella|japanese|korean|english|chinese|jp|kr|eng|remake|reprise|taylor.?s)\b|伴奏|现场|演唱会|翻唱|降调|升调|加速|慢速|纯音乐|日语|韩语|英文|粤语|国语|双语|藏语|抖音|女声|男声|童声|合唱|氛围|オルゴール/giu;
    const kindsIn = t => [...new Set([...easy(t).toLowerCase().matchAll(KIND)].map(m => m[0].replace(/^inst$/, "instrumental").replace(/^现场$|^演唱会$/, "live")))].sort().join();
    const FAKE = /karaoke|with melody|music ?box|オルゴール|卡拉ok|tribute|made famous|in the style of/i;
    const FEAT = /\s*[([（](?:feat|ft|featuring|with(?!\s+(?:melody|lyrics?|vocals?|strings|orchestra))|w)(?:\.|\b)\s*((?:[^()[\]（）]|\([^()]*\))*)[)\]）]|\s+(?:feat|ft|featuring|w\.|w\/)(?:\.|\b|(?<=[./]))\s*([^()[\]（）|｜《「『【]+)/giu;
    // each guest with the other ways the name is written: "소연 (SOYEON)"
    const guests = title => [...title.normalize("NFKC").matchAll(FEAT)].flatMap(m => (m[1] || m[2] || "").split(/\s*(?:,|&|、|\band\b|\bx\b)\s*/iu)).map(g => g.split(/[()]/).map(flat).filter(Boolean)).filter(g => g.length);
    // "Doja Cat & SZA": nothing but the artists
    function onlyArtists(text, artists) {
      let t = flat(text); const names = artists.flatMap(a => [a.name, ...a.name.split(/\s+(?=\P{Script=Latin})|(?<=\P{Script=Latin})\s+/u)]).map(flat).filter(Boolean).sort((a, b) => b.length - a.length);
      if (!names.some(n => t.includes(n))) return false;
      for (const n of names) t = t.split(n).join("");
      return /^(?:and|x|ft|feat|with)*$/.test(t);
    }
    const EAST = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
    // a title in parts, without labels, guests and artists; then by writing: "白日 - Hakujitsu" is { east: 白日, west: hakujitsu }
    function read(title, artists) {
      const parts = title.normalize("NFKC").replace(FEAT, " ").split(/[()[\]{}|]|\s[-–—:~]\s|(?<=\p{Script=Han})-\s/u).map(s => s.trim())
        .filter(s => flat(s) && !isLabel(s) && !THEME.test(easy(s)))
        .map(s => s.replace(/\s+(?:official\s+)?(?:(?:music|lyrics?)\s+)?(?:video|m\/?v|visuali[sz]er)$/iu, "").replace(/^(?:official\s+)?(?:music video|m\/?v)\s+/iu, ""));
      const kept = parts.filter(s => parts.length < 2 || !onlyArtists(s, artists)), use = kept.length ? kept : parts, by = { east: "", west: "" };
      for (const s of use) by[EAST.test(s) ? "east" : "west"] += flat(s);
      return { all: use.map(flat).join(""), by, parts: use.map(flat), words: use.join(" ") };
    }
    // "Artist《Song》", "Artist - Song『a line of it』【動態歌詞】": the song is either the quoted part, with nothing but artists around it, or all that is around it
    const QUOTES = /[《「『【〔“]([^《》「」『』【】〔〕“”]*)[》」』】〕”]/gu;
    function insideOf(title, artists) {
      const t = title.normalize("NFKC"), quoted = [...t.matchAll(QUOTES)].map(m => m[1]).filter(q => flat(q).length > 1 && !isLabel(q) && !onlyArtists(q, artists)); if (!t.match(QUOTES)) return [];
      const around = t.replace(QUOTES, " | "), rest = around.split("|").some(s => flat(s) && !isLabel(s)) ? read(around, artists) : { parts: [], all: "" };
      return !rest.parts.length || rest.parts.every(p => onlyArtists(p, artists)) ? quoted.slice(0, 1).map(q => read(q, artists)) : [rest];
    }
    const sameTitle = (a, b) => a.all === b.all || (["east", "west"].some(k => a.by[k] && a.by[k] === b.by[k]) && ["east", "west"].every(k => !a.by[k] || !b.by[k] || a.by[k] === b.by[k]));

    function pickSong(video, found) {
      const mine = read(video.title, video.artists), inside = insideOf(video.title, video.artists), kind = kindsIn(video.title), asked = guests(video.title), titleV = flat(video.title);
      if (!mine.all || !video.artists.length) return null;
      const same = (a, b) => (a.id && a.id === b.id) || flat(a.name) === flat(b.name);
      let best = null;
      found.forEach((s, rank) => {
        if (!s.id || !flat(s.title) || FAKE.test(s.title + " " + s.album) || kindsIn(s.title) !== kind) return;
        const its = read(s.title, s.artists), off = video.seconds && s.seconds ? Math.abs(video.seconds - s.seconds) : 30;
        // 《Song》 or 「Song」 in a longer title: only when it is about as long as the song
        const quoted = () => off <= 15 && inside.some(t => sameTitle(t, its));
        const plain = sameTitle(mine, its); if (!plain && !quoted()) return;
        const names = flat(s.title) + " " + s.artists.map(b => flat(b.name)).join(" ");
        // everyone on the video is on the song, and so are its guests: "Levitating (feat. DaBaby)" isn't the one without him
        if (!video.artists.every(a => s.artists.some(b => same(a, b)) || (flat(a.name).length > 1 && names.includes(flat(a.name))))) return;
        if (!asked.every(g => g.some(n => names.includes(n)))) return;
        if (video.seconds && s.seconds && (video.seconds < s.seconds * .6 || video.seconds > s.seconds * 3 + 60)) return;
        const extra = s.artists.filter(b => !video.artists.some(a => same(a, b)) && !titleV.includes(flat(b.name))).length;
        // nobody extra first, then the nearest length (a video has its own intro and ending), then YouTube Music's own order
        const cost = extra * 100 + (plain ? 0 : 20) + (off > 3 ? Math.min(60, off) * .5 : 0) + rank * 2;
        if (!best || cost < best.cost) best = { ...s, cost };
      });
      return best;
    }
    const question = v => (read(v.title, v.artists).words + " " + v.artists.map(a => a.name).join(" ")).slice(0, 150);
    const KEY = "ml-song-of", DAY = 864e5, today = Math.floor(Date.now() / DAY);
    // video id -> { id, title, by: [[name, page]], album: [name, page], pic, e, len } or the day nothing was found (asked again after a month)
    let known; try { known = new Map(Object.entries(JSON.parse(localStorage.getItem(KEY)) || {})); } catch { known = new Map(); }
    for (const [v, s] of known) if (typeof s === "number" && today - s > 30) known.delete(v);
    let saving = 0;
    function learn(video, s) {
      known.delete(video); known.set(video, s || today);
      saving ||= setTimeout(() => { saving = 0; try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...known].slice(-1500)))); } catch { /* no room */ } }, 1000);
    }
    const seconds = t => (t || "").split(":").reduce((a, b) => a * 60 + +b, 0);
    const runsIn = (r, i) => r.flexColumns?.[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
    const pageIn = run => run.navigationEndpoint?.browseEndpoint?.browseId || "";
    function people(runs) {
      const linked = runs.filter(r => /^UC/.test(pageIn(r)));
      const list = linked.length ? linked : runs.slice(0, Math.max(1, runs.findIndex(r => r.text.trim() === "•"))).filter(r => !/^\s*[&,、]?\s*$/.test(r.text));
      return list.map(r => ({ name: r.text.trim(), id: pageIn(r) }));
    }
    const OFFICIAL = /^(?:OMV|OFFICIAL_SOURCE_MUSIC|PODCAST_EPISODE)$/;      // some music videos are filed as podcasts; a real one finds no song
    // what is asked about: a row of a playlist or a song in the queue
    const fromRow = d => OFFICIAL.test(kindOf(d.overlay)) && { id: d.playlistItemData?.videoId, title: nameOf(d), artists: people(runsIn(d, 1)),
      seconds: seconds(d.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text) };
    const fromItem = v => OFFICIAL.test(kindOf(v.navigationEndpoint)) && { id: v.videoId, title: (v.title?.runs || []).map(r => r.text).join(""), artists: people(v.longBylineText?.runs || []), seconds: seconds(v.lengthText?.runs?.[0]?.text) };

    async function search(v) {
      const cfg = window.ytcfg, res = await pageFetch("/youtubei/v1/search?prettyPrint=false", { method: "POST", credentials: "omit", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ context: { client: { clientName: "WEB_REMIX", clientVersion: cfg.get("INNERTUBE_CLIENT_VERSION"), hl: cfg.get("HL") || "en", gl: cfg.get("GL") || "US" } }, query: question(v), params: "EgWKAQIIAWoKEAMQBBAJEAoQBQ==" }) });      // only songs
      if (!res.ok) throw new Error(res.status);
      const found = all(await res.json(), "musicResponsiveListItemRenderer").filter(r => kindOf(r.overlay) === "ATV").map(r => {
        const by = runsIn(r, 1), on = by.concat(runsIn(r, 2)).find(x => /^MPRE/.test(pageIn(x)));
        return { id: r.playlistItemData?.videoId, title: nameOf(r), artists: people(by), album: on?.text || "", on, seconds: seconds(by.map(x => x.text).find(t => /^\d+:\d\d/.test(t))), len: by.map(x => x.text).find(t => /^\d+:\d\d/.test(t)),
          pic: all(r.thumbnail, "thumbnails")[0]?.at(-1)?.url || "", e: JSON.stringify(r.badges || "").includes("EXPLICIT") };
      });
      const s = pickSong(v, found);
      return s && s.pic ? { id: s.id, title: s.title, by: s.artists.map(a => [a.name, a.id]), album: s.on ? [s.on.text, pageIn(s.on)] : null, pic: s.pic, e: s.e ? 1 : 0, len: s.len } : null;
    }
    // two at a time with a pause after each; when YouTube Music refuses, a minute's rest, then longer. Any other failure only sets that one video aside for a while
    const todo = [], asked = new Map(), later = new Map(); let busy = 0, rest = 0, until = 0;
    const say = t => { document.documentElement.dataset.mlSongs = t; };      // for musicleaner-check.js
    function next() {
      if (until > Date.now()) return;
      while (busy < (originals.on ? 4 : 2) && todo.length) {      // with the original names on, a title waits for this
        const { v, done } = todo.shift(); busy++;
        search(v).then(s => { learn(v.id, s); if (s) originals.want([s.id]); rest = 0; say("ok"); done(s); }, e => {
          if (/^(?:403|429)$/.test(e?.message)) { rest = Math.min(rest * 2 || 6e4, 18e5); until = Date.now() + rest; setTimeout(next, rest + 50); say("refused " + e.message); }
          else { later.set(v.id, Date.now() + 6e4); say("failed " + (e?.message || e)); }
          asked.delete(v.id); done(null);
        })
          .finally(() => setTimeout(() => { busy--; next(); }, 250));
      }
    }
    // the song of a video, or null. first: it is about to play
    function find(v, first) {
      if (!v?.id) return Promise.resolve(null);
      const s = known.get(v.id); if (s) return Promise.resolve(s.id ? s : null);
      if (later.get(v.id) > Date.now()) return Promise.resolve(null);
      if (!asked.has(v.id)) asked.set(v.id, new Promise(done => { todo[first ? "unshift" : "push"]({ v, done }); }));
      else if (first) { const i = todo.findIndex(t => t.v.id === v.id); if (i > 0) todo.unshift(...todo.splice(i, 1)); }
      next();
      return asked.get(v.id);
    }
    // only what is still wanted: the page was left or scrolled on
    const drop = keep => { for (let i = todo.length; i--;) if (!keep.has(todo[i].v.id)) { const [t] = todo.splice(i, 1); asked.delete(t.v.id); t.done(null); } };
    return { fromRow, fromItem, find, drop, get: id => { const s = known.get(id); return s?.id ? s : null; }, asked: id => known.has(id), busy: id => asked.has(id) && !known.has(id), failed: id => until > Date.now() || later.get(id) > Date.now(), pick: pickSong, flat, kindsIn, people };
  })();

  // --- which playlists ---
  const VLISTS = "ml-video-lists";      // the lists behind artists' Videos pages: their queue stays videos too
  const videoLists = new Set((() => { try { return JSON.parse(localStorage.getItem(VLISTS)) || []; } catch { return []; } })());
  const isPlaylist = list => /^(?:PL|LM$|RDCLAK5uy_|RDTMAK5uy_)/.test(list || "") && !videoLists.has(list);

  // where a song stands in for a video: playlist + song -> the places it has there. The question about what plays next then names the video again
  const swapped = new Map();
  const standsIn = (list, song, video, place) => { const k = list + "/" + song; if (!swapped.has(k)) swapped.set(k, { video, places: new Set() }); swapped.get(k).places.add(place || ""); };
  function videoIn(list, body) {
    const s = swapped.get(list + "/" + body.videoId);
    return s && (!body.playlistSetVideoId || s.places.has("") || s.places.has(body.playlistSetVideoId)) ? s.video : "";
  }

  // --- the rows on a playlist's page ---
  const withSong = (o, video, song, type = "ATV") => {      // the same endpoint for the song
    const c = JSON.parse(JSON.stringify(o));
    const walk = x => { for (const k in x) {
      if (x[k] === video) x[k] = song; else if (x[k] === "RDAMVM" + video) x[k] = "RDAMVM" + song;
      else if (k === "musicVideoType") x[k] = "MUSIC_VIDEO_TYPE_" + type; else if (x[k] && typeof x[k] === "object") walk(x[k]);
    } };
    walk(c); return c;
  };
  function rowAsSong(d, s) {
    d.flexColumns = JSON.parse(JSON.stringify(d.flexColumns || []));      // new objects, or YouTube Music doesn't draw the columns again
    const video = d.playlistItemData.videoId, col = i => d.flexColumns?.[i]?.musicResponsiveListItemFlexColumnRenderer, page = (id, type) => ({ browseEndpoint: { browseId: id, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_" + type } } } });
    const link = col(0)?.text?.runs?.[0]?.navigationEndpoint;
    if (!col(0) || !col(1)) return false;
    col(0).text = { runs: [{ text: s.title, ...(link && { navigationEndpoint: withSong(link, video, s.id) }) }] };
    col(1).text = { runs: s.by.flatMap(([name, id], i) => [...(i ? [{ text: i === s.by.length - 1 ? " & " : ", " }] : []), { text: name, ...(id && { navigationEndpoint: page(id, "ARTIST") }) }]) };
    if (col(2) && s.album) col(2).text = { runs: [{ text: s.album[0], navigationEndpoint: page(s.album[1], "ALBUM") }] };
    const long = d.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer; if (long && s.len) long.text = { runs: [{ text: s.len }] };
    d.thumbnail = { musicThumbnailRenderer: { ...d.thumbnail?.musicThumbnailRenderer, thumbnail: { thumbnails: [{ url: s.pic, width: 120, height: 120 }] } } };
    d.overlay = withSong(d.overlay, video, s.id);
    if (s.e) d.badges = [{ musicInlineBadgeRenderer: { icon: { iconType: "MUSIC_EXPLICIT_BADGE" }, accessibilityData: { accessibilityData: { label: "Explicit" } } } }]; else delete d.badges;
    // mix, play next, add to queue and save to a playlist mean the song; like, remove and share what is saved here
    for (const it of d.menu?.menuRenderer?.items || []) for (const r of Object.values(it)) for (const k of ["navigationEndpoint", "serviceEndpoint"])
      if (r?.[k] && (r[k].watchEndpoint || r[k].queueAddEndpoint || r[k].addToPlaylistEndpoint)) r[k] = withSong(r[k], video, s.id);
    standsIn(all(d.overlay, "watchEndpoint")[0]?.playlistId, s.id, video, d.playlistItemData.playlistSetVideoId);
    d.mlVideo = video; d.mlSongId = s.id;
    return true;
  }
  const rowsDone = new WeakSet();
  let wantedRows = new Set();
  function playlistRows() {
    const plain = document.querySelector("ytmusic-browse-response:not([hidden]) ytmusic-playlist-shelf-renderer[ml-vids]")?.data?.playlistId;
    if (plain && !videoLists.has(plain)) { videoLists.add(plain); try { localStorage.setItem(VLISTS, JSON.stringify([...videoLists].slice(-100))); } catch { /* no room */ } }
    const shelf = document.querySelector("ytmusic-browse-response:not([hidden]) ytmusic-two-column-browse-results-renderer #secondary ytmusic-playlist-shelf-renderer:not([ml-vids])"), wanted = new Set();
    if (shelf?.data && !ALBUM.test(shelf.data.playlistId || "")) for (const r of shelf.querySelectorAll("#contents > ytmusic-responsive-list-item-renderer")) {
      const d = r.data; if (!d || d.mlSongId || rowsDone.has(d)) continue;
      const v = mates.fromRow(d); if (!v?.id) { rowsDone.add(d); continue; }
      const s = mates.get(v.id);
      if (s) {
        rowsDone.add(d);
        // the page keeps the same object in its own list, so that one changes too; the row is redrawn with a copy
        if (rowAsSong(d, s)) redraw(r, d);
      } else if (mates.asked(v.id)) rowsDone.add(d);      // it has no song
      else if (onScreen(r)) { wanted.add(v.id); mates.find(v); }
    }
    // the big Play button names the first video itself
    const big = shelf && shelf.closest("ytmusic-two-column-browse-results-renderer").querySelector("#primary ytmusic-responsive-header-renderer ytmusic-play-button-renderer"), to = big?.data && all(big.data.playNavigationEndpoint, "watchEndpoint")[0];
    const its = to?.videoId && isPlaylist(to.playlistId) && mates.get(to.videoId);
    if (its) { standsIn(to.playlistId, its.id, to.videoId, to.playlistSetVideoId); big.data = withSong(big.data, to.videoId, its.id); }
    wantedRows = wanted;
    if (wanted.size) markVideos();
  }
  setInterval(playlistRows, 300);

  // --- the queue ---
  // its next songs are looked up while it plays, and go in before their turn
  let queueBusy = false;
  const placeIn = q => { const i = q.items.findIndex(c => itemOf(c)?.selected); return i < 0 ? q.selectedItemIndex : i; };      // right after a click the index is still the old one
  async function queueAhead() {
    const store = document.querySelector("ytmusic-app")?.store || document.querySelector("ytmusic-app")?.inst?.store, q = store?.getState?.().queue;
    if (!q || queueBusy) return;
    const at = placeIn(q), next = q.items.slice(at + 1, at + (originals.on ? 11 : 6)).concat(q.items.slice(0, at).slice(-1)).map(itemOf).filter(v => v && !v.mlBase && isPlaylist(v.navigationEndpoint?.watchEndpoint?.playlistId)).map(mates.fromItem).filter(Boolean);
    const open = next.filter(v => !mates.asked(v.id));
    mates.drop(new Set([...wantedRows, ...open.map(v => v.id), ...aboutToPlay]));
    for (const v of open) mates.find(v);
    const swaps = q.items.filter((c, i) => i !== at).map(c => [c, itemOf(c)]).filter(([, v]) => v && !v.mlBase && kindOf(v.navigationEndpoint) !== "ATV" && isPlaylist(v.navigationEndpoint?.watchEndpoint?.playlistId) && mates.get(v.videoId)).slice(0, 50);
    if (!swaps.length) return;
    queueBusy = true;
    try {
      const songs = await songItems(swaps.map(([, v]) => mates.get(v.videoId).id)), made = new Map();
      for (const [c, v] of swaps) {
        const song = asItem(songs.get(mates.get(v.videoId).id), v); if (!song) continue;
        standsIn(song.navigationEndpoint.watchEndpoint.playlistId, song.videoId, v.videoId, song.playlistSetVideoId);
        const { playlistPanelVideoRenderer: a, playlistPanelVideoWrapperRenderer: b, ...own } = c;
        made.set(c, { ...own, playlistPanelVideoRenderer: song });
      }
      const now = store.getState().queue, place = placeIn(now), current = now.items[place];
      if (made.size && now.items.some(c => made.has(c) && c !== current)) {
        store.dispatch({ type: "RESET_SHUFFLE_ITEMS", payload: { queueItems: now.items.map(c => c !== current && made.get(c) || c), currentItem: current } });
        if (store.getState().queue.selectedItemIndex !== place) store.dispatch({ type: "SET_INDEX", payload: place });
      }
    } catch (e) { console.info("Musicleaner songs:", e); await new Promise(r => setTimeout(r, 10000)); }
    queueBusy = false;
  }
  setInterval(queueAhead, 1000);

  // the answer to "next" for a playlist: the song that is about to play is waited for, others go in when they are known
  const aboutToPlay = new Set();
  async function playlistQueue(j, body) {
    const items = queueIn(j).map(c => ({ c, v: itemOf(c) })).filter(x => x.v && kindOf(x.v.navigationEndpoint) !== "ATV");
    const cur = j.currentVideoEndpoint?.watchEndpoint?.videoId, first = items.find(x => x.v.videoId === body.videoId) || items.find(x => x.v.selected) || items.find(x => x.v.videoId === cur);
    const v = first && mates.fromItem(first.v);
    if (v) { aboutToPlay.add(v.id); try { await mates.find(v, true); } finally { aboutToPlay.delete(v.id); } }
    const todo = items.map(x => ({ ...x, song: mates.get(x.v.videoId)?.id })).filter(x => x.song);
    if (!todo.length) return false;
    for (const x of todo) standsIn(body.playlistId, x.song, x.v.videoId, x.v.playlistSetVideoId);
    const now = first && todo.find(x => x.c === first.c);
    // lyrics and related are the song's, not the video's
    const [done, own] = await Promise.all([putSongs(j, todo, body.videoId && now, now), now && tube("/next", { videoId: now.song, contentCheckOk: true }).catch(() => null)]);
    const tabs = all(j, "tabRenderer"); all(own, "tabRenderer").forEach((t, i) => { if (t.endpoint?.browseEndpoint && tabs[i]?.title === t.title) { tabs[i].endpoint = t.endpoint; if (t.unselectable) tabs[i].unselectable = true; else delete tabs[i].unselectable; } });
    return done;
  }

  // what was asked; YouTube Music usually sends it compressed (gzip starts with 1f 8b)
  async function sentBody(input, init) {
    const sent = input instanceof Request ? input.clone() : new Response(init?.body);
    const bytes = new Uint8Array(await sent.arrayBuffer());
    const plain = bytes[0] === 0x1f && bytes[1] === 0x8b ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))) : new Response(bytes);
    return plain.json();
  }
  // the same question with another body
  async function asking(body, input, init) {
    const from = input instanceof Request ? input : new Request(input, init), headers = new Headers(from.headers); headers.delete("content-encoding");
    return new Request(from.url, { method: "POST", headers, body: JSON.stringify(body), credentials: from.credentials, mode: "same-origin", signal: from.signal });
  }
  const pageFetch = window.fetch;
  const ownName = originals.name;      // part 36: a song's original title, when that setting is on
  let countAhead = () => {};      // part 32: the likes of a page's songs, asked for as soon as the page's data is here
  window.fetch = async function (input, init) {
    const url = String(input?.url || input);
    if (/\/youtubei\/v1\/browse\b/.test(url)) {
      const page = await pageFetch.apply(this, arguments);
      if (page.ok) page.clone().text().then(t => { originals.inText(t, v => mates.get(v)?.id); countAhead(t); if (/musicImmersiveHeaderRenderer|musicVisualHeaderRenderer/.test(t)) warmData(t); }).catch(() => {});   // part 1
      return page;
    }
    if (originals.any && /\/youtubei\/v1\/(?:search|next)\b/.test(url)) {      // the names of what comes, asked before it is drawn
      const answer = await withSongs.apply(this, arguments);
      if (answer.ok) answer.clone().text().then(t => originals.inText(t, v => mates.get(v)?.id)).catch(() => {});
      return answer;
    }
    return withSongs.apply(this, arguments);
  };
  async function withSongs(input, init) {
    const url = String(input?.url || input);
    if (!/\/youtubei\/v1\/next\b/.test(url)) return pageFetch.apply(this, arguments);
    let sent = arguments, body = null;
    try { body = await sentBody(input, init); } catch { /* not ours to read */ }
    const own = !!body?.contentCheckOk, list = body?.playlistId || "", clicked = !own && isPlaylist(list) ? videoIn(list, body) : "";
    // a playlist holds the video, so YouTube Music is asked about that one
    if (clicked) { try { sent = [await asking({ ...body, videoId: clicked }, input, init)]; body.videoId = clicked; } catch { sent = arguments; } }
    const res = await pageFetch.apply(this, sent);
    if (!res.ok || own || !(ALBUM.test(list) || isPlaylist(list))) return res;
    try {
      const j = await res.clone().json();
      // never hold the music up: after 4 seconds the answer goes through as it came
      const done = await Promise.race([ALBUM.test(list) ? songQueue(j, body) : playlistQueue(j, body), new Promise(r => setTimeout(r, 4000))]);
      if (done) return new Response(JSON.stringify(j), { status: res.status, statusText: res.statusText, headers: { "content-type": "application/json; charset=UTF-8" } });
    } catch (e) { console.info("Musicleaner songs:", e); }
    return res;
  }

  /* ---------- 13. search, sort and view for the sidebar playlists ----------
     A row above "New playlist", like Spotify's library: the magnifier finds a playlist by its name
     or by what is in it (a song, artist, album or year), the
     shortening lines sort the list, and the last button swaps between rows and covers (it shows the
     view you are in). YouTube Music's own rows are never moved or removed, only given a
     place (CSS order) or hidden, so its sidebar keeps working underneath. */
  const LIB = "ytmusic-guide-section-renderer:not(:first-child)";
  const OPENED = "ytmusic-app:not([guide-collapsed]):is([is-guide-persistent], :has(tp-yt-app-drawer#guide[opened]))";
  const SORTS = [["recents", "Recents"], ["added", "Recently added"], ["name", "Alphabetical"], ["creator", "Creator"]];
  const libCss = document.createElement("style");
  libCss.textContent = `
    #ml-lib { position: relative; flex: none; height: 32px; margin: 0 4px 8px; }
    #ml-lib button { position: relative; flex: none; width: 16px; height: 16px; padding: 0; border: 0; background: none; color: #b8b8be; cursor: pointer; transition: color .18s; }
    #ml-lib button::before { content: ""; position: absolute; inset: -8px -5px; }
    #ml-lib button:hover, #ml-lib button[aria-expanded="true"] { color: #fff; }
    #ml-lib button:focus-visible { outline: 2px solid #f1f1f2; outline-offset: 4px; border-radius: 2px; }
    #ml-lib svg { display: block; width: 16px; height: 16px; pointer-events: none; }
    #ml-lib .ml-lib-s { box-sizing: border-box; display: flex; align-items: center; height: 32px; margin-right: 57px; border-radius: 8px; overflow: hidden;
      transition: background-color .22s ease-out, padding .3s cubic-bezier(.32, .72, 0, 1); }
    #ml-lib input { flex: 1; min-width: 0; height: 32px; margin: 0 0 0 8px; padding: 0; border: 0; outline: 0; background: none; color: #f1f1f2; caret-color: #f1f1f2;
      font: 400 13px Roboto, "Noto Sans SC", sans-serif; opacity: 0; visibility: hidden; transition: opacity .18s ease-out; }
    #ml-lib input::placeholder { color: #a2a2a8; opacity: 1; }
    #ml-lib.open .ml-lib-s { background: rgba(255, 255, 255, .08); padding: 0 8px; }
    #ml-lib.open input { opacity: 1; visibility: visible; }
    #ml-lib .ml-lib-x { display: none; width: 10px; height: 10px; margin-left: 6px; }
    #ml-lib .ml-lib-x svg { width: 10px; height: 10px; }
    #ml-lib.open.typed .ml-lib-x { display: block; }
    #ml-lib .ml-lib-r { position: absolute; right: 0; top: 8px; display: flex; gap: 11px; transition: opacity .22s ease-out .14s; }
    ytmusic-app:not(${OPENED}) #ml-lib .ml-lib-s { margin-right: 0; padding: 0 0 0 12px; }
    ytmusic-app:not(${OPENED}) #ml-lib .ml-lib-r { opacity: 0; visibility: hidden; transition: opacity .1s ease-out; }
    /* why a playlist was found: the song, artist, album or year, in place of its creator */
    ${LIB} .title-column[ml-hit] { min-width: 0 !important; }
    ${LIB} .title-column[ml-hit] .subtitle-group { display: none !important; }
    ${LIB} .title-column[ml-hit]::after { content: attr(ml-hit); display: block; margin-top: 2px; font: 400 11.4px/16px Roboto, "Noto Sans SC", sans-serif; color: rgba(255, 255, 255, .88); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ml-lib-none { display: none; margin: 8px 4px; color: #a2a2a8; font: 400 13px/18px Roboto, sans-serif; overflow-wrap: anywhere; }
    .ml-lib-none.on { display: block; }

    ${LIB} #items { display: flex !important; flex-direction: column; }
    ${LIB} #items > * { flex: none; }
    ${LIB} #items > [ml-hide] { display: none !important; }
    ${OPENED} ${LIB}[ml-view="grid"] #items { display: grid !important; align-content: start; grid-auto-rows: max-content; gap: 2px 4px; margin-top: -4px !important; scrollbar-width: none !important;
      grid-template-columns: repeat(2, calc((240px - var(--al-gap) * 1.5 - 20px) / 2)); }
    ${OPENED} ${LIB}[ml-view="grid"] #items ytmusic-guide-entry-renderer { height: auto !important; max-height: none; min-width: 0; margin: 0; }
    ${OPENED} ${LIB}[ml-view="grid"] #items ytmusic-guide-entry-renderer tp-yt-paper-item { display: flex; flex-direction: column; align-items: stretch; height: auto !important; padding: 8px 4px !important; }
    ${OPENED} ${LIB}[ml-view="grid"] #items ytmusic-guide-entry-renderer tp-yt-paper-item::after { width: 100%; height: auto; aspect-ratio: 1; margin: 0 0 6px; background-size: 36%; }
    ${OPENED} ${LIB}[ml-view="grid"] #items ytmusic-guide-entry-renderer:first-child tp-yt-paper-item::after { background-size: 36%, cover; }
    ${OPENED} ${LIB}[ml-view="grid"] #items ytmusic-guide-entry-renderer[style*="--ml-guide-cover"] tp-yt-paper-item::after { background-size: cover; }
    ${OPENED} ${LIB}[ml-view="grid"] #items ytmusic-guide-entry-renderer .title-column { position: relative; z-index: 1; flex: none; width: 100%; min-width: 0; margin: 0; }   /* above the shadow */
    /* the cover floats up 4px with a soft shadow under it, over .28s: the numbers are from Allegro's own sidebar grid */
    ${OPENED} ${LIB}[ml-view="grid"] #items ytmusic-guide-entry-renderer tp-yt-paper-item::after { transition: transform .28s cubic-bezier(.2, .8, .2, 1), box-shadow .28s ease-out; }
    ${OPENED} ${LIB}[ml-view="grid"] #items ytmusic-guide-entry-renderer tp-yt-paper-item:hover::after { transform: translateY(-4px); box-shadow: 0 16px 28px -14px rgba(0, 0, 0, .55); }
    ${LIB}:has(> #ml-lib.typed) { flex-grow: 1 !important; }   /* the card keeps its height while the list shrinks */
    /* the list fades out at the top and bottom instead of a hard cut. Each fade is there only while there
       is more to scroll to on that side, so the first and last playlists are never faded at rest */
    @property --ml-ft { syntax: "<length>"; inherits: false; initial-value: 0px; }
    @property --ml-fb { syntax: "<length>"; inherits: false; initial-value: 0px; }
    @keyframes ml-fade-top { from { --ml-ft: 0px; } to { --ml-ft: 28px; } }
    @keyframes ml-fade-bottom { from { --ml-fb: 36px; } to { --ml-fb: 0px; } }
    @keyframes ml-lib-in { from { opacity: 0; } }
    ${LIB} #items {
      -webkit-mask-image: linear-gradient(to bottom, transparent, #000 var(--ml-ft), #000 calc(100% - var(--ml-fb)), transparent);
      mask-image: linear-gradient(to bottom, transparent, #000 var(--ml-ft), #000 calc(100% - var(--ml-fb)), transparent);
      animation: ml-fade-top linear both, ml-fade-bottom linear both; animation-timeline: scroll(self), scroll(self); animation-range: 0px 40px, calc(100% - 40px) 100%;
    }
    ${LIB} #items.ml-lib-swap {
      animation: ml-lib-in .25s ease-out, ml-fade-top linear both, ml-fade-bottom linear both; animation-timeline: auto, scroll(self), scroll(self); animation-range: normal, 0px 40px, calc(100% - 40px) 100%;
    }

    #ml-lib-menu { position: fixed; z-index: 103; box-sizing: border-box; padding: 6px; border-radius: 12px; background: #1c1c1e; box-shadow: 0 16px 48px rgba(0, 0, 0, .5);
      font: 400 14px/20px Roboto, sans-serif; color: #f1f1f2; transform-origin: top; opacity: 0; visibility: hidden; transform: translateY(-6px) scale(.97);
      transition: opacity .16s ease-in, transform .16s ease-in, visibility 0s .16s; }
    #ml-lib-menu.open { opacity: 1; visibility: visible; transform: none; transition: opacity .18s cubic-bezier(.2, .8, .2, 1), transform .18s cubic-bezier(.2, .8, .2, 1); }
    #ml-lib-menu div { padding: 8px 12px 6px; color: #a2a2a8; font-weight: 500; font-size: 13px; }
    #ml-lib-menu button { display: flex; align-items: center; justify-content: space-between; width: 100%; height: 40px; padding: 0 12px; border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; cursor: pointer; }
    #ml-lib-menu button:hover { background: rgba(255, 255, 255, .07); }
    #ml-lib-menu button[aria-checked="true"] { background: rgba(255, 255, 255, .1); }
    #ml-lib-menu button:focus-visible { outline: 2px solid #f1f1f2; outline-offset: -2px; }
    #ml-lib-menu svg { width: 16px; height: 16px; }
    #ml-lib-menu button:not([aria-checked="true"]) svg { display: none; }
    /* the player bar's cover starts where the playlist covers do, 12px in (also in the theme) */
    ytmusic-app-layout > ytmusic-player-bar { padding: 11px 20px 11px 12px !important; }
    @media (prefers-reduced-motion: reduce) { #ml-lib *, #ml-lib-menu, ${LIB} #items tp-yt-paper-item::after { transition: none !important; animation: none !important; } }`;
  document.head.appendChild(libCss);

  // drawn right up to the edges of their 16px box, so they line up with the covers and the button below
  const line = d => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICONS = {
    search: line('<circle cx="6.9" cy="6.9" r="6.15"/><path d="M11.4 11.4l3.85 3.85"/>'),
    sort: line('<path d="M.75 3.25h14.5M5.75 8h9.5M10.25 12.75h5"/>'),
    grid: line('<rect x=".75" y=".75" width="5.5" height="5.5" rx="1"/><rect x="9.75" y=".75" width="5.5" height="5.5" rx="1"/><rect x=".75" y="9.75" width="5.5" height="5.5" rx="1"/><rect x="9.75" y="9.75" width="5.5" height="5.5" rx="1"/>'),
    list: line('<path d="M5.25 2.75h10M5.25 8h10M5.25 13.25h10"/><g fill="currentColor" stroke="none"><circle cx="1.25" cy="2.75" r="1.25"/><circle cx="1.25" cy="8" r="1.25"/><circle cx="1.25" cy="13.25" r="1.25"/></g>'),
    check: line('<path d="M1.5 8.5l4 4 9-9.5"/>'),
    x: line('<path d="M1.5 1.5l13 13M14.5 1.5l-13 13"/>').replace('"1.5"', '"2.2"'),
  };
  function make(tag, cls, icon, name) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (tag === "button") e.type = "button";
    if (icon) e.innerHTML = html(ICONS[icon]);
    if (name) { e.title = name; e.setAttribute("aria-label", name); }
    return e;
  }
  const lib = make("div"), box = make("div", "ml-lib-s"), right = make("div", "ml-lib-r"), none = make("div", "ml-lib-none");
  const findBtn = make("button", "", "search", "Search"), findIn = make("input"), findX = make("button", "ml-lib-x", "x", "Clear search");
  const sortBtn = make("button", "", "sort", "Sort"), viewBtn = make("button");
  const libMenu = make("div");
  lib.id = "ml-lib"; libMenu.id = "ml-lib-menu"; libMenu.setAttribute("role", "menu");
  findIn.type = "text"; findIn.placeholder = "Search"; findIn.spellcheck = false; findIn.autocomplete = "off"; findIn.setAttribute("aria-label", "Search playlists");
  sortBtn.setAttribute("aria-haspopup", "menu"); sortBtn.setAttribute("aria-expanded", "false");
  box.append(findBtn, findIn, findX); right.append(sortBtn, viewBtn); lib.append(box, right); document.body.append(libMenu);

  const saved = (key, list, fallback) => { const v = localStorage.getItem(key); return list.includes(v) ? v : fallback; };
  let libSort = saved("ml-lib-sort", SORTS.map(s => s[0]), "added");   // YouTube Music lists them by recently added
  let libView = saved("ml-lib-view", ["list", "grid"], "list");
  let recents = [], recentsAt = 0;
  try { recents = JSON.parse(localStorage.getItem("ml-lib-recents")) || []; } catch (e) { /* asked for again below */ }

  const section = () => document.querySelector(LIB);
  const folded = () => !document.querySelector(OPENED);
  const runText = f => (f?.runs || []).map(r => r.text).join("").trim();
  // Traditional characters count as their simplified ones, so 宝石 finds 寶石Gem.
  // Character table from OpenCC (Apache License 2.0, https://github.com/BYVoid/OpenCC)
  const TRAD = "㑯㑳㑶㓨㘚㜄㜏㠏㥮㩜㩳㩵䁻䃮䊷䋙䋚䋹䋻䍦䎱䙡䜀䝼䥇䥑䥱䦛䦟䯀䰾䱷䱽䲁䲘䴉丟並乾亂亙亞佇佈佔併來侖侶侷俁係俔俠俥俬倀倆倈倉個們倖倫倲偉偑側偵偽傌傑傖傘備傢傭傯傳傴債傷傾僂僅僉僑僕僞僥僨僱價儀儁儂億儈儉儎儐儔儕儘償優儲儷儸儺儻儼兇兌兒兗內兩冊冑冪凈凍凜凱別刪剄則剋剎剗剛剝剮剴創剷劃劄劇劉劊劌劍劏劑劚勁動務勛勝勞勢勩勱勳勵勸勻匭匯匱區協卹卻卽厙厠厤厭厲厴參叄叢吒吳吶呂咼員唄唸問啓啞啟啢喎喚喪喫喬單喲嗆嗇嗊嗎嗚嗩嗶嘆嘍嘓嘔嘖嘗嘜嘩嘮嘯嘰嘵嘸嘽噁噓噚噝噠噥噦噯噲噴噸噹嚀嚇嚌嚐嚕嚙嚥嚦嚨嚮嚲嚳嚴嚶囀囁囂囅囈囉囌囑囪圇國圍園圓圖團垻埡埰執堅堊堖堝堯報場塊塋塏塒塗塚塢塤塵塹墊墜墮墰墳墶墻墾壇壋壎壓壘壙壚壜壞壟壠壢壩壪壯壺壼壽夠夢夥夾奐奧奩奪奬奮奼妝姍姦娛婁婦婭媧媯媰媼媽嫋嫗嫵嫺嫻嫿嬀嬃嬈嬋嬌嬙嬡嬤嬪嬰嬸孃孋孌孫學孿宮寀寢實寧審寫寬寵寶將專尋對導尷屆屍屓屜屢層屨屬岡峯峴島峽崍崑崗崙崢崬嵐嵗嵾嶁嶄嶇嶔嶗嶠嶢嶧嶨嶮嶸嶺嶼嶽巋巒巔巖巰巹帥師帳帶幀幃幓幗幘幟幣幫幬幷幹幾庫廁廂廄廈廎廕廚廝廟廠廡廢廣廩廬廳弒弔弳張強彆彈彌彎彔彙彠彥彫彲彿後徑從徠復徵徹恆恥悅悞悵悶悽惡惱惲惻愛愜愨愴愷愾慄態慍慘慚慟慣慤慪慫慮慳慶慺慼慾憂憊憐憑憒憖憚憤憫憮憲憶懇應懌懍懞懟懣懤懨懲懶懷懸懺懼懾戀戇戔戧戩戰戱戲戶扞拋拚挩挱挾捨捫捱捲掃掄掆掗掙掛採揀揚換揮揯損搖搗搧搵搶摑摜摟摯摳摶摺摻撈撏撐撓撝撟撣撥撫撲撳撻撾撿擁擄擇擊擋擓擔據擠擡擣擬擯擰擱擲擴擷擺擻擼擽擾攄攆攏攔攖攙攛攜攝攢攣攤攪攬敎敓敗敘敵數斂斃斆斕斬斷於旂旣昇時晉晝暈暉暘暢暫曄曆曇曉曏曖曠曨曬書會朧朮東枴柵柺査桿梔梘條梟梲棄棊棖棗棟棡棧棲棶椏椲楊楓楨業極榘榦榪榮榲榿構槍槓槤槧槨槮槳槶槼樁樂樅樑樓標樞樢樣樧樫樳樸樹樺樿橈橋機橢橫檁檉檔檜檟檢檣檮檯檳檸檻櫃櫓櫚櫛櫝櫞櫟櫥櫧櫨櫪櫫櫬櫱櫳櫸櫻欄欅權欏欒欖欞欽歎歐歟歡歲歷歸歿殘殞殤殨殫殭殮殯殰殲殺殻殼毀毆毿氂氈氌氣氫氬氳氾汎汙決沒沖況泝洩洶浹涇涗涼淒淚淥淨淩淪淵淶淺渙減渢渦測渾湊湞湧湯溈準溝溫溮溳溼滄滅滌滎滙滬滯滲滷滸滻滾滿漁漊漚漢漣漬漲漵漸漿潁潑潔潙潚潛潤潯潰潷潿澀澆澇澐澗澠澤澦澩澮澱澾濁濃濄濕濘濚濛濜濟濤濧濫濰濱濺濼濾瀂瀅瀆瀇瀉瀋瀏瀕瀘瀝瀟瀠瀦瀧瀨瀰瀲瀾灃灄灑灕灘灝灡灣灤灧灩災為烏烴無煉煒煙煢煥煩煬煱熅熒熗熱熲熾燁燈燉燒燙燜營燦燬燭燴燶燻燼燾爍爐爛爭爲爺爾牀牆牘牴牽犖犛犢犧狀狹狽猙猶猻獁獃獄獅獎獨獪獫獮獰獱獲獵獷獸獺獻獼玀現琱琺琿瑋瑒瑣瑤瑩瑪瑲璉璡璣璦璫璯環璵璸璽璿瓊瓏瓔瓚甌甕產産畝畢畫異畵當疇疊痙痠痾瘂瘋瘍瘓瘞瘡瘧瘮瘲瘺瘻療癆癇癉癒癘癟癡癢癤癥癧癩癬癭癮癰癱癲發皁皚皰皸皺盃盜盞盡監盤盧盪眞眥眾睏睜睞瞘瞜瞞瞶瞼矇矓矚矯硃硜硤硨硯碕碩碭碸確碼碽磑磚磠磣磧磯磽磾礄礎礙礦礪礫礬礱祕祿禍禎禕禡禦禪禮禰禱禿秈稅稈稏稜稟種稱穀穇穌積穎穠穡穢穩穫穭窩窪窮窯窵窶窺竄竅竇竈竊竪競筆筍筧筴箇箋箏箚節範築篋篔篠篤篩篳簀簍簑簞簡簣簫簹簽簾籃籌籔籙籛籜籟籠籤籩籪籬籮籲粵糉糝糞糧糰糲糴糶糹糾紀紂約紅紆紇紈紉紋納紐紓純紕紖紗紘紙級紛紜紝紡紬紮細紱紲紳紵紹紺紼紿絀終絃組絅絆絎結絕絛絝絞絡絢給絨絰統絲絳絶絹綁綃綆綈綉綌綏綐綑經綜綞綠綢綣綫綬維綯綰綱網綳綴綵綸綹綺綻綽綾綿緄緇緊緋緑緒緓緔緗緘緙線緝緞締緡緣緦編緩緬緯緱緲練緶緹緻緼縈縉縊縋縐縑縕縗縛縝縞縟縣縧縫縭縮縱縲縳縴縵縶縷縹總績繃繅繆繒織繕繚繞繡繢繩繪繫繭繮繯繰繳繸繹繼繽繾繿纇纈纊續纍纏纓纔纖纘纜缽罃罈罌罎罰罵罷羅羆羈羋羣羥羨義羶習翫翬翹翽耬耮聖聞聯聰聲聳聵聶職聹聽聾肅脅脈脛脣脩脫脹腎腖腡腦腫腳腸膃膕膚膞膠膩膽膾膿臉臍臏臘臚臟臠臢臥臨臺與興舉舊舖舘艙艤艦艫艱艷芻苧茲荊莊莖莢莧華菴菸萇萊萬萴萵葉葒葤葦葯葷蒐蒓蒔蒕蒞蒼蓀蓆蓋蓮蓯蓴蓽蔔蔘蔞蔣蔥蔦蔭蕁蕆蕎蕒蕓蕕蕘蕢蕩蕪蕭蕷薀薈薊薌薑薔薘薟薦薩薳薴薵薹薺藍藎藝藥藪藭藴藶藹藺蘀蘄蘆蘇蘊蘋蘚蘞蘢蘭蘺蘿虆處虛虜號虧虯蛺蛻蜆蝕蝟蝦蝨蝸螄螞螢螮螻螿蟄蟈蟎蟣蟬蟯蟲蟶蟻蠁蠅蠆蠍蠐蠑蠔蠟蠣蠨蠱蠶蠻衆衊術衕衚衛衝袞袷裊裏補裝裡製複褌褘褲褳褸褻襇襉襏襖襝襠襤襪襬襯襲襴覈見覎規覓視覘覡覥覦親覬覯覲覷覺覽覿觀觴觶觸訁訂訃計訊訌討訐訒訓訕訖託記訛訝訟訢訣訥訩訪設許訴訶診註証詁詆詎詐詒詔評詖詗詘詛詞詠詡詢詣試詩詫詬詭詮詰話該詳詵詼詿誄誅誆誇誌認誑誒誕誘誚語誠誡誣誤誥誦誨說説誰課誶誹誼誾調諂諄談諉請諍諏諑諒論諗諛諜諝諞諡諢諤諦諧諫諭諮諱諳諶諷諸諺諼諾謀謁謂謄謅謊謎謐謔謖謗謙謚講謝謠謡謨謫謬謭謳謹謾譁證譎譏譖識譙譚譜譟譫譭譯議譴護譸譽譾讀讅變讋讌讎讒讓讕讖讚讜讞谿豈豎豐豔豬豶貍貓貙貝貞貟負財貢貧貨販貪貫責貯貰貲貳貴貶買貸貺費貼貽貿賀賁賂賃賄賅資賈賊賑賒賓賕賙賚賜賞賠賡賢賣賤賦賧質賫賬賭賰賴賵賺賻購賽賾贄贅贇贈贊贋贍贏贐贓贔贖贗贛贜赬趕趙趨趲跡踐踰踴蹌蹕蹟蹠蹣蹤蹺躂躉躊躋躍躎躑躒躓躕躚躡躥躦躪軀車軋軌軍軑軒軔軛軟軤軫軲軸軹軺軻軼軾較輅輇輈載輊輒輓輔輕輛輜輝輞輟輥輦輩輪輬輯輳輸輻輼輾輿轀轂轄轅轆轉轍轎轔轟轡轢轤辦辭辮辯農迴逕這連週進遊運過達違遙遜遞遠遡適遲遶遷選遺遼邁還邇邊邏邐郟郵鄆鄉鄒鄔鄖鄧鄭鄰鄲鄴鄶鄺酇酈醃醖醜醞醟醣醫醬醱釀釁釃釅釋釐釒釓釔釕釗釘釙針釣釤釦釧釩釵釷釹釺釾鈀鈁鈃鈄鈅鈈鈉鈍鈎鈐鈑鈒鈔鈕鈞鈡鈣鈥鈦鈧鈮鈰鈳鈴鈷鈸鈹鈺鈽鈾鈿鉀鉅鉆鉈鉉鉋鉍鉑鉕鉗鉚鉛鉞鉢鉤鉦鉬鉭鉳鉶鉸鉺鉻鉿銀銃銅銍銑銓銖銘銚銛銜銠銣銥銦銨銩銪銫銬銱銳銷銹銻銼鋁鋃鋅鋇鋌鋏鋒鋙鋝鋟鋣鋤鋥鋦鋨鋩鋪鋭鋮鋯鋰鋱鋶鋸鋼錁錄錆錇錈錏錐錒錕錘錙錚錛錟錠錡錢錦錨錩錫錮錯録錳錶錸錼鍀鍁鍃鍅鍆鍇鍈鍊鍋鍍鍔鍘鍚鍛鍠鍤鍥鍩鍬鍰鍵鍶鍺鍼鍾鎂鎄鎇鎊鎌鎔鎖鎘鎚鎛鎡鎢鎣鎦鎧鎩鎪鎬鎭鎮鎰鎲鎳鎵鎶鎸鎿鏃鏇鏈鏌鏍鏐鏑鏗鏘鏜鏝鏞鏟鏡鏢鏤鏨鏰鏵鏷鏹鏺鏽鐃鐋鐐鐒鐓鐔鐘鐙鐝鐠鐥鐦鐧鐨鐫鐮鐯鐲鐳鐵鐶鐸鐺鐿鑄鑊鑌鑑鑒鑔鑕鑞鑠鑣鑥鑭鑰鑱鑲鑷鑹鑼鑽鑾鑿钁钂長門閂閃閆閈閉開閌閎閏閑閒間閔閘閡閣閤閥閨閩閫閬閭閱閲閶閹閻閼閽閾閿闃闆闇闈闊闋闌闍闐闒闓闔闕闖關闞闠闡闢闤闥陘陝陞陣陰陳陸陽隉隊階隕際隨險隯隱隴隸隻雋雖雙雛雜雞離難雲電霑霢霧霽靂靄靆靈靉靚靜靝靦靨鞏鞝鞦鞽韁韃韆韉韋韌韍韓韙韜韝韞韻響頁頂頃項順頇須頊頌頎頏預頑頒頓頗領頜頡頤頦頭頮頰頲頴頷頸頹頻頽顆題額顎顏顒顓顔願顙顛類顢顥顧顫顬顯顰顱顳顴風颭颮颯颱颳颶颸颺颻颼飀飄飆飈飛飠飢飣飥飩飪飫飭飯飱飲飴飼飽飾飿餃餄餅餈餉養餌餎餏餑餒餓餕餖餘餚餛餜餞餡館餬餱餳餵餶餷餺餼餾餿饁饃饅饈饉饊饋饌饑饒饗饜饞饢馬馭馮馱馳馴馹駁駐駑駒駔駕駘駙駛駝駟駡駢駭駰駱駸駿騁騂騅騌騍騎騏騖騙騤騧騫騭騮騰騶騷騸騾驀驁驂驃驄驅驊驌驍驏驕驗驚驛驟驢驤驥驦驪驫骯髏髒體髕髖髮鬆鬍鬚鬢鬥鬧鬨鬩鬮鬱鬹魎魘魚魛魢魨魯魴魷魺鮁鮃鮊鮋鮍鮎鮐鮑鮒鮓鮚鮜鮝鮞鮣鮦鮪鮫鮭鮮鮳鮶鮺鯀鯁鯇鯉鯊鯒鯔鯕鯖鯗鯛鯝鯡鯢鯤鯧鯨鯪鯫鯰鯴鯷鯽鯿鰁鰂鰃鰆鰈鰉鰌鰍鰏鰐鰒鰓鰛鰜鰟鰠鰣鰥鰧鰨鰩鰭鰮鰱鰲鰳鰵鰷鰹鰺鰻鰼鰾鱂鱅鱈鱉鱒鱔鱖鱗鱘鱝鱟鱠鱣鱤鱧鱨鱭鱯鱷鱸鱺鳥鳧鳩鳬鳲鳳鳴鳶鳾鴆鴇鴉鴒鴕鴛鴝鴞鴟鴣鴦鴨鴯鴰鴴鴷鴻鴿鵁鵂鵃鵐鵑鵒鵓鵜鵝鵠鵡鵪鵬鵮鵯鵰鵲鵷鵾鶄鶇鶉鶊鶓鶖鶘鶚鶡鶥鶩鶪鶬鶯鶲鶴鶹鶺鶻鶼鶿鷀鷁鷂鷄鷉鷊鷓鷖鷗鷙鷚鷥鷦鷫鷯鷲鷳鷴鷸鷹鷺鷽鸂鸇鸊鸌鸏鸕鸘鸚鸛鸝鸞鹵鹹鹺鹼鹽麗麥麩麪麫麯麴麵麼麽黃黌點黨黲黴黶黷黽黿鼂鼉鼕鼴齊齋齎齏齒齔齕齗齙齜齟齠齡齣齦齧齪齬齲齶齷龍龎龐龑龔龕龜鿁鿓";
  const SIMP = "㑔㑇㐹刾㘎㚯㛣㟆㤘㨫㧐擜䀥鿎䌶䌺䌻䌿䌾䍠䎬䙌䜧䞍䦂鿏䥾䦶䦷䯅鲃䲣䲝鳚鳤鹮丢并干乱亘亚伫布占并来仑侣局俣系伣侠伡私伥俩俫仓个们幸伦㑈伟㐽侧侦伪㐷杰伧伞备家佣偬传伛债伤倾偻仅佥侨仆伪侥偾雇价仪俊侬亿侩俭傤傧俦侪尽偿优储俪㑩傩傥俨凶兑儿兖内两册胄幂净冻凛凯别删刭则克刹刬刚剥剐剀创铲划札剧刘刽刿剑㓥剂㔉劲动务勋胜劳势勚劢勋励劝匀匦汇匮区协恤却即厍厕历厌厉厣参叁丛咤吴呐吕呙员呗念问启哑启唡㖞唤丧吃乔单哟呛啬唝吗呜唢哔叹喽啯呕啧尝唛哗唠啸叽哓呒啴恶嘘㖊咝哒哝哕嗳哙喷吨当咛吓哜尝噜啮咽呖咙向亸喾严嘤啭嗫嚣冁呓啰苏嘱囱囵国围园圆图团坝垭采执坚垩垴埚尧报场块茔垲埘涂冢坞埙尘堑垫坠堕坛坟垯墙垦坛垱埙压垒圹垆坛坏垄垅坜坝塆壮壶壸寿够梦伙夹奂奥奁夺奖奋姹妆姗奸娱娄妇娅娲妫㛀媪妈袅妪妩娴娴婳妫媭娆婵娇嫱嫒嬷嫔婴婶娘㛤娈孙学孪宫采寝实宁审写宽宠宝将专寻对导尴届尸屃屉屡层屦属冈峰岘岛峡崃昆岗仑峥岽岚岁㟥嵝崭岖嵚崂峤峣峄峃崄嵘岭屿岳岿峦巅岩巯卺帅师帐带帧帏㡎帼帻帜币帮帱并干几库厕厢厩厦庼荫厨厮庙厂庑废广廪庐厅弑吊弪张强别弹弥弯录汇彟彦雕彨佛后径从徕复征彻恒耻悦悮怅闷凄恶恼恽恻爱惬悫怆恺忾栗态愠惨惭恸惯悫怄怂虑悭庆㥪戚欲忧惫怜凭愦慭惮愤悯怃宪忆恳应怿懔蒙怼懑㤽恹惩懒怀悬忏惧慑恋戆戋戗戬战戯戏户捍抛拼捝挲挟舍扪挨卷扫抡㧏挜挣挂采拣扬换挥搄损摇捣扇揾抢掴掼搂挚抠抟折掺捞挦撑挠㧑挢掸拨抚扑揿挞挝捡拥掳择击挡㧟担据挤抬捣拟摈拧搁掷扩撷摆擞撸㧰扰摅撵拢拦撄搀撺携摄攒挛摊搅揽教敚败叙敌数敛毙敩斓斩断于旗既升时晋昼晕晖旸畅暂晔历昙晓向暧旷昽晒书会胧术东拐栅拐查杆栀枧条枭棁弃棋枨枣栋㭎栈栖梾桠㭏杨枫桢业极矩干杩荣榅桤构枪杠梿椠椁椮桨椢椝桩乐枞梁楼标枢㭤样榝㭴桪朴树桦椫桡桥机椭横檩柽档桧槚检樯梼台槟柠槛柜橹榈栉椟橼栎橱槠栌枥橥榇蘖栊榉樱栏榉权椤栾榄棂钦叹欧欤欢岁历归殁残殒殇㱮殚僵殓殡㱩歼杀壳壳毁殴毵牦毡氇气氢氩氲泛泛污决没冲况溯泄汹浃泾涚凉凄泪渌净凌沦渊涞浅涣减沨涡测浑凑浈涌汤沩准沟温浉涢湿沧灭涤荥汇沪滞渗卤浒浐滚满渔溇沤汉涟渍涨溆渐浆颍泼洁沩㴋潜润浔溃滗涠涩浇涝沄涧渑泽滪泶浍淀㳠浊浓㳡湿泞溁蒙浕济涛㳔滥潍滨溅泺滤澛滢渎㲿泻沈浏濒泸沥潇潆潴泷濑弥潋澜沣滠洒漓滩灏㳕湾滦滟滟灾为乌烃无炼炜烟茕焕烦炀㶽煴荧炝热颎炽烨灯炖烧烫焖营灿毁烛烩㶶熏烬焘烁炉烂争为爷尔床墙牍抵牵荦牦犊牺状狭狈狰犹狲犸呆狱狮奖独狯猃狝狞㺍获猎犷兽獭献猕猡现雕珐珲玮玚琐瑶莹玛玱琏琎玑瑷珰㻅环玙瑸玺璇琼珑璎瓒瓯瓮产产亩毕画异画当畴叠痉酸疴痖疯疡痪瘗疮疟瘆疭瘘瘘疗痨痫瘅愈疠瘪痴痒疖症疬癞癣瘿瘾痈瘫癫发皂皑疱皲皱杯盗盏尽监盘卢荡真眦众困睁睐眍䁖瞒瞆睑蒙眬瞩矫朱硁硖砗砚埼硕砀砜确码䂵硙砖硵碜碛矶硗䃅硚础碍矿砺砾矾砻秘禄祸祯祎祃御禅礼祢祷秃籼税秆䅉棱禀种称谷䅟稣积颖秾穑秽稳获穞窝洼穷窑窎窭窥窜窍窦灶窃竖竞笔笋笕䇲个笺筝札节范筑箧筼筿笃筛筚箦篓蓑箪简篑箫筜签帘篮筹䉤箓篯箨籁笼签笾簖篱箩吁粤粽糁粪粮团粝籴粜纟纠纪纣约红纡纥纨纫纹纳纽纾纯纰纼纱纮纸级纷纭纴纺䌷扎细绂绁绅纻绍绀绋绐绌终弦组䌹绊绗结绝绦绔绞络绚给绒绖统丝绛绝绢绑绡绠绨绣绤绥䌼捆经综缍绿绸绻线绶维绹绾纲网绷缀彩纶绺绮绽绰绫绵绲缁紧绯绿绪绬绱缃缄缂线缉缎缔缗缘缌编缓缅纬缑缈练缏缇致缊萦缙缢缒绉缣缊缞缚缜缟缛县绦缝缡缩纵缧䌸纤缦絷缕缥总绩绷缫缪缯织缮缭绕绣缋绳绘系茧缰缳缲缴䍁绎继缤缱䍀颣缬纩续累缠缨才纤缵缆钵䓨坛罂坛罚骂罢罗罴羁芈群羟羡义膻习玩翚翘翙耧耢圣闻联聪声耸聩聂职聍听聋肃胁脉胫唇修脱胀肾胨脶脑肿脚肠腽腘肤䏝胶腻胆脍脓脸脐膑腊胪脏脔臜卧临台与兴举旧铺馆舱舣舰舻艰艳刍苎兹荆庄茎荚苋华庵烟苌莱万荝莴叶荭荮苇药荤搜莼莳蒀莅苍荪席盖莲苁莼荜卜参蒌蒋葱茑荫荨蒇荞荬芸莸荛蒉荡芜萧蓣蕰荟蓟芗姜蔷荙莶荐萨䓕苧䓓苔荠蓝荩艺药薮䓖蕴苈蔼蔺萚蕲芦苏蕴苹藓蔹茏兰蓠萝蔂处虚虏号亏虬蛱蜕蚬蚀猬虾虱蜗蛳蚂萤䗖蝼螀蛰蝈螨虮蝉蛲虫蛏蚁蚃蝇虿蝎蛴蝾蚝蜡蛎蟏蛊蚕蛮众蔑术同胡卫冲衮夹袅里补装里制复裈袆裤裢褛亵裥裥袯袄裣裆褴袜摆衬袭襕核见觃规觅视觇觋觍觎亲觊觏觐觑觉览觌观觞觯触讠订讣计讯讧讨讦讱训讪讫托记讹讶讼䜣诀讷讻访设许诉诃诊注证诂诋讵诈诒诏评诐诇诎诅词咏诩询诣试诗诧诟诡诠诘话该详诜诙诖诔诛诓夸志认诳诶诞诱诮语诚诫诬误诰诵诲说说谁课谇诽谊訚调谄谆谈诿请诤诹诼谅论谂谀谍谞谝谥诨谔谛谐谏谕咨讳谙谌讽诸谚谖诺谋谒谓誊诌谎谜谧谑谡谤谦谥讲谢谣谣谟谪谬谫讴谨谩哗证谲讥谮识谯谭谱噪谵毁译议谴护诪誉谫读谉变詟䜩雠谗让谰谶赞谠谳溪岂竖丰艳猪豮狸猫䝙贝贞贠负财贡贫货贩贪贯责贮贳赀贰贵贬买贷贶费贴贻贸贺贲赂赁贿赅资贾贼赈赊宾赇赒赉赐赏赔赓贤卖贱赋赕质赍账赌䞐赖赗赚赙购赛赜贽赘赟赠赞赝赡赢赆赃赑赎赝赣赃赪赶赵趋趱迹践逾踊跄跸迹跖蹒踪跷跶趸踌跻跃䟢踯跞踬蹰跹蹑蹿躜躏躯车轧轨军轪轩轫轭软轷轸轱轴轵轺轲轶轼较辂辁辀载轾辄挽辅轻辆辎辉辋辍辊辇辈轮辌辑辏输辐辒辗舆辒毂辖辕辘转辙轿辚轰辔轹轳办辞辫辩农回径这连周进游运过达违遥逊递远溯适迟绕迁选遗辽迈还迩边逻逦郏邮郓乡邹邬郧邓郑邻郸邺郐邝酂郦腌酝丑酝蒏糖医酱酦酿衅酾酽释厘钅钆钇钌钊钉钋针钓钐扣钏钒钗钍钕钎䥺钯钫钘钭钥钚钠钝钩钤钣钑钞钮钧钟钙钬钛钪铌铈钶铃钴钹铍钰钸铀钿钾巨钻铊铉铇铋铂钷钳铆铅钺钵钩钲钼钽锫铏铰铒铬铪银铳铜铚铣铨铢铭铫铦衔铑铷铱铟铵铥铕铯铐铞锐销锈锑锉铝锒锌钡铤铗锋铻锊锓铘锄锃锔锇铓铺锐铖锆锂铽锍锯钢锞录锖锫锩铔锥锕锟锤锱铮锛锬锭锜钱锦锚锠锡锢错录锰表铼镎锝锨锪钫钔锴锳炼锅镀锷铡钖锻锽锸锲锘锹锾键锶锗针钟镁锿镅镑镰镕锁镉锤镈镃钨蓥镏铠铩锼镐镇镇镒镋镍镓鿔镌镎镞旋链镆镙镠镝铿锵镗镘镛铲镜镖镂錾镚铧镤镪䥽锈铙铴镣铹镦镡钟镫镢镨䦅锎锏镄镌镰䦃镯镭铁镮铎铛镱铸镬镔鉴鉴镲锧镴铄镳镥镧钥镵镶镊镩锣钻銮凿镢镋长门闩闪闫闬闭开闶闳闰闲闲间闵闸阂阁合阀闺闽阃阆闾阅阅阊阉阎阏阍阈阌阒板暗闱阔阕阑阇阗阘闿阖阙闯关阚阓阐辟阛闼陉陕升阵阴陈陆阳陧队阶陨际随险陦隐陇隶只隽虽双雏杂鸡离难云电沾霡雾霁雳霭叇灵叆靓静靔腼靥巩绱秋鞒缰鞑千鞯韦韧韨韩韪韬鞲韫韵响页顶顷项顺顸须顼颂颀颃预顽颁顿颇领颌颉颐颏头颒颊颋颕颔颈颓频颓颗题额颚颜颙颛颜愿颡颠类颟颢顾颤颥显颦颅颞颧风飐飑飒台刮飓飔飏飖飕飗飘飙飚飞饣饥饤饦饨饪饫饬饭飧饮饴饲饱饰饳饺饸饼糍饷养饵饹饻饽馁饿馂饾余肴馄馃饯馅馆糊糇饧喂馉馇馎饩馏馊馌馍馒馐馑馓馈馔饥饶飨餍馋馕马驭冯驮驰驯驲驳驻驽驹驵驾骀驸驶驼驷骂骈骇骃骆骎骏骋骍骓骔骒骑骐骛骗骙䯄骞骘骝腾驺骚骟骡蓦骜骖骠骢驱骅骕骁骣骄验惊驿骤驴骧骥骦骊骉肮髅脏体髌髋发松胡须鬓斗闹哄阋阄郁鬶魉魇鱼鱽鱾鲀鲁鲂鱿鲄鲅鲆鲌鲉鲏鲇鲐鲍鲋鲊鲒鲘鲞鲕䲟鲖鲔鲛鲑鲜鲓鲪鲝鲧鲠鲩鲤鲨鲬鲻鲯鲭鲞鲷鲴鲱鲵鲲鲳鲸鲮鲰鲶鲺鳀鲫鳊鳈鲗鳂䲠鲽鳇䲡鳅鲾鳄鳆鳃鳁鳒鳑鳋鲥鳏䲢鳎鳐鳍鳁鲢鳌鳓鳘鲦鲣鲹鳗鳛鳔鳉鳙鳕鳖鳟鳝鳜鳞鲟鲼鲎鲙鳣鳡鳢鲿鲚鳠鳄鲈鲡鸟凫鸠凫鸤凤鸣鸢䴓鸩鸨鸦鸰鸵鸳鸲鸮鸱鸪鸯鸭鸸鸹鸻䴕鸿鸽䴔鸺鸼鹀鹃鹆鹁鹈鹅鹄鹉鹌鹏鹐鹎雕鹊鹓鹍䴖鸫鹑鹒鹋鹙鹕鹗鹖鹛鹜䴗鸧莺鹟鹤鹠鹡鹘鹣鹚鹚鹢鹞鸡䴘鹝鹧鹥鸥鸷鹨鸶鹪鹔鹩鹫鹇鹇鹬鹰鹭鸴㶉鹯䴙鹱鹲鸬鹴鹦鹳鹂鸾卤咸鹾碱盐丽麦麸面面曲曲面么么黄黉点党黪霉黡黩黾鼋鼌鼍冬鼹齐斋赍齑齿龀龁龂龅龇龃龆龄出龈啮龊龉龋腭龌龙厐庞䶮龚龛龟䜤鿒";
  const simple = new Map(), simpTo = [...SIMP]; [...TRAD].forEach((c, i) => simple.set(c, simpTo[i]));
  const plainText = s => s.normalize("NFKC").toLowerCase().replace(/[\u3400-\u9fff]/g, c => simple.get(c) || c);
  const byLetter = new Intl.Collator("zh", { numeric: true, sensitivity: "base" });   // Chinese names by pinyin
  // A to Z without leading emoji; other alphabets after it, names with no letters at all last
  const nameKey = s => { const t = s.replace(/^[^\p{L}\p{N}]+/u, ""); return [!t ? 2 : /^[\p{Script=Latin}\p{N}]/u.test(t) ? 0 : 1, t || s]; };
  const byName = (a, b) => a.key[0] - b.key[0] || byLetter.compare(a.key[1], b.key[1]) || a.at - b.at;
  const SORTERS = {
    added: (a, b) => a.at - b.at,
    recents: (a, b) => a.recent - b.recent || a.at - b.at,
    name: byName,
    creator: (a, b) => byLetter.compare(a.by, b.by) || byName(a, b),
  };

  /* What is in each playlist: YouTube Music's own queue list gives every song with its artists, album and
     year in one answer per playlist. It is asked for when the search is first opened, kept in this
     browser, and asked for again on opening the search once it is 10 minutes old. Songs that only
     exist as a video have no album or year there. */
  const inside = new Map();   // playlist id -> [{ title, artists, album, year, text }]
  let songsAt = 0, songsBusy = false;
  function keepSongs(id, list) {
    inside.set(id, list.map(([title, artists, album, year]) => {
      const t = plainText(title), a = artists.map(plainText), b = plainText(album);
      return { title, artists, album, year, t, a, b, text: [t, ...a, b].join("\n") };
    }));
  }
  try { for (const [id, list] of Object.entries(JSON.parse(localStorage.getItem("ml-lib-songs")) || {})) keepSongs(id, list); } catch (e) { /* asked for again below */ }
  function searchSong(q) {
    const m = q.content?.playlistPanelVideoRenderer || q.content?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;
    if (!m) return null;
    // "artist & artist • album • year", or "artist • views • likes" for a video
    const parts = [[]];
    for (const run of m.longBylineText?.runs || []) if (run.text.trim() === "•") parts.push([]); else parts.at(-1).push(run);
    const year = /^(19|20)\d\d$/.test(parts.at(-1)[0]?.text || "") ? parts.at(-1)[0].text : "";
    const artists = parts[0].map(run => run.text.trim()).filter(t => t && !/^[,&、]$/.test(t));
    return [runText(m.title), artists, year && parts.length > 2 ? parts[1].map(run => run.text).join("") : "", year];
  }
  async function loadSongs() {
    const nm = document.querySelector("ytmusic-app")?.networkManager;
    if (!nm || songsBusy || Date.now() - songsAt < 10 * 60e3) return;
    songsBusy = true;
    const ids = [...(section()?.querySelectorAll("ytmusic-guide-entry-renderer") || [])].map(e => e.data?.navigationEndpoint?.browseEndpoint?.browseId).filter(id => /^VL/.test(id || ""));
    const keep = {}; let next = 0, missed = 0;
    await Promise.all([0, 1, 2, 3].map(async () => {   // four at a time
      while (next < ids.length) {
        const id = ids[next++];
        try {
          const res = await nm.fetch("/music/get_queue", { playlistId: id.slice(2) });
          keep[id] = (res?.queueDatas || []).map(searchSong).filter(Boolean);
          keepSongs(id, keep[id]); arrange();
        } catch (e) { missed++; }
      }
    }));
    songsBusy = false;
    if (missed < ids.length) songsAt = Date.now();
    if (!missed) try { localStorage.setItem("ml-lib-songs", JSON.stringify(keep)); } catch (e) { /* no room: asked for next time */ }
    arrange();
  }
  // what of a playlist's songs matches, in words ("" = nothing). Every word asked for has to be in the same song.
  function foundInside(id, q) {
    if (q.length < 2 && /^[\x00-\x7f]*$/.test(q)) return "";   // one letter is in nearly every song
    const asked = q.split(/\s+/), isYear = w => /^(19|20)\d\d$/.test(w);
    const hits = (inside.get(id) || []).filter(s => asked.every(w => s.text.includes(w) || (isYear(w) && s.year === w)));
    if (!hits.length) return "";
    const n = hits.length, many = what => n > 1 ? `${n} songs • ${what}` : `${hits[0].title} • ${what}`;
    const inTitle = hits.find(s => s.t.includes(q));
    const artist = hits.map(s => s.artists[s.a.findIndex(a => a.includes(q))]).find(Boolean);
    if (artist) return many(artist);
    if (inTitle) return n > 1 ? `${inTitle.title} and ${n - 1} more` : `${inTitle.title} • ${inTitle.artists[0] || "Song"}`;
    const album = hits.find(s => s.b.includes(q));
    if (album) return many(album.album);
    if (isYear(q)) return many(q);
    return n > 1 ? `${hits[0].title} and ${n - 1} more` : `${hits[0].title} • ${hits[0].artists[0] || "Song"}`;
  }

  function arrange() {
    const sec = section(); if (!sec) return;
    const top = sec.querySelector(":scope > #buttons"), items = sec.querySelector(":scope > #items");
    if (!top || !items) return;
    if (lib.nextElementSibling !== top) top.before(lib);
    if (none.previousElementSibling !== top) top.after(none);
    if (sec.getAttribute("ml-view") !== libView) sec.setAttribute("ml-view", libView);
    if (folded() && lib.classList.contains("open")) closeSearch();   // a folded sidebar always shows them all
    const rows = [...items.querySelectorAll(":scope > ytmusic-guide-entry-renderer")].map((el, at) => {
      const id = el.data?.navigationEndpoint?.browseEndpoint?.browseId || "", name = runText(el.data?.formattedTitle);
      const r = recents.indexOf(id);
      return { el, at, id, name, key: nameKey(name), by: runText(el.data?.formattedSubtitle), recent: r < 0 ? 1e4 : r };
    });
    // Liked Music is pinned: always first
    rows.sort((a, b) => (b.id === "VLLM") - (a.id === "VLLM") || SORTERS[libSort](a, b));
    const asked = findIn.value.trim(), q = plainText(asked);
    for (const r of rows) { r.named = plainText(r.name).includes(q); r.why = q && !r.named ? foundInside(r.id, q) : ""; }
    if (q) rows.sort((a, b) => b.named - a.named);   // found by its own name first
    let shown = 0;
    rows.forEach((r, i) => {
      if (r.el.style.order !== String(i)) r.el.style.order = i;
      const hit = !q || r.named || !!r.why;
      if (hit) shown++;
      const words = r.el.querySelector(".title-column");
      if (words && (words.getAttribute("ml-hit") || "") !== r.why) if (r.why) words.setAttribute("ml-hit", r.why); else words.removeAttribute("ml-hit");
      if (r.el.hasAttribute("ml-hide") === hit) r.el.toggleAttribute("ml-hide", !hit);
    });
    const text = q && !shown ? (songsBusy ? "Looking inside your playlists…" : `Nothing found for “${asked}”`) : "";
    if (none.textContent !== text) none.textContent = text;
    none.classList.toggle("on", !!text);
    if (libSort === "recents" && Date.now() - recentsAt > 5 * 60e3) loadRecents();
  }

  // "Recents": the order of the Library page, asked for the way the covers are (part 6)
  async function loadRecents() {
    const nm = document.querySelector("ytmusic-app")?.networkManager;
    if (!nm) return;
    recentsAt = Date.now();
    try {
      const ids = [];
      let res = await nm.fetch("/browse", { browseId: "FEmusic_library_landing" });
      const first = (o, k) => { if (!o || typeof o !== "object") return null; if (o[k]) return o[k]; for (const x in o) { const f = first(o[x], k); if (f) return f; } return null; };
      // the page opens in whatever order was picked there last; its first choice is "Recent activity"
      const pick = first(first(res, "musicMultiSelectMenuRenderer")?.options?.[0], "reloadContinuationData")?.continuation;
      if (pick) res = await nm.fetch("/browse", { continuation: pick });
      for (let page = 0; res && page < 8; page++) {
        const walk = o => {
          if (!o || typeof o !== "object") return;
          const m = o.musicTwoRowItemRenderer || o.musicResponsiveListItemRenderer;
          if (m) { const id = m.navigationEndpoint?.browseEndpoint?.browseId; if (id) ids.push(id); return; }
          for (const k in o) walk(o[k]);
        };
        walk(res);
        const next = first(res, "nextContinuationData")?.continuation;
        res = next && await nm.fetch("/browse", { continuation: next });
      }
      if (ids.length) { recents = ids; localStorage.setItem("ml-lib-recents", JSON.stringify(ids)); arrange(); }
    } catch (e) { /* try again later */ }
  }

  function openSearch() { lib.classList.add("open"); findIn.focus(); loadSongs(); }
  function closeSearch() { findIn.value = ""; lib.classList.remove("open", "typed"); findIn.blur(); }
  function typed() { lib.classList.toggle("typed", !!findIn.value); arrange(); const s = section()?.querySelector("#items"); if (s) s.scrollTop = 0; }
  findBtn.addEventListener("click", () => {
    if (!folded()) return openSearch();
    const b = document.querySelector("#guide-button button");   // unfold first, with the usual slide
    if (!b) return;
    b.focus({ preventScroll: true }); b.click();
    setTimeout(() => { if (!folded()) openSearch(); }, 450);
  });
  findIn.addEventListener("input", typed);
  findX.addEventListener("click", () => { findIn.value = ""; typed(); findIn.focus(); });
  // pressing the X or the magnifier doesn't take the focus off the box (it would close under the click)
  box.addEventListener("mousedown", e => { if (e.target !== findIn && lib.classList.contains("open")) e.preventDefault(); });
  findIn.addEventListener("blur", () => { if (!findIn.value.trim()) { closeSearch(); arrange(); } });
  for (const ev of ["keydown", "keyup", "keypress"]) findIn.addEventListener(ev, e => {
    e.stopPropagation();   // typing isn't a YouTube Music shortcut
    if (ev === "keydown" && e.key === "Escape") { closeSearch(); arrange(); }
  });

  function swap() { const i = section()?.querySelector("#items"); if (!i) return; i.scrollTop = 0; if (matchMedia("(prefers-reduced-motion: reduce)").matches) return; i.classList.remove("ml-lib-swap"); void i.offsetWidth; i.classList.add("ml-lib-swap"); }
  function drawView() {
    const other = libView === "list" ? "grid" : "list", name = other === "grid" ? "View as covers" : "View as list";
    viewBtn.innerHTML = html(ICONS[libView]); viewBtn.title = name; viewBtn.setAttribute("aria-label", name);
  }
  viewBtn.addEventListener("click", () => { libView = libView === "list" ? "grid" : "list"; localStorage.setItem("ml-lib-view", libView); drawView(); arrange(); swap(); });
  drawView();

  function sortMenu(open) {
    if (open === libMenu.classList.contains("open")) return;
    if (open) {
      const b = lib.getBoundingClientRect();
      Object.assign(libMenu.style, { left: b.left + "px", top: b.bottom + "px", width: b.width + "px" });   // exactly as wide as "New playlist"
      const head = make("div"); head.textContent = "Sort by";
      libMenu.replaceChildren(head, ...SORTS.map(([id, name]) => {
        const o = make("button", "", "check"); o.prepend(name);
        o.setAttribute("role", "menuitemradio"); o.setAttribute("aria-checked", String(id === libSort));
        o.addEventListener("click", () => { libSort = id; localStorage.setItem("ml-lib-sort", id); sortMenu(false); recentsAt = 0; arrange(); swap(); });
        return o;
      }));
    }
    libMenu.classList.toggle("open", open); sortBtn.setAttribute("aria-expanded", String(open));
  }
  sortBtn.addEventListener("click", e => {
    sortMenu(!libMenu.classList.contains("open"));
    if (!e.detail && libMenu.classList.contains("open")) libMenu.querySelector("[aria-checked=true]").focus();   // opened with the keyboard
  });
  document.addEventListener("pointerdown", e => { if (!libMenu.contains(e.target) && !sortBtn.contains(e.target)) sortMenu(false); }, true);
  window.addEventListener("resize", () => sortMenu(false));
  document.addEventListener("keydown", e => {
    if (!libMenu.classList.contains("open")) return;
    if (e.key === "Escape") { if (libMenu.contains(document.activeElement)) sortBtn.focus(); sortMenu(false); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const all = [...libMenu.querySelectorAll("button")], i = all.indexOf(document.activeElement), d = e.key === "ArrowDown" ? 1 : -1;
      all[(i + d + all.length) % all.length].focus();
    } else return;
    e.preventDefault(); e.stopPropagation();
  }, true);

  // YouTube Music fills the sidebar late, and again after a playlist is made, renamed or deleted
  let libItems = null;
  const libWatch = new MutationObserver(arrange);
  function mountLib() {
    const items = section()?.querySelector(":scope > #items");
    if (items && items !== libItems) { libWatch.disconnect(); libWatch.observe(items, { childList: true }); libItems = items; }
    arrange();
  }
  document.addEventListener("click", e => { if (e.target instanceof Element && e.target.closest("#guide-button")) { sortMenu(false); setTimeout(arrange, 50); } }, true);
  dress.push(mountLib); setInterval(mountLib, 1500);

  /* ---------- 14. drag the gap beside the sidebar ----------
     The same as Allegro's: drag the black gap between the sidebar and the page left to fold the
     sidebar, right to open it, or double-click it. The state follows the mouse for the whole drag. It
     presses YouTube Music's own menu button, so the usual slide plays and YouTube Music stays in step. */
  const edgeCss = document.createElement("style");
  edgeCss.textContent = `
    #ml-side-edge { position: fixed; z-index: 4; top: 64px; bottom: 0; left: calc(var(--al-side) - 6px); width: 12px; cursor: col-resize; touch-action: none; transition: left .4s cubic-bezier(.32, .72, 0, 1); }
    ytmusic-app:not(:has(ytmusic-app-layout:is([player-ui-state="INACTIVE"], [player-ui-state="MINIPLAYER"]))) #ml-side-edge { display: none; }
    html.ml-side-drag, html.ml-side-drag * { cursor: col-resize !important; -webkit-user-select: none !important; user-select: none !important; }`;
  /* While the page loads the two cards are YouTube Music's own 240px wide for a moment, 16px too far to the
     right, and then shrink to their place. Chrome could leave that first drawing standing in the gap as two
     faint strips. So nothing of the sidebar is drawn past its own width, and once its
     width has settled the page is drawn afresh. */
  edgeCss.textContent += "\n    tp-yt-app-drawer#guide #contentContainer, #guide-content { clip-path: inset(0); }";
  document.head.appendChild(edgeCss);
  let freshT = 0;
  const drawAfresh = () => {
    const app = document.querySelector("ytmusic-app"); if (!app) return;
    app.style.willChange = "opacity"; requestAnimationFrame(() => requestAnimationFrame(() => { app.style.willChange = ""; }));
  };
  addEventListener("transitionend", e => { if (e.propertyName === "width" && e.target.localName === "ytmusic-guide-section-renderer") { clearTimeout(freshT); freshT = setTimeout(drawAfresh, 80); } }, true);
  setTimeout(drawAfresh, 2000);
  const edge = document.createElement("div");
  edge.id = "ml-side-edge"; edge.title = "Drag or double-click to fold or open the sidebar";
  let drag = null, edgeBlur = 0;
  function foldSide() {
    const b = document.querySelector("#guide-button button"); if (!b) return;
    b.focus({ preventScroll: true }); b.click();   // the theme's slide runs while the button has the focus
    clearTimeout(edgeBlur); edgeBlur = setTimeout(() => { if (document.activeElement === b) b.blur(); }, 500);
  }
  edge.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    e.preventDefault(); edge.setPointerCapture(e.pointerId);
    const gap = Math.min(16, Math.max(8, innerWidth * .0084));   // --al-gap
    drag = { mid: (64 + gap * 1.5 + 240) / 2, folded: folded() };   // half way between the two widths
    root.classList.add("ml-side-drag");
  });
  edge.addEventListener("pointermove", e => {
    if (!drag) return;
    // 12px of slack, so it doesn't flicker at the middle
    if (drag.folded ? e.clientX > drag.mid + 12 : e.clientX < drag.mid - 12) { drag.folded = !drag.folded; foldSide(); }
  });
  for (const ev of ["pointerup", "pointercancel"]) edge.addEventListener(ev, () => { drag = null; root.classList.remove("ml-side-drag"); });
  edge.addEventListener("dblclick", foldSide);
  const mountEdge = () => { const app = document.querySelector("ytmusic-app"); if (app && edge.parentNode !== app) app.append(edge); };
  mountEdge();
  setInterval(mountEdge, 1500);

  /* ---------- 15. back arrow ----------
     Allegro's: top left of the page card, level with the search box, its drawn edge in line with the page
     below. It goes to the page you were on before, passing over the playback page, and shows only when
     there is one. */
  const backCss = document.createElement("style");
  backCss.textContent = `
    #ml-back { position: fixed; z-index: 6; top: 26px; left: calc(var(--al-side) + var(--al-gap) / 2 + 24px - 12.5px); width: 34px; height: 34px; padding: 7px; border: 0; border-radius: 50%;
      background: none; color: #f1f1f2; cursor: pointer; opacity: 0; visibility: hidden; transition: left .4s cubic-bezier(.32, .72, 0, 1), background-color .22s ease-out, opacity .18s ease-out, visibility 0s .18s; }
    #ml-back.on { opacity: 1; visibility: visible; transition: left .4s cubic-bezier(.32, .72, 0, 1), background-color .22s ease-out, opacity .18s ease-out; }
    #ml-back:hover { background: rgba(255, 255, 255, .07); }
    #ml-back:focus-visible { outline: 2px solid #f1f1f2; }
    #ml-back svg { display: block; width: 20px; height: 20px; filter: drop-shadow(0 1px 3px rgba(0, 0, 0, .45)); transition: transform .22s cubic-bezier(.2, .8, .2, 1); }
    #ml-back:hover svg { transform: scale(1.1); }
    ytmusic-app:not(:has(ytmusic-app-layout:is([player-ui-state="INACTIVE"], [player-ui-state="MINIPLAYER"]))) #ml-back { display: none; }`;
  document.head.appendChild(backCss);
  const back = document.createElement("button");
  back.id = "ml-back"; back.type = "button"; back.title = "Back"; back.setAttribute("aria-label", "Back");
  back.innerHTML = html('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 5-7 7 7 7"/></svg>');
  const nav = window.navigation;
  function pageBefore() {
    const now = nav?.currentEntry; if (!now) return null;
    return nav.entries().slice(0, now.index).reverse().find(e => e.url && e.url !== now.url && new URL(e.url).pathname !== "/watch") || null;
  }
  back.addEventListener("click", () => { const e = pageBefore(); if (e) nav.traverseTo(e.key); });
  function drawBack() {
    const app = document.querySelector("ytmusic-app"); if (app && back.parentNode !== app) app.append(back);
    back.classList.toggle("on", !!pageBefore());
  }
  nav?.addEventListener("currententrychange", drawBack);
  drawBack();
  setInterval(drawBack, 1500);

  /* ---------- 16. playlist header like the phone app ----------
     Under the title: the description, then one line with the owner's picture, name and who can see it
     ("Name • Unlisted"), and its views on their own line right under that.
     Tracks and length are under the last song, above Suggestions. A list without a view count (Liked
     Music) just leaves it out. Albums keep their own header. The words come from YouTube Music's own
     header data. */
  const plCss = document.createElement("style");
  plCss.textContent = `
    html ytmusic-responsive-header-renderer[ml-pl] :is(.subtitle-wrapper, .second-subtitle-container) { display: none !important; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer[ml-pl] > #header-description { order: -1 !important; margin-top: 12px !important; }
    html ytmusic-responsive-header-renderer[ml-pl] .facepile-container { display: flex !important; flex-wrap: nowrap !important; justify-content: center !important; min-width: 0 !important; max-width: 100% !important; margin-top: 12px !important; }
    html ytmusic-responsive-header-renderer[ml-pl] .facepile-container yt-avatar-stack-view-model { flex: 0 1 auto !important; min-width: 0 !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
    html ytmusic-responsive-header-renderer[ml-pl] .facepile-container .ytAvatarStackViewModelAvatars { flex: none !important; }
    html ytmusic-responsive-header-renderer[ml-pl] .facepile-container .ytAvatarStackViewModelAvatarStackText { min-width: 0 !important; margin: 0 !important; padding: 0 !important; font-size: 15px !important; font-weight: 700 !important; line-height: 22px !important; color: #f1f1f2 !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }
    #ml-pl-meta { flex: none; font: 400 15px/22px Roboto, "Noto Sans", sans-serif; color: #a2a2a8; white-space: pre; }
    #ml-pl-views { width: 100%; margin-top: 2px; display: flex; align-items: center; justify-content: center; gap: 6px; font: 400 15px/22px Roboto, "Noto Sans", sans-serif; color: #a2a2a8; white-space: nowrap; }
    #ml-pl-views[hidden] { display: none; }
    #ml-pl-views svg { flex: none; width: 18px; height: 12.3px; fill: currentColor; }
    #ml-pl-foot { box-sizing: border-box; padding: 28px 16px 12px; text-align: center; font: 400 15px/22px Roboto, "Noto Sans", sans-serif; color: #a2a2a8; }
    #ml-pl-foot[hidden] { display: none; }`;
  document.head.appendChild(plCss);
  const plMeta = document.createElement("span"); plMeta.id = "ml-pl-meta";
  const plViews = document.createElement("div"); plViews.id = "ml-pl-views";
  // YouTube's eye left of the number; the eye and the words are centred as one
  plViews.innerHTML = html('<svg viewBox="1 4 22 15" aria-hidden="true"><path d="M12 5.6c3.95 0 7.5 2.25 9.27 5.9-1.77 3.65-5.32 5.9-9.27 5.9s-7.5-2.25-9.27-5.9C4.5 7.85 8.05 5.6 12 5.6zM12 4C7 4 2.73 7.11 1 11.5 2.73 15.89 7 19 12 19s9.27-3.11 11-7.5C21.27 7.11 17 4 12 4zm0 4.6a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 0 1 0-5.8zM12 7a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z"/></svg><span></span>');
  const plFoot = document.createElement("div"); plFoot.id = "ml-pl-foot";
  const DOT = " • ";
  const partsOf = t => (t?.runs || []).map(r => r.text.trim()).filter(s => s && s !== "•");
  let plMade = "";
  function plHeader() {
    const page = document.querySelector("ytmusic-browse-response:not([hidden])");
    const head = page?.querySelector("ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer");
    if (!head) return;
    const shelf = page.querySelector("#secondary ytmusic-playlist-shelf-renderer");
    const row = head.querySelector(".facepile-container"), who = row?.querySelector("yt-avatar-stack-view-model");
    const isPl = !!(shelf && who && head.data?.facepile);
    head.toggleAttribute("ml-pl", isPl);
    if (!isPl) { plMeta.remove(); plViews.remove(); plFoot.remove(); return; }
    const facts = partsOf(head.data.secondSubtitle);
    const views = facts.find(s => /\bviews?\b/i.test(s)) || (facts.length > 2 ? facts[0] : "");      // views, tracks, length; the views can be missing
    // "Playlist" and the year go, as on the phone; "Auto playlist" and Private / Unlisted / Public stay
    const kind = partsOf(head.data.subtitle).filter(s => s !== "Playlist" && !/^\d{4}$/.test(s));
    if (plMeta.parentNode !== row) { row.append(plMeta); plMade = ""; }
    const made = kind.map(s => DOT + s).join("");
    if (made !== plMade) { plMade = made; plMeta.textContent = made; }
    if (row.nextElementSibling !== plViews) row.after(plViews);
    if (plViews.textContent !== views) plViews.lastChild.textContent = views;
    plViews.hidden = !views;
    if (plFoot.parentNode !== shelf) shelf.append(plFoot);
    const text = facts.filter(s => s !== views).join(DOT);
    if (plFoot.textContent !== text) plFoot.textContent = text;
    plFoot.hidden = !text || !!shelf.querySelector("ytmusic-continuation-item-renderer");   // more songs still to load
  }
  dress.push(plHeader); setInterval(plHeader, 200);

  /* ---------- 17. player bar: the song's ⋮ at the right end, open / close on the cover; "Search" ----------
     The ⋮ menu takes the arrow's place (its button ends 9.4px from the bar's edge, so
     the dots sit where the arrow did when it was 20px in). The arrow's job moves to the cover: under the
     mouse it dims and shows the open (or, on the playback page, close) arrows, sizes and timing from Allegro. The top search is shorter and just says "Search". */
  const barCss = document.createElement("style");
  barCss.textContent = `
    html ytmusic-player-bar #right-controls .toggle-player-page-button { visibility: hidden !important; pointer-events: none !important; }
    html ytmusic-player-bar .middle-controls-buttons > ytmusic-menu-renderer {
      position: absolute !important; right: 9.4px; top: calc(50% - 18px); left: auto !important; margin: 0 !important; width: 36px; height: 36px; z-index: 2;
    }
    /* the hidden arrow's empty place lies over the ⋮: let clicks through to it */
    html ytmusic-player-bar :is(#right-controls, .right-controls-buttons) { pointer-events: none !important; }
    html ytmusic-player-bar :is(#right-controls, .right-controls-buttons) > :not(.right-controls-buttons, .toggle-player-page-button) { pointer-events: auto; }
    html ytmusic-player-bar .middle-controls-buttons > ytmusic-menu-renderer button { color: var(--al-muted, #a2a2a8) !important; transition: color .22s ease-out; }
    html ytmusic-player-bar .middle-controls-buttons > ytmusic-menu-renderer button:hover { color: var(--al-ink, #f1f1f2) !important; }
    html ytmusic-player-bar[player-page-open] .middle-controls-buttons > ytmusic-menu-renderer button:not(:hover) { color: #d2d2d6 !important; }
    /* The heart takes the place of the thumbs: part 32 puts it there; disliking is still in the ⋮ */
    html ytmusic-player-bar .middle-controls-buttons > ytmusic-like-button-renderer { display: none !important; }
    /* in a narrow window YouTube Music drops these buttons; the heart and the ⋮ stay */
    @media (max-width: 1150px) {
      html ytmusic-player-bar .middle-controls .middle-controls-buttons { display: contents !important; }
    }
    /* a little more air between the song's name and its artist; the pair stays centred on the cover */
    html ytmusic-player-bar .middle-controls .content-info-wrapper > .byline-wrapper { margin-top: 3px !important; }
    ytmusic-player-bar .thumbnail-image-wrapper { cursor: pointer; }
    .ml-exp { position: absolute; inset: 0; display: grid; place-items: center; border-radius: inherit; background: rgba(0, 0, 0, .45); color: #fff; opacity: 0; transition: opacity .18s; }
    .ml-exp svg { grid-area: 1 / 1; width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, .4)); transition: opacity .2s, transform .25s; }
    .ml-exp svg:last-child, ytmusic-player-bar[player-page-open] .ml-exp svg:first-child { opacity: 0; transform: scale(.7); }
    ytmusic-player-bar[player-page-open] .ml-exp svg:last-child { opacity: 1; transform: none; }
    .thumbnail-image-wrapper:hover > .ml-exp { opacity: 1; }
    /* no (hover: none) rule here: some touch-screen laptops say they can't hover, mouse or not */
    @media (prefers-reduced-motion: reduce) { .ml-exp, .ml-exp svg { transition: none; } }
    html ytmusic-nav-bar .center-content { flex: 0 0 220px !important; width: 220px !important; max-width: 220px !important; }
    /* YouTube Music's "Start playback" bubble: red, no sharp corners, the words centred in the box
       without counting the pointer, and a bit lower. Only the plain one-line bubble, not hints with more text or buttons. */
    html yt-bubble-hint-renderer:has(#details-text[hidden]) { background: #f03 !important; border-radius: 16px !important; max-height: none !important; translate: 0 8px; }
    html yt-bubble-hint-renderer:has(#details-text[hidden]) #content { padding: 12px 16px !important; text-align: center; white-space: nowrap; }
    html yt-bubble-hint-renderer:has(#details-text[hidden]) #text { margin: 0 !important; }
    html yt-bubble-hint-renderer:has(#details-text[hidden])::before {
      top: calc(100% - 1px) !important; bottom: auto !important; left: calc(50% - 20px) !important; width: 40px !important; height: 14px !important; border: 0 !important; background: #f03;
      clip-path: path("M0 0H40V1C32 1 29 3 26 7L22.5 11.6Q20 14.6 17.5 11.6L14 7C11 3 8 1 0 1Z");
    }
    /* the suggestions keep their width, so their words aren't cut */
    html ytmusic-search-box #suggestion-list { left: auto !important; right: 0 !important; width: 280px !important; }`;
  document.head.appendChild(barCss);
  const expand = document.createElement("span"); expand.className = "ml-exp"; expand.setAttribute("aria-hidden", "true");
  expand.innerHTML = html(`<svg viewBox="0 0 24 24"><path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/></svg><svg viewBox="0 0 24 24"><path d="M14 4v6h6M10 20v-6H4M20 4l-6 6M4 20l6-6"/></svg>`);
  const barAndSearch = () => {
    const cover = document.querySelector("ytmusic-player-bar .middle-controls .thumbnail-image-wrapper");
    if (cover && expand.parentNode !== cover) cover.appendChild(expand);
    const box = document.querySelector("ytmusic-search-box input");
    if (box && box.placeholder !== "Search") box.placeholder = "Search";
  };
  dress.push(barAndSearch); setInterval(barAndSearch, 200);

  /* ---------- 18. comments on playlists, albums, EPs and singles ----------
     The website leaves these comments out; the phone app has them. Whether they are open, and the
     comments themselves, are asked for the way the phone app does it, without your account (YouTube
     refuses the two together). So a private playlist counts as closed. Buttons:
       you can edit it:   Edit, Comment, More   (comments closed: Edit, More)
       you can't edit it: Save, Comment, More   (comments closed: Save, Share, More)
     Writing one goes through the website, as you. If every playlist suddenly counts as closed, YouTube
     has probably retired APP_VERSION: put in a newer version number of the iPhone app. */
  const APP_VERSION = "8.47.3";
  const cmCss = document.createElement("style");
  cmCss.textContent = `
    ytmusic-responsive-header-renderer #action-buttons > .ml-act { order: 2; width: 72px; padding: 0; border: 0; background: none; color: #fff; cursor: pointer; display: flex; flex-direction: column; align-items: center; }
    .ml-act[data-kind="wait"] { visibility: hidden; }
    .ml-act svg { box-sizing: border-box; width: 40px; height: 40px; margin-bottom: -2px; padding: 10px; border-radius: 50%; transition: background-color .2s; }
    .ml-act:hover svg { background: rgba(255, 255, 255, .1); }
    .ml-act span { font: 700 13px/15px Roboto, "Noto Sans", sans-serif; }
    .ml-act:focus-visible { outline: 2px solid #f1f1f2; border-radius: 12px; }
    #ml-cm { position: fixed; z-index: 5; box-sizing: border-box; display: flex; flex-direction: column; border-radius: 16px; background: #1b1b1e; color: #fff; overflow: hidden;
      font: 400 14px/1.45 Roboto, "Noto Sans", sans-serif; box-shadow: 0 16px 48px rgba(0, 0, 0, .5); opacity: 0; visibility: hidden; translate: 0 12px; transition: opacity .18s ease-out, translate .25s cubic-bezier(.2, .8, .2, 1), visibility 0s .18s; }
    #ml-cm.on { opacity: 1; visibility: visible; translate: 0 0; transition: opacity .18s ease-out, translate .25s cubic-bezier(.2, .8, .2, 1); }
    #ml-cm header { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 16px 16px 12px 24px; font-size: 18px; font-weight: 700; }
    #ml-cm button { font: 600 13px/18px Roboto, "Noto Sans", sans-serif; color: rgba(255, 255, 255, .7); background: none; border: 0; padding: 8px 0; cursor: pointer; }
    #ml-cm button:hover { color: #fff; }
    #ml-cm button:focus-visible { outline: 2px solid #f1f1f2; border-radius: 6px; }
    #ml-cm header button { width: 36px; height: 36px; padding: 8px; border-radius: 50%; }
    #ml-cm header button:hover { background: rgba(255, 255, 255, .08); }
    #ml-cm header svg { display: block; width: 20px; height: 20px; }
    #ml-cm form { flex: none; margin: 0 24px 12px; }
    #ml-cm textarea { display: block; box-sizing: border-box; width: 100%; height: 48px; max-height: 160px; padding: 13px 14px; resize: none; border: 0; outline: 0; border-radius: 12px; background: rgba(255, 255, 255, .08); color: #fff; font: inherit; scrollbar-width: none; }
    #ml-cm textarea::placeholder { color: rgba(255, 255, 255, .5); }
    #ml-cm textarea:focus { background: rgba(255, 255, 255, .12); }
    #ml-cm .send { display: none; align-items: center; justify-content: flex-end; gap: 16px; margin-top: 10px; }
    #ml-cm form.on .send { display: flex; }
    #ml-cm .send i { flex: 1; font-style: normal; color: rgba(255, 255, 255, .7); }
    #ml-cm .send [type="submit"] { padding: 8px 18px; border-radius: 99px; background: #fff; color: #111; font-weight: 700; }
    #ml-cm .send [type="submit"]:disabled { opacity: .45; cursor: default; }
    #ml-cm .list { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 24px 32px; scrollbar-width: none; -webkit-mask-image: linear-gradient(transparent, #000 12px, #000 calc(100% - 32px), transparent); mask-image: linear-gradient(transparent, #000 12px, #000 calc(100% - 32px), transparent); }
    #ml-cm .list::-webkit-scrollbar { display: none; }
    #ml-cm .note { padding: 40px 0; text-align: center; color: rgba(255, 255, 255, .6); }
    #ml-cm .c { display: flex; gap: 14px; padding: 14px 0; }
    #ml-cm .c .c { padding: 10px 0; }
    #ml-cm .c > img { flex: none; width: 40px; height: 40px; border-radius: 50%; object-fit: cover; }
    #ml-cm .c .c > img { width: 28px; height: 28px; }
    #ml-cm .c > div { flex: 1; min-width: 0; }
    #ml-cm .by { font-size: 13px; font-weight: 700; color: rgba(255, 255, 255, .65); }
    #ml-cm .by small { font-size: 12px; font-weight: 400; margin-left: 8px; color: rgba(255, 255, 255, .5); }
    #ml-cm .say { margin-top: 3px; white-space: pre-wrap; overflow-wrap: anywhere; }
    #ml-cm .likes { display: flex; align-items: center; gap: 6px; margin-top: 6px; font-size: 12px; color: rgba(255, 255, 255, .6); }
    #ml-cm .likes svg { width: 15px; height: 15px; }
    #ml-cm [hidden] { display: none !important; }`;
  document.head.appendChild(cmCss);

  const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const CM_ICON = icon('<path d="M4.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H12L7.5 21v-3.5h-3A1.5 1.5 0 0 1 3 16V6a1.5 1.5 0 0 1 1.5-1.5ZM7.5 9h9M7.5 13h6"/>');
  const SHARE_ICON = icon('<path d="M13.5 5.5 20.5 12l-7 6.5V14.5C8.5 14.5 5.5 16 3.5 19c.5-5 3.5-9 10-9.5Z"/>');
  const LIKE_ICON = icon('<path d="M7 11v9H4v-9h3Zm0 0 4-7.5c1.5 0 2.5 1 2.5 2.5L13 9.5h5.5a2 2 0 0 1 2 2.4l-1.3 6.5a2 2 0 0 1-2 1.6H7"/>');
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

  async function askApp(body) {
    const c = window.ytcfg?.get("INNERTUBE_CONTEXT")?.client || {};
    const client = { clientName: "IOS_MUSIC", clientVersion: APP_VERSION, osName: "iOS", osVersion: "18.1", platform: "MOBILE", deviceModel: "iPhone16,2", hl: c.hl || "en", gl: c.gl || "US" };
    const r = await fetch("/youtubei/v1/browse?prettyPrint=false", { method: "POST", credentials: "omit", headers: { "content-type": "application/json" }, body: JSON.stringify({ context: { client }, ...body }) });
    if (r.status === 404 || r.status === 403) return null;   // private
    if (!r.ok) throw new Error("comments: " + r.status);
    return r.json();
  }

  // playlist id -> { state: "wait" | "open" | "closed", token, at }
  const cmKnown = new Map();
  async function learn(id) {
    const e = { state: "wait", at: Date.now() };
    cmKnown.set(id, e);
    try {
      // an album's comments hang on the album itself, not on its list of songs
      let from = "VL" + id;
      if (id.startsWith("OLAK5uy_")) {
        const r = await document.querySelector("ytmusic-app").networkManager.fetch("/navigation/resolve_url", { url: location.origin + "/playlist?list=" + id });
        from = r?.endpoint?.browseEndpoint?.browseId || from;
      }
      const j = await askApp({ browseId: from });
      const panel = (j?.panels || []).map(p => JSON.stringify(p)).find(s => s.includes('"engagement-panel-comments-section"'));
      e.token = panel?.match(/"continuation":"([^"]+)"/)?.[1];
      e.state = e.token ? "open" : "closed";
    } catch { e.state = "closed"; e.failed = true; }
    drawActions();
  }

  const act = mk("button", "ml-act"); act.type = "button";
  let actShare = null, actId = "";
  act.addEventListener("click", () => {
    if (act.dataset.kind === "comment") return cmBox.classList.contains("on") ? closeCm() : openCm(actId);
    const menu = act.nextElementSibling;   // the same request the ⋮ menu's own Share sends
    if (act.dataset.kind === "share" && actShare && menu) menu.dispatchEvent(new CustomEvent("yt-action", { bubbles: true, composed: true, detail: { actionName: "yt-service-request", optionalAction: false, args: [menu, actShare], returnValue: [] } }));
  });
  let actData = null, actText = "";
  function drawActions() {
    const head = document.querySelector("ytmusic-browse-response:not([hidden]) ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer");
    const row = head?.querySelector("#action-buttons"), menu = row?.querySelector(":scope > ytmusic-menu-renderer");
    const id = location.pathname === "/playlist" ? new URLSearchParams(location.search).get("list") : null;
    if (actId && id !== actId) closeCm();
    if (!menu || !id || !head.data) { act.remove(); return; }
    if (head.data !== actData) { actData = head.data; actText = JSON.stringify(head.data); }
    if (!actText.includes(id)) return;   // the page is still changing
    actId = id;
    const edit = !!row.querySelector(':scope > yt-button-renderer button[aria-label^="Edit"]');
    const save = !!row.querySelector(':scope > ytmusic-toggle-button-renderer button[aria-label*="library" i]');
    actShare = (head.data.buttons || []).flatMap(b => b.menuRenderer?.items || []).map(i => i.menuNavigationItemRenderer?.navigationEndpoint).find(e => e?.shareEntityEndpoint) || null;
    let e = cmKnown.get(id);
    if (!edit && !save) { act.remove(); return; }   // Liked Music and the like
    if (!e || e.state !== "wait" && Date.now() - e.at > (e.failed ? 6e4 : 6e5)) {   // asked again now and then
      learn(id);
      if (e) Object.assign(cmKnown.get(id), { state: e.state, token: e.token });   // the row stays as it was meanwhile
      e = cmKnown.get(id);
    }
    const kind = e.state === "wait" ? "wait" : e.state === "open" ? "comment" : !edit && actShare ? "share" : "";
    if (!kind) { act.remove(); return; }
    if (act.dataset.kind !== kind) {
      act.dataset.kind = kind;
      act.innerHTML = html(kind === "share" ? SHARE_ICON + "<span>Share</span>" : CM_ICON + "<span>Comment</span>");
      act.setAttribute("aria-label", kind === "share" ? "Share" : "Comments");
    }
    if (menu.previousElementSibling !== act) menu.before(act);
  }

  /* the comments, over the song list */
  const cmBox = mk("section"); cmBox.id = "ml-cm"; cmBox.setAttribute("aria-label", "Comments");
  cmBox.innerHTML = html(`<header>Comments<button type="button" aria-label="Close comments">${icon('<path d="M5 5l14 14M19 5 5 19"/>')}</button></header>
    <form><textarea placeholder="Add a comment..." aria-label="Add a comment"></textarea><div class="send"><i role="status"></i><button type="button">Cancel</button><button type="submit">Comment</button></div></form><div class="list"></div>`);
  const cmList = cmBox.querySelector(".list"), cmForm = cmBox.querySelector("form"), cmText = cmBox.querySelector("textarea");
  const cmSay = cmBox.querySelector(".send i"), cmSend = cmBox.querySelector('[type="submit"]');
  let cmFor = "", cmParams = "", cmTurn = 0;

  function readComments(j) {
    const muts = (j?.frameworkUpdates?.entityBatchUpdate?.mutations || []).map(m => m.payload || {});
    const doors = muts.map(p => p.commentSurfaceEntityPayload).filter(Boolean);
    const inKey = (key, id) => { try { return atob(decodeURIComponent(key).replace(/-/g, "+").replace(/_/g, "/")).includes(id); } catch { return false; } };
    const list = muts.map(p => p.commentEntityPayload).filter(c => c?.properties?.commentId).map(c => ({
      id: c.properties.commentId, text: c.properties.content?.content || "", when: c.properties.publishedTime || "",
      name: c.author?.displayName || c.properties.authorButtonA11y || "", face: c.author?.avatarThumbnailUrl || "",
      likes: (c.toolbar?.likeCountNotliked || "").trim(), replies: (c.toolbar?.replyCount || "").trim(),
      door: doors.find(d => inKey(d.key, c.properties.commentId))?.commentClickCommand?.innertubeCommand?.showEngagementPanelEndpoint?.engagementPanelExtras?.commentRepliesEngagementPanelExtras
    }));
    const page = JSON.stringify([j?.contents, j?.continuationContents]);
    return { list, more: page.match(/"nextContinuationData":\{"continuation":"([^"]+)"/)?.[1] || "", params: muts.map(p => p.commentComposerControlsEntityPayload?.createCommentParams).find(Boolean) || "" };
  }

  function drawComment(c) {
    const el = mk("div", "c"), img = mk("img"), body = mk("div"), by = mk("div", "by", c.name);
    img.alt = ""; if (c.face) img.src = c.face;
    by.append(mk("small", "", c.when));
    body.append(by, mk("div", "say", c.text));
    if (c.likes && c.likes !== "0") { const l = mk("div", "likes"); l.innerHTML = html(LIKE_ICON); l.append(c.likes); l.title = "Likes"; body.append(l); }
    if (c.replies && c.door?.commentFeedId) {
      const label = c.replies === "1" ? "1 reply" : c.replies + " replies";
      const b = mk("button", "", label), box = mk("div"); b.type = "button"; box.hidden = true; let got = false;
      b.setAttribute("aria-expanded", "false");
      b.addEventListener("click", async () => {
        if (box.hidden && !got) {
          b.disabled = true; b.textContent = "Loading...";
          try { await addPage(box, { browseId: c.door.commentFeedId, params: c.door.params }, c.id); got = true; }
          catch { b.textContent = "Couldn't load the replies. Try again"; return; }
          finally { b.disabled = false; }
        }
        box.hidden = !box.hidden;
        b.textContent = box.hidden ? label : "Hide replies";
        b.setAttribute("aria-expanded", String(!box.hidden));
      });
      body.append(b, box);
    }
    el.append(img, body);
    return el;
  }

  // adds one page of comments to a box, and a "Show more" button when there are others
  async function addPage(box, ask, skip) {
    const turn = cmTurn, page = readComments(await askApp(ask));
    if (turn !== cmTurn) return page;
    for (const c of page.list) if (c.id !== skip) box.append(drawComment(c));
    if (page.more) {
      const b = mk("button", "", "Show more"); b.type = "button"; box.append(b);
      b.addEventListener("click", async () => {
        b.disabled = true; b.textContent = "Loading...";
        try { await addPage(box, { continuation: page.more }, skip); b.remove(); }
        catch { b.disabled = false; b.textContent = "Couldn't load more. Try again"; }
      });
    }
    return page;
  }

  function placeCm() {
    const page = document.querySelector("ytmusic-browse-response:not([hidden])"), card = document.querySelector("#ml-pl-bg");
    const songs = page?.querySelector("#secondary"), head = page?.querySelector("#primary ytmusic-responsive-header-renderer");
    if (!songs || !card || !head) return;
    const s = songs.getBoundingClientRect(), c = card.getBoundingClientRect(), h = head.getBoundingClientRect();   // level with the cover and the buttons
    cmBox.style.cssText = `left:${Math.round(s.left)}px;top:${Math.round(h.top)}px;width:${Math.round(c.right - 48 - s.left)}px;height:${Math.round(h.height)}px`;
  }
  async function openCm(id) {
    const app = document.querySelector("ytmusic-app"); if (cmBox.parentNode !== app) app.append(cmBox);
    placeCm(); cmBox.classList.add("on");
    if (cmFor === id) return;
    cmFor = id; cmParams = ""; const turn = ++cmTurn;
    resetForm(); cmForm.hidden = true;
    const note = mk("div", "note", "Loading..."); cmList.replaceChildren(note); cmList.scrollTop = 0;
    try {
      const page = await addPage(cmList, { continuation: cmKnown.get(id).token });
      if (turn !== cmTurn) return;
      cmParams = page.params; cmForm.hidden = !cmParams || !window.ytcfg?.get("LOGGED_IN");
      if (page.list.length) note.remove(); else note.textContent = "No comments yet";
    } catch { if (turn === cmTurn) { note.textContent = "Couldn't load the comments. Close this and try again."; cmFor = ""; } }
  }
  function closeCm() { cmBox.classList.remove("on"); }
  function resetForm() { cmText.value = ""; cmText.style.height = ""; cmSay.textContent = ""; cmForm.classList.remove("on"); cmSend.disabled = true; }

  cmBox.querySelector("header button").addEventListener("click", () => { closeCm(); act.focus({ preventScroll: true }); });
  cmBox.querySelector(".send [type=button]").addEventListener("click", resetForm);
  cmText.addEventListener("focus", () => cmForm.classList.add("on"));
  cmText.addEventListener("input", () => { cmSend.disabled = !cmText.value.trim(); cmText.style.height = "48px"; cmText.style.height = Math.min(160, cmText.scrollHeight) + "px"; });
  // YouTube Music's own keys (space, arrows, letters) must not fire while you write
  for (const ev of ["keydown", "keyup", "keypress"]) cmBox.addEventListener(ev, e => { if (ev === "keydown" && e.key === "Escape") closeCm(); e.stopPropagation(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeCm(); });
  cmForm.addEventListener("submit", async e => {
    e.preventDefault();
    const text = cmText.value.trim(), turn = cmTurn; if (!text || !cmParams || cmSend.disabled) return;
    cmSend.disabled = true; cmSay.textContent = "Posting...";
    try {
      const r = await document.querySelector("ytmusic-app").networkManager.fetch("/comment/create_comment", { createCommentParams: cmParams, commentText: text });
      if (r?.actionResult?.status !== "STATUS_SUCCEEDED") throw new Error("not posted");
      if (turn !== cmTurn) return;
      resetForm(); cmList.querySelector(":scope > .note")?.remove();
      cmList.prepend(drawComment({ name: "You", when: "just now", text, face: document.querySelector("ytmusic-settings-button img")?.src || "" }));
      cmList.scrollTop = 0;
    } catch { if (turn === cmTurn) { cmSay.textContent = "YouTube didn't accept it. Your text is still here."; cmSend.disabled = false; } }
  });
  addEventListener("resize", () => { if (cmBox.classList.contains("on")) placeCm(); });
  dress.push(drawActions); setInterval(() => { drawActions(); if (cmBox.classList.contains("on")) placeCm(); }, 300);

  /* ---------- 19. player bar: streaming quality and the queue ----------
     Right side of the bar: speed, volume, streaming quality, queue, ⋮. The quality button
     says what is playing right now: Normal or Low, or a video's height. Its popup has YouTube Music's
     own Audio quality setting for songs, and the video qualities (part 4) for videos.
     The queue opens as a card under the search bar, with the motion of Allegro's. What is in
     it is YouTube Music's real Up next list, borrowed from the playback page while the card is open,
     so it looks and works the same. On the playback page the button goes to Up next. */
  const qCss = document.createElement("style");
  qCss.textContent = `
    #ml-qual, #ml-queue-btn { flex: none; border: 0; padding: 0; cursor: pointer; pointer-events: auto; }
    #ml-queue-btn { width: 36px; height: 36px; margin: 0 4px; display: grid; place-items: center; background: none; color: var(--al-muted, #a2a2a8); transition: color .22s ease-out; }
    #ml-queue-btn svg { width: 22px; height: 22px; transition: transform .22s cubic-bezier(.2, .8, .2, 1); }
    ytmusic-player-bar[player-page-open] #ml-queue-btn { color: #d2d2d6; }
    #ml-queue-btn:is(:hover, .on) { color: var(--al-ink, #f1f1f2) !important; }
    #ml-queue-btn:hover svg { transform: scale(1.1); }
    #ml-qual { height: 30px; margin: 0 8px; padding: 0 14px; border-radius: 999px; background: rgba(255, 255, 255, .1); color: #fff; font: 700 13px/30px Roboto, sans-serif; white-space: nowrap; font-variant-numeric: tabular-nums; transition: background .22s ease-out; }
    #ml-qual:is(:hover, [aria-expanded="true"]) { background: rgba(255, 255, 255, .16); }
    #ml-qual[hidden] { display: none; }
    /* the playback speed: icon in line with the others, the number hangs under it */
    #ml-spd-btn { position: relative; flex: none; width: 36px; height: 36px; margin: 0 4px; padding: 0; border: 0; display: grid; place-items: center; background: none; color: var(--al-muted, #a2a2a8); cursor: pointer; pointer-events: auto; transition: color .22s ease-out; }
    #ml-spd-btn[hidden] { display: none; }
    ytmusic-player-bar[player-page-open] #ml-spd-btn { color: #d2d2d6; }
    #ml-spd-btn:is(:hover, .on, [aria-expanded="true"]) { color: var(--al-ink, #f1f1f2) !important; }
    #ml-spd-btn svg { width: 22px; height: 22px; transition: transform .22s cubic-bezier(.2, .8, .2, 1); }
    #ml-spd-btn:hover svg { transform: scale(1.1); }
    #ml-spd-btn span { position: absolute; top: 31px; left: 0; right: 0; text-align: center; font: 600 10px/12px Roboto, sans-serif; font-variant-numeric: tabular-nums; }
    /* the card : title row (no logo), big number, a red wave with its knob, Reset under it, two pitch buttons. The wave gets tighter as the song gets faster */
    /* 256px wide, no outline, YouTube Music's menu gray */
    #ml-spd { position: fixed; z-index: 103; box-sizing: border-box; width: 256px; background: #282828; color: #f1f1f1; border: 0; border-radius: 18px; box-shadow: 0 10px 30px rgba(0, 0, 0, .6); font-family: "YouTube Sans", Roboto, "Noto Sans", sans-serif;
      opacity: 0; visibility: hidden; pointer-events: none; transform: translateY(8px); transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .22s; }
    #ml-spd.open { opacity: 1; visibility: visible; pointer-events: auto; transform: none; transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s; }
    #ml-spd button { margin: 0; padding: 0; border: 0; background: none; color: #aaa; font: 500 12px/18px Roboto, "Noto Sans", sans-serif; cursor: pointer; transition: color .2s, background-color .2s, opacity .2s; }
    #ml-spd button:hover { color: #fff; }
    #ml-spd :is(button, input):focus-visible { outline: 2px solid #f1f1f1; outline-offset: 2px; }
    #ml-spd header { display: flex; align-items: center; height: 40px; padding: 0 6px 0 12px; border-bottom: 1px solid rgba(255, 255, 255, .12); }
    #ml-spd header b { flex: 1; font-size: 13px; font-weight: 600; line-height: 18px; white-space: nowrap; }
    #ml-spd .shut { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; color: #f1f1f1; }
    #ml-spd .shut svg { width: 18px; height: 18px; }
    #ml-spd .top { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px 0; }
    #ml-spd .top button { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: #3d3d3d; color: #f1f1f1; }
    #ml-spd .top button:hover { background: #4d4d4d; }
    #ml-spd .top button:disabled { opacity: .35; pointer-events: none; }
    #ml-spd .top svg { width: 18px; height: 18px; }
    #ml-spd output { text-align: center; font-size: 28px; font-weight: 700; line-height: 30px; font-variant-numeric: tabular-nums; }
    #ml-spd output small { margin-left: 3px; font-size: 17px; color: #aaa; }
    #ml-spd output em { display: block; font: 400 11px/14px Roboto, "Noto Sans", sans-serif; color: #aaa; }
    #ml-spd .wave { position: relative; height: 30px; margin: 6px 24px 0; }
    #ml-spd .wave svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; color: #6a6a6a; }
    #ml-spd .wave svg + svg { color: #f03; clip-path: inset(-10px calc(100% - var(--p)) -10px -10px); filter: drop-shadow(0 0 3px rgba(255, 0, 51, .45)); }
    #ml-spd .wave > i { position: absolute; left: var(--p); top: calc(var(--y) * .75); width: 15px; height: 15px; margin: -7.5px 0 0 -7.5px; box-sizing: border-box; border: 4px solid #f03; border-radius: 50%; background: #fff; pointer-events: none; }      /* the knob rides on the wave; its height is reckoned for a 40px wave, this one is 30 */
    #ml-spd .wave input { appearance: none; position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; background: none; cursor: pointer; }
    #ml-spd .wave input:focus-visible { outline: 0; }
    #ml-spd .wave input:focus-visible ~ i { outline: 2px solid #f1f1f1; outline-offset: 2px; }
    #ml-spd .wave input::-webkit-slider-runnable-track { height: 30px; background: none; }
    #ml-spd .wave input::-webkit-slider-thumb { appearance: none; width: 1px; height: 30px; border: 0; background: none; box-shadow: none; }      /* the knob above is the one you see */
    #ml-spd .back { position: relative; height: 24px; margin: 2px 24px 8px; }      /* only Reset, under the wave's 1x spot, no numbers */
    #ml-spd .reset { position: absolute; left: 40%; top: 0; height: 24px; padding: 6px 8px 0; border-radius: 8px; transform: translateX(-50%); font-size: 11px; }
    #ml-spd .reset::before { content: ""; position: absolute; left: 50%; top: 0; width: 2px; height: 6px; margin-left: -1px; border-radius: 1px; background: currentColor; }
    #ml-spd .reset:disabled { opacity: .6; pointer-events: none; }
    #ml-spd .key { position: relative; display: grid; grid-template-columns: 1fr 1fr; margin: 0 12px 12px; border-radius: 8px; background: #3d3d3d; }      /* 8px, the corner of the chips, New playlist and the menu rows */
    #ml-spd .key::before { content: ""; position: absolute; inset: 0 50% 0 0; border-radius: 8px; background: #f1f1f1; transition: transform .3s cubic-bezier(.3, .9, .3, 1); }      /* the white pill slides from one to the other */
    #ml-spd .key.shift::before { transform: translateX(100%); }
    @media (prefers-reduced-motion: reduce) { #ml-spd .key::before { transition: none; } }
    #ml-spd .key button { position: relative; height: 30px; border-radius: 8px; }
    #ml-spd .key button[aria-checked="true"] { color: #0f0f0f; }
    /* the volume: number on top, a round knob on a slim track. The playback speed card's gray, the bar's own font */
    ytmusic-player-bar #volume-slider { display: none !important; }
    #ml-vol { position: fixed; z-index: 103; box-sizing: border-box; width: 38px; height: 118px; padding: 10px 0 15px; display: flex; flex-direction: column; align-items: center; background: #282828; color: #f1f1f1; border-radius: 8px; box-shadow: 0 10px 30px rgba(0, 0, 0, .6); font-family: Roboto, "Noto Sans", sans-serif;
      cursor: pointer; touch-action: none; user-select: none; opacity: 0; visibility: hidden; pointer-events: none; transform: translateY(8px); transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .22s; }
    #ml-vol.open { opacity: 1; visibility: visible; pointer-events: auto; transform: none; transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s; }
    #ml-vol::after { content: ""; position: absolute; top: 100%; left: 0; right: 0; height: 12px; }      /* the way from the button to the card */
    #ml-vol b { font-size: 10.5px; font-weight: 700; line-height: 12px; font-variant-numeric: tabular-nums; }
    #ml-vol .track { position: relative; flex: 1; width: 4px; margin: 12px 0 0; border-radius: 2px; background: #4d4d4d; }
    #ml-vol .track > i { position: absolute; inset: auto 0 0; height: var(--v); border-radius: 2px; background: #a0a0a0; transition: height .16s ease-out; }
    #ml-vol .track > i::before { content: ""; position: absolute; top: -6px; left: 50%; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: #f1f1f1; box-shadow: 0 1px 3px rgba(0, 0, 0, .45); }
    #ml-vol.drag .track > i { transition: none; }      /* the knob stays on the mouse */
    @media (prefers-reduced-motion: reduce) { #ml-vol .track > i { transition: none; } }
    /* on videos YouTube Music adds a captions button: it goes between the volume and the quality */
    .right-controls-buttons > #ml-qual { order: 1; }
    .right-controls-buttons > #ml-queue-btn { order: 2; }
    ytmusic-player-bar .right-controls-buttons > .toggle-player-page-button { order: 3; }
    :is(#ml-qual, #ml-queue-btn):focus-visible { outline: 2px solid #f1f1f2; outline-offset: 2px; border-radius: 999px; }

    #ml-qual-pop, #ml-queue { position: fixed; z-index: 101; box-sizing: border-box; background: #1f1f22; color: #f1f1f2; border-radius: 14px; font-family: Roboto, "Noto Sans", sans-serif;
      box-shadow: 0 0 0 1px rgba(255, 255, 255, .06), 0 20px 50px -16px rgba(0, 0, 0, .7), 0 2px 8px rgba(0, 0, 0, .2); opacity: 0; visibility: hidden; pointer-events: none; }
    #ml-qual-pop { z-index: 102; width: 260px; padding: 16px 16px 12px; transform: translateY(8px); transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .22s; }
    #ml-qual-pop.open { opacity: 1; visibility: visible; pointer-events: auto; transform: none; transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s; }
    #ml-qual-pop h4 { margin: 0 0 8px; font: 700 15px/20px Roboto, sans-serif; }
    #ml-qual-pop button { display: grid; grid-template-columns: 18px minmax(0, 1fr); align-items: center; gap: 10px; width: calc(100% + 16px); margin: 0 -8px; padding: 8px; border: 0; border-radius: 10px; background: none; color: inherit; text-align: left; cursor: pointer; }
    #ml-qual-pop button:hover { background: rgba(255, 255, 255, .07); }
    #ml-qual-pop i { box-sizing: border-box; width: 16px; height: 16px; border-radius: 50%; border: 2px solid #6b6b70; display: grid; place-items: center; }
    #ml-qual-pop [aria-checked="true"] i { border-color: #f1f1f2; }
    #ml-qual-pop [aria-checked="true"] i::after { content: ""; width: 8px; height: 8px; border-radius: 50%; background: #f1f1f2; }
    #ml-qual-pop b { display: block; font: 600 13px/18px Roboto, sans-serif; }
    #ml-qual-pop small { display: block; font: 400 11.5px/16px Roboto, sans-serif; color: #a2a2a8; }
    #ml-qual-pop p { margin: 8px 0 4px; font: 400 12px/17px Roboto, sans-serif; color: #a2a2a8; }

    #ml-queue { display: flex; flex-direction: column; overflow: hidden; transform: translateY(28px) scale(.98); transform-origin: 80% 100%; transition: opacity .2s ease, transform .26s cubic-bezier(.4, 0, .2, 1), visibility 0s linear .26s; }
    #ml-queue.open { opacity: 1; visibility: visible; pointer-events: auto; transform: none; transition: opacity .22s ease, transform .38s cubic-bezier(.2, .9, .25, 1.08), visibility 0s; }
    #ml-queue > .list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 10px 4px 12px 12px; scrollbar-gutter: stable; margin: 18px 0;   /* the scrolling list stops 18px short of the card's top and bottom, so no song runs into those edges */
      mask: linear-gradient(transparent, #000 var(--mlq-t), #000 calc(100% - var(--mlq-b)), transparent); animation: mlq-fade linear both; animation-timeline: scroll(self); }
    /* soft ends, except at an end that is reached */
    @property --mlq-t { syntax: '<length>'; inherits: false; initial-value: 0px; }
    @property --mlq-b { syntax: '<length>'; inherits: false; initial-value: 0px; }
    @keyframes mlq-fade { 0% { --mlq-t: 0px; --mlq-b: 20px; } 1%, 99% { --mlq-t: 20px; --mlq-b: 20px; } 100% { --mlq-t: 20px; --mlq-b: 0px; } }
    #ml-queue > .list::-webkit-scrollbar { width: 8px; background: transparent; }
    #ml-queue > .list::-webkit-scrollbar-track { background: transparent; margin: 12px 0; }
    #ml-queue > .list::-webkit-scrollbar-button { display: none; }
    #ml-queue > .list::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, .22); border: 2px solid transparent; background-clip: padding-box; border-radius: 999px; min-height: 40px; }
    #ml-queue > .list > div { display: block !important; }
    #ml-queue > .list > p { margin: 12px 8px; color: #a2a2a8; font: 400 13px/18px Roboto, sans-serif; }
    #ml-queue > .list > div + p { display: none; }
    /* the theme's look for the Up next list, for the card too */
    #ml-queue ytmusic-queue-header-renderer { display: flex !important; align-items: center; gap: 12px; height: auto !important; min-height: 0 !important; margin: 6px 0 4px !important; padding: 4px 8px !important; border: 0 !important; background: transparent !important; }
    #ml-queue ytmusic-queue-header-renderer .container-name { display: flex !important; flex-direction: row !important; align-items: baseline; gap: 5px; min-width: 0; flex: 1 1 auto; }
    #ml-queue ytmusic-queue-header-renderer .title { font: 700 13px Roboto, sans-serif !important; color: #fff !important; flex: none; margin: 0 !important; }
    #ml-queue ytmusic-queue-header-renderer .title::after { content: ":"; }
    #ml-queue ytmusic-queue-header-renderer .subtitle { font: 700 13px Roboto, sans-serif !important; color: #fff !important; margin: 0 !important; text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 4px; min-width: 0; }
    #ml-queue ytmusic-queue-header-renderer #buttons { flex: none; margin: 0 !important; }
    #ml-queue ytmusic-queue-header-renderer #buttons ytmusic-chip-cloud-chip-renderer { margin: 0 !important; }
    #ml-queue ytmusic-queue-header-renderer #buttons a { height: 26px !important; padding: 0 10px !important; border-radius: 9px !important; background: rgba(255, 255, 255, .1) !important; border: 0 !important; font: 600 12px Roboto, sans-serif !important; color: rgba(255, 255, 255, .85) !important; gap: 6px; transition: background-color .2s; }
    #ml-queue ytmusic-queue-header-renderer #buttons a:hover { background: rgba(255, 255, 255, .18) !important; color: #fff !important; }
    #ml-queue ytmusic-queue-header-renderer #buttons yt-icon { width: 18px !important; height: 18px !important; margin: 0 !important; }
    #ml-queue div.autoplay.ytmusic-tab-renderer { min-height: 0 !important; height: auto !important; margin: 0 0 6px !important; padding: 6px 8px !important; border: 0 !important; background: transparent !important; align-items: center !important; }
    #ml-queue div.autoplay.ytmusic-tab-renderer .title { font: 500 12.5px Roboto, sans-serif !important; color: rgba(255, 255, 255, .62) !important; margin: 0 !important; }
    #ml-queue div.autoplay.ytmusic-tab-renderer .subtitle { display: none !important; }
    #ml-queue div.autoplay.ytmusic-tab-renderer tp-yt-paper-toggle-button { transform: scale(.8); transform-origin: right center; }
    #ml-queue ytmusic-player-queue-item { height: 56px !important; min-height: 0 !important; padding: 0 8px !important; margin: 0 !important; border: 0 !important; border-radius: 6px; background: transparent !important; transition: background-color .2s, opacity .2s; }
    #ml-queue ytmusic-player-queue-item:hover { background: rgba(255, 255, 255, .08) !important; }
    #ml-queue ytmusic-player-queue-item[selected] { background: transparent !important; }
    #ml-queue ytmusic-player-queue-item[selected]:hover { background: rgba(255, 255, 255, .08) !important; }
    #ml-queue ytmusic-player-queue-item:has(~ ytmusic-player-queue-item[selected]) { opacity: .5; }
    #ml-queue ytmusic-player-queue-item:has(~ ytmusic-player-queue-item[selected]):hover { opacity: .85; }
    #ml-queue ytmusic-player-queue-item .left-items { width: 40px !important; height: 40px !important; margin: 0 14px 0 0 !important; border-radius: var(--al-r-song); overflow: hidden; flex: none; }
    #ml-queue ytmusic-player-queue-item .left-items yt-img-shadow, #ml-queue ytmusic-player-queue-item .left-items img { width: 40px !important; height: 40px !important; object-fit: cover !important; }
    #ml-queue ytmusic-player-queue-item .thumbnail-overlay { border-radius: var(--al-r-song); }
    #ml-queue ytmusic-player-queue-item .song-info { gap: 2px; }
    #ml-queue ytmusic-player-queue-item .song-title { font: 600 14px Roboto, sans-serif !important; color: #fff !important; letter-spacing: 0 !important; }
    #ml-queue ytmusic-player-queue-item .byline { font: 500 12.5px Roboto, sans-serif !important; color: rgba(255, 255, 255, .58) !important; }
    #ml-queue ytmusic-player-queue-item[selected] .song-title { color: #fff !important; }
    #ml-queue ytmusic-player-queue-item .duration { font: 500 12px Roboto, sans-serif !important; color: rgba(255, 255, 255, .5) !important; font-variant-numeric: tabular-nums; }
    #ml-queue ytmusic-player-queue-item .ytmusic-reorder-handle { opacity: 0; transition: opacity .2s; }
    #ml-queue ytmusic-player-queue-item:hover .ytmusic-reorder-handle { opacity: .6; }
    #ml-queue ytmusic-player-queue > div.autoplay { border: 0 !important; padding: 14px 8px 6px !important; margin: 0 !important; }
    #ml-queue ytmusic-player-queue > div.autoplay .title { font: 500 12.5px Roboto, sans-serif !important; color: rgba(255, 255, 255, .55) !important; margin: 0 !important; }
    #ml-queue ytmusic-player-queue #steering-chips { padding: 4px 8px 10px !important; margin: 0 !important; }
    #ml-queue ytmusic-player-queue #steering-chips ytmusic-chip-cloud-chip-renderer { margin: 0 6px 0 0 !important; }
    #ml-queue ytmusic-player-queue #steering-chips ytmusic-chip-cloud-chip-renderer a::before, #ml-queue ytmusic-player-queue #steering-chips ytmusic-chip-cloud-chip-renderer a::after { display: none !important; }
    #ml-queue ytmusic-player-queue #steering-chips ytmusic-chip-cloud-chip-renderer a { height: 28px !important; padding: 0 12px !important; border-radius: 9px !important; border: 0 !important; background: rgba(255, 255, 255, .1) !important; font: 600 12px Roboto, sans-serif !important; color: rgba(255, 255, 255, .8) !important; transition: background-color .2s, color .2s; }
    #ml-queue ytmusic-player-queue #steering-chips ytmusic-chip-cloud-chip-renderer a:hover { background: rgba(255, 255, 255, .18) !important; color: #fff !important; }
    #ml-queue ytmusic-player-queue #steering-chips ytmusic-chip-cloud-chip-renderer[is-selected] a, #ml-queue ytmusic-player-queue #steering-chips ytmusic-chip-cloud-chip-renderer[is-selected] a:hover { background: #fff !important; color: #111 !important; }
    #ml-queue ytmusic-player-queue #steering-chips ytmusic-chip-cloud-chip-renderer[is-selected] :is(.text, yt-formatted-string, yt-icon) { color: #111 !important; fill: #111 !important; }
    /* on both: names in two scripts sit on one line, and Save is one button, not two layers */
    /* playback page: the tabs start level with the top of the cover and everything under them moves up along; the list still ends level with the cover's bottom */
    html ytmusic-player-page tp-yt-paper-tabs.tab-header-container { margin-top: 0 !important; }
    :is(ytmusic-player-page, #ml-queue) ytmusic-player-queue-item .byline { align-items: baseline !important; }
    :is(ytmusic-player-page, #ml-queue) ytmusic-queue-header-renderer #buttons .gradient-box { background: transparent !important; height: auto !important; min-width: 0; }
    /* eight songs fill the card: placeQueue() works out --row from the card's height */
    #ml-queue ytmusic-player-queue-item { height: var(--row, 64px) !important; }
    #ml-queue ytmusic-player-queue-item .left-items, #ml-queue ytmusic-player-queue-item .left-items :is(yt-img-shadow, img) { width: var(--pic, 44px) !important; height: var(--pic, 44px) !important; }
    #ml-queue ytmusic-player-queue-item .song-info { gap: 4px; }
    /* Better Lyrics' "is searching" line showed through over other pages when a song was picked in the card */
    ytmusic-app-layout:not([player-ui-state="PLAYER_PAGE_OPEN"]) #blyrics-loader { opacity: 0 !important; }
    /* the time bar and its times sit 6px higher; the clip keeps its reach off the buttons */
    html ytmusic-player-bar #progress-bar { translate: 0 -6px; clip-path: inset(6px -60px -20px); }
    /* no mini player: the song or video plays on, unseen, until the playback page is opened */
    ytmusic-app-layout[player-ui-state="MINIPLAYER"] ytmusic-player#player { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }
    ytmusic-app-layout[player-ui-state="MINIPLAYER"] ytmusic-player#player * { pointer-events: none !important; }
    ytmusic-player#player .player-minimize-button { display: none !important; }
    /* Save is smaller than the theme has it */
    :is(ytmusic-player-page, #ml-queue) ytmusic-queue-header-renderer #buttons a { height: 22px !important; padding: 0 8px !important; gap: 4px !important; border-radius: 8px !important; }
    :is(ytmusic-player-page, #ml-queue) ytmusic-queue-header-renderer #buttons yt-icon { width: 14px !important; height: 14px !important; }
    :is(ytmusic-player-page, #ml-queue) ytmusic-queue-header-renderer #buttons a .text { font: 600 11px/14px Roboto, sans-serif !important; }
    /* the song that is being dragged stays over the list: YouTube Music moved it aside, and the list then ignored it */
    body > ytmusic-player-queue-item { left: var(--ml-qdrag-x) !important; width: var(--ml-qdrag-w) !important; height: var(--ml-qdrag-h) !important; min-height: 0 !important; box-sizing: border-box; padding: 0 8px !important; margin: 0 !important;
      transform: none !important; z-index: 102 !important; border: 0 !important; border-radius: 6px; background: #2c2c30 !important; box-shadow: 0 10px 28px rgba(0, 0, 0, .5); }
    body > ytmusic-player-queue-item .left-items, body > ytmusic-player-queue-item .left-items :is(yt-img-shadow, img) { width: var(--ml-qdrag-pic) !important; height: var(--ml-qdrag-pic) !important; object-fit: cover !important; }
    body > ytmusic-player-queue-item .left-items { margin: 0 14px 0 0 !important; flex: none; }
    body > ytmusic-player-queue-item .song-title { font: 600 14px Roboto, sans-serif !important; color: #fff !important; }
    body > ytmusic-player-queue-item .byline { font: 500 12.5px Roboto, sans-serif !important; color: rgba(255, 255, 255, .58) !important; align-items: baseline !important; }
    @media (prefers-reduced-motion: reduce) { #ml-queue, #ml-queue.open, #ml-qual-pop, #ml-qual-pop.open { transition: opacity .15s; transform: none; } }`;
  document.head.appendChild(qCss);

  const qEl = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; if (tag === "button") e.type = "button"; return e; };
  const barEl = () => document.querySelector("ytmusic-player-bar");
  const pageOpen = () => !!barEl()?.hasAttribute("player-page-open");
  // hands YouTube Music one of its own requests, the way its menus do
  const askSite = (from, endpoint) => from.dispatchEvent(new CustomEvent("yt-action", { bubbles: true, composed: true, detail: { actionName: "yt-service-request", optionalAction: false, args: [from, endpoint], returnValue: [] } }));

  // --- streaming quality ---
  const qual = qEl("button"); qual.id = "ml-qual"; qual.hidden = true; qual.title = "Streaming quality"; qual.setAttribute("aria-haspopup", "dialog");
  const qualPop = qEl("div"); qualPop.id = "ml-qual-pop"; qualPop.setAttribute("role", "dialog"); qualPop.setAttribute("aria-label", "Streaming quality"); qualPop.inert = true;
  document.body.appendChild(qualPop);
  function drawQual() {
    const mp = player(); if (!mp?.getPlayerResponse) return;
    let text = "";
    if (videoMode()) { const h = NAMES[mp.getPlaybackQuality()]; if (h) text = label(h); }
    else {
      const itag = (mp.getStatsForNerds?.()?.codecs || "").match(/\((\d+)\)\s*$/)?.[1];
      const f = itag && (mp.getPlayerResponse()?.streamingData?.adaptiveFormats || []).find(x => String(x.itag) === itag);
      if (f) text = /LOW/.test(f.audioQuality) ? "Low" : /HIGH/.test(f.audioQuality) ? "High" : "Normal";
    }
    if (!text) { if (!qual.textContent) qual.hidden = true; return; }      // between songs the last one stays
    if (qual.textContent !== text) { qual.textContent = text; qual.setAttribute("aria-label", "Streaming quality: " + text); }
    qual.hidden = false;
  }
  const qualOption = (name, sub, on, pick) => {
    const b = qEl("button"); b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(on));
    const t = qEl("span"); t.append(qEl("b", "", name)); if (sub) t.append(qEl("small", "", sub));
    b.append(qEl("i"), t); b.addEventListener("click", pick); return b;
  };
  async function audioSetting() {
    const all = await document.querySelector("ytmusic-app").networkManager.fetch("/account/get_setting", {});
    let found = null;
    (function look(o) { if (!o || typeof o !== "object" || found) return; if (o.itemId === "MUSIC_WEB_AUDIO_QUALITY") { found = o; return; } for (const k in o) look(o[k]); })(all);
    return (found?.items || []).map(i => i.settingMenuItemRenderer).filter(Boolean);
  }
  let qualTurn = 0;
  async function fillQual(note) {
    const turn = ++qualTurn, mp = player(), title = qEl("h4", "", "Streaming Quality");
    if (videoMode()) {
      const have = [...new Set((mp?.getAvailableQualityLevels() || []).map(n => NAMES[n]).filter(Boolean))].sort((a, b) => b - a), w = wanted();
      const set = v => { localStorage.setItem(QKEY, v); storePreference(); tellBetterLyrics(); reloadedFor = ""; openQual(false); setTimeout(enforce, 2500); };
      qualPop.replaceChildren(title, ...[["max", "Highest"], ...have.map(h => [String(h), label(h)]), ["auto", "Auto"]].map(([v, n]) => qualOption(n, "", v === w, () => set(v))));
      return;
    }
    if (!note) qualPop.replaceChildren(title, qEl("p", "", "Loading…"));
    let items = [];
    try { items = await audioSetting(); } catch (e) { console.info("Musicleaner quality:", e); }
    if (turn !== qualTurn) return;
    if (!items.length) { qualPop.replaceChildren(title, qEl("p", "", "YouTube Music offers no choice of quality here.")); return; }
    qualPop.replaceChildren(title, ...items.map(i => qualOption(i.name, i.description || "", !!i.selected, async () => {
      if (i.selected) return openQual(false);
      askSite(document.querySelector("ytmusic-app"), i.updateServiceEndpoint);      // YouTube Music's own setting
      await new Promise(r => setTimeout(r, 1200));
      let done = false; try { done = (await audioSetting()).some(x => x.value === i.value && x.selected); } catch (e) {}
      if (!done) return fillQual("YouTube Music didn't take the change.");
      // the song starts again at the same second, with the new quality
      const p = player(), id = p?.getVideoData?.()?.video_id;
      if (id && !videoMode()) {
        const paused = p.getPlayerState() === 2, t = p.getCurrentTime();
        p.loadVideoById({ videoId: id, startSeconds: t });
        if (paused) { const stop = () => { if (p.getPlayerState() === 1) { p.pauseVideo(); p.removeEventListener("onStateChange", stop); } }; p.addEventListener("onStateChange", stop); }
      }
      openQual(false);
    })), ...(note ? [qEl("p", "", note)] : []));
  }
  function openQual(on) {
    if (on) {
      fillQual();
      const r = qual.getBoundingClientRect(), b = barEl().getBoundingClientRect();
      qualPop.style.left = Math.max(8, Math.min(r.left + r.width / 2 - 130, b.right - 260)) + "px";
      qualPop.style.bottom = innerHeight - b.top + 6 + "px";
    }
    qualPop.classList.toggle("open", on); qualPop.inert = !on; qual.setAttribute("aria-expanded", String(on));
  }
  qual.addEventListener("click", e => { e.stopPropagation(); openQual(!qualPop.classList.contains("open")); });
  document.addEventListener("pointerdown", e => { if (qualPop.classList.contains("open") && !qualPop.contains(e.target) && !qual.contains(e.target)) openQual(false); }, true);

  // --- the queue ---
  const qBtn = qEl("button"); qBtn.id = "ml-queue-btn"; qBtn.title = "Queue"; qBtn.setAttribute("aria-label", "Queue");
  qBtn.innerHTML = html(`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3.5V14a2 2 0 0 0 2 2h4M10 5h10M10 10.5h10M18.8 16h1.2"/><path d="M11 12.6l5.2 3.4-5.2 3.4z" fill="currentColor" stroke-width="1.2"/></svg>`);
  const qBox = qEl("aside"); qBox.id = "ml-queue"; qBox.setAttribute("aria-label", "Queue"); qBox.inert = true;
  const qList = qEl("div", "list"); qList.append(qEl("p", "", "Nothing in the queue. Play an album or playlist to fill it.")); qBox.append(qList); document.body.appendChild(qBox);
  const theQueue = () => document.querySelector("ytmusic-player-queue");
  // the block with the heading, the Autoplay switch and the list moves into the card, and back to its
  // place on the playback page when the card closes
  let lent = null;
  const place = document.createComment("the queue is in the card");
  function rewire() {      // a move switches off YouTube Music's dragging; this is its own way to start it
    const q = theQueue(), t = q?.inst || q, list = q?.querySelector("#contents");
    if (!list || !t.onRendererstamperFinished) return;
    try {
      t.onRendererstamperFinished({ detail: { container: list } });
      const k = Object.keys(t).find(n => /_reorderableListController$/.test(n));
      if (lent && k && t[k]) t[k].scroller = qList;
    } catch (e) { console.info("Musicleaner queue:", e); }
  }
  function borrow() {
    const block = theQueue()?.parentElement;
    if (!block || lent || !block.closest("ytmusic-player-page")) return;
    lent = block; block.before(place); qList.prepend(block); rewire();
  }
  function giveBack() {
    if (!lent) return;
    if (place.parentNode) place.replaceWith(lent); else lent.remove();
    lent = null; rewire();
  }
  // the row's play button would open the playback page; in the card the song just plays. A song that
  // YouTube Music added by itself first joins the real queue, then plays
  function playFrom(d) {
    const q = theQueue(), s = q.getState().queue, mine = i => itemOf(i) === d;
    let item = s.items.find(mine);
    if (!item) { item = s.automixItems.find(mine); if (!item) return; q.dispatch({ type: "SHIFT_AUTOPLAY_ITEMS", payload: [item] }); }
    q.queue.selectQueueItem(item);
  }
  qBox.addEventListener("click", e => {
    const path = e.composedPath(), row = path.find(n => n.localName === "ytmusic-player-queue-item");
    if (!row?.data || !path.some(n => n.localName === "ytmusic-play-button-renderer")) return;
    e.stopPropagation(); e.preventDefault();
    if (row.hasAttribute("selected") || row.data.selected) barEl().querySelector("#play-pause-button")?.click(); else playFrom(row.data);
  }, true);
  // a row's long ⋮ menu ran off the bottom of the window: it opens higher instead
  qBox.addEventListener("click", e => {
    if (!e.composedPath().some(n => n.localName === "ytmusic-menu-renderer")) return;
    let tries = 0;
    const lift = () => {
      const menu = [...document.querySelectorAll("ytmusic-menu-popup-renderer")].find(m => m.getBoundingClientRect().height), drop = menu?.closest("tp-yt-iron-dropdown");
      if (drop) {
        const h = Math.min(menu.scrollHeight, innerHeight - 24), top = Math.max(12, Math.min(drop.getBoundingClientRect().top, innerHeight - 12 - h));
        drop.style.top = top + "px"; drop.style.maxHeight = menu.style.maxHeight = innerHeight - 12 - top + "px";
      }
      if (++tries < 12) setTimeout(lift, 25);
    };
    lift();
  }, true);
  window.addEventListener("mousedown", e => {      // where the list is, for the song that is dragged
    const path = e.composedPath(), row = path.find(n => n.localName === "ytmusic-player-queue-item"); if (!row) return;
    if (path.some(n => n.localName === "ytmusic-menu-renderer")) { e.stopPropagation(); return; }
    const r = row.getBoundingClientRect(), root = document.documentElement.style;
    root.setProperty("--ml-qdrag-x", r.left + "px"); root.setProperty("--ml-qdrag-w", r.width + "px");
    root.setProperty("--ml-qdrag-h", r.height + "px"); root.setProperty("--ml-qdrag-pic", (row.querySelector(".left-items")?.getBoundingClientRect().width || 40) + "px");
  }, true);
  // under the search bar: from its left edge to the account picture's right edge, down to the page card's end
  let qRow = 64;
  function placeQueue() {
    const s = document.querySelector("ytmusic-nav-bar ytmusic-search-box")?.getBoundingClientRect(), a = document.querySelector("ytmusic-settings-button")?.getBoundingClientRect(), b = barEl()?.getBoundingClientRect();
    if (!s?.width || !a || !b) return;
    const gap = innerHeight - b.bottom, w = Math.max(320, Math.round(a.right - s.left) + 4), top = Math.round(s.bottom + 12);
    const h = Math.max(220, Math.round(b.top - gap - 12 - top));
    qRow = Math.max(56, Math.min(84, Math.floor((h - 98) / 8)));      // 50px above the first song, 12px under the last, 18px clear at each end: still 8 songs
    Object.assign(qBox.style, { left: Math.round(a.right) + 4 - w + "px", width: w + "px", top: top + "px", height: h + "px" });
    qBox.style.setProperty("--row", qRow + "px"); qBox.style.setProperty("--pic", Math.round(qRow * .68) + "px");
  }
  // --- playback speed ---
  // 0.5x to 2x, with or without keeping the pitch. YouTube Music goes back to 1x at every song, so the
  // chosen speed is set again each time. Ads are left alone, and so are podcasts, which have YouTube Music's own speed button
  const SPD = { rate: 1, pitch: true };
  try { Object.assign(SPD, JSON.parse(localStorage.getItem("ml-speed") || "{}")); } catch (e) { /* keep 1x */ }
  const spdBtn = qEl("button"); spdBtn.id = "ml-spd-btn"; spdBtn.title = "Playback speed"; spdBtn.setAttribute("aria-label", "Playback speed"); spdBtn.setAttribute("aria-haspopup", "dialog"); spdBtn.setAttribute("aria-expanded", "false");
  // the icon: one wave, its bumps closer together the faster the song goes
  const spdIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path/></svg>`;
  const spdBumps = rate => { let d = ""; for (let i = 0; i <= 72; i++) { const x = 2.5 + i * 19 / 72; d += (i ? "L" : "M") + x.toFixed(2) + " " + (12 - 5 * Math.sin((x - 12) / 19 * 1.75 * rate * 2 * Math.PI)).toFixed(2); } return d; };
  spdBtn.innerHTML = html(spdIcon + "<span></span>");
  const spdPop = qEl("div"); spdPop.id = "ml-spd"; spdPop.setAttribute("role", "dialog"); spdPop.setAttribute("aria-label", "Playback speed"); spdPop.inert = true;
  // these six speeds sit at equal distances on the wave, so the last step (1.5x to 2x) covers twice as much as the others. Speeds are in hundredths here
  const SPEEDS = [50, 75, 100, 125, 150, 200];
  const spdSpot = at => { const i = Math.min(4, Math.max(0, SPEEDS.findIndex(v => v >= at) - 1)); return (i + (at - SPEEDS[i]) / (SPEEDS[i + 1] - SPEEDS[i])) / 5; };
  const spdAt = spot => { const i = Math.min(4, Math.floor(spot * 5)); return Math.round((SPEEDS[i] + (spot * 5 - i) * (SPEEDS[i + 1] - SPEEDS[i])) / 5) * 5; };
  // the wave: at every spot as many swings as the speed there. spdHigh = its height at each of 501 spots, for the knob
  const spdHigh = []; let spdWave = "";
  { const speed = i => { const k = Math.min(4, Math.floor(i / 100)); return SPEEDS[k] + (i / 100 - k) * (SPEEDS[k + 1] - SPEEDS[k]); };
    const sum = [0]; for (let i = 1; i <= 500; i++) sum[i] = sum[i - 1] + speed(i - .5);
    for (let i = 0; i <= 500; i++) { spdHigh[i] = 20 - 11 * Math.sin(sum[i] / sum[500] * 9 * 2 * Math.PI); spdWave += (i ? "L" : "M") + (i * 266 / 500).toFixed(2) + " " + spdHigh[i].toFixed(2); } }
  const spdLine = `<svg viewBox="0 0 266 40" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="${spdWave}"/></svg>`;
  const spdSign = d => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="${d}"/></svg>`;
  spdPop.innerHTML = html(`<header><b>Playback Speed &amp; Pitch</b><button type="button" class="shut" aria-label="Close">${spdSign("M6 6l12 12M18 6 6 18")}</button></header>
    <div class="top"><button type="button" data-by="-5" aria-label="Slower">${spdSign("M5 12h14")}</button><output><span></span><small>×</small><em></em></output><button type="button" data-by="5" aria-label="Faster">${spdSign("M5 12h14M12 5v14")}</button></div>
    <div class="wave">${spdLine}${spdLine}<input type="range" min="0" max="1" step="any" aria-label="Playback speed"><i></i></div>
    <div class="back"><button type="button" class="reset" aria-label="Reset to normal speed">Reset</button></div>
    <div class="key" role="radiogroup" aria-label="Pitch"><button type="button" role="radio" data-keep="1">Keep pitch</button><button type="button" role="radio" data-keep="">Shift pitch</button></div>`);
  document.body.appendChild(spdPop);
  const spdRange = spdPop.querySelector("input"), spdReset = spdPop.querySelector(".reset"), spdSteps = [...spdPop.querySelectorAll("[data-by]")], spdKeys = [...spdPop.querySelectorAll("[data-keep]")], spdPath = spdBtn.querySelector("path");
  const ownSpeed = () => !!barEl()?.querySelector("ytmusic-playback-rate-renderer")?.getBoundingClientRect().width;
  let spdUsed = SPD.rate !== 1 || !SPD.pitch;      // until it is used, nothing is touched
  function applySpeed() {
    const mp = player(), v = mp?.querySelector("video");
    if (!spdUsed || !v || ownSpeed() || mp.classList.contains("ad-showing")) return;
    if (v.preservesPitch !== SPD.pitch) v.preservesPitch = SPD.pitch;
    if (Math.abs(v.playbackRate - SPD.rate) < .001) return;
    mp.setPlaybackRate?.(SPD.rate);
    if (Math.abs(v.playbackRate - SPD.rate) > .001) v.playbackRate = SPD.rate;
  }
  // the knob, the red part and the icon glide to a new speed. Under the mouse the knob keeps
  // to the pointer, not to the .05 steps, and slides onto the nearest step when it is let go.
  // spdGoal = where it belongs, spdOff = how far off it was when the glide began, spdT = how far along the glide is, 0 to 1
  let spdGoal = null, spdSeen = 0, spdOff = 0, spdT = 1, spdLast = 0, spdTick = 0, spdDrag = false;
  const spdStill = matchMedia("(prefers-reduced-motion: reduce)");
  function spdShow() {
    const spot = spdSeen = spdGoal + spdOff * (1 - spdT) ** 3;
    spdPop.style.setProperty("--p", spot * 100 + "%"); spdPop.style.setProperty("--y", spdHigh[Math.round(spot * 500)].toFixed(2) + "px");
    const i = Math.min(4, Math.floor(spot * 5)); spdPath.setAttribute("d", spdBumps((SPEEDS[i] + (spot * 5 - i) * (SPEEDS[i + 1] - SPEEDS[i])) / 100));
  }
  function spdFrame(now) {
    if (spdLast) spdT = Math.min(1, spdT + Math.min(34, now - spdLast) / 340);      // when the page hangs for a moment the glide waits, it doesn't jump
    spdLast = now; spdShow();
    spdTick = spdT < 1 ? requestAnimationFrame(spdFrame) : 0;
  }
  function spdGlide(goal, jump = true) {
    if (spdGoal === null || spdStill.matches) spdSeen = goal;      // simply there the first time, and always for people who turned animations off
    if (jump && goal !== spdGoal) { spdOff = spdSeen - goal; spdT = spdLast = 0; }
    spdGoal = goal; spdShow();
    if (spdT < 1 && !spdTick) spdTick = requestAnimationFrame(spdFrame);
  }
  // new words in an element. Never textContent here: it swaps the text node, and YouTube Music's page then works out all its
  // styles again, 140 to 290ms at every step (measured 2026-12-26). Changing the node's own words takes 1ms
  function setWords(el, words) { const n = el.firstChild; if (!n) el.textContent = words; else if (n.data !== words) n.data = words; }
  function drawSpeed() {
    setWords(spdBtn.lastElementChild, SPD.rate + "x"); spdBtn.classList.toggle("on", SPD.rate !== 1);
    const at = Math.round(SPD.rate * 100);
    setWords(spdPop.querySelector("output span"), SPD.rate.toFixed(2));
    setWords(spdPop.querySelector("output em"), at === 100 ? "Normal" : at < 100 ? "Slower" : "Faster");
    spdRange.setAttribute("aria-valuetext", SPD.rate + "x");
    if (!spdDrag) { spdRange.value = spdSpot(at); spdGlide(spdSpot(at)); }
    spdSteps[0].disabled = at <= 50; spdSteps[1].disabled = at >= 200; spdReset.disabled = at === 100;
    spdPop.querySelector(".key").classList.toggle("shift", !SPD.pitch);
    for (const b of spdKeys) { const on = !!b.dataset.keep === SPD.pitch; b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; }
  }
  function setSpeed(change) {
    Object.assign(SPD, change); spdUsed = true;
    localStorage.setItem("ml-speed", JSON.stringify(SPD));
    drawSpeed(); applySpeed();
  }
  function openSpeed(on) {
    if (on) {
      const r = spdBtn.getBoundingClientRect(), b = barEl().getBoundingClientRect();
      spdPop.style.left = Math.max(8, Math.min(r.left + r.width / 2 - 128, b.right - 264)) + "px"; spdPop.style.bottom = innerHeight - b.top + 6 + "px";
    }
    spdPop.classList.toggle("open", on); spdPop.inert = !on; spdBtn.setAttribute("aria-expanded", String(on));
  }
  spdBtn.addEventListener("click", e => { e.stopPropagation(); openSpeed(!spdPop.classList.contains("open")); });
  let spdPress = false;      // pressed, not moved yet: the knob glides to the mouse, after that it stays with it
  spdRange.addEventListener("pointerdown", e => { if (!e.button) spdDrag = spdPress = true; });
  spdRange.addEventListener("input", () => {
    const spot = +spdRange.value;
    if (spdDrag) { spdGlide(spot, spdPress); spdPress = false; }
    setSpeed({ rate: spdAt(spot) / 100 });
  });
  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => { if (spdDrag) { spdDrag = false; drawSpeed(); } }, true);
  const spdMove = by => setSpeed({ rate: Math.max(50, Math.min(200, Math.round(SPD.rate * 100) + by)) / 100 });
  spdRange.addEventListener("keydown", e => { const by = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key]; if (by) { e.preventDefault(); spdMove(by); } });
  spdPop.querySelector(".shut").addEventListener("click", () => { openSpeed(false); spdBtn.focus({ focusVisible: false }); });
  for (const b of spdSteps) b.addEventListener("click", () => spdMove(+b.dataset.by));
  for (const b of spdKeys) {
    b.addEventListener("click", () => setSpeed({ pitch: !!b.dataset.keep }));
    b.addEventListener("keydown", e => { if (e.key.startsWith("Arrow")) { e.preventDefault(); const other = spdKeys.find(x => x !== b); other.click(); other.focus(); } });
  }
  spdReset.addEventListener("click", () => setSpeed({ rate: 1 }));
  spdPop.addEventListener("keydown", e => { if (e.key === "Escape") { openSpeed(false); spdBtn.focus(); } e.stopPropagation(); });      // the arrow keys move the slider, not the song
  document.addEventListener("pointerdown", e => { if (spdPop.classList.contains("open") && !spdPop.contains(e.target) && !spdBtn.contains(e.target)) openSpeed(false); }, true);
  addEventListener("resize", () => openSpeed(false));
  for (const type of ["loadedmetadata", "playing", "ratechange"]) document.addEventListener(type, e => { if (e.target.closest?.("#movie_player")) applySpeed(); }, true);
  drawSpeed();

  // --- volume ---
  const volCard = qEl("div"); volCard.id = "ml-vol"; volCard.setAttribute("aria-hidden", "true");      // the button itself takes the arrow keys
  const volText = qEl("b"), volTrack = qEl("div", "track"), volFill = qEl("i"); volTrack.append(volFill); volCard.append(volText, volTrack); document.body.appendChild(volCard);
  let volBtn = null, volTimer = 0, volDrag = false;
  // the bar's own number: the player's getVolume() is what is left after YouTube Music's loudness curve (78 gives 51)
  const volNow = () => { const b = barEl(), t = b?.inst || b; return !t || t.isMuted ? 0 : Math.round(t.volume ?? 0); };
  function drawVol(v = volNow()) { setWords(volText, v + "%"); volFill.style.setProperty("--v", v + "%"); }
  function setVol(v) {
    const b = barEl(), t = b?.inst || b; v = Math.max(0, Math.min(100, Math.round(v)));
    if (!t?.updateVolume) return;
    t.updateVolume(v); drawVol(v);
  }
  function openVol(on) {
    clearTimeout(volTimer);
    if (!on) { volTimer = setTimeout(() => { if (!volDrag) volCard.classList.remove("open"); }, 220); return; }
    const r = volBtn.getBoundingClientRect();
    volCard.style.left = Math.round(r.left + r.width / 2 - 19) + "px"; volCard.style.bottom = Math.round(innerHeight - r.top + 12) + "px";
    drawVol(); volCard.classList.add("open");
  }
  const volAt = e => { const r = volTrack.getBoundingClientRect(); setVol((r.bottom - e.clientY) / r.height * 100); };
  const volWheel = e => { e.preventDefault(); e.stopPropagation(); setVol(volNow() + (e.deltaY < 0 ? 5 : -5)); };
  volCard.addEventListener("pointerenter", () => openVol(true));
  volCard.addEventListener("pointerleave", () => openVol(false));
  volCard.addEventListener("pointerdown", e => {
    const r = volTrack.getBoundingClientRect(); if (e.button || e.clientY < r.top - 8 || e.clientY > r.bottom + 12) return;      // not on the number
    e.preventDefault(); volDrag = true; volCard.setPointerCapture(e.pointerId); volAt(e); volCard.classList.add("drag");
  });
  volCard.addEventListener("pointermove", e => { if (volDrag) volAt(e); });
  const volDrop = () => { if (volDrag) { volDrag = false; volCard.classList.remove("drag"); if (!volCard.matches(":hover") && !volBtn?.matches(":hover")) openVol(false); } };
  volCard.addEventListener("pointerup", e => { if (volDrag) volAt(e); volDrop(); }); volCard.addEventListener("pointercancel", volDrop);
  volCard.addEventListener("wheel", volWheel, { passive: false });
  function hookVol(btn) {
    if (btn === volBtn) return;
    volBtn = btn;
    btn.addEventListener("pointerenter", () => openVol(true));
    btn.addEventListener("pointerleave", () => openVol(false));
    btn.addEventListener("wheel", volWheel, { passive: false });
    btn.addEventListener("keydown", e => {
      const d = { ArrowUp: 5, ArrowDown: -5 }[e.key]; if (!d) return;
      e.preventDefault(); e.stopPropagation(); openVol(true); setVol(volNow() + d); openVol(false);
    });
  }
  setInterval(() => { if (!volDrag && volCard.classList.contains("open")) drawVol(); }, 120);      // follows mute and the keyboard

  let backTimer = 0;
  function openQueue(on) {
    clearTimeout(backTimer);
    if (on) { placeQueue(); borrow(); }
    qBox.classList.toggle("open", on); qBox.inert = !on; qBtn.classList.toggle("on", on); qBtn.setAttribute("aria-pressed", String(on));
    if (!on) { if (pageOpen()) giveBack(); else backTimer = setTimeout(giveBack, 280); return; }      // after it has faded out
    const now = theQueue()?.querySelector("ytmusic-player-queue-item[selected]"), first = theQueue()?.querySelector("ytmusic-player-queue-item");
    qList.scrollTop = now && now !== first ? now.getBoundingClientRect().top - qList.getBoundingClientRect().top + qList.scrollTop - Math.max(20, (qList.clientHeight - 8 * qRow) / 2) : 0;      // opens at the song that is playing
  }
  qBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (!pageOpen()) return openQueue(!qBox.classList.contains("open"));
    const upNext = document.querySelector("ytmusic-player-page tp-yt-paper-tab");      // playback page: only ever goes to Up next
    if (upNext && !upNext.classList.contains("iron-selected")) upNext.click();
  });
  let watched = null;
  const barWatch = new MutationObserver(() => { if (pageOpen() && (lent || qBox.classList.contains("open"))) openQueue(false); });
  addEventListener("resize", () => { if (qBox.classList.contains("open")) placeQueue(); openQual(false); });
  // the bubbles (part 33) for the song that plays, between the speed and the volume . Like a song's row, it knows its song
  const nowRow = qEl("span"); nowRow.id = "ml-now"; nowRow.append(qEl("span", "ml-four")); nowRow.firstChild.setAttribute("popover", "manual");
  Object.defineProperty(nowRow, "data", { get() { const a = document.querySelector("ytmusic-app"), q = (a?.inst || a)?.store?.getState().queue, c = q?.items?.[placeIn(q)]; return c && itemOf(c); } });
  const rightSide = () => {
    const vol = barEl()?.querySelector(".right-controls-buttons > .volume");
    if (vol) hookVol(vol);
    if (vol && (vol.previousElementSibling !== nowRow || nowRow.previousElementSibling !== spdBtn)) vol.before(spdBtn, nowRow);
    nowRow.hidden = !nowRow.data; spdBtn.hidden = ownSpeed(); applySpeed();
    if (vol && (vol.nextElementSibling !== qual || qual.nextElementSibling !== qBtn)) vol.after(qual, qBtn);
    if (barEl() !== watched) { watched = barEl(); barWatch.disconnect(); if (watched) barWatch.observe(watched, { attributes: true, attributeFilter: ["player-page-open"] }); }
    if (qBox.classList.contains("open")) { if (pageOpen() || !barEl()) openQueue(false); else borrow(); }
    const up = document.querySelector("ytmusic-player-page tp-yt-paper-tab");
    qBtn.classList.toggle("on", pageOpen() ? !!up?.classList.contains("iron-selected") : qBox.classList.contains("open"));
    drawQual();
  };
  dress.push(rightSide); setInterval(rightSide, 400);

  /* ---------- 20. playlist and album header: the lines close together ----------
     The last buttons end level with the song list, and the list keeps its height. Every line (cover, title, date, owner,
     views, Edit / Comment / More, Play / Shuffle; albums: their own lines) is the same distance from the
     next, measured as the eye sees it: from the lowest visible point of one to the highest of the next
     (letters, picture, icons, pills), not between the text boxes. The cover keeps its full size as long as
     the gap stays 8px or more; in a shorter window it gives way.
     Raising the card's edge and the sidebar as well (3.61) left a black hole above the player bar. So the card stays where the theme puts it, and the buttons
     and the song list end --ml-up higher: the gray strip under them is 24px + --ml-up.
     The page box also had a clip 39px below the list's fade; Chrome could draw one row of the next song
     along that clip's edge. The fade already hides everything there, so these pages have no clip. */
  const headCss = document.createElement("style");
  headCss.textContent = `
    html { --ml-up: 24px; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer { justify-content: flex-start !important; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer > ytmusic-thumbnail-renderer.thumbnail { flex: 10000 1 auto !important; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer > :not(#ml-x):not(#ml-y) { margin-top: var(--ml-mt, 0px) !important; margin-bottom: 0 !important; padding-top: 0 !important; padding-bottom: 0 !important; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer > :is(.facepile-container, #ml-pl-views, .subtitle-wrapper, .second-subtitle-container, #countdown-timer, #action-buttons),
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer:not([ml-pl]) > #header-description { order: 1 !important; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer #action-buttons { flex: none !important; row-gap: 0 !important; align-content: flex-start !important; align-items: flex-start !important; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer #action-buttons > * { order: 1 !important; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer #action-buttons > :is(yt-button-renderer, ytmusic-menu-renderer, .ml-act, ytmusic-toggle-button-renderer:not(:has(button[aria-label^="Shuffle"]))) { height: 53px !important; }      /* one height, so icons and words line up */
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer #action-buttons::after { order: 2; height: var(--ml-rows, 10px); }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer #action-buttons > ytmusic-toggle-button-renderer:has(button[aria-label^="Shuffle"]) { order: 4 !important; }
    html ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer #action-buttons > ytmusic-play-button-renderer { order: 5 !important; }      /* Shuffle on the left, Play on the right */
    html ytmusic-responsive-header-renderer #action-buttons > ytmusic-play-button-renderer[ml-on]::after { content: "Pause"; }
    html ytmusic-browse-response:has(ytmusic-two-column-browse-results-renderer) #content-wrapper.ytmusic-browse-response { clip-path: none !important;
      --ml-end: var(--ml-up); --ml-bot: calc(100vh - var(--al-below-pl) + var(--al-ctr) - 88px - var(--ml-end));
      mask-image: linear-gradient(#000, #000), linear-gradient(to bottom, transparent calc(var(--al-gap) + var(--al-ctr) - 12px), #000 calc(var(--al-gap) + var(--al-ctr)), #000 calc(var(--ml-bot) + 2px), transparent calc(var(--ml-bot) + 14px));
      /* The page stops when its last line is level with the bottom of Play / Shuffle. --ml-slack is
         the empty room YouTube Music leaves under that line, measured below; the fades stand still, just outside the list (part 26 says why) */
      padding-bottom: max(0px, calc(var(--al-below-pl) - var(--al-ctr) + 24px + var(--ml-end) - var(--ml-slack, 0px))) !important;
      animation: al-follow linear both; animation-timeline: --al-page; animation-range: entry 100% entry calc(100% + 100000px); }
    html ytmusic-two-column-browse-results-renderer #secondary ytmusic-carousel-shelf-renderer { margin-top: var(--ml-over, 56px) !important; }
    /* nothing playing: still centred top to bottom */
    html ytmusic-app-layout[player-ui-state="INACTIVE"] ytmusic-browse-response:has(ytmusic-two-column-browse-results-renderer) #content-wrapper.ytmusic-browse-response { --al-ctr: calc((var(--al-below-pl) - var(--al-below) + 24px - var(--al-gap) + var(--ml-end)) / 2); }
    html ytmusic-browse-response ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer { height: calc(100vh - var(--al-below-pl) - 88px - var(--al-gap) - var(--ml-end)) !important; }`;
  document.head.appendChild(headCss);
  const pen = document.createElement("canvas").getContext("2d");
  /* the top and bottom of what can be seen in an element */
  function inkOf(el) {
    let top = Infinity, bottom = -Infinity;
    const add = (a, b) => { top = Math.min(top, a); bottom = Math.max(bottom, b); };
    const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let n; n = words.nextNode();) {
      let t = n.data.trim(); if (!t || t === "•") continue;
      range.selectNodeContents(n); const r = range.getBoundingClientRect(); if (!r.height || !r.width) continue;
      const c = getComputedStyle(n.parentElement); if (c.visibility === "hidden") continue;
      pen.font = `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
      // a line that ends in "…": only the letters that show count
      let box = n.parentElement; while (box !== el && getComputedStyle(box).overflowX === "visible") box = box.parentElement;
      if (r.width > box.clientWidth + 1) while (t.length > 1 && pen.measureText(t + "…").width > box.clientWidth) t = t.slice(0, -1);
      const m = pen.measureText(t), base = r.top + (r.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent;
      add(base - m.actualBoundingBoxAscent, base + m.actualBoundingBoxDescent);
    }
    for (const p of el.querySelectorAll("img, yt-img-shadow, svg path, svg circle, svg rect")) {
      const r = p.getBoundingClientRect(); if (r.height < 2 || r.width < 2 || r.height > 60) continue;
      const c = getComputedStyle(p); if (c.visibility === "hidden" || p.closest("svg") && c.fill === "none" && c.stroke === "none") continue;
      add(r.top, r.bottom);
    }
    return bottom > top ? { top, bottom } : null;
  }
  let spaced = null, spacedAs = "";
  function spaceLines(head) {
    const cover = head.querySelector(":scope > ytmusic-thumbnail-renderer.thumbnail"), acts = head.querySelector(":scope > #action-buttons");
    if (!cover || !acts) return;
    const lines = [...head.children].filter(e => e !== cover && e !== acts && e.offsetHeight > 1 && getComputedStyle(e).position !== "absolute" && !e.matches(".thumbnail-edit-button-wrapper"));
    const small = [...acts.children].filter(e => e.offsetHeight === 53), big = acts.querySelector(":scope > ytmusic-play-button-renderer");
    const seen = [head.clientHeight, head.clientWidth, document.fonts.status, small.length, !!big, ...lines.map(e => e.className + e.id + e.offsetHeight + e.textContent.trim() + e.querySelectorAll("img").length)].join("|");
    if (head === spaced && seen === spacedAs) return;
    const pads = getComputedStyle(head), wide = head.clientWidth - parseFloat(pads.paddingLeft) - parseFloat(pads.paddingRight);
    // [space above what is seen, what is seen, space below] of every line, top to bottom
    const parts = lines.map(e => ({ e, r: e.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top).map(({ e, r }) => { const k = inkOf(e) || r; return { e, above: k.top - r.top, tall: k.bottom - k.top, below: r.bottom - k.bottom }; });
    if (small.length) {
      const r = small[0].getBoundingClientRect(), k = small.map(inkOf).filter(Boolean).reduce((m, x) => Math.min(m, x.top), r.top + 14);
      parts.push({ e: acts, above: k - r.top, tall: 50 - (k - r.top), below: 3 });      // the words under the icons have no tails: they end 3px above the box's bottom
    }
    if (big) parts.push({ e: small.length ? null : acts, above: 0, tall: big.offsetHeight, below: 0 });
    if (!parts.length) return;
    const gap = Math.max(8, (head.clientHeight - wide - parts.reduce((n, p) => n + p.tall, 0)) / parts.length);
    let left = 0;
    for (const p of parts) {
      const m = (gap - left - p.above).toFixed(2) + "px"; left = p.below;
      if (p.e) p.e.style.setProperty("--ml-mt", m); else acts.style.setProperty("--ml-rows", m);
    }
    for (const e of head.children) if (!parts.some(p => p.e === e)) e.style.removeProperty("--ml-mt");
    head.setAttribute("ml-gap", gap.toFixed(1)); spaced = head; spacedAs = seen;
  }
  const lineWatch = new ResizeObserver(() => tightHeader()); let watchedHead = null;
  function tightHeader() {
    const page = document.querySelector("ytmusic-browse-response:not([hidden])"), head = page?.querySelector("ytmusic-two-column-browse-results-renderer ytmusic-responsive-header-renderer");
    if (!head || !head.clientWidth) return;
    if (head !== watchedHead) { lineWatch.disconnect(); lineWatch.observe(head); for (const e of head.children) lineWatch.observe(e); watchedHead = head; }
    spaceLines(head);
    // the button shows the pause icon while this list plays, so it says so too
    const play = head.querySelector("#action-buttons > ytmusic-play-button-renderer");
    play?.toggleAttribute("ml-on", play.getAttribute("state") === "playing");
  }
  dress.push(tightHeader); settle.push(tightHeader); setInterval(tightHeader, 200);

  /* the end of the page: nothing but the last line decides where it stops, whatever empty room is under it,
     and a row such as Related playlists starts 40px under what is above it */
  const SEEN = "yt-formatted-string, button, img, #ml-pl-foot";
  function lastSeen(block) {      // the lowest thing with something to see in a block of the list
    // A song row counts as ending 4px above its own edge, whatever shows in it. Its number, length, thumbs and checkbox come and go
    // with the mouse, and measuring them moved "Releases for you" 12px on hover.
    let low = -Infinity;
    for (const e of [...block.querySelectorAll(SEEN)].slice(-300)) {      // a long list: its end is enough
      const r = e.getBoundingClientRect(); if (r.height < 2 || r.width < 2 || e.localName === "yt-formatted-string" && !e.textContent.trim()) continue;
      const box = e.closest("ytmusic-two-row-item-renderer, ytmusic-responsive-list-item-renderer"), card = box?.getBoundingClientRect();
      if (box?.localName === "ytmusic-responsive-list-item-renderer" && !box.closest("[ml-vids]")) { low = Math.max(low, card.bottom - 4); continue; }
      const end = e === plFoot ? r.bottom - 12 : r.bottom;
      low = Math.max(low, card ? Math.min(end, card.bottom) : end);
    }
    return low;
  }
  function tightEnd() {
    const two = document.querySelector("ytmusic-browse-response:not([hidden]) ytmusic-two-column-browse-results-renderer");
    const wrap = two?.closest("#content-wrapper"), list = two?.querySelector("#secondary > ytmusic-section-list-renderer > #contents");
    if (!wrap || !list || !list.offsetHeight) return;
    if (two.getBoundingClientRect().bottom - innerHeight > 3000) return;      // far from the end
    let low = -Infinity;
    for (const block of [...list.children].slice(-4)) {
      if (!block.offsetHeight) continue;
      const head = block.localName === "ytmusic-carousel-shelf-renderer" && block.querySelector(".header .title");
      if (head && head.offsetHeight && low > -Infinity) {
        const now = parseFloat(getComputedStyle(block).marginTop), want = Math.round(now + 40 - (head.getBoundingClientRect().top - low));
        if (Math.abs(want - now) > 1) { block.style.setProperty("--ml-over", want + "px"); return; }      // the rest at the next look
      }
      const l = lastSeen(block); if (l > -Infinity) low = l;
    }
    if (low === -Infinity) return;
    const slack = Math.round(Math.max(...[...wrap.children].map(e => e.offsetHeight ? e.getBoundingClientRect().bottom : -Infinity)) - low);
    if (Math.abs(slack - (parseFloat(wrap.style.getPropertyValue("--ml-slack")) || 0)) > 1) wrap.style.setProperty("--ml-slack", slack + "px");
  }
  dress.push(tightEnd); setInterval(tightEnd, 300);

  /* ---------- 21. artist pages: More on every Albums and Singles & EPs row ----------
     YouTube Music leaves More out when the row already holds all there is (up to ten).
     The page behind it exists for every artist, so the row gets the site's own button, pointed there.
     The page's own id says whose it is, not the address bar, which changes before the page does. */
  // which tab opens, first for artists with both kinds, then with tabs only for the one they have
  const MORE_PAGE = { albums: ["ggMIegYIARoCAQI%3D", "ggMHegUIARoBAQ%3D%3D"], singles: ["ggMIegYIAhoCAQI%3D", "ggMHegUIAhoBAg%3D%3D"] };
  function moreEverywhere() {
    const page = document.querySelector("ytmusic-browse-response:not([hidden])"), id = page?.browseId || "";
    if (!/^UC[\w-]{22}$/.test(id)) return;
    const headOf = s => s.data?.header?.musicCarouselShelfBasicHeaderRenderer;
    const itemsOf = s => (s.data?.contents || []).map(c => c.musicTwoRowItemRenderer).filter(Boolean);
    const shelves = [...page.querySelectorAll("ytmusic-carousel-shelf-renderer")];
    // the rows made up of releases only; with both on the page, albums come first
    const rows = shelves.filter(s => { const i = itemsOf(s); return headOf(s) && i.length && i.every(x => /^MPREb_/.test(x.navigationEndpoint?.browseEndpoint?.browseId || "")); });
    const label = shelves.map(s => headOf(s)?.moreContentButton?.buttonRenderer?.text?.runs?.[0]?.text).find(Boolean) || "More";
    rows.forEach((s, n) => {
      const head = headOf(s), el = s.querySelector("ytmusic-carousel-shelf-basic-header-renderer");
      if (head.moreContentButton || !el) return;
      // alone on the page: singles say "Single • 2026" under the title, albums only the year
      const singles = rows.length > 1 ? n > 0 : /single|\bEP/i.test(head.title?.runs?.[0]?.text || "") || itemsOf(s).some(x => x.subtitle?.runs?.length > 1);
      const go = { browseEndpoint: { browseId: "MPAD" + id, params: MORE_PAGE[singles ? "singles" : "albums"][rows.length > 1 ? 0 : 1],
        browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_ARTIST_DISCOGRAPHY" } } } };
      head.moreContentButton = { buttonRenderer: { style: "STYLE_TEXT", text: { runs: [{ text: label }] }, navigationEndpoint: go,
        accessibilityData: { accessibilityData: { label } } } };
      const runs = head.title?.runs;
      if (runs?.length === 1 && !runs[0].navigationEndpoint) head.title = { ...head.title, runs: [{ ...runs[0], navigationEndpoint: go }] };
      el.data = { ...head };
    });
  }
  dress.push(moreEverywhere); setInterval(moreEverywhere, 300);

  /* ---------- 22. artist releases: a search bar beside the sort button ----------
     On an artist's Albums / Singles & EPs page (browse id "MPAD" + the artist's id). It looks through
     everything the artist has released, whatever tab is open: release names, the kind (album, EP,
     single), the year, the songs inside and the other artists on them. The results are YouTube
     Music's own cards: its grid is handed a shorter list, and gets its own list back afterwards.
     The songs come from the queue list of each release (one small request each, only once the search
     is used) and are kept in this browser, so the next search of that artist is instant.
     A channel's Videos or Playlists page (one grid under its heading, no tabs or sort button) gets the
     same bar at the right end of the heading. There it looks through the names on the page.
     An artist's Videos page is a playlist to YouTube Music, so it came as a list of songs. Here it gets the
     look of the Videos row on the artist's page: wide cards with the artist and the views.
     They are still YouTube Music's own rows, so Sort, playing and the ⋮ menu work as before.
     An artist's whole Top songs list is a playlist too. It gets the look of the Top songs on the artist's page: bigger covers, no lines,
     no Sort or song lengths. ⋮ is always there, and only the checkbox comes on hover. */
  {
    const relCss = document.createElement("style");
    relCss.textContent = `
      html ytmusic-side-aligned-item-renderer:has(#ml-rel) #end-items { display: flex; align-items: center; gap: 8px; }
      #ml-rel { box-sizing: border-box; flex: none; display: flex; align-items: center; width: clamp(150px, 24vw, 260px); height: 36px; padding: 0 14px; border-radius: 18px; background: var(--al-arrow); color: #b8b8be; cursor: text;
        transition: background-color .22s ease-out, color .18s; }
      #ml-rel:hover, #ml-rel:focus-within { background: var(--al-arrow-hover); color: #fff; }
      #ml-rel svg { display: block; flex: none; width: 16px; height: 16px; pointer-events: none; }
      #ml-rel input { flex: 1; min-width: 0; height: 36px; margin: 0 0 0 10px; padding: 0; border: 0; outline: 0; background: none; color: #f1f1f2; caret-color: #f1f1f2; font: 400 14px Roboto, "Noto Sans SC", sans-serif; }
      #ml-rel input::placeholder { color: #a2a2a8; opacity: 1; }
      #ml-rel button { position: relative; display: none; flex: none; width: 10px; height: 10px; margin-left: 8px; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; }
      #ml-rel button::before { content: ""; position: absolute; inset: -12px; }
      #ml-rel button svg { width: 10px; height: 10px; }
      #ml-rel button:focus-visible { outline: 2px solid #f1f1f2; outline-offset: 4px; border-radius: 2px; }
      #ml-rel.typed button { display: block; }
      /* beside the sort button it is only the icon, with nothing around it. A click opens it to the left into the bar, its icon
         straight under the one in the top search; --ml-rel-w and --ml-rel-gap are measured in fit() */
      #ml-rel.mini { width: 36px; padding: 0 10px; overflow: hidden; background: transparent; color: #f1f1f2; cursor: pointer;
        transition: width .34s cubic-bezier(.2, .8, .2, 1), padding .34s cubic-bezier(.2, .8, .2, 1), background-color .22s ease-out, color .18s; }
      #ml-rel.mini input { margin-left: var(--ml-rel-gap, 10px); opacity: 0; cursor: pointer; transition: opacity .16s; }
      #ml-rel.mini.open { width: var(--ml-rel-w, 220px); padding: 0 14px; background: var(--al-arrow-hover); color: #fff; cursor: text; }
      #ml-rel.mini.open input { opacity: 1; cursor: text; transition: opacity .24s .08s; }
      #ml-rel.mini:not(.open) button { display: none; }
      @media (prefers-reduced-motion: reduce) { #ml-rel.mini, #ml-rel.mini input { transition: none !important; } }
      html ytmusic-grid-renderer > #header:has(> #ml-rel) { display: flex; align-items: flex-start; justify-content: space-between; }
      ytmusic-grid-renderer > #header > #ml-rel { margin-top: 12px; }   /* level with the heading */
      html ytmusic-grid-renderer > #header:has(> #ml-rel) > ytmusic-grid-header-renderer { margin-top: 16px !important; }   /* also when nothing is found */
      /* card titles stay on one line and end in "…" . YouTube Music's own height limit is for smaller letters and cut the tails of g and y */
      html ytmusic-two-row-item-renderer .title-group { display: block !important; -webkit-line-clamp: none !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; max-height: none !important; font-size: 15px !important; line-height: 18px !important; }
      html ytmusic-two-row-item-renderer .title-group > .title, html ytmusic-two-row-item-renderer .title-group > .title * { display: inline !important; white-space: nowrap !important; }   /* a block in here gets cut without the "…" */
      /* the results come from both tabs, so neither is lit while searching */
      html ytmusic-side-aligned-item-renderer:has(#ml-rel.typed) ytmusic-chip-cloud-chip-renderer a { background: var(--al-arrow) !important; }
      html ytmusic-side-aligned-item-renderer:has(#ml-rel.typed) ytmusic-chip-cloud-chip-renderer .text { color: #f1f1f2 !important; }
      /* an artist's Videos page: every row is a card like in the artist page's Videos row */
      html [ml-vids] > div > #contents, html [ml-vids] > #contents { display: grid !important; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 32px 24px; align-items: start; margin: 8px 0 0 !important; padding: 0 !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer { display: flex !important; flex-direction: column !important; align-items: stretch !important; justify-content: flex-start !important; width: auto !important; min-width: 0 !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items { position: relative !important; flex: none !important; width: 100% !important; height: auto !important; aspect-ratio: 16 / 9; margin: 0 !important; border-radius: 8px !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items :is(ytmusic-thumbnail-renderer, ytmusic-item-thumbnail-overlay-renderer) { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; margin: 0 !important; }
      /* the cards' own pictures, at their final size and loaded before you scroll to them . YouTube Music's came in small as the card came up, and were zoomed in until the big one was there */
      .ml-still { display: none; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items > .ml-still { display: block; position: absolute; inset: 0; width: 100% !important; height: 100% !important; border-radius: inherit; object-fit: cover !important; scale: none !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items > .ml-still:not([src]) { visibility: hidden; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items yt-img-shadow img { scale: none !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer:not([ml-nostill]) .left-items yt-img-shadow { visibility: hidden !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items ytmusic-play-button-renderer { --ytmusic-play-button-size: 48px; width: 48px !important; height: 48px !important; opacity: 1 !important; visibility: visible !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items ytmusic-play-button-renderer .content-wrapper { width: 48px !important; height: 48px !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items ytmusic-play-button-renderer .icon { width: 48px !important; height: 48px !important; padding: 0 !important; color: #fff !important; fill: #fff !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .left-items :is(ytmusic-item-thumbnail-overlay-renderer, ytmusic-item-thumbnail-overlay-renderer #content, ytmusic-background-overlay-renderer) { display: flex !important; align-items: center; justify-content: center; opacity: 1 !important; visibility: visible !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .flex-columns { display: block !important; flex: none !important; width: 100% !important; min-width: 0 !important; margin: 17px 0 0 !important; padding: 0 !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .title-column { display: block !important; width: 100% !important; margin: 0 !important; padding: 0 !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .title-column .title { display: block !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; max-height: none !important; font-size: 15px !important; line-height: 18px !important; font-weight: 600 !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .title-column .title * { display: inline !important; white-space: nowrap !important; font-size: 15px !important; line-height: 18px !important; font-weight: 600 !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer :is(.badges, .fixed-columns, #top-level-buttons, [class*="ytmpp-metadata"]) { display: none !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .secondary-flex-columns { display: flex !important; width: 100% !important; margin: 3px 0 0 !important; padding: 0 !important; color: rgba(255, 255, 255, .7); font-size: 12.75px !important; line-height: 15.3px !important; white-space: nowrap; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .secondary-flex-columns > .flex-column { flex: 0 1 auto !important; width: auto !important; min-width: 0 !important; margin: 0 !important; padding: 0 !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .secondary-flex-columns > .flex-column ~ .flex-column { display: none !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .secondary-flex-columns .flex-column * { line-height: 15.3px !important; }
      html [ml-vids] ytmusic-responsive-list-item-renderer .secondary-flex-columns .flex-column * { color: inherit !important; }   /* one tone with the views */
      html [ml-vids] .secondary-flex-columns[ml-views]::after { content: "\\00a0• " attr(ml-views); flex: none; }
      html [ml-vids] ytmusic-responsive-list-item-renderer > .menu { position: absolute !important; z-index: 2; top: 6px !important; right: 6px !important; width: auto !important; height: 36px !important; margin: 0 !important; padding: 0 !important; opacity: 0; transition: opacity .2s; }
      html [ml-vids] ytmusic-responsive-list-item-renderer:is(:hover, :focus-within, [menu-opened]) > .menu { opacity: 1; }
      html [ml-vids] ytmusic-responsive-list-item-renderer > .menu button { width: 36px !important; height: 36px !important; padding: 6px !important; border-radius: 50% !important; background: rgba(0, 0, 0, .5) !important; color: #fff !important; }
      html [ml-vids][ml-find] ytmusic-responsive-list-item-renderer:not([ml-hit]) { display: none !important; }
      html [ml-vids] ytmusic-side-aligned-item-renderer { margin-left: 0 !important; margin-right: 0 !important; padding-left: 0 !important; padding-right: 0 !important; }
      html [ml-vids] ytmusic-side-aligned-item-renderer :is(#start-items, #end-items) { display: flex !important; align-items: center !important; height: 36px; margin-top: 0 !important; margin-bottom: 0 !important; padding: 0 !important; }
      html [ml-vids] ytmusic-side-aligned-item-renderer yt-sort-filter-sub-menu-renderer { margin-top: 0 !important; margin-bottom: 0 !important; }
      /* an artist's whole Top songs list, like the Top songs on the artist's page (the theme's ytmusic-shelf-renderer rows: keep the two the same) */
      html ytmusic-browse-response:has([ml-tops]) #header > ytmusic-header-renderer .title { font-size: 24px !important; line-height: 32px !important; }
      html [ml-tops] ytmusic-side-aligned-item-renderer { display: none !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer { height: 60px !important; min-height: 0 !important; box-sizing: border-box !important; padding: 6px 8px !important; border: 0 !important; border-radius: 10px !important; transition: background-color .2s ease !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .left-items { width: 48px !important; height: 48px !important; margin-right: 16px !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .left-items :is(ytmusic-thumbnail-renderer, yt-img-shadow, img, ytmusic-item-thumbnail-overlay-renderer) { width: 48px !important; height: 48px !important; border-radius: var(--al-r-song) !important; overflow: hidden; }
      /* the right end, as wide as the thumbs and ⋮ of the artist's page so the columns stand the same: ⋮ in the place of the thumbs down, the checkbox in the place of ⋮ */
      html [ml-tops] ytmusic-responsive-list-item-renderer { position: relative !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .menu { position: relative !important; flex: none !important; width: 126.5px !important; height: 36px !important; overflow: visible !important; pointer-events: none !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .menu ytmusic-like-button-renderer { display: none !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .menu #button-shape { position: absolute !important; left: 38.5px !important; top: 0 !important; margin: 0 !important; opacity: 1 !important; visibility: visible !important; pointer-events: auto !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .menu #button-shape button { outline: none !important; box-shadow: none !important; background: none !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .menu #button-shape button:focus-visible { outline: 2px solid #f1f1f2 !important; outline-offset: -4px !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .menu #button-shape button :is(.yt-spec-touch-feedback-shape, [class*="ouchFeedback"]) { display: none !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .fixed-columns { position: absolute !important; right: 14px !important; top: 0 !important; display: flex !important; align-items: center !important; width: 24px !important; height: 100% !important; margin: 0 !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .fixed-columns > :not(yt-checkbox-renderer) { display: none !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .fixed-columns > yt-checkbox-renderer { display: flex !important; inset: auto !important; margin: 0 !important; z-index: 3 !important; }      /* over the layer YouTube Music puts on the rows while selecting */
      html [ml-tops] ytmusic-responsive-list-item-renderer:not(:hover, [is-multi-select-mode], [is-checked]) .fixed-columns > yt-checkbox-renderer:not(:focus-within) { opacity: 0 !important; }
      html [ml-tops] ytmusic-responsive-list-item-renderer .secondary-flex-columns yt-formatted-string { display: block !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }      /* several artists ended mid-word, without the "…" */
      html [ml-tops] ytmusic-responsive-list-item-renderer .secondary-flex-columns yt-formatted-string > * { display: inline; }
      /* why a release was found: a song in it, or who is on it */
      ytmusic-two-row-item-renderer .details[ml-why]::after { content: attr(ml-why); display: block; margin-top: 3px; font: 400 13px/18px Roboto, "Noto Sans SC", sans-serif; color: rgba(255, 255, 255, .88); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #ml-rel-note { display: none; margin: 16px 24px 32px; color: #a2a2a8; font: 400 14px/20px Roboto, "Noto Sans SC", sans-serif; overflow-wrap: anywhere; }
      #ml-rel-note.on { display: block; }
      /* Sort by: the choices start on one left edge, with the tick in its
         own room beside them. ("html" in front: the theme's own rules come later in the page and won the ties,
         which put the tick on top of the words).
         YouTube Music's button is 48px tall and stuck out under the 40px row, so the words sat 4px too low: now it fills the row */
      html ytmusic-multi-select-menu-renderer tp-yt-paper-listbox#items button.flex-columns { position: relative !important; height: 100% !important; min-height: 0 !important; padding: 0 16px 0 44px !important; justify-content: flex-start !important; }
      html ytmusic-multi-select-menu-renderer tp-yt-paper-listbox#items .icon-column { position: absolute !important; left: 12px !important; top: 50% !important; transform: translateY(calc(-50% - 1px)); margin: 0 !important; }   /* the mark is drawn 1px low in its own box */
      html ytmusic-multi-select-menu-renderer tp-yt-paper-listbox#items .text { text-align: left !important; }`;
    document.head.appendChild(relCss);

    const bar = make("div"), into = make("input"), wipe = make("button", "", "x", "Clear search"), note = make("div");
    bar.id = "ml-rel"; note.id = "ml-rel-note"; note.setAttribute("role", "status");
    bar.innerHTML = html(ICONS.search);
    into.type = "text"; into.placeholder = "Search"; into.spellcheck = false; into.autocomplete = "off";
    bar.append(into, wipe);

    const PAGE = 100;   // cards drawn at a time, like YouTube Music does
    const pageNow = () => document.querySelector("ytmusic-browse-response#browse-page") || document.querySelector("ytmusic-browse-response");
    const gridNow = () => pageNow()?.querySelector("ytmusic-section-list-renderer ytmusic-grid-renderer");
    // an artist's Videos page: a playlist under a plain heading, with music videos instead of songs. Top songs looks the same but has songs
    const kinds = new WeakMap(), rowOf = c => c?.musicResponsiveListItemRenderer;
    function listShelf(want) {      // want: "videos" or "songs"
      const pg = pageNow(); if (!/^VL/.test(pg?.browseId || "") || !pg.data?.contents?.singleColumnBrowseResultsRenderer) return null;
      let kind = kinds.get(pg.data);
      if (!kind) {
        const first = every(pg.data.contents, "musicPlaylistShelfRenderer")[0];
        const types = (first?.contents || []).map(rowOf).filter(Boolean).map(r => every(r.overlay, "musicVideoType")[0] || every(r.flexColumns, "musicVideoType")[0] || "");
        const named = /songs/i.test(runText(pg.data.header?.musicHeaderRenderer?.title));
        const videos = types.length > 0 && types.filter(t => /_(OMV|UGC|OFFICIAL_SOURCE_MUSIC)$/.test(t)).length > types.length * .8 && !named;
        kinds.set(pg.data, kind = { list: first?.playlistId, videos, songs: !videos && (named || /^OLAK5uy_/.test(first?.playlistId || "")) });      // YouTube Music's own lists of an artist's songs start with OLAK5uy_, whatever language the heading is in
      }
      if (!kind[want] || !pg.querySelector("#header > ytmusic-header-renderer")) return null;
      const shelf = pg.querySelector("ytmusic-section-list-renderer ytmusic-playlist-shelf-renderer");
      return shelf?.data && shelf.data.playlistId === kind.list ? shelf : null;
    }
    const vidsShelf = () => listShelf("videos"), topsShelf = () => listShelf("songs");
    const vidsHere = () => vidsShelf() ? pageNow().browseId : "";
    // a page with one plain grid: "UC...|Videos"
    const plainHere = () => { const pg = pageNow(), head = gridNow()?.data?.header?.gridHeaderRenderer; return head && /^UC/.test(pg.browseId || "") && pg.querySelector("#header > ytmusic-header-renderer") ? pg.browseId + "|" + runText(head.title) : ""; };
    const artistHere = () => location.pathname.match(/^\/browse\/MPAD(UC[\w-]{22})/)?.[1] || plainHere() || vidsHere();
    const isPlain = id => id.includes("|");
    const net = () => document.querySelector("ytmusic-app")?.networkManager;
    const every = (o, key, out = []) => { if (o && typeof o === "object") for (const k in o) if (k === key) out.push(o[k]); else every(o[k], key, out); return out; };
    const browseOf = r => r?.navigationEndpoint?.browseEndpoint?.browseId || "";

    const artists = new Map();   // artist id -> what is known about them
    let artist = "", mine = null, own = null, ownFor = null, count = PAGE, whys = new WeakMap(), foundList = [];

    /* kept songs: artist id -> { at, songs: { release's playlist id: [[title, [other artists]], ...] } }, the last 12 artists */
    let store = {};
    try { store = JSON.parse(localStorage.getItem("ml-rel-songs")) || {}; } catch (e) { /* asked for again */ }
    function keep(a) {
      store[a.id] = { at: Date.now(), songs: Object.fromEntries([...a.songs].map(([pl, list]) => [pl, list.map(s => [s.title, s.others])])) };
      const ids = Object.keys(store).sort((x, y) => store[y].at - store[x].at);
      for (const id of ids.slice(12)) delete store[id];
      for (let n = Math.min(ids.length, 12); n > 0; n--) {
        try { localStorage.setItem("ml-rel-songs", JSON.stringify(store)); return; } catch (e) { delete store[ids[n - 1]]; }   // no room: the oldest goes
      }
    }
    const songOf = (title, others) => ({ title, others, t: plainText(title), o: others.map(plainText) });
    function known(id) {
      let a = artists.get(id);
      if (!a) {
        a = { id, name: "", lists: new Map(), guest: [], songs: new Map(), listing: null, looking: false, done: false, failed: false };
        for (const [pl, list] of Object.entries(store[id]?.songs || {})) a.songs.set(pl, list.map(s => songOf(s[0], s[1])));
        artists.set(id, a);
      }
      return a;
    }

    function release(m) {
      const parts = (m.subtitle?.runs || []).map(r => r.text.trim()).filter(t => t && t !== "•");
      const year = parts.find(t => /^(19|20)\d\d$/.test(t)) || "", title = runText(m.title);
      const kind = parts.length > 1 || !year ? plainText(parts[0] || "") : "";
      return { item: { musicTwoRowItemRenderer: m }, id: browseOf(m), title, t: plainText(title), kind, year,
        pl: every(m.thumbnailOverlay, "playlistId")[0] || every(m.menu, "playlistId").find(p => /^OLAK/.test(p)) || "" };
    }
    // every release, in the order the sort button shows. The page without a tab picked lists all kinds
    const sortNow = () => runText(pageNow()?.querySelector("ytmusic-sort-filter-button-renderer")?.data?.title);
    async function listReleases(a, sort) {
      if (a.lists.has(sort)) return;
      const nm = net(), list = [], seen = new Set();
      let res = await nm.fetch("/browse", { browseId: "MPAD" + a.id });
      a.name = plainText(runText(every(res?.header, "title")[0]));
      const options = every(res, "musicMultiSelectMenuItemRenderer"), at = options.findIndex(o => runText(o.title) === sort);
      const sorted = at > 0 && every(options[at], "reloadContinuationData")[0]?.continuation;
      if (sorted) res = await nm.fetch("/browse", { continuation: sorted });
      for (let page = 0; res && page < 30; page++) {
        for (const m of every(res, "musicTwoRowItemRenderer")) { const r = release(m); if (r.id && !seen.has(r.id)) { seen.add(r.id); list.push(r); } }
        a.lists.set(sort, list); if (a.id === artist) show();   // what is there so far
        const next = every(res, "nextContinuationData")[0]?.continuation;
        res = next && await nm.fetch("/browse", { continuation: next });
      }
    }

    // a plain grid: what is on the page, and the rest of its list if YouTube Music hasn't loaded that yet
    async function listPlain(a) {
      if (a.looking || a.done) return;
      const grid = gridNow(), list = [], seen = new Set();
      let res = grid?.data === mine ? own : grid?.data; if (!res) return;
      a.looking = true; a.failed = false;
      try {
        for (let page = 0; res && page < 30; page++) {
          for (const m of every(res, "musicTwoRowItemRenderer")) { const r = release(m), id = r.id || every(m.navigationEndpoint, "videoId")[0]; r.kind = ""; if (id && !seen.has(id)) { seen.add(id); list.push(r); } }
          a.lists.set("", list); if (a.id === artist) show();
          const next = every(res, "nextContinuationData")[0]?.continuation;
          res = next && await net().fetch("/browse", { continuation: next });
        }
        a.done = true;
      } catch (e) { a.failed = true; }
      a.looking = false; show();
    }

    function readSongs(a, res) {
      return (res?.queueDatas || []).map(q => {
        const m = q.content?.playlistPanelVideoRenderer || q.content?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;
        if (!m) return null;
        const runs = m.longBylineText?.runs || [], end = runs.findIndex(r => r.text.trim() === "•");
        const by = (end < 0 ? runs : runs.slice(0, end)).filter(r => r.text.trim() && !/^\s*[,&、]\s*$/.test(r.text));
        return { m, runs, by, song: songOf(runText(m.title), by.filter(r => browseOf(r) !== a.id).map(r => r.text.trim())) };
      }).filter(Boolean);
    }
    // the artist's own list of top songs also has songs that came out under someone else's name
    async function guestSongs(a) {
      const nm = net(), res = await nm.fetch("/browse", { browseId: a.id });
      const top = every(res, "musicShelfRenderer").map(s => every(s.bottomEndpoint, "browseId")[0] || every(s.title, "browseId")[0]).find(id => /^VL/.test(id || ""));
      if (!top) return;
      const have = new Set([...a.lists.values()][0].map(r => r.id)), made = new Map();
      for (const { m, runs, by, song } of readSongs(a, await nm.fetch("/music/get_queue", { playlistId: top.slice(2) }))) {
        const album = runs.find(r => /^MPREb/.test(browseOf(r)));
        if (!album || have.has(browseOf(album)) || !by.some(r => browseOf(r) === a.id)) continue;
        const id = browseOf(album);
        if (made.has(id)) { made.get(id).inside.push(song); continue; }
        const year = runs.at(-1).text, title = album.text;
        made.set(id, { id, title, t: plainText(title), kind: "", year: /^(19|20)\d\d$/.test(year) ? year : "", pl: "", inside: [song], item: { musicTwoRowItemRenderer: { mlSong: m.videoId,      // for its full date (part 27)
          thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: m.thumbnail, thumbnailCrop: "MUSIC_THUMBNAIL_CROP_UNSPECIFIED", thumbnailScale: "MUSIC_THUMBNAIL_SCALE_ASPECT_FILL" } },
          aspectRatio: "MUSIC_TWO_ROW_ITEM_THUMBNAIL_ASPECT_RATIO_SQUARE",
          title: { runs: [{ text: title, navigationEndpoint: album.navigationEndpoint }] },
          subtitle: { runs: [{ text: by[0].text.trim() }, { text: " • " }, { text: year }] },
          navigationEndpoint: album.navigationEndpoint,
        } } });
      }
      a.guest = [...made.values()];
    }
    // the songs of each release, six releases at a time, albums and EPs first. It stops when you leave the page
    async function lookInside(a) {
      if (a.looking || a.done) return;
      a.looking = true; a.failed = false;
      const wanted = () => a.id === artistHere() && into.value.trim();
      try {
        await listReleases(a, sortNow());
        if (!a.guestAsked) { a.guestAsked = true; await guestSongs(a).catch(() => { a.guestAsked = false; }); show(); }
        const all = [...a.lists.values()][0], big = r => r.kind !== "single";
        const todo = all.filter(r => r.pl && !a.songs.has(r.pl)).sort((x, y) => big(y) - big(x));
        let next = 0, missed = 0, fresh = 0;
        await Promise.all([1, 2, 3, 4, 5, 6].map(async () => {
          while (next < todo.length && missed < 8 && wanted()) {
            const r = todo[next++];
            try {
              a.songs.set(r.pl, readSongs(a, await net().fetch("/music/get_queue", { playlistId: r.pl })).map(s => s.song));
              if (++fresh % 25 === 0) show();
            } catch (e) { missed++; }
          }
        }));
        if (fresh) keep(a);
        a.failed = missed > 0; a.done = !missed && next >= todo.length;
      } catch (e) { a.failed = true; }
      a.looking = false; show();
    }

    // every word has to fit the release (name, kind, year) or, together with those, one song in it
    function search(a, asked) {
      const words = plainText(asked).split(/\s+/).filter(Boolean), short = asked.length < 2 && /^[\x00-\x7f]*$/.test(asked);
      const named = [], inside = [];
      const kinds = new Set(["album", "ep", "single"]), kindOf = w => kinds.has(w) ? w : kinds.has(w.replace(/s$/, "")) ? w.replace(/s$/, "") : "";
      const list = a.lists.get(sortNow()) || [...a.lists.values()].at(-1) || [];
      for (const r of [...list, ...a.guest]) {
        const fits = w => {
          const kind = kindOf(w);
          if (kind) return r.kind === kind || r.t.split(/[^\p{L}\p{N}]+/u).includes(w);   // "ep" isn't "sleep"
          return w === r.year || w === r.kind || r.t.includes(w) || (!!a.name && a.name.includes(w) && w.length > 1);
        };
        const left = words.filter(w => !fits(w));
        if (!left.length) { named.push([r, ""]); continue; }
        if (short) continue;
        const hits = (r.inside || a.songs.get(r.pl) || []).filter(s => left.every(w => s.t.includes(w) || s.o.some(o => o.includes(w))));
        if (!hits.length) continue;
        const who = [...new Set(hits.flatMap(s => s.others.filter((_, i) => left.some(w => s.o[i].includes(w)))))];
        const on = hits.length > 1 && r.kind !== "single" ? ` on ${hits.length} songs` : "";
        inside.push([r, who.length ? `With ${who.join(", ")}${on}` : hits.length > 1 ? `${hits[0].title} and ${hits.length - 1} more` : `Song: ${hits[0].title}`]);
      }
      return [...named, ...inside];
    }

    function marks(grid) {
      for (const card of grid.querySelectorAll("ytmusic-two-row-item-renderer")) {
        const why = whys.get(card.data) || "", words = card.querySelector(".details");
        if (words && (words.getAttribute("ml-why") || "") !== why) if (why) words.setAttribute("ml-why", why); else words.removeAttribute("ml-why");
      }
    }
    /* the Videos page: "28M views" for each video, from the queue list of the same playlist */
    const views = new Map(), askedViews = new Set();
    async function askViews(what) {
      const res = await net().fetch("/music/get_queue", what);
      for (const q of res?.queueDatas || []) {
        const m = q.content?.playlistPanelVideoRenderer || q.content?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;
        const runs = m?.longBylineText?.runs || [], at = runs.findIndex(r => r.text.trim() === "•"), v = runs[at + 1];
        if (at >= 0 && v && !v.navigationEndpoint && /\d/.test(v.text) && !/^(19|20)\d\d$/.test(v.text.trim())) views.set(m.videoId, v.text.trim());
      }
    }
    async function wantViews(id, videos) {
      const list = "list:" + id;
      if (!askedViews.has(list)) { askedViews.add(list); await askViews({ playlistId: id.slice(2) }).catch(() => {}); return; }
      if (askedViews.busy) return;
      const left = videos.filter(v => !views.has(v) && !askedViews.has(v)).slice(0, 50);   // videos the first answer didn't have
      if (!left.length) return;
      left.forEach(v => askedViews.add(v)); askedViews.busy = true;
      await askViews({ videoIds: left }).catch(() => {}); askedViews.busy = false;
    }
    /* the Videos page: every picture is fetched as soon as its video is in the list, top ones first, and shown only in its final version */
    const stills = new Map(), stillQueue = [];   // video id -> address of its biggest picture; undefined while it's on its way, "" when there is none
    let fetching = 0;
    function fetchStills() {
      while (fetching < 8 && stillQueue.length) {
        const id = stillQueue.shift(); fetching++;
        (async () => {
          for (const n of VIDEO_SIZES) { const url = `https://i.ytimg.com/vi/${id}/${n}.jpg`; if (await probe(url) > 120) return url; }
          return "";
        })().catch(() => "").then(url => { stills.set(id, url); fetching--; if (vids) for (const r of vids.querySelectorAll("ytmusic-responsive-list-item-renderer")) if (r.data?.playlistItemData?.videoId === id) still(r); fetchStills(); });
      }
    }
    function still(row) {
      const id = row.data?.playlistItemData?.videoId, box = row.querySelector(".left-items"); if (!id || !box) return;
      let pic = box.querySelector(":scope > .ml-still");
      if (!pic) { pic = make("img", "ml-still"); pic.alt = ""; pic.draggable = false; pic.decoding = "sync"; (box.querySelector(":scope > ytmusic-thumbnail-renderer") || box.firstElementChild).after(pic); }
      const url = stills.get(id);
      if (url === undefined && !stills.has(id)) { stills.set(id, undefined); stillQueue.push(id); fetchStills(); }
      row.toggleAttribute("ml-nostill", url === "");   // YouTube Music's own then
      if ((pic.getAttribute("src") || "") === (url || "")) return;
      if (url) { pic.dataset.mlFull = url; pic.src = url; } else pic.removeAttribute("src");
    }
    let vids = null, vidsData = null, vidsLong = 0;
    const asked = new WeakSet();
    function sift() {
      const words = plainText(into.value).split(/\s+/).filter(Boolean), rows = [...vids.querySelectorAll("ytmusic-responsive-list-item-renderer")];
      let found = 0;
      for (const r of rows) {
        const d = r.data, under = r.querySelector(".secondary-flex-columns"), v = views.get(d?.playlistItemData?.videoId) || "";
        if (under && (under.getAttribute("ml-views") || "") !== v) if (v) under.setAttribute("ml-views", v); else under.removeAttribute("ml-views");
        still(r);
        const text = words.length ? plainText((d?.flexColumns || []).map(c => runText(c.musicResponsiveListItemFlexColumnRenderer?.text)).join(" ")) : "";
        const hit = words.length > 0 && words.every(w => text.includes(w)); if (hit) found++;
        if (r.hasAttribute("ml-hit") !== hit) r.toggleAttribute("ml-hit", hit);
      }
      if (vids.hasAttribute("ml-find") !== words.length > 0) vids.toggleAttribute("ml-find", words.length > 0);
      if (words.length && note.previousElementSibling !== vids) vids.after(note);
      const more = (vids.data?.contents || []).some(c => c.continuationItemRenderer);   // YouTube Music loads the rest as the end of the list shows
      say(!words.length || found ? "" : more ? "Looking…" : `Nothing found for “${into.value.trim()}”`);
      return rows;
    }
    function mountVids() {
      const shelf = vidsShelf();
      for (const old of document.querySelectorAll("[ml-vids]")) if (old !== shelf) { old.removeAttribute("ml-vids"); old.removeAttribute("ml-find"); }
      vids = shelf; if (!vids) return false;
      vidsData = vids.data; vidsLong = vids.data.contents?.length;
      const more = vids.querySelector("ytmusic-continuation-item-renderer");   // the rest of the list is asked for now, not at the end of the scroll
      if (more?.data && !asked.has(more.data) && (vidsLong || 0) < 600 && typeof more.onPrescanVisible === "function") { asked.add(more.data); more.onPrescanVisible(); }
      if (!vids.hasAttribute("ml-vids")) vids.setAttribute("ml-vids", "");
      const end = vids.querySelector("ytmusic-side-aligned-item-renderer #end-items");
      bar.classList.remove("mini", "open");
      if (end && bar.parentNode !== end) end.append(bar);
      const rows = sift();
      wantViews(pageNow().browseId, rows.map(r => r.data?.playlistItemData?.videoId).filter(Boolean));
      return true;
    }
    function say(text) { if (note.textContent !== text) note.textContent = text; note.classList.toggle("on", !!text); }
    function putBack() {
      const grid = gridNow();
      if (mine && grid && grid === ownFor && grid.data === mine) { grid.data = own; whys = new WeakMap(); marks(grid); }
      mine = own = ownFor = null; foundList = []; say("");
    }
    function show() {
      if (vids) return void sift();
      const grid = gridNow(), asked = into.value.trim();
      if (!artist || artist !== artistHere() || !grid) return;
      if (!asked) return putBack();
      const a = known(artist);
      if (note.previousElementSibling !== grid) grid.after(note);
      if (grid !== ownFor || grid.data !== mine) { own = grid.data; ownFor = grid; mine = null; }   // a new list from YouTube Music (another sort)
      if (!a.lists.size) return say(a.failed ? "Couldn't load this artist's releases. Try again in a moment." : "Looking…");
      const found = search(a, asked), same = mine && mine.items.length === Math.min(count, found.length) && mine.items.every((it, i) => it === found[i][0].item);
      foundList = found; whys = new WeakMap(found.map(([r, why]) => [r.item.musicTwoRowItemRenderer, why]));
      if (!same) grid.data = mine = { ...(own?.header && { header: own.header }), items: found.slice(0, count).map(([r]) => r.item) };
      marks(grid);
      const total = [...a.lists.values()][0].filter(r => r.pl).length;
      if (isPlain(a.id)) return say(found.length ? "" : a.looking ? "Looking…" : `Nothing found for “${asked}”`);
      say(a.looking && !a.done ? `${found.length ? "Still looking" : "Looking"} through the songs… ${total ? Math.min(99, Math.floor(a.songs.size / total * 100)) : 0}%`
        : a.failed ? "Some releases couldn't be looked through. Search again in a moment to finish."
        : found.length ? "" : `Nothing found for “${asked}”`);
    }
    // the first letters: get the list, then the songs
    function start() {
      if (vids) return;
      const a = known(artist), sort = sortNow();
      if (isPlain(artist)) return void listPlain(a);
      if (a.lists.size && !a.lists.has(sort) && a.sorting !== sort) { a.sorting = sort; listReleases(a, sort).then(show, () => {}).finally(() => { a.sorting = ""; }); }
      lookInside(a);
    }
    let wait = 0;
    function changed() {
      bar.classList.toggle("typed", !!into.value); count = PAGE;
      clearTimeout(wait); wait = setTimeout(() => { if (into.value.trim()) start(); show(); }, into.value ? 150 : 0);
    }
    function empty() { into.value = ""; bar.classList.remove("typed"); clearTimeout(wait); putBack(); if (vids) sift(); }
    // only the icon beside the sort button: it is open while you type or while there is something in it
    function fit() {
      const top = document.querySelector("ytmusic-nav-bar ytmusic-search-box .search-box"), glass = top?.querySelector("yt-icon svg, yt-icon")?.getBoundingClientRect(), field = top?.querySelector("input");
      const right = bar.getBoundingClientRect().right, tabs = bar.closest("ytmusic-side-aligned-item-renderer")?.querySelector("#start-items ytmusic-chip-cloud-chip-renderer:last-of-type")?.getBoundingClientRect().right || 0;
      let wide = 220, gap = 10;
      if (glass?.width) {
        wide = right - (glass.left + glass.right) / 2 + 22;      // 14px inside the bar and half of its own icon
        gap = Math.min(24, Math.max(10, field.getBoundingClientRect().left + parseFloat(getComputedStyle(field).paddingLeft) - (glass.left + glass.right) / 2 - 8));
      }
      bar.style.setProperty("--ml-rel-w", Math.max(150, Math.min(wide, right - tabs - 16)) + "px");
      bar.style.setProperty("--ml-rel-gap", gap + "px");
    }
    function openUp() {
      const open = bar.classList.contains("mini") && (document.activeElement === into || !!into.value);
      if (open) fit();
      if (bar.classList.contains("open") !== open) bar.classList.toggle("open", open);
    }
    into.addEventListener("focus", openUp);
    into.addEventListener("blur", () => { if (!into.value.trim()) empty(); openUp(); });
    addEventListener("resize", openUp);
    into.addEventListener("input", changed);
    wipe.addEventListener("click", () => { empty(); into.focus(); });
    bar.addEventListener("mousedown", e => { if (e.target !== into) { e.preventDefault(); into.focus(); } });
    for (const ev of ["keydown", "keyup", "keypress"]) into.addEventListener(ev, e => {
      e.stopPropagation();   // typing isn't a YouTube Music shortcut
      if (ev === "keydown" && e.key === "Escape" && !e.isComposing) { if (into.value) empty(); else into.blur(); }
    });
    // a tab: back to that tab's own list
    document.addEventListener("click", e => {
      if (into.value && e.target instanceof Element && e.target.closest("ytmusic-side-aligned-item-renderer ytmusic-chip-cloud-chip-renderer")) empty();
    }, true);
    // more cards near the end of the page
    window.addEventListener("scroll", () => {
      if (!mine || foundList.length <= mine.items.length || document.documentElement.scrollHeight - scrollY - innerHeight > 1200) return;
      count = mine.items.length + PAGE; show();
    }, { passive: true });

    function mountRel() {
      const id = artistHere();
      if (id && vidsShelf() && id !== artist) { empty(); artist = id; into.title = "Titles and names on this page"; into.setAttribute("aria-label", "Search these videos"); }
      if (mountVids()) return;
      if (!id && /^VL/.test(artist)) { empty(); artist = ""; }   // the next visit starts without the old search
      if (!id) { if (mine) putBack(); bar.remove(); note.remove(); return; }
      const sort = pageNow()?.querySelector("ytmusic-side-aligned-item-renderer #end-items ytmusic-sort-filter-button-renderer");
      const plain = isPlain(id), head = plain && gridNow()?.querySelector(":scope > #header");
      if (plain ? !head : !sort) return;
      if (id !== artist) {
        empty(); artist = id;
        into.title = plain ? "Names on this page" : "Songs, albums, EPs, years and other artists";
        into.setAttribute("aria-label", plain ? "Search this page" : "Search this artist's songs, albums, EPs, years and other artists");
      }
      if (bar.classList.contains("mini") === plain) bar.classList.toggle("mini", !plain);
      if (plain) { if (bar.parentNode !== head) head.append(bar); }
      else if (sort.previousElementSibling !== bar) sort.before(bar);
      openUp();
      if (!into.value.trim()) return;
      const grid = gridNow();
      if (grid && (grid !== ownFor || grid.data !== mine || note.previousElementSibling !== grid)) { start(); show(); }
      else if (grid) marks(grid);
    }
    let tops = null;
    // YouTube Music sends these rows without a checkbox. Its row can draw one: it only has to be told, in the words it uses on the full list,
    // which song it is and which list it comes from. Selecting, and the bar that opens then, are YouTube Music's own
    const packed = (n, bytes) => [n << 3 | 2, bytes.length, ...bytes], chars = t => [...t].map(c => c.charCodeAt(0));
    function boxes(shelf) {
      const list = /^VL([\w-]+)$/.exec(shelf.data.bottomEndpoint?.browseEndpoint?.browseId || "")?.[1]; if (!list) return;
      const from = btoa(String.fromCharCode(8, 2, ...packed(2, chars(list))));
      if (!shelf.data.contentsMultiSelectable && typeof shelf.set === "function") shelf.set("data.contentsMultiSelectable", true);      // Shift + click takes a whole stretch
      [...shelf.querySelectorAll("#contents > ytmusic-responsive-list-item-renderer")].forEach((row, index) => {
        const d = row.data, id = (d?.mlBase || d)?.playlistItemData?.videoId; if (!/^[\w-]{11}$/.test(id || "") || d.multiSelectCheckbox) return;
        const box = { checkboxRenderer: { checkedState: "CHECKBOX_CHECKED_STATE_UNCHECKED", onSelectionChangeCommand: { updateMultiSelectStateCommand: {
          multiSelectParams: from, multiSelectItem: btoa(String.fromCharCode(...packed(1, packed(1, chars(id))))), index } } } };
        if (d.mlBase) d.mlBase.multiSelectCheckbox = box;      // the row as it was, for when another version is shown (part 33)
        d.multiSelectCheckbox = box; redraw(row, d);
      });
    }
    function mountTops() {
      tops = topsShelf();
      for (const old of document.querySelectorAll("[ml-tops]")) if (old !== tops && (old.localName !== "ytmusic-shelf-renderer" || !/^UC/.test(pageNow()?.browseId || ""))) old.removeAttribute("ml-tops");
      if (tops && !tops.hasAttribute("ml-tops")) tops.setAttribute("ml-tops", "");
      // the short list on the artist's own page has the same right end
      const pg = pageNow(), brief = /^UC/.test(pg?.browseId || "") && pg.querySelector("ytmusic-section-list-renderer ytmusic-shelf-renderer");
      if (!brief || !brief.data) return;
      if (!brief.hasAttribute("ml-tops")) brief.setAttribute("ml-tops", "short");
      boxes(brief);
    }
    dress.push(mountTops); setInterval(() => { if (tops !== topsShelf()) mountTops(); }, 50); setInterval(mountTops, 400);
    dress.push(mountRel); setInterval(mountRel, 300);
    setInterval(() => { if (vids !== vidsShelf() || (vids && (vids.data !== vidsData || vids.data.contents?.length !== vidsLong))) mountRel(); }, 50);   // cards from the start, not a list first, and no cards on the next page
  }

  /* ---------- 24. Reverse, next to Sort on your own playlists ----------
     Turns the saved order of the playlist around: the last song becomes the first, and so on. Only on playlists you can edit. Pressing it again puts the old order back.
     YouTube Music has no "reverse", so every song is moved to right before the next one in the new
     order, many moves to a request. That gives the new order whatever the old one was, so after a lost
     connection the same moves are simply sent again: the new order is kept in this browser until it is
     all saved, and the button then says "Finish reversing". */
  {
    const revCss = document.createElement("style");
    revCss.textContent = `
      html ytmusic-side-aligned-item-renderer #start-items:has(> #ml-rev) { display: flex; align-items: flex-start; gap: 4px; }   /* Sort has its own 24px after it */
      #ml-rev { position: relative; flex: none; display: inline-flex; align-items: center; height: 24px; margin: 0; padding: 0; border: 0; background: none; color: #f1f1f2; font: 500 14px/24px Roboto, "Noto Sans", sans-serif; white-space: nowrap; cursor: pointer; transition: opacity .2s; }
      #ml-rev::before { content: ""; position: absolute; inset: -8px -10px; }   /* easier to hit; nothing shows on hover, like Sort */
      #ml-rev:focus-visible { outline: 2px solid #f1f1f2; outline-offset: -1px; border-radius: 4px; }
      #ml-rev svg { display: block; width: 20px; height: 20px; margin-right: 10px; pointer-events: none; }
      #ml-rev[aria-disabled="true"] { opacity: .6; cursor: default; }`;
    document.head.appendChild(revCss);
    const rev = make("button"), revText = make("span"); rev.id = "ml-rev";
    rev.innerHTML = html(line('<path d="M4.5 13.5v-11M1.5 5.5l3-3 3 3M11.5 2.5v11M8.5 10.5l3 3 3-3"/>'));
    revText.setAttribute("aria-live", "polite"); rev.append(revText);

    const KEY = "ml-reverse", STEP = 100;      // moves in one request
    const rowOf = c => c?.musicResponsiveListItemRenderer;
    const songId = c => rowOf(c)?.playlistItemData?.playlistSetVideoId;
    const pause = ms => new Promise(r => setTimeout(r, ms));
    const unsaved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
    function keepOrder(id, order) { const all = unsaved(); if (order) all[id] = order; else delete all[id]; try { localStorage.setItem(KEY, JSON.stringify(all)); } catch {} }
    const shelfNow = () => document.querySelector("ytmusic-browse-response:not([hidden]) #secondary ytmusic-playlist-shelf-renderer");
    const freshShelf = async id => all(await tube("/browse", { browseId: "VL" + id }), "musicPlaylistShelfRenderer")[0];

    // every song, in the order the page shows: what is on the page, then the rest that hasn't loaded yet
    async function everySong(contents) {
      const items = [], seen = new Set();
      for (let part = contents; part;) {
        items.push(...part.filter(rowOf));
        const more = all(part.filter(c => c.continuationItemRenderer), "continuationCommand")[0]?.token;
        if (!more || seen.has(more)) break;
        seen.add(more);
        part = all(await tube("/browse", { continuation: more }), "continuationItems")[0];
        if (!part) throw new Error("the rest of the songs didn't load");      // never turn half a list
      }
      if (items.some(c => !songId(c))) throw new Error("a song without its place in the playlist");
      return items;
    }
    async function send(id, actions, params) {
      for (let tries = 0; ; tries++) {
        try {
          const r = await tube("/browse/edit_playlist", { playlistId: id, actions, ...(params && { params }) });
          if (r?.status === "STATUS_SUCCEEDED") return;
          throw new Error(r?.status || "no answer");
        } catch (e) { if (tries === 2) throw e; await pause(1000 * (tries + 1)); }
      }
    }
    // YouTube Music needs a few seconds before it shows the new order itself
    async function saved(id, order) {
      for (let i = 0; i < 12; i++) {
        await pause(i ? 1500 : 800);
        const shelf = await freshShelf(id).catch(() => null), first = shelf?.contents.map(songId).filter(Boolean);
        if (first?.length && first.every((s, n) => s === order[n])) return shelf;
      }
      return null;
    }

    let busy = "", failed = "";
    async function reverse(id, shelf) {
      busy = id; failed = ""; mountRev();
      const here = () => shelf.isConnected && shelfNow() === shelf && shelf.data?.playlistId === id;
      const was = { ...shelf.data, contents: [...shelf.data.contents] };
      try {
        const items = await everySong(was.contents), byId = new Map(items.map(c => [songId(c), c]));
        const half = unsaved()[id];
        // half done last time: the same order again, without songs removed since, new ones on top
        const had = new Set(half), order = half ? [...[...byId.keys()].filter(s => !had.has(s)).reverse(), ...half.filter(s => byId.has(s))] : [...byId.keys()].reverse();
        if (order.length < 2) { keepOrder(id); return; }
        // the page turns at once; saving a long list takes a while (244 songs: 17 seconds)
        if (here()) shelf.data = { ...was, contents: order.slice(0, 100).map(s => byId.get(s)).filter(Boolean) };
        const actions = [];
        for (let i = order.length - 2; i >= 0; i--) actions.push({ action: "ACTION_MOVE_VIDEO_BEFORE", setVideoId: order[i], movedSetVideoIdSuccessor: order[i + 1] });
        keepOrder(id, order);
        // sorted by newest, oldest or votes: YouTube Music would ignore the new order until it is back on its own ("Manual ordering")
        const own = all(was.header, "subMenuItems")[0]?.find(o => all(o, "playlistVideoOrder")[0] === 0);
        if (own && !own.selected) await send(id, own.serviceEndpoint.playlistEditEndpoint.actions, own.serviceEndpoint.playlistEditEndpoint.params);
        for (let i = 0; i < actions.length; i += STEP) await send(id, actions.slice(i, i + STEP));
        keepOrder(id);
        const fresh = await saved(id, order);
        // its own list, or else ours with every song in it, so the next press has them all
        if (here()) shelf.data = fresh || { ...was, contents: order.map(s => byId.get(s)).filter(Boolean) };
      } catch (e) {
        console.info("Musicleaner reverse:", e); failed = id;
        if (here()) shelf.data = was;      // not saved: back to what it was
      }
      finally { busy = ""; mountRev(); }
    }
    rev.addEventListener("click", () => {
      const shelf = shelfNow(), id = shelf?.data?.playlistId;
      if (id && !busy) reverse(id, shelf);
    });

    function mountRev() {
      const shelf = shelfNow(), d = shelf?.data, id = d?.playlistId;
      const place = shelf?.querySelector("ytmusic-side-aligned-item-renderer #start-items");
      const mine = id && id !== "LM" && place?.querySelector("yt-sort-filter-sub-menu-renderer") && d.contents?.filter(rowOf).length > 1
        && all(d.header, "playlistEditEndpoint").length > 0 && songId(d.contents.find(rowOf));
      if (!mine) { rev.remove(); return; }
      if (rev.parentNode !== place || rev.nextElementSibling) place.append(rev);
      const text = busy === id ? "Reversing…" : unsaved()[id] ? "Finish reversing" : failed === id ? "Try again" : "Reverse";
      if (revText.textContent !== text) revText.textContent = text;
      rev.title = failed === id ? "YouTube Music didn't take it. Press to try again" : text === "Reverse" ? "Last song first. Press again to put it back" : "";
      rev.setAttribute("aria-disabled", String(!!busy));
    }
    dress.push(mountRev); setInterval(mountRev, 300);
  }

  /* ---------- 25. Musicleaner settings: the mop left of the search ----------
     A mop icon left of the search bar opens Musicleaner's settings, with three pages: About, Feedback and Settings. Same size, line weight and distance from the search
     as the cast icon on the other side. It opens a card with the three names; each opens its page in the same card. To fill a page, put its content in #ml-set > [data-page="About"] > .body, in place of the "Nothing here yet" line. */
  {
    const setCss = document.createElement("style");
    setCss.textContent = `
      html ytmusic-nav-bar .center-content { overflow: visible !important; }
      #ml-mop { position: absolute; z-index: 1; right: calc(100% + 10px); top: 50%; width: 40px; height: 40px; margin: -20px 0 0; padding: 8px; box-sizing: border-box; border: 0; border-radius: 50%; background: none; color: #fff; cursor: pointer; }
      /* no bubble behind it, hovered or open */
      #ml-mop:focus-visible { outline: 2px solid #f1f1f2; }
      #ml-mop svg { display: block; width: 24px; height: 24px; transition: transform .22s cubic-bezier(.2, .8, .2, 1); }
      #ml-mop:hover svg { transform: rotate(-8deg); }
      #ml-set { position: fixed; z-index: 103; box-sizing: border-box; width: 300px; max-height: calc(100vh - 180px); overflow: auto; padding: 16px 18px 12px; outline: none; background: #242429; color: #f1f1f2; border-radius: 14px; box-shadow: 0 2px 6px rgba(0, 0, 0, .45), 0 8px 24px 2px rgba(0, 0, 0, .65); font-family: Roboto, "Noto Sans", sans-serif;
        opacity: 0; visibility: hidden; pointer-events: none; transform: translateY(-8px); transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .22s; }
      #ml-set.open { opacity: 1; visibility: visible; pointer-events: auto; transform: none; transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s; }
      #ml-set > [hidden] { display: none; }
      #ml-set > section { animation: ml-set-in .18s ease-out; }
      @keyframes ml-set-in { from { opacity: 0; transform: translateX(var(--from, 0)); } }
      #ml-set b { display: block; font: 700 15px/20px Roboto, sans-serif; }
      #ml-set button { border: 0; background: none; color: inherit; cursor: pointer; }
      #ml-set button:focus-visible { outline: 2px solid #f1f1f2; outline-offset: -2px; }
      #ml-set svg { display: block; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
      #ml-set .go { display: flex; align-items: center; justify-content: space-between; box-sizing: border-box; width: calc(100% + 20px); height: 40px; margin: 0 -10px; padding: 0 6px 0 10px; border-radius: 10px; font: 400 14px/20px Roboto, sans-serif; text-align: left; }
      #ml-set b + .go { margin-top: 8px; }
      #ml-set .go:hover { background: rgba(255, 255, 255, .07); }
      #ml-set .go svg { color: #a2a2a8; }
      #ml-set .back { display: flex; align-items: center; gap: 8px; margin: 0 0 0 -6px; padding: 0 6px 0 0; border-radius: 6px; }
      #ml-set .body { padding: 12px 0 6px; }
      #ml-set p { margin: 0; font: 400 14px/20px Roboto, sans-serif; color: #a2a2a8; }
      #ml-set > [data-page="About"] p { line-height: 21px; color: #dcdce0; text-wrap: pretty; }
      #ml-set > [data-page="About"] .contact { margin-top: 12px; }
      #ml-set > [data-page="About"] .contact a { color: #fff; text-decoration: none; }
      #ml-set > [data-page="About"] .contact a:hover { text-decoration: underline; }
      #ml-set > [data-page="About"] .contact a:focus-visible { outline: 2px solid #f1f1f2; outline-offset: 2px; border-radius: 2px; }
      #ml-set > [data-page="About"] .credit { font-style: italic; color: #a2a2a8; white-space: nowrap; }
      #ml-set .foot { display: flex; align-items: center; justify-content: space-between; margin-top: 14px; }
      #ml-set .foot a { flex: none; height: 36px; padding: 0 14px; border-radius: 999px; background: rgba(255, 255, 255, .1); color: #f1f1f2; font: 700 13px/36px Roboto, "Noto Sans", sans-serif; text-decoration: none; transition: background-color .18s; }
      #ml-set .foot a:hover { background: rgba(255, 255, 255, .16); }
      #ml-set .foot a:focus-visible { outline: 2px solid #f1f1f2; outline-offset: 2px; }
      #ml-set .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      #ml-set .kinds label { display: block; min-height: 0; margin: 0; }
      #ml-set .kinds input { position: absolute; opacity: 0; pointer-events: none; }
      #ml-set .kinds span { display: block; height: 36px; border-radius: 10px; background: rgba(255, 255, 255, .08); font: 500 14px/36px Roboto, "Noto Sans", sans-serif; text-align: center; cursor: pointer; transition: background-color .18s, color .18s; }
      #ml-set .kinds span:hover { background: rgba(255, 255, 255, .13); }
      #ml-set .kinds input:checked + span { background: #f1f1f2; color: #18181b; }
      #ml-set .kinds input:focus-visible + span { outline: 2px solid #f1f1f2; outline-offset: 2px; }
      #ml-set textarea { display: block; box-sizing: border-box; width: 100%; height: 120px; margin: 10px 0 0; padding: 10px 12px; resize: none; border: 0; outline: 0; border-radius: 10px; background: rgba(255, 255, 255, .08); color: #f1f1f2; font: 400 14px/20px Roboto, "Noto Sans", sans-serif; scrollbar-width: none; }
      #ml-set textarea::placeholder { color: #a2a2a8; }
      #ml-set textarea:focus { background: rgba(255, 255, 255, .12); }
      #ml-set .send { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; }
      #ml-set .send i { font: 400 13px/18px Roboto, "Noto Sans", sans-serif; color: #a2a2a8; }
      #ml-set .send button { flex: none; height: 34px; padding: 0 16px; border-radius: 999px; background: #f1f1f2; color: #18181b; font: 500 14px/34px Roboto, "Noto Sans", sans-serif; transition: opacity .18s; }
      #ml-set .send button:disabled { opacity: .35; cursor: default; }
      #ml-set .send button:focus-visible { outline-offset: 2px; }
      @media (prefers-reduced-motion: reduce) { #ml-mop, #ml-mop svg, #ml-set, #ml-set.open { transition: none; } #ml-set > section { animation: none; } }`;
    document.head.appendChild(setCss);
    const mop = document.createElement("button");
    mop.id = "ml-mop"; mop.type = "button"; mop.title = "Musicleaner";
    mop.setAttribute("aria-label", "Musicleaner"); mop.setAttribute("aria-haspopup", "dialog"); mop.setAttribute("aria-expanded", "false");
    mop.innerHTML = html('<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><g transform="translate(.9 -.4) rotate(42 12 12)"><path d="M12-1.8v10"/><path stroke-width="2.6" d="M8.3 9.2h7.4"/><path stroke-width="1.5" d="M7.7 12.2C7.4 15 5.4 16.4 5 20M9.85 12.5c-.1 3.3-1.3 5-1.4 8.9M12 12.6V22M14.15 12.5c.1 3.3 1.3 5 1.4 8.9M16.3 12.2c.3 2.8 2.3 4.2 2.7 7.8"/></g></svg>');
    const card = document.createElement("div");
    card.id = "ml-set"; card.tabIndex = -1; card.inert = true; card.setAttribute("role", "dialog"); card.setAttribute("aria-label", "Musicleaner");
    const PAGES = ["About", "Feedback", "Settings"];
    card.innerHTML = html(`<section data-page=""><b>Musicleaner</b>${PAGES.map(n => `<button type="button" class="go" data-to="${n}">${n}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg></button>`).join("")}</section>`
      + PAGES.map(n => `<section data-page="${n}" hidden><button type="button" class="back" data-to="" aria-label="${n}, back to Musicleaner"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6-6 6 6 6"/></svg><b>${n}</b></button><div class="body"><p>Nothing here yet.</p></div></section>`).join(""));
    card.querySelector('[data-page="About"] p').textContent = "This extension was originally a personal music service called Allegro. But playing music takes rights I don't have, and people don't have mp3 files of their songs. So I made Musicleaner, to give users an enhanced experience while browsing the library of YouTube Music.";
    const contact = document.createElement("p"), mail = document.createElement("a"); contact.className = "contact";
    mail.textContent = "jxenogamy@gmail.com"; mail.href = "mailto:" + mail.textContent; mail.target = "_blank"; mail.rel = "noopener";      // Gmail as the mail program would replace the page, and stop the song
    contact.append("Contact Me: ", mail);
    const credit = document.createElement("p"); credit.className = "credit"; credit.textContent = "Designed with Claude";
    // bottom right
    const foot = document.createElement("div"), hub = document.createElement("a"); foot.className = "foot";
    hub.textContent = "View on GitHub"; hub.href = "https://github.com/BT52O/Musicleaner"; hub.target = "_blank"; hub.rel = "noopener"; foot.append(credit, hub);
    card.querySelector('[data-page="About"] > .body').append(contact, foot);
    /* Feedback: a kind (the four choices of the form), then a text box, then it goes to Musicleaner's Google Form. Only those two
       things are sent. The page can't reach Google Forms itself: the extension's background part does (src/feedback.js). */
    {
      const page = card.querySelector('[data-page="Feedback"] > .body');
      page.innerHTML = html(`<form><div class="kinds" role="radiogroup" aria-label="Kind of feedback">${["Issue", "Suggestion", "Feedback", "Other"].map(k => `<label><input type="radio" name="ml-kind" value="${k}"><span>${k}</span></label>`).join("")}</div>
        <textarea rows="5" maxlength="4000" placeholder="Write your feedback" aria-label="Your feedback"></textarea><div class="send"><i role="status"></i><button type="submit" disabled>Submit</button></div></form>`);
      const form = page.querySelector("form"), text = page.querySelector("textarea"), send = page.querySelector(".send button"), say = page.querySelector("i");
      const kind = () => form.querySelector("input:checked")?.value || "";
      let sending = false;
      const ready = () => { send.disabled = sending || !kind() || !text.value.trim(); };
      form.addEventListener("input", () => { say.textContent = ""; ready(); });
      const deliver = v => new Promise(done => {
        const id = "feedback-" + Date.now(), end = ok => { clearTimeout(late); document.removeEventListener("ml-cover-answer", hear); done(ok); };
        const hear = e => { try { const a = JSON.parse(e.detail); if (a.id === id) end(a.r === true); } catch { /* not ours */ } };
        const late = setTimeout(() => end(false), 25000);
        document.addEventListener("ml-cover-answer", hear);
        document.dispatchEvent(new CustomEvent("ml-cover-ask", { detail: JSON.stringify({ id, feedback: true, v }) }));
      });
      form.addEventListener("submit", async e => {
        e.preventDefault(); ready(); if (send.disabled) return;
        sending = true; text.readOnly = true; ready(); say.textContent = "Sending…";
        const ok = await deliver({ kind: kind(), text: text.value.trim() });
        sending = false; text.readOnly = false;
        if (ok) form.reset();      // not sent: what was written stays
        say.textContent = ok ? "Sent. Thank you!" : "Not sent. Please try again.";
        ready();
      });
    }
    function showPage(name) {
      const was = card.querySelector("section:not([hidden])").dataset.page;
      for (const s of card.children) s.hidden = s.dataset.page !== name;
      card.style.setProperty("--from", name ? "12px" : was ? "-12px" : "0px"); card.scrollTop = 0;
      return was;
    }
    card.addEventListener("click", e => {
      const to = e.target.closest("[data-to]")?.dataset.to; if (to === undefined) return;
      const was = showPage(to);
      card.querySelector(to ? "section:not([hidden]) .back" : `[data-to="${was}"]`).focus({ preventScroll: true });
    });
    document.body.appendChild(card);
    const isOpen = () => card.classList.contains("open");
    function openSet(on) {
      if (on) {      // always starts at the three names; centred under the mop, 12px below the search like the queue card
        showPage(""); card.style.setProperty("--from", "0px");
        const r = mop.getBoundingClientRect(), s = mop.parentNode.getBoundingClientRect();
        card.style.left = Math.max(8, Math.min(r.left + r.width / 2 - 150, innerWidth - 308)) + "px";
        card.style.top = Math.round((s.top + s.bottom) / 2 + 31) + "px";
      }
      card.classList.toggle("open", on); card.inert = !on; mop.setAttribute("aria-expanded", String(on));
      if (on) card.focus({ preventScroll: true });
    }
    mop.addEventListener("click", e => { e.stopPropagation(); openSet(!isOpen()); });
    card.addEventListener("keydown", e => { if (e.key === "Escape") { openSet(false); mop.focus(); } e.stopPropagation(); });      // keys in the card don't steer the song
    document.addEventListener("pointerdown", e => { if (isOpen() && !card.contains(e.target) && !mop.contains(e.target)) openSet(false); }, true);
    addEventListener("resize", () => openSet(false));
    const mountMop = () => {
      const place = document.querySelector("ytmusic-nav-bar .center-content");
      if (place && mop.parentNode !== place) place.prepend(mop);
    };
    dress.push(mountMop); setInterval(mountMop, 300);
  }

  /* ---------- 27. full release dates ----------
     Dates in full, such as Aug. 26, 2024. YouTube Music only sends the year. The full date is in the description YouTube writes for every song it gets from a
     label ("Released on: 2019-08-23"), so that is asked for, a few hundred bytes a song. Some labels leave it out; then
     the covers script (3.79 or later) asks Deezer for the album named there, and after that this one asks Apple Music, whose
     dates run a day early for releases from East Asia (midnight there is the day before in California), so not for those.
     A date only counts when its year is the year YouTube Music shows and artist and album are the same; January 1 is what labels fill in when they don't know the day.
     In all other cases the year stays: never a guess. Only what is on the screen is looked up, and it is remembered. */
  const MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.", "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec."];
  const fullDate = (() => {
    const KEY = "ml-dates", AGAIN = 14, today = Math.floor(Date.now() / 864e5);      // nothing found: asked again after two weeks
    let found; try { found = new Map(Object.entries(JSON.parse(localStorage.getItem(KEY)) || {})); } catch { found = new Map(); }
    for (const [id, d] of found) if (d <= today - AGAIN + 1) found.delete(id);      // not found while Deezer couldn't be asked: a new covers script counts at once (Boss Bitch stood there with "2020", 2026-12-26)
    let saving = 0;
    const save = (id, v) => {
      found.set(id, v);
      saving ||= setTimeout(() => { saving = 0; try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...found].slice(-5000)))); } catch { /* no room */ } }, 1000);
    };
    const wait = ms => new Promise(r => setTimeout(r, ms));
    // the newest question first: that is what is on the screen now. A service that refuses gets a minute's rest, then longer
    function line(atOnce, pause) {
      const todo = []; let busy = 0, rest = 0, until = 0;
      const next = () => {
        while (busy < atOnce && todo.length) {
          const { job, ok, no } = todo.pop(); busy++;
          (async () => {
            if (until > Date.now()) await wait(until - Date.now());
            try { ok(await job()); rest = 0; } catch (e) { rest = Math.min(rest * 2 || 6e4, 18e5); until = Date.now() + rest; no(e); }
            if (pause) await wait(pause);
            busy--; next();
          })();
        }
      };
      return job => new Promise((ok, no) => { todo.push({ job, ok, no }); next(); });
    }
    const youtube = line(4, 0), apple = line(1, 3200);      // Apple allows about 20 questions a minute
    const json = async (url, init) => { const r = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(12000), ...init }); if (!r.ok) throw new Error(r.status); return r.json(); };
    const FIELDS = "contents.twoColumnWatchNextResults(playlist.playlist.totalVideos,results.results.contents.videoSecondaryInfoRenderer.attributedDescription.content)";
    const describe = id => youtube(async () => {
      const j = await json("/youtubei/v1/next?prettyPrint=false&fields=" + FIELDS, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: "2.20261214.01.00", hl: "en", gl: "US" } }, ...(/^OLAK/.test(id) ? { playlistId: id } : { videoId: id }) }) });
      return { text: all(j, "attributedDescription")[0]?.content || "", tracks: all(j, "totalVideos")[0] || 0 };
    });
    const plain = s => s.normalize("NFKC").toLowerCase().replace(/ - (single|ep)$/, "").replace(/\s*[([][^)\]]*remaster[^)\]]*[)\]]/g, "").replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, "");
    const albums = new Map();      // the same album is asked for once
    function onApple(artist, album, year) {
      const key = [artist, album, year].join("\n");
      if (!albums.has(key)) {
        const p = apple(async () => {
          const j = await json("https://itunes.apple.com/search?" + new URLSearchParams({ term: artist + " " + album, entity: "album", limit: 25, country: "US" }));
          const days = new Set((j.results || []).filter(r => plain(r.collectionName || "") === plain(album) && plain(r.artistName || "").includes(plain(artist)) && good(r.releaseDate?.slice(0, 10), year)).map(r => r.releaseDate.slice(0, 10)));
          return days.size === 1 ? [...days][0] : "";      // two different days: can't tell which
        });
        p.catch(() => albums.delete(key)); albums.set(key, p);
      }
      return albums.get(key);
    }
    const onDeezer = v => new Promise(done => {      // null: no covers script, an old one, or Deezer didn't answer
      const id = ++asks, stop = setTimeout(() => { waiting.delete(id); done(null); }, 45e3);
      waiting.set(id, r => { clearTimeout(stop); done(r); });
      document.dispatchEvent(new CustomEvent("ml-cover-ask", { detail: JSON.stringify({ id, v, date: true }) }));
    });
    const deezer = line(2, 300);      // it allows 50 questions in 5 seconds
    const EAST = /japan|korea|china|taiwan|hong kong|[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/i;
    async function elsewhere(from, artist, album, year, tracks) {
      const r = await deezer(() => onDeezer({ artist, album, year, tracks }));
      const day = good(r?.day, year) ? r.day : EAST.test(from + artist + album) ? "" : await onApple(artist, album, year);
      return day || (r ? today : today - AGAIN + 1);      // without Deezer: asked again tomorrow
    }
    const good = (d, year) => /^\d{4}-\d\d-\d\d$/.test(d || "") && d.startsWith(year) && !d.endsWith("-01-01");
    const asking = new Set();
    async function find(id, year) {
      asking.add(id);
      try {
        const { text, tracks } = await describe(id), day = (text.match(/^Released on: ?(\d{4}-\d\d-\d\d)/m) || [])[1];
        if (good(day, year)) save(id, day);
        else {
          // "Provided to YouTube by … / Song · Artist · Artist / Album / ℗ …"
          const [from, song, album] = text.split(/\n\s*\n/), artist = song?.split(" · ")[1]?.trim();
          const known = /^Provided to YouTube by /.test(from) && artist && plain(artist) && album && plain(album);
          save(id, known ? await elsewhere(from, artist, album.trim(), year, tracks) : today);
        }
        asking.delete(id);
      } catch { setTimeout(() => asking.delete(id), 6e4); }
    }
    // "Aug. 26, 2024", or "" while it isn't known. id = a song's video id or an album's playlist id (OLAK…)
    return (id, year, look = true) => {
      const d = id && found.get(id);
      if (typeof d === "string") { const [y, m, day] = d.split("-"); return y === year ? `${MONTHS[m - 1]} ${+day}, ${y}` : ""; }
      if (look && id && year && !asking.has(id) && !(d > today - AGAIN)) find(id, year);
      return "";
    };
  })();
  const onScreen = el => { const r = el.getBoundingClientRect(); return r.height > 0 && r.width > 0 && r.bottom > -300 && r.top < innerHeight + 300 && r.right > -100 && r.left < innerWidth + 300; };
  {
    // album cards and rows, the album page, search's top result and the player bar: the year at the end of the small line
    const YEAR = /^(.*• )?((?:19|20)\d\d)$/s;
    const PLACES = [["ytmusic-two-row-item-renderer", ".subtitle"], ["ytmusic-responsive-list-item-renderer", ".secondary-flex-columns"],
      ["ytmusic-card-shelf-renderer", ".subtitle"], ["ytmusic-responsive-header-renderer", ".subtitle"], ["ytmusic-player-bar", ".byline"]];
    const idIn = new WeakMap();      // an item's data -> the album or song to ask for
    function idOf(el, d) {
      if (el.localName === "ytmusic-player-bar") return el.currentItem?.videoId || "";
      if (!d) return "";
      if (!idIn.has(d)) {
        const own = JSON.stringify(d.navigationEndpoint || d.title || "");
        const album = el.localName === "ytmusic-responsive-header-renderer" ? !el.hasAttribute("ml-pl") : /"MPREb_/.test(own);
        idIn.set(d, !album ? "" : d.mlSong || (JSON.stringify(d).match(/"(OLAK5uy_[\w-]+)"/) || [])[1] || "");
      }
      return idIn.get(d);
    }
    function lastText(box) {
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); let last = null;
      for (let n; n = walk.nextNode();) if (n.data.trim()) last = n;
      return last;
    }
    function dates() {
      for (const [tag, line] of PLACES) for (const el of document.querySelectorAll(tag)) {
        const id = idOf(el, el.data); if (!id || !onScreen(el)) continue;
        for (const box of el.querySelectorAll(line)) {
          const n = lastText(box), m = n && n.data.trim().match(YEAR); if (!m) continue;
          const text = fullDate(id, m[2]); if (!text) continue;
          n.data = (m[1] || "") + text;
          const tip = n.parentElement.closest("[title]"); if (tip && box.parentElement.contains(tip) && tip.title.endsWith(m[2])) tip.title = tip.title.slice(0, -4) + text;
        }
      }
    }
    dress.push(dates); setInterval(dates, 400);
  }

  /* ---------- 26. column headers on playlists ----------
     After Allegro. A row of headers (sliders, #, Title, Album) stands where Sort was, and every song
     has its number and album under them. The sliders open "Show Columns"; each playlist remembers its own
     choice, as in Allegro. No Duration anywhere; the total under the last song stays.
     YouTube Music doesn't know the album of most videos: those show a dash.
     There was a Date Released column until 4.7.
     The full date stands under the title of albums, EPs and singles (part 27).
     Its rows are only laid out differently, so links, dragging, the select square and the ⋮ menu are its own.
     Sort and Reverse lose their words when the list is too narrow for them beside the columns. */
  {
    const S = "html ytmusic-two-column-browse-results-renderer #secondary ytmusic-playlist-shelf-renderer[ml-cols]";
    const R = S + " #contents > ytmusic-responsive-list-item-renderer", TOOLS = S + " #header ytmusic-side-aligned-item-renderer";
    const CUT = "white-space: nowrap; overflow: hidden; text-overflow: ellipsis;";
    const CHIPS = "html ytmusic-two-column-browse-results-renderer #secondary > ytmusic-section-list-renderer > #header:has(> ytmusic-chip-cloud-renderer)";
    const SONG = "html ytmusic-two-column-browse-results-renderer #secondary :is(ytmusic-playlist-shelf-renderer, ytmusic-shelf-renderer) ytmusic-responsive-list-item-renderer:is([is-playlist-detail-page], [is-album-detail-page])";
    const ROWS = "html :is(ytmusic-browse-response, ytmusic-search-page) ytmusic-responsive-list-item-renderer:not([ml-vids] *)";
    const BIG = "html ytmusic-search-page ytmusic-card-shelf-renderer :is(.main-card-container, .main-card-content-container)", OVER = 'a > .thumbnail-overlay[play-button-state="default"]', TOP = BIG + " " + OVER;
    const CARD = 'html :is(ytmusic-browse-response, ytmusic-search-page) ytmusic-two-row-item-renderer[aspect-ratio*="SQUARE"]:has(a[href*="watch?"])';
    const colCss = document.createElement("style");
    colCss.textContent = `
      .ml-n { display: none; }
      ${S} { position: relative; --ml-grid: 44px var(--ml-cw) auto minmax(0, 1fr) var(--ml-aw) calc(var(--ml-side-w, 32px) + ${ROOM}px) var(--ml-ew); }      /* before the dots: the row's own icons (part 28) */
      #ml-cols { box-sizing: border-box; display: grid; grid-template-columns: var(--ml-grid); align-items: center; height: 24px; margin: 18px 0 -2px; padding: 0 16px; font: 400 14px/24px Roboto, "Noto Naskh Arabic UI", Arial, sans-serif; color: rgba(255, 255, 255, .7); }      /* YouTube Music's own grey text, and nearer the songs than the search  */
      #ml-cols > span { ${CUT} }
      #ml-cols > .n { grid-column: 1; display: flex; align-items: center; justify-content: space-between; overflow: visible; }
      /* the sliders start where the grey does, # and the numbers go along */
      #ml-cols > .n, ${R} > .ml-n, ${S}[ml-no~="cover"] #contents > ytmusic-responsive-list-item-renderer > .left-items { position: relative; left: -16px; }
      #ml-cols > .t { grid-column: 2 / 5; margin-left: 14px; }
      #ml-cols > .a { grid-column: 5; margin-left: 14px; }
      #ml-cols button { position: relative; display: block; width: 20px; height: 20px; margin: 0 0 0 -2px; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; }
      #ml-cols button::before { content: ""; position: absolute; inset: -8px; }
      #ml-cols button:is(:hover, [aria-expanded="true"]) { color: #f1f1f2; }
      #ml-cols button { outline: none !important; box-shadow: none !important; }      /* a ring showed on a click too */
      #ml-cols button[ml-key]:focus { outline: 1px solid rgba(255, 255, 255, .5) !important; outline-offset: 3px; border-radius: 3px; }      /* reached with Tab only */
      #ml-cols svg { display: block; width: 20px; height: 20px; }

      ${TOOLS} { position: absolute; z-index: 2; top: 18px; right: 16px; margin: 0 !important; }
      ${TOOLS} #start-items { display: flex; align-items: flex-start; gap: 20px !important; }
      ${TOOLS} #start-items > * { margin: 0 !important; }
      ${S}:not([ml-words]) #header #ml-rev:not([ml-says]) span { display: none; }
      ${S}:not([ml-words]) #header #ml-rev:not([ml-says]) svg { margin-right: 0; }
      ${S}:not([ml-words]) #header yt-dropdown-menu #icon-label { display: none !important; }
      ${S}:not([ml-words]) #header yt-dropdown-menu #label-icon { margin-right: 0 !important; }
      ${S} #header yt-dropdown-menu #label-icon { transform: scaleX(-1); }      /* mirrored: the lines end on the right, like the sidebar's sort icon */

      /* The right side ends level with Play and Shuffle, with equal gaps above and below. So the headers and songs slide together (--ml-down) until the
         search bar to the headers' letters is as far as the last whole song to the card's end. levelRows() works it out.
         The left side lines up with it: the cover starts level with the headers' letters (--ml-top lower) and Play / Shuffle end
         level with that song (--ml-lift higher). The cover gets smaller by as much as the column (--ml-fit), the gaps between the lines take the rest
         (part 20), and the left edge stays 48px from the card's. */
      html ytmusic-browse-response:has(ytmusic-two-column-browse-results-renderer) #content-wrapper.ytmusic-browse-response[ml-level] { --ml-end: calc(var(--ml-up) + var(--ml-lift, 0px)); }
      html ytmusic-app-layout[player-ui-state="INACTIVE"] ytmusic-browse-response:has(ytmusic-two-column-browse-results-renderer) #content-wrapper.ytmusic-browse-response[ml-level] { --al-ctr: calc((var(--al-below-pl) - var(--al-below) + 24px - var(--al-gap) + var(--ml-end) - var(--ml-top, 0px)) / 2); }      /* no player bar: still centred */
      html ytmusic-browse-response [ml-level] ytmusic-two-column-browse-results-renderer > #primary { padding-top: calc(var(--al-gap) + var(--al-ctr) + var(--ml-top, 0px)) !important; flex-basis: calc(var(--al-col) * var(--ml-fit, 1)) !important; }
      html ytmusic-browse-response [ml-level] ytmusic-two-column-browse-results-renderer > #primary ytmusic-responsive-header-renderer { max-height: none !important; height: calc(100vh - var(--al-below-pl) - 88px - var(--al-gap) - var(--ml-end) - var(--ml-top, 0px)) !important; }
      html ytmusic-two-column-browse-results-renderer #secondary > ytmusic-section-list-renderer:has(ytmusic-playlist-shelf-renderer[ml-cols]) { margin-top: calc(var(--al-gap) + var(--al-ctr) + var(--ml-down, 0px)) !important; }
      /* The fades stand still: 22px above the header row and 22px under the last whole song, so nothing is faded while the page is at its top.
         They used to move in over the first 40px of scrolling, and Chrome can only
         move a mask when the page has time to redraw, while the scrolling itself doesn't wait. Never tie a mask to the scroll here. */
      html ytmusic-browse-response:has(ytmusic-two-column-browse-results-renderer) #content-wrapper.ytmusic-browse-response[ml-level] {
        --ml-high: calc(var(--al-gap) + var(--al-ctr) + max(0px, var(--ml-top, 0px) - 6px));      /* 6px for the icons of the header row */
        mask-image: linear-gradient(#000, #000), linear-gradient(to bottom, transparent calc(var(--ml-high) - 22px), #000 var(--ml-high), #000 calc(var(--ml-bot) + 4px), transparent calc(var(--ml-bot) + 26px)); }
      /* YouTube Music's row of mood and genre filters above Liked Music: hidden */
      ${CHIPS} { display: none !important; }
      /* a loading ring in the closed player kept turning unseen, and Chrome redrew the page for it without a break */
      html ytmusic-app-layout:is([player-ui-state="INACTIVE"], [player-ui-state="MINIPLAYER"]) ytmusic-player-page :is(tp-yt-paper-spinner-lite, tp-yt-paper-spinner) * { animation-play-state: paused !important; }
      /* and every song's parts got a layer each, whether on the screen or not */
      ${R} * { will-change: auto !important; }

      ${S} #contents { counter-reset: ml-song; }
      ${R} { counter-increment: ml-song; display: grid !important; grid-template-columns: var(--ml-grid); grid-template-rows: minmax(0, 1fr) max-content max-content minmax(0, 1fr); column-gap: 0; }
      ${R} > .ml-n { display: block; grid-area: 1 / 1 / 5 / 2; justify-self: end; font: 400 12.75px/20px Roboto, "Noto Naskh Arabic UI", Arial, sans-serif; font-variant-numeric: tabular-nums; color: rgba(255, 255, 255, .7); }
      ${R} > .ml-n::before { content: counter(ml-song); }
      ${R} > .ytmusic-reorder-handle { position: absolute; left: 1px; top: calc(50% - 10px); width: 20px; height: 20px; margin: 0; }
      ${R} > .left-items { grid-area: 1 / 2 / 5 / 3; margin: 0 0 0 14px !important; }
      ${R} :is(.flex-columns, .secondary-flex-columns) { display: contents !important; }
      ${R} .title-column { grid-area: 2 / 3 / 3 / 5; min-width: 0; margin: 0 0 6px 14px !important; }
      ${R} #columnar-layout-badges { display: none !important; }
      ${R} #stacked-layout-badges { grid-area: 3 / 3 / 4 / 4; margin: 0 0 0 14px !important; display: flex !important; }
      ${R} .secondary-flex-columns > .flex-column { max-width: none !important; min-width: 0; margin: 0 !important; padding: 0 !important; z-index: 1; }
      ${R} .secondary-flex-columns > .flex-column::before { display: none; }
      ${R} .secondary-flex-columns > .flex-column > yt-formatted-string { display: block !important; min-width: 0; ${CUT} }
      ${R} .secondary-flex-columns > .flex-column > yt-formatted-string a { display: inline !important; }
      ${R} .secondary-flex-columns > .flex-column:first-child { grid-area: 3 / 4 / 4 / 5; }
      ${R}[has-badges] .secondary-flex-columns > .flex-column:first-child { margin-left: 4px !important; }
      ${R} .secondary-flex-columns > .flex-column:nth-child(2) { grid-area: 1 / 5 / 5 / 6; margin-left: 14px !important; display: flex !important; }
      ${R} .secondary-flex-columns > .flex-column:nth-child(2):has(yt-formatted-string[is-empty])::before { content: "–"; display: block; color: rgba(255, 255, 255, .7); }
      ${R} .secondary-flex-columns > :is(.flex-column:nth-child(n+3), .ytmpp-metadata-year) { display: none !important; }
      ${R} > .fixed-columns { grid-area: 1 / 7 / 5 / 8; justify-self: end; }
      ${R} .ytmpp-metadata-views { grid-area: 1 / 7 / 5 / 8; justify-self: end; }
      ${R} > .fixed-columns yt-formatted-string.fixed-column { display: none !important; }      /* no song lengths */
      ${R} > .menu { position: absolute; right: 46px; top: calc(50% - 20px); height: 40px; display: flex; align-items: center; margin: 0; padding: 0 !important; overflow: visible !important; pointer-events: none; }
      ${R} > .menu :is(#top-level-buttons, ytmusic-like-button-renderer, yt-button-shape) { margin: 0 !important; }
      /* like, dislike and ⋮ take the place of the last column while the mouse is on the song, unless there is room beside it */

      ${S}[ml-no~="album"] :is(#ml-cols > .a, #contents > ytmusic-responsive-list-item-renderer .secondary-flex-columns > .flex-column:nth-child(2)),
      ${S}[ml-no~="title"] #contents > ytmusic-responsive-list-item-renderer .title-column,
      ${S}[ml-no~="artist"] #contents > ytmusic-responsive-list-item-renderer :is(#stacked-layout-badges, .secondary-flex-columns > .flex-column:first-child) { display: none !important; }
      ${S}[ml-no~="artist"] #contents > ytmusic-responsive-list-item-renderer .title-column { margin-bottom: 0 !important; }
      ${S}[ml-no~="title"] #contents > ytmusic-responsive-list-item-renderer .secondary-flex-columns > .flex-column:first-child, ${S}[ml-no~="title"] #contents > ytmusic-responsive-list-item-renderer .secondary-flex-columns > .flex-column:first-child * { font-size: 14.25px !important; color: #f1f1f2 !important; }
      /* without covers, what plays the song (unseen) stands on the number */
      ${S}[ml-no~="cover"] #contents > ytmusic-responsive-list-item-renderer > .left-items { grid-column: 1; justify-self: end; width: 32px !important; height: 32px !important; margin: 0 -8px 0 0 !important; }
      ${S} #contents > ytmusic-responsive-list-item-renderer { box-sizing: border-box !important; height: 68px !important; border: solid transparent !important; border-width: 6px 0 !important; }
      /* Under the mouse a song only shows its checkbox and the three dots: no thumbs, play triangle or drag handle, and the date and the album's track number stay. Seen or not, a click on the cover still plays, a song can still
         be dragged, and a right click opens its menu. A song that was used last (it keeps the
         focus) shows nothing of it either; the box shows for the mouse, while songs are being picked, and when reached with Tab */
      ${SONG} .menu { pointer-events: none !important; }
      /* The three dots are always visible, and only the checkbox comes on hover: their room is always
         there too, so nothing moves */
      ${SONG} .menu { flex: none !important; overflow: visible !important; }
      ${SONG} .menu #button-shape { opacity: 1 !important; pointer-events: auto !important; }
      ${SONG} .menu #button-shape button { outline: none !important; box-shadow: none !important; background: none !important; }      /* no ring left behind once the menu closes, no bubble */
      ${SONG} .menu #button-shape button :is(.yt-spec-touch-feedback-shape, [class*="ouchFeedback"]) { display: none !important; }
      ${R} > .menu { right: 44px !important; }      /* the dots stand between the short and the box, each about 30px from the next: the end column is 60px or more, and the short leans over what is more */
      ${R} > .menu #button-shape, ${R} > .menu #button-shape button { width: 28px !important; min-width: 0 !important; padding: 0 !important; }
      ${SONG} .menu ytmusic-like-button-renderer { display: none !important; }      /* a liked song's thumb too: it stood on the release date all the time (Liked Music, 2026-12-26) */
      ${SONG} > .ytmusic-reorder-handle { opacity: 0 !important; }
      /* Under the mouse the song's cover dims and a play button fades in, and out again when the mouse leaves. Albums have no covers in their rows: there the number makes way for it, and so it
         does in playlists with the covers switched off. The playing song gets pause */
      /* All songs except those on the playback page: so ROWS and not SONG, and cards of songs too. Video cards
         keep their play button, which always shows */
      ${ROWS} .thumbnail-overlay { opacity: 1 !important; z-index: 2; }
      ${ROWS} .left-items ytmusic-play-button-renderer { opacity: 0 !important; transform: scale(.5); transition: opacity .2s ease, transform .25s cubic-bezier(.2, .8, .2, 1) !important; }
      ${ROWS}:is(:hover, :has(.left-items :focus-visible)) .left-items ytmusic-play-button-renderer { opacity: 1 !important; transform: none; }
      ${ROWS} .left-items .equalizer-container { display: none !important; }
      ${ROWS} .left-items ytmusic-play-button-renderer:not([state="loading"]) .icon { display: flex !important; }
      /* YouTube Music shows a speaker there until the mouse is right on it: pause it is, from the start */
      ${ROWS} .left-items ytmusic-play-button-renderer[state="playing"] .icon { visibility: hidden !important; }
      ${ROWS} .left-items ytmusic-play-button-renderer[state="playing"] .content-wrapper { position: relative; }
      ${ROWS} .left-items ytmusic-play-button-renderer[state="playing"] .content-wrapper::before, ${ROWS} .left-items ytmusic-play-button-renderer[state="playing"] .content-wrapper::after { content: ""; position: absolute; top: calc(50% - 8px); left: calc(50% - 7px); width: 5px; height: 16px; border-radius: 1.5px; background: #fff; }
      ${ROWS} .left-items ytmusic-play-button-renderer[state="playing"] .content-wrapper::after { left: calc(50% + 2px); }
      ${ROWS}[has-thumbnail-overlay]:not([has-index]) .left-items::after { content: ""; position: absolute; z-index: 1; inset: 0; border-radius: var(--al-r-song, 4px); background: rgba(0, 0, 0, .5); opacity: 0; transition: opacity .2s ease; pointer-events: none; }
      ${ROWS}:is(:hover, :has(.left-items :focus-visible)) .left-items::after { opacity: 1; }
      ${ROWS} .left-items > :is(.index, .ml-eq), ${S}[ml-no~="cover"] .ml-n { transition: opacity .2s ease !important; }
      ${ROWS}:is(:hover, :has(.left-items :focus-visible)) .left-items > :is(.index, .ml-eq), ${S}[ml-no~="cover"] ytmusic-responsive-list-item-renderer:is(:hover, :has(.left-items :focus-visible)) > .ml-n { opacity: 0 !important; }
      ${S}[ml-no~="cover"] #contents .left-items::after { display: none !important; }
      @media (prefers-reduced-motion: reduce) { ${ROWS} .left-items ytmusic-play-button-renderer { transform: none !important; } }
      /* the big song at the top of a search */
      ${TOP} { opacity: 1 !important; }
      ${TOP} > ytmusic-background-overlay-renderer { display: none !important; }
      ${TOP}::before { content: ""; position: absolute; inset: 0; background: rgba(0, 0, 0, .5); opacity: 0; transition: opacity .2s ease; pointer-events: none; }
      ${TOP} ytmusic-play-button-renderer { opacity: 0 !important; transform: scale(.5); transition: opacity .2s ease, transform .25s cubic-bezier(.2, .8, .2, 1) !important; }
      ${BIG}:is(:hover, :has(:focus-visible)) ${OVER}::before { opacity: 1; }
      ${BIG}:is(:hover, :has(:focus-visible)) ${OVER} ytmusic-play-button-renderer { opacity: 1 !important; transform: none; }
      ${CARD} .thumbnail-overlay[play-button-state="default"] ytmusic-play-button-renderer { opacity: 0 !important; transform: scale(.5); transition: opacity .2s ease, transform .25s cubic-bezier(.2, .8, .2, 1) !important; }
      ${CARD}:is(:hover, :has(:focus-visible)) .thumbnail-overlay[play-button-state="default"] ytmusic-play-button-renderer { opacity: 1 !important; transform: none; }
      /* The playing song is marked as in Allegro: no gray behind any song, playing or under the mouse. Three bars stand where
         the number of the playing song was; in lists without numbers they stand on its cover, until the mouse is on the song. They dance while it plays and
         stand still while it is paused. Only transforms move, so it costs the page nothing */
      ${ROWS}:not(#ml-none) { background-color: transparent !important; }
      .ml-eq { display: none; gap: 2px; width: 13px; height: 13.5px; }
      .ml-eq > i { flex: none; width: 3px; height: 100%; border-radius: 1.5px; overflow: hidden; }
      .ml-eq > i::before { content: ""; display: block; height: 100%; border-radius: 1.5px; background: #f1f1f1; transform: translateY(var(--at)); }
      .ml-eq > :nth-child(1) { --at: 10.5px; } .ml-eq > :nth-child(2) { --at: 0px; } .ml-eq > :nth-child(3) { --at: 4px; }
      @keyframes ml-eq-1 { 0%, 100% { transform: translateY(10.5px); } 25% { transform: translateY(3px); } 50% { transform: translateY(7px); } 75% { transform: translateY(1px); } }
      @keyframes ml-eq-2 { 0%, 100% { transform: translateY(0); } 30% { transform: translateY(8.5px); } 55% { transform: translateY(2.5px); } 80% { transform: translateY(6.5px); } }
      @keyframes ml-eq-3 { 0%, 100% { transform: translateY(4px); } 20% { transform: translateY(9.5px); } 50% { transform: translateY(0); } 70% { transform: translateY(7px); } }
      ytmusic-responsive-list-item-renderer[play-button-state="playing"] .ml-eq > i::before { animation: ml-eq-1 1.1s ease-in-out infinite; }
      ytmusic-responsive-list-item-renderer[play-button-state="playing"] .ml-eq > :nth-child(2)::before { animation-name: ml-eq-2; animation-duration: 1.3s; }
      ytmusic-responsive-list-item-renderer[play-button-state="playing"] .ml-eq > :nth-child(3)::before { animation-name: ml-eq-3; animation-duration: .95s; }
      @media (prefers-reduced-motion: reduce) { .ml-eq > i::before { animation: none !important; } }
      ytmusic-responsive-list-item-renderer:not([play-button-state="default"]) .ml-eq { display: flex; }
      ${R}:not([play-button-state="default"]) > .ml-n:has(.ml-eq) { display: grid; align-content: center; height: 20px; align-self: center; }
      ${R}:not([play-button-state="default"]) > .ml-n:has(.ml-eq)::before { content: none; }
      .left-items > .ml-eq { position: absolute; z-index: 3; left: calc(50% - 6.5px); top: calc(50% - 6.75px); pointer-events: none; }
      ${ROWS}:not([play-button-state="default"]) .left-items:has(> .ml-eq) { position: relative; }
      ${ROWS}:not([play-button-state="default"]) .left-items:has(> .ml-eq) .index { visibility: hidden !important; }
      ${ROWS}:not([has-index], [play-button-state="default"]) .left-items:has(> .ml-eq)::after { opacity: 1 !important; }      /* white bars on a white cover */
      ${R} > .ml-n { pointer-events: none; }      /* without covers a click on the number plays the song, or pauses it */
      ${SONG}[play-button-state="default"] .index { visibility: visible !important; }
      ${SONG}[show-checkbox]:not(:hover, [is-multi-select-mode], [is-checked]) yt-checkbox-renderer:not(:focus-within) { opacity: 0 !important; }
      ${SONG}[show-checkbox]:not(:hover, [is-multi-select-mode], [is-checked], :has(yt-checkbox-renderer:focus-within)) .fixed-columns yt-formatted-string { opacity: 1 !important; visibility: visible !important; }      /* an album's song length comes back too */
      ${R}[data-reorder-drop="before"]::before { top: -11px !important; }      /* YTM's line while dragging, where it was */
      ${R}[data-reorder-drop="after"]::after { bottom: -7px !important; }
      ${S}[ml-no~="cover"] #contents > ytmusic-responsive-list-item-renderer > .left-items :is(.thumbnail, #background) { display: none !important; }

      #ml-colmenu { position: fixed; z-index: 103; box-sizing: border-box; width: 232px; padding: calc(6px * var(--ml-k, 1)) 6px; border-radius: 12px; background: #1c1c1e; box-shadow: 0 16px 48px rgba(0, 0, 0, .5); color: #f1f1f1; font: 400 14px/20px Roboto, Arial, sans-serif;
        opacity: 0; visibility: hidden; transform: translateY(-6px); transition: opacity .16s, transform .16s, visibility 0s linear .16s; }
      #ml-colmenu.open { opacity: 1; visibility: visible; transform: none; transition: opacity .18s cubic-bezier(.2, .8, .2, 1), transform .18s cubic-bezier(.2, .8, .2, 1); }
      #ml-colmenu div { padding: calc(8px * var(--ml-k, 1)) 12px calc(6px * var(--ml-k, 1)); color: #aaa; }
      #ml-colmenu button { display: flex; align-items: center; justify-content: space-between; width: 100%; height: calc(40px * var(--ml-k, 1)); padding: 0 12px; border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; cursor: pointer; }
      #ml-colmenu button:hover { background: rgba(255, 255, 255, .07); }
      #ml-colmenu button { outline: none !important; box-shadow: none !important; }
      #ml-colmenu button:focus-visible { background: rgba(255, 255, 255, .07); }
      #ml-colmenu svg { width: 16px; height: 16px; }
      #ml-colmenu button[aria-checked="false"] svg { visibility: hidden; }
      @media (prefers-reduced-motion: reduce) { #ml-colmenu, #ml-colmenu.open { transition: none; } }`;
    document.head.appendChild(colCss);

    const COLS = [["cover", "Song Cover"], ["title", "Title"], ["artist", "Artist"], ["album", "Album"]];
    const read = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; } };
    const keep = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* no room */ } };
    const hiddenIn = read("ml-cols", {});      // playlist -> the columns switched off there

    const head = make("div"); head.id = "ml-cols";
    const cell = (cls, text) => { const s = make("span"); s.className = cls; s.textContent = text; return s; };
    const nCell = cell("n", ""), tCell = cell("t", "Title"), colBtn = make("button");
    colBtn.title = "Choose columns"; colBtn.setAttribute("aria-label", "Choose columns"); colBtn.setAttribute("aria-haspopup", "menu"); colBtn.setAttribute("aria-expanded", "false");
    colBtn.innerHTML = html('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>');
    nCell.append(colBtn, "#"); head.append(nCell, tCell, cell("a", "Album"));

    // the song behind a music video, for part 28: asked for once and kept in this browser
    // video id -> [year, the song's own id when the row is its music video]
    const years = new Map(Object.entries(read("ml-songs", {}))), asked = new Set();
    try { localStorage.removeItem("ml-years"); } catch { /* 3.77 and 3.78 kept the year alone */ }
    let asking = false;
    const idOf = songIdOf;      // part 29
    const isVideo = d => kindOf(d.overlay) !== "ATV";
    async function askYears(ids) {
      asking = true;
      try {
        const got = await tube("/music/get_queue", { videoIds: ids });
        for (const q of got?.queueDatas || []) {
          const songs = all(q, "playlistPanelVideoRenderer");
          // a video that comes with its song version has the song's year there
          const year = songs.flatMap(s => (s.longBylineText?.runs || []).map(r => r.text.trim())).find(t => /^(19|20)\d\d$/.test(t));
          const song = songs.find(s => kindOf(s.navigationEndpoint) === "ATV")?.videoId;
          if (year) for (const s of songs) if (s.videoId) years.set(s.videoId, song && song !== s.videoId ? [year, song] : [year]);
        }
        keep("ml-songs", Object.fromEntries([...years].slice(-3000)));
      } catch { setTimeout(() => ids.forEach(i => asked.delete(i)), 15000); }      // tried again a little later
      asking = false; mountCols();
    }

    function layOut(shelf, picked) {
      const room = shelf.clientWidth - 32 - 44 - SIDE_W - ROOM;      // SIDE_W: the row's own icons (part 28)
      const tools = shelf.querySelector("#header ytmusic-side-aligned-item-renderer #start-items"), rev = tools?.querySelector("#ml-rev");
      const views = shelf.querySelector(".ytmpp-metadata-views")?.offsetWidth || 0;
      const least = Math.max(60, views), few = tools ? Math.max(least, rev ? 78 : 24) : least, words = tools ? Math.max(least, rev ? 184 : 76) : least;
      // a narrow window: the album steps aside, so titles stay readable
      const off = picked.filter(c => c !== "date"), show = c => !off.includes(c), left = show("cover") || show("title") || show("artist");
      if (left && show("album") && room - few - 110 < 190) off.push("album");
      const no = off.join(" "); if (shelf.getAttribute("ml-no") !== no) shelf.setAttribute("ml-no", no);
      const need = (left ? 230 : 0) + (show("album") ? 150 : 0) + 108;      // 108: Sort and Reverse stay icons in the windows where they were
      const wordy = room - words >= need, end = wordy ? words : few;
      const rest = room - end;
      const album = !show("album") ? 0 : left ? Math.round(rest * 3 / 7) : rest;
      shelf.toggleAttribute("ml-words", wordy); shelf.toggleAttribute("ml-tight", end < 144);
      const set = (k, v) => { if (shelf.style.getPropertyValue(k) !== v + "px") shelf.style.setProperty(k, v + "px"); };
      set("--ml-cw", show("cover") ? 62 : 0); set("--ml-aw", album); set("--ml-ew", end);
      const says = !!rev && rev.textContent.trim() !== "Reverse";      // "Reversing…", "Try again": always in words
      rev?.toggleAttribute("ml-says", says); shelf.toggleAttribute("ml-said", says && !wordy);
    }
    let levelled = null;
    function unLevel() {
      if (!levelled) return;
      levelled.removeAttribute("ml-level"); for (const k of ["--ml-top", "--ml-lift", "--ml-fit", "--al-pcol"]) levelled.style.removeProperty(k);
      levelled = null;
    }
    function levelRows(shelf, row) {
      const two = shelf.closest("ytmusic-two-column-browse-results-renderer"), list = shelf.closest("#secondary > ytmusic-section-list-renderer"), wrap = shelf.closest("#content-wrapper");
      const side = two?.querySelector("#primary ytmusic-responsive-header-renderer"), search = document.querySelector("ytmusic-nav-bar ytmusic-search-box .search-box")?.getBoundingClientRect();
      if (!side?.offsetHeight || !search?.height || !list || !wrap || !row?.offsetHeight) return;
      const px = (e, k) => parseFloat(getComputedStyle(e).getPropertyValue(k)) || 0;
      // only once the theme is there: before that the page has another shape, and what is measured then would stay (2026-12-26: the cover 20px wide and
      // the songs far below, for good). Should the numbers ever run away all the same, all of it goes and the next look starts afresh
      const afresh = () => { unLevel(); list.style.removeProperty("--ml-down"); };
      if (!getComputedStyle(wrap).getPropertyValue("--al-gap").trim()) { afresh(); return; }
      if (levelled !== wrap) { unLevel(); wrap.setAttribute("ml-level", ""); levelled = wrap; }
      const was = k => parseFloat(wrap.style.getPropertyValue(k)) || 0, now = side.getBoundingClientRect(), left = side.closest("#primary"), pads = getComputedStyle(side);
      const under = 24 + px(document.documentElement, "--ml-up");      // the column to the card's end, before it is shrunk
      const start = now.top - px(wrap, "--al-ctr") - was("--ml-top"), high = now.height + was("--ml-top") + was("--ml-lift"), end = start + high + under;      // where the list starts and the card ends while the player bar is there
      const top = list.getBoundingClientRect().top, letters = head.getBoundingClientRect().top - top + 7;      // the top of the headers' capitals
      if (high < 200 || high > innerHeight || start > innerHeight / 2 || was("--ml-top") > innerHeight / 2) { afresh(); return; }
      const tall = row.offsetHeight, step = tall + 8, first = row.getBoundingClientRect().top - top + tall / 2 + 24;      // the end of the first song's picture
      // as many songs as fit with 38px or more above and below; what is left is shared out equally
      const spare = end - search.bottom - (first - letters), more = Math.max(0, Math.floor((spare - 2 * 38) / step)), gap = (spare - more * step) / 2;
      const set = (e, k, v) => { v = v.toFixed(2) + "px"; if (e.style.getPropertyValue(k) !== v) e.style.setProperty(k, v); };
      set(list, "--ml-down", Math.max(0, search.bottom + gap - start - letters));
      const down = Math.max(0, search.bottom + gap - start), lift = gap - under, col = left.offsetWidth / (was("--ml-fit") || 1);
      set(wrap, "--ml-top", down); set(wrap, "--ml-lift", lift);
      // Play and Shuffle need 240px side by side: a narrower column keeps its width, and its cover gets smaller by itself
      const fit = Math.min(1, Math.max((high - down - lift) / high, (240 + parseFloat(pads.paddingLeft) + parseFloat(pads.paddingRight)) / col)).toFixed(4);
      if (wrap.style.getPropertyValue("--ml-fit") !== fit) wrap.style.setProperty("--ml-fit", fit);
      set(wrap, "--al-pcol", left.getBoundingClientRect().right - wrap.getBoundingClientRect().left + 20);      // where the list's fade begins: between the two columns
    }
    function mountCols() {
      const shelf = document.querySelector("ytmusic-browse-response:not([hidden]) ytmusic-two-column-browse-results-renderer #secondary ytmusic-playlist-shelf-renderer");
      const list = shelf?.querySelector("#contents"), id = shelf?.data?.playlistId;
      const rows = list ? [...list.children].filter(r => r.localName === "ytmusic-responsive-list-item-renderer") : [];
      if (!id || !rows.length) { head.remove(); shelf?.removeAttribute("ml-cols"); unLevel(); colMenu(false); return; }
      const off = hiddenIn[id] || [];
      if (head.nextElementSibling !== list) { list.before(head); colMenu(false); }
      shelf.setAttribute("ml-cols", "");
      const label = !off.includes("title") ? "Title" : !off.includes("artist") ? "Artist" : "";
      if (tCell.textContent !== label) tCell.textContent = label;
      const todo = [];
      for (const r of rows) {
        const vid = idOf(r.data);
        let n = r.querySelector(":scope > .ml-n");
        if (!n) { n = make("span"); n.className = "ml-n"; r.append(n); }
        if (vid && isVideo(r.data) && !years.has(vid) && !asked.has(vid)) todo.push(vid);
      }
      layOut(shelf, off); levelRows(shelf, rows[0]);
      wide.observe(shelf);
      if (todo.length && !asking) { const now = [...new Set(todo)].slice(0, 50); now.forEach(v => asked.add(v)); askYears(now); }
    }
    const shelfOf = () => head.closest("ytmusic-playlist-shelf-renderer");
    const wide = new ResizeObserver(() => { const s = shelfOf(); if (s) layOut(s, hiddenIn[s.data?.playlistId] || []); });

    const menu = make("div"); menu.id = "ml-colmenu"; menu.setAttribute("role", "menu"); menu.setAttribute("aria-label", "Show Columns");
    document.body.appendChild(menu);
    const isOpen = () => menu.classList.contains("open");
    function colMenu(on) {
      if (on === isOpen()) return;
      if (on) {
        const id = shelfOf().data.playlistId, title = make("div"); title.textContent = "Show Columns";
        menu.replaceChildren(title, ...COLS.map(([c, name]) => {
          const b = make("button"); b.innerHTML = html(line('<path d="M2.5 8.5l3.5 3.5 7.5-8"/>')); b.prepend(name);
          b.setAttribute("role", "menuitemcheckbox"); b.setAttribute("aria-checked", String(!(hiddenIn[id] || []).includes(c)));
          b.addEventListener("click", () => {
            const was = hiddenIn[id] || [], now = was.includes(c) ? was.filter(x => x !== c) : [...was, c];
            if (now.length) hiddenIn[id] = now; else delete hiddenIn[id];
            keep("ml-cols", hiddenIn); b.setAttribute("aria-checked", String(!now.includes(c))); mountCols();
          });
          return b;
        }));
        const r = colBtn.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(r.left - 12, innerWidth - 240)) + "px"; menu.style.top = r.bottom + 10 + "px";
        // rows and padding get as tall as it takes to end level with
        // the cover, from 27px to 50px a row (else 40px). 226 is what can give: all of the menu but the title's own 20px line
        const cover = shelfOf().closest("ytmusic-two-column-browse-results-renderer")?.querySelector("ytmusic-responsive-header-renderer > .thumbnail")?.getBoundingClientRect();
        const k = cover?.height ? (cover.bottom - r.bottom - 10 - 20) / 226 : 1;
        menu.style.setProperty("--ml-k", k > 1.25 ? 1 : Math.max(.68, k).toFixed(4));
      }
      menu.classList.toggle("open", on); colBtn.setAttribute("aria-expanded", String(on));
    }
    let tabbed = false;
    addEventListener("keydown", e => { tabbed = e.key === "Tab"; }, true); addEventListener("pointerdown", () => { tabbed = false; }, true);
    colBtn.addEventListener("focus", () => colBtn.toggleAttribute("ml-key", tabbed)); colBtn.addEventListener("pointerdown", () => colBtn.removeAttribute("ml-key"));
    colBtn.addEventListener("click", e => { colMenu(!isOpen()); if (!e.detail && isOpen()) menu.querySelector("button").focus(); });
    document.addEventListener("pointerdown", e => { if (isOpen() && !menu.contains(e.target) && !colBtn.contains(e.target)) colMenu(false); }, true);
    addEventListener("resize", () => colMenu(false));
    addEventListener("scroll", () => colMenu(false), { passive: true });
    document.addEventListener("keydown", e => {
      if (!isOpen()) return;
      if (e.key === "Escape") { if (menu.contains(document.activeElement)) colBtn.focus(); colMenu(false); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { const b = [...menu.querySelectorAll("button")], i = b.indexOf(document.activeElement); b[(i + (e.key === "ArrowDown" ? 1 : i < 0 ? 0 : -1) + b.length) % b.length].focus(); }
      else return;
      e.preventDefault(); e.stopPropagation();
    }, true);
    // the playing song's bars: put in when a row first says it is the one, the CSS above does the rest
    function bars(row) {
      if (!row.matches(ROWS) || (row.getAttribute("play-button-state") || "default") === "default") return;
      const at = row.querySelector(":scope > .ml-n") || (row.hasAttribute("is-playlist-detail-page") && row.closest("ytmusic-playlist-shelf-renderer[ml-cols]") ? null : row.querySelector(":scope > .left-items"));
      if (!at || at.querySelector(":scope > .ml-eq")) return;
      row.querySelector(".ml-eq")?.remove();
      const eq = make("span"); eq.className = "ml-eq"; eq.setAttribute("aria-hidden", "true"); eq.append(make("i"), make("i"), make("i")); at.append(eq);
    }
    const allBars = () => document.querySelectorAll('ytmusic-responsive-list-item-renderer[play-button-state]:not([play-button-state="default"])').forEach(bars);
    new MutationObserver(list => { for (const m of list) if (m.target.localName === "ytmusic-responsive-list-item-renderer") bars(m.target); }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["play-button-state"] });
    const columns = () => { mountCols(); allBars(); };
    dress.push(columns); settle.push(columns); setInterval(columns, 300);
  }

  let shorts = null;      // what part 33 needs of part 28
  /* ---------- 28. video shorts ----------
     A song that has a video short gets an arrow icon, and a click on it plays the short. The phone app's short is 29 seconds of the song's official music video, cropped
     upright; a song without its own video only gets its cover there, so it gets no icon here. YouTube Music's album pages say
     which songs have a video (they list the video in the song's place, see part 12). Only songs on screen are looked up,
     album by album, and the answers are kept in this browser. Where the 29 seconds start is only told to the phone app, so
     that one question is asked the way the app asks it, without the account; with no answer the short starts at 1:00.
     It plays in a second player of YouTube Music's own, in a card where the queue card opens.
     To be quick, the player and the starting seconds are ready beforehand, and while the
     mouse rests on an icon its short is loaded but held still, so the click only has to let it go.
     Every song row (playlists, albums, Top songs, search with its top result, Library and the queue) gets a box (.ml-side) before its ⋮, with room for the like button and then the
     icon; the room is kept where a song has no short, so the icons stand in one column and nothing moves.
     Only the song lists of playlists, albums, EPs and singles have the
     bubbles with the short in them; elsewhere the box is just the heart's (the player bar got its own bubbles later, part 19), and Home's songs are YouTube Music's own again, without a box. */
  {
    const shortCss = document.createElement("style");
    shortCss.textContent = `
      .ml-side { order: 1; box-sizing: border-box; flex: none; display: flex; align-items: center; width: var(--ml-side-w, 32px); min-height: 32px; z-index: 2; pointer-events: none; }
      :is(ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item) > .ml-side { margin-left: ${ROOM}px; }
      .ml-side > * { pointer-events: auto; }
      .ml-short { flex: none; display: grid; place-items: center; width: 32px; height: 32px; margin: 0; padding: 0; border: 0; background: none; color: rgba(255, 255, 255, .7); cursor: pointer; outline: none; transition: color .2s ease-out; }
      html ytmusic-playlist-shelf-renderer[ml-cols] #contents > ytmusic-responsive-list-item-renderer > .ml-side { grid-area: 1 / 6 / 5 / 7; align-self: center; justify-self: end; margin: 0 calc(60px - max(60px, var(--ml-ew))) 0 0; }
      /* the ⋮ and what comes after it stay at the end. Where YouTube Music only makes room for the ⋮ under the mouse, the room is always there, or the icons would jump */
      ytmusic-responsive-list-item-renderer[ml-side] > :is(.menu, .fixed-columns) { order: 2; }
      html ytmusic-browse-response:not(:has(ytmusic-two-column-browse-results-renderer)) ytmusic-shelf-renderer:not([ml-tops]) ytmusic-responsive-list-item-renderer[ml-side] > .ml-side { margin-right: 8px; }
      ytmusic-responsive-list-item-renderer[ml-side="room"] > .menu { display: flex; justify-content: flex-end; min-width: 36px; }
      ytmusic-responsive-list-item-renderer[ml-side="room"] > .menu:has(ytmusic-like-button-renderer) { min-width: 126px; }
      ytmusic-player-queue-item[ml-side] > :is(.menu, .duration) { order: 2; }
      ytmusic-player-queue-item[ml-side]:not(:has(> .menu)) > .ml-side { margin-right: 16px; }      /* autoplay songs have no ⋮: keep the gap its hidden spot leaves in the queued ones */
      ytmusic-player-queue-item > .ml-side:not(:has(> .ml-like)) { width: auto; }      /* tight: no room kept for the icon alone */
      /* only the heart: the text gets the rest of the room */
      :is(ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item, .card-content-container) > .ml-side:not(:has(> .ml-four)) { width: 48px; }
      ytmusic-card-shelf-renderer .card-content-container { position: relative; }
      ytmusic-card-shelf-renderer .card-content-container > .ml-side { position: absolute; top: 6px; right: 48px; }
      ytmusic-two-row-item-renderer[ml-side] { position: relative; }
      ytmusic-two-row-item-renderer > .ml-side { position: absolute; top: 6px; left: 6px; width: auto; filter: drop-shadow(0 1px 4px rgba(0, 0, 0, .7)); }
      .ml-short svg { width: 20px; height: 20px; transition: transform .2s cubic-bezier(.2, .8, .2, 1); }
      html .ml-short:is(:hover, .on) { color: #fff; }
      .ml-short:hover svg { transform: scale(1.12); }
      .ml-short:focus-visible svg { outline: 1px solid rgba(255, 255, 255, .6); outline-offset: 4px; border-radius: 3px; }
      ytmusic-responsive-list-item-renderer[is-multi-select-mode] .ml-short { visibility: hidden; }
      #ml-shorts { position: fixed; z-index: 102; box-sizing: border-box; overflow: hidden; border-radius: 14px; background: #1f1f22; color: #fff; font-family: Roboto, "Noto Sans", sans-serif; box-shadow: 0 16px 48px rgba(0, 0, 0, .55);
        opacity: 0; visibility: hidden; pointer-events: none; transform: translateY(28px) scale(.98); transform-origin: 80% 100%; transition: opacity .2s ease, transform .26s cubic-bezier(.4, 0, .2, 1), visibility 0s linear .26s; }
      #ml-shorts.open { opacity: 1; visibility: visible; pointer-events: auto; transform: none; transition: opacity .22s ease, transform .38s cubic-bezier(.2, .9, .25, 1.08), visibility 0s; }
      #ml-shorts > .back { position: absolute; inset: -40px; background: center / cover no-repeat; filter: blur(28px) brightness(.6); }
      #ml-shorts > .screen { position: absolute; inset: 0; opacity: 0; transition: opacity .12s; cursor: pointer; }
      #ml-shorts.playing > .screen { opacity: 1; }
      #ml-short-player { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; background: transparent !important; overflow: hidden; }
      #ml-short-player .html5-video-container { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; }
      #ml-short-player video { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; margin: 0 !important; object-fit: cover !important; transform: none !important; }
      #ml-short-player:not(.ad-showing) > :not(.html5-video-container) { display: none !important; }
      #ml-shorts > .foot { position: absolute; inset: auto 0 0 0; box-sizing: border-box; display: flex; align-items: center; gap: 12px; padding: 56px 16px 16px; background: linear-gradient(transparent, rgba(0, 0, 0, .6)); pointer-events: none; }
      #ml-shorts .foot img { flex: none; width: 44px; height: 44px; border-radius: 6px; object-fit: cover; }
      #ml-shorts .foot div { flex: 1; min-width: 0; }
      #ml-shorts .foot :is(b, span) { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #ml-shorts .foot b { font: 600 14px/20px Roboto, "Noto Sans", sans-serif; }
      #ml-shorts .foot span { font: 400 12.5px/18px Roboto, "Noto Sans", sans-serif; color: rgba(255, 255, 255, .75); }
      #ml-shorts .q { flex: none; height: 28px; padding: 0 10px; border: 0; border-radius: 9px; background: rgba(255, 255, 255, .16); color: #fff; font: 700 12px Roboto, sans-serif; cursor: pointer; pointer-events: auto; }
      #ml-shorts .q[hidden] { display: none; }
      #ml-shorts .q:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
      #ml-shorts .menu { position: absolute; right: 16px; bottom: 60px; z-index: 2; min-width: 116px; padding: 6px; border-radius: 12px; background: #1c1c1e; box-shadow: 0 8px 28px rgba(0, 0, 0, .5); opacity: 0; visibility: hidden; transform: translateY(6px); transition: opacity .16s, transform .16s, visibility 0s linear .16s; }
      #ml-shorts .menu.open { opacity: 1; visibility: visible; transform: none; transition: opacity .18s, transform .18s; }
      #ml-shorts .menu button { display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; height: 34px; padding: 0 10px; border: 0; border-radius: 8px; background: none; color: #f1f1f2; font: 400 13px Roboto, sans-serif; cursor: pointer; }
      #ml-shorts .menu button:is(:hover, :focus-visible) { background: rgba(255, 255, 255, .08); outline: none; }
      #ml-shorts .menu svg { width: 14px; height: 14px; }
      #ml-shorts .menu button[aria-checked="false"] svg { visibility: hidden; }
      #ml-shorts > p { position: absolute; inset: 45% 24px auto; margin: 0; text-align: center; font: 500 14px/20px Roboto, "Noto Sans", sans-serif; pointer-events: none; }
      #ml-shorts > p:empty { display: none; }
      @media (prefers-reduced-motion: reduce) { #ml-shorts, #ml-shorts.open, #ml-shorts .menu { transition: opacity .15s; transform: none; } }`;
    document.head.appendChild(shortCss);

    // --- which songs have one ---
    const DAY = 864e5, get = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; } };
    // song id -> [its video or 0, the day it was looked up, the album's playlist, place on the album]
    const known = new Map(Object.entries(get("ml-shorts", {})).filter(([, v]) => v[0] || Date.now() / DAY - v[1] < 30));      // a video can still come out: "none" is asked again after a month
    const failed = new Map(), waiting = new Set(), seen = new Map();      // seen: what is on the screen -> since when
    let misses = 0, restUntil = 0;      // YouTube Music doesn't answer: it is left alone for two minutes
    const today = () => Math.floor(Date.now() / DAY);
    const learn = (id, video, list = "", at = -1) => known.set(id, [video, today(), list, at]);
    const save = () => { try { localStorage.setItem("ml-shorts", JSON.stringify(Object.fromEntries([...known].slice(-4000)))); } catch { /* no room */ } };
    // what every kind of row, card or queue item says about its song. Read once: YouTube Music gives a new object when it changes
    const told = new WeakMap(), textIn = t => (t?.runs || []).map(x => x.text).join("");
    // "Song • NAYEON • 174M plays" -> "NAYEON"
    const names = t => { const a = (t?.runs || []).filter(x => /^(MPLA)?UC/.test(x.navigationEndpoint?.browseEndpoint?.browseId || "")).map(x => x.text); return a.length ? a.join(", ") : textIn(t).split(" • ").filter(x => !/^(Song|Video|Single|EP|Album)$|\d.* (views|plays)$|^\d+:\d/.test(x))[0] || ""; };
    function infoOf(d) {
      if (!d) return null;
      if (d.mlBase) return infoOf(d.mlBase);      // shows its video or clean version (part 33): it is still the same song
      let i = told.get(d); if (i) return i;
      const card = d.title?.runs?.[0]?.navigationEndpoint, plays = d.flexColumns ? d.overlay : d.navigationEndpoint?.watchEndpoint ? d.navigationEndpoint : card?.watchEndpoint ? card : null;
      const album = o => (JSON.stringify(o || "").match(/"browseId":"(MPREb_[\w-]+)"/) || [])[1];
      const to = all(plays, "watchEndpoint")[0];
      i = {
        id: d.flexColumns ? songIdOf(d) : d.videoId || to?.videoId || "", kind: kindOf(plays), list: to?.playlistId || "", video: d.mlVideo || "",
        album: album(d.flexColumns) || album(d.longBylineText) || album(d.subtitle) || album(d.menu),
        title: d.flexColumns ? nameOf(d) : textIn(d.title),
        by: names(d.flexColumns ? d.flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text : d.shortBylineText || d.subtitle),
      };
      told.set(d, i); return i;
    }
    const titleOf = s => (s || "").trim().toLowerCase();
    const rowsIn = shelf => all(shelf, "musicResponsiveListItemRenderer").map(row => ({ id: row.playlistItemData?.videoId, kind: kindOf(row.overlay), row })).filter(r => r.id);
    const pages = new Map();      // the last albums asked for: part 33 reads the same pages
    function albumPage(id) {
      if (!pages.has(id)) { pages.set(id, tube("/browse", { browseId: id })); pages.get(id).catch(() => pages.delete(id)); if (pages.size > 12) pages.delete(pages.keys().next().value); }
      return pages.get(id);
    }
    async function lookUp(album, wanted) {      // wanted: song id -> title
      const page = await albumPage(album);
      const shown = rowsIn(all(page, "musicShelfRenderer")[0]), list = (JSON.stringify(page).match(/OLAK5uy_[\w-]+/) || [])[0] || "";
      if (!shown.length) throw new Error("no songs in " + album);
      const videos = shown.filter(s => s.kind === "OMV"), place = id => shown.findIndex(s => s.id === id);
      if (videos.length && list) {
        const real = rowsIn(all(await tube("/browse", { browseId: "VL" + list }), "musicPlaylistShelfRenderer")[0]).map(r => ({ ...r, song: r.kind === "ATV" }));
        for (const [video, songs] of pair(shown.map(s => ({ id: s.id, video: s.kind !== "ATV" })), real))
          if (shown.find(s => s.id === video).kind === "OMV") for (const s of songs) learn(s.id, video, list, place(video));
      }
      for (const [id, title] of wanted) if (!known.has(id)) {
        // the same song under another id: by its name
        const v = videos.find(s => titleOf(nameOf(s.row)) === title);
        learn(id, v ? v.id : 0, list, v ? place(v.id) : -1);
      }
      save();
    }
    function askShorts() {
      const jobs = new Map();
      if (Date.now() < restUntil) return;
      for (const [r, since] of seen) {
        if (!r.isConnected) { seen.delete(r); eyes.unobserve(r); continue; }
        if (Date.now() - since < 400 || !r.querySelector(".ml-four")) continue;      // only scrolled past, or no icon there
        const i = infoOf(r.data), album = i?.id && !i.video && !known.has(i.id) && i.kind === "ATV" && i.album;
        if (!album || waiting.has(album) || failed.get(album) > Date.now()) continue;
        if (!jobs.has(album)) jobs.set(album, new Map());
        jobs.get(album).set(i.id, titleOf(i.title));
      }
      for (const [album, wanted] of jobs) {
        if (waiting.size >= 3) break;
        waiting.add(album);
        lookUp(album, wanted).then(() => { misses = 0; }, () => { failed.set(album, Date.now() + 60e3); if (++misses >= 3) restUntil = Date.now() + 120e3; }).finally(() => { waiting.delete(album); drawIcons(); });
      }
    }
    const eyes = new IntersectionObserver(list => { for (const e of list) if (!e.isIntersecting) seen.delete(e.target); else if (!seen.has(e.target)) seen.set(e.target, Date.now()); }, { rootMargin: "200px 0px" });
    const videoOf = d => { const i = infoOf(d); return !i?.id ? 0 : i.video || (i.kind === "OMV" ? i.id : known.get(i.id)?.[0] || 0); };

    shorts = { infoOf, videoOf, seen, albumPage, asked: id => known.has(id) };
    const watchedRows = new WeakSet(), ROWS = "ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item, ytmusic-two-row-item-renderer, ytmusic-card-shelf-renderer";
    const SONGS = new Set(["ATV", "OMV", "UGC", "OFFICIAL_SOURCE_MUSIC", "PRIVATELY_OWNED_TRACK"]);
    // the row's box, made when the row holds a song. Cards of music videos and an artist's Videos page are left as they are
    function sideOf(r, i) {
      const kind = r.localName, inCard = kind === "ytmusic-card-shelf-renderer", home = inCard ? r.querySelector(".card-content-container") : r;
      let side = home?.querySelector(":scope > .ml-side");
      const song = !!i?.id && SONGS.has(i.kind) && !(kind === "ytmusic-two-row-item-renderer" && i.kind !== "ATV") && !r.closest("[ml-vids]");
      if (!song || !home || r.closest("ytmusic-browse-response")?.browseId === "FEmusic_home") { side?.remove(); if (r.hasAttribute("ml-side")) r.removeAttribute("ml-side"); return null; }
      const inList = kind === "ytmusic-responsive-list-item-renderer" && !!r.closest("ytmusic-two-column-browse-results-renderer") && !!r.closest("ytmusic-playlist-shelf-renderer, ytmusic-shelf-renderer");      // a playlist, album, EP or single
      if (side && !!side.querySelector(":scope > .ml-four") !== inList) { side.remove(); side = null; }
      if (!side) {
        side = make("span"); side.className = "ml-side"; home.append(side);
        if (inList) { const four = make("span"); four.className = "ml-four"; four.setAttribute("popover", "manual"); side.append(four); }
      }
      // rows whose ⋮ only gets its room under the mouse
      const how = kind === "ytmusic-responsive-list-item-renderer" && !r.closest("ytmusic-two-column-browse-results-renderer, [ml-tops]") ? "room" : "";
      if (r.getAttribute("ml-side") !== how) r.setAttribute("ml-side", how);
      return side;
    }
    function drawIcons() {
      const queue = document.querySelectorAll("#ml-queue.open ytmusic-player-queue-item, ytmusic-app-layout[player-page-open] ytmusic-player-page ytmusic-player-queue-item, ytmusic-app-layout[player-page-open] ytmusic-player-page #tab-renderer ytmusic-responsive-list-item-renderer");      // the playback page's Related songs too
      const page = document.querySelector(PAGE), rows = [...page?.querySelectorAll(ROWS) || [], ...queue, nowRow];
      for (const r of rows) {
        if (!watchedRows.has(r)) { watchedRows.add(r); eyes.observe(r); }
        const i = infoOf(r.data), side = r === nowRow ? i?.id && r : sideOf(r, i); if (!side) continue;
        const has = !!videoOf(r.data), four = side.querySelector(":scope > .ml-four"); let b = side.querySelector(".ml-short");
        if (!four) continue;
        if (!b) {
          b = make("button"); b.type = "button"; b.className = "ml-short"; b.title = "Play the short"; b.setAttribute("aria-label", "Play the short");
          b.innerHTML = html('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5v14l9.5-7z"/><path d="M11.5 5l9.5 7-9.5 7"/></svg>');
          for (const t of ["mousedown", "pointerdown", "touchstart", "dblclick"]) b.addEventListener(t, e => e.stopPropagation(), { passive: true });      // not a drag of the row
          b.addEventListener("click", e => { e.stopPropagation(); e.preventDefault(); if (now?.row === r && now.id === infoOf(r.data)?.id) closeShort(true); else openShort(r); });
          b.addEventListener("pointerenter", () => { clearTimeout(dropTimer); clearTimeout(restTimer); restTimer = setTimeout(() => prepare(r), 80); });      // resting on it, not just passing by
          b.addEventListener("pointerdown", () => { clearTimeout(restTimer); prepare(r); });
          b.addEventListener("pointerleave", () => { clearTimeout(restTimer); clearTimeout(dropTimer); dropTimer = setTimeout(forget, 5000); });
          four.append(b);
        }
        if (b.disabled === has) { b.disabled = !has; b.title = has ? "Play the short" : "No short for this song"; b.setAttribute("aria-label", b.title); }
        b.classList.toggle("on", !!now && now.row === r && now.id === i.id);
      }
    }

    // --- which 29 seconds ---
    const asApp = (path, body) => pageFetch("/youtubei/v1/" + path + "?prettyPrint=false", { method: "POST", credentials: "omit", headers: { "content-type": "application/json" },
      body: JSON.stringify({ context: { client: { clientName: "IOS_MUSIC", clientVersion: "8.47.3", hl: "en", gl: "US" } }, ...body }) }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
    const parts = new Map(Object.entries(get("ml-short-parts", {})));      // video -> [from, to]
    const note = j => { for (const e of all(j, "reelWatchEndpoint")) if (e.videoId && e.endTimeSeconds > (e.startTimeSeconds || 0)) parts.set(e.videoId, [e.startTimeSeconds || 0, e.endTimeSeconds]); };
    async function findPart(video, list, at) {
      if (parts.has(video) || !list) return;
      // two small questions: the list's first 5 shorts, or the 8 after its first. Songs further down get the usual 1:00
      const ask = params => asApp("reel/reel_watch_sequence", { sequenceParams: btoa(params + "b" + String.fromCharCode(list.length) + list) }).then(note);
      const start = "PT:" + btoa("\x12\x0b" + "A".repeat(11)).replace(/=+$/, ""), inner = "j" + String.fromCharCode(start.length) + start;
      await Promise.all([at <= 0 && ask("\x1a" + String.fromCharCode(inner.length) + inner), at !== 0 && ask("")]);
      try { localStorage.setItem("ml-short-parts", JSON.stringify(Object.fromEntries([...parts].slice(-2000)))); } catch { /* no room */ }
    }
    // a row that is the video itself: its album comes from the song it belongs to (part 26 knows that one)
    async function albumListOf(video, playlist) {
      const mate = [...known].find(([, v]) => v[0] === video && v[2]); if (mate) return [mate[1][2], mate[1][3]];
      const song = (get("ml-songs", {})[video] || [])[1];
      if (song) {
        const q = await tube("/music/get_queue", { videoIds: [song] }), album = (JSON.stringify(q).match(/"browseId":"(MPREb_[\w-]+)"/) || [])[1];
        if (album) { await lookUp(album, new Map([[song, ""]])); const v = known.get(song); if (v?.[0] === video) return [v[2], v[3]]; }
      }
      return [/^(RDCLAK|OLAK)5uy_/.test(playlist || "") ? playlist : "", -1];
    }

    // each video's starting second is looked up once, ahead of the click
    const partJobs = new Map(); let partsRunning = 0;
    function partFor(d, playlist) {
      const video = videoOf(d), [, , list = "", at = -1] = known.get(infoOf(d).id) || [];
      if (parts.has(video)) return Promise.resolve();
      if (!partJobs.has(video)) {
        partsRunning++;
        partJobs.set(video, (async () => { const [l, i] = list ? [list, at] : await albumListOf(video, playlist); await findPart(video, l, i); })()
          .catch(e => console.info("Musicleaner shorts:", e)).finally(() => { partsRunning--; }));
      }
      return partJobs.get(video);
    }
    function askParts() {
      let songsKnown = null;
      for (const r of seen.keys()) {
        if (partsRunning >= 2) return;
        const d = r.data, video = r.isConnected && r.querySelector(".ml-four") && videoOf(d);
        if (!video || parts.has(video) || partJobs.has(video)) continue;
        // a row that is the video itself waits until part 26 knows its song
        if (!known.get(infoOf(d).id)?.[2] && !/^(RDCLAK|OLAK)5uy_/.test(listOf(r)) && !(songsKnown ||= get("ml-songs", {}))[video]) continue;
        partFor(d, listOf(r));
      }
    }
    const listOf = row => row.closest("ytmusic-playlist-shelf-renderer")?.data?.playlistId || infoOf(row.data)?.list || "";

    // --- the card ---
    const card = qEl("aside"); card.id = "ml-shorts"; card.setAttribute("aria-label", "Video short"); card.inert = true;
    const back = qEl("div", "back"), screen = qEl("div", "screen"), foot = qEl("div", "foot"), pic = qEl("img"), words = qEl("div"), nameEl = qEl("b"), byEl = qEl("span"), said = qEl("p");
    const qBtn2 = qEl("button", "q"), qMenu = qEl("div", "menu"); pic.alt = ""; qBtn2.title = "Video quality"; qBtn2.setAttribute("aria-haspopup", "menu"); qMenu.setAttribute("role", "menu"); qMenu.setAttribute("aria-label", "Video quality");
    words.append(nameEl, byEl); foot.append(pic, words, qBtn2); card.append(back, screen, foot, qMenu, said); document.body.appendChild(card);
    let now = null, mini = null, turn = 0;      // now: { row, id, video, from, to, resume }
    let ready = null, restTimer = 0, dropTimer = 0;      // ready: { video, from, to }, loaded and held still
    const shortVideo = () => mini?.querySelector("video");
    const wish = () => localStorage.getItem("ml-short-quality") || "max";
    // the choice for shorts must not become the choice for the big player: YouTube keeps both under one name
    function apart(f) { const k = "yt-player-quality", was = localStorage.getItem(k); try { f(); } finally { if (was === null) localStorage.removeItem(k); else localStorage.setItem(k, was); } }
    const qualities = () => (mini?.getAvailableQualityData?.() || []).filter(q => q.quality !== "auto" && q.isPlayable !== false);
    const heightOf = q => parseInt(q.qualityLabel, 10) || 0;
    function pickQuality() {      // the best one up to the choice; "max" is the best there is
      const qs = qualities(); if (!qs.length) return null;
      const w = wish();
      return w === "max" ? qs[0] : qs.find(q => heightOf(q) <= +w) || qs[qs.length - 1];
    }
    function setQuality() {
      const q = pickQuality(); qBtn2.hidden = !q; if (!q) return;
      const label = heightOf(q) >= 2160 ? "4K" : heightOf(q) + "p"; if (qBtn2.textContent !== label) { qBtn2.textContent = label; qBtn2.setAttribute("aria-label", "Video quality, " + label); }
      const cur = now || ready, key = cur?.video + q.quality; if (!cur || cur.set === key) return;
      cur.set = key; if (mini.getPlaybackQuality?.() === q.quality) return; apart(() => mini.setPlaybackQualityRange(q.quality, q.quality));
    }
    function openMenu(on) {
      if (on) {
        const best = pickQuality(), done = new Set();
        qMenu.replaceChildren(...qualities().filter(q => heightOf(q) && !done.has(heightOf(q)) && done.add(heightOf(q))).map((q, i) => {
          const b = qEl("button"); b.innerHTML = html(line('<path d="M2.5 8.5l3.5 3.5 7.5-8"/>')); b.prepend(heightOf(q) >= 2160 ? "4K" : heightOf(q) + "p");
          b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(heightOf(q) === heightOf(best)));
          b.addEventListener("click", () => { localStorage.setItem("ml-short-quality", i ? String(heightOf(q)) : "max"); setQuality(); openMenu(false); });
          return b;
        }));
      }
      qMenu.classList.toggle("open", on); qBtn2.setAttribute("aria-expanded", String(on));
    }
    qBtn2.addEventListener("click", e => { e.stopPropagation(); openMenu(!qMenu.classList.contains("open")); });
    card.addEventListener("click", e => {      // a click pauses, like on the phone; caught before the player, which would do the same and undo it
      if (qMenu.contains(e.target) || qBtn2.contains(e.target) || mini?.classList.contains("ad-showing")) return;
      e.stopPropagation(); e.preventDefault();
      if (qMenu.classList.contains("open")) return openMenu(false);
      if (mini && now) { if (mini.getPlayerState() === 1) mini.pauseVideo(); else mini.playVideo(); }
    }, true);

    function getPlayer() {
      if (mini) return mini;
      const cfg = JSON.parse(JSON.stringify(ytcfg.get("WEB_PLAYER_CONTEXT_CONFIGS").WEB_PLAYER_CONTEXT_CONFIG_ID_MUSIC_WATCH));
      cfg.rootElementId = "ml-short-player";      // the big player keeps its own name to itself
      yt.player.Application.create(screen, { args: {} }, cfg);
      mini = screen.querySelector("#ml-short-player");
      if (!mini?.loadVideoById) { mini = null; screen.replaceChildren(); throw new Error("no second player"); }
      return mini;
    }
    // Loaded but held still: the player's own play() is stopped until the click, so nothing is heard, seen or counted as played
    const letGo = () => { const v = shortVideo(); if (v && Object.hasOwn(v, "play")) delete v.play; };
    function load(video, held) {
      const p = getPlayer(), [from, to] = parts.get(video) || [60, 89], v = shortVideo();
      letGo();
      if (held && v) v.play = () => Promise.reject(new DOMException("held", "NotAllowedError"));
      matchVolume();
      apart(() => { const n = wishName(); p.setPlaybackQualityRange(n, n); p.loadVideoById({ videoId: video, startSeconds: from }); });
      return { video, from, to };
    }
    // the quality is asked for before the video loads: changing it afterwards means loading twice
    const NAMES = [[4320, "highres"], [2160, "hd2160"], [1440, "hd1440"], [1080, "hd1080"], [720, "hd720"], [480, "large"], [360, "medium"], [240, "small"], [144, "tiny"]];
    const wishName = () => wish() === "max" ? "highres" : (NAMES.find(([h]) => h <= +wish()) || NAMES[8])[1];
    async function prepare(row) {
      const video = videoOf(row.data); if (!video || now || ready?.video === video) return;
      const my = ++turn;
      await Promise.race([partFor(row.data, listOf(row)), new Promise(r => setTimeout(r, 500))]);
      if (my !== turn || now) return;
      try { getPlayer(); if (!shortVideo()) return; ready = load(video, true); } catch (e) { return console.info("Musicleaner shorts:", e); }
      const mine = ready;      // the wanted quality is fetched right away too
      const t = setInterval(() => { if (ready !== mine || mine.set) return clearInterval(t); if (!mini.classList.contains("ad-showing") && mini.getVideoData?.()?.video_id === video) setQuality(); }, 60);
    }
    function forget() {      // not clicked after all
      if (!ready || now) return;
      ready = null; turn++; try { mini.stopVideo(); } catch { /* nothing loaded */ } letGo();
    }
    function placeShort() {      // the queue card's place: same right edge, top and bottom; upright like the phone
      placeQueue();
      const bar = barEl()?.getBoundingClientRect().top || innerHeight - 72;
      let right = parseFloat(qBox.style.left) + parseFloat(qBox.style.width), top = parseFloat(qBox.style.top), h = parseFloat(qBox.style.height);
      if (!(h > 0)) { right = innerWidth - 28; top = 76; h = Math.max(220, bar - 24 - top); }      // signed out there is no account picture to line up with
      const w = Math.min(Math.round(h * 9 / 16), innerWidth - 32);
      Object.assign(card.style, { left: Math.round(right - w) + "px", width: w + "px", top: top + "px", height: h + "px" });
    }
    async function openShort(row) {
      const d = row.data, { id, title, by } = infoOf(d), video = videoOf(d), my = ++turn, big = player();
      const resume = now ? now.resume : big?.getPlayerState?.() === 1 || big?.getPlayerState?.() === 3;
      const held = !now && ready?.video === video ? ready : null; ready = null; clearTimeout(restTimer); clearTimeout(dropTimer);
      const fromQueue = now ? now.fromQueue : qBox.contains(row);
      now = { row, id, video, from: 60, to: 89, resume, ...held, fromQueue, page: pageOpen() };
      const head = row.closest("ytmusic-two-column-browse-results-renderer")?.querySelector("ytmusic-responsive-header-renderer");      // an album's rows have no cover and no artist: its header does
      openQueue(false); openMenu(false); placeShort();
      const cover = (row.querySelector(".left-items img, .thumbnail-container img, ytmusic-thumbnail-renderer img") || head?.querySelector("ytmusic-thumbnail-renderer img, img"))?.src || d.thumbnail?.thumbnails?.at(-1)?.url || "";
      pic.src = cover; back.style.backgroundImage = cover ? `url("${cover}")` : "";
      nameEl.textContent = ownName(id, title); byEl.textContent = originals.artists(by) || head?.querySelector(".strapline-text, .strapline, .byline")?.textContent.trim() || "";
      said.textContent = ""; qBtn2.hidden = true; card.classList.remove("playing"); card.classList.add("open"); card.inert = false; drawIcons();
      big?.pauseVideo?.();
      if (held) { letGo(); matchVolume(); mini.playVideo(); return; }
      try { mini?.pauseVideo(); } catch { /* not started yet */ }
      await Promise.race([partFor(d, listOf(row)), new Promise(r => setTimeout(r, 500))]);      // never waits longer than this for the starting second
      if (my !== turn) return;
      try {
        Object.assign(now, load(video, false));
      } catch (e) { console.info("Musicleaner shorts:", e); said.textContent = "This short can't play right now."; }
    }
    function closeShort(resume, back = resume) {      // back: to the queue card, when it was opened there
      if (!now) return;
      const was = now; now = null; turn++;
      openMenu(false); card.classList.remove("open", "playing"); card.inert = true; drawIcons();
      try { mini?.pauseVideo(); } catch { /* not started */ }
      if (resume && was.resume) player()?.playVideo?.();
      if (back && was.fromQueue && !pageOpen()) openQueue(true);
    }
    function matchVolume() {      // the volume in the bar counts here too
      const big = player(); if (!mini || !big?.getVolume) return;
      if (mini.getVolume() !== big.getVolume()) mini.setVolume(big.getVolume());
      if (mini.isMuted() !== big.isMuted()) { if (big.isMuted()) mini.mute(); else mini.unMute(); }
    }
    screen.addEventListener("playing", e => { if (now && e.target.currentTime > now.from - 2) { card.classList.add("playing"); said.textContent = ""; } }, true);      // shown at once
    setInterval(() => {
      if (!now) return;
      if (pageOpen() !== now.page) return closeShort(false);
      const v = shortVideo(), ad = mini?.classList.contains("ad-showing"); if (!v) return;
      matchVolume();
      const state = mini.getPlayerState();
      if ((state === 1 && v.currentTime > now.from - 2) || ad) { card.classList.add("playing"); said.textContent = ""; }
      if (mini.querySelector(".ytp-error") && state === -1) said.textContent = "This short can't play right now.";
      if (ad) return;
      if (state === 1 || state === 2 || state === 3) setQuality();
      if (v.duration && now.from >= v.duration - 5) { now.from = Math.max(0, v.duration / 3); now.to = Math.min(v.duration, now.from + 29); mini.seekTo(now.from, true); }      // a video shorter than the usual start
      else if (state === 0 || (state === 1 && v.currentTime >= Math.min(now.to, v.duration || 1e9))) { mini.seekTo(now.from, true); mini.playVideo(); }      // round and round, like on the phone
    }, 200);

    // it closes with its own icon, Escape, a click outside, or when a song starts. The bar's volume can be used meanwhile
    document.addEventListener("pointerdown", e => {
      if (!now) return;
      const path = e.composedPath();
      if (path.includes(card)) return;
      if (path.includes(qBtn) || path.some(n => n.classList?.contains("ml-short"))) return;
      if (path.some(n => n.localName === "ytmusic-player-bar" || n.id === "ml-vol")) return;
      closeShort(true);
    }, true);
    qBtn.addEventListener("click", () => closeShort(true, false), true);
    document.addEventListener("play", e => { if (now && e.target.closest?.("#movie_player")) closeShort(false); }, true);
    document.addEventListener("keydown", e => { if (now && e.key === "Escape") { e.stopPropagation(); if (qMenu.classList.contains("open")) openMenu(false); else closeShort(true); } }, true);
    addEventListener("resize", () => { if (now) placeShort(); });
    let warm = false;
    dress.push(drawIcons);
    setInterval(() => {
      drawIcons(); askShorts(); askParts();
      // the player itself is made in a quiet moment, once there is an icon to click
      if (!warm && !mini && document.querySelector(".ml-short") && player()) { warm = true; (window.requestIdleCallback || setTimeout)(() => { try { getPlayer(); } catch { /* tried again at the click */ } }); }
    }, 700);
  }

  /* ---------- 30. player bar: a card about the artist under the mouse ----------
     The mouse on an artist's name in the bar shows a little popup with the artist page's photo
     and description, just above the bar's left end. It looks like the top of the artist's page: the photo, with
     the name over its faded foot. With several artists it follows the one under the mouse. It only shows things:
     clicks go through it, and the name still opens the artist's page. */
  {
    const W = 282, H = 330, TEXT_H = 212;      // the card, and the photo's height over a full description
    const css = document.createElement("style");
    css.textContent = `
      #ml-artist { position: fixed; z-index: 103; box-sizing: border-box; width: ${W}px; height: var(--h, ${H}px); max-width: calc(100vw - 16px); display: flex; flex-direction: column; overflow: hidden; background: #1f1f22; color: #f1f1f2; border-radius: 14px; font-family: Roboto, "Noto Sans", sans-serif;
        box-shadow: 0 0 0 1px rgba(255, 255, 255, .06), 0 20px 50px -16px rgba(0, 0, 0, .7), 0 2px 8px rgba(0, 0, 0, .2); pointer-events: none;
        opacity: 0; visibility: hidden; transform: translateY(8px); transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .22s; }
      #ml-artist.open { opacity: 1; visibility: visible; transform: none; transition: opacity .16s, transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s; }
      #ml-artist i { flex: 1; min-height: 0; margin-bottom: -58px; background: center / cover no-repeat; mask: linear-gradient(#000 calc(100% - 100px), transparent); }      /* all the room the words leave */
      #ml-artist i[hidden] { display: none; }
      #ml-artist:has(i[hidden]) { height: auto; }
      #ml-artist > div { position: relative; flex: none; padding: 16px; }
      #ml-artist i:not([hidden]) + div { padding-top: 0; }
      #ml-artist b { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font: 700 20px/26px Roboto, "Noto Sans", sans-serif; color: #fff; text-shadow: 0 1px 6px rgba(0, 0, 0, .5); }
      #ml-artist small { display: block; font: 400 12px/16px Roboto, "Noto Sans", sans-serif; color: #c8c8cc; text-shadow: 0 1px 4px rgba(0, 0, 0, .5); }
      #ml-artist p { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: var(--lines, 6); overflow: hidden; margin: 10px 0 0; font: 400 12.5px/18px Roboto, "Noto Sans", sans-serif; color: #dcdce0; }
      #ml-artist :is(small, p):empty { display: none; }`;
    document.head.appendChild(css);
    const card = qEl("div"); card.id = "ml-artist"; card.setAttribute("role", "tooltip");
    const pic = qEl("i"), name = qEl("b"), fans = qEl("small"), about = qEl("p"), words = qEl("div");
    pic.hidden = true; words.append(name, fans, about); card.append(pic, words); document.body.appendChild(card);

    const textOf = t => (t?.runs || []).map(r => r.text).join("").trim();
    const known = new Map();      // artist -> Promise<what the card shows>, the last 60
    function ask(id) {
      let p = known.get(id);
      if (p) return p;
      p = (async () => {
        const j = await tube("/browse", { browseId: id });
        const head = j?.header?.musicImmersiveHeaderRenderer || j?.header?.musicVisualHeaderRenderer;
        if (!head) return null;
        const story = head.description || all(j.contents, "musicDescriptionShelfRenderer")[0]?.description;
        // the last line only says that the text is Wikipedia's
        const text = textOf(story).replace(/\n+[^\n]*https?:\/\/\w+\.wikipedia\.org\/[^\n]*$/, "").replace(/\s*\n\s*/g, " ");
        const src = all(head.thumbnail || head.foregroundThumbnail, "thumbnails")[0]?.at(-1)?.url || "";
        const px = n => Math.round(n * Math.max(1, devicePixelRatio));
        const url = GOOGLE.test(src) && src.includes("=") ? `${photoOf(src)}=w${px(W)}-h${px(text ? TEXT_H : H)}-p-l95-rj` : src;
        const img = new Image();
        const ready = url ? new Promise(done => { img.onload = () => done(true); img.onerror = () => done(false); img.src = url; }) : Promise.resolve(false);
        return { name: textOf(head.title), fans: textOf(head.monthlyListenerCount), text, url, ready };
      })().catch(() => null);
      known.set(id, p);
      p.then(a => { if (!a) known.delete(id); });      // asked again next time
      if (known.size > 60) known.delete(known.keys().next().value);
      return p;
    }

    const linkId = a => a?.getAttribute("href")?.match(/channel\/(UC[\w-]{22})/)?.[1];
    const linkAt = e => { const a = e.target.closest?.("ytmusic-player-bar .byline a"); return linkId(a) ? a : null; };
    let over = null, shown = "", openTimer = 0, closeTimer = 0;
    function close(now) {
      over = null; clearTimeout(openTimer); clearTimeout(closeTimer);
      // a moment's grace, for the way from one artist to the next
      closeTimer = setTimeout(() => { card.classList.remove("open"); shown = ""; }, now ? 0 : 120);
    }
    async function open(link) {
      const id = linkId(link), a = await ask(id), still = () => over === link && link.isConnected && linkId(link) === id;
      if (!a || !still()) return;
      const loaded = await Promise.race([a.ready, new Promise(r => setTimeout(r, 1500, null))]);      // null: slow, it comes in later
      if (!still()) return;
      name.textContent = originals.artists(a.name) || link.textContent; fans.textContent = a.fans; about.textContent = a.text;
      const put = ok => { pic.hidden = !ok; if (ok) pic.style.backgroundImage = `url("${a.url}")`; };      // not an <img>: part 1 would swap this crop for the whole original
      put(loaded);
      if (loaded === null) a.ready.then(ok => { if (ok && shown === id) put(true); });
      // level with the sidebar's left and bottom edges: the gap over the bar is the one beside it. A short window gets a shorter card
      const b = barEl().getBoundingClientRect(), left = Math.max(8, Math.round(b.left)), h = Math.min(H, Math.round(b.top - left - 8));
      card.style.left = left + "px"; card.style.bottom = Math.round(innerHeight - b.top + left) + "px";
      card.style.setProperty("--h", h + "px"); card.style.setProperty("--lines", Math.max(1, Math.min(6, Math.floor((h - 222) / 18))));
      shown = id; card.classList.add("open");
    }
    function enter(link) {
      if (over === link) return;
      clearTimeout(openTimer); clearTimeout(closeTimer);
      over = link; ask(linkId(link));
      openTimer = setTimeout(open, shown ? 0 : 200, link);      // not when the mouse is only passing by
    }
    document.addEventListener("pointerover", e => {
      if (e.pointerType === "touch") return;
      const info = e.target.closest?.("ytmusic-player-bar .content-info-wrapper");
      if (info) {
        info.querySelectorAll(".byline[title], .byline [title]").forEach(n => n.removeAttribute("title"));      // the browser's own note would lie over the card
        info.querySelectorAll(".byline a").forEach(a => { const id = linkId(a); if (id) ask(id); });            // asked for a little early
      }
      const link = linkAt(e);
      if (link) enter(link); else if (over) close();
    }, { capture: true, passive: true });
    document.documentElement.addEventListener("pointerleave", () => { if (over) close(); });
    document.addEventListener("pointerdown", () => { if (over || shown) close(true); }, true);
    document.addEventListener("focusin", e => { const link = linkAt(e); if (link?.matches(":focus-visible")) enter(link); else if (over) close(); }, true);
    document.addEventListener("keydown", e => { if (e.key === "Escape" && shown) close(true); }, true);
    addEventListener("resize", () => { if (shown) close(true); });
    // the next song started under a resting mouse
    setInterval(() => { if (over && (!over.isConnected || (shown && linkId(over) !== shown))) close(true); }, 300);
  }

  /* ---------- 34. a song's three dots: the menu of the phone app ----------
     Every song's three dots open the phone app's song menu, without the download rows, with a thumbs down right of the thumbs up, and the title cut early enough to leave a gap before them. It is still YouTube Music's own menu, so every row does what it always did. This part adds the top (title, artist, length,
     thumbs), makes three rows into tiles, sorts the rest like the phone and leaves out Download and "Add to liked songs"
     (the thumbs up does that). Rows the phone lacks (Remove from queue, Report...) stay, lower down. The menus of albums,
     artists and playlists use the same box and are left alone. */
  {
    const W = 300, EDGE = 8, ROW = 40, ROW_MIN = 34;      // rows come closer together only when the menu would not fit
    const TILES = ["QUEUE_PLAY_NEXT", "MIX", "SHARE"];
    const ROWS = ["ADD_TO_REMOTE_QUEUE", "BOOKMARK_BORDER", "BOOKMARK", "ADD_TO_PLAYLIST", "REMOVE_FROM_PLAYLIST", "REMOVE", "ALBUM", "ARTIST", "PEOPLE_GROUP", "KEEP", "KEEP_OFF"];
    const HIDDEN = ["FAVORITE", "UNFAVORITE"];
    const M = "html ytmusic-menu-popup-renderer[ml-song]", LIST = `${M} > tp-yt-paper-listbox`;
    const css = document.createElement("style");
    css.textContent = `
      html tp-yt-iron-dropdown[ml-song] { left: var(--ml-x) !important; top: var(--ml-y) !important; right: auto !important; bottom: auto !important; max-width: none !important; max-height: none !important; }
      ${M} { box-sizing: border-box !important; width: ${W}px !important; max-width: none !important; max-height: calc(100vh - ${EDGE * 2}px) !important; overflow: hidden auto !important; background: #1c1c1e !important; }
      ${M} > .hidden-button { position: absolute !important; }
      ${LIST} { display: grid !important; grid-template-columns: repeat(6, minmax(0, 1fr)); column-gap: 10px; width: 100% !important; min-width: 0 !important; max-width: none !important; border: 0 !important; border-radius: 0 !important; padding: 18px 20px 12px !important; }
      #ml-song-top { display: none; }
      ${M} > #ml-song-top { position: sticky; top: 0; z-index: 1; box-sizing: border-box; display: flex; align-items: center; padding: 16px 13px 15px 20px; background: #1c1c1e; border-bottom: 1px solid rgba(255, 255, 255, .12); font-family: Roboto, "Noto Sans", sans-serif; }
      #ml-song-top > div { flex: 1; min-width: 0; margin-right: 18px; }
      #ml-song-top b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; font: 500 15px/20px Roboto, "Noto Sans", sans-serif; color: #fff; }
      #ml-song-top small { display: flex; margin-top: 4px; min-height: 16px; white-space: pre; font: 400 12px/16px Roboto, "Noto Sans", sans-serif; color: #a2a2a8; }
      #ml-song-top small span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; }      /* a long artist gives way, the length stays whole */
      #ml-song-top button { flex: none; width: 34px; height: 34px; padding: 0; border: 0; background: none; color: #dcdce0; cursor: pointer; display: grid; place-items: center; transition: color .15s, transform .15s; }
      #ml-song-top button:hover, #ml-song-top button[aria-pressed="true"] { color: #fff; }
      #ml-song-top button:active { transform: scale(.88); }
      #ml-song-top button:focus { outline: none; }
      #ml-song-top button:focus-visible { outline: 2px solid rgba(255, 255, 255, .7); outline-offset: -3px; border-radius: 8px; }
      #ml-song-top svg { display: block; width: 20px; height: 20px; fill: currentColor; pointer-events: none; }
      #ml-song-top [data-do="DISLIKE"] svg { rotate: 180deg; }
      #ml-song-top button[aria-pressed="true"] .off, #ml-song-top button[aria-pressed="false"] .on { display: none; }
      ${LIST} > [ml-item="hide"] { display: none !important; }
      ${LIST} > [ml-item="row"] { grid-column: 1 / -1; width: auto !important; margin: 0 -10px !important; height: var(--ml-row, 40px) !important; min-height: var(--ml-row, 40px) !important; }
      ${LIST} > [ml-item="row"] :is(a.yt-simple-endpoint, tp-yt-paper-item) { height: var(--ml-row, 40px) !important; min-height: var(--ml-row, 40px) !important; }
      ${LIST} > [ml-item="row"], ${LIST} > [ml-item="row"] > a.yt-simple-endpoint { box-sizing: border-box !important; }
      ${LIST} > [ml-item="row"]:not(:has(> a)), ${LIST} > [ml-item="row"] > a.yt-simple-endpoint { padding: 0 10px !important; }
      ${LIST} > [ml-item="row"]:has(> a) { padding: 0 !important; }
      ${LIST} > [ml-item="row"] yt-icon.icon { width: 20px !important; height: 20px !important; margin: 0 !important; }
      ${LIST} > [ml-item="row"] .text { font-size: 14px !important; margin-left: 18px !important; }
      ${LIST} > [ml-item="tile"] { grid-column: span var(--ml-span, 2); box-sizing: border-box !important; height: auto !important; min-height: 0 !important; margin: 0 0 14px !important; padding: 0 !important; background: none !important; border-radius: 10px !important; overflow: visible !important; cursor: pointer; }
      ${LIST} > [ml-item="tile"]:not(:has(> a)), ${LIST} > [ml-item="tile"] > a.yt-simple-endpoint { box-sizing: border-box !important; display: flex !important; flex-direction: column !important; align-items: stretch !important; height: auto !important; min-height: 0 !important; padding: 0 !important; background: none !important; }
      ${LIST} > [ml-item="tile"]:has(> a) { display: block !important; }
      ${LIST} > [ml-item="tile"] yt-icon.icon { box-sizing: border-box !important; width: 100% !important; height: 48px !important; margin: 0 !important; display: flex !important; align-items: center; justify-content: center; border-radius: 10px; background: rgba(255, 255, 255, .09); transition: background-color .15s; }
      ${LIST} > [ml-item="tile"]:is(:hover, :focus-visible, :has(:focus-visible)) yt-icon.icon { background: rgba(255, 255, 255, .17); }
      ${LIST} > [ml-item="tile"] yt-icon.icon > * { width: 20px !important; height: 20px !important; }
      ${LIST} > [ml-item="tile"] .text { margin: 8px 0 0 !important; width: 100% !important; text-align: center !important; overflow: hidden !important; white-space: nowrap !important; text-overflow: ellipsis !important; font: 500 12px/16px Roboto, "Noto Sans", sans-serif !important; }`;
    document.head.appendChild(css);

    const UP = "M9.221 1.795a1 1 0 011.109-.656l1.04.173a4 4 0 013.252 4.784L14 9h4.061a3.664 3.664 0 013.576 2.868A3.68 3.68 0 0121 14.85l.02.087A3.815 3.815 0 0120 18.5v.043l-.01.227a2.82 2.82 0 01-.135.663l-.106.282A3.754 3.754 0 0116.295 22h-3.606l-.392-.007a12.002 12.002 0 01-5.223-1.388l-.343-.189-.27-.154a2.005 2.005 0 00-.863-.26l-.13-.004H3.5a1.5 1.5 0 01-1.5-1.5V12.5A1.5 1.5 0 013.5 11h1.79l.157-.013a1 1 0 00.724-.512l.063-.145 2.987-8.535Zm-1.1 9.196A3 3 0 015.29 13H4v4.998h1.468a4 4 0 011.986.528l.27.155.285.157A10 10 0 0012.69 20h3.606c.754 0 1.424-.483 1.663-1.2l.03-.126a.819.819 0 00.012-.131v-.872l.587-.586c.388-.388.577-.927.523-1.465l-.038-.23-.02-.087-.21-.9.55-.744A1.663 1.663 0 0018.061 11H14a2.002 2.002 0 01-1.956-2.418l.623-2.904a2 2 0 00-1.626-2.392l-.21-.035-2.71 7.741Z";
    const UP_ON = "M10.72 2.18a3.263 3.263 0 012.352 4.063l-.708 2.476a1 1 0 00.962 1.275h5.29c.848 0 1.624.48 2.003 1.238l.179.359a1.785 1.785 0 01-.6 2.279.446.446 0 00-.198.37v.07c0 .124.041.246.116.346a2.375 2.375 0 01-.41 3.278l-.5.399a.38.38 0 00-.123.416l.07.206c.217.653.1 1.372-.313 1.923a2.8 2.8 0 01-2.24 1.12l-3.914-.002a12 12 0 01-5.952-1.584l-.272-.155a2.002 2.002 0 00-.993-.265H3a1 1 0 01-1-1v-5.996a1 1 0 011.002-1L5.789 12a1 1 0 00.945-.67l3.02-8.628a.816.816 0 01.967-.523Z";
    const glyph = (d, cls) => {
      const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      s.setAttribute("viewBox", "0 0 24 24"); if (cls) s.setAttribute("class", cls); p.setAttribute("d", d); s.append(p); return s;
    };
    const top = qEl("div"), words = qEl("div"), name = qEl("b"), line = qEl("small"), who = qEl("span"), long = qEl("span"); line.append(who, long); top.id = "ml-song-top";
    const button = (what, label, ...pics) => { const b = qEl("button"); b.dataset.do = what; b.setAttribute("aria-label", label); b.append(...pics); return b; };
    const up = button("LIKE", "Like", glyph(UP, "off"), glyph(UP_ON, "on")), down = button("DISLIKE", "Dislike", glyph(UP, "off"), glyph(UP_ON, "on"));
    words.append(name, line); top.append(words, up, down);

    const dataOf = n => n?.inst?.data || n?.data;
    const textOf = t => t?.simpleText || (t?.runs || []).map(r => r.text).join("").trim();
    const typeOf = d => d?.icon?.iconType || d?.defaultIcon?.iconType || "";
    const store = () => { const a = document.querySelector("ytmusic-app"); return a?.inst?.store || a?.store; };
    const put = (e, text) => { if (e.textContent !== text) e.textContent = text; };

    // what the row that was clicked says about its song; the artist only when it is surely one
    const TIME = /^\d+(:\d\d)+$/;
    function read(d) {
      const cols = (d.flexColumns || []).map(c => c.musicResponsiveListItemFlexColumnRenderer?.text);
      const parts = [cols[1], cols[2], d.longBylineText, d.shortBylineText, d.subtitle].flatMap(t => {
        const out = [[]];
        for (const r of t?.runs || []) if (r.text.trim() === "•") out.push([]); else out.at(-1).push(r);
        return out;
      });
      const isArtist = r => /_(ARTIST|USER_CHANNEL)$/.test(r.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || "");
      const say = p => p.map(r => r.text).join("").trim();
      return {
        title: textOf(cols[0]) || textOf(d.title), artist: say(parts.find(p => p.some(isArtist)) || []),
        time: [textOf(d.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text), textOf(d.lengthText), ...parts.map(say)].find(t => TIME.test(t)) || "",
      };
    }
    const songs = new Map();      // video id -> Promise<{title, artist, time}>, the last 100
    function lookUp(id) {
      let p = songs.get(id);
      if (p) return p;
      p = tube("/music/get_queue", { videoIds: [id] }).then(j => {
        const v = itemOf(j?.queueDatas?.[0]?.content || {});
        if (!v) return null;
        const s = read(v); return { ...s, artist: s.artist || textOf(v.shortBylineText) };
      }).catch(() => null);
      songs.set(id, p); p.then(s => { if (!s) songs.delete(id); });
      if (songs.size > 100) songs.delete(songs.keys().next().value);
      return p;
    }

    // where the menu was asked for
    let from = null;
    const noted = e => { from = { path: e.composedPath(), x: e.clientX, y: e.clientY, right: e.type === "contextmenu" }; };
    document.addEventListener("click", e => { if (!e.composedPath().includes(top)) noted(e); }, true);
    document.addEventListener("contextmenu", noted, true);

    let now = null;      // the open song menu: { pop, drop, id, menu, like }
    const likeOf = () => store()?.getState?.().likeStatus?.videos?.[now.id] || now.like;
    function paintLike() {
      const s = likeOf();
      for (const b of [up, down]) { const on = String(b.dataset.do === s); if (b.getAttribute("aria-pressed") !== on) b.setAttribute("aria-pressed", on); }
    }
    function tidy(pop, drop) {
      if (!pop.hasAttribute("ml-song")) return;
      pop.removeAttribute("ml-song"); drop.removeAttribute("ml-song");
      for (const e of pop.querySelectorAll("[ml-item]")) { e.removeAttribute("ml-item"); e.style.removeProperty("order"); e.style.removeProperty("--ml-span"); }
      (drop.inst || drop).refit?.();      // it was measured while the song menu's place still held it
    }
    // under the dots, or over them, or beside them: always whole inside the window
    function place(pop, drop) {
      const goal = (drop.inst || drop).positionTarget?.getBoundingClientRect?.();
      const dots = !from?.right && goal?.width ? goal : null;
      const room = dots?.top > innerHeight * .8 ? dots.top - 2 - EDGE : innerHeight - EDGE * 2;      // the player bar's own menu stays over the bar
      pop.style.setProperty("--ml-row", ROW + "px");
      const over = pop.scrollHeight - room, rows = pop.querySelectorAll('[ml-item="row"]').length;
      if (over > 0 && rows) pop.style.setProperty("--ml-row", Math.max(ROW_MIN, ROW - Math.ceil(over / rows)) + "px");
      const h = Math.min(pop.offsetHeight, innerHeight - EDGE * 2), w = pop.offsetWidth;
      const low = innerHeight - EDGE - h, clampY = y => Math.max(EDGE, Math.min(y, low));
      let x, y;
      if (dots) {
        x = dots.right - w;
        if (dots.bottom + 2 <= low) y = dots.bottom + 2;
        else if (dots.top - 2 - h >= EDGE) y = dots.top - 2 - h;
        else { y = clampY(dots.top); x = dots.left - w - 2; if (x < EDGE) x = dots.right + 2; }
      } else {
        x = from?.x ?? 0; y = clampY(from?.y ?? 0);
        if (x + w > innerWidth - EDGE) x -= w;
      }
      drop.style.setProperty("--ml-x", Math.round(Math.max(EDGE, Math.min(x, innerWidth - EDGE - w))) + "px");
      drop.style.setProperty("--ml-y", Math.round(y) + "px");
    }
    function dressMenu(pop, drop) {
      const menu = dataOf(pop), items = [...pop.querySelectorAll(":scope > tp-yt-paper-listbox > *")];
      if (!menu?.items || items.length < menu.items.length) return;      // not filled in yet
      const kinds = items.map(e => typeOf(dataOf(e)));
      const next = dataOf(items[kinds.indexOf("QUEUE_PLAY_NEXT")]), id = next?.serviceEndpoint?.queueAddEndpoint?.queueTarget?.videoId;
      if (!id) { now = null; tidy(pop, drop); return; }      // an album, an artist, a playlist
      if (now?.menu === menu && now.count === items.length && items.every(e => e.hasAttribute("ml-item"))) return;
      const tiles = TILES.filter(t => kinds.includes(t));
      items.forEach((e, i) => {
        const k = kinds[i], tile = tiles.indexOf(k), row = ROWS.indexOf(k);
        const as = HIDDEN.includes(k) || e.localName === "ytmusic-menu-service-item-download-renderer" ? "hide" : tile >= 0 ? "tile" : "row";
        e.setAttribute("ml-item", as);
        e.style.order = as === "tile" ? tile : row >= 0 ? 10 + row : 50 + i;
        if (as === "tile") e.style.setProperty("--ml-span", 6 / tiles.length); else e.style.removeProperty("--ml-span");
      });
      const thumbs = (menu.topLevelButtons || []).map(b => b.likeButtonRenderer).find(Boolean), heart = dataOf(items[kinds.findIndex(k => HIDDEN.includes(k))]);
      const liked = heart && (typeOf(heart) === "UNFAVORITE") !== !!heart.isToggled;
      now = { pop, drop, id, menu, count: items.length, thumbs, like: thumbs?.likeStatus || (liked ? "LIKE" : "INDIFFERENT") };

      const path = from?.path || [], inBar = path.some(n => n.localName === "ytmusic-player-bar");
      const host = path.map(dataOf).find(d => d && (d.flexColumns || d.title) && JSON.stringify(d).includes(id));
      const said = host ? read(host) : { title: inBar ? barEl().querySelector(".content-info-wrapper .title")?.textContent.trim() || "" : "", artist: "", time: "" };
      const show = s => { put(name, ownName(id, s.title)); put(who, originals.artists(s.artist)); put(long, (s.artist && s.time ? " • " : "") + s.time); };
      show(said);
      if (top.nextElementSibling !== pop.querySelector(":scope > tp-yt-paper-listbox") || top.parentNode !== pop) pop.querySelector(":scope > tp-yt-paper-listbox").before(top);
      pop.setAttribute("ml-song", ""); drop.setAttribute("ml-song", "");
      paintLike(); pop.scrollTop = 0; place(pop, drop);
      if (!said.title || !said.artist || !said.time) lookUp(id).then(s => {
        if (!s || now?.menu !== menu) return;
        show({ title: said.title || s.title, artist: said.artist || s.artist, time: said.time || s.time });
        if (isOpen(drop)) place(pop, drop);
      });
    }
    const isOpen = drop => drop.getAttribute("aria-hidden") !== "true" && drop.style.display !== "none";
    function look() {
      for (const pop of document.querySelectorAll("ytmusic-popup-container ytmusic-menu-popup-renderer")) {
        const drop = pop.closest("tp-yt-iron-dropdown");
        if (drop && isOpen(drop)) dressMenu(pop, drop); else if (now?.pop === pop) now = null;
      }
    }
    // before the menu is drawn: the watcher is told of the change first
    const watch = new MutationObserver(look);
    const start = setInterval(() => {
      const box = document.querySelector("ytmusic-popup-container");
      if (!box) return;
      clearInterval(start); watch.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-hidden", "style"] }); look();
    }, 100);
    setInterval(() => { if (now) paintLike(); }, 250);
    addEventListener("resize", () => { if (now) place(now.pop, now.drop); });

    top.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      e.stopPropagation(); if (!now) return;
      const status = likeOf() === b.dataset.do ? "INDIFFERENT" : b.dataset.do;
      const own = now.thumbs?.serviceEndpoints?.find(s => s.likeEndpoint?.status === status);
      askSite(now.pop, own || { likeEndpoint: { status, target: { videoId: now.id } } });
      now.like = status; paintLike();
    });
  }

  /* ---------- 32. a like button with its count on every song ----------
     An outlined heart with a little number at its top right: how many people liked the song. It is the first thing in the box part 28 puts in every song row (.ml-side, LIKE_W wide there).
     The number is of the song that is shown and played: a song and its music video each have their own likes on YouTube. It is asked
     without the account. No answer: a heart without a number.
     The answers take a tenth of a second, but the page is so busy while it is built that
     asking six at a time, once the rows stood, took seconds. So the songs of a page are asked about as soon as its data arrives, before it is drawn,
     and those of the queue before it is opened; everything on the screen goes at once, a screen ahead while scrolling; and a number stays
     for 60 days: after three it is asked again, with the old one in its place until then.
     A click likes that song in your account with YouTube Music's own question, a second one takes it back, and so does the heart in
     the player bar. The heart is 17px, at the left end of its room. A playlist row that shows a song in place of its saved video (part 29) counts as liked when either of the two is,
     and taking the like back takes it from both. */
  {
    const likeCss = document.createElement("style");
    likeCss.textContent = `
      .ml-side > .ml-like { position: relative; flex: none; box-sizing: border-box; width: ${LIKE_W}px; height: 32px; margin: 0; padding: 0; border: 0; background: none; outline: none; color: rgba(255, 255, 255, .7); cursor: pointer; transition: color .2s ease-out; }
      .ml-side:not(:has(> .ml-four)) > .ml-like { width: 48px; }
      .ml-side > .ml-like:hover { color: #fff; }
      .ml-like svg { position: absolute; left: 2px; top: 8px; width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linejoin: round; transition: transform .2s cubic-bezier(.2, .8, .2, 1); }
      .ml-like:hover svg { transform: scale(1.08); }
      .ml-like[ml-count] svg { clip-path: polygon(-10% -10%, 61% -10%, 61% 37%, 110% 37%, 110% 110%, -10% 110%); }      /* the outline makes room for the number */
      .ml-like::after { content: attr(ml-count); position: absolute; left: 14px; top: 4px; font: 500 9.5px/11px Roboto, "Noto Sans", sans-serif; font-variant-numeric: tabular-nums; letter-spacing: 0; white-space: nowrap; color: inherit; }
      #ml-queue .ml-side > .ml-like { width: 44px; }
      /* in the player bar: a little bigger, like its neighbours */
      ytmusic-player-bar #ml-now-like { order: 0; width: 52px; height: 36px; }
      ytmusic-player-bar #ml-now-like > .ml-like { width: 52px; height: 36px; }
      #ml-now-like svg { top: 8px; width: 21px; height: 21px; }
      #ml-now-like > .ml-like::after { left: 17px; top: 4px; font-size: 11px; line-height: 12px; }
      .ml-like[aria-pressed="true"] svg { fill: #ff4d67; stroke: #ff4d67; }
      .ml-like:focus-visible svg { outline: 1px solid rgba(255, 255, 255, .6); outline-offset: 3px; border-radius: 3px; }
      ytmusic-responsive-list-item-renderer[is-multi-select-mode] .ml-like { visibility: hidden; }
      /* the queue (card and playback page) and the playback page's Related songs : the ⋮ shows all the time and takes the song length's place for good; no thumbs */
      ytmusic-player-queue-item > .duration { display: none !important; }
      ytmusic-player-queue-item > .menu { flex: none !important; width: auto !important; min-width: 36px; overflow: visible !important; display: flex !important; visibility: inherit !important; opacity: 1 !important; }
      :is(ytmusic-player-queue-item, ytmusic-player-page #tab-renderer ytmusic-responsive-list-item-renderer) > .menu yt-button-shape { opacity: 1 !important; visibility: inherit !important; }
      ytmusic-player-page #tab-renderer ytmusic-responsive-list-item-renderer > .menu { display: flex !important; justify-content: flex-end; flex: none !important; width: auto !important; min-width: 36px; overflow: visible !important; visibility: inherit !important; opacity: 1 !important; }
      :is(ytmusic-player-queue-item, ytmusic-player-page #tab-renderer ytmusic-responsive-list-item-renderer) ytmusic-like-button-renderer { display: none !important; }
      ytmusic-player-page #tab-renderer ytmusic-responsive-list-item-renderer[ml-side="room"] > .menu:has(ytmusic-like-button-renderer) { min-width: 36px; }
      @media (prefers-reduced-motion: reduce) { .ml-like, .ml-like svg { transition: none; } }`;
    document.head.appendChild(likeCss);

    const DAY = 864e5, KEEP = "ml-likes";
    let kept = {}; try { kept = JSON.parse(localStorage.getItem(KEEP)) || {}; } catch { /* starts empty */ }
    const counts = new Map(Object.entries(kept).filter(([, v]) => Date.now() / DAY - v[1] < 60));      // id -> [likes (-1: not told), day]
    let saveTimer = 0;
    const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(KEEP, JSON.stringify(Object.fromEntries([...counts].slice(-4000)))); } catch { /* no room */ } }, 1000); };
    // 987, 9.8K, 246K, 1.1M: cut off, not rounded up, the way YouTube does it
    const short = n => { for (const [size, letter] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (n >= size) { const x = n / size; return (x < 10 ? Math.floor(x * 10) / 10 : Math.floor(x)) + letter; } return n > 0 ? String(n) : ""; };

    // --- how many ---
    const asking = new Set(), failed = new Map();
    let restUntil = 0, line = [];      // line: who is asked next
    const isOld = id => { const c = counts.get(id); return !c || Date.now() / DAY - c[1] >= 3; };
    function askFor(ids, first) {      // first: these are on the screen
      const open = [...new Set(ids)].filter(id => isOld(id) && !asking.has(id) && !likesSoon.has(id) && !(failed.get(id) > Date.now()));
      line = [...new Set(first ? [...open, ...line] : [...line, ...open])].slice(0, 200);
      nextInLine();
    }
    function nextInLine() { while (line.length && asking.size < 24 && Date.now() > restUntil) { const id = line.shift(); if (isOld(id) && !asking.has(id)) askCount(id); } }
    countAhead = text => askFor(songsInText(text, v => mates.get(v)?.id));
    let queueSeen = null;
    function queueAhead() {
      const q = site()?.store?.getState?.().queue; if (!q?.items || q.items === queueSeen) return;
      queueSeen = q.items; const at = Math.max(0, placeIn(q)), v = q.items.slice(at, at + 25).concat(q.items.slice(Math.max(0, at - 5), at)).map(itemOf).filter(Boolean);
      askFor(v.map(x => mates.get(x.videoId)?.id || x.videoId).filter(Boolean));
    }
    const note = (id, n) => { counts.delete(id); counts.set(id, [n, Math.floor(Date.now() / DAY)]); save(); };
    async function askCount(id) {
      asking.add(id);
      try {
        const r = await likesOf(id);
        if (r.status === 403 || r.status === 429) { restUntil = Date.now() + 60e3; return; }      // too many questions: all of them wait
        if (r.status !== 200) throw new Error(r.status);
        note(id, likesIn(r.responseText));
      } catch { failed.set(id, Date.now() + 60e3); }
      finally { asking.delete(id); nextInLine(); drawSoon(); }
    }

    // --- liked or not ---
    const site = () => { const a = document.querySelector("ytmusic-app"); return a?.inst || a; };
    const signedIn = () => !!window.ytcfg?.get?.("LOGGED_IN");
    const liked = new Set();      // what is in Liked Music, for songs whose row doesn't say: the queue, and songs in the place of videos
    let likedAsked = false;
    async function askLiked() {
      likedAsked = true;
      if (!signedIn()) return;
      try {
        let page = await tube("/browse", { browseId: "VLLM" });
        for (let n = 0; page && n < 20; n++) {
          for (const row of all(page, "musicResponsiveListItemRenderer")) if (row.playlistItemData?.videoId) liked.add(row.playlistItemData.videoId);
          drawSoon();
          const more = all(page, "continuationCommand").find(c => c.token)?.token;
          page = more ? await tube("/browse", { continuation: more }) : null;
        }
      } catch { setTimeout(() => { likedAsked = false; }, 60e3); }
    }
    const inStore = id => site()?.store?.getState?.().likeStatus?.videos?.[id];
    function isLiked(id, d) {
      const now = inStore(id); if (now) return now === "LIKE";
      const own = toldBy(d).likes.get(id);
      return own ? own === "LIKE" : liked.has(id);
    }
    const tell = (id, status) => site()?.store?.dispatch({ type: "SET_VIDEO_LIKE_STATUS", payload: { id, status } });

    // --- the rows ---
    const ROW = "ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item, ytmusic-card-shelf-renderer, ytmusic-two-row-item-renderer";
    const nowLike = make("span"); nowLike.id = "ml-now-like"; nowLike.className = "ml-side";      // the playing song's heart, where the bar had its thumbs
    const dataOf = box => { if (box === nowLike) return document.getElementById("ml-now")?.data; const r = box.closest(ROW); return r?.data || r?.inst?.data; };
    const watchIn = d => all([d.navigationEndpoint, d.title, d.overlay], "watchEndpoint")[0]?.videoId || "";
    // the song, and the video saved in its place; and what the row itself says about likes. Read once: YouTube Music gives a new object when it changes
    const told = new WeakMap();
    function toldBy(d) {
      let t = d && told.get(d);
      if (d && !t) told.set(d, t = { ids: [...new Set([songIdOf(d) || d.videoId || watchIn(d), d.playlistItemData?.videoId, d.videoId && videoIn(d.navigationEndpoint?.watchEndpoint?.playlistId, d)].filter(Boolean))],
        likes: new Map(all(d.menu, "likeButtonRenderer").map(b => [b.target?.videoId, b.likeStatus])) });
      return t || { ids: [], likes: new Map() };
    }
    const idsOf = d => toldBy(d).ids;

    const busy = new Set();
    async function press(d) {
      const ids = idsOf(d), song = ids[0]; if (!song || busy.has(song)) return;
      if (!signedIn()) return;
      const on = !ids.some(id => isLiked(id, d)), todo = on ? [song] : ids.filter(id => isLiked(id, d));
      busy.add(song);
      for (const id of todo) tell(id, on ? "LIKE" : "INDIFFERENT");      // shown at once, everywhere
      draw();
      for (const id of todo) {
        try { await tube(on ? "/like/like" : "/like/removelike", { target: { videoId: id } }); if (on) liked.add(id); else liked.delete(id); }
        catch { tell(id, on ? "INDIFFERENT" : "LIKE"); }      // it didn't get through: the heart goes back
      }
      busy.delete(song); draw();
    }

    const near = new Set(), eyes = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) near.add(e.target); else near.delete(e.target); drawSoon(); }, { rootMargin: "900px 0px" });
    function button(box) {
      const b = make("button"); b.type = "button"; b.className = "ml-like";
      b.innerHTML = html('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3.7 12.6a5.6 5.6 0 0 1 0-7.8 5.4 5.4 0 0 1 7.7 0l.6.6.6-.6a5.4 5.4 0 0 1 7.7 0 5.6 5.6 0 0 1 0 7.8z"/></svg>');
      for (const t of ["mousedown", "pointerdown", "touchstart", "dblclick"]) b.addEventListener(t, e => e.stopPropagation(), { passive: true });      // not a drag of the row
      b.addEventListener("click", e => { e.stopPropagation(); e.preventDefault(); const d = dataOf(box); if (d) press(d); });
      box.prepend(b); eyes.observe(b);
      return b;
    }
    const put = (e, name, value) => { if (value === null) { if (e.hasAttribute(name)) e.removeAttribute(name); } else if (e.getAttribute(name) !== value) e.setAttribute(name, value); };
    let drawTimer = 0;
    const drawSoon = () => { if (!drawTimer) drawTimer = setTimeout(() => { drawTimer = 0; draw(); }, 16); };
    function draw() {
      for (const [id, n] of likesGot) note(id, n); likesGot.clear();
      for (const b of near) if (!b.isConnected) { near.delete(b); eyes.unobserve(b); }
      const wanted = [], bar = document.querySelector("ytmusic-player-bar .middle-controls-buttons");
      if (bar && nowLike.parentNode !== bar) bar.prepend(nowLike);
      for (const box of document.querySelectorAll(".ml-side")) {
        const d = dataOf(box), ids = idsOf(d), id = ids[0];
        let b = box.querySelector(":scope > .ml-like");
        if (!id) { if (b) b.style.visibility = "hidden"; continue; }
        if (!b) b = button(box); else if (b.style.visibility) b.style.visibility = "";
        const n = counts.get(id)?.[0], on = signedIn() && ids.some(x => isLiked(x, d)), text = n > 0 ? short(n) : "";
        put(b, "ml-count", text || null); put(b, "aria-pressed", String(on));
        put(b, "aria-label", (on ? "Take the like back" : "Like") + (text ? ", " + n.toLocaleString("en-US") + " likes" : ""));
        if (near.has(b) && isOld(id)) { if (n === undefined) wanted.unshift(id); else wanted.push(id); }
      }
      if (!likedAsked && near.size) askLiked();
      if (wanted.length) askFor(wanted, true); else nextInLine();
      queueAhead();
    }
    dress.push(draw); setInterval(draw, 400);
  }

  /* ---------- 33. four buttons on every song: video, short, clean, moving cover ----------
     Four buttons in every row would be too busy, so there is one bubbles icon, and a click on it shows the four side by side. The icon stands in the box of part 28, after the like button:
     - song / video: the song unless the video was picked; the cover, the name and the artist change with it. The icon tells what the row is now;
     - the short (part 28);
     - E / C: the explicit version unless C was picked, then the clean one is shown and played;
     - the moving cover on the playback page (part 10), on or off.
     What a song doesn't have is grayed out. Choices are kept in this browser, song by song.
     Where the other versions come from: the album's page names its videos and its "Other versions", and the clean edition is one of those, so one look
     per album answers for all its songs. A pair counts only with the same title and the same length, one marked explicit and one not. A song
     whose album names no video gets one from the videos on the artist's page, by the rules of part 29. Nothing is guessed.
     A changed row is a copy (d.mlBase is the row as it was, d.mlShown the version it shows). Playlists are never changed: YouTube Music is asked about
     the song that is saved, and the answer gets the version that was picked. */
  {
    const CELL = 40;      // one of the four places in the panel
    const fourCss = document.createElement("style");
    fourCss.textContent = `
      .ml-bub { flex: none; display: grid; place-items: center; width: ${FOUR_W}px; height: 32px; margin: 0; padding: 0; border: 0; background: none; outline: none; color: rgba(255, 255, 255, .7); cursor: pointer; transition: color .2s ease-out; }
      .ml-side > .ml-bub { position: relative; left: -24px; }      /* halfway between the heart and the ⋮ */
      ytmusic-playlist-shelf-renderer[ml-cols] .ml-side > .ml-bub { left: -32px; }
      .ml-bub:is(:hover, [aria-expanded="true"]) { color: #fff; }
      /* in the player bar: as big and as far apart as its neighbours */
      #ml-now { flex: none; display: block; margin: 0 4px; }
      #ml-now[hidden] { display: none; }
      #ml-now > .ml-bub { width: 36px; height: 36px; color: var(--al-muted, #a2a2a8); transition-duration: .22s; }
      ytmusic-player-bar[player-page-open] #ml-now > .ml-bub { color: #d2d2d6; }
      #ml-now > .ml-bub:is(:hover, [aria-expanded="true"]) { color: var(--al-ink, #f1f1f2) !important; }
      #ml-now > .ml-bub svg { width: 22px; height: 22px; }
      .ml-bub svg { display: block; width: 20px; height: 20px; transition: transform .2s cubic-bezier(.2, .8, .2, 1); }
      .ml-bub:hover svg { transform: scale(1.12); }
      .ml-bub:focus-visible svg { outline: 1px solid rgba(255, 255, 255, .6); outline-offset: 4px; border-radius: 3px; }
      /* the panel lies over the whole page (popover), so no list can cut it off, and still belongs to its row */
      .ml-four { position: fixed; inset: auto; box-sizing: border-box; margin: 0; padding: 6px; border: 0; border-radius: 16px; overflow: hidden; background: #1c1c1e; box-shadow: 0 0 0 1px rgba(255, 255, 255, .06), 0 16px 48px rgba(0, 0, 0, .55); cursor: default;
        grid-template: ${CELL}px / repeat(4, ${CELL}px); opacity: 0; transform: scale(.8); pointer-events: none; transition: opacity .18s ease-in, transform .18s cubic-bezier(.4, 0, 1, 1), display .18s allow-discrete, overlay .18s allow-discrete; }      /* it goes back into its icon  */
      .ml-four:popover-open { display: grid; opacity: 1; transform: none; pointer-events: auto; animation: ml-four-in .2s cubic-bezier(.2, .9, .25, 1.08); }
      @keyframes ml-four-in { from { opacity: 0; transform: scale(.86); } }
      .ml-four > button { order: 2; display: grid; place-items: center; width: auto; height: auto; margin: 0; padding: 0; border: 0; background: none; outline: none; color: rgba(255, 255, 255, .8); cursor: pointer; transition: color .2s ease-out; }
      .ml-four > .ml-turn { order: 1; } .ml-four > .ml-ec { order: 3; } .ml-four > .ml-move { order: 4; }
      .ml-four > button:hover { color: #fff; }
      .ml-four > button svg { display: block; width: 21px; height: 21px; transition: transform .2s cubic-bezier(.2, .8, .2, 1); }
      .ml-four > button:hover svg { transform: scale(1.12); }
      .ml-four > button:focus-visible svg { outline: 1px solid rgba(255, 255, 255, .6); outline-offset: 3px; border-radius: 3px; }
      .ml-four > button:disabled { color: rgba(255, 255, 255, .22); cursor: default; }
      .ml-four > button:disabled svg { transform: none; }
      /* no video icon before the artist; an E stays */
      html ytmusic-responsive-list-item-renderer[ml-video] .flex-columns > .badges::before { display: none !important; }
      .ml-turn[aria-pressed="true"] .n, .ml-turn:not([aria-pressed="true"]) .v { display: none; }
      .ml-ec[ml-is="C"] .e, .ml-ec[ml-is="E"] .c { display: none; }
      .ml-move[aria-pressed="true"] .off, .ml-move:disabled .off, .ml-move:not(:disabled)[aria-pressed="false"] .on { display: none; }
      ytmusic-responsive-list-item-renderer[is-multi-select-mode] .ml-bub { visibility: hidden; }
      @media (prefers-reduced-motion: reduce) { .ml-bub, .ml-bub svg, .ml-four, .ml-four > button, .ml-four svg { transition: none; } .ml-four:popover-open { animation: none; } }`;
    document.head.appendChild(fourCss);

    const DAY = 864e5, { infoOf, videoOf, seen, albumPage } = shorts;
    const read = key => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
    const keep = (key, map, most) => { try { localStorage.setItem(key, JSON.stringify(Object.fromEntries([...map].slice(-most)))); } catch { /* no room */ } };
    // song id -> { v: the video it is shown as (for a video: the song), c: clean, m: moving cover off }
    const picked = new Map(Object.entries(read("ml-four")));
    // song id -> [its video or 0, its other edition or 0, 1 when that one is the explicit one, the day it was looked up, and 0 once
    // cleanFor() has searched too]
    const others = new Map(Object.entries(read("ml-four-ids")).filter(([, v]) => v[0] && v[1] || Date.now() / DAY - v[3] < 30).map(([id, v]) => [id, v[4] ? [v[0], 0, 0, v[3], 0] : v]));      // 4.70 took people's uploads too: forgotten
    const choice = id => picked.get(id) || {};

    // --- which version ---
    const turnOf = i => videoIdOf(i) || (i.kind === "OMV" && (i.mate || choice(i.id).v)) || "";      // what the first button leads to
    const videoIdOf = i => i.kind === "ATV" ? i.video || others.get(i.id)?.[0] || i.linked || choice(i.id).v || "" : "";
    // the id to show in place of the row's own song, or ""
    function wanted(i) {
      if (!i?.id || !i.id.length) return "";
      const ch = choice(i.id); if (ch.v) { const t = turnOf(i); if (t) return t; }
      if (i.kind !== "ATV") return "";
      const o = others.get(i.id); return o?.[1] && !!o[2] !== !!ch.c ? o[1] : "";
    }
    function about(d) {      // the row's own song, also while it shows another version
      const base = d?.mlBase || d, i = infoOf(base); if (!i?.id) return null;
      const more = { ...i, base, linked: videoOf(base) };
      if (i.kind === "OMV") {
        const v = base.flexColumns ? mates.fromRow(base) : base.longBylineText ? mates.fromItem(base)
          : { id: i.id, title: i.title, artists: people(base.subtitle?.runs || []), seconds: seconds((base.subtitle?.runs || []).map(r => r.text).find(t => /^\d+:\d\d/.test(t))) };      // the top search result
        more.mate = (v && mates.get(v.id)?.id) || ""; more.asMate = v;
      }
      return more;
    }

    // --- looking the versions up, album by album ---
    const { pick, flat, kindsIn, people } = mates, textIn = t => (t?.runs || []).map(r => r.text).join("");
    const seconds = t => (t || "").split(":").reduce((a, b) => a * 60 + +b, 0), explicit = o => JSON.stringify(o || "").includes("EXPLICIT");
    const column = (row, n) => row.flexColumns?.[n]?.musicResponsiveListItemFlexColumnRenderer?.text;
    const tracksIn = page => all(all(page, "musicPlaylistShelfRenderer")[0] || all(page, "musicShelfRenderer")[0], "musicResponsiveListItemRenderer").filter(r => r.playlistItemData?.videoId)
      .map(r => ({ id: r.playlistItemData.videoId, title: nameOf(r), artists: people(column(r, 1)?.runs || []), e: explicit(r.badges), kind: kindOf(r.overlay), seconds: seconds(textIn(r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text)) }));
    const listIn = page => (JSON.stringify(page).match(/OLAK5uy_[\w-]+/) || [])[0] || "";
    // the songs themselves: the album's own page puts videos in their place
    async function songsOn(page) {
      const shown = tracksIn(page), list = shown.some(t => t.kind !== "ATV") && listIn(page);
      return list ? tracksIn(await tube("/browse", { browseId: "VL" + list })) : shown;
    }
    const sameSong = (a, b, n, m) => a.e !== b.e && a.seconds && Math.abs(a.seconds - b.seconds) <= 3 && kindsIn(a.title) === kindsIn(b.title) && (flat(a.title) === flat(b.title) || /[*#]/.test(a.title + b.title) && n === m);      // "F**k": by its place
    const clips = new Map();      // artist -> Promise<the music videos on the artist's page>
    function clipsOf(artist) {
      if (!clips.has(artist)) clips.set(artist, (async () => {
        const page = await tube("/browse", { browseId: artist }), row = all(page, "musicCarouselShelfRenderer").find(c => (c.contents || []).some(x => kindOf(x) === "OMV")); if (!row) return [];
        const cards = row.contents.map(x => x.musicTwoRowItemRenderer).filter(x => x && kindOf(x) === "OMV")
          .map(x => ({ id: all(x.navigationEndpoint, "watchEndpoint")[0]?.videoId, title: textIn(x.title), artists: people(x.subtitle?.runs || []), seconds: 0 }));
        const more = all(row.header, "browseEndpoint").map(b => b.browseId).find(b => /^VL/.test(b || ""));
        const rest = more ? tracksIn(await tube("/browse", { browseId: more })).filter(t => t.kind === "OMV") : [];
        return [...new Map([...cards, ...rest].filter(v => v.id).map(v => [v.id, v])).values()];
      })().catch(e => { clips.delete(artist); throw e; }));
      return clips.get(artist);
    }
    const ASIDE = /perform|choreo|dance|practice|lyric|visuali[sz]er|audio|teaser|behind|歌词|歌詞|练习/i;      // only when there is no real music video
    function clipFor(song, list) {
      const fit = list.filter(v => v.artists.length && pick(v, [{ ...song, album: song.album || "" }]));
      return (fit.find(v => !ASIDE.test(v.title)) || fit[0])?.id || 0;
    }
    async function lookUp(album, want) {      // want: song id -> what its row says
      const page = await albumPage(album), songs = await songsOn(page), head = all(page, "musicResponsiveHeaderRenderer")[0], name = textIn(head?.title), by = people(head?.straplineTextOne?.runs || []);
      const rated = explicit(head?.subtitleBadge), day = Math.floor(Date.now() / DAY), its = new Map();
      for (const [id, i] of want) its.set(id, songs.find(s => s.id === id) || songs.find(s => flat(s.title) === flat(i.title)));
      // the other edition: under "Other versions", with the same name and artist, and marked the other way
      let twin = [];
      if ([...its.values()].some(s => s && s.e === rated)) {
        const same = all(page, "musicTwoRowItemRenderer").map(x => ({ id: x.navigationEndpoint?.browseEndpoint?.browseId || "", title: flat(textIn(x.title)), by: flat(textIn(x.subtitle)), e: explicit(x.subtitleBadges) }))
          .filter(x => /^MPRE/.test(x.id) && x.e !== rated && x.title && (x.title.startsWith(flat(name)) || flat(name).startsWith(x.title)) && by.some(a => x.by.includes(flat(a.name))))
          .sort((a, b) => (b.title === flat(name)) - (a.title === flat(name))).slice(0, 2);
        for (const x of same) twin.push(...await songsOn(await albumPage(x.id)));
      }
      for (const [id, i] of want) {
        const s = its.get(id); if (!s) { others.set(id, [0, 0, 0, day]); continue; }
        const at = songs.indexOf(s), o = twin.find((t, n) => sameSong(s, t, at, n));
        const artists = s.artists.length ? s.artists : by, who = (s.artists.find(a => /^UC/.test(a.id)) || by.find(a => /^UC/.test(a.id)))?.id;
        const v = i.video || i.linked || (who ? clipFor({ ...s, artists, album: name }, await clipsOf(who)) : 0);
        others.set(id, [v, o?.id || 0, o?.e ? 1 : 0, day]);
      }
      keep("ml-four-ids", others, 4000);
    }
    // --- no clean edition next to the album: the label's own clean song is searched on other releases, without the
    // account. People's uploads that say they are clean don't count ---
    const SONGS_ONLY = "EgWKAQIIAWoKEAMQBBAJEAoQBQ==";
    async function quietly(query, params) {
      const cfg = window.ytcfg, res = await innerFetch("/youtubei/v1/search?prettyPrint=false", { method: "POST", credentials: "omit", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ context: { client: { clientName: "WEB_REMIX", clientVersion: cfg.get("INNERTUBE_CLIENT_VERSION"), hl: "en", gl: cfg.get("GL") || "US" } }, query: query.slice(0, 150), params }) });
      if (!res.ok) throw new Error(res.status);
      return all(await res.json(), "musicResponsiveListItemRenderer").map(r => {
        const by = column(r, 1)?.runs || [], on = by.concat(column(r, 2)?.runs || []).find(x => /^MPRE/.test(x.navigationEndpoint?.browseEndpoint?.browseId || ""));
        return { id: r.playlistItemData?.videoId, title: nameOf(r), artists: people(by), e: explicit(r.badges), kind: kindOf(r.overlay), seconds: seconds(by.map(x => x.text).find(t => /^\d+:\d\d/.test(t))),
          album: on?.text || "", page: on?.navigationEndpoint.browseEndpoint.browseId || "" };
      }).filter(t => t.id);
    }
    const SAYS_CLEAN = /\bclean\b/i, unclean = t => t.replace(/\s*[([][^()[\]]*\bclean\b[^()[\]]*[)\]]/gi, "");      // "Gnarly (Clean Edit)" -> "Gnarly"
    async function cleanFor(s) {      // -> its id or 0
      const by = s.artists[0].name, near = (await quietly(s.title + " " + by, SONGS_ONLY)).filter(t => t.kind === "ATV" && !t.e && sameSong({ ...s, e: true }, { ...t, title: unclean(t.title) }, 0, 1) && t.artists.some(a => s.artists.some(b => a.id && a.id === b.id || flat(a.name) === flat(b.name))));
      const named = near.find(t => SAYS_CLEAN.test(t.title + " " + t.album)); if (named) return named.id;
      // no E alone says little: many singles just lack it. On an album that marks its songs, or beside an explicit edition of it, it does
      for (const t of near.filter(t => t.page).slice(0, 2)) {
        const page = await albumPage(t.page), head = all(page, "musicResponsiveHeaderRenderer")[0], name = flat(textIn(head?.title));
        if (explicit(head?.subtitleBadge) || all(page, "musicTwoRowItemRenderer").some(x => explicit(x.subtitleBadges) && flat(textIn(x.title)) === name)) return t.id;
      }
      return 0;
    }
    const marked = d => explicit(d.badges || d.subtitleBadges), open4 = () => opened?.closest(ROWS);
    let searching = false;
    async function searchClean() {
      if (searching || document.hidden || Date.now() < restUntil) return;
      const rows = [open4(), nowRow, ...[...seen].filter(([r, since]) => r.isConnected && Date.now() - since > 600 && r.querySelector(".ml-four") && onScreen(r)).map(([r]) => r)];
      let i = null;
      for (const r of rows) {
        const x = r?.data && about(r.data), o = x && others.get(x.id); if (x?.kind !== "ATV" || !marked(x.base) || setAside.get(x.id) > Date.now()) continue;
        if (o ? !o[1] && o.length < 5 : !x.album) { i = x; break; }
      }
      if (!i) return;
      searching = true; const day = Math.floor(Date.now() / DAY);
      try {
        await factsOf([i.id]); const f = facts.get(i.id), s = f && { title: textIn(f.title), artists: people(f.longBylineText?.runs || []), seconds: seconds(textIn(f.lengthText)) };
        if (!s?.title || !s.artists.length || !s.seconds) throw new Error("nothing known about " + i.id);
        const id = await cleanFor(s), o = others.get(i.id) || [0, 0, 0, day];
        others.delete(i.id); others.set(i.id, [o[0], id, 0, day, 0]);
        keep("ml-four-ids", others, 4000); misses = 0; draw();
      } catch (e) { console.info("Musicleaner clean versions:", e); setAside.set(i.id, Date.now() + 120e3); if (/^(403|429)$/.test(e.message) || ++misses >= 3) restUntil = Date.now() + 120e3; }
      setTimeout(() => { searching = false; }, opened ? 300 : 2000);
    }
    let looking = false, misses = 0, restUntil = 0;
    const setAside = new Map();
    async function askVersions() {
      if (looking || Date.now() < restUntil) return;
      const jobs = new Map();
      for (const [r, since] of seen) {
        if (!r.isConnected || Date.now() - since < 600 || !r.querySelector(".ml-four")) continue;
        const i = about(r.data); if (!i || i.kind === "OMV") { if (i?.asMate && !mates.asked(i.id)) mates.find(i.asMate); continue; }
        // part 28 asks the same album first and says which songs have a video there
        if (i.kind !== "ATV" || others.has(i.id) || !i.album || setAside.get(i.album) > Date.now() || !i.video && !shorts.asked(i.id)) continue;
        if (!jobs.has(i.album)) jobs.set(i.album, new Map());
        jobs.get(i.album).set(i.id, i);
      }
      const [job] = jobs; if (!job) return;
      looking = true;
      try { await lookUp(...job); misses = 0; }
      catch (e) { console.info("Musicleaner versions:", e); setAside.set(job[0], Date.now() + 60e3); if (++misses >= 3) restUntil = Date.now() + 120e3; }
      await new Promise(r => setTimeout(r, 300));
      looking = false; draw();
    }

    // --- a version's own title, artists, cover and length ---
    const facts = new Map(), factsFor = new Map();
    async function factsOf(ids) {
      const need = [...new Set(ids)].filter(id => id && !facts.has(id) && !(factsFor.get(id) > Date.now())); if (!need.length) return;
      need.forEach(id => factsFor.set(id, Date.now() + 20e3));
      const got = await songItems(need).catch(() => new Map()); for (const id of need) if (got.has(id)) facts.set(id, got.get(id));
    }
    const typeIn = v => kindOf(v.navigationEndpoint) || "ATV";
    const linked = run => /^(MPLA)?UC/.test(run.navigationEndpoint?.browseEndpoint?.browseId || "");
    const withBy = (t, artists) => {      // the same line with other artists in it
      const runs = t?.runs || [], from = runs.findIndex(linked), to = runs.findLastIndex(linked);
      return from < 0 || !artists.length ? t : { ...t, runs: [...runs.slice(0, from), ...artists, ...runs.slice(to + 1)] };
    };
    const real = list => !!list && !/^RD(?!CLAK|TMAK)/.test(list);      // a list of songs, not a mix made from one
    const back = new Map(), inPlace = new Map();      // list + version -> the song saved there; version -> its song
    const standIn = (list, id, song) => { inPlace.set(id, song); if (real(list)) back.set(list + "/" + id, song); };
    function rowAs(base, i, f) {
      const d = JSON.parse(JSON.stringify(base)), id = f.videoId, type = typeIn(f), to = o => o && withSong(o, i.id, id, type), clip = type !== "ATV";
      const artists = (() => { const r = f.longBylineText?.runs || [], a = r.findIndex(linked); return a < 0 ? [] : r.slice(a, r.findLastIndex(linked) + 1); })();
      const views = (f.longBylineText?.runs || []).map(r => r.text).find(t => /\d.* views$/.test(t));
      const line = t => { t = withBy(t, artists); if (clip && t?.runs) t = { ...t, runs: t.runs.map(r => r.text === "Song" ? { ...r, text: "Video" } : views && /^\d\S* plays$/.test(r.text) ? { ...r, text: views } : r) }; return t; };
      const retitle = t => ({ runs: [{ ...to(t?.runs?.[0]), text: textIn(f.title) }] });
      if (d.flexColumns) {
        d.flexColumns.forEach((c, n) => { const x = c.musicResponsiveListItemFlexColumnRenderer; if (x) x.text = n ? line(x.text) : retitle(x.text); });
        const long = d.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer; if (long && f.lengthText) long.text = f.lengthText;
        d.overlay = to(d.overlay);
      } else { d.title = retitle(d.title); d.subtitle = line(d.subtitle); for (const k of ["thumbnailOverlay", "buttons", "onTap"]) if (d[k]) d[k] = to(d[k]); }
      const pic = d.thumbnail?.musicThumbnailRenderer; if (pic && f.thumbnail) d.thumbnail = { musicThumbnailRenderer: { ...pic, thumbnail: f.thumbnail } };
      const key = d.flexColumns ? "badges" : "subtitleBadges"; if (explicit(f.badges)) d[key] = [{ musicInlineBadgeRenderer: { icon: { iconType: "MUSIC_EXPLICIT_BADGE" }, accessibilityData: { accessibilityData: { label: "Explicit" } } } }]; else delete d[key];
      // mix, play next, add to queue and save to a playlist mean what is shown; remove, like and share what is saved
      for (const it of d.menu?.menuRenderer?.items || []) for (const r of Object.values(it)) for (const k of ["navigationEndpoint", "serviceEndpoint"])
        if (r?.[k] && (r[k].watchEndpoint || r[k].queueAddEndpoint || r[k].addToPlaylistEndpoint)) r[k] = to(r[k]);
      standIn(all(base.overlay, "watchEndpoint")[0]?.playlistId, id, i.id);
      return Object.assign(d, { mlBase: base, mlShown: id, mlSongId: id });
    }
    function dressRow(r) {
      const d = r.data, i = about(d); if (!i || !r.querySelector(".ml-four")) return;
      const want = wanted(i); if (want === (d.mlShown || "")) return;
      if (!want) return redraw(r, i.base);
      const f = facts.get(want); if (f) redraw(r, rowAs(i.base, i, f)); else return want;
    }

    // --- the queue ---
    const site = () => { const a = document.querySelector("ytmusic-app"); return a?.inst || a; };
    // the queue's entry with the version that was picked, or null when it is right already
    function entryAs(v) {
      const i = about(v), want = i && !(inPlace.has(v.videoId) && !v.mlBase) ? wanted(i) : v?.mlShown || ""; if (!i || want === (v.mlShown || "")) return null;
      if (!want) return JSON.parse(JSON.stringify(asItem(i.base, v, true)));
      const f = facts.get(want), e = f && asItem(f, v, true); if (!e) return null;
      const { mlBase, ...own } = i.base; standIn(v.navigationEndpoint?.watchEndpoint?.playlistId, want, i.id);
      return Object.assign(e, { mlBase: own, mlShown: want });
    }
    const wrap = (c, v) => { const { playlistPanelVideoRenderer: a, playlistPanelVideoWrapperRenderer: b, ...own } = c; return { ...own, playlistPanelVideoRenderer: v }; };
    const reset = (store, items, current, at) => {
      store.dispatch({ type: "RESET_SHUFFLE_ITEMS", payload: { queueItems: items, currentItem: current } });
      if (store.getState().queue.selectedItemIndex !== at) store.dispatch({ type: "SET_INDEX", payload: at });
    };
    async function dressQueue(ownId) {      // ownId: a button was pressed for this song: it changes also while it plays
      const store = site()?.store; if (!store?.getState().queue.items.length) return;
      const vs = () => store.getState().queue.items.map(itemOf);
      await factsOf(vs().map(v => { const i = v && about(v); return i && wanted(i); }));
      const q = store.getState().queue, at = placeIn(q), current = q.items[at]; if (!current) return;
      const made = new Map(); for (const c of q.items) { const v = itemOf(c), e = v && entryAs(v); if (e) made.set(c, wrap(c, e)); }
      if (!made.size) return;
      if ([...made.keys()].some(c => c !== current)) reset(store, q.items.map(c => c !== current && made.get(c) || c), current, at);
      const mine = made.get(current); if (!mine || about(itemOf(current))?.id !== ownId) return;
      // the song that plays: its new version goes in right behind it, is started, and the old one leaves
      const mp = player(), was = itemOf(current), second = mp?.getCurrentTime?.() || 0, paused = mp?.getPlayerState?.() === 2;
      const next = itemOf(mine), sameSound = typeIn(was) === "ATV" && typeIn(next) === "ATV", now = store.getState().queue.items;
      // a clean version goes on where the other one was; a video has its own beginning. The second is part of the question to the player, so
      // the beginning is never heard
      const from = sameSound && second > 1 ? second : 0, start = next.navigationEndpoint?.watchEndpoint; if (from && start) start.startTimeSeconds = from;
      reset(store, [...now.slice(0, at + 1), mine, ...now.slice(at + 1)], now[at], at);
      store.dispatch({ type: "SET_INDEX", payload: at + 1 });
      const items = store.getState().queue.items, kept = items[at + 1];
      reset(store, items.filter((c, n) => n !== at), kept, at);
      if (from && start) delete start.startTimeSeconds;      // only this once: played again, the song starts at its beginning
      let tries = 0; const t = setInterval(() => {
        const ours = mp?.getVideoData?.()?.video_id === next.videoId, state = mp?.getPlayerState?.();
        if (++tries > 330) return clearInterval(t);
        if (!ours || mp.classList.contains("ad-showing") || ![1, 2].includes(state)) return;
        clearInterval(t); if (from && Math.abs(mp.getCurrentTime() - from) > 5) mp.seekTo(from, true); if (paused) mp.pauseVideo();
      }, 30);
    }
    // the answer to "next": the saved song is asked about, the picked version goes in
    async function dressAnswer(j) {
      const list = queueIn(j).map(c => ({ c, v: itemOf(c) })).filter(x => x.v);
      await factsOf(list.map(x => { const i = about(x.v); return i && wanted(i); }));
      let done = false;
      for (const x of list) {
        const e = entryAs(x.v); if (!e) continue;
        const cur = j.currentVideoEndpoint?.watchEndpoint, to = e.navigationEndpoint?.watchEndpoint;
        if (cur?.videoId === x.v.videoId) { cur.videoId = e.videoId; if (to?.watchEndpointMusicSupportedConfigs) cur.watchEndpointMusicSupportedConfigs = to.watchEndpointMusicSupportedConfigs; }
        delete x.c.playlistPanelVideoWrapperRenderer; x.c.playlistPanelVideoRenderer = e; done = true;
      }
      return done;
    }
    const innerFetch = window.fetch;
    window.fetch = async function (input, init) {
      if (!/\/youtubei\/v1\/next\b/.test(String(input?.url || input)) || !picked.size && !others.size) return innerFetch.apply(this, arguments);
      let sent = arguments, body = null; try { body = await sentBody(input, init); } catch { /* not ours to read */ }
      if (!body || body.contentCheckOk) return innerFetch.apply(this, arguments);
      const song = body.playlistId && back.get(body.playlistId + "/" + body.videoId);
      if (song) { try { sent = [await asking({ ...body, videoId: song }, input, init)]; } catch { sent = arguments; } }
      const res = await innerFetch.apply(this, sent); if (!res.ok) return res;
      try {
        const j = await res.clone().json(), done = await Promise.race([dressAnswer(j), new Promise(r => setTimeout(r, 3000))]);
        if (done) return new Response(JSON.stringify(j), { status: res.status, statusText: res.statusText, headers: { "content-type": "application/json; charset=UTF-8" } });
      } catch (e) { console.info("Musicleaner versions:", e); }
      return res;
    };

    // --- which songs have a moving cover: asked one by one and slowly, Apple only answers about 20 questions a minute ---
    const moves = new Map(), first = new Set(); let askingMove = false;      // cover -> yes or no
    function coverOf(r, i) {
      const pics = i.base.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || i.base.thumbnail?.thumbnails;
      const src = pics?.at(-1)?.url || all(r.closest("ytmusic-two-column-browse-results-renderer")?.querySelector("ytmusic-responsive-header-renderer")?.data?.thumbnail, "thumbnails")[0]?.at(-1)?.url || "";
      return coverKey(src) ? { key: coverKey(src), pic: src } : null;
    }
    const headBy = r => { const e = r.closest("ytmusic-two-column-browse-results-renderer")?.querySelector("ytmusic-responsive-header-renderer .strapline-text, ytmusic-responsive-header-renderer .strapline"); return e ? originals.said(e).trim() : ""; };
    async function askMoves() {
      const box = opened, row = box?.closest(ROWS), its = row?.data && about(row.data), open = its?.kind === "ATV" && coverOf(row, its);
      if (open && !moves.has(open.key) && !first.has(open.key)) {      // the panel is open: this one doesn't wait its turn
        first.add(open.key);
        const url = await askMotion({ key: open.key, title: its.title, artist: its.by || headBy(row), pic: open.pic }).catch(() => null);
        moves.set(open.key, !!url); return draw();
      }
      if (askingMove || document.hidden) return;
      for (const [r, since] of seen) {
        if (!r.isConnected || Date.now() - since < 800 || !onScreen(r) || !r.querySelector(".ml-four")) continue;
        const i = about(r.data), c = i?.kind === "ATV" && coverOf(r, i); if (!c || moves.has(c.key)) continue;
        askingMove = true; const from = Date.now();
        const url = await askMotion({ key: c.key, title: i.title, artist: i.by || headBy(r), pic: c.pic }).catch(() => null);
        moves.set(c.key, !!url); draw();
        setTimeout(() => { askingMove = false; }, Date.now() - from < 400 ? 0 : 8000);      // it was known already: no pause
        return;
      }
    }
    movingOff = () => { const q = site()?.store?.getState().queue, i = q && about(itemOf(q.items[placeIn(q)] || {})); return !!i && !!choice(i.id).m; };

    // --- the buttons ---
    const PATHS = {
      bub: '<g fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="14.500" r="6"/><circle cx="18" cy="6.500" r="3.700"/><circle cx="19" cy="17.500" r="2"/></g>',
      turn: '<path class="v" fill="currentColor" fill-rule="evenodd" d="M20 2H4a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM9.500 7.500v9l7-4.500z"/><path class="n" fill="currentColor" d="M12 3v10.550A4 4 0 1 0 14 17V7h4V3z"/>',
      // YouTube Music's own E badge , a C drawn the same way, and the video icon in the same frame
      ec: '<path fill="currentColor" fill-rule="evenodd" class="e" d="M20 2H4a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM8 6h8a1 1 0 1 1 0 2H9v3h5a1 1 0 0 1 0 2H9v3h7a1 1 0 0 1 0 2H8a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z"/><path fill="currentColor" fill-rule="evenodd" class="c" d="M20 2H4a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM16.240 7.760A6 6 0 1 0 16.240 16.240A1 1 0 0 0 14.830 14.830A4 4 0 1 1 14.830 9.170A1 1 0 0 0 16.240 7.760z"/>',
      move: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6.500" y="6.500" width="11" height="11" rx="2.500"/><path class="on" d="M3 8.500v7M21 8.500v7M8.500 3h7M8.500 21h7"/><path class="off" d="M4 20 20 4"/></g>',
    };
    const svg = d => html(`<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`);
    const flip = (id, k, value) => { const { [k]: was, ...rest } = choice(id); const now = was ? rest : { ...rest, [k]: value }; picked.delete(id); if (Object.keys(now).length) picked.set(id, now); keep("ml-four", picked, 3000); };
    async function press(what, box) {
      const i = about(box.closest(ROWS)?.data); if (!i) return;
      flip(i.id, { turn: "v", ec: "c", move: "m" }[what], what === "turn" ? turnOf(i) : 1);
      if (what === "move") { motionCover(); return draw(); }
      await factsOf([wanted(i)]); draw();
      await dressQueue(i.id); draw();
    }
    const ROWS = "ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item, ytmusic-card-shelf-renderer, #ml-now";
    // --- the panel: one at a time. It closes with its icon, Escape, a click elsewhere, scrolling, or when a short opens ---
    let opened = null;      // the open row's .ml-four
    const bubbleOf = box => box.parentElement?.querySelector(":scope > .ml-bub");
    function shut() {
      if (!opened) return; const box = opened; opened = null;
      if (box.matches(":popover-open")) box.hidePopover(); bubbleOf(box)?.setAttribute("aria-expanded", "false");
    }
    function show(box) {
      shut(); const b = bubbleOf(box).getBoundingClientRect(), wide = CELL * 4 + 12, high = CELL + 12, gap = bubbleOf(box).parentElement === nowRow ? 10 : 4;
      const below = b.top - gap - high < 2;      // over the icon; under it only at the very top of the window, where it wouldn't fit
      box.style.left = Math.round(Math.max(8, Math.min(innerWidth - wide - 8, b.left + b.width / 2 - wide / 2))) + "px";
      box.style.top = Math.round(below ? b.bottom + gap : b.top - gap - high) + "px"; box.style.transformOrigin = below ? "50% 0" : "50% 100%";
      opened = box; box.showPopover(); bubbleOf(box).setAttribute("aria-expanded", "true"); draw(); askMoves();
    }
    document.addEventListener("pointerdown", e => { if (opened && !e.composedPath().some(n => n === opened || n === bubbleOf(opened))) shut(); }, true);
    document.addEventListener("keydown", e => { if (opened && e.key === "Escape") { const b = bubbleOf(opened); e.stopPropagation(); shut(); b?.focus(); } }, true);
    for (const t of ["wheel", "scroll"]) document.addEventListener(t, e => { if (opened && !opened.contains(e.target)) shut(); }, { capture: true, passive: true });
    addEventListener("resize", shut);
    document.addEventListener("pointerover", e => { if (opened?.parentElement === nowRow && volBtn?.contains(e.target)) shut(); });      // the volume card opens in the same place
    function mount(box) {
      const bub = qEl("button", "ml-bub"); bub.innerHTML = svg(PATHS.bub); bub.title = "Versions"; bub.setAttribute("aria-label", "Video, short, clean version and moving cover"); bub.setAttribute("aria-expanded", "false");
      for (const t of ["mousedown", "pointerdown", "touchstart", "dblclick"]) for (const n of [bub, box]) n.addEventListener(t, e => e.stopPropagation(), { passive: true });      // not a drag of the row
      bub.addEventListener("click", e => { e.stopPropagation(); e.preventDefault(); if (opened === box) shut(); else show(box); });
      box.before(bub);
      box.addEventListener("click", e => { if (e.target.closest(".ml-short")) shut(); }, true);
      for (const what of ["turn", "ec", "move"]) {
        const b = qEl("button", "ml-" + what); b.innerHTML = svg(PATHS[what]);
        b.addEventListener("click", e => { e.stopPropagation(); e.preventDefault(); press(what, box); });
        box.append(b);
      }
      box.addEventListener("click", e => { e.stopPropagation(); e.preventDefault(); });      // a gray button does nothing: the row doesn't play either
    }
    const put = (b, name, value) => { if (b.getAttribute(name) !== value) b.setAttribute(name, value); };
    const say = (b, off, text) => { if (b.disabled !== off) b.disabled = off; put(b, "aria-label", text); put(b, "title", text); };
    function draw() {
      const need = [];
      for (const box of document.querySelectorAll(".ml-four")) {
        const r = box.closest(ROWS); if (!r?.data) continue;
        if (!box.querySelector(".ml-turn")) mount(box);
        if (r !== nowRow && r.localName !== "ytmusic-player-queue-item") need.push(dressRow(r));      // the queue is changed where it is kept
        const d = r.data, i = about(d); if (!i) continue;
        const [turn, ec, move] = ["turn", "ec", "move"].map(w => box.querySelector(":scope > .ml-" + w)), ch = choice(i.id), o = others.get(i.id);
        const shown = d.mlShown && d.mlShown === turnOf(i), clip = (i.kind !== "ATV") !== !!shown;      // clip: a video is showing
        put(turn, "aria-pressed", String(clip)); say(turn, !turnOf(i), !turnOf(i) ? (i.kind === "ATV" ? "No video for this song" : "No song for this video") : clip ? "Change to the song" : "Change to the video");
        const two = !!o?.[1] && !clip, clean = !!o?.[1] && !!ch.c;
        put(ec, "ml-is", clean ? "C" : "E"); say(ec, !two, !two ? "No other version" : clean ? "Change to the explicit version" : "Change to the clean version");
        const c = !clip && coverOf(r, i), can = !!c && moves.get(c.key) === true;
        put(move, "aria-pressed", String(!ch.m)); say(move, !can, !can ? "No moving cover" : ch.m ? "Turn the moving cover on" : "Turn the moving cover off");
      }
      const ids = need.filter(id => id && !facts.has(id) && !(factsFor.get(id) > Date.now()));
      if (ids.length) factsOf(ids).then(draw);
    }
    dress.push(draw); setInterval(() => { draw(); askVersions(); searchClean(); askMoves(); }, 500);
    setInterval(() => dressQueue(), 2000);
  }

  /* ---------- 36. the switches under "Original" (the names themselves: originals, above part 31) ----------
     More settings are to come: a heading is an h3, a setting a label with its switch. */
  {
    const css = document.createElement("style");
    css.textContent = `
      #ml-set h3 { margin: 2px 0 8px; font: 700 16px/22px Roboto, "Noto Sans", sans-serif; color: #fff; }      /* bigger, bolder, whiter */
      #ml-set label + h3 { margin-top: 18px; }
      #ml-set label + label { margin-top: 8px; }
      #ml-set label { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 28px; font: 400 14px/20px Roboto, "Noto Sans", sans-serif; cursor: pointer; }
      #ml-set label input { position: absolute; opacity: 0; pointer-events: none; }
      #ml-set label i { position: relative; flex: none; width: 30px; height: 18px; border-radius: 999px; background: rgba(255, 255, 255, .22); transition: background-color .2s; }
      #ml-set label i::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform .2s; }
      #ml-set label input:checked + i { background: #f03; }
      #ml-set label input:checked + i::after { transform: translateX(12px); }
      #ml-set label input:focus-visible + i { outline: 2px solid #f1f1f2; outline-offset: 2px; }
      @media (prefers-reduced-motion: reduce) { #ml-set label i, #ml-set label i::after { transition: none; } }`;
    document.head.appendChild(css);
    const page = document.querySelector('#ml-set > [data-page="Settings"] > .body');
    page.innerHTML = html('<h3>Original</h3>' + [["songs", "Song Names"], ["artists", "Artist Names"]].map(([k, n]) => `<label>${n}<input type="checkbox" role="switch" aria-label="Original ${n}" data-original="${k}"><i></i></label>`).join(""));
    const box = k => page.querySelector(`[data-original="${k}"]`);
    originals.told = (which, on) => { box(which).checked = on; };
    page.addEventListener("change", e => { const which = e.target.dataset.original; if (which) originals.set(which, e.target.checked); });
    // a video on an album or a playlist that is about to show as its song (parts 12 and 29): its own title isn't shown first
    originals.swapping = (host, d) => {
      if (host.localName === "ytmusic-player-queue-item") {
        const v = isPlaylist(d.navigationEndpoint?.watchEndpoint?.playlistId) && mates.fromItem(d); return v && (mates.get(v.id) || mates.busy(v.id)) ? { id: mates.get(v.id)?.id || v.id, wait: 8000 } : null;
      }
      if (host.localName !== "ytmusic-responsive-list-item-renderer" || d.mlSong || d.mlSongId || d.mlBase) return null;
      const shelf = host.closest("ytmusic-two-column-browse-results-renderer #secondary ytmusic-playlist-shelf-renderer:not([ml-vids]), ytmusic-two-column-browse-results-renderer #secondary ytmusic-shelf-renderer"); if (!shelf) return null;
      const list = all(d.overlay, "watchEndpoint")[0]?.playlistId || "";
      if (ALBUM.test(list)) return kindOf(d.overlay) === "OMV" && (!songsGot.has(list) || songsGot.get(list).get(d.playlistItemData?.videoId)) ? { id: d.playlistItemData?.videoId, wait: 6000 } : null;
      const v = isPlaylist(list) && mates.fromRow(d); return v?.id && (mates.get(v.id) || !mates.asked(v.id) && !mates.failed(v.id)) ? { id: mates.get(v.id)?.id || v.id, wait: 8000 } : null;
    };
    originals.write();
  }

  /* ---------- 37. the profile picture and its menu move ----------
     A click on the profile picture is animated, and so is the menu that comes up. The picture dips and
     springs back; the menu grows out from under it, its rows follow from top to bottom, and it shrinks back when it closes.
     YouTube Music hides a closed menu at once, so, like the theme's other menus, its box stays rendered but invisible. */
  {
    const DROP = "tp-yt-iron-dropdown:has(> #contentWrapper > ytmusic-multi-page-menu)", SHUT = 'tp-yt-iron-dropdown[aria-hidden="true"]', MENU = "> #contentWrapper > ytmusic-multi-page-menu";
    const ROWS_IN = ":is(#header, #sections > *)", OPEN = 'tp-yt-iron-dropdown:not([aria-hidden="true"])';
    const css = document.createElement("style");
    css.textContent = `
      ${DROP} { display: block !important; transition: visibility 0s !important; }
      ${DROP}[aria-hidden="true"] { visibility: hidden !important; pointer-events: none !important; transition: visibility 0s .16s !important; }
      /* the origin is the middle of the picture, above the menu's right end */
      tp-yt-iron-dropdown ${MENU} { transform-origin: calc(100% - 19px) -27px; transition: opacity .16s ease-out, transform .32s cubic-bezier(.2, 1.15, .35, 1) !important; }
      ${SHUT} ${MENU} { opacity: 0 !important; transform: scale(.8) !important; transition: opacity .14s ease-in, transform .16s ease-in !important; }
      /* an animation, not a transition: YouTube Music fetches the rows again at every opening, and this plays for new ones too */
      ${OPEN} ${MENU} ${ROWS_IN} { animation: ml-row-in .34s cubic-bezier(.2, .8, .2, 1) backwards !important; }
      ${OPEN} ${MENU} #sections > * { animation-delay: .05s !important; }
      ${OPEN} ${MENU} #sections > :nth-child(n + 2) { animation-delay: .1s !important; }
      @keyframes ml-row-in { from { opacity: 0; transform: translateY(-10px); } }
      @starting-style { tp-yt-iron-dropdown ${MENU} { opacity: 0; transform: scale(.8); } }
      @media (prefers-reduced-motion: reduce) { ${DROP}, tp-yt-iron-dropdown ${MENU}, ${OPEN} ${MENU} ${ROWS_IN} { transition: none !important; animation: none !important; transform: none !important; } }`;
    document.head.appendChild(css);
    const bounce = e => {
      const face = e.target.closest?.("ytmusic-nav-bar ytmusic-settings-button")?.querySelector("yt-img-shadow");
      if (!face || calm()) return;
      face.getAnimations().forEach(a => a.id === "ml-face" && a.cancel());
      face.animate([{ transform: "none", easing: "ease-out" }, { transform: "scale(.82)", offset: .22, easing: "ease-in-out" }, { transform: "scale(1.14)", offset: .55, easing: "ease-in-out" }, { transform: "scale(.97)", offset: .8, easing: "ease-in-out" }, { transform: "none" }], { duration: 460, id: "ml-face" });
    };
    // on the press, not the click: YouTube Music is busy for up to two seconds from the click on (building the menu; less since part 38), and a
    // movement that starts before that keeps going, one that starts with it stands still. The click is for the keyboard.
    addEventListener("pointerdown", e => { if (e.button === 0) bounce(e); }, true);
    addEventListener("click", e => { if (!e.detail) bounce(e); }, true);
  }

  /* ---------- 38. two style rules that made every small change cost the whole page ----------
     A rule that looks inside something for a style attribute, :has(...[style*="..."]), makes Chrome work out the styles of the
     whole page again whenever any style attribute changes anywhere, and YouTube Music changes them all the time. Measured: about 130 ms per change with these two rules, 0.3 ms without them; the profile menu opened
     in 0.7 s instead of 2.2 s. One rule alone is enough to keep the page slow, so both have to go:
     - YouTube's video player (www-player.css): hides the volume area of a player that YouTube Music doesn't show;
     - Musicleaner themes from before this version: the room above the chips of a filtered search. Same rule below, without :has. */
  {
    const css = document.createElement("style");
    css.textContent = `ytmusic-tabbed-search-results-renderer > ytmusic-tabs[style*="none"] ~ * ytmusic-section-list-renderer > #header:has(> ytmusic-chip-cloud-renderer) { padding-top: calc(var(--al-gap) + 16px) !important; }`;
    document.head.appendChild(css);
    const SLOW = /\.ytp-volume-area:has\([^)]*\[style|ytmusic-tabs\[style[^\]]*\]\) ytmusic-section-list-renderer/, seen = new WeakMap();
    const drop = () => {
      for (const s of [...document.styleSheets, ...document.adoptedStyleSheets]) {
        let rules; try { rules = s.cssRules; } catch (e) { continue; }          // a sheet from another site can't be read
        if (seen.get(s) === rules.length) continue;
        for (let i = rules.length - 1; i >= 0; i--) if (SLOW.test(rules[i].selectorText || "")) s.deleteRule(i);
        seen.set(s, rules.length);
      }
    };
    dress.push(drop); setInterval(drop, 1000);
  }

  /* ---------- 39. Musicleaner's own lyrics ----------
     Written from scratch, with nothing from Better Lyrics or Better Lyrics Shaders. The words come from LRCLIB (lrclib.net), a free and open
     lyrics database that any page may ask, without a key; it is told the song's title and artist and nothing else. Many songs there
     have a time for every word, nearly all the others one for every line. A song it doesn't have keeps YouTube Music's own lyrics.
     - The line being sung is white and fills word by word; where only the line's time is known, the whole line lights up.
     - A click on a line goes there. Scrolling by hand stops the following for a few seconds.
     - The little bar (under the mouse) moves the words earlier or later for this song, and translates. The translating is
       Chrome's own, on this computer: nothing is sent anywhere, but Chrome fetches a language the first time it is asked for.
     The letters are YouTube Sans, which YouTube Music loads itself; it has Korean and kana, Chinese comes from the computer.
     While Better Lyrics runs, this part keeps out of the way entirely, so lyrics never show twice. */
  {
    const API = "https://lrclib.net/api/search?", FREE = 4000, KEEP = 30 * 864e5;
    const lyr = document.createElement("style");
    lyr.textContent = `
      html #side-panel[ml-lyr] > #tab-renderer { visibility: hidden !important; }
      #ml-lyrics, #ml-lyr-bar { display: none; }
      #side-panel[ml-lyr="on"] > #ml-lyrics { display: block; }
      #side-panel[ml-lyr="on"] > #ml-lyr-bar { display: flex; }
      #ml-lyrics { position: absolute; inset: 52px 0 0; box-sizing: border-box; padding: 0 14px 0 21px; overflow: hidden auto; scrollbar-width: none; overscroll-behavior: contain;
        --size: clamp(22px, calc(var(--al-np, 640px) * .047), 40px);
        font: 700 var(--size)/1.33 "YouTube Sans", Roboto, "Noto Sans", sans-serif; color: rgba(255, 255, 255, .4); animation: al-tab-in .35s var(--al-ease, ease) both;
        -webkit-mask-image: linear-gradient(to bottom, transparent, #000 32px, #000 calc(100% - 56px), transparent); mask-image: linear-gradient(to bottom, transparent, #000 32px, #000 calc(100% - 56px), transparent); }
      #ml-lyrics::-webkit-scrollbar { display: none; }
      #ml-lyrics .in { padding: 60px 0 calc(var(--al-np, 640px) * .5); }
      /* the line being sung is drawn 5% bigger, so every line leaves that much room */
      #ml-lyrics .l { width: fit-content; max-width: 95%; margin: 0 0 calc(var(--size) * 1.28); transform-origin: left center; cursor: pointer; overflow-wrap: anywhere; word-break: keep-all; text-wrap-style: pretty;
        transition: color .35s, transform .45s var(--al-ease, ease); }
      #ml-lyrics:is(:lang(zh), :lang(ja)) .l { word-break: normal; }
      #ml-lyrics.plain .l { cursor: auto; color: rgba(255, 255, 255, .85); margin-bottom: calc(var(--size) * .5); font-size: .75em; }
      #ml-lyrics:not(.plain) .l:hover { color: rgba(255, 255, 255, .7); }
      #ml-lyrics .l.now { color: #fff; transform: scale(1.05); }
      #ml-lyrics .l.now .w { color: transparent; -webkit-background-clip: text; background-clip: text; -webkit-box-decoration-break: slice; box-decoration-break: slice;
        background-image: linear-gradient(90deg, #fff calc(var(--p, 0) * 116% - 16%), rgba(255, 255, 255, .4) calc(var(--p, 0) * 116%)); }
      #ml-lyrics .l.now .w.sung { color: #fff; background: none; }
      #ml-lyrics .t { display: block; margin-top: 4px; font: 500 calc(var(--size) * .58)/1.35 "YouTube Sans", Roboto, "Noto Sans", sans-serif; opacity: .75; }
      /* YouTube Music's own lyrics, for a song LRCLIB doesn't have: the same letters, smaller. Only on the Lyrics tab: Related's "About the artist" is the same element and keeps its own look */
      html #side-panel[ml-own] > #tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"] ytmusic-description-shelf-renderer .description { font: 700 calc(var(--al-np, 640px) * .035)/1.5 "YouTube Sans", Roboto, "Noto Sans", sans-serif !important; color: rgba(255, 255, 255, .85) !important; }
      #ml-lyrics .from { margin: 0; font: 400 13px/18px Roboto, "Noto Sans", sans-serif; color: rgba(255, 255, 255, .5); }
      #ml-lyrics .from a { color: inherit; }
      #ml-lyr-bar { position: absolute; right: 14px; bottom: 14px; align-items: center; height: 40px; padding: 0 6px; border-radius: 14px; background: rgba(40, 40, 44, .82); color: #d2d2d6; font: 500 12px/1 Roboto, sans-serif;
        opacity: 0; transition: opacity .2s; }
      #side-panel:hover > #ml-lyr-bar, #ml-lyr-bar:focus-within { opacity: 1; }
      #ml-lyr-bar button { display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
      #ml-lyr-bar button:hover, #ml-lyr-bar button[aria-pressed="true"] { color: #fff; }
      #ml-lyr-bar button[aria-pressed="false"] { opacity: .55; }
      #ml-lyr-bar button.busy { animation: ml-lyr-busy 1s ease-in-out infinite alternate; }
      @keyframes ml-lyr-busy { to { opacity: .3; } }
      #ml-lyr-bar button:focus-visible { outline: 2px solid #f1f1f2; outline-offset: -4px; border-radius: 10px; }
      #ml-lyr-bar button.at { width: 42px; font-variant-numeric: tabular-nums; }
      #ml-lyr-bar svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
      #ml-lyr-bar [hidden] { display: none; }
      @media (prefers-reduced-motion: reduce) { #ml-lyrics, #ml-lyrics .l { animation: none; transition: none; } }`;
    document.head.appendChild(lyr);

    // --- reading what LRCLIB has ---
    const EAST = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u, EASTS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
    const CREDIT = /^\s*(?:作?\s*[词詞曲]|[编編]曲|制作人?|製作人?|监制|監製|混音|母带|和[声聲]|吉他|贝斯|鼓|录音|錄音|出品|发行|OP|SP|Lyrics by|Composed by|Arranged by|Produced by|Written by)[^:：]{0,12}[:：]/iu;
    // "[01:02.34]words" -> [{ at, end, text }], in seconds. An empty line says when the one before it ends; two lines at one time are the words and their translation
    function readLrc(s) {
      const found = [];
      for (const row of s.split(/\r?\n/)) {
        const m = /^\s*((?:\[\d+:\d+(?:[.:]\d+)?\]\s*)+)(.*)$/.exec(row); if (!m) continue;
        const text = m[2].replace(/<\d+:\d+(?:[.:]\d+)?>/g, "").replace(/\s+/g, " ").trim();
        for (const [, a, b, c] of m[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)) found.push({ at: +a * 60 + +b + (c ? +("0." + c) : 0), text });
      }
      found.sort((a, b) => a.at - b.at);
      const lines = [];
      for (const f of found) {
        const last = lines.at(-1);
        if (last && last.end === undefined && f.at > last.at) last.end = f.at;
        if (!f.text) continue;
        if (last?.at === f.at) { if (last.text !== f.text) last.also = f.text; } else lines.push(f);
      }
      return lines;
    }
    // LRCLIB's own format with a time for every word: a small, regular piece of YAML
    function readWords(s) {
      const value = v => {
        v = v.trim();
        if (v[0] === "'") return v.slice(1, -1).replace(/''/g, "'");
        if (v[0] === '"') { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
        return v;
      };
      const lines = []; let on = false, it = null, line = null;
      for (const row of s.split(/\r?\n/)) {
        if (/^\S/.test(row) && !row.startsWith("- ")) { on = /^lines:/.test(row); continue; }
        if (!on) continue;
        const m = /^(\s*)(- )?(text|start_ms|end_ms|words):\s*(.*)$/.exec(row); if (!m) { if (row.trim()) return []; continue; }      // something this doesn't know: the lines' own times are used instead
        const [, , first, key, v] = m;
        if (key === "words") { line.words = []; continue; }
        if (first) { it = {}; if (line?.words && m[1].length >= line.deep + 2) line.words.push(it); else { line = it; line.deep = m[1].length; lines.push(it); } }
        if (key === "text") it.text = value(v); else it[key === "start_ms" ? "at" : "end"] = +v / 1000;
      }
      const good = lines.filter(l => l.text?.trim() && l.at >= 0);
      good.forEach(l => { if (!l.words?.length || l.words.some(w => typeof w.text !== "string" || !(w.at >= 0))) delete l.words; });
      return good.some(l => l.words) ? good : [];
    }
    // a line for every long stretch without words, and nothing about who wrote the song
    function tidy(lines) {
      while (lines.length > 1 && CREDIT.test(lines[0].text)) lines.shift();
      const out = []; let until = 0;
      for (const l of lines) {
        if (l.at - until > 5) out.push({ at: until, end: l.at, text: "♪", rest: true });
        out.push(l); until = Math.max(l.at, l.end ?? l.at + 60);
      }
      out.forEach((l, i) => { l.end = Math.min(l.end ?? Infinity, out[i + 1]?.at ?? Infinity); if (l.end === Infinity) l.end = l.at + 8; });
      return out;
    }

    // --- which of its records is this song ---
    const pieces = t => t.normalize("NFKC").split(/[()[\]{}|/]|\s[-–—~]\s/).map(mates.flat).filter(Boolean);
    const bare = t => { const n = t.normalize("NFKC"), b = n.replace(/\s*[([{].*$/, "").split(/\s[-–—~]\s/)[0].trim(); return b || n; };
    const singers = a => a.normalize("NFKC").split(/\s*(?:[,&+、·;/]|\bfeat\.?|\bft\.?|\band\b|\sx\s)\s*/iu).map(mates.flat).filter(Boolean);
    const eastern = s => (s.match(EASTS) || []).length / Math.max(1, (s.match(/\p{L}/gu) || []).length);
    function choose(song, found) {
      const mine = pieces(song.title), by = singers(song.artist), kind = mates.kindsIn(song.title), some = [];
      for (const x of found) {
        if (!x.syncedLyrics || !x.trackName) continue;
        const off = Math.abs(x.duration - song.seconds), its = pieces(x.trackName); if (off > 3) continue;
        if (!(mine[0] === its[0] || mates.flat(x.trackName) === mates.flat(song.title) || mine.some(p => EAST.test(p) && its.includes(p)))) continue;
        if (mates.kindsIn(x.trackName) !== kind && off > 1) continue;
        const theirs = singers(x.artistName || ""), known = by.some(a => theirs.some(b => a === b || Math.min(a.length, b.length) > 1 && (a.includes(b) || b.includes(a))));
        // "Jay Chou" and "周杰倫" can't be compared: then the length must be right. Another singer's version has other times, unless title and length say it is the same recording
        const unsure = EAST.test(song.artist) !== EAST.test(x.artistName || "");
        if (!known && !(unsure ? off <= 1.5 : EAST.test(song.title) && off <= 1)) continue;
        some.push({ x, east: eastern(x.syncedLyrics), cost: (known ? 0 : unsure ? 40 : 70) + off * 8 - (x.hasWordSync ? 25 : 0) - (song.album && mates.flat(x.albumName) === mates.flat(song.album) ? 10 : 0) });
      }
      // some records of a Korean or Japanese song are spelled out in Latin letters: the real writing comes first
      if (some.filter(s => s.east > .3).length >= some.length / 3) for (const s of some) if (s.east < .15) s.cost += 60;
      return some.sort((a, b) => a.cost - b.cost)[0]?.x || null;
    }
    let restUntil = 0;
    async function ask(params) {
      if (Date.now() < restUntil) throw new Error("resting");
      const r = await fetch(API + new URLSearchParams(params), { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(12000) });
      if (r.status === 429 || r.status === 503) restUntil = Date.now() + (+r.headers.get("retry-after") || 60) * 1000 * (1 + Math.random() * .3);      // it says when it may be asked again
      if (!r.ok) throw new Error("LRCLIB " + r.status);
      const j = await r.json(); return Array.isArray(j) ? j : [];
    }
    // -> { lines } with times, { plain: [words] } without, or null
    async function lookUp(song) {
      const box = await caches.open("ml-lyrics").catch(() => null), key = "/ml-lyrics/" + song.id;
      const old = await box?.match(key).then(r => r?.json()).catch(() => null);
      if (old && Date.now() - old.day < (old.got ? KEEP : 864e5)) return old.got;
      const short = bare(song.title), seen = [];
      let best = null;
      for (const q of [{ track_name: song.title, artist_name: song.artist }, { q: short + " " + song.artist }, { track_name: short }]) {
        const found = await ask(q); seen.push(...found);
        best = choose(song, found); if (best) break;
        await new Promise(r => setTimeout(r, 300));
      }
      let got = null;
      if (best) { const words = best.hasWordSync ? readWords(best.lyricsfile || "") : [], lines = tidy(words.length ? words : readLrc(best.syncedLyrics)); if (lines.length) got = { lines }; }
      if (!got) {
        const by = singers(song.artist), x = seen.find(x => x.plainLyrics && pieces(x.trackName || "")[0] === pieces(song.title)[0] && singers(x.artistName || "").some(a => by.includes(a)));
        if (x) got = { plain: x.plainLyrics.split(/\r?\n/) };
      }
      box?.put(key, new Response(JSON.stringify({ day: Date.now(), got }))).catch(() => {});
      return got;
    }

    // --- on the page ---
    const TR = "ml-lyr-translate", SHIFT = "ml-lyr-shift";
    const list = document.createElement("div"); list.id = "ml-lyrics";
    const bar = document.createElement("div"); bar.id = "ml-lyr-bar";
    bar.innerHTML = html(`<button type="button" class="tr" title="Translate" aria-label="Translate"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5.5h10M8 3v2.5M11 5.5c-.8 4-3.6 7-7.5 8.5M5 8.5c1.2 2.5 3.500 4.500 6.500 5.500M12.500 21 17 10.500 21.500 21M14 17.500h6"/></svg></button>`
      + `<button type="button" data-by="-0.1" title="Lyrics earlier" aria-label="Lyrics earlier"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg></button><button type="button" class="at" title="Back to 0" aria-label="Lyrics timing, back to 0">0.0s</button>`
      + `<button type="button" data-by="0.1" title="Lyrics later" aria-label="Lyrics later"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12M12 6v12"/></svg></button>`);
    const trButton = bar.querySelector(".tr"), at = bar.querySelector(".at");
    let song = null, state = "", got = null, rows = [], now = -1, shift = 0, free = 0, frame = 0, glide = null, tongue = "", ours = false;
    const shifts = () => { try { return JSON.parse(localStorage.getItem(SHIFT)) || {}; } catch { return {}; } };
    const showShift = () => { at.textContent = (shift > 0 ? "+" : "") + shift.toFixed(1) + "s"; };
    const target = () => (document.documentElement.lang || "en").replace(/^zh-(?:TW|HK).*/, "zh-Hant").replace(/^zh.*CN$/, "zh").replace(/^(?!zh)(\w+)-.*/, "$1");
    function tongueOf(text) {
      if (/\p{Script=Hangul}/u.test(text)) return "ko";
      if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "ja";
      if (!/\p{Script=Han}/u.test(text)) return "";
      let old = 0; for (const c of text.match(/\p{Script=Han}/gu)) if (mates.flat(c) !== c.normalize("NFKC")) old++;      // traditional characters
      return old > 5 ? "zh-Hant" : "zh";
    }
    function build() {
      const timed = got.lines, all = timed || got.plain.map(text => ({ text })), inner = document.createElement("div"); inner.className = "in";
      const text = all.map(l => l.text).join("\n"); tongue = tongueOf(text);
      rows = all.map(l => {
        const el = document.createElement("div"); el.className = "l"; l.rest && el.classList.add("rest");
        if (l.words) l.els = l.words.map(w => { const s = document.createElement("span"); s.className = "w"; s.textContent = w.text; el.append(s); return s; });
        else el.textContent = l.text || "\u00a0";
        if (l.also) { const t = document.createElement("span"); t.className = "t"; t.textContent = l.also; el.append(t); }
        inner.append(el); return { ...l, el };
      });
      const from = document.createElement("p"); from.className = "from"; const a = document.createElement("a");
      a.href = "https://lrclib.net"; a.target = "_blank"; a.rel = "noreferrer"; a.textContent = "LRCLIB"; from.append("Lyrics from ", a); inner.append(from);
      list.lang = tongue; list.classList.toggle("plain", !timed); list.replaceChildren(inner); list.scrollTop = 0; now = -1; free = 0; glide = null;
      for (const b of bar.querySelectorAll("[data-by], .at")) b.hidden = !timed;
      const can = "Translator" in window && !all.some(l => l.also);
      trButton.hidden = !can || !!tongue && tongue.split("-")[0] === target().split("-")[0];
      if (!trButton.hidden && localStorage.getItem(TR) !== "0") translate(false); else trButton.setAttribute("aria-pressed", "false");
    }
    // asked: by a click. Only then may Chrome fetch a language it doesn't have yet
    async function translate(asked) {
      const id = song.id, mine = rows, still = () => song?.id === id && rows === mine;
      trButton.setAttribute("aria-pressed", "false");
      try {
        let from = tongue;
        if (!from) {
          if (!("LanguageDetector" in window) || !asked && await LanguageDetector.availability() !== "available") return;
          from = (await (await LanguageDetector.create()).detect(mine.filter(r => !r.rest).map(r => r.text).join("\n").slice(0, 1500)))[0]?.detectedLanguage;
          if (from === target() || from === "und") { if (still()) trButton.hidden = from === target(); return; }
        }
        const pair = { sourceLanguage: from, targetLanguage: target() }, there = await Translator.availability(pair);
        if (there === "unavailable") { if (still()) trButton.hidden = true; return; }
        if (there !== "available" && !asked) return;
        trButton.classList.add("busy"); if (there !== "available") trButton.title = "Chrome is fetching this language, once";
        const tr = await Translator.create(pair), done = new Map(); if (!still()) return;
        trButton.setAttribute("aria-pressed", "true");
        for (const r of mine) {
          if (r.rest || !r.text.trim() || tongue && !EAST.test(r.text)) continue;      // an English line in a Korean song
          if (!done.has(r.text)) done.set(r.text, await tr.translate(r.text));
          if (!still() || trButton.getAttribute("aria-pressed") !== "true") break;
          const said = done.get(r.text); if (!said || mates.flat(said) === mates.flat(r.text)) continue;
          const t = document.createElement("span"); t.className = "t ours"; t.lang = target(); t.textContent = said;
          const y = mine[now]?.el.offsetTop; r.el.append(t);
          if (now >= 0 && mine[now].el.offsetTop !== y) { list.scrollTop += mine[now].el.offsetTop - y; glide = null; }      // the line being sung stays where it is
        }
        tr.destroy?.();
      } catch (e) { console.info("Musicleaner translation:", e); if (still()) trButton.setAttribute("aria-pressed", "false"); }
      finally { trButton.classList.remove("busy"); trButton.title = "Translate"; }
    }
    trButton.addEventListener("click", () => {
      const on = trButton.getAttribute("aria-pressed") !== "true"; try { localStorage.setItem(TR, on ? "1" : "0"); } catch { /* only for now */ }
      if (on) return void translate(true);
      trButton.setAttribute("aria-pressed", "false"); for (const t of list.querySelectorAll(".t.ours")) t.remove(); follow(true);
    });
    bar.addEventListener("click", e => {
      const b = e.target.closest("[data-by], .at"); if (!b || !song) return;
      shift = b === at ? 0 : Math.round((shift + +b.dataset.by) * 10) / 10; showShift();
      const all = shifts(); delete all[song.id]; if (shift) all[song.id] = shift;
      try { localStorage.setItem(SHIFT, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-500)))); } catch { /* only for now */ }
      draw(true);
    });
    list.addEventListener("click", e => {
      const r = rows.find(r => r.el === e.target.closest(".l")); if (!r || r.at === undefined || String(getSelection())) return;
      player()?.seekTo?.(Math.max(0, r.at + shift), true); free = 0; draw(true);
    });
    for (const kind of ["wheel", "touchmove"]) list.addEventListener(kind, () => { free = performance.now() + FREE; glide = null; }, { passive: true });

    function follow(jump) {      // the line being sung sits a bit above the middle
      if (now < 0 || performance.now() < free) return;
      const el = rows[now].el, to = Math.max(0, el.offsetTop - list.clientHeight * .4 + Math.min(el.offsetHeight, 80) / 2);
      if (jump || calm() || Math.abs(to - list.scrollTop) > list.clientHeight * 2) { list.scrollTop = to; glide = null; }
      else glide = { from: list.scrollTop, to, start: performance.now() };
    }
    let wasFree = false;
    function draw(jump) {
      const mp = player(); if (!got?.lines || !mp?.getCurrentTime || mp.classList.contains("ad-showing")) return;
      const t = mp.getCurrentTime() - shift + .05;      // a hair early: the eye needs a moment
      let i = -1; for (let k = 0; k < rows.length && rows[k].at <= t; k++) i = k;
      const freed = wasFree && performance.now() >= free; wasFree = performance.now() < free;
      if (i !== now) {
        if (rows[now]) { rows[now].el.classList.remove("now"); rows[now].els?.forEach(s => { s.classList.remove("sung"); s.style.removeProperty("--p"); }); }
        now = i; if (rows[now]) rows[now].el.classList.add("now"); follow(jump === true);
      } else if (freed || jump === true) follow(jump === true);
      const r = rows[now];
      if (r?.els) r.words.forEach((w, k) => {
        const end = Math.max(w.at + .05, Math.min(w.end ?? Infinity, r.words[k + 1]?.at ?? r.end)), p = Math.max(0, Math.min(1, (t - w.at) / (end - w.at))), s = r.els[k];
        if (p >= 1) { if (!s.classList.contains("sung")) s.classList.add("sung"); return; }
        s.classList.remove("sung"); const v = p.toFixed(3); if (s.style.getPropertyValue("--p") !== v) s.style.setProperty("--p", v);
      });
      if (glide) {
        const x = Math.min(1, (performance.now() - glide.start) / 650), ease = 1 - (1 - x) ** 4;
        list.scrollTop = glide.from + (glide.to - glide.from) * ease; if (x === 1) glide = null;
      }
    }
    function loop() { frame = 0; if (!showing()) return; draw(); if (glide || player()?.getPlayerState?.() === 1) frame = requestAnimationFrame(loop); }
    const showing = () => ours && !document.hidden && list.isConnected && list.parentElement.getAttribute("ml-lyr") === "on";

    // --- when ---
    const theirs = () => document.querySelector('#blyrics-wrapper, #blyrics-custom-style, #blyrics-loader, [id^="blyrics-style"]');
    const playing = () => {
      const d = player()?.getPlayerResponse?.()?.videoDetails; if (!d?.videoId || !d.title) return null;
      const by = document.querySelector("ytmusic-player-bar .byline"), words = by ? originals.said(by).split("•").map(s => s.trim()) : [];
      const s = mates.get(d.videoId), title = /_ATV$/.test(d.musicVideoType || "") || !s ? d.title : s.title || d.title;      // a video whose song is known (part 29)
      return { id: d.videoId, title, artist: (d.author || words[0] || "").replace(/ - Topic$/, ""), album: words[1] || "", seconds: +d.lengthSeconds || 0 };
    };
    let openedTab = null;
    function look() {
      const page = document.querySelector('ytmusic-app-layout[player-ui-state="PLAYER_PAGE_OPEN"] ytmusic-player-page'), side = document.querySelector("ytmusic-player-page #side-panel");
      if (!page || !side || theirs()) { ours = false; side?.removeAttribute("ml-lyr"); side?.removeAttribute("ml-own"); if (theirs()) { list.remove(); bar.remove(); } return; }
      ours = true;
      if (list.parentNode !== side) side.append(list, bar);
      if (!side.hasAttribute("ml-own")) side.setAttribute("ml-own", "");
      const s = playing(), tab = side.querySelectorAll("tp-yt-paper-tab")[1];
      if (s && s.id !== song?.id) {
        if (openedTab) { openedTab.setAttribute("disabled", ""); openedTab = null; }
        song = s; got = null; rows = []; state = "wait"; shift = shifts()[s.id] || 0; showShift(); list.replaceChildren();
        lookUp(s).then(g => g, e => { console.info("Musicleaner lyrics:", e); return null; }).then(g => {
          if (song !== s) return;
          // words without times are only better than nothing
          got = g?.lines || g && tab?.hasAttribute("disabled") ? g : null; state = got ? "on" : "none"; if (got) build(); look();
        });
        setTimeout(() => { if (song === s && state === "wait") { state = "slow"; look(); } }, 3000);      // YouTube Music's own lyrics meanwhile
      }
      if (got && tab?.hasAttribute("disabled")) { tab.removeAttribute("disabled"); openedTab = tab; }      // YouTube Music has none, but there are some
      const show = tab?.classList.contains("iron-selected") && song ? { on: "on", wait: "wait" }[state] || "" : "", was = side.getAttribute("ml-lyr") || "";
      if (show !== was) { if (show) side.setAttribute("ml-lyr", show); else side.removeAttribute("ml-lyr"); if (show === "on") { free = 0; draw(true); follow(true); } }
      if (showing()) { if (!frame) frame = requestAnimationFrame(loop); }
    }
    setInterval(look, 250);
    document.addEventListener("click", e => { if (e.target.closest?.("ytmusic-player-page tp-yt-paper-tab")) setTimeout(look, 0); }, true);
    addEventListener("resize", () => { if (showing()) follow(true); });
  }

  /* ---------- 40. the button of an open menu closes it ----------
     The button that opens a menu also closes it. Musicleaner's own cards already did that. YouTube Music's menus (every three dots, Sort, the profile picture) closed at the click and
     opened again at once: the click counts as one beside the menu, which closes it, and then reaches the button, which opens it.
     So a click on the button that opened the menu closes it here and goes no further. Another button's click still does its own job. */
  {
    const openMenus = () => [...document.querySelectorAll("tp-yt-iron-dropdown")].filter(d => (d.inst || d).opened);
    const buttonOf = path => {
      const b = path.find(n => n.matches?.("button, a, yt-icon-button, tp-yt-paper-button, tp-yt-paper-icon-button, [role=button]"));
      return b?.closest("ytmusic-settings-button, tp-yt-paper-menu-button, yt-icon-button, yt-button-renderer, yt-button-shape") || b || null;
    };
    // the playlist's Sort menu lay under the rows' bubbles icons: its box is on the same layer as theirs, and earlier in the page
    const css = document.createElement("style");
    css.textContent = "ytmusic-playlist-shelf-renderer ytmusic-side-aligned-item-renderer { z-index: 3 !important; }";
    document.head.appendChild(css);
    let opener = null, pressed = false;      // the button clicked last; a menu was open when the mouse went down
    addEventListener("pointerdown", () => { pressed = openMenus().length > 0; }, true);
    addEventListener("contextmenu", () => { opener = null; }, true);      // a menu from the right mouse button has no button
    addEventListener("click", e => {
      const path = e.composedPath(), open = openMenus(), was = pressed || open.length > 0; pressed = false;
      if (path.some(n => n.localName === "tp-yt-iron-dropdown" || n.localName === "ytmusic-popup-container")) return;      // in the menu itself: a like leaves it open
      const b = buttonOf(path);
      if (!was || !b || b !== opener) { opener = b; return; }
      e.stopImmediatePropagation(); e.preventDefault();
      for (const d of open) (d.inst || d).close();
    }, true);
  }

  /* ---------- 41. a K on songs made for kids ----------
     Songs made for kids show a K where the explicit icon would go: a tilted toy block with a round K, as big as the E, in the E's own place (right of the E if a song ever has both).
     YouTube's red and white.
     Made for kids = the songs YouTube Music pauses when the playback page closes, with its note "Miniplayer is off for content made for kids".
     YouTube only says so in what it sends to a player, so that one word is asked for (100 bytes, without the account, nothing is played),
     as soon as a page's songs are known, and kept for 60 days. No answer: no K; the song that plays always tells by itself. */
  {
    const kidCss = document.createElement("style");
    kidCss.textContent = `
      .ml-kid { display: inline-block; flex: none; width: 16px; height: 16px; vertical-align: middle; }
      .ml-kid svg { display: block; width: 100%; height: 100%; }
      ytmusic-inline-badge-renderer + .ml-kid { margin-left: 4px; }
      :is(ytmusic-player-queue-item, ytmusic-player-bar) #badges:has(> .ml-kid) { display: flex !important; align-items: center; margin-right: 4px; }
      :is(ytmusic-two-row-item-renderer #inline-badges, ytmusic-card-shelf-renderer #subtitle-badges) > .ml-kid { margin-right: 4px; }
      html ytmusic-responsive-list-item-renderer .badges:has(> .ml-kid) { align-items: center; }
      ytmusic-card-shelf-renderer #subtitle-badges:has(> .ml-kid) { display: flex !important; align-items: center; }
      ytmusic-card-shelf-renderer ytmusic-inline-badge-renderer + .ml-kid { margin-left: 0; }
      html ytmusic-responsive-list-item-renderer[ml-kid]:not([has-badges]) .badges > .ml-kid { margin-right: 4px; }
      /* YouTube Music's notes at the bottom left, first of all "Miniplayer is off for content made for kids": dark gray, white text and a red link */
      html ytmusic-notification-action-renderer tp-yt-paper-toast { background: #1c1c1e !important; color: #fff !important; }
      /* its left edge on the bar's, and the cards' own gap above the bar */
      html ytmusic-notification-action-renderer tp-yt-paper-toast { left: var(--al-gap) !important; right: auto !important; top: auto !important; bottom: calc(var(--al-bar-h) + var(--al-gap) * 2) !important; margin: 0 !important; }
      html ytmusic-notification-action-renderer tp-yt-paper-toast :is(#text, #sub-text, #close-button, #close-button *) { color: #fff !important; }
      html ytmusic-notification-action-renderer tp-yt-paper-toast #close-button :is(yt-icon, svg) { fill: #fff !important; }
      html ytmusic-notification-action-renderer tp-yt-paper-toast #action-button :is(button, a, button *, a *) { color: #f03 !important; }
      /* some other extensions hide every note (#toast[aria-label="toast"]); this one is wanted */
      html ytmusic-notification-action-renderer tp-yt-paper-toast#toast[ml-kids-note][aria-label] { display: flex !important; }
      html ytmusic-notification-action-renderer tp-yt-paper-toast#toast[ml-kids-quiet][aria-label] { display: none !important; }`;
    document.head.appendChild(kidCss);
    const BLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="rotate(-7 12 12)"><rect x="1.500" y="1.500" width="21" height="21" rx="6.500" fill="#f03"/><path fill="none" stroke="#fff" stroke-width="3.800" stroke-linecap="round" stroke-linejoin="round" d="M8.200 6.500v11M16 6.500l-7.300 5.700 7.500 5.300"/></g></svg>';

    // --- which songs ---
    const DAY = 864e5, KEEP = "ml-kids", today = () => Math.floor(Date.now() / DAY);
    let kept = {}; try { kept = JSON.parse(localStorage.getItem(KEEP)) || {}; } catch { /* starts empty */ }
    const known = new Map(Object.entries(kept).filter(([, v]) => today() - v[1] < 60));      // id -> [1: for kids, 0: not, day]
    let saveTimer = 0;
    const note = (id, kid) => {
      known.delete(id); known.set(id, [kid ? 1 : 0, today()]);
      clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(KEEP, JSON.stringify(Object.fromEntries([...known].slice(-5000)))); } catch { /* no room */ } }, 1000);
    };
    const isKid = id => known.get(id)?.[0] === 1;
    const modeIn = text => (/"playbackMode":\s*"PLAYBACK_MODE_(\w+)"/.exec(text) || [])[1];
    const asking = new Set(), failed = new Map();
    let line = [], restUntil = 0;
    function ask(ids, first) {
      const open = [...new Set(ids)].filter(id => id && !known.has(id) && !asking.has(id) && !(failed.get(id) > Date.now()));
      line = [...new Set(first ? [...open, ...line] : [...line, ...open])].slice(0, 200); next();
    }
    function next() { while (line.length && asking.size < 12 && Date.now() > restUntil) { const id = line.shift(); if (!known.has(id) && !asking.has(id)) askOne(id); } }
    function askOne(id) {
      asking.add(id);
      const x = new XMLHttpRequest(); x.open("POST", "https://music.youtube.com/youtubei/v1/player?prettyPrint=false"); x.withCredentials = false; x.timeout = 20000;
      x.setRequestHeader("content-type", "application/json"); x.setRequestHeader("X-Goog-FieldMask", "playabilityStatus.miniplayer.miniplayerRenderer.playbackMode");
      x.onloadend = () => {
        asking.delete(id);
        const mode = x.status === 200 && modeIn(x.responseText);
        if (mode) note(id, mode !== "ALLOW");
        else if (x.status === 403 || x.status === 429) restUntil = Date.now() + 10 * 60e3;      // too many questions: all of them wait
        else failed.set(id, Date.now() + 60 * 60e3);
        next(); if (mode) drawSoon();
      };
      x.send(JSON.stringify({ videoId: id, context: { client: { clientName: "IOS", clientVersion: "20.50.6", hl: "en", gl: "US" } } }));      // the web's own answer leaves this out for a visitor without an account
    }
    const songFor = v => mates.get(v)?.id;
    const before = countAhead; countAhead = text => { before(text); ask(songsInText(text, songFor)); };
    try { for (const p of window.ytcfg?.get?.("YTMUSIC_INITIAL_DATA") || []) if (/browse|search/.test(p.path)) ask(songsInText(typeof p.data === "string" ? p.data : JSON.stringify(p.data), songFor)); } catch (e) { console.info("Musicleaner kids:", e); }

    // --- the badge ---
    const site = () => { const a = document.querySelector("ytmusic-app"); return a?.inst || a; };
    const near = new Set(), eyes = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) near.add(e.target); else near.delete(e.target); drawSoon(); }, { rootMargin: "900px 0px" }), watched = new WeakSet();
    function mark(place, on) {
      if (!place) return;
      const b = place.querySelector(":scope > .ml-kid");
      if (!on) { b?.remove(); return; }
      if (b) return;
      const k = document.createElement("span"); k.className = "ml-kid"; k.title = "Made for kids"; k.setAttribute("role", "img"); k.setAttribute("aria-label", "Made for kids"); k.innerHTML = html(BLOCK);
      const e = [...place.children].filter(c => c.localName === "ytmusic-inline-badge-renderer").at(-1); if (e) e.after(k); else place.prepend(k);
    }
    const songOf = (r, d) => songIdOf(d) || d.videoId || (r.localName === "ytmusic-two-row-item-renderer" ? d.navigationEndpoint?.watchEndpoint?.videoId : all([d.title, d.overlay], "watchEndpoint")[0]?.videoId) || "";
    const ids = new WeakMap();
    // the kids note is known by its words, in whatever language YouTube Music sent them
    let popups = null;      // every note is a new element in here
    // after a refresh the last song comes back paused: no note about it until something has played
    let heard = false;
    document.addEventListener("playing", e => { if (e.target.closest?.("#movie_player")) heard = true; }, true);
    function noteLook(t) {
      if (!t.opened && t.getAttribute("aria-hidden") !== "false") { setTimeout(() => { if (!t.opened) { t.removeAttribute("ml-kids-note"); t.removeAttribute("ml-kids-quiet"); } }, 300); return; }      // it fades out first
      const m = site()?.store?.getState?.().player?.playerResponse?.playabilityStatus?.miniplayer?.miniplayerRenderer;
      const said = all(m?.minimizedEndpoint, "responseText")[0]?.runs?.map(r => r.text).join("").trim();
      const kids = !!said && said === t.querySelector("#text")?.textContent.trim();
      t.toggleAttribute("ml-kids-note", kids && heard); t.toggleAttribute("ml-kids-quiet", kids && !heard);
    }
    const noteWatch = new MutationObserver(list => { for (const t of new Set(list.map(m => m.target))) if (t.localName === "tp-yt-paper-toast") noteLook(t); });
    function draw() {
      for (const r of near) if (!r.isConnected) { near.delete(r); eyes.unobserve(r); watched.delete(r); }
      const store = site()?.store?.getState?.(), wanted = [];
      const now = store?.player?.playerResponse, nowId = now?.videoDetails?.videoId, m = now?.playabilityStatus?.miniplayer?.miniplayerRenderer?.playbackMode;
      if (nowId && m && known.get(nowId)?.[0] !== (m === "PLAYBACK_MODE_ALLOW" ? 0 : 1)) note(nowId, m !== "PLAYBACK_MODE_ALLOW");
      for (const r of document.querySelectorAll("ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item, ytmusic-two-row-item-renderer, ytmusic-card-shelf-renderer")) {
        const d = r.data || r.inst?.data; if (!d) continue;
        let id = ids.get(d); if (id === undefined) ids.set(d, id = songOf(r, d));
        const on = !!id && isKid(id);
        r.toggleAttribute("ml-kid", on);
        if (r.localName === "ytmusic-responsive-list-item-renderer") { mark(r.querySelector("#stacked-layout-badges"), on); mark(r.querySelector("#columnar-layout-badges"), on); }
        else mark(r.querySelector("#badges, #inline-badges, #subtitle-badges"), on);
        if (id) { if (!watched.has(r)) { watched.add(r); eyes.observe(r); } if (near.has(r) && !known.has(id)) wanted.push(id); }
      }
      const p = document.querySelector("ytmusic-popup-container");
      if (p && p !== popups) { popups = p; noteWatch.disconnect(); noteWatch.observe(p, { subtree: true, attributes: true, attributeFilter: ["class", "aria-hidden"] }); }
      const q = store?.queue, cur = q?.items?.length ? itemOf(q.items[placeIn(q)] || {})?.videoId : "";
      mark(document.querySelector("ytmusic-player-bar .byline-wrapper > #badges"), !!cur && isKid(cur));
      if (q?.items?.length) { const at = Math.max(0, placeIn(q)); ask(q.items.slice(at, at + 15).map(c => itemOf(c)?.videoId)); }
      if (wanted.length) ask(wanted, true); else next();
    }
    let drawTimer = 0;
    const drawSoon = () => { if (!drawTimer) drawTimer = setTimeout(() => { drawTimer = 0; draw(); }, 16); };
    dress.push(draw); setInterval(draw, 400);
  }
  }
})();
