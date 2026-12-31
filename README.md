# WoW Forever Armory & Upgrades

Shared armory for WoW Forever. The app opens on the character list. Anyone who can open the app can view characters, add or refresh a scan, and edit the shared library. Who can open the app is controlled by the host's app visibility.

## Local setup

```bash
npm ci
cp .env.example .env
npm run build
npm start
```

The server listens on `PORT` (default 8787) and serves the API and the built frontend from one origin. Local development without `DATABASE_URL` uses PGlite in `.pglite/`. Set `WFA_ALLOW_PGLITE=1` if you start a production build locally without Postgres.

Fixture mode (`WFA_FIXTURE_MODE=1`) blocks outbound armory and item requests and serves committed snapshots and item files.

## Environment variables

- `DATABASE_URL` — Postgres connection string. Required in production
- `DATABASE_URL_UNPOOLED` — optional direct connection used by migrations
- `BLIZZARD_CLIENT_ID` / `BLIZZARD_CLIENT_SECRET` — optional. When unset, character lookup uses the public armory page
- `PORT` — HTTP port
- `WFA_FIXTURE_MODE` — `1` blocks external network access
- `WFA_DATA_ENV` — Wowhead data environment, default `16` (Forever)

## Deployment

The app declares Postgres in `cursor-app.json`. The host sets `DATABASE_URL`. `npm run build` builds the frontend, bundles the server, and applies `migrations/*.sql`. `npm start` runs `dist-server/index.js`. The published host serves the frontend as static files and sends `/api` requests to `api/[...path].ts`, which starts the same server and applies migrations before answering.

Production refuses to start without `DATABASE_URL`.

On first start the server seeds Smooth Pain once. Later starts keep existing characters and settings. Characters from earlier per-person spaces are moved into the shared library.

## Characters

The top dropdown lists every scanned or added character, with Smooth Pain first. Picking a character shows the paperdoll, stats, and upgrades. The last picked character is remembered on the device and kept in the URL as `#/c/<id>`, so a link opens that character.

Add a character from a name or armory URL, refresh a saved character, or import gear from Settings. A new scan appears in the dropdown.

Stat weights stay per character. Other settings are shared.

## Write rate limit

Writes are limited to 30 requests per client in each 15-minute window, with a separate global cap of 600 writes in the same window. A client that has reached either limit receives 429 and `Retry-After`. The limited writes are lookup, add, refresh, rename, delete, import, gear and upgrade edits, settings changes, catalog replacement, and shared item refresh. An automatic refresh when a character is opened counts toward the global cap and not toward that client's 30.

The per-client bucket uses the verified platform identity when one is available. The server accepts that identity only after `getIdentity` verifies the signature, and only when the viewer is not the local simulated development viewer. The bucket key is the verified `sub`.

When no verified identity is available, the server sets an HttpOnly `wfa-client` cookie and keys the limit on that cookie. One visitor cannot use up another visitor's allowance. Forwarding headers such as `X-Forwarded-For` and `x-real-ip` are ignored.

## Backups and export

Settings includes Export character and Export all. Exports contain gear, upgrades, and settings. Re-import a character export from Settings after previewing it.

## Adding items, profiles, and adapters

- Add a seed upgrade by editing `data/seed/smooth-pain/priority.json` and ensuring the item JSON exists under `data/items/`. In the running app, add the item from the upgrade list editor.
- Swap seed gear in `data/seed/smooth-pain/gear.json` or through Import.
- Add a class or spec by adding entries to `data/classes.json` and `data/stat-profiles.json`.
- Add a dungeon or drop in `data/catalog/`.
- Add a setting by adding one entry to `src/shared/settings/schema.ts`. The settings screen renders the schema.
- Add a character source by implementing `CharacterSource` and registering it in `src/server/compose.ts`.

`npm run fetch:items` refreshes the committed Forever item cache. `npm run validate:data` writes `data/validation-report.md`.

## Checks

```bash
npm run typecheck
npm run lint
npm run check:deps
npm run validate:data
npm test
npm run build
npm run test:e2e
```
