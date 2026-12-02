# StreamTry

Self-hosted stream alerts, overlays, goal bar, multistream relay, and a
real login system — packaged so it can run as a desktop app.

## Features

- Multistream relay: OBS → one local RTMP server → fanned out live to
  YouTube + Kick simultaneously (pure remux, no re-encoding, so quality
  and stability depend entirely on your OBS output settings).
- Browser Source overlays for alerts (follow/sub/cheer/donation/raid)
  with 5 built-in animation themes, plus a follower/sub goal bar.
- Twitch chat bot (legacy IRC via tmi.js) feeding your Live Activity feed.
- One-click "Connect YouTube" / "Connect Kick" — auto-creates a YouTube
  broadcast from your Stream Info (title/description/category/thumbnail
  all pushed together), auto-fetches your Kick stream key, and reads
  YouTube + Kick live chat into one merged, color-coded feed alongside
  Twitch.
- Real accounts: sign up with a username + password (hashed with bcrypt),
  signed session cookies. Each account gets its own isolated settings,
  alert config, overlay token, destinations, and connected YouTube/Kick
  tokens — one account can never see or touch another's data.
- Desktop packaging via Electron, so this can be built into a real
  `.exe`/`.dmg`/`.AppImage` installer instead of requiring Node + a
  terminal to run.

## Important limitation — please read this one

This is still **one Express server + one local RTMP server per install**.
Multiple accounts means multiple people can each save their own settings
on a shared install (or their own separate install) — it does **not**
mean multiple people can stream simultaneously through the same running
copy. Whichever account most recently logged in is the "active" account,
and that's whose destinations get used the moment OBS starts publishing,
and whose Twitch bot alerts fire. If you want two people actually
streaming at the same time, each needs their own separate install running
on their own machine.

## Quick start (dev mode)

```bash
npm install
cp .env.example .env
npm start
```

Go to `http://localhost:3000/login`, create an account, then you'll land
on `/dashboard`. Every field below is **optional** — the dashboard,
overlay, test alerts, and manual multistream relay (paste in your own
RTMP URL + stream key per destination) all work with zero setup. The
sections below are only needed to unlock the "auto-connect" conveniences.

## Modern desktop workspace (Tauri 2 migration — in progress)

A new desktop workspace is being developed alongside the current Electron app in `desktop/`:

- Tauri 2 native shell
- React + TypeScript + Vite
- Tailwind CSS 4, Lucide icons, and Framer Motion

The migration is staged. The existing Express API, FFmpeg relay, OAuth integrations, Twitch bot, overlays, and Electron app remain the current working implementation while the new desktop UI is brought up to feature parity. The Tauri preview currently provides the new interface shell; it is **not yet connected** to the existing streaming services or OBS.

### Run the Tauri UI preview

Install Node.js 20.19+ (or current LTS), Rust stable, and the [Tauri v2 platform prerequisites](https://v2.tauri.app/start/prerequisites/).

```powershell
cd desktop
npm install
npm run tauri dev
```

Build the frontend bundle:

```powershell
npm run build
```

Do not remove the Electron app or rely on the Tauri preview for live streaming until the backend, OBS, OAuth, overlays, and multistream regression tests have passed.

---

### OBS setup
- Stream server: `rtmp://localhost:1935/live`
- Stream key: `stream`
- In OBS, enable **Tools → WebSocket Server Settings** (OBS 28+ includes obs-websocket). Default WebSocket port: `4455`.
- Open the StreamTry desktop app and use **OBS Studio Control** to connect. It supports scene switching, stream/record controls, Studio Mode, audio mute toggles, and OBS performance statistics.
- **Remember connection securely** stores the OBS password encrypted with Electron's OS-backed `safeStorage`. Browser-only dashboard sessions cannot control OBS; they continue to use the existing RTMP workflow.

---

## Auth setup — YouTube, Kick, Twitch

You (the person running/hosting this install) register **one developer
app per platform, once**. Everyone who then uses this install connects
their *own* YouTube/Kick account through it — same pattern real
Streamlabs-style tools use. You don't need a separate developer app per
user, just per install/deployment.

### YouTube OAuth app setup

1. Go to the [Google Cloud Console](https://console.cloud.google.com/)
   and create a new project (or pick an existing one) from the project
   selector at the top.
2. **Enable the API**: left menu → *APIs & Services* → *Library* → search
   "YouTube Data API v3" → **Enable**.
3. **Configure the consent screen**: *APIs & Services* → *OAuth consent
   screen*.
   - User type: **External** (unless you're on a Google Workspace
     account restricting this to your org).
   - Fill in an app name and your support email.
   - Under Scopes, add `https://www.googleapis.com/auth/youtube` (this
     app needs full read/write access — it creates broadcasts, updates
     titles/categories, and uploads thumbnails, not just reads).
   - While your app is in **Testing** mode (the default, and fine for
     personal/small use), add your own Google account under **Test
     users** — otherwise Google will block sign-in with an "app not
     verified" error.
4. **Create credentials**: *APIs & Services* → *Credentials* → **Create
   Credentials** → **OAuth client ID**.
   - Application type: **Web application**.
   - Under *Authorized redirect URIs*, add exactly:
     `http://localhost:3000/auth/youtube/callback`
     (or your real domain's equivalent if you're not running this
     locally — it must match `GOOGLE_REDIRECT_URI` in your `.env`).
   - Click **Create**.
5. Copy the **Client ID** and **Client Secret** shown into your `.env`:
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```

**Custom thumbnails need a phone-verified YouTube channel.** If
`thumbnails.set` fails after connecting, that's a per-account YouTube
restriction (Settings → Channel → Feature eligibility → phone
verification), not something this app or the redirect setup controls.

### Kick OAuth app setup

1. Go to [kick.com/settings/developer](https://kick.com/settings/developer)
   (Kick account settings → **Developer** tab) and log in.
2. Create a new application.
   - Redirect URL: `http://localhost:3000/auth/kick/callback` (must
     match `KICK_REDIRECT_URI` in your `.env`).
3. Copy the **Client ID** and **Client Secret** into your `.env`:
   ```
   KICK_CLIENT_ID=...
   KICK_CLIENT_SECRET=...
   ```

This app requests the `channel:read channel:write streamkey:read` scopes
at connect time — nothing to configure for that on Kick's side, it's
just part of the authorize URL this app sends.

**Kick's chat-reading and live-status features are best-effort.** Kick's
public API doesn't fully document a chat-read endpoint or a live-status
field, so `server/kickAuth.js` connects to the same real-time channel
kick.com's own site uses (a Pusher WebSocket) and checks a few likely
field names for live status. Both log the raw API response to your
server console if something doesn't match, since Kick can change this
without notice.

### Twitch chat bot setup

This app's *working* Twitch integration today is a classic IRC chat bot
(via `tmi.js`), not a full OAuth app — simpler to set up, and all it
needs is a token:

1. The old `twitchapps.com/tmi` generator has been **discontinued** by its
   author (as of 2024/2025). Use
   [twitchtokengenerator.com](https://twitchtokengenerator.com/) instead —
   log in with the Twitch account you want the bot to post as (this can
   be your own account, or a separate bot account), and generate a
   **Bot Chat Token** (not a "Custom Scope Token").
   Note this is a third-party site outside this project's control —
   the same trust trade-off the old tool had. For a setup with no
   external dependency, register your own app at
   [dev.twitch.tv/console](https://dev.twitch.tv/console) instead and
   finish wiring `server/twitchAuth.js` (currently scaffolded but not
   connected to any route).
2. Copy the token it gives you (starts with `oauth:`) into your `.env`:
   ```
   TWITCH_USERNAME=your_bot_account_name
   TWITCH_OAUTH_TOKEN=oauth:xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
   TWITCH_CHANNEL=your_channel_name
   ```

There's also a `server/twitchAuth.js` module scaffolding a proper OAuth
flow for Twitch (matching the YouTube/Kick pattern) — it's currently
**not wired up to any routes or UI**, so don't expect a "Connect Twitch"
button yet. If you want to finish that integration: register an app at
the [Twitch Developer Console](https://dev.twitch.tv/console) (requires
2FA enabled on your Twitch account first), and note that module still
needs a `state` param added for multi-user safety and a call to Twitch's
`/validate` endpoint before it's production-ready — see that file's
comments.

### Session secret

Whether or not you set up any of the above, set this to something random
before running this for real:
```
SESSION_SECRET=...
```
Generate one with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Leaving it as the placeholder means anyone reading the source could
forge login session cookies.

---

## Building a desktop installer

```bash
npm install
npm run dist
```

This produces an installer under `dist/` (`.exe` on Windows, `.dmg` on
Mac, `.AppImage` on Linux — whichever OS you run the build on). Ship that
file to whoever's going to use this; they just double-click to install.
No Node, no terminal, no ffmpeg install on their end (bundled via
`ffmpeg-static`).

**One thing to sort out before distributing to others:** the OAuth
Client ID/Secret and `SESSION_SECRET` currently come from a `.env` file.
For a packaged installer, either bake safe defaults into the app before
building, or add a first-run settings screen where the person pastes
their own — a `.env` file sitting next to a distributed `.exe` is easy to
lose track of.

## Project structure

```
server/         Express app, auth, multistream relay, OAuth modules
public/login/   Login + signup page
public/dashboard/  Main dashboard UI
public/overlay/    OBS Browser Source pages (alerts + goal bar)
electron/       Desktop app wrapper
```

## Security notes for anyone forking/hosting this

- Never commit your real `.env` — it's already in `.gitignore`.
- Never commit `data.json` — it holds password hashes, OAuth access/
  refresh tokens, RTMP stream keys, and overlay tokens for every account
  on the install. Also already gitignored, but worth knowing *why*.
- Rotate any credential that was ever exposed in a screenshot, commit, or
  shared `.env` file — treat exposure as compromise, not just a
  formatting slip.
