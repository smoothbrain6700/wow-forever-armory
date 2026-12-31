# WoW Forever Armory

Static armory for WoW Forever, published on GitHub Pages at `https://smoothbrain6700.github.io/wow-forever-armory/`.

## How it works

The site is a static Vite build. There is no application server, database, or sign-in.

GitHub Actions runs `.github/workflows/scrape-and-deploy.yml` every 4 hours, on demand, and on pushes to `main`. That workflow:

1. Reads `data/characters.json`
2. Scrapes each character from the official Forever armory page
3. Fetches Wowhead Forever tooltip data for equipped and upgrade items
4. Writes `public/data/` and commits changed data back to `main` with `[skip ci]`
5. Builds the site and deploys it to GitHub Pages

The browser loads those JSON files. Stat weights, priority-list edits, settings, and local display names stay in this browser's `localStorage`, per character.

Pages must use **GitHub Actions** as the source: Settings → Pages → Build and deployment → Source → GitHub Actions.

## Add a character

1. Open the site and use **Add character**.
2. Paste a Forever armory URL, for example `https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/smooth-pain`.
3. A non-Blizzard or non-armory URL shows `Invalid armory URL`.
4. A valid URL opens a GitHub issue titled `Add character: <name>` with the armory URL and the `add-character` label.
5. The issue workflow checks the URL again, appends the character to `data/characters.json`, starts the scrape and deploy workflow, then comments and closes the issue.

The repository needs the `add-character` label before those issues can be filed with that label.

## Refresh data

Use **Actions → scrape-and-deploy → Run workflow** on `main`, or wait for the 4-hour schedule. The Refresh button on the site reloads the JSON that is already published.

## Local setup

```bash
npm ci
npm run scrape
npm run build
npx vite preview --base /wow-forever-armory/
```

`npm run scrape` needs network access to the Blizzard armory page and Wowhead. The committed files under `public/data/` are enough to build and open the site without scraping again.

## Tests

```bash
npm test
npm run build
npm run test:e2e
```

Playwright serves the built `dist` folder under `/wow-forever-armory/`.
