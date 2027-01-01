/**
 * 裁剪视口区域（相对原图宽高的百分比，0–100）：
 * - x / y：视口左上角在原图中的百分比偏移（0..100）
 * - width / height：视口在原图中占用的宽高百分比（> 0..100）
 */
export interface CropAreaPercent {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 自定义图片的裁剪元数据：
 * - 新版只存原图（R2 中不生成裁剪副本），通过 `area` 在渲染/导出时按需定位裁切；
 * - 历史旧数据不含 `area`（`image` 指向旧裁剪成品图），渲染时自动回退到 `object-cover` 兼容。
 */
export interface ItemCrop {
  /** R2 原图 key（如 template-covers/originals/...）或本地 data URL。 */
  source: string;
  /** 水平偏移（像素，0 表示居中）。 */
  x: number;
  /** 垂直偏移（像素，0 表示居中）。 */
  y: number;
  /** 缩放倍数（>= 1）。 */
  zoom: number;
  /** 百分比裁剪框；存在时渲染直接用原图 + CSS 定位，不再存裁剪副本。 */
  area?: CropAreaPercent;
}

/** 与 React.CSSProperties 完全兼容的纯样式对象，避免核心包依赖 React 类型。 */
export interface CroppedImageStyle {
  position: 'absolute';
  width: string;
  height: string;
  left: string;
  top: string;
  maxWidth: 'none';
  maxHeight: 'none';
  objectFit: 'cover';
}

/** 允许落库的原图 R2 key 前缀。 */
export const BINDER_CROP_SOURCE_PREFIXES = [
  'binder-cards/',
  'template-covers/originals/',
] as const;

export const TEMPLATE_CROP_SOURCE_PREFIXES = [
  'template-covers/originals/',
] as const;

function roundPercent(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** 校验并收敛百分比裁剪框，保证宽/高落在 (0, 100] 且不越出原图边界。 */
export function sanitizeCropArea(raw: unknown): CropAreaPercent | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Partial<CropAreaPercent>;
  if (
    typeof candidate.x !== 'number' ||
    !Number.isFinite(candidate.x) ||
    typeof candidate.y !== 'number' ||
    !Number.isFinite(candidate.y) ||
    typeof candidate.width !== 'number' ||
    !Number.isFinite(candidate.width) ||
    typeof candidate.height !== 'number' ||
    !Number.isFinite(candidate.height) ||
    candidate.width <= 0 ||
    candidate.height <= 0
  ) {
    return undefined;
  }
  const width = Math.min(100, Math.max(0.5, candidate.width));
  const height = Math.min(100, Math.max(0.5, candidate.height));
  const x = Math.min(100 - width, Math.max(0, candidate.x));
  const y = Math.min(100 - height, Math.max(0, candidate.y));
  return {
    x: roundPercent(x),
    y: roundPercent(y),
    width: roundPercent(width),
    height: roundPercent(height),
  };
}

const SAFE_CROP_SOURCE_KEY_RE = /^[a-zA-Z0-9/._-]+$/;

/** 校验落库或迁移用的原图 R2 key：限定前缀、长度上限，并拦截 `..` 与非法路径字符。 */
export function isValidCropSourceKey(
  source: unknown,
  allowedPrefixes: readonly string[] = BINDER_CROP_SOURCE_PREFIXES
): source is string {
  return (
    typeof source === 'string' &&
    source.length > 0 &&
    source.length <= 400 &&
    !source.includes('..') &&
    SAFE_CROP_SOURCE_KEY_RE.test(source) &&
    allowedPrefixes.some((prefix) => source.startsWith(prefix))
  );
}

/**
 * 统一的落库裁剪参数校验（卡册与模板共用，按调用方传入允许的 R2 前缀以保持权限边界）：
 * 只接受合法 R2 原图 key（过滤本地 data URL 与非法前缀），并保留合法的 `area` 裁剪框。
 */
export function sanitizePersistedItemCrop(
  raw: unknown,
  allowedPrefixes: readonly string[] = BINDER_CROP_SOURCE_PREFIXES
): ItemCrop | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const c = raw as Partial<ItemCrop>;
  const source = c.source;
  if (
    !isValidCropSourceKey(source, allowedPrefixes) ||
    typeof c.x !== 'number' ||
    !Number.isFinite(c.x) ||
    typeof c.y !== 'number' ||
    !Number.isFinite(c.y) ||
    typeof c.zoom !== 'number' ||
    !Number.isFinite(c.zoom)
  ) {
    return undefined;
  }
  const area = sanitizeCropArea(c.area);
  return {
    source,
    x: c.x,
    y: c.y,
    zoom: Math.min(10, Math.max(1, c.zoom)),
    ...(area ? { area } : {}),
  };
}

/** 读取 item 上合法的百分比裁剪框；旧数据或无裁剪参数返回 null。 */
export function getItemCropArea(
  crop?: ItemCrop | null
): CropAreaPercent | null {
  if (!crop?.area) return null;
  return sanitizeCropArea(crop.area) ?? null;
}

/**
 * 将原图 + 百分比裁剪框换算成绝对定位 CSS（父容器需具备 `position: relative; overflow: hidden;`）：
 * - 裁剪框 `(width%, height%)` 严格铺满容器 100%×100%；
 * - 配合 `objectFit: 'cover'`，即使卡槽后续被 resize 改变了宽高比，也不会拉伸变形。
 */
export function getCroppedImageStyle(area: CropAreaPercent): CroppedImageStyle {
  const widthPct = (10000 / area.width).toFixed(4);
  const heightPct = (10000 / area.height).toFixed(4);
  const leftPct = (-(area.x / area.width) * 100).toFixed(4);
  const topPct = (-(area.y / area.height) * 100).toFixed(4);
  return {
    position: 'absolute',
    width: `${widthPct}%`,
    height: `${heightPct}%`,
    left: `${leftPct}%`,
    top: `${topPct}%`,
    maxWidth: 'none',
    maxHeight: 'none',
    objectFit: 'cover',
  };
}

/** 同款几何换算的内联 CSS 字符串版本（供打印导出 HTML 复用）。 */
export function getCroppedImageInlineCss(area: CropAreaPercent): string {
  const widthPct = (10000 / area.width).toFixed(4);
  const heightPct = (10000 / area.height).toFixed(4);
  const leftPct = (-(area.x / area.width) * 100).toFixed(4);
  const topPct = (-(area.y / area.height) * 100).toFixed(4);
  return `position:absolute;width:${widthPct}%;height:${heightPct}%;left:${leftPct}%;top:${topPct}%;max-width:none;max-height:none;object-fit:cover;`;
}

/**
 * 计算原图在 Canvas `drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh)` 中应截取的源像素矩形：
 * 当目标卡槽宽高比与裁剪框不一致（例如合并格 resize 后未重新裁剪）时，
 * 自动按居中 cover 规则微调源矩形，保证无拉伸且与浏览器 CSS 渲染一致。
 */
export function getCanvasCropSourceRect(
  imgWidth: number,
  imgHeight: number,
  area: CropAreaPercent,
  dstWidth: number,
  dstHeight: number
): { sx: number; sy: number; sw: number; sh: number } {
  let sx = (area.x / 100) * imgWidth;
  let sy = (area.y / 100) * imgHeight;
  let sw = (area.width / 100) * imgWidth;
  let sh = (area.height / 100) * imgHeight;

  if (sw > 0 && sh > 0 && dstWidth > 0 && dstHeight > 0) {
    const srcAspect = sw / sh;
    const dstAspect = dstWidth / dstHeight;
    if (srcAspect > dstAspect) {
      const nextSw = sh * dstAspect;
      sx += (sw - nextSw) / 2;
      sw = nextSw;
    } else if (srcAspect < dstAspect) {
      const nextSh = sw / dstAspect;
      sy += (sh - nextSh) / 2;
      sh = nextSh;
    }
  }

  sx = Math.max(0, Math.min(imgWidth - 1, sx));
  sy = Math.max(0, Math.min(imgHeight - 1, sy));
  sw = Math.max(1, Math.min(imgWidth - sx, sw));
  sh = Math.max(1, Math.min(imgHeight - sy, sh));

  return { sx, sy, sw, sh };
}

/**
 * 统一的 Canvas 卡槽绘图方法（PNG 导出与模板封面生成共用）：
 * - 有 `crop.area` 的自定义图：直接从原图按百分比裁剪框精确裁绘；
 * - 历史自定义图（无 `area`）：按 cover 居中铺满卡槽；
 * - 官方图鉴卡：按 contain 完整展示不裁切卡面。
 */
export function drawSlotImageToCanvas(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  options: {
    crop?: ItemCrop | null;
    isCustom: boolean;
  },
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const area = getItemCropArea(options.crop);
  if (area) {
    const { sx, sy, sw, sh } = getCanvasCropSourceRect(
      image.width,
      image.height,
      area,
      w,
      h
    );
    ctx.drawImage(image, sx, sy, sw, sh, x, y, w, h);
    return;
  }

  const scale = options.isCustom
    ? Math.max(w / image.width, h / image.height)
    : Math.min(w / image.width, h / image.height);
  const drawW = image.width * scale;
  const drawH = image.height * scale;
  ctx.drawImage(image, x + (w - drawW) / 2, y + (h - drawH) / 2, drawW, drawH);
}

/** 从原图 R2/代理 URL 中提取 `template-covers/originals/...` key，便于无 crop 元数据的原图直接二次裁剪。 */
export function extractOriginalKeyFromUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const decoded = decodeURIComponent(url);
    const match = decoded.match(/template-covers\/originals\/[a-zA-Z0-9._-]+/);
    return match ? match[0] : null;
  } catch {
    return null;
  }
}
