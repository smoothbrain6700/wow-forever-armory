# WoW Forever Armory & Upgrades

Multi-user armory for WoW Forever. Mike administers the app. Friends sign in with invite keys. Each person has a private space with characters, gear snapshots, and upgrade lists.

## Local setup

```bash
npm ci
cp .env.example .env
```

Set `ADMIN_ACCESS_KEY` in the environment to a value of at least 32 characters. Do not commit that value.

```bash
npm run build
npm start
```

The server listens on `PORT` (default 8787) and serves the API and the built frontend from one origin. Local development without `DATABASE_URL` uses PGlite in `.pglite/`. Set `WFA_ALLOW_PGLITE=1` if you start a production build locally without Postgres.

Fixture mode (`WFA_FIXTURE_MODE=1`) blocks outbound armory and item requests and serves committed snapshots and item files.

## Environment variables

- `ADMIN_ACCESS_KEY` — admin bootstrap secret, at least 32 characters
- `DATABASE_URL` — Postgres connection string. Required in production
- `DATABASE_URL_UNPOOLED` — optional direct connection used by migrations
- `BLIZZARD_CLIENT_ID` / `BLIZZARD_CLIENT_SECRET` — optional. When unset, character lookup uses the public armory page
- `PORT` — HTTP port
- `WFA_FIXTURE_MODE` — `1` blocks external network access
- `WFA_DATA_ENV` — Wowhead data environment, default `16` (Forever)

## Deployment

The app declares Postgres in `cursor-app.json`. The host sets `DATABASE_URL`. `npm run build` builds the frontend, bundles the server, and applies `migrations/*.sql`. `npm start` runs `dist-server/index.js`.

Production refuses to start without `DATABASE_URL`.

## Sign-in rate limit

Failed access-key redemptions are limited to 10 per client and 100 globally in each 15-minute window. Successful logins do not count. A client that has reached either limit receives 429 and `Retry-After` before another key is accepted.

The per-client bucket uses the verified platform identity when one is available. This private app sits behind Grok Bot sign-in. The auth gate injects a signed viewer token in `x-cursor-identity-v2` (or `x-cursor-identity`) and strips or overwrites a client-supplied copy. The server accepts that identity only after `getIdentity` verifies the signature, and only when the viewer is not the local simulated development viewer. The bucket key is the verified `sub`.

When no verified identity is available, the bucket falls back to the socket address. Forwarding headers such as `X-Forwarded-For` and `x-real-ip` are ignored. One client's failures cannot block another client that presents a distinct verified identity, even when both requests share the proxy socket. The global failure limit still applies.

## Admin bootstrap and rotation

1. The host stores `ADMIN_ACCESS_KEY`. The first start creates the admin user, the admin space, and seeds Smooth Pain once.
2. Sign in on the public login screen with that admin key.
3. Open Admin keys, create a labeled friend key, and copy the key or the share link. The secret is shown once.
4. To rotate the admin key, replace `ADMIN_ACCESS_KEY` in the host secret store and restart or redeploy. The old admin key and admin sessions stop working. Admin data stays in place.
5. Friend keys are revoked or regenerated from Admin keys. Regenerating a revoked key restores that friend's space.

The same admin key on restart does not reseed or overwrite edits. Deleting Smooth Pain does not recreate the character.

## Backups and export

Settings includes Export character and Export space. Exports contain gear, upgrades, and settings. They do not contain access keys, sessions, or host secrets. Re-import a character export from Settings after previewing it.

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
