import {
  FINGERPRINT_DIM,
  FINGERPRINT_VERSION,
  decodeCompactCardsTable,
  type CompactCardsTable,
  type FingerprintManifest,
  type LoadedFingerprintIndex,
} from '@binderpage/core/card-fingerprint';
import type { CardLocale } from '@binderpage/core/locales';
import { fingerprintBaseUrl } from './config';

export {
  FINGERPRINT_DIM,
  FINGERPRINT_SAMPLE_H,
  FINGERPRINT_SAMPLE_W,
  FINGERPRINT_VERSION,
  decodeCompactCardsTable,
  encodeCompactCardsTable,
  extractFingerprintFromRgb,
  extractFingerprintFromSource,
  matchFingerprint,
  quantizeFingerprint,
  type CardMatchResult,
  type CompactCardsTable,
  type FingerprintManifest,
  type IndexedCardMeta,
  type LoadedFingerprintIndex,
} from '@binderpage/core/card-fingerprint';

interface StoredCardIndex {
  locale: CardLocale;
  version: number;
  generatedAt: string;
  cards: CompactCardsTable;
  vectors: Int8Array;
}

// --- Native IndexedDB cache (extension-specific) ---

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
