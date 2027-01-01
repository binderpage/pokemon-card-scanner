# @binderpage/core

**Zero-dependency TypeScript core engine powering [BinderPage](https://binderpage.com) and the [Pokemon Card Scanner](https://binderpage.com/tools/pokemon-card-scanner) Chrome extension.**

Provides shared, framework-agnostic primitives for Pokémon TCG binder layout geometry (`8:11` card proportions, `2×2`–`6×6` grids), non-destructive percentage image cropping (CSS & Canvas), 160-dim Y/Cb/Cr visual card fingerprinting, and client-side image compression.

<p>
  <a href="https://binderpage.com"><strong>BinderPage Website</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://binderpage.com/tools/pokemon-card-scanner">Chrome Extension</a>
  &nbsp;&middot;&nbsp;
  <a href="https://binderpage.com/tools/card-identifier">Web Card Identifier</a>
  &nbsp;&middot;&nbsp;
  <a href="https://github.com/binderpage/pokemon-card-scanner/issues">Issues</a>
</p>

## Where It Is Used

- **[BinderPage](https://binderpage.com)** — Online Pokémon TCG binder planner, visual collection organizer, and community binder templates. Uses `@binderpage/core` for grid geometry, drag-to-swap layout math, non-destructive slot image cropping (DOM preview + PNG/PDF export), and visual card recognition.
- **[Pokemon Card Scanner (Chrome Extension)](https://binderpage.com/tools/pokemon-card-scanner)** — Manifest V3 browser extension for identifying Pokémon TCG cards on any webpage in ~7 ms and editing BinderPage template grids right inside Chrome's Side Panel.
- **[Web Card Identifier](https://binderpage.com/tools/card-identifier)** — 100% on-device visual card matching across English (`en`), Japanese (`ja`), French (`fr`), Korean (`ko`), and Chinese (`zh`) sets.

## Installation

```bash
pnpm add @binderpage/core
# or
npm install @binderpage/core
# or
yarn add @binderpage/core
```

- **Zero runtime dependencies** (`sideEffects: false`, tree-shakeable ESM)
- **Full TypeScript types** with subpath exports for minimal bundle size
- **Runtime agnostic** — works in browsers, Chrome Extensions, Node.js, and Cloudflare Workers

## Modules & Usage

You can import from the root entry `@binderpage/core` or directly from individual subpath exports:

| Subpath | Purpose |
| :--- | :--- |
| `@binderpage/core/crop-geometry` | Non-destructive percentage crop validation, CSS positioning, and Canvas slot rendering |
| `@binderpage/core/grid-layout` | `8:11` binder page/slot metrics and multi-cell drag-to-swap layout math |
| `@binderpage/core/card-fingerprint` | 160-dim Y/Cb/Cr visual card fingerprinting, Int8 quantization, and cosine search |
| `@binderpage/core/locales` | Supported TCG locales (`en`, `ja`, `fr`, `ko`, `zh`) and `2×2`–`6×6` grid specs |
| `@binderpage/core/image-upload` | File validation and `< 1 MB` client-side WebP/JPEG compression |

### 1. Non-Destructive Crop Geometry (`@binderpage/core/crop-geometry`)

Store only the original image + a percentage crop box (`CropAreaPercent`), and render identical crops across CSS previews, print HTML, and Canvas exports without uploading duplicate cropped images:

```ts
import {
  getItemCropArea,
  getCroppedImageStyle,
  drawSlotImageToCanvas,
  sanitizePersistedItemCrop,
  type ItemCrop,
} from '@binderpage/core/crop-geometry';

const crop: ItemCrop = {
  source: 'template-covers/originals/cover-01.webp',
  x: 0,
  y: 0,
  zoom: 1.4,
  area: { x: 10, y: 15, width: 60, height: 70 },
};

// Render in React / DOM (parent container: position: relative; overflow: hidden)
const area = getItemCropArea(crop);
const imgStyle = area ? getCroppedImageStyle(area) : undefined;

// Render identically on HTML5 Canvas (e.g. PNG export / thumbnail generation)
drawSlotImageToCanvas(ctx, imgElement, { crop, isCustom: true }, dx, dy, dw, dh);

// Validate before saving to database
const safeCrop = sanitizePersistedItemCrop(crop);
```

### 2. Binder Grid Layout Math (`@binderpage/core/grid-layout`)

Compute exact `8:11` card slot dimensions, page aspect ratios, and collision-safe drag-to-swap positions (supporting merged `w×h` slots):

```ts
import {
  pageCellMetrics,
  pageAspectRatio,
  slotAspectRatio,
  swapLayout,
  type GridLayoutSpec,
  type GridRect,
} from '@binderpage/core/grid-layout';

const layout: GridLayoutSpec = { cols: 3, rows: 3 };

const aspect = pageAspectRatio(layout); // exact page width / height
const mergedSlotRatio = slotAspectRatio(layout, 2, 2); // 2×2 merged slot ratio
const metrics = pageCellMetrics(layout, 900); // { insetX, insetY, gap, cellW, cellH }

const nextRects: GridRect[] | null = swapLayout(
  currentRects,
  draggedId,
  targetX,
  targetY,
  layout
);
```

### 3. Visual Card Fingerprinting (`@binderpage/core/card-fingerprint`)

Extract a 160-dim luminance/chrominance (`Y` 8×8 + `Cb/Cr` 6×8) unit vector from any card image and match against an Int8-quantized index using cosine similarity:

```ts
import {
  extractFingerprintFromSource,
  matchFingerprint,
  decodeCompactCardsTable,
} from '@binderpage/core/card-fingerprint';

const queryVec = extractFingerprintFromSource(canvasElement);
const { ids, cardsById } = decodeCompactCardsTable(compactTable);

const matches = matchFingerprint(queryVec, int8Vectors, ids, 5);
// [{ externalId: 'sv3pt5-199', score: 0.964 }, ...]
```

For Node.js indexing pipelines (e.g., `sharp` raw RGB buffers with `stride = 3`), use `extractFingerprintFromRgb`, `quantizeFingerprint`, and `encodeCompactCardsTable`.

### 4. Supported Locales & Grid Specs (`@binderpage/core/locales`)

```ts
import {
  CARD_LOCALES,
  CARD_LOCALE_META,
  TEMPLATE_GRID_OPTIONS,
  isValidGridSize,
} from '@binderpage/core/locales';

isValidGridSize({ cols: 3, rows: 4 }); // true (2×2 through 6×6)
CARD_LOCALE_META.ja; // { flag: '🇯🇵', label: 'Japanese', short: 'JA' }
```

### 5. Client-Side Image Upload Helpers (`@binderpage/core/image-upload`)

```ts
import {
  validateImageFile,
  compressOriginalToDataUrl,
  dataUrlToFile,
} from '@binderpage/core/image-upload';

const error = validateImageFile(file);
if (!error) {
  // Keeps files < 1 MB untouched; compresses larger images to < 1 MB WebP/JPEG
  const dataUrl = await compressOriginalToDataUrl(file);
  const uploadFile = await dataUrlToFile(dataUrl, 'slot-original');
}
```

## Links

- **Official Website**: [BinderPage](https://binderpage.com)
- **Chrome Extension**: [Pokemon Card Scanner](https://binderpage.com/tools/pokemon-card-scanner)
- **Web Card Identifier**: [Web Card Identifier](https://binderpage.com/tools/card-identifier)
- **Issue Tracker**: [GitHub Issues](https://github.com/binderpage/pokemon-card-scanner/issues)

## License

MIT © [BinderPage](https://binderpage.com)
