import { fingerprintBaseUrl } from './config';
import type { CardLocale } from './locales';

/**
 * 浏览器本地视觉指纹识卡引擎（与 binderpage/src/lib/card-identifier.ts 严格同算法）：
 * - 缩放到 24 × 32（契合 5:7 TCG 卡面比例）
 * - Y 通道 8×8 网格（64 维）+ Cb/Cr 通道 6×8 网格（96 维）= 160 维单位向量
 * - Int8 量化索引通过原生 IndexedDB 持久化缓存，按 manifest.generatedAt 增量更新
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

const Y_WEIGHT = Math.sqrt(0.55);
const C_WEIGHT = Math.sqrt(0.45);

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
  score: number;
}

interface StoredCardIndex {
  locale: CardLocale;
  version: number;
  generatedAt: string;
  cards: CompactCardsTable;
  vectors: Int8Array;
}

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

export function extractFingerprintFromSource(
  source: HTMLImageElement | HTMLCanvasElement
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

// --- Native IndexedDB cache ---

const DB_NAME = 'pokemon-card-identifier-cache';
const DB_VERSION = 1;
const STORE_NAME = 'cardIndexes';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'locale' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

async function readStoredIndex(
  locale: CardLocale
): Promise<StoredCardIndex | null> {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(locale);
      req.onsuccess = () =>
        resolve((req.result as StoredCardIndex | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeStoredIndex(record: StoredCardIndex): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function hydrateStoredRecord(record: StoredCardIndex): LoadedFingerprintIndex {
  const vectors =
    record.vectors instanceof Int8Array
      ? record.vectors
      : new Int8Array(record.vectors);
  const { ids, cardsById } = decodeCompactCardsTable(record.cards);
  return {
    count: ids.length,
    ids,
    cardsById,
    vectors,
  };
}

const indexCache = new Map<CardLocale, Promise<LoadedFingerprintIndex>>();

export function loadFingerprintIndex(
  locale: CardLocale
): Promise<LoadedFingerprintIndex> {
  const cached = indexCache.get(locale);
  if (cached) return cached;

  const base = fingerprintBaseUrl(locale);
  const request = (async (): Promise<LoadedFingerprintIndex> => {
    const stored = await readStoredIndex(locale);

    let manifest: FingerprintManifest | null = null;
    try {
      const manifestRes = await fetch(`${base}/manifest.json`, {
        cache: 'no-cache',
      });
      if (manifestRes.ok) {
        manifest = (await manifestRes.json()) as FingerprintManifest;
      } else if (manifestRes.status === 404 && !stored) {
        throw new Error(`INDEX_NOT_FOUND:${locale}`);
      }
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith('INDEX_NOT_FOUND:')
      ) {
        throw error;
      }
    }

    if (!manifest) {
      if (stored && stored.version === FINGERPRINT_VERSION) {
        return hydrateStoredRecord(stored);
      }
      throw new Error(`INDEX_NOT_FOUND:${locale}`);
    }

    if (manifest.dim !== FINGERPRINT_DIM) {
      throw new Error(
        `Fingerprint dimension mismatch: expected ${FINGERPRINT_DIM}, got ${manifest.dim}`
      );
    }

    if (
      stored &&
      stored.version === manifest.version &&
      stored.generatedAt === manifest.generatedAt &&
      stored.cards.rows.length === manifest.count &&
      stored.vectors.byteLength === manifest.count * FINGERPRINT_DIM
    ) {
      return hydrateStoredRecord(stored);
    }

    const versionQuery = encodeURIComponent(manifest.generatedAt);
    const [cardsRes, binRes] = await Promise.all([
      fetch(`${base}/cards.json?v=${versionQuery}`),
      fetch(`${base}/index.bin?v=${versionQuery}`),
    ]);
    if (!cardsRes.ok || !binRes.ok) {
      if (stored && stored.version === FINGERPRINT_VERSION) {
        return hydrateStoredRecord(stored);
      }
      throw new Error(`INDEX_INCOMPLETE:${locale}`);
    }

    const [cards, buffer] = await Promise.all([
      cardsRes.json() as Promise<CompactCardsTable>,
      binRes.arrayBuffer(),
    ]);

    const record: StoredCardIndex = {
      locale,
      version: manifest.version,
      generatedAt: manifest.generatedAt,
      cards,
      vectors: new Int8Array(buffer),
    };

    void writeStoredIndex(record);
    return hydrateStoredRecord(record);
  })().catch((error) => {
    indexCache.delete(locale);
    throw error;
  });

  indexCache.set(locale, request);
  return request;
}
