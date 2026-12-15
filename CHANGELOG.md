# Changelog

All notable changes to **Pokemon Card Scanner** will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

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
