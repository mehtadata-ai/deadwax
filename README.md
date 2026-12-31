# Deadwax

![A path-traced turntable playing a record between two speakers](docs/deadwax.jpg)

[Open it in your browser](https://deadwax.mehtaverse.dev/), no install needed. It starts with sample records; connect your own music in Settings.

A 3D turntable that spins whatever you're playing. It runs in a browser on any computer, or as a live desktop on a Mac. No packages, no build step, no account.

## Run it

You need [Node](https://nodejs.org) 18 or later.

```
git clone https://github.com/mehtadata-ai/deadwax.git
cd deadwax
node server.js
```

Open http://localhost:4747 and play something in Spotify or Apple Music. The first time, macOS asks to let your terminal control each app: choose Allow. If you missed it, turn it on in System Settings > Privacy & Security > Automation.

| Computer | What it follows |
|---|---|
| Mac | Spotify and Apple Music desktop apps |
| Windows 10/11 | Any player shown in the system media controls |
| Linux | Any MPRIS player, through `playerctl` |

## Put it on your Mac desktop

Needs macOS 13 or later and Apple's command line tools (`xcode-select --install`).

```
cd deadwax/mac
./build.sh
open Deadwax.app
```

It sits behind your icons on every screen. Use the disc in the menu bar to change room or camera, control playback, or open it at login. Quit `node server.js` first; the app starts its own copy.

## Show it on other computers

`node server.js --share` prints addresses that other devices can open. They all follow this computer's music and share its settings. Add `?solo` to an address to give that screen its own settings. Anyone who can reach the address can see and control your playback, so use it on networks you trust.

With Tailscale, this keeps it inside your tailnet without `--share`: `tailscale serve 4747`

## Host it as a web app

`host.js` is a separate server for putting Deadwax on the internet. Each browser that opens it connects its own music in Settings.

| Service | How it connects | Playback buttons |
|---|---|---|
| Spotify | Client ID, then sign in | Work with Spotify Premium |
| Apple Music | [Web Scrobbler](https://web-scrobbler.com) extension at music.apple.com, or `server.js --send` for the Mac app | Off |
| TIDAL | Web Scrobbler extension at tidal.com | Off |

Apple Music and TIDAL only report the current song, so the next record's cover shows for Spotify, your own files and the sample crate.

You need Node 18 or later (or Docker) and a domain or subdomain with HTTPS.

**1. Choose whose Spotify app is used.** Each visitor can bring their own: they press Connect, follow the steps shown and paste their client ID once. It stays in a cookie in their browser. When the server only runs on your own computer, it also remembers the ID in `data/`, so every browser there can use it. In either case, skip to step 2 and leave `SPOTIFY_CLIENT_ID` out.

To let people sign in without that, make one app for everybody. In the [Spotify dashboard](https://developer.spotify.com/dashboard), create an app with the Web API and Web Playback SDK. Add these redirect addresses, exactly as written but with your own domain:

```
https://deadwax.example.com/auth/spotify/callback
http://127.0.0.1:4748/auth/spotify/callback
```

The second lets you try it on your own computer. New Spotify apps are limited: the owner needs Premium, and each other person has to be added under User Management, up to five people.

**2. Try it on your computer.** Put your app's client ID in place of `YOUR_ID`, then open http://127.0.0.1:4748 (`localhost` sends you there too, because Spotify rejects it).

```
SPOTIFY_CLIENT_ID=YOUR_ID node host.js
```

**3. Put it on the server.** Copy `host.js`, `web/` and `.env.example` there, rename the last to `.env`, and fill in `PUBLIC_URL` (and `SPOTIFY_CLIENT_ID` if you made an app for everybody). Then run `node host.js`, or use Docker from the full folder:

```
docker build -t deadwax .
docker run -d --name deadwax --restart unless-stopped --env-file .env -p 127.0.0.1:4748:4748 -v deadwax-data:/data deadwax
```

Without Docker, a systemd service at `/etc/systemd/system/deadwax.service` keeps it running. Change the user and folder to yours, then run `sudo systemctl enable --now deadwax`:

```
[Unit]
After=network-online.target
Wants=network-online.target
[Service]
User=deadwax
WorkingDirectory=/opt/deadwax
ExecStart=/usr/bin/env node host.js
Restart=always
[Install]
WantedBy=multi-user.target
```

**4. Add HTTPS.** With [Caddy](https://caddyserver.com), this is the whole config, certificate included:

```
deadwax.example.com {
	reverse_proxy 127.0.0.1:4748
}
```

With nginx, use a normal `proxy_pass http://127.0.0.1:4748;` in your HTTPS site.

**Sound.** Deadwax normally shows and controls Spotify wherever it's already playing. To make this screen the speaker, press **Play here** beside the settings button. Press it again to send the sound back to the device that had it, or to pause if that device is gone. It's off by default, needs Premium, and the first time Spotify asks you to allow it. While it's on, Deadwax also appears in Spotify's list of devices.

**How closely it follows.** The server asks Spotify what's playing every 10 seconds, right as a song ends, and quickly after you press a button or come back to the tab. A skip made on your phone can take up to 10 seconds to show. Set `SPOTIFY_EVERY` in `.env` to change that. Spotify limits how often an app may ask, and everyone using the same client ID shares that limit. If it runs out, the page says when it will work again.

**Apple Music app on a Mac:** copy your private address from Settings > Music > Apple Music and TIDAL > Set up, then keep this running on the Mac: `node server.js --send=THE_ADDRESS`. It reports whichever player `server.js` is following.

**Keep `data/` private.** It holds the Spotify sign-ins, so leave it out of shared backups and git. Spotify ends a sign-in after 180 days, and the page then asks to connect again.

Run the tests with `node --test test/host.test.js`. They use a stand-in for Spotify.

## Turntables and speakers

| Turntables | Speakers |
|---|---|
| Technics SL-1200MK7 | KEF LS50 Meta |
| Rega Planar 3 | JBL L52 Classic |
| Linn Sondek LP12 | Yamaha NS-10M Studio |
| Pro-Ject Debut Carbon EVO | Klipsch RP-600M |
| Clearaudio Concept | |
| Rega Planar 8 | |

They are modelled from published sizes and photos, and some small parts are estimates. The names belong to their makers, who have no part in this project. Records have a printed label; **Settings > Scene > Record label** switches to the cover art.

## Controls

A title or lyrics on the wall switch the camera to Wide, where the wall is in frame.

Click the record to play or pause. Drag to look around, scroll to zoom, double-click to reset. Drop audio files on the page to play them.

Space play, arrows skip, 1–4 room, V camera, S settings, F full screen.

## Customise

| To change | Edit |
|---|---|
| Rooms, lights, wall and table colours | `ROOMS` in `web/renderer.js` |
| Turntables and speakers: sizes, colours, markings | `DECKS`, `SPEAKERS` in `web/gear.js` |
| Their shapes | `deck()`, `speaker()` in `web/shaders.js` |
| Record colours, camera angles | `VINYLS`, `VIEWS` in `web/renderer.js` |
| Room shapes and materials | `trace()` and `mat()` in `web/shaders.js` |
| Record label design | `label()` in `web/sources.js` |
| Another music source | Call `update({...})` in `server.js`, or `report()` in `host.js` |

Refresh the page to see an edit. The Mac app holds its own copy, so run `./build.sh` again.

## What goes online

This is about `server.js`. The hosted version also talks to Spotify for people who connect it, and what's playing passes through your server, which keeps it in memory only.

Song details stay on your computer, with two exceptions. If a song has no cover, its artist and title go to Apple's public search to find one. If you turn lyrics on, title, artist, album and length go to lrclib.net. The page also loads its typeface from Google Fonts and falls back to the system font offline.

## Good to know

The picture is path traced in small strips with rests in between, so it looks clean within about ten seconds and keeps refining for a minute or two, using about half of the graphics card's time while it does. After that only the record is redrawn, 30 times a second, and nothing is drawn while paused or hidden. The first full picture gets more of the graphics card so it appears quickly. The limits are `STRIP_MS`, `FIRST_RATIO` and `REST_RATIO` in `web/renderer.js`: higher ratios are gentler and slower to sharpen. While the camera moves you see a smaller, softer preview, which is replaced a second or two after it stops. If the picture looks rough or the page feels heavy, change **Picture quality**: it sets how many pixels are traced and how much graphics memory is used, an estimated 160 MB on Light, 670 MB on Balanced and 1.2 GB on High.
