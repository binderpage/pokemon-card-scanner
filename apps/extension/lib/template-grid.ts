import {
  isInside,
  rectsOverlap,
  type GridLayoutSpec,
  type ItemCrop,
} from '@binderpage/core';
import { R2_PUBLIC_BASE_URL, SITE_BASE_URL } from './config';

export {
  ALLOWED_IMAGE_TYPES,
  CARD_ASPECT,
  CUSTOM_IMAGE_MAX_BYTES,
  PAGE_GAP,
  PAGE_INSET_X,
  PAGE_INSET_Y,
  UPLOAD_IMAGE_SKIP_COMPRESS_BYTES,
  UPLOAD_IMAGE_TARGET_MAX_BYTES,
  canvasToCompressedBlob,
  compressOriginalToDataUrl,
  dataUrlToFile,
  extractOriginalKeyFromUrl,
  getCroppedImageStyle,
  getItemCropArea,
  isInside,
  pageAspectRatio,
  pageCellMetrics,
  rectsOverlap,
  sanitizeCropArea,
  slotAspectRatio,
  swapLayout,
  validateImageFile,
  type CropAreaPercent,
  type CroppedImageStyle,
  type GridLayoutSpec,
  type GridRect,
  type ItemCrop,
} from '@binderpage/core';

export interface PlacedCard {
  id: number;
  name: string;
  image: string;
  setName: string;
  number: string;
  rarity: string | null;
  mark?: string;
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
