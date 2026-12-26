<p align="center"><img src="src/icon-128.png" width="96" alt=""></p>

<h1 align="center">Musicleaner</h1>

<p align="center">A Chrome extension that gives YouTube Music a cleaner look, full-size covers, and lyrics that follow the song.</p>

![An album page with Musicleaner](docs/album.jpg)

## The story

> This extension was originally a personal music service called Allegro. But playing music takes rights I don't have, and people don't have mp3 files of their songs. So I made Musicleaner, to give users an enhanced experience while browsing the library of YouTube Music.

*Designed with Claude*

## What it does

**A calmer look**
- Dark, rounded cards, a sidebar that folds away, and a player bar that is always there
- Playlist and album pages take their colours from the cover
- Pages appear only once they are fully laid out, so nothing jumps around

**Better covers**
- Every picture at the largest size available
- Sharper copies of blurry covers, and moving covers for albums that have one
- The playlist covers you upload, kept at full quality in your browser

**Lyrics**
- Follow the song line by line, and word by word where the timing is known
- Can be shifted earlier or later, and translated by Chrome itself

**More on every song**
- A like button with the number of likes
- Switch between the song and its video, or the explicit and clean versions
- Video shorts, like in the phone app
- The song itself in place of its music video on playlists and albums

**And around the page**
- Search, sort and grid view for your playlists in the sidebar
- Search across an artist's releases
- Full release dates, such as Mar. 7, 2001
- Comments on playlists and albums
- Playback speed and streaming quality in the player bar
- Songs and artists under their original names, if you want them (off by default)

![The home page with Musicleaner](docs/home.jpg)

## Install it

Musicleaner is in beta and isn't in the Chrome Web Store yet. It needs Chrome 135 or newer on a computer.

1. On this page, press the green **Code** button, then **Download ZIP**, and unzip it.
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Press **Load unpacked** and pick the `extension` folder from the unzipped files.
4. Open [music.youtube.com](https://music.youtube.com).

The mop beside the search bar opens Musicleaner's own menu: About, Feedback and Settings.

## What it sends, and where

Musicleaner has no server, no ads and no tracking. Your settings stay in your browser. To do its work it asks other services about the music on your screen:

| What for | Who is asked | What they get |
| --- | --- | --- |
| Lyrics | [LRCLIB](https://lrclib.net) | Song title and artist |
| Sharper and moving covers | QQ Music, NetEase, Kuwo, Melon, Apple Music, Deezer | Song or album title and artist |
| Release dates | Deezer, Apple Music | Album title and artist |
| The Feedback page | Google Forms | Only what you write, when you press send |

The full story is in the [privacy policy](PRIVACY.md).

## How it's built

Plain JavaScript and CSS, without a framework or dependencies.

| File | Job |
| --- | --- |
| `src/theme.css` | The look |
| `src/script.js` | Everything on the page: covers, lyrics, buttons, menus, in numbered parts |
| `src/covers.js` | The background part that looks for covers and dates |
| `src/sources.js`, `src/match.js`, `src/pictures.js` | The music services, matching songs, and telling whether two pictures are the same cover |
| `build.mjs` | Puts it all together into `extension/` |

After changing something in `src/`, run `npm run build` (Node.js, nothing to install). `npm test` checks the song matching.

## Contact

Ideas and problems are welcome on the Feedback page in the extension, or at [jxenogamy@gmail.com](mailto:jxenogamy@gmail.com).

## Credits

Lyrics come from [LRCLIB](https://lrclib.net). The table of Chinese characters comes from [OpenCC](https://github.com/BYVoid/OpenCC) (Apache License 2.0).

Musicleaner is an independent project. It is not made by, or connected to, YouTube or Google.
