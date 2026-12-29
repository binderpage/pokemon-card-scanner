# Changelog

All notable changes to **Pokemon Card Scanner** will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [0.1.5] - 2026-12-28

### Added
- **Local Michi Method Full-Page Detection**: Automatically detect `4×3` vs `3×3` binder grids and merged artwork blocks locally (`michi-page-detect`), enforcing `1×1` card matching on standard slots.
- **Reverse Image Search for Merged Slots**: Launch Google Images visual search directly from merged Michi slots using clipboard/file-input injection to locate original high-resolution artwork, then paste (`Cmd/Ctrl+V`) directly back into hovered or highlighted slots.
- **One-Click Random-Title Draft Creation**: Create a new Template draft with a generated title directly from the Side Panel.

### Changed
- **Automatic `< 1 MB` Image Upload Compression**: Compress custom slot images client-side to `< 1 MB` WebP before upload.
- Refined direct paste handling in `TemplateGridEditor` and updated README and Chrome Web Store assets.

## [0.1.4] - 2026-12-24

### Added
- **Full Binder Page Scanning (`Page`)**: Click any full binder page image on a webpage (or drag to crop), align the grid overlay with persistent margin/gap sliders (`Margin X/Y`, `Gap X/Y`), and batch-identify every card locally across supported languages.
- **Batch Save for Both Binder & Template**: Save full-page scan results directly to the active Binder (`Add to Binder (N)`) or Template draft (`Fill Template (N)`), using the target's `cols×rows` layout.
- **Logged-Out & Empty-State Page Scan**: Allow scanning and previewing full binder pages even when signed out or before selecting a draft; saving requires signing in and choosing an unlocked Binder or Template draft.

### Changed
- **Unified Signed-In Workbench**: Restricted the dashed **Scan any Pokémon card** onboarding card to the logged-out state only. Signed-in **Binder** and **Template** views now share a consistent top `Save to` target selector with both **Scan Card** and **Page** actions available (including in the Template empty state).
- **Static Page Scan Results**: Removed click-to-cycle candidate switching after page recognition, showing a concise matched-count summary, hover tooltips (name, number, confidence), and an **Adjust grid** action.

## [0.1.3] - 2026-12-20

### Added
- **In-panel Template Grid Editor**: View and edit your selected Template draft directly inside the Side Panel with true `8:11` slot proportions.
- **Direct Slot Scanning & 0 ms Optimistic Placement**: Click any empty slot to scan directly into it, or press `Alt+Shift+A` / `Enter` to auto-fill the next empty slot immediately with a serialized background sync queue, one-click alternate match hot-swap, and **Undo**.
- **Drag-to-Swap & Pro Slot Merging**: Drag slots to swap positions (preserving merged block geometry), drag the corner handle to merge/unmerge blocks (Pro), and rescan/replace or clear any slot on hover.
- **Custom Slot Image Upload, Drag-and-Drop, Hover Paste & Lossless Re-crop (Pro)**: Upload PNG/JPEG/WebP images via slot button, drag-and-drop onto any slot, or hover + paste (`Cmd/Ctrl+V`), with an interactive pan/zoom/reset crop dialog locked to the slot's exact aspect ratio.
- **Interactive 6×6 Grid Size Picker**: Visual matrix grid selector (`2×2` up to `6×6`) matching BinderPage when creating new Binders or Templates.

### Changed
- Changed the default scan keyboard shortcut from `Alt+Shift+P` to `Alt+Shift+A` (`⌥⇧A` on macOS).
- Removed the redundant icon before the Template `Scan` button and replaced raw Unicode shortcut characters with aligned OS-aware SVG modifier icons + `font-mono` key labels (`ShortcutKeycaps`).
- Optimized `place_card` sync to avoid redundant full-grid re-hydration and added per-slot rollback on write failure.
- Updated `README.md` and Chrome Web Store screenshots to reflect the latest Template Grid Editor and `Alt+Shift+A` shortcut.

## [0.1.2] - 2026-12-15

### Added
- Automatically attach the active tab's URL as `sourceUrl` when creating a new Template draft from the Side Panel.
- Added shadcn `Kbd` / `KbdGroup` keycaps with OS-aware shortcut icons (macOS modifier icons vs. Windows/Linux key labels) synced with Chrome's configured shortcut.
- Added local account cache (stale-while-revalidate) so reopening the Side Panel displays your session, Binders, and Templates immediately while refreshing silently in the background.
- Added loading feedback (`Signing in…` / `Waiting for sign-in…`) when opening the BinderPage sign-in popup.

### Changed
- Decoupled selecting or creating a Binder / Template from adding cards—creating a new Binder or Template now creates an empty target without accidentally carrying over the previously scanned card.
- Removed the redundant Enter icon from the **Add & Scan Next** button while keeping the `Enter` keyboard shortcut active.

### Fixed
- Fixed race conditions when pressing `ESC` immediately after clicking **Scan Card** by adding scan generation tokens, capture-phase `Escape` handling, and an `executeScript` overlay teardown fallback.

## [0.1.1] - 2026-12-15

### Added
- **Add & Scan Next** primary action (with `Enter` shortcut) to save a recognized card to the selected Binder or Template and immediately launch the next scan, alongside a standalone **Add** button.

### Fixed
- Fixed `Alt+Shift+P` (`⌥+⇧+P` on Mac) failing to open the Chrome Side Panel by invoking `chrome.sidePanel.open()` synchronously within the user gesture stack and listening inside the Side Panel.
- Fixed pressing `ESC` after clicking **Scan Card** not dismissing the webpage crop overlay when keyboard focus remains in the Side Panel.
- Eliminated brief loading flickers after adding a card by updating binder/template card counts optimistically and refreshing account data silently.

## [0.1.0] - 2026-12-12

### Added
- Identify Pokémon TCG cards on any webpage by clicking a card or dragging a crop box in the Chrome Side Panel.
- 100% local on-device visual fingerprint matching (~7 ms) with IndexedDB caching and zero image uploads.
- Multi-language card recognition supporting English (`EN`), Japanese (`JA`), French (`FR`), and Korean (`KO`).
- Fast triggers via Chrome toolbar icon, keyboard shortcut `Alt+Shift+P` (`⌥+⇧+P` on Mac), and right-click context menu.
- Ranked top-5 alternate matches, card number and rarity badges, and one-click copyable card ID.
- Optional BinderPage sync to save recognized cards directly into your Binders or Templates (`2×2` to `6×6`).
