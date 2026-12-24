export interface PageGridSliceParams {
  /** 左/右外边距占整图宽度的百分比（0–20）。 */
  insetX: number;
  /** 上/下外边距占整图高度的百分比（0–20）。 */
  insetY: number;
  /** 列间距占整图宽度的百分比（0–12）。 */
  gapX: number;
  /** 行间距占整图高度的百分比（0–12）。 */
  gapY: number;
}

export interface NormalizedGridCell {
  /** 列索引（0-based）。 */
  col: number;
  /** 行索引（0-based）。 */
  row: number;
  /** 归一化左上角 x（0–1）。 */
  x: number;
  /** 归一化左上角 y（0–1）。 */
  y: number;
  /** 归一化宽度（0–1）。 */
  w: number;
  /** 归一化高度（0–1）。 */
  h: number;
}

/** 适配大多数黑边/白边卡册页截图（例如 3×3 拼图）的默认切分参数。 */
export const DEFAULT_PAGE_SLICE_PARAMS: PageGridSliceParams = {
  insetX: 2.5,
  insetY: 2.5,
  gapX: 1.5,
  gapY: 1.5,
};

const STORAGE_KEY = 'pci_page_slice_params_v1';

export function loadSavedSliceParams(): PageGridSliceParams {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PAGE_SLICE_PARAMS;
    const parsed = JSON.parse(raw) as Partial<PageGridSliceParams>;
    return {
      insetX: clampNum(parsed.insetX, 0, 20, DEFAULT_PAGE_SLICE_PARAMS.insetX),
      insetY: clampNum(parsed.insetY, 0, 20, DEFAULT_PAGE_SLICE_PARAMS.insetY),
      gapX: clampNum(parsed.gapX, 0, 12, DEFAULT_PAGE_SLICE_PARAMS.gapX),
      gapY: clampNum(parsed.gapY, 0, 12, DEFAULT_PAGE_SLICE_PARAMS.gapY),
    };
  } catch {
    return DEFAULT_PAGE_SLICE_PARAMS;
  }
}

export function saveSliceParams(params: PageGridSliceParams): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
  } catch {
    // ignore storage quota errors
  }
}

function clampNum(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

/** 按阅读顺序（先逐行、再逐列）计算整页截图里每个卡槽的归一化矩形 [0..1]。 */
export function computePageGridCells(
  cols: number,
  rows: number,
  params: PageGridSliceParams
): NormalizedGridCell[] {
  const safeCols = Math.max(1, Math.floor(cols));
  const safeRows = Math.max(1, Math.floor(rows));
  const ix = clampNum(params.insetX, 0, 20, 0) / 100;
  const iy = clampNum(params.insetY, 0, 20, 0) / 100;
  const gx = clampNum(params.gapX, 0, 12, 0) / 100;
  const gy = clampNum(params.gapY, 0, 12, 0) / 100;

  const usableW = Math.max(0.1, 1 - ix * 2 - gx * Math.max(0, safeCols - 1));
  const usableH = Math.max(0.1, 1 - iy * 2 - gy * Math.max(0, safeRows - 1));
  const cellW = usableW / safeCols;
  const cellH = usableH / safeRows;

  const cells: NormalizedGridCell[] = [];
  for (let row = 0; row < safeRows; row++) {
    for (let col = 0; col < safeCols; col++) {
      cells.push({
        col,
        row,
        x: ix + col * (cellW + gx),
        y: iy + row * (cellH + gy),
        w: cellW,
        h: cellH,
      });
    }
  }
  return cells;
}

/** 将源 canvas 按归一化网格切分为独立子 canvas，可直接交给 extractFingerprintFromSource 识别。 */
export function sliceCanvasIntoCells(
  source: HTMLCanvasElement,
  cells: NormalizedGridCell[]
): HTMLCanvasElement[] {
  const sw = source.width;
  const sh = source.height;
  return cells.map((cell) => {
    const cx = Math.max(0, Math.round(cell.x * sw));
    const cy = Math.max(0, Math.round(cell.y * sh));
    const cw = Math.max(1, Math.min(sw - cx, Math.round(cell.w * sw)));
    const ch = Math.max(1, Math.min(sh - cy, Math.round(cell.h * sh)));

    const out = document.createElement('canvas');
    out.width = cw;
    out.height = ch;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.drawImage(source, cx, cy, cw, ch, 0, 0, cw, ch);
    return out;
  });
}
