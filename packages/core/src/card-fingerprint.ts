import type { CardLocale } from './locales.js';

/**
 * 视觉指纹识卡核心算法（纯 TypeScript，Node 与浏览器共用同一套像素算法）：
 * - 统一缩放到 24 × 32（契合 5:7 TCG 卡面比例）
 * - Y 通道 8×8 网格（64 维）+ Cb/Cr 通道 6×8 网格（96 维）= 160 维单位向量
 * - Int8 量化存储（每张卡仅 160 字节）
 */

export const FINGERPRINT_VERSION = 1;
export const FINGERPRINT_SAMPLE_W = 24;
export const FINGERPRINT_SAMPLE_H = 32;

const Y_COLS = 8;
const Y_ROWS = 8;
const C_COLS = 6;
const C_ROWS = 8;

const Y_DIM = Y_COLS * Y_ROWS; // 64
const C_DIM = C_COLS * C_ROWS; // 48
export const FINGERPRINT_DIM = Y_DIM + C_DIM * 2; // 160

/** 亮度与色度在最终余弦相似度中的能量权重（合计 1.0）。 */
const Y_WEIGHT = Math.sqrt(0.55);
const C_WEIGHT = Math.sqrt(0.45);

/** 160 维单位向量的量化乘数（乘 360 后夹紧到 [-127, 127]，充分利用 Int8 精度）。 */
const QUANT_SCALE = 360;

export interface FingerprintManifest {
  version: number;
  locale: CardLocale;
  dim: number;
  count: number;
  generatedAt: string;
}

export interface IndexedCardMeta {
  externalId: string;
  name: string;
  setId: string;
  setName: string;
  number: string;
  rarity: string | null;
}

/** 紧凑字典编码的卡牌元数据表（与 index.bin 严格按行号 1:1 对齐）。 */
export interface CompactCardsTable {
  sets: [string, string][];
  rarities: string[];
  rows: [string, string, number, string, number][];
}

export interface LoadedFingerprintIndex {
  count: number;
  ids: string[];
  cardsById: Map<string, IndexedCardMeta>;
  vectors: Int8Array;
}

export interface CardMatchResult {
  externalId: string;
  /** 余弦相似度（0 ~ 1，越高越像）。 */
  score: number;
}

/** 将卡牌元数据数组编码为紧凑字典表（Node 构建脚本使用）。 */
export function encodeCompactCardsTable(
  cards: readonly IndexedCardMeta[]
): CompactCardsTable {
  const setMap = new Map<string, number>();
  const sets: [string, string][] = [];
  const rarityMap = new Map<string, number>();
  const rarities: string[] = [];
  const rows: [string, string, number, string, number][] = [];

  for (const card of cards) {
    const setKey = `${card.setId}\u0000${card.setName}`;
    let setIdx = setMap.get(setKey);
    if (setIdx === undefined) {
      setIdx = sets.length;
      setMap.set(setKey, setIdx);
      sets.push([card.setId, card.setName]);
    }

    let rarityIdx = -1;
    if (card.rarity) {
      const existing = rarityMap.get(card.rarity);
      if (existing === undefined) {
        rarityIdx = rarities.length;
        rarityMap.set(card.rarity, rarityIdx);
        rarities.push(card.rarity);
      } else {
        rarityIdx = existing;
      }
    }

    rows.push([card.externalId, card.name, setIdx, card.number, rarityIdx]);
  }

  return { sets, rarities, rows };
}

/** 将紧凑字典表解码为 externalId 数组与 O(1) 元数据查表。 */
export function decodeCompactCardsTable(table: CompactCardsTable): {
  ids: string[];
  cardsById: Map<string, IndexedCardMeta>;
} {
  const ids: string[] = new Array(table.rows.length);
  const cardsById = new Map<string, IndexedCardMeta>();

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    if (!row) continue;
    const [externalId, name, setIdx, number, rarityIdx] = row;
    const setPair = table.sets[setIdx];
    ids[i] = externalId;
    cardsById.set(externalId, {
      externalId,
      name,
      setId: setPair?.[0] ?? '',
      setName: setPair?.[1] ?? '',
      number,
      rarity: rarityIdx >= 0 ? (table.rarities[rarityIdx] ?? null) : null,
    });
  }

  return { ids, cardsById };
}

function normalizeSegment(
  vec: Float32Array,
  offset: number,
  length: number,
  targetNorm: number
): void {
  let sum = 0;
  for (let i = 0; i < length; i++) {
    sum += vec[offset + i] ?? 0;
  }
  const mean = sum / length;

  let normSq = 0;
  for (let i = 0; i < length; i++) {
    const centered = (vec[offset + i] ?? 0) - mean;
    vec[offset + i] = centered;
    normSq += centered * centered;
  }

  if (normSq < 1e-12) return;
  const scale = targetNorm / Math.sqrt(normSq);
  for (let i = 0; i < length; i++) {
    vec[offset + i] = (vec[offset + i] ?? 0) * scale;
  }
}

/**
 * 从 24 × 32 原始像素缓冲区提取 160 维单位视觉指纹向量。
 * Node（sharp 输出 RGB，stride=3）与浏览器（Canvas ImageData 输出 RGBA，stride=4）共用此函数。
 */
export function extractFingerprintFromRgb(
  pixels: Uint8Array | Uint8ClampedArray,
  stride: 3 | 4
): Float32Array {
  const expected = FINGERPRINT_SAMPLE_W * FINGERPRINT_SAMPLE_H * stride;
  if (pixels.length < expected) {
    throw new Error(
      `Invalid pixel buffer length: expected at least ${expected}, got ${pixels.length}`
    );
  }

  const out = new Float32Array(FINGERPRINT_DIM);

  const yCellW = FINGERPRINT_SAMPLE_W / Y_COLS;
  const yCellH = FINGERPRINT_SAMPLE_H / Y_ROWS;
  const yPixelsPerCell = yCellW * yCellH;

  for (let gy = 0; gy < Y_ROWS; gy++) {
    for (let gx = 0; gx < Y_COLS; gx++) {
      let ySum = 0;
      const startY = gy * yCellH;
      const startX = gx * yCellW;
      for (let py = startY; py < startY + yCellH; py++) {
        for (let px = startX; px < startX + yCellW; px++) {
          const idx = (py * FINGERPRINT_SAMPLE_W + px) * stride;
          const r = pixels[idx] ?? 0;
          const g = pixels[idx + 1] ?? 0;
          const b = pixels[idx + 2] ?? 0;
          ySum += 0.299 * r + 0.587 * g + 0.114 * b;
        }
      }
      out[gy * Y_COLS + gx] = ySum / yPixelsPerCell;
    }
  }

  const cCellW = FINGERPRINT_SAMPLE_W / C_COLS;
  const cCellH = FINGERPRINT_SAMPLE_H / C_ROWS;
  const cPixelsPerCell = cCellW * cCellH;

  for (let gy = 0; gy < C_ROWS; gy++) {
    for (let gx = 0; gx < C_COLS; gx++) {
      let cbSum = 0;
      let crSum = 0;
      const startY = gy * cCellH;
      const startX = gx * cCellW;
      for (let py = startY; py < startY + cCellH; py++) {
        for (let px = startX; px < startX + cCellW; px++) {
          const idx = (py * FINGERPRINT_SAMPLE_W + px) * stride;
          const r = pixels[idx] ?? 0;
          const g = pixels[idx + 1] ?? 0;
          const b = pixels[idx + 2] ?? 0;
          cbSum += -0.168736 * r - 0.331264 * g + 0.5 * b;
          crSum += 0.5 * r - 0.418688 * g - 0.081312 * b;
        }
      }
      const cellIdx = gy * C_COLS + gx;
      out[Y_DIM + cellIdx] = cbSum / cPixelsPerCell;
      out[Y_DIM + C_DIM + cellIdx] = crSum / cPixelsPerCell;
    }
  }

  normalizeSegment(out, 0, Y_DIM, Y_WEIGHT);
  normalizeSegment(out, Y_DIM, C_DIM * 2, C_WEIGHT);

  return out;
}

/** 将 160 维浮点指纹量化为 Int8Array（供离线写盘）。 */
export function quantizeFingerprint(vec: Float32Array): Int8Array {
  const out = new Int8Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    const q = Math.round((vec[i] ?? 0) * QUANT_SCALE);
    out[i] = q > 127 ? 127 : q < -127 ? -127 : q;
  }
  return out;
}

/** 对整语言向量库做精确余弦相似度检索，返回 Top-K 候选。 */
export function matchFingerprint(
  query: Float32Array,
  vectors: Int8Array,
  ids: readonly string[],
  topK = 8
): CardMatchResult[] {
  const dim = FINGERPRINT_DIM;
  const count = Math.min(ids.length, Math.floor(vectors.length / dim));
  if (count === 0 || topK <= 0) return [];

  let qNormSq = 0;
  for (let d = 0; d < dim; d++) {
    const v = query[d] ?? 0;
    qNormSq += v * v;
  }
  const qNorm = Math.sqrt(qNormSq);
  if (qNorm < 1e-9) return [];

  const bestScores = new Float64Array(topK).fill(-2);
  const bestIndices = new Int32Array(topK).fill(-1);
  let filled = 0;
  let minScore = -2;

  for (let i = 0; i < count; i++) {
    const base = i * dim;
    let dot = 0;
    let cNormSq = 0;
    for (let d = 0; d < dim; d++) {
      const cv = vectors[base + d] ?? 0;
      dot += (query[d] ?? 0) * cv;
      cNormSq += cv * cv;
    }
    if (cNormSq === 0) continue;
    const score = dot / (qNorm * Math.sqrt(cNormSq));

    if (filled < topK || score > minScore) {
      let pos = filled < topK ? filled : topK - 1;
      if (filled < topK) filled += 1;
      while (pos > 0 && score > (bestScores[pos - 1] ?? -2)) {
        bestScores[pos] = bestScores[pos - 1] ?? -2;
        bestIndices[pos] = bestIndices[pos - 1] ?? -1;
        pos -= 1;
      }
      bestScores[pos] = score;
      bestIndices[pos] = i;
      minScore = bestScores[filled - 1] ?? -2;
    }
  }

  const results: CardMatchResult[] = [];
  for (let i = 0; i < filled; i++) {
    const idx = bestIndices[i] ?? -1;
    if (idx < 0) continue;
    const externalId = ids[idx];
    if (!externalId) continue;
    results.push({
      externalId,
      score: Math.max(0, Math.min(1, bestScores[i] ?? 0)),
    });
  }
  return results;
}

/** 浏览器端从图片元素 / Canvas / Video 提取指纹。 */
export function extractFingerprintFromSource(
  source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement
): Float32Array {
  const canvas = document.createElement('canvas');
  canvas.width = FINGERPRINT_SAMPLE_W;
  canvas.height = FINGERPRINT_SAMPLE_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, FINGERPRINT_SAMPLE_W, FINGERPRINT_SAMPLE_H);

  const imageData = ctx.getImageData(
    0,
    0,
    FINGERPRINT_SAMPLE_W,
    FINGERPRINT_SAMPLE_H
  );
  return extractFingerprintFromRgb(imageData.data, 4);
}
