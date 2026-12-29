import { R2_PUBLIC_BASE_URL, SITE_BASE_URL } from './config';

/** 卡牌固定宽高比 8:11（与主站 BinderPage 保持一致）。 */
export const CARD_ASPECT = 8 / 11;

/** 页面内边距与卡槽间距（相对页宽的比例，与主站 page-preview.tsx 一致）。 */
export const PAGE_INSET_X = 0.075;
export const PAGE_INSET_Y = 0.04;
export const PAGE_GAP = 0.02;

/** 单张自定义图片上传前的压缩目标上限（< 1 MB，预留余量至 950 KB）。 */
export const UPLOAD_IMAGE_TARGET_MAX_BYTES = 950 * 1024;
/** 选取本地原图时的客户端安全上限（20 MB；上传前会自动压缩到 < 1 MB）。 */
export const CUSTOM_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export interface GridLayoutSpec {
  cols: number;
  rows: number;
}

export interface GridRect {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedCard {
  id: number;
  name: string;
  image: string;
  setName: string;
  number: string;
  rarity: string | null;
  mark?: string;
}

export interface ItemCrop {
  /** R2 原图 key（template-covers/originals/...）或本地 data URL。 */
  source: string;
  /** 水平偏移（像素，0 表示居中，与主站裁剪参数保持一致）。 */
  x: number;
  /** 垂直偏移（像素，0 表示居中，与主站裁剪参数保持一致）。 */
  y: number;
  /** 缩放倍数（>= 1）。 */
  zoom: number;
}

export interface TemplateGridItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  card?: PlacedCard;
  sleeve?: string | null;
  count?: number;
  crop?: ItemCrop;
}

export interface StoredTemplateItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cardId?: number;
  sleeve?: string | null;
  count?: number;
  crop?: ItemCrop;
}

export function newItemId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function pageCellMetrics(layout: GridLayoutSpec, pageWidth: number) {
  const insetX = pageWidth * PAGE_INSET_X;
  const insetY = pageWidth * PAGE_INSET_Y;
  const gap = pageWidth * PAGE_GAP;
  const cellW = (pageWidth - insetX - gap * (layout.cols - 1)) / layout.cols;
  const cellH = cellW / CARD_ASPECT;
  return { insetX, insetY, gap, cellW, cellH };
}

export function pageAspectRatio(layout: GridLayoutSpec): number {
  const { insetY, gap, cellH } = pageCellMetrics(layout, 1);
  const pageH = layout.rows * cellH + (layout.rows - 1) * gap + insetY;
  return 1 / pageH;
}

export function slotAspectRatio(
  layout: GridLayoutSpec,
  w: number,
  h: number
): number {
  const { cellW, cellH, gap } = pageCellMetrics(layout, 1);
  const width = cellW * w + gap * Math.max(0, w - 1);
  const height = cellH * h + gap * Math.max(0, h - 1);
  return width / height;
}

export function rectsOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

export function isInside(
  inner: { x: number; y: number; w: number; h: number },
  outer: { x: number; y: number; w: number; h: number }
): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

/** 补齐所有未被占用的 1×1 空槽位，并兼容后端扁平 BinderItem 与前端嵌套 card 结构。 */
export function withEmptyItems(
  items: TemplateGridItem[] | null | undefined,
  layout: GridLayoutSpec
): TemplateGridItem[] {
  const cols = Math.max(1, Math.floor(layout?.cols || 3));
  const rows = Math.max(1, Math.floor(layout?.rows || 3));
  const safeItems = Array.isArray(items) ? items : [];
  const grid = Array.from({ length: rows }, () =>
    Array<boolean>(cols).fill(false)
  );
  const valid: TemplateGridItem[] = [];

  for (const rawItem of safeItems) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const flat = rawItem as TemplateGridItem & {
      cardId?: number | null;
      name?: string;
      image?: string;
      setName?: string;
      number?: string;
      rarity?: string | null;
      mark?: string;
    };
    const card: PlacedCard | undefined =
      flat.card ??
      (typeof flat.cardId === 'number' && flat.cardId > 0
        ? {
            id: flat.cardId,
            name: flat.name ?? '',
            image: flat.image ?? '',
            setName: flat.setName ?? '',
            number: flat.number ?? '',
            rarity: flat.rarity ?? null,
            mark: flat.mark,
          }
        : undefined);
    const x = Math.max(0, Math.min(cols - 1, Math.floor(flat.x)));
    const y = Math.max(0, Math.min(rows - 1, Math.floor(flat.y)));
    const w = Math.max(1, Math.min(cols - x, Math.floor(flat.w || 1)));
    const h = Math.max(1, Math.min(rows - y, Math.floor(flat.h || 1)));

    let overlaps = false;
    for (let dy = 0; dy < h && !overlaps; dy++) {
      for (let dx = 0; dx < w && !overlaps; dx++) {
        if (grid[y + dy]?.[x + dx]) overlaps = true;
      }
    }
    if (overlaps) continue;

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        grid[y + dy]![x + dx] = true;
      }
    }
    valid.push({
      i: flat.i,
      x,
      y,
      w,
      h,
      ...(card ? { card } : {}),
      sleeve: flat.sleeve ?? null,
      ...(flat.count && flat.count > 1 ? { count: flat.count } : {}),
      ...(flat.crop ? { crop: flat.crop } : {}),
    });
  }

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!grid[y]?.[x]) {
        valid.push({
          i: newItemId(),
          x,
          y,
          w: 1,
          h: 1,
          sleeve: null,
        });
      }
    }
  }

  return valid;
}

/** 移除卡位中的卡牌与裁剪信息，保留合并后的 w×h 尺寸与卡套。 */
export function clearItemCard(
  items: TemplateGridItem[],
  itemId: string
): TemplateGridItem[] {
  return items.map((item) => {
    if (item.i !== itemId) return item;
    const { card: _card, crop: _crop, count: _count, ...rest } = item;
    return rest;
  });
}

/** 将 react-grid-layout 返回的几何坐标写回对应的卡位列表。 */
export function applyItemLayout(
  items: TemplateGridItem[],
  next: readonly { i: string; x: number; y: number; w: number; h: number }[]
): TemplateGridItem[] {
  const byId = new Map(next.map((rect) => [rect.i, rect]));
  return items.map((item) => {
    const rect = byId.get(item.i);
    if (!rect) return item;
    return { ...item, x: rect.x, y: rect.y, w: rect.w, h: rect.h };
  });
}

/**
 * 拖拽互换布局算法（移植自主站 page-preview.tsx 的 swapLayout）：
 * - 目标区域与被拖块不重叠：直接整体对调位置；
 * - 同列或同行重叠：沿轴向平移腾位；
 * - 对角部分重叠且仅挤压到 1×1 单格：把被挤压单格填入原位剩余空槽；
 * - 若挤压到大块导致无法无损互换：返回 null 拒绝落位。
 */
export function swapLayout(
  startRects: GridRect[],
  draggedId: string,
  targetX: number,
  targetY: number,
  layout: GridLayoutSpec
): GridRect[] | null {
  const dragged = startRects.find((r) => r.i === draggedId);
  if (!dragged) return null;

  const clampedX = Math.max(0, Math.min(layout.cols - dragged.w, targetX));
  const clampedY = Math.max(0, Math.min(layout.rows - dragged.h, targetY));
  if (clampedX === dragged.x && clampedY === dragged.y) return startRects;

  const placed: GridRect = { ...dragged, x: clampedX, y: clampedY };
  const displaced = startRects.filter(
    (r) => r.i !== draggedId && rectsOverlap(r, placed)
  );

  // 情况 1：完全落在空白或所有被占块均完整包含在目标框内
  const allInsidePlaced = displaced.every((r) => isInside(r, placed));
  if (allInsidePlaced && !rectsOverlap(dragged, placed)) {
    const dx = dragged.x - placed.x;
    const dy = dragged.y - placed.y;
    return startRects.map((r) => {
      if (r.i === draggedId) return placed;
      if (displaced.some((d) => d.i === r.i)) {
        return { ...r, x: r.x + dx, y: r.y + dy };
      }
      return r;
    });
  }

  // 情况 2：同列纵向平移
  if (
    placed.x === dragged.x &&
    displaced.every((r) => r.x >= placed.x && r.x + r.w <= placed.x + placed.w)
  ) {
    const movingDown = placed.y > dragged.y;
    const shiftY = movingDown ? -dragged.h : dragged.h;
    const shifted = startRects.map((r) => {
      if (r.i === draggedId) return placed;
      if (displaced.some((d) => d.i === r.i)) {
        return { ...r, y: r.y + shiftY };
      }
      return r;
    });
    if (isValidLayout(shifted, layout)) return shifted;
  }

  // 情况 3：同行横向平移
  if (
    placed.y === dragged.y &&
    displaced.every((r) => r.y >= placed.y && r.y + r.h <= placed.y + placed.h)
  ) {
    const movingRight = placed.x > dragged.x;
    const shiftX = movingRight ? -dragged.w : dragged.w;
    const shifted = startRects.map((r) => {
      if (r.i === draggedId) return placed;
      if (displaced.some((d) => d.i === r.i)) {
        return { ...r, x: r.x + shiftX };
      }
      return r;
    });
    if (isValidLayout(shifted, layout)) return shifted;
  }

  // 情况 4：被挤压块全部是 1×1，填入原位置释放出来的空格
  if (displaced.every((r) => r.w === 1 && r.h === 1)) {
    const vacated: Array<{ x: number; y: number }> = [];
    for (let y = dragged.y; y < dragged.y + dragged.h; y++) {
      for (let x = dragged.x; x < dragged.x + dragged.w; x++) {
        if (
          x < placed.x ||
          x >= placed.x + placed.w ||
          y < placed.y ||
          y >= placed.y + placed.h
        ) {
          vacated.push({ x, y });
        }
      }
    }
    if (vacated.length === displaced.length) {
      const displacedMap = new Map(
        displaced.map((d, idx) => [d.i, vacated[idx]!])
      );
      const result = startRects.map((r) => {
        if (r.i === draggedId) return placed;
        const pos = displacedMap.get(r.i);
        return pos ? { ...r, x: pos.x, y: pos.y } : r;
      });
      if (isValidLayout(result, layout)) return result;
    }
  }

  return null;
}

function isValidLayout(rects: GridRect[], layout: GridLayoutSpec): boolean {
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i]!;
    if (
      a.x < 0 ||
      a.y < 0 ||
      a.x + a.w > layout.cols ||
      a.y + a.h > layout.rows
    ) {
      return false;
    }
    for (let j = i + 1; j < rects.length; j++) {
      if (rectsOverlap(a, rects[j]!)) return false;
    }
  }
  return true;
}

/**
 * 缩放（合并/拆分）卡位：
 * - 放大时吞掉完全落在目标框内的其他卡位；若部分压到另一个不可吞并的大块则返回 null；
 * - 缩小时通过 withEmptyItems 自动补回 1×1 空槽。
 */
export function resizeItemInLayout(
  items: TemplateGridItem[],
  itemId: string,
  nextW: number,
  nextH: number,
  layout: GridLayoutSpec
): TemplateGridItem[] | null {
  const target = items.find((item) => item.i === itemId);
  if (!target) return null;

  const w = Math.max(1, Math.min(layout.cols - target.x, nextW));
  const h = Math.max(1, Math.min(layout.rows - target.y, nextH));
  if (w === target.w && h === target.h) return items;

  const grown = { x: target.x, y: target.y, w, h };
  const kept: TemplateGridItem[] = [];

  for (const item of items) {
    if (item.i === itemId) {
      kept.push({ ...item, w, h });
      continue;
    }
    if (!rectsOverlap(item, grown)) {
      kept.push(item);
      continue;
    }
    if (!isInside(item, grown)) {
      return null;
    }
    // 完全落在放大框内：被合并吞掉
  }

  return withEmptyItems(kept, layout);
}

/** 将前端水合后的卡位列表转换为后端落库格式。 */
export function serializeTemplateItems(
  items: TemplateGridItem[]
): StoredTemplateItem[] {
  return items.map((item) => ({
    i: item.i,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    ...(item.card ? { cardId: item.card.id } : {}),
    sleeve: item.sleeve ?? null,
    ...(item.count && item.count > 1 ? { count: item.count } : {}),
    ...(item.crop ? { crop: item.crop } : {}),
  }));
}

export function isCustomCard(card?: PlacedCard): boolean {
  if (!card) return false;
  return (
    card.setName === 'Custom' ||
    card.image.includes('/template-covers/') ||
    card.image.includes('template-covers%2F')
  );
}

/** 将 ItemCrop.source（R2 原图 key 或本地 data URL）解析为可加载的 URL。 */
export function resolveOriginalImageUrl(source: string): string {
  if (!source) return source;
  if (
    source.startsWith('data:') ||
    source.startsWith('http://') ||
    source.startsWith('https://') ||
    source.startsWith('blob:')
  ) {
    return source;
  }
  const isLocalDev =
    SITE_BASE_URL.includes('localhost') || SITE_BASE_URL.includes('127.0.0.1');
  if (isLocalDev) {
    return `${SITE_BASE_URL}/api/storage/file?key=${encodeURIComponent(source)}`;
  }
  return `${R2_PUBLIC_BASE_URL}/${source}`;
}

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return 'Only PNG, JPEG, or WebP images are supported.';
  }
  if (file.size > CUSTOM_IMAGE_MAX_BYTES) {
    return 'Image must be 20 MB or smaller.';
  }
  return null;
}

function loadHtmlImage(src: string, crossOrigin = false): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read compressed image'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}

/** 将 canvas 迭代压缩为体积严格小于 maxBytes（默认 < 1 MB）的 WebP/JPEG Blob。 */
export async function canvasToCompressedBlob(
  source: HTMLCanvasElement,
  maxBytes = UPLOAD_IMAGE_TARGET_MAX_BYTES,
  initialQuality = 0.9
): Promise<Blob> {
  const qualitySteps = [initialQuality, 0.82, 0.74, 0.66, 0.58, 0.5, 0.42];
  let current = source;
  const tempCanvases: HTMLCanvasElement[] = [];

  try {
    let bestBlob: Blob | null = null;
    for (let scalePass = 0; scalePass < 4; scalePass++) {
      for (const q of qualitySteps) {
        const blob =
          (await encodeCanvasBlob(current, 'image/webp', q)) ??
          (await encodeCanvasBlob(current, 'image/jpeg', q));
        if (!blob) continue;
        if (!bestBlob || blob.size < bestBlob.size) {
          bestBlob = blob;
        }
        if (blob.size <= maxBytes) {
          return blob;
        }
      }
      // 质量降到下限仍超限时，按 0.8 比例缩小分辨率再试
      const nextW = Math.max(1, Math.round(current.width * 0.8));
      const nextH = Math.max(1, Math.round(current.height * 0.8));
      if (nextW === current.width && nextH === current.height) break;
      const resized = document.createElement('canvas');
      resized.width = nextW;
      resized.height = nextH;
      const ctx = resized.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(current, 0, 0, nextW, nextH);
      tempCanvases.push(resized);
      current = resized;
    }
    if (bestBlob) return bestBlob;
    const fallback = await encodeCanvasBlob(source, 'image/png');
    if (!fallback) throw new Error('Could not encode image');
    return fallback;
  } finally {
    for (const c of tempCanvases) {
      c.width = 0;
      c.height = 0;
    }
  }
}

/** 将用户选中的本地图片压缩到最大边 1800px、体积 < 1 MB 的 WebP Data URL（用作无损二次裁剪的原图）。 */
export async function compressOriginalToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl, false);
    const maxEdge = 1800;
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await canvasToCompressedBlob(
      canvas,
      UPLOAD_IMAGE_TARGET_MAX_BYTES,
      0.88
    );
    canvas.width = 0;
    canvas.height = 0;
    return blobToDataUrl(blob);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** 按指定源图像素矩形裁剪并输出最大边 1000px、体积 < 1 MB 的 WebP Data URL。 */
export async function renderCroppedDataUrl(
  imageSrc: string,
  cropRect: { x: number; y: number; width: number; height: number }
): Promise<string> {
  const isRemote =
    imageSrc.startsWith('http://') || imageSrc.startsWith('https://');
  const img = await loadHtmlImage(imageSrc, isRemote);
  const maxEdge = 1000;
  const sw = Math.max(1, Math.round(cropRect.width));
  const sh = Math.max(1, Math.round(cropRect.height));
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const outW = Math.max(1, Math.round(sw * scale));
  const outH = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(
    img,
    Math.max(0, Math.round(cropRect.x)),
    Math.max(0, Math.round(cropRect.y)),
    sw,
    sh,
    0,
    0,
    outW,
    outH
  );
  const blob = await canvasToCompressedBlob(
    canvas,
    UPLOAD_IMAGE_TARGET_MAX_BYTES,
    0.9
  );
  canvas.width = 0;
  canvas.height = 0;
  return blobToDataUrl(blob);
}

/** 将 Data URL 转为上传用的 File 对象。 */
export async function dataUrlToFile(
  dataUrl: string,
  filenameBase: string
): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const type = blob.type || 'image/webp';
  const ext =
    type === 'image/png' ? 'png' : type === 'image/jpeg' ? 'jpg' : 'webp';
  return new File([blob], `${filenameBase}.${ext}`, { type });
}
