import {
  type PageGridSliceParams,
  computePageGridCells,
} from './page-grid-slice';
import {
  UPLOAD_IMAGE_TARGET_MAX_BYTES,
  canvasToCompressedBlob,
} from './template-grid';

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedPageRegion {
  /** 网格列起点（0-based）。 */
  x: number;
  /** 网格行起点（0-based）。 */
  y: number;
  /** 跨越列数（>= 1）。 */
  w: number;
  /** 跨越行数（>= 1）。 */
  h: number;
  /** 源 canvas 上对应的裁剪像素矩形（已去除外围纯色缝隙）。 */
  cropRect: PixelRect;
}

/** 1×1 单格判定为宝可梦卡的最低指纹相似度；低于该阈值视为自定义插画。 */
export const MICHI_CARD_MATCH_THRESHOLD = 0.78;

export interface GridCandidate {
  cols: number;
  rows: number;
}

export interface DetectedGridResult {
  cols: number;
  rows: number;
  score: number;
  scoresByKey: Record<string, number>;
}

interface StripStats {
  /** 扫描位置（像素坐标）。 */
  pos: number;
  /** 沿缝隙采样像素的 RGB 均值。 */
  meanR: number;
  meanG: number;
  meanB: number;
  /** 采样像素与均值的平均欧氏距离（越小越纯色）。 */
  variance: number;
  /** 沿线相邻采样点之间的平均色差（越小越平滑，兼容渐变银边）。 */
  stepDiff: number;
  /** 垂直于该线左右/上下 ±3px 的平均色差（越大说明边缘跳变越明显）。 */
  perpEdge: number;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

function rgbDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** 统计单条 1px 宽竖线（或横线）的纯度方差、沿线平滑度与垂直边缘强度。 */
function measureLine(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  orientation: 'vertical' | 'horizontal',
  pos: number,
  spanStart: number,
  spanEnd: number
): StripStats {
  const s0 = Math.max(0, Math.floor(spanStart));
  const s1 = Math.min(
    orientation === 'vertical' ? height : width,
    Math.ceil(spanEnd)
  );
  const length = Math.max(1, s1 - s0);
  const step = Math.max(1, Math.floor(length / 120));

  const maxOrth = orientation === 'vertical' ? width - 1 : height - 1;
  const pMinus = Math.max(0, pos - 3);
  const pPlus = Math.min(maxOrth, pos + 3);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let stepSum = 0;
  let stepCount = 0;
  let perpSum = 0;
  let count = 0;
  let prevR = 0;
  let prevG = 0;
  let prevB = 0;

  for (let s = s0; s < s1; s += step) {
    const px = orientation === 'vertical' ? pos : s;
    const py = orientation === 'vertical' ? s : pos;
    const idx = (py * width + px) * 4;
    const r = data[idx] ?? 0;
    const g = data[idx + 1] ?? 0;
    const b = data[idx + 2] ?? 0;
    sumR += r;
    sumG += g;
    sumB += b;
    if (count > 0) {
      stepSum += rgbDist(r, g, b, prevR, prevG, prevB);
      stepCount += 1;
    }
    prevR = r;
    prevG = g;
    prevB = b;

    const lx = orientation === 'vertical' ? pMinus : s;
    const ly = orientation === 'vertical' ? s : pMinus;
    const rx = orientation === 'vertical' ? pPlus : s;
    const ry = orientation === 'vertical' ? s : pPlus;
    const lIdx = (ly * width + lx) * 4;
    const rIdx = (ry * width + rx) * 4;
    perpSum += rgbDist(
      data[lIdx] ?? 0,
      data[lIdx + 1] ?? 0,
      data[lIdx + 2] ?? 0,
      data[rIdx] ?? 0,
      data[rIdx + 1] ?? 0,
      data[rIdx + 2] ?? 0
    );
    count += 1;
  }

  const safeCount = Math.max(1, count);
  const meanR = sumR / safeCount;
  const meanG = sumG / safeCount;
  const meanB = sumB / safeCount;

  let distSum = 0;
  for (let s = s0; s < s1; s += step) {
    const px = orientation === 'vertical' ? pos : s;
    const py = orientation === 'vertical' ? s : pos;
    const idx = (py * width + px) * 4;
    distSum += rgbDist(
      data[idx] ?? 0,
      data[idx + 1] ?? 0,
      data[idx + 2] ?? 0,
      meanR,
      meanG,
      meanB
    );
  }

  return {
    pos,
    meanR,
    meanG,
    meanB,
    variance: distSum / safeCount,
    stepDiff: stepCount > 0 ? stepSum / stepCount : 0,
    perpEdge: perpSum / safeCount,
  };
}

/** 计算给定线条像素与参考底色的匹配比例（0–1）。 */
function colorMatchRatio(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  orientation: 'vertical' | 'horizontal',
  pos: number,
  spanStart: number,
  spanEnd: number,
  bg: RgbColor,
  tolerance = 28
): number {
  const s0 = Math.max(0, Math.floor(spanStart));
  const s1 = Math.min(
    orientation === 'vertical' ? height : width,
    Math.ceil(spanEnd)
  );
  const length = Math.max(1, s1 - s0);
  const step = Math.max(1, Math.floor(length / 120));

  let matched = 0;
  let total = 0;
  for (let s = s0; s < s1; s += step) {
    const px = orientation === 'vertical' ? pos : s;
    const py = orientation === 'vertical' ? s : pos;
    const idx = (py * width + px) * 4;
    const dist = rgbDist(
      data[idx] ?? 0,
      data[idx + 1] ?? 0,
      data[idx + 2] ?? 0,
      bg.r,
      bg.g,
      bg.b
    );
    if (dist <= tolerance) matched += 1;
    total += 1;
  }
  return total > 0 ? matched / total : 0;
}

/**
 * 推断整页是否拥有统一的纯色缝隙底色（如白底/黑底/灰底卡册）。
 * 若背景是花纹壁纸（非纯色），返回 null，后续自动退回背景无关的边框/边缘检测，避免误把卡边当背景裁掉。
 */
function detectGutterBackground(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cols: number,
  rows: number
): RgbColor | null {
  const segmentBest: StripStats[] = [];

  for (let c = 1; c < cols; c++) {
    const nominalX = (c / cols) * width;
    const halfWin = Math.max(4, Math.round(width * 0.035));
    const minX = Math.max(0, Math.floor(nominalX - halfWin));
    const maxX = Math.min(width - 1, Math.ceil(nominalX + halfWin));
    for (let r = 0; r < rows; r++) {
      const y0 = (r / rows) * height + (height / rows) * 0.15;
      const y1 = ((r + 1) / rows) * height - (height / rows) * 0.15;
      let best: StripStats | null = null;
      for (let x = minX; x <= maxX; x++) {
        const s = measureLine(data, width, height, 'vertical', x, y0, y1);
        if (!best || s.variance < best.variance) best = s;
      }
      if (best && best.variance <= 14) segmentBest.push(best);
    }
  }

  for (let r = 1; r < rows; r++) {
    const nominalY = (r / rows) * height;
    const halfWin = Math.max(4, Math.round(height * 0.035));
    const minY = Math.max(0, Math.floor(nominalY - halfWin));
    const maxY = Math.min(height - 1, Math.ceil(nominalY + halfWin));
    for (let c = 0; c < cols; c++) {
      const x0 = (c / cols) * width + (width / cols) * 0.15;
      const x1 = ((c + 1) / cols) * width - (width / cols) * 0.15;
      let best: StripStats | null = null;
      for (let y = minY; y <= maxY; y++) {
        const s = measureLine(data, width, height, 'horizontal', y, x0, x1);
        if (!best || s.variance < best.variance) best = s;
      }
      if (best && best.variance <= 14) segmentBest.push(best);
    }
  }

  if (segmentBest.length < 2) return null;
  segmentBest.sort((a, b) => a.variance - b.variance);
  const cleanest = segmentBest[0]!;
  // 至少有 2 条独立网格段拥有同一纯色（且不是卡面银灰边），才认定为全局纯色底
  const agreeing = segmentBest.filter(
    (s) =>
      rgbDist(
        s.meanR,
        s.meanG,
        s.meanB,
        cleanest.meanR,
        cleanest.meanG,
        cleanest.meanB
      ) <= 22
  );
  if (agreeing.length < 2) return null;

  // 若最纯的线看起来像中灰卡框（RGB 接近 130-190 且画面四角不是同色），避免把卡框当背景裁掉
  const isVeryLight =
    cleanest.meanR >= 220 && cleanest.meanG >= 220 && cleanest.meanB >= 220;
  const isVeryDark =
    cleanest.meanR <= 45 && cleanest.meanG <= 45 && cleanest.meanB <= 45;
  if (!isVeryLight && !isVeryDark && agreeing.length < cols + rows - 1) {
    return null;
  }

  return {
    r: cleanest.meanR,
    g: cleanest.meanG,
    b: cleanest.meanB,
  };
}

/**
 * 判断相邻两格之间是否存在分隔缝隙或独立卡片边框（true = 独立格；false = 跨缝连续的合并格）。
 * 同时兼容：
 * 1. 纯色背景卡册（白/黑/灰底缝隙）；
 * 2. 花纹壁纸背景卡册（检测直线纯色卡框 / 强垂直边缘跳变）。
 */
function hasSeamBetween(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  orientation: 'vertical' | 'horizontal',
  nominalPos: number,
  spanStart: number,
  spanEnd: number,
  bg: RgbColor | null
): {
  hasSeam: boolean;
  centerPos: number;
} {
  const size = orientation === 'vertical' ? width : height;
  const halfWin = Math.max(6, Math.round(size * 0.055));
  const minP = Math.max(0, Math.floor(nominalPos - halfWin));
  const maxP = Math.min(size - 1, Math.ceil(nominalPos + halfWin));

  let bestScore = -1;
  let bestBgPos = Math.round(nominalPos);
  const bgMatchedPositions: number[] = [];

  let minVar = Infinity;
  let minVarStepDiff = Infinity;
  let minStepDiff = Infinity;
  let maxPerpEdge = 0;

  for (let p = minP; p <= maxP; p++) {
    const stats = measureLine(
      data,
      width,
      height,
      orientation,
      p,
      spanStart,
      spanEnd
    );
    if (stats.perpEdge > maxPerpEdge) {
      maxPerpEdge = stats.perpEdge;
    }
    if (stats.stepDiff < minStepDiff) {
      minStepDiff = stats.stepDiff;
    }
    if (stats.variance < minVar) {
      minVar = stats.variance;
      minVarStepDiff = stats.stepDiff;
    }

    if (bg) {
      const ratio = colorMatchRatio(
        data,
        width,
        height,
        orientation,
        p,
        spanStart,
        spanEnd,
        bg,
        28
      );
      if (ratio >= 0.72 && stats.variance <= 18) {
        bgMatchedPositions.push(p);
      }
      const score = ratio - stats.variance / 100;
      if (score > bestScore) {
        bestScore = score;
        bestBgPos = p;
      }
    }
  }

  // 1. 纯色底缝隙命中
  if (bg && bgMatchedPositions.length > 0) {
    let segStart = bgMatchedPositions[0]!;
    let segEnd = bgMatchedPositions[0]!;
    let bestSegStart = segStart;
    let bestSegEnd = segEnd;
    for (let i = 1; i < bgMatchedPositions.length; i++) {
      const p = bgMatchedPositions[i]!;
      if (p <= segEnd + 1) {
        segEnd = p;
      } else {
        if (bestBgPos >= segStart && bestBgPos <= segEnd) {
          bestSegStart = segStart;
          bestSegEnd = segEnd;
        }
        segStart = p;
        segEnd = p;
      }
    }
    if (bestBgPos >= segStart && bestBgPos <= segEnd) {
      bestSegStart = segStart;
      bestSegEnd = segEnd;
    }
    return {
      hasSeam: true,
      centerPos: Math.round((bestSegStart + bestSegEnd) / 2),
    };
  }

  // 2. 背景无关检测：存在笔直低方差边框/缝隙线 + 垂直方向边缘跳变（排除纯色天空误判）
  const hasUniformBorder =
    minVar <= 16 && minVarStepDiff <= 4.0 && maxPerpEdge >= 28;
  // 兼容带轻微纵/横向渐变的闪卡银边（stepDiff 极小 + 极强垂直边缘跳变）
  const hasGradientCardEdge = minStepDiff <= 2.5 && maxPerpEdge >= 140;

  if (hasUniformBorder || hasGradientCardEdge) {
    return {
      hasSeam: true,
      centerPos: Math.round(nominalPos),
    };
  }

  return {
    hasSeam: false,
    centerPos: Math.round(nominalPos),
  };
}

/** 根据纯色底内缩矩形四边，去除紧贴卡片外侧的白/黑边缝隙。 */
function trimBackgroundBorder(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rect: PixelRect,
  bg: RgbColor
): PixelRect {
  const maxTrimX = Math.floor(rect.width * 0.08);
  const maxTrimY = Math.floor(rect.height * 0.08);
  let left = rect.x;
  let right = rect.x + rect.width - 1;
  let top = rect.y;
  let bottom = rect.y + rect.height - 1;

  for (let i = 0; i < maxTrimX && left < right; i++) {
    const r = colorMatchRatio(
      data,
      width,
      height,
      'vertical',
      left,
      top + Math.round((bottom - top) * 0.15),
      bottom - Math.round((bottom - top) * 0.15),
      bg,
      26
    );
    if (r >= 0.78) left += 1;
    else break;
  }

  for (let i = 0; i < maxTrimX && right > left; i++) {
    const r = colorMatchRatio(
      data,
      width,
      height,
      'vertical',
      right,
      top + Math.round((bottom - top) * 0.15),
      bottom - Math.round((bottom - top) * 0.15),
      bg,
      26
    );
    if (r >= 0.78) right -= 1;
    else break;
  }

  for (let i = 0; i < maxTrimY && top < bottom; i++) {
    const r = colorMatchRatio(
      data,
      width,
      height,
      'horizontal',
      top,
      left + Math.round((right - left) * 0.15),
      right - Math.round((right - left) * 0.15),
      bg,
      26
    );
    if (r >= 0.78) top += 1;
    else break;
  }

  for (let i = 0; i < maxTrimY && bottom > top; i++) {
    const r = colorMatchRatio(
      data,
      width,
      height,
      'horizontal',
      bottom,
      left + Math.round((right - left) * 0.15),
      right - Math.round((right - left) * 0.15),
      bg,
      26
    );
    if (r >= 0.78) bottom -= 1;
    else break;
  }

  return {
    x: left,
    y: top,
    width: Math.max(1, right - left + 1),
    height: Math.max(1, bottom - top + 1),
  };
}

/**
 * 纯本地根据整页截图的宽高比与内部缝隙对齐度，在候选网格尺寸中自动推断最匹配的 cols×rows（如 3×3 / 4×3 / 2×2 / 4×4 等）。
 */
export function detectMichiGridDimensions(
  canvas: HTMLCanvasElement,
  candidates: readonly GridCandidate[]
): DetectedGridResult {
  const fallback = candidates[0] ?? { cols: 3, rows: 3 };
  if (canvas.width < 24 || canvas.height < 24 || candidates.length === 0) {
    return {
      cols: fallback.cols,
      rows: fallback.rows,
      score: 0,
      scoresByKey: {},
    };
  }

  // 下采样到最长边 <= 600px 加速多候选网格扫描，保持像素特征与原图一致
  const scale = Math.min(1, 600 / Math.max(canvas.width, canvas.height));
  const width = Math.max(24, Math.round(canvas.width * scale));
  const height = Math.max(24, Math.round(canvas.height * scale));
  const probe = document.createElement('canvas');
  probe.width = width;
  probe.height = height;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      cols: fallback.cols,
      rows: fallback.rows,
      score: 0,
      scoresByKey: {},
    };
  }
  ctx.drawImage(canvas, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  probe.width = 0;
  probe.height = 0;

  const scoresByKey: Record<string, number> = {};
  const scored: Array<{ cols: number; rows: number; score: number }> = [];

  for (const cand of candidates) {
    const cols = Math.max(1, Math.floor(cand.cols));
    const rows = Math.max(1, Math.floor(cand.rows));
    const cellAspect = width / cols / (height / rows);
    const aspectErr = Math.abs(Math.log(cellAspect / 0.725));
    const aspectScore = Math.exp(-((aspectErr / 0.22) ** 2));

    const bg = detectGutterBackground(data, width, height, cols, rows);

    let vLineHits = 0;
    let vSegHits = 0;
    for (let c = 1; c < cols; c++) {
      const nomX = (c / cols) * width;
      let lineHit = false;
      for (let r = 0; r < rows; r++) {
        const y0 = (r / rows) * height + (height / rows) * 0.15;
        const y1 = ((r + 1) / rows) * height - (height / rows) * 0.15;
        if (
          hasSeamBetween(data, width, height, 'vertical', nomX, y0, y1, bg)
            .hasSeam
        ) {
          vSegHits += 1;
          lineHit = true;
        }
      }
      if (lineHit) vLineHits += 1;
    }

    let hLineHits = 0;
    let hSegHits = 0;
    for (let r = 1; r < rows; r++) {
      const nomY = (r / rows) * height;
      let lineHit = false;
      for (let c = 0; c < cols; c++) {
        const x0 = (c / cols) * width + (width / cols) * 0.15;
        const x1 = ((c + 1) / cols) * width - (width / cols) * 0.15;
        if (
          hasSeamBetween(data, width, height, 'horizontal', nomY, x0, x1, bg)
            .hasSeam
        ) {
          hSegHits += 1;
          lineHit = true;
        }
      }
      if (lineHit) hLineHits += 1;
    }

    const vLineRatio = cols > 1 ? vLineHits / (cols - 1) : 1;
    const hLineRatio = rows > 1 ? hLineHits / (rows - 1) : 1;
    const segRatio =
      (vSegHits + hSegHits) /
      Math.max(1, (cols - 1) * rows + (rows - 1) * cols);

    const score =
      0.45 * ((vLineRatio + hLineRatio) / 2) +
      0.25 * segRatio +
      0.3 * aspectScore;

    scoresByKey[`${cols}x${rows}`] = score;
    scored.push({ cols, rows, score });
  }

  // 先求出全局最高分，再在最高分 0.01 容差内优先取格数更细的网格（倍数网格消歧），避免遍历顺序影响结果。
  let maxScore = -1;
  for (const item of scored) {
    if (item.score > maxScore) maxScore = item.score;
  }
  let best = { cols: fallback.cols, rows: fallback.rows, score: 0 };
  let hasBest = false;
  for (const item of scored) {
    if (item.score < maxScore - 0.01) continue;
    if (
      !hasBest ||
      item.cols * item.rows > best.cols * best.rows ||
      (item.cols * item.rows === best.cols * best.rows &&
        item.score > best.score)
    ) {
      best = item;
      hasBest = true;
    }
  }

  return {
    cols: best.cols,
    rows: best.rows,
    score: Math.max(0, best.score),
    scoresByKey,
  };
}

/**
 * 纯本地检测整页截图中的 Michi 合并格与各槽位精确裁剪矩形：
 * - 支持白底、黑底、灰底以及花纹壁纸背景；
 * - 若传入 isLockedCardCell（高置信度 1×1 宝可梦卡守卫），已识别为真卡的单格绝对不会与邻格合并；
 * - 若检测到合并格连通分量不是完整矩形，自动回退为 1×1 单格防止网格畸形。
 */
export function detectMichiPageRegions(
  canvas: HTMLCanvasElement,
  cols: number,
  rows: number,
  fallbackParams: PageGridSliceParams,
  isLockedCardCell?: (x: number, y: number, rect: PixelRect) => boolean
): DetectedPageRegion[] {
  const safeCols = Math.max(1, Math.floor(cols));
  const safeRows = Math.max(1, Math.floor(rows));
  const width = canvas.width;
  const height = canvas.height;

  const buildFallback = (): DetectedPageRegion[] =>
    computePageGridCells(safeCols, safeRows, fallbackParams).map((cell) => {
      const cx = Math.max(0, Math.round(cell.x * width));
      const cy = Math.max(0, Math.round(cell.y * height));
      return {
        x: cell.col,
        y: cell.row,
        w: 1,
        h: 1,
        cropRect: {
          x: cx,
          y: cy,
          width: Math.max(1, Math.min(width - cx, Math.round(cell.w * width))),
          height: Math.max(
            1,
            Math.min(height - cy, Math.round(cell.h * height))
          ),
        },
      };
    });

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || width < safeCols * 12 || height < safeRows * 12) {
    return buildFallback();
  }

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const bg = detectGutterBackground(data, width, height, safeCols, safeRows);

  // 1. 计算每条内部网格线的分隔状态与像素中心
  const vSplit = Array.from({ length: safeRows }, () =>
    Array<boolean>(Math.max(0, safeCols - 1)).fill(true)
  );
  const hSplit = Array.from({ length: Math.max(0, safeRows - 1) }, () =>
    Array<boolean>(safeCols).fill(true)
  );

  const colBoundsX = new Array<number>(safeCols + 1);
  const rowBoundsY = new Array<number>(safeRows + 1);
  colBoundsX[0] = 0;
  colBoundsX[safeCols] = width;
  rowBoundsY[0] = 0;
  rowBoundsY[safeRows] = height;

  for (let c = 1; c < safeCols; c++) {
    const nominalX = (c / safeCols) * width;
    const foundCenters: number[] = [];
    for (let r = 0; r < safeRows; r++) {
      const y0 = (r / safeRows) * height + (height / safeRows) * 0.15;
      const y1 = ((r + 1) / safeRows) * height - (height / safeRows) * 0.15;
      const res = hasSeamBetween(
        data,
        width,
        height,
        'vertical',
        nominalX,
        y0,
        y1,
        bg
      );
      vSplit[r]![c - 1] = res.hasSeam;
      if (res.hasSeam && bg) foundCenters.push(res.centerPos);
    }
    colBoundsX[c] =
      foundCenters.length > 0
        ? Math.round(
            foundCenters.reduce((acc, v) => acc + v, 0) / foundCenters.length
          )
        : Math.round(nominalX);
  }

  for (let r = 1; r < safeRows; r++) {
    const nominalY = (r / safeRows) * height;
    const foundCenters: number[] = [];
    for (let c = 0; c < safeCols; c++) {
      const x0 = (c / safeCols) * width + (width / safeCols) * 0.15;
      const x1 = ((c + 1) / safeCols) * width - (width / safeCols) * 0.15;
      const res = hasSeamBetween(
        data,
        width,
        height,
        'horizontal',
        nominalY,
        x0,
        x1,
        bg
      );
      hSplit[r - 1]![c] = res.hasSeam;
      if (res.hasSeam && bg) foundCenters.push(res.centerPos);
    }
    rowBoundsY[r] =
      foundCenters.length > 0
        ? Math.round(
            foundCenters.reduce((acc, v) => acc + v, 0) / foundCenters.length
          )
        : Math.round(nominalY);
  }

  const cellPixelRect = (x: number, y: number, w: number, h: number) => {
    const px = colBoundsX[x] ?? 0;
    const py = rowBoundsY[y] ?? 0;
    const pw = Math.max(1, (colBoundsX[x + w] ?? width) - px);
    const ph = Math.max(1, (rowBoundsY[y + h] ?? height) - py);
    const raw = { x: px, y: py, width: pw, height: ph };
    return bg ? trimBackgroundBorder(data, width, height, raw, bg) : raw;
  };

  // 2. 卡牌优先守卫：任何已高置信度命中宝可梦卡的 1×1 格强制四边断开，绝不参与合并
  if (isLockedCardCell) {
    for (let y = 0; y < safeRows; y++) {
      for (let x = 0; x < safeCols; x++) {
        const rect = cellPixelRect(x, y, 1, 1);
        if (!isLockedCardCell(x, y, rect)) continue;
        if (x > 0) vSplit[y]![x - 1] = true;
        if (x < safeCols - 1) vSplit[y]![x] = true;
        if (y > 0) hSplit[y - 1]![x] = true;
        if (y < safeRows - 1) hSplit[y]![x] = true;
      }
    }
  }

  // 3. 用 BFS 找无缝隙相连的单元格集合
  const visited = Array.from({ length: safeRows }, () =>
    Array<boolean>(safeCols).fill(false)
  );
  const regions: DetectedPageRegion[] = [];

  for (let sy = 0; sy < safeRows; sy++) {
    for (let sx = 0; sx < safeCols; sx++) {
      if (visited[sy]![sx]) continue;
      const queue: Array<[number, number]> = [[sx, sy]];
      const component: Array<[number, number]> = [];
      visited[sy]![sx] = true;

      while (queue.length > 0) {
        const [cx, cy] = queue.shift()!;
        component.push([cx, cy]);

        if (cx + 1 < safeCols && !vSplit[cy]![cx] && !visited[cy]![cx + 1]) {
          visited[cy]![cx + 1] = true;
          queue.push([cx + 1, cy]);
        }
        if (cx - 1 >= 0 && !vSplit[cy]![cx - 1] && !visited[cy]![cx - 1]) {
          visited[cy]![cx - 1] = true;
          queue.push([cx - 1, cy]);
        }
        if (cy + 1 < safeRows && !hSplit[cy]![cx] && !visited[cy + 1]![cx]) {
          visited[cy + 1]![cx] = true;
          queue.push([cx, cy + 1]);
        }
        if (cy - 1 >= 0 && !hSplit[cy - 1]![cx] && !visited[cy - 1]![cx]) {
          visited[cy - 1]![cx] = true;
          queue.push([cx, cy - 1]);
        }
      }

      let minX = safeCols;
      let maxX = -1;
      let minY = safeRows;
      let maxY = -1;
      for (const [cx, cy] of component) {
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
      }

      const rectW = maxX - minX + 1;
      const rectH = maxY - minY + 1;

      if (component.length === rectW * rectH) {
        regions.push({
          x: minX,
          y: minY,
          w: rectW,
          h: rectH,
          cropRect: cellPixelRect(minX, minY, rectW, rectH),
        });
      } else {
        for (const [cx, cy] of component) {
          regions.push({
            x: cx,
            y: cy,
            w: 1,
            h: 1,
            cropRect: cellPixelRect(cx, cy, 1, 1),
          });
        }
      }
    }
  }

  return regions.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** 按指定像素矩形从源 canvas 裁出子 canvas。 */
export function cropRegionToCanvas(
  source: HTMLCanvasElement,
  rect: PixelRect
): HTMLCanvasElement {
  const sx = Math.max(0, Math.round(rect.x));
  const sy = Math.max(0, Math.round(rect.y));
  const sw = Math.max(1, Math.min(source.width - sx, Math.round(rect.width)));
  const sh = Math.max(1, Math.min(source.height - sy, Math.round(rect.height)));

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

/** 将裁剪后的子 canvas 编码为适合上传 R2 的 WebP File（最大边 1200px，体积默认压缩到 < 1 MB）。 */
export async function canvasRegionToFile(
  source: HTMLCanvasElement,
  filenameBase: string,
  maxEdge = 1200,
  quality = 0.9,
  maxBytes = UPLOAD_IMAGE_TARGET_MAX_BYTES
): Promise<File> {
  const scale = Math.min(
    1,
    maxEdge / Math.max(source.width, source.height, 1)
  );
  const outW = Math.max(1, Math.round(source.width * scale));
  const outH = Math.max(1, Math.round(source.height * scale));
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(source, 0, 0, outW, outH);

  try {
    const blob = await canvasToCompressedBlob(out, maxBytes, quality);
    const type = blob.type || 'image/webp';
    const ext =
      type === 'image/png' ? 'png' : type === 'image/jpeg' ? 'jpg' : 'webp';
    return new File([blob], `${filenameBase}.${ext}`, { type });
  } finally {
    out.width = 0;
    out.height = 0;
  }
}
