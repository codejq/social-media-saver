# Social Media Saver

A Chrome extension that captures social media posts and either saves them locally or publishes them to your own blog or site. When you browse Facebook, Twitter/X, LinkedIn, or Instagram, a Save button appears on each post. One click captures the text, images, author info, and metadata. The content is stored in your browser's local IndexedDB and, if you have configured a publishing destination, automatically queued for posting to Ownbook, WordPress, Drupal, a Micropub endpoint, or any custom webhook. You can browse, search, and export your saved content at any time from the extension's built-in viewer.

## Why this extension exists

Social media algorithms decide which posts you see and which disappear. Good content gets buried, important voices get equal or less visibility regardless of quality, and once a post scrolls off the feed it is effectively gone. This extension puts you back in control: every post you want to keep is one click away from being saved permanently on your own device, and optionally republished to a platform you own — your WordPress blog, your Drupal site, your personal Micropub feed, or any endpoint that accepts a webhook. Your content, your terms.

## Supported Platforms

| Platform | Status |
|---|---|
| Facebook (feed + profile timelines) | Supported |
| Twitter / X | Supported |
| LinkedIn | Supported |
| Instagram | Supported |
| TikTok | Planned |
| Reddit | Planned |
| Pinterest | Planned |

## How It Works

1. The extension injects a content script into supported social media pages.
2. The content script detects posts using platform-specific DOM selectors and injects a Save button next to each post's action row.
3. When you click Save, the extractor pulls the post text, images, author details, and engagement metrics out of the DOM.
4. The extracted content is sent to the background service worker via Chrome message passing, which writes it to IndexedDB via Dexie.
5. If a default publishing destination is configured (Ownbook, WordPress, Drupal, Micropub, or a webhook), the post is automatically added to the publish queue. The queue manager retries on failure and updates the post status once it is live.
6. You view everything later through the Saved Content page in the extension options.

## Sending to Ownbook

1. On your Ownbook dashboard, under Ownbook Post Copier, press Make a key and copy it. If Ownbook Post Copier already uses a key, use that same one: making a new key turns the old one off.
2. In this extension's options, open Destinations, press Add Destination and choose Ownbook. Enter your site address and the key, press Test connection, then Save.
3. The first Ownbook destination becomes the default if there is none yet. Otherwise press the star on it: saved posts go to the default destination only.

Posts arrive as drafts unless Publish right away is on. Each one names the author, quotes the text, has up to 10 pictures, and links to the original, which Ownbook shows as an embed where it can. Videos are not copied, only their still picture and the link. The site ignores a post it already has.

## Tech Stack

- **Runtime** — Chrome Extension Manifest V3 (service worker background)
- **Language** — TypeScript (strict)
- **UI** — React 18 (popup + options pages)
- **Styling** — Tailwind CSS
- **Storage** — Dexie.js (IndexedDB wrapper)
- **Build** — Webpack 5
- **HTML Sanitisation** — DOMPurify
- **Markdown conversion** — Turndown

## Project Structure

```
src/
├── background/          # MV3 service worker — message handling, save queue
├── content/
│   ├── extractors/      # Per-platform post detection + content extraction
│   │   ├── base-extractor.ts   # Abstract base: button injection, save flow, ID generation
│   │   ├── facebook.ts         # Facebook-specific selectors and comment filtering
│   │   ├── twitter.ts          # Twitter / X
│   │   ├── instagram.ts        # Instagram
│   │   └── linkedin.ts         # LinkedIn
│   ├── ui/              # Injected button styles (content.css)
│   └── utils/           # Shared content-script helpers
├── lib/
│   ├── storage/         # IndexedDB (Dexie) and chrome.storage wrappers
│   ├── queue/           # Save-queue manager with retry strategy
│   ├── publishers/      # Remote-destination publishers (Ownbook, WordPress, Drupal, Micropub, Webhook)
│   └── utils/           # Crypto, logging, message-passing, validators
├── options/             # Options page (React app)
│   ├── pages/           # Saved Content, Destinations, Platforms, Advanced, About
│   └── components/      # Shared option-page components
├── popup/               # Popup (React app) — status, recent saves, quick nav
├── types/               # Shared TypeScript interfaces
└── assets/              # Extension icons
```

## Getting Started

### Prerequisites

- Node.js 18 or later
- npm 9 or later
- Google Chrome (or a Chromium-based browser)

### Install Dependencies

```bash
cd social-media-saver
npm install
```

### Build

```bash
npm run build
```

The compiled extension is output to `dist/`.

### Load in Chrome

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select the `dist/` folder inside the project.
5. The extension icon appears in the toolbar. Pin it if you like.

### Development (Watch Mode)

```bash
npm run dev
```

Webpack re-bundles on every file change. Reload the extension in `chrome://extensions` after each rebuild to pick up content-script changes. Popup and options pages hot-reload automatically because they run as extension pages.

### Lint & Format

```bash
npm run lint          # check
npm run lint:fix      # auto-fix
npm run format        # prettier
```

## Contributing

Contributions are welcome. Whether it is a new platform extractor, a bug fix, a UI improvement, or documentation — all are appreciated.

### Where to Start

| Area | What to look at |
|---|---|
| New platform support | Copy an existing extractor in `src/content/extractors/`, extend `BaseExtractor`, register it in `extractors/index.ts` |
| Facebook / timeline fixes | `src/content/extractors/facebook.ts` — selectors change frequently; sample HTML files in the repo root help with testing |
| Saved-content viewer | `src/options/pages/SavedContent.tsx` |
| Storage / export | `src/lib/storage/indexeddb.ts` |
| Save queue / retry logic | `src/lib/queue/` |
| Publishing destinations | `src/lib/publishers/` — each file is one destination type; extend `BasePublisher` for a new one |

### Contribution Guidelines

1. **Fork and branch.** Create a feature or fix branch off `main`. Use a short descriptive name, e.g. `fix/facebook-timeline-comments` or `feat/reddit-extractor`.

2. **Keep changes focused.** One logical change per pull request. A bug fix does not need surrounding refactors; a new feature does not need unrelated cleanups.

3. **Follow existing patterns.** New extractors should extend `BaseExtractor` and override only the methods they need. Match the coding style of the file you are editing rather than reformatting it.

4. **Run the checks before pushing.**
   ```bash
   npm run lint
   npm run format
   npm run build     # make sure it compiles cleanly
   ```

5. **Test manually.** Platform DOMs change constantly and automated selectors break. Load the extension in Chrome, visit the relevant platform, and confirm the Save button appears and content is captured correctly. If the repo contains a sample HTML for that platform, use it to verify your selectors in Node with jsdom before submitting.

6. **Document what changed and why.** A clear PR description is more useful than a long commit message. Include the platform, the symptom you observed, and a brief explanation of why your fix works.

7. **No new dependencies without justification.** The bundle is already shipped inside a browser extension. If a small utility can be written in a few lines, prefer that over adding a package.

### Reporting Bugs

Open an issue with:
- The platform and page type (e.g. Facebook main feed, Facebook profile timeline).
- What you expected to happen and what actually happened.
- If possible, the relevant console output from the extension (open DevTools > Extensions > Social Media Saver).

## Publishing to the Chrome Web Store

Every push builds the extension and runs the tests. A push to `main` whose
`public/manifest.json` has a **higher version** than the store is also uploaded, submitted
for review and added to the Releases page (`.github/workflows/release.yml`,
`store/publish.mjs`). It goes live by itself once Google approves it. An older version still
waiting for review is withdrawn and replaced.

No password or key is stored. To set it up once, run `store/setup-publishing.sh` in
[Cloud Shell](https://shell.cloud.google.com) and follow what it prints. Until then the
publish job is skipped. If an upload worked but submitting failed, run the workflow by hand
with **submit_only**. The listing text, its icon, screenshots and privacy answers are
changed in the dashboard.

## License

This project is provided as-is for personal use. See the repository root for the full licence terms.
