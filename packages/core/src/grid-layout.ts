/** 卡牌固定宽高比 8:11（对应 600×825 标准卡图）。 */
export const CARD_ASPECT = 8 / 11;

/** 页面内边距与卡槽间距（相对页宽的比例）。 */
export const PAGE_INSET_X = 0.075;
export const PAGE_INSET_Y = 0.04;
export const PAGE_GAP = 0.02;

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

/**
 * 给定页宽，算出这套版式的格子与边距尺寸。
 * 页面比例、编辑器网格与导出画布共用这一份数学，避免多处各算一套。
 */
export function pageCellMetrics(layout: GridLayoutSpec, pageWidth: number) {
  const insetX = pageWidth * PAGE_INSET_X;
  const insetY = pageWidth * PAGE_INSET_Y;
  const gap = pageWidth * PAGE_GAP;
  const cellW = (pageWidth - insetX - gap * (layout.cols - 1)) / layout.cols;
  const cellH = cellW / CARD_ASPECT;
  return { insetX, insetY, gap, cellW, cellH };
}

/** 单页宽高比（宽 / 高），保证单格精确保持 8:11 比例。 */
export function pageAspectRatio(layout: GridLayoutSpec): number {
  const { insetY, gap, cellH } = pageCellMetrics(layout, 1);
  const pageH = layout.rows * cellH + (layout.rows - 1) * gap + insetY;
  return 1 / pageH;
}

/** 跨页（左右两页并排）宽高比。 */
export function spreadAspectRatio(layout: GridLayoutSpec): number {
  return pageAspectRatio(layout) * 2;
}

/** 某个卡位（含合并格中间的 gap）的真实宽高比，用于裁剪框与画布对齐。 */
export function slotAspectRatio(
  layout: GridLayoutSpec,
  w = 1,
  h = 1
): number {
  const { cellW, cellH, gap } = pageCellMetrics(layout, 1);
  const width = cellW * w + gap * Math.max(0, w - 1);
  const height = cellH * h + gap * Math.max(0, h - 1);
  return height > 0 ? width / height : CARD_ASPECT;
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
 * 拖拽互换布局算法：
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
