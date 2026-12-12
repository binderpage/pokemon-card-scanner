<div align="center">

<img src="public/logo.svg" alt="Pokemon Card Scanner Logo" width="76" />

<h1>Pokemon Card Scanner</h1>

<p>
  <strong>Identify Pokémon TCG cards on any webpage by clicking or dragging — 100% local in ~7 ms.</strong>
</p>

<p>
  <a href="https://binderpage.com/tools/pokemon-card-scanner">
    <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-2563EB?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3" />
  </a>
  <img src="https://img.shields.io/badge/Languages-EN%20%C2%B7%20JA%20%C2%B7%20FR%20%C2%B7%20KO-0F172A?style=flat-square" alt="Languages EN JA FR KO" />
  <img src="https://img.shields.io/badge/Privacy-100%25%20On--Device-16A34A?style=flat-square" alt="100% On-Device" />
  <img src="https://img.shields.io/badge/Built%20with-WXT%20%2B%20React-6366F1?style=flat-square" alt="Built with WXT and React" />
</p>

<p>
  <a href="https://binderpage.com/tools/pokemon-card-scanner"><strong>Homepage</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://binderpage.com/tools/card-identifier">Web Version</a>
  &nbsp;&middot;&nbsp;
  <a href="https://binderpage.com">BinderPage</a>
  &nbsp;&middot;&nbsp;
  <a href="https://github.com/binderpage/pokemon-card-scanner/issues">Report Issue</a>
</p>

<br />

<img src="store-assets/marquee-promo-1400x560.png" alt="Pokemon Card Scanner — Click or drag to identify Pokémon TCG cards on any webpage" width="100%" />

</div>

---

## Highlights

- **Scan on any webpage** — Click a card or drag a crop box around a single slot in a 3×3 binder photo on Reddit, eBay, Mercari, X, forums, or deck guides.
- **~7 ms local recognition** — Runs 100% inside your browser using a compact visual fingerprint index cached in IndexedDB. **No screenshots or browsing history are ever uploaded.**
- **4 TCG languages** — Switch seamlessly between **English (`EN`)**, **Japanese (`JA`)**, **French (`FR`)**, and **Korean (`KO`)** right inside the Chrome Side Panel.
- **Three fast triggers** — Use the toolbar icon, press **`Alt+Shift+P`**, or right-click any page and choose **Identify Pokémon Card**.
- **Optional BinderPage sync** — Sign in with your [BinderPage](https://binderpage.com) account to save recognized cards straight into your Binders or Templates (`2×2` up to `6×6`).

## Screenshots

<p align="center">
  <img src="store-assets/screenshot-1-1280x800.png" alt="Identify Any Pokémon Card on Any Webpage" width="100%" />
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="store-assets/screenshot-2-1280x800.png" alt="4 Languages and 7 ms Local Recognition" width="100%" />
      <br />
      <sub><strong>4 Languages · 7 ms Local Recognition</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="store-assets/screenshot-3-1280x800.png" alt="Save Scanned Cards Straight to BinderPage" width="100%" />
      <br />
      <sub><strong>One-Click Sync to BinderPage</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="store-assets/screenshot-4-1280x800.png" alt="Scan Anywhere with Alt+Shift+P" width="100%" />
      <br />
      <sub><strong>Alt+Shift+P Shortcut &amp; Right-Click Menu</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="store-assets/screenshot-5-1280x800.png" alt="Verify Exact Prints and Copy Card IDs" width="100%" />
      <br />
      <sub><strong>Top 5 Visual Matches &amp; Copyable Card IDs</strong></sub>
    </td>
  </tr>
</table>

## Privacy & Permissions

Every scan happens locally in memory against a cached card fingerprint index. Nothing runs in the background on pages you browse.

| Permission | Purpose |
| :--- | :--- |
| `activeTab` & `scripting` | Injects the click/drag selection overlay on the active tab only when you trigger a scan, and crops the selected region locally. |
| `sidePanel` | Displays match results, alternate candidates, and optional BinderPage save controls alongside the webpage. |
| `contextMenus` | Adds the **Identify Pokémon Card** item to your browser right-click menu. |
| `storage` | Stores your preferred language and caches lightweight extension state locally. |

## Development

### Prerequisites

- Node.js 20+
- [pnpm](https://pnpm.io/)

### Run locally

```bash
pnpm install
pnpm dev
```

WXT will launch a Chrome instance with the extension preloaded and hot-reload enabled.

### Build & package

```bash
# Type check
pnpm typecheck

# Production build (.output/chrome-mv3)
pnpm build

# Package zip for Chrome Web Store
pnpm zip
```

To load the production build manually in Chrome:

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3`.

## Tech Stack

- **Framework**: [WXT](https://wxt.dev/) (Manifest V3)
- **UI**: React 19, TypeScript, Tailwind CSS v4, Base UI, Tabler Icons
- **Matching Engine**: On-device Y/Cb/Cr visual fingerprint matching + IndexedDB index cache

---

<div align="center">
  <sub>Built by <a href="https://binderpage.com">BinderPage</a> &middot; <a href="https://binderpage.com/tools/pokemon-card-scanner">Download &amp; Docs</a></sub>
</div>
