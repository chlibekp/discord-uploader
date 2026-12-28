# discord-uploader

A Discord bot: `/upload`, `/gallery`, `/stats`, `/wrapped`, `/info`, `/support` and `/help`. It is **user-installable**, so it works in
any server, DM, or group DM you are in — the bot does not have to be a member there.

Running `/upload` replies privately with a link to a web upload page. You drop in an
image or video, and the bot posts it back into the channel you ran the command in:
images as an embed, videos as an inline player. The posted message carries a **Delete**
button; only the person who uploaded the file can use it, and pressing it removes the
file and deletes the whole message.

`/gallery` replies with another private link, this one showing a full-bleed contact
sheet of everything
you have uploaded, newest first. Each tile shows its size, upload date and remaining
lifetime, and can be opened, have its link copied, or be deleted. It lists only your
own files, never anyone else's.

## Dashboard

Sign in with Discord at `/login` for a dashboard with everything you have uploaded:

- **Files:** filter, sort, a lightbox, keyboard navigation (`/` filter, arrows, `Enter` open, `x` select), and bulk select with shift-click.
- **Uploading:** drop files anywhere, paste an image, or press **Upload**. Files queue one at a time with their own progress, cancel and retry. Dashboard uploads are stored and linked but not posted to Discord.
- **Usage:** storage against your quota, uploads and data per day (7/30/90 days), per-command counts, and hourly rate-limit headroom.

Sign-in uses OAuth2 with the `identify` scope only. The session is an `HttpOnly` cookie backed by Redis for 30 days. The Discord access token is discarded after reading your id, name and avatar.

Deleting needs a credential that outlives the page load, since the gallery session is
spent rendering. The page is therefore issued an action token, good for 15 minutes,
that names one user and nothing more: every delete is still checked against the owner
of the file being removed, and a file belonging to someone else answers 404 rather than
403 so the endpoint cannot be used to probe which ids exist. Deletion is immediate and
permanent, so the button arms on the first click and only deletes on the second.

The pages share one stylesheet and the assets in `public/brand/`. The mascot's palette
is where the interface colours come from, so replacing the sprite means revisiting the
custom properties at the top of `public/upload.css`.

Headings, labels and numbers are set in [Silkscreen](https://github.com/googlefonts/silkscreen),
a bitmap face bundled under the OFL (see `public/brand/SILKSCREEN-OFL.txt`). It is
served from this origin because the pages run under a CSP with `font-src 'self'`, and
it stays crisp only at 8, 12, 16 and 20px, so those are the only sizes used for it.
Filenames and body copy stay in the system sans, which is legible at any length.

## Wrapped

From 20 December to 5 January (UTC, both days included) `/wrapped` shows each user
their year: uploads and rank, data sent, photos and videos, active days and streak,
biggest month, top commands, an upload personality, and a New Year's card. It is one
private embed with an animated image and **Back** / **Next** buttons. **Share** posts the
current card to the channel, where anyone can press **Open mine** to see their own.

Until a user opens it, every command reply carries an alert with a button to it. Outside
those dates `/wrapped` says when it opens next. Nothing has to be switched on: the
season comes from the clock, January shows the year that just ended, and the command
stays registered all year.

- **Data** comes from the per-user daily usage buckets, kept for 400 days so a whole
  calendar year is still there on 5 January. Image and video counts are recorded since
  Wrapped shipped; a one-time backfill at boot covers files that are still stored.
- **Images** are drawn in `src/wrapped/art/` by a 320x200 palette framebuffer and written
  as GIFs, with no native dependencies. The font and mascot are bitmaps in `sprites.ts`;
  run `node scripts/build-wrapped-sprites.mjs` after replacing either asset. After
  changing the artwork, bump `ART_VERSION` in `src/wrapped/snapshot.ts`, or Discord keeps
  serving its cached copies.
- **Links** are `/wrapped/{id}/{card}.gif`, where the id is a keyed hash naming a frozen
  copy of the numbers. Anyone with the link can see that card, as with uploaded files.

Runs as a single Railway service with a Redis plugin and a mounted volume.

## How it works

```
Discord ──POST /interactions──► service ──create session──► Redis
   ▲                              │
   │  ephemeral reply + link      ▼
 you ───────────────────► GET /u/:sid   (upload page)
                                  │  POST /u/:sid/file  (streamed to /data)
                                  ▼
                          followup webhook ──► public message in channel
```

Each command mints a single-use session with a 128-bit random id. The link is
ephemeral, works once, and expires in 14 minutes. A session records which command
opened it, so an upload link cannot be spent on the gallery route or the reverse.

The gallery renders in full on the first request and spends its session doing it, so a
reload finds a dead link. Run `/gallery` again for a fresh one.

### The 14-minute limit

A user-installed command can run where the bot is not a member, so it cannot post to
the channel directly — the only channel-posting capability is the interaction followup
webhook, and its token dies **15 minutes** after the command. Sessions therefore live
14 minutes. If an upload finishes after that, the file is still stored and the page
shows you the permanent link; only the Discord message is skipped.

### Videos

Discord will not render a video from an arbitrary URL inside a custom embed. So a video
upload posts a bare link to `/v/:id`, an HTML page carrying `og:video` and
`twitter:player` tags, and Discord's own unfurl turns that into an inline player. The
page needs explicit width and height, which the browser measures from the file before
upload — no ffmpeg on the server.

## Setup

### 1. Discord application

In the [Developer Portal](https://discord.com/developers/applications):

1. Create an application. Copy the **Application ID** and **Public Key** from
   _General Information_.
2. Under _Bot_, copy the **token**. It is only used to register the command.
3. Under _Installation_, enable both **User Install** and **Guild Install**.
4. Under _General Information_, set **Interactions Endpoint URL** to
   `https://<your-domain>/interactions`. Discord verifies it with a signed PING, so
   deploy first, then save this.
5. Under _OAuth2_, copy the **Client Secret** into `DISCORD_CLIENT_SECRET` and add
   `https://<your-domain>/auth/callback` as a **Redirect**. Without the secret the bot
   works as before and the dashboard says sign-in is not configured.

Command registration happens **inside the service**: on every boot it does a
`PUT /applications/{id}/commands`, which is a full idempotent replace. There is no
separate registration script to run, and new commands go live with the deploy that adds
them. If Discord refuses, the service keeps retrying for about half an hour. A client that
was already open may need a reload (Ctrl+R) before its command picker lists them.

### 2. Railway

1. Create a project from this repo. The `Dockerfile` and `railway.json` are picked up
   automatically.
2. Add the **Redis** plugin. It provides `REDIS_URL`.
3. Add a **Volume** mounted at `/data`.
4. Generate a public domain and set `PUBLIC_URL` to it — this cannot be inferred, and
   every link the bot posts depends on it.
5. Set the remaining variables from `.env.example`.
6. Confirm the Redis plugin persists to disk: `redis-cli CONFIG GET appendonly` should
   print `yes`. File records live only in Redis; if it ever comes back empty the service
   refuses to delete the files on the volume at boot and logs an error instead.

**Single replica only.** A Railway volume attaches to one instance; a second replica
would have a different disk and 404 on files the first one wrote. `railway.json` pins
`numReplicas: 1`.

## Environment

| Variable                       | Required | Default      | Notes                                                                             |
| ------------------------------ | -------- | ------------ | --------------------------------------------------------------------------------- |
| `DISCORD_APP_ID`               | yes      |              | Application ID                                                                    |
| `DISCORD_PUBLIC_KEY`           | yes      |              | 64 hex chars; verifies interaction signatures                                     |
| `DISCORD_BOT_TOKEN`            | yes      |              | Registration only                                                                 |
| `PUBLIC_URL`                   | yes      |              | No trailing slash                                                                 |
| `REDIS_URL`                    | yes      |              | From the Redis plugin                                                             |
| `DISCORD_CLIENT_SECRET`        | no       |              | Enables dashboard sign-in. Needs the Redirect `{PUBLIC_URL}/auth/callback`        |
| `DATA_DIR`                     | no       | `/data`      | Volume mount path                                                                 |
| `MAX_FILE_BYTES`               | no       | `2147483648` | 2 GB per file                                                                     |
| `MAX_TOTAL_BYTES`              | no       | `4831838208` | 4.5 GB, ~10% under a 5 GB volume                                                  |
| `MAX_USER_BYTES`               | no       | `2147483648` | 2 GB cap on one uploader's live files                                             |
| `RATE_LIMIT_SESSIONS_PER_HOUR` | no       | `150`        | Max `/upload` + `/gallery` links one user may mint per rolling hour. `0` disables |
| `RATE_LIMIT_UPLOADS_PER_HOUR`  | no       | `30`         | Max files one user may upload per rolling hour. `0` disables                      |
| `ADMIN_USER_IDS`               | no       | operator id  | Comma-separated Discord user ids allowed to run `/admin`                          |
| `ADMIN_GUILD_ID`               | no       |              | Guild `/admin` is registered to. Unset means `/admin` is never registered         |
| `PORT`                         | no       | `3000`       | Set by Railway                                                                    |

### Admin dashboard

`/admin` is an operator-only dashboard: an ephemeral embed with buttons for four panels
— users (paged, heaviest first), storage (totals, top users, largest files), commands
(usage breakdown), and system (the `/info` infrastructure report). Every button press
re-reads the data, so the panels are never stale.

Discord has no per-user command visibility, so `/admin` is registered to a single guild
(`ADMIN_GUILD_ID`) to keep it out of everyone else's command picker, and the handler
checks the invoking user id against `ADMIN_USER_IDS` on both the command and every
button. The guild scope is convenience; the id check is the access control.

## Storage and eviction

Files live at `/data/{fileId}/{name}.{ext}`, one directory each. Redis holds the
metadata, a `files:lru` sorted set scored by last access, and a `user:{id}:files` set
per uploader that backs `/gallery`. The per-user sets are derived data and are rebuilt
from the file records at boot, so files stored before the gallery existed still show up.

After each upload, a sweep deletes least-recently-accessed files until total usage fits
`MAX_TOTAL_BYTES`. Files younger than 60 seconds are never evicted — otherwise an
upload larger than the remaining headroom would delete itself and hand you a dead link.
At boot, Redis and the volume are reconciled and the byte counter recomputed.

Each uploader also has a `MAX_USER_BYTES` quota (2 GB). When a new upload would push
them over it, their own oldest files are evicted first to make room — other people's
files are never touched. A single file larger than the quota is rejected outright.

`/upload` takes an optional `ttl` (1h / 24h / 7d / 30d / forever, default 30d). Files
with a finite lifetime sit in a `files:expiry` sorted set and are reaped lazily — on
boot, on the next upload, and when a `/gallery` link is opened.

`/stats` reports the caller's file count, bytes used against the quota, oldest and
newest upload, and the next scheduled auto-delete.

### Abuse guards

Two fixed-window counters, keyed by Discord user id and reset on the hour, live in
Redis alongside everything else. `RATE_LIMIT_SESSIONS_PER_HOUR` caps how many
`/upload` and `/gallery` links one person can mint; `RATE_LIMIT_UPLOADS_PER_HOUR` caps
how many files they can actually upload. Discord commands over the session limit get
an ephemeral reply naming the reset time instead of a link; `POST /u/:sid/file` over
the upload limit answers `429` with the same plain-language reset time and never
claims the session, so the link stays usable once the window turns over. Either limit
is `0` to disable it.

Set `MAX_TOTAL_BYTES` below your actual volume size. Going over the cap with nothing
evictable is logged and otherwise ignored; the disk filling up is not.

## Accepted files

PNG, JPEG, GIF, WebP, AVIF, MP4, WebM, and QuickTime. The type is decided by the
file's leading bytes, and the stored extension comes from that — never from the
uploaded filename. A `.png` containing HTML is rejected, so nothing can be uploaded and
then served as script from this origin.

## Routes

| Route                   | Purpose                                   |
| ----------------------- | ----------------------------------------- |
| `POST /interactions`    | Discord webhook                           |
| `GET /u/:sid`           | Upload page                               |
| `GET /g/:gid`           | Gallery page, scoped to the invoker       |
| `DELETE /api/files/:id` | Deletes one of your own uploads           |
| `GET /assets/*`         | Stylesheet, scripts and the mascot sprite |
| `POST /u/:sid/file`     | Streaming upload                          |
| `GET /f/:id/:name`      | Serves the file, with Range support       |
| `GET /v/:id`            | OG player page for videos                 |
| `GET /healthz`          | Railway healthcheck                       |
| `GET /api/stats`        | Public usage counters                     |
| `GET /metrics`          | Prometheus scrape target                  |

### Public usage API

`GET /api/stats` needs no auth and sends `Access-Control-Allow-Origin: *`. It exposes
aggregates only — never user ids or file data:

```json
{
  "commands": 1284,
  "activeUsers": 213,
  "byCommand": { "upload": 902, "gallery": 240, "stats": 142 },
  "generatedAt": "2026-09-04T12:00:00.000Z"
}
```

`commands` is every slash command the bot has run; `activeUsers` counts the distinct
users who have run at least one. Both are lifetime totals held in Redis, and `/info`
reports the same two figures.

### Prometheus metrics

`GET /metrics` needs no auth and emits the same aggregates as `/api/stats` in the
text exposition format, plus a few process gauges:

```
discord_uploader_commands_total 1284
discord_uploader_command_invocations_total{command="upload"} 902
discord_uploader_active_users 213
discord_uploader_stored_bytes 3221225472
discord_uploader_stored_files 418
discord_uploader_process_resident_memory_bytes 74891264
discord_uploader_process_uptime_seconds 90312
```

Every value is read straight from Redis or `process` on scrape — no user ids, no
file data. Point a scrape job at it with a short interval.

## Development

```sh
pnpm install
cp .env.example .env      # fill it in; point PUBLIC_URL at a tunnel
pnpm dev
pnpm test
pnpm typecheck
```

Discord must reach `/interactions` over HTTPS, so local work needs a tunnel
(`cloudflared tunnel --url http://localhost:3000` or similar) with `PUBLIC_URL` set to
the tunnel's address.

Tests run against `ioredis-mock` and a temporary data directory, and drive the app
through `app.fetch()` with Discord calls stubbed. No network or Redis needed.

`pnpm dev` rebuilds the Astro pages on change (no hot reload), and `pnpm test:e2e` runs
the Playwright suite against an in-memory Redis.

## Design

Full design notes: [`docs/superpowers/specs/2026-09-02-discord-uploader-design.md`](docs/superpowers/specs/2026-09-02-discord-uploader-design.md).

## License

[PolyForm Noncommercial License 1.0.0](LICENSE.md). Use, modification, and
redistribution are permitted for any noncommercial purpose. Commercial use
requires a separate license from the copyright holder.
