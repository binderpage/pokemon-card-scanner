# @binderpage/core

Zero-dependency shared core utilities for [BinderPage](https://binderpage.com) and the [Pokemon Card Scanner](https://github.com/binderpage/pokemon-card-scanner) Chrome extension.

## Modules

- **`@binderpage/core/crop-geometry`** — Percentage crop area sanitization (`sanitizeCropArea`, `sanitizePersistedItemCrop`), CSS style rendering (`getCroppedImageStyle`, `getCroppedImageInlineCss`), Canvas drawing (`getCanvasCropSourceRect`, `drawSlotImageToCanvas`), and R2 original key extraction.
- **`@binderpage/core/grid-layout`** — `8:11` card aspect ratio, page/slot metrics (`pageCellMetrics`, `pageAspectRatio`, `slotAspectRatio`), and drag-to-swap layout math (`swapLayout`).
- **`@binderpage/core/locales`** — Supported TCG locales (`CARD_LOCALES`, `CARD_LOCALE_META`) and binder grid specs (`2×2`–`6×6`, `TEMPLATE_GRID_OPTIONS`, `isValidGridSize`).
- **`@binderpage/core/card-fingerprint`** — 160-dim Y/Cb/Cr visual fingerprint extraction, Int8 quantization, compact dictionary encoding/decoding, and cosine similarity matching.
- **`@binderpage/core/image-upload`** — File type/size validation and client-side `< 1 MB` WebP/JPEG compression helpers.

## Install

```bash
pnpm add @binderpage/core
```
