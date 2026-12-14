# blink

A privacy-first camera for the web. Take a photo with real-time, face-tracked AR lenses, then send it as an **end-to-end encrypted snap that can be opened exactly once**.

**Live demo: [blink-shifat.vercel.app](https://blink-shifat.vercel.app)** &nbsp;·&nbsp; works best on a phone

![Blink screens: camera with lens picker, compose, share link, receive, timed view, gone](docs/screens.png)

<sub>Camera → compose (caption, view time, expiry) → encrypted share link → recipient opens once → 5-second view → deleted.</sub>

## Features

- **Camera with AR lenses.** Front and back cameras, and 8 lenses: face-tracked overlays (Shades, Crown, Sparkle, Neon) driven by MediaPipe's 478-point face mesh, plus colour grades (Noir, Golden, Vapor). There's a live FPS counter, and you can pick a photo instead if camera access is blocked.
- **End-to-end encryption.** Photos and captions are encrypted on your device with AES-256-GCM before upload. The key lives only in the link's `#fragment`, which browsers never send to servers.
- **View-once delivery.** Opening a snap atomically deletes it from the database. 50 simultaneous opens of the same link yield exactly one success (there's a test for it).
- **Ephemeral by default.** The sender picks a view time (3, 5 or 10 s) and how long the link lasts (1 hour to 7 days). The view ends early if the viewer switches apps, and a daily cron job purges expired ciphertext.

## How it works

```
 Sender's phone                         Server (Vercel + Postgres)               Recipient's phone
 ──────────────                         ──────────────────────────               ─────────────────
 camera → canvas + lenses
 JPEG → AES-256-GCM (random key) ──►  POST /api/snaps  (ciphertext only)
                                       INSERT snaps(id, payload, expires_at)
 link = /s/<id>#k=<key>  ─────────────── shared over any chat app ─────────────►  opens link
                                       GET /api/snaps/<id>  → { available }  ◄──  "Tap to view"
                                       POST /api/snaps/<id>/open             ◄──  tap
                                       DELETE … RETURNING payload  ──────────────►  decrypt locally,
                                                                                    show for N seconds,
                                                                                    wipe from memory
```

### Design decisions

| Decision | Why |
|---|---|
| Key in the URL **fragment** (`#k=…`) | Browsers never send fragments in HTTP requests, so the server, its logs and any proxy only ever see ciphertext. |
| Opening is a **POST**, not a GET | Link previewers in iMessage, Slack and Discord fetch shared URLs with GET. If GET consumed the snap, a preview bot would "open" it before the recipient did. The page itself is safe to fetch and shows only generic text. |
| `DELETE … WHERE id = $1 AND expires_at > now() RETURNING payload` | Find, check expiry, delete and return happen in **one atomic statement**. Postgres row locking guarantees that only one of many racing requests gets the bytes, with no transactions or application locks needed. |
| No user, IP or metadata columns | The `snaps` table holds an id, encrypted bytes and an expiry. There's nothing else to leak. |
| AES-GCM | Authenticated encryption: a wrong key or a tampered byte fails loudly rather than decrypting to garbage. |
| Face detection **decoupled** from rendering | The render loop draws every animation frame using the latest smoothed landmarks. The model runs at most ~30 Hz, and only when the video frame has changed, so a slow detection never stalls the preview. An exponential moving average removes landmark jitter. |
| Canvas capped at 1280 px | Keeps phones smooth and snaps well under Vercel's 4.5 MB request limit. |
| Self-hosted MediaPipe WASM | Copied from `node_modules` at install time, so the runtime version always matches the JS package. |

## Tech stack

Next.js 16 (App Router), React 19, TypeScript, Web Crypto API, MediaPipe Tasks Vision, Canvas 2D, PostgreSQL (`pg`), Vitest, GitHub Actions, Vercel (hosting + cron), Neon (serverless Postgres).

## Project structure

```
app/
  page.tsx                    camera → compose → share flow
  s/[id]/page.tsx             recipient page
  api/snaps/route.ts          POST   upload ciphertext
  api/snaps/[id]/route.ts     GET    is it still available? (never consumes)
  api/snaps/[id]/open/route.ts POST  atomically consume
  api/cron/purge/route.ts     GET    delete expired rows (cron, secret-protected)
components/
  Camera.tsx                  getUserMedia, render loop, lens picker, capture
  Viewer.tsx                  open, decrypt, timed display, wipe
lib/
  crypto.ts                   AES-256-GCM envelope (browser + Node)
  store.ts                    SnapStore interface: Postgres + in-memory
  lenses.ts                   lens definitions, face pose math, smoothing
  faceTracker.ts              lazy MediaPipe loader with GPU→CPU fallback
  rateLimit.ts                sliding-window limiter
db/schema.sql
test/                         crypto, store (incl. concurrency vs real Postgres), API
```

## Run locally

```bash
npm install
npm run dev            # http://localhost:3000, uses an in-memory store
```

The camera needs a secure context. `localhost` counts, but to test on your phone over Wi-Fi you need HTTPS: use `npx next dev --experimental-https`, or deploy.

To use a real database locally:

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/blink npm run db:migrate
DATABASE_URL=postgres://user:pass@localhost:5432/blink npm run dev
```

## Tests

```bash
npm test                                                     # crypto, in-memory store, API routes
TEST_DATABASE_URL=postgres://… npm test                      # also runs the Postgres suite
```

The Postgres suite includes the view-once guarantee: 50 concurrent `consume()` calls over a 20-connection pool must produce exactly one payload. CI runs everything against a Postgres 16 service container.

## Deploy (free)

Everything below is done in the browser on free tiers: no credit card, no CLI.

1. **Import.** On [vercel.com/new](https://vercel.com/new), import this repo. If it isn't listed, click **Adjust GitHub App Permissions** and give Vercel access to it.
2. **Configure.** Before clicking Deploy:
   - Set **Project Name**. It becomes the URL (e.g. `blink-shifat` → `blink-shifat.vercel.app`).
   - Under **Environment Variables**, add `CRON_SECRET` with any long random string. Vercel sends it to the daily purge job; you never need it again.
   - Leave everything else as detected (Next.js) and click **Deploy**.
3. **Add a database.** In the project, go to **Storage → Create Database → Neon**:
   - Region: Washington, D.C. (US East), next to Vercel's default function region.
   - Turn **Managed Better Auth** off (the app has no accounts).
   - Plan: **Free**.
   - When connecting to the project, leave **Connection Name** empty so the variable is named exactly `DATABASE_URL`.
4. **Create the table.** Open the database, then **Query** (or **Open in Neon → SQL Editor**). Uncheck **Read-only**, then run [`db/schema.sql`](db/schema.sql). Vercel's editor runs **one statement at a time**, so run the `CREATE TABLE` and the `CREATE INDEX` separately.
   <br>From a terminal instead: `DATABASE_URL="<copied from Vercel>" npm run db:migrate`.
5. **Redeploy.** Go to **Deployments**, open the **⋯** menu on the latest deployment, and click **Redeploy**. Vercel applies new environment variables only to new deployments, so the first one doesn't know about the database yet.

After that, every push to `main` deploys automatically.

## Limitations and next steps

- **Screenshots can't be prevented on the web.** The viewer discourages saving (canvas instead of `<img>`, no context menu, ends when the app is hidden), but a determined recipient can still screenshot or photograph the screen. Native apps can detect screenshots; browsers can't.
- **Anyone with the full link can open it.** That's the model, as with any capability URL, so share it over a channel you trust.
- Rate limiting is per serverless instance; a shared store (e.g. Redis) would make it global.
- Ideas: video snaps (MediaRecorder), group snaps (wrap one content key per recipient), a PWA install prompt, and native iOS/Android clients using the same API.
