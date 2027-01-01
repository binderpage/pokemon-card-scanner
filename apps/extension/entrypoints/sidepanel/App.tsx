import {
  IconAlertTriangle,
  IconBook2,
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconFocus2,
  IconLayoutGrid,
  IconLoader2,
  IconLogout,
  IconPhotoSearch,
  IconPlus,
  IconUser,
  IconX,
} from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type CropConfirmValue,
  type CropStateValue,
  ImageCropDialog,
} from '@/components/template/image-crop-dialog';
import { PageGridScanDialog } from '@/components/template/page-grid-scan-dialog';
import { TemplateGridEditor } from '@/components/template/template-grid-editor';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { GridSizePicker } from '@/components/ui/grid-size-picker';
import { ShortcutKeycaps } from '@/components/ui/shortcut-keycaps';
import {
  SearchableSelect,
  type SearchableOption,
} from '@/components/ui/searchable-select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  type AppendBinderResult,
  ApiRequestError,
  type BindersResponse,
  type RemoteBinderItem,
  type RemoteTemplateDraft,
  type TemplateDraftMutationResult,
  type TemplateSimilarityMatch,
  appendCardsToBinder,
  createBinderWithCards,
  createTemplateDraftWithCards,
  fetchSessionAndBinders,
  fetchTemplateDraftDetail,
  fetchTemplateDrafts,
  placeCardInTemplateSlot,
  saveTemplateDraftItems,
  signOutSession,
  uploadTemplateSlotImage,
} from '@/lib/binderpage-api';
import {
  type TemplateGridItem,
  clearItemCard,
  compressOriginalToDataUrl,
  dataUrlToFile,
  extractOriginalKeyFromUrl,
  resolveOriginalImageUrl,
  serializeTemplateItems,
  newItemId,
  slotAspectRatio,
  validateImageFile,
  withEmptyItems,
} from '@/lib/template-grid';
import {
  type IndexedCardMeta,
  extractFingerprintFromSource,
  loadFingerprintIndex,
  matchFingerprint,
} from '@/lib/card-identifier';
import { IS_DEV, SITE_BASE_URL, cardImageUrl } from '@/lib/config';
import {
  type DetectedPageRegion,
  MICHI_CARD_MATCH_THRESHOLD,
  canvasRegionToFile,
  cropRegionToCanvas,
  detectMichiGridDimensions,
  detectMichiPageRegions,
} from '@/lib/michi-page-detect';
import {
  computePageGridCells,
  loadSavedSliceParams,
} from '@/lib/page-grid-slice';
import {
  CARD_LOCALES,
  CARD_LOCALE_META,
  type CardLocale,
  type GridOption,
  TEMPLATE_GRID_OPTIONS,
} from '@/lib/locales';
import type {
  CapturedCropPayload,
  ExtensionMessage,
  ScanMode,
} from '@/lib/messages';
import { cn } from '@/lib/utils';

interface DisplayMatch {
  externalId: string;
  score: number;
  meta: IndexedCardMeta;
}

type TargetMode = 'binder' | 'template';

interface SavedSelection {
  mode: TargetMode;
  binderId: string;
  templateId: string;
}

interface CachedAccountData {
  authData: BindersResponse;
  drafts: RemoteTemplateDraft[];
}

interface LastPlacedSlot {
  templateId: string;
  itemId: string;
  x: number;
  y: number;
  slotNumber: number;
  prevCard?: TemplateGridItem['card'];
  prevCrop?: TemplateGridItem['crop'];
  prevCount?: number;
}

const SELECTION_STORAGE_KEY = 'pci_last_target_v1';
const ACCOUNT_CACHE_KEY = 'pci_account_cache_v1';
const PENDING_SCAN_RESULT_KEY = 'pci_pending_scan_result_v1';

const RANDOM_DEFAULT_TITLES = [
  '151 Master Set',
  'Prismatic Evolutions Master Set',
  'Evolving Skies Master Set',
  'Crown Zenith Master Set',
  'Paldean Fates Master Set',
  'Surging Sparks Master Set',
  'Twilight Masquerade Master Set',
  'Obsidian Flames Master Set',
  'Destined Rivals Master Set',
  'Journey Together Master Set',
  'Lost Origin Master Set',
  'Silver Tempest Master Set',
  'Base Set Master Set',
  'Shining Fates Master Set',
  'Pikachu',
  'Eevee',
  'Umbreon',
  'Charizard',
  'Gengar',
  'Mew',
  'Rayquaza',
  'Sylveon',
  'Espeon',
  'Mimikyu',
  'Snorlax',
  'Lugia',
  'Gardevoir',
  'Lucario',
  'Wooloo',
  'Psyduck',
  'Dragonite',
  'Bulbasaur',
  'Charmander',
  'Squirtle',
  'Togepi',
  'Mudkip',
  'Rowlet',
] as const;

function resolveDefaultTitle(raw?: string): string {
  const trimmed = raw?.trim();
  if (trimmed) return trimmed;
  return RANDOM_DEFAULT_TITLES[
    Math.floor(Math.random() * RANDOM_DEFAULT_TITLES.length)
  ]!;
}

/** 按阅读顺序（从上到下、从左到右）查找下一个空卡槽；若传入 afterPos 则优先找其后的空槽，否则回绕到首个空槽。 */
function findNextEmptySlot(
  items: TemplateGridItem[],
  afterPos?: { x: number; y: number }
): TemplateGridItem | null {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  if (afterPos) {
    const after = sorted.find(
      (item) =>
        !item.card &&
        (item.y > afterPos.y || (item.y === afterPos.y && item.x > afterPos.x))
    );
    if (after) return after;
  }
  return sorted.find((item) => !item.card) ?? null;
}

/** 计算指定卡槽按阅读顺序的 1-based 编号，与 TemplateGridEditor 内显示保持一致。 */
function slotDisplayNumber(
  items: TemplateGridItem[],
  itemId: string
): number | null {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const idx = sorted.findIndex((item) => item.i === itemId);
  return idx >= 0 ? idx + 1 : null;
}

/** 相似度提示静音签名：仅按命中类型与目标模板 ID 区分，避免同模板百分比微调反复弹窗，升级为 exact 或命中其他模板时会重新提醒。 */
function similarityMatchKey(match: TemplateSimilarityMatch): string {
  return `${match.kind}:${match.id}`;
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ??
    navigator.platform ??
    '';
  return (
    /mac|iphone|ipad|ipod/i.test(platform) ||
    /Mac OS X/i.test(navigator.userAgent)
  );
}

function confidenceMeta(score: number): {
  label: string;
  className: string;
} {
  if (score >= 0.85) {
    return {
      label: 'Strong match',
      className: 'bg-success/15 text-success',
    };
  }
  if (score >= 0.72) {
    return {
      label: 'Possible match',
      className: 'bg-warning/15 text-warning',
    };
  }
  return {
    label: 'Low confidence',
    className: 'bg-muted text-muted-foreground',
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode captured image'));
    img.src = src;
  });
}

async function cropCapturedPayload(
  payload: CapturedCropPayload
): Promise<{ canvas: HTMLCanvasElement; previewUrl: string }> {
  const img = await loadImage(payload.screenshotDataUrl);
  const scaleX = img.naturalWidth / Math.max(1, payload.rect.viewportWidth);
  const scaleY = img.naturalHeight / Math.max(1, payload.rect.viewportHeight);

  const sx = Math.max(0, Math.round(payload.rect.x * scaleX));
  const sy = Math.max(0, Math.round(payload.rect.y * scaleY));
  const sw = Math.min(
    img.naturalWidth - sx,
    Math.max(1, Math.round(payload.rect.width * scaleX))
  );
  const sh = Math.min(
    img.naturalHeight - sy,
    Math.max(1, Math.round(payload.rect.height * scaleY))
  );

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

  return {
    canvas,
    previewUrl: canvas.toDataURL('image/jpeg', 0.85),
  };
}

function resolveLastOccupiedPage(binder: RemoteBinderItem): number {
  for (let i = binder.pages.length - 1; i >= 0; i--) {
    const p = binder.pages[i];
    if (p && p.cardCount > 0) return p.index;
  }
  return 0;
}

/** 获取当前激活标签页的 http(s) URL 作为新建模板的默认 sourceUrl（超出后端 400 字符上限时尝试去除查询参数）。 */
async function getActiveTabSourceUrl(): Promise<string | undefined> {
  try {
    const [active] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    const raw = active?.url?.trim();
    if (!raw) return undefined;
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    if (raw.length <= 400) return raw;
    const stripped = `${parsed.origin}${parsed.pathname}`;
    return stripped.length <= 400 ? stripped : undefined;
  } catch {
    return undefined;
  }
}

export default function App() {
  // Auth, binders & template drafts
  const [authData, setAuthData] = useState<BindersResponse | null>(null);
  const [drafts, setDrafts] = useState<RemoteTemplateDraft[]>([]);
  const [authLoading, setAuthLoading] = useState(true);
  const [loggingIn, setLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const hasCachedAccountRef = useRef(false);

  // Remembered target selection
  const [targetMode, setTargetMode] = useState<TargetMode>('binder');
  const [selectedBinderId, setSelectedBinderId] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [newBinderGrid, setNewBinderGrid] = useState<GridOption>(
    TEMPLATE_GRID_OPTIONS[0]!
  );
  const [newTemplateGrid, setNewTemplateGrid] = useState<GridOption>(
    TEMPLATE_GRID_OPTIONS[0]!
  );
  const [storageReady, setStorageReady] = useState(false);

  // Scanning & matching
  const [locale, setLocale] = useState<CardLocale>('en');
  const [scanning, setScanning] = useState(false);
  const [matching, setMatching] = useState(false);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [indexCount, setIndexCount] = useState<number | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [matches, setMatches] = useState<DisplayMatch[]>([]);
  const [selectedMatchIdx, setSelectedMatchIdx] = useState(0);
  const [copiedId, setCopiedId] = useState(false);

  const lastFingerprintRef = useRef<Float32Array | null>(null);

  // Add / Create action feedback
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [binderResult, setBinderResult] = useState<AppendBinderResult | null>(
    null
  );
  const [templateResult, setTemplateResult] =
    useState<TemplateDraftMutationResult | null>(null);

  // Template Grid Editor, Direct-Place & Image Crop
  const [draftItems, setDraftItems] = useState<TemplateGridItem[]>([]);
  const draftItemsRef = useRef<TemplateGridItem[]>([]);
  draftItemsRef.current = draftItems;
  const draftFetchSeqRef = useRef(0);
  const draftSaveSeqRef = useRef(0);
  const draftMutationQueueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueueDraftMutation = useCallback((task: () => Promise<void>) => {
    const next = draftMutationQueueRef.current.then(task, task);
    draftMutationQueueRef.current = next.catch(() => {});
    return next;
  }, []);
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null);
  const [targetSlotId, setTargetSlotId] = useState<string | null>(null);
  const [lastPlacedSlot, setLastPlacedSlot] = useState<LastPlacedSlot | null>(
    null
  );
  const [similarityMatch, setSimilarityMatch] =
    useState<TemplateSimilarityMatch | null>(null);
  const [dismissedSimilarityKey, setDismissedSimilarityKey] = useState<
    string | null
  >(null);
  const createdDraftSimilarityRef = useRef<{
    id: string;
    match: TemplateSimilarityMatch | null;
  } | null>(null);
  const lastPlacedSlotRef = useRef<LastPlacedSlot | null>(null);
  lastPlacedSlotRef.current = lastPlacedSlot;
  const pendingScanSlotRef = useRef<TemplateGridItem | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetItemRef = useRef<TemplateGridItem | null>(null);
  const [cropSession, setCropSession] = useState<{
    item: TemplateGridItem;
    imageSrc: string;
    originalDataUrl: string | null;
    originalKey: string | null;
    name: string;
    aspect: number;
    initialCrop?: CropStateValue;
  } | null>(null);
  const [pageScanSession, setPageScanSession] = useState<{
    canvas: HTMLCanvasElement;
    previewUrl: string;
    sourceUrl: string;
    cols?: number;
    rows?: number;
  } | null>(null);
  const [fillingPage, setFillingPage] = useState(false);

  const isMac = useMemo(() => isMacPlatform(), []);
  const [scanShortcut, setScanShortcut] = useState(
    isMac ? '⌥⇧A' : 'Alt+Shift+A'
  );

  const selectedBinder = useMemo(
    () => authData?.items.find((b) => b.id === selectedBinderId) ?? null,
    [authData, selectedBinderId]
  );

  const selectedDraft = useMemo(
    () => drafts.find((d) => d.id === selectedTemplateId) ?? null,
    [drafts, selectedTemplateId]
  );

  const isTemplateWorkbench = Boolean(authData && targetMode === 'template');

  const skipNextDraftFetchIdRef = useRef<string | null>(null);
  const pendingAutoCreateDraftRef = useRef<{ title?: string } | null>(null);
  const [artSearchTargetItemId, setArtSearchTargetItemId] = useState<
    string | null
  >(null);
  const artSearchTargetItemIdRef = useRef<string | null>(null);
  artSearchTargetItemIdRef.current = artSearchTargetItemId;

  // 供异步识卡回调读取最新模板上下文，避免闭包陈旧值
  const templateContextRef = useRef({
    isTemplateWorkbench,
    selectedDraft,
    targetSlotId,
    isPro: Boolean(authData?.isPro),
    newTemplateGrid,
  });
  templateContextRef.current = {
    isTemplateWorkbench,
    selectedDraft,
    targetSlotId,
    isPro: Boolean(authData?.isPro),
    newTemplateGrid,
  };

  // 读取 Chrome 实际绑定的快捷键（自动适配系统符号及用户在 chrome://extensions/shortcuts 里的自定义键位）
  useEffect(() => {
    chrome.commands?.getAll?.((commands) => {
      const scanCmd = commands.find((cmd) => cmd.name === 'scan-card');
      if (scanCmd?.shortcut) {
        setScanShortcut(scanCmd.shortcut);
      }
    });
  }, []);

  useEffect(() => {
    chrome.storage.local.get(
      [SELECTION_STORAGE_KEY, ACCOUNT_CACHE_KEY],
      (res) => {
        const saved = res[SELECTION_STORAGE_KEY] as
          | Partial<SavedSelection>
          | undefined;
        // 优先用本地缓存秒开登录态与列表，避免每次打开侧边栏都卡在 Checking session
        const cached = res[ACCOUNT_CACHE_KEY] as
          | Partial<CachedAccountData>
          | undefined;
        const cachedDrafts =
          cached?.authData?.user?.id && Array.isArray(cached.drafts)
            ? cached.drafts
            : null;
        if (cached?.authData?.user?.id) {
          hasCachedAccountRef.current = true;
          setAuthData(cached.authData);
          setDrafts(cachedDrafts ?? []);
          setAuthLoading(false);
        }

        if (saved?.mode === 'binder' || saved?.mode === 'template') {
          setTargetMode(saved.mode);
        }
        if (typeof saved?.binderId === 'string') {
          setSelectedBinderId(saved.binderId);
        }
        if (typeof saved?.templateId === 'string') {
          // 若本地已有草稿缓存且旧 templateId 已发布或删除，直接回退到有效草稿或空值，避免请求失效 draftId 报错
          if (cachedDrafts) {
            const validSaved = cachedDrafts.some(
              (d) => d.id === saved.templateId
            );
            setSelectedTemplateId(
              validSaved ? saved.templateId : (cachedDrafts[0]?.id ?? '')
            );
          } else {
            setSelectedTemplateId(saved.templateId);
          }
        }

        setStorageReady(true);
      }
    );
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    const payload: SavedSelection = {
      mode: targetMode,
      binderId: selectedBinderId,
      templateId: selectedTemplateId,
    };
    void chrome.storage.local.set({ [SELECTION_STORAGE_KEY]: payload });
  }, [storageReady, targetMode, selectedBinderId, selectedTemplateId]);

  const refreshAccountData = useCallback(async (silent = false) => {
    if (!silent) {
      setAuthLoading(true);
    }
    setAuthError(null);
    try {
      const [bindersRes, draftsRes] = await Promise.all([
        fetchSessionAndBinders(),
        fetchTemplateDrafts(),
      ]);
      setAuthData(bindersRes);
      const nextDrafts = draftsRes?.items ?? [];
      setDrafts(nextDrafts);

      if (bindersRes) {
        void chrome.storage.local.set({
          [ACCOUNT_CACHE_KEY]: {
            authData: bindersRes,
            drafts: nextDrafts,
          } satisfies CachedAccountData,
        });
      } else {
        void chrome.storage.local.remove(ACCOUNT_CACHE_KEY);
      }

      if (bindersRes && bindersRes.items.length > 0) {
        setSelectedBinderId((prev) => {
          if (
            prev &&
            bindersRes.items.some((b) => b.id === prev && !b.locked)
          ) {
            return prev;
          }
          const firstUnlocked = bindersRes.items.find((b) => !b.locked);
          return firstUnlocked?.id ?? bindersRes.items[0]?.id ?? '';
        });
      } else {
        setSelectedBinderId('');
      }

      if (nextDrafts.length > 0) {
        setSelectedTemplateId((prev) => {
          if (prev && nextDrafts.some((d) => d.id === prev)) {
            return prev;
          }
          return nextDrafts[0]?.id ?? '';
        });
      } else {
        setSelectedTemplateId('');
      }
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to connect to BinderPage'
      );
    } finally {
      if (!silent) {
        setAuthLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    // 命中缓存时静默刷新；指纹索引延后到登录态同步完成后再后台预热，避免抢占首屏带宽
    void refreshAccountData(hasCachedAccountRef.current).finally(() => {
      void loadFingerprintIndex('en').catch(() => {});
    });
  }, [storageReady, refreshAccountData]);

  /** 模板模式下：扫描命中后立即乐观落位（0ms 上屏），后台同步落库并在失败时自动回滚。 */
  const placeMatchIntoTemplateSlot = useCallback(
    async (
      draft: RemoteTemplateDraft,
      targetSlot: TemplateGridItem,
      match: DisplayMatch,
      cardLocale: CardLocale,
      opts: {
        isHotSwap: boolean;
        prevSnapshot?: {
          prevCard?: TemplateGridItem['card'];
          prevCrop?: TemplateGridItem['crop'];
          prevCount?: number;
        };
      }
    ) => {
      const saveSeq = ++draftSaveSeqRef.current;
      const prevItems = draftItemsRef.current;
      const prevTargetSlotId = templateContextRef.current.targetSlotId;
      const prevLastPlaced = lastPlacedSlotRef.current;
      const wasEmpty = !targetSlot.card;

      // 1. 立即用本地识别出的卡面信息乐观落位，不等后端往返
      const optimisticCard = {
        id: -saveSeq,
        name: match.meta.name,
        image: cardImageUrl(match.externalId, cardLocale),
        setName: match.meta.setName,
        number: match.meta.number,
        rarity: match.meta.rarity ?? null,
      };
      const optimisticItems = prevItems.map((it) =>
        it.i === targetSlot.i
          ? {
              ...it,
              card: optimisticCard,
              crop: undefined,
              count: undefined,
            }
          : it
      );
      draftItemsRef.current = optimisticItems;
      setDraftItems(optimisticItems);

      const optimisticSlotNumber =
        slotDisplayNumber(optimisticItems, targetSlot.i) ?? 1;
      const optimisticLastPlaced: LastPlacedSlot = {
        templateId: draft.id,
        itemId: targetSlot.i,
        x: targetSlot.x,
        y: targetSlot.y,
        slotNumber: optimisticSlotNumber,
        prevCard: opts.isHotSwap
          ? opts.prevSnapshot?.prevCard
          : targetSlot.card,
        prevCrop: opts.isHotSwap
          ? opts.prevSnapshot?.prevCrop
          : targetSlot.crop,
        prevCount: opts.isHotSwap
          ? opts.prevSnapshot?.prevCount
          : targetSlot.count,
      };
      lastPlacedSlotRef.current = optimisticLastPlaced;
      setLastPlacedSlot(optimisticLastPlaced);

      if (!opts.isHotSwap) {
        const nextEmpty = findNextEmptySlot(optimisticItems, {
          x: targetSlot.x,
          y: targetSlot.y,
        });
        setTargetSlotId(nextEmpty?.i ?? null);
      }

      if (wasEmpty) {
        setDrafts((prev) =>
          prev.map((d) =>
            d.id === draft.id
              ? {
                  ...d,
                  cardCount: d.cardCount + 1,
                  emptySlots: Math.max(0, d.emptySlots - 1),
                }
              : d
          )
        );
      }

      setActionError(null);
      setTemplateResult(null);

      // 2. 串行排队写入服务端，防止连续快扫并发覆盖 D1，并按乐观 ID 静默回填真实 cardId
      await enqueueDraftMutation(async () => {
        try {
          const res = await placeCardInTemplateSlot({
            templateId: draft.id,
            itemId: targetSlot.i,
            x: targetSlot.x,
            y: targetSlot.y,
            card: { locale: cardLocale, externalId: match.externalId },
          });

          const stillOnDraft =
            templateContextRef.current.selectedDraft?.id === draft.id;

          if (stillOnDraft) {
            const syncedItems = draftItemsRef.current.map((it) => {
              if (it.card?.id !== optimisticCard.id) return it;
              return {
                ...it,
                i: res.itemId || it.i,
                card: {
                  ...it.card,
                  id: res.cardId,
                },
              };
            });
            draftItemsRef.current = syncedItems;
            setDraftItems(syncedItems);

            if (saveSeq === draftSaveSeqRef.current) {
              const placedItem =
                syncedItems.find((it) => it.i === res.itemId) ??
                syncedItems.find((it) => it.x === res.x && it.y === res.y);
              if (placedItem) {
                const syncedLastPlaced: LastPlacedSlot = {
                  ...optimisticLastPlaced,
                  itemId: placedItem.i,
                  x: placedItem.x,
                  y: placedItem.y,
                  slotNumber:
                    slotDisplayNumber(syncedItems, placedItem.i) ??
                    optimisticSlotNumber,
                };
                lastPlacedSlotRef.current = syncedLastPlaced;
                setLastPlacedSlot(syncedLastPlaced);
              }
            }
            // enqueueDraftMutation 保证同草稿写入严格 FIFO 串行，只要仍在当前草稿就同步最新服务端检测结果，
            // 避免后续排队写入失败回滚时丢失前一次成功的相似度提示。
            if (res.similarityMatch !== undefined) {
              setSimilarityMatch(res.similarityMatch);
            }
          }

          if (saveSeq === draftSaveSeqRef.current || !stillOnDraft) {
            setDrafts((prev) =>
              prev.map((d) =>
                d.id === draft.id
                  ? {
                      ...d,
                      cardCount: res.cardCount,
                      emptySlots: res.emptySlots,
                      updatedAt: res.updatedAt,
                    }
                  : d
              )
            );
          }
        } catch (err) {
          const stillOnDraft =
            templateContextRef.current.selectedDraft?.id === draft.id;
          // 按乐观临时 ID 精准回滚该槽位，避免吞错或误伤后续已成功的快扫槽位
          if (stillOnDraft) {
            const rolledBackItems = draftItemsRef.current.map((it) => {
              if (it.card?.id !== optimisticCard.id) return it;
              if (targetSlot.card) {
                return {
                  ...it,
                  card: targetSlot.card,
                  crop: targetSlot.crop,
                  count: targetSlot.count,
                };
              }
              const { card: _c, crop: _cr, count: _cnt, ...rest } = it;
              return rest;
            });
            draftItemsRef.current = rolledBackItems;
            setDraftItems(rolledBackItems);

            if (saveSeq === draftSaveSeqRef.current) {
              lastPlacedSlotRef.current = prevLastPlaced;
              setLastPlacedSlot(prevLastPlaced);
              setTargetSlotId(prevTargetSlotId);
            }
          }
          if (wasEmpty) {
            setDrafts((prev) =>
              prev.map((d) =>
                d.id === draft.id
                  ? {
                      ...d,
                      cardCount: Math.max(0, d.cardCount - 1),
                      emptySlots: d.emptySlots + 1,
                    }
                  : d
              )
            );
          }
          if (err instanceof ApiRequestError && err.status === 401) {
            setAuthData(null);
            setDrafts([]);
          }
          setActionError(
            err instanceof Error ? err.message : 'Failed to place card in slot'
          );
        }
      });
    },
    [enqueueDraftMutation]
  );

  const runMatchWithFingerprint = useCallback(
    async (
      fp: Float32Array,
      targetLocale: CardLocale,
      reason: 'scan' | 'locale' = 'scan',
      precomputed?: {
        matches: DisplayMatch[];
        elapsedMs: number;
        indexCount: number;
      }
    ) => {
      setMatching(true);
      setScanError(null);
      setActionError(null);
      setBinderResult(null);
      setTemplateResult(null);
      let resolved: DisplayMatch[] = [];
      try {
        if (precomputed) {
          resolved = precomputed.matches;
          setElapsedMs(precomputed.elapsedMs);
          setIndexCount(precomputed.indexCount);
        } else {
          const started = performance.now();
          const index = await loadFingerprintIndex(targetLocale);
          const rawMatches = matchFingerprint(fp, index.vectors, index.ids, 6);
          setElapsedMs(Math.round(performance.now() - started));
          setIndexCount(index.count);

          for (const item of rawMatches) {
            const meta = index.cardsById.get(item.externalId);
            if (meta) {
              resolved.push({
                externalId: item.externalId,
                score: item.score,
                meta,
              });
            }
          }
        }
        setMatches(resolved);
        setSelectedMatchIdx(0);
      } catch (err) {
        setMatches([]);
        setScanError(
          err instanceof Error
            ? err.message
            : `Failed to load ${targetLocale.toUpperCase()} card index`
        );
        return;
      } finally {
        setMatching(false);
      }

      const {
        isTemplateWorkbench: inTemplate,
        selectedDraft: curDraft,
        targetSlotId: curTargetId,
        newTemplateGrid: gridOpt,
      } = templateContextRef.current;

      if (!inTemplate || !resolved[0]) return;

      if (reason === 'scan') {
        const pendingAutoCreate = pendingAutoCreateDraftRef.current;
        pendingAutoCreateDraftRef.current = null;
        let targetDraft = curDraft;
        if (pendingAutoCreate || !targetDraft) {
          try {
            const sourceUrl = await getActiveTabSourceUrl();
            const title = resolveDefaultTitle(pendingAutoCreate?.title);
            const createdRes = await createTemplateDraftWithCards({
              title,
              cols: gridOpt.cols,
              rows: gridOpt.rows,
              cards: [],
              sourceUrl,
            });
            const nextDraft: RemoteTemplateDraft = {
              id: createdRes.id,
              title,
              cols: gridOpt.cols,
              rows: gridOpt.rows,
              cardCount: createdRes.cardCount,
              emptySlots: gridOpt.cols * gridOpt.rows,
              editUrl: createdRes.editUrl,
              updatedAt: new Date().toISOString(),
            };
            const emptyGrid = withEmptyItems([], {
              cols: gridOpt.cols,
              rows: gridOpt.rows,
            });
            createdDraftSimilarityRef.current = {
              id: createdRes.id,
              match: createdRes.similarityMatch ?? null,
            };
            skipNextDraftFetchIdRef.current = createdRes.id;
            templateContextRef.current.selectedDraft = nextDraft;
            draftItemsRef.current = emptyGrid;
            setDraftItems(emptyGrid);
            setDrafts((prev) => [
              nextDraft,
              ...prev.filter((d) => d.id !== nextDraft.id),
            ]);
            setSelectedTemplateId(nextDraft.id);
            targetDraft = nextDraft;
          } catch (err) {
            if (err instanceof ApiRequestError && err.status === 401) {
              setAuthData(null);
              setDrafts([]);
            }
            setActionError(
              err instanceof Error
                ? err.message
                : 'Failed to create template draft'
            );
            return;
          }
        }
        const requested = pendingScanSlotRef.current;
        pendingScanSlotRef.current = null;
        const currentItems = draftItemsRef.current;
        const targetSlot =
          (requested
            ? (currentItems.find((it) => it.i === requested.i) ??
              currentItems.find(
                (it) => it.x === requested.x && it.y === requested.y
              ))
            : null) ??
          (curTargetId
            ? currentItems.find((it) => it.i === curTargetId && !it.card)
            : null) ??
          findNextEmptySlot(currentItems);

        if (!targetSlot) {
          setActionError(
            'Template draft is full — hover a slot and click Rescan to replace it.'
          );
          return;
        }
        await placeMatchIntoTemplateSlot(
          targetDraft,
          targetSlot,
          resolved[0],
          targetLocale,
          { isHotSwap: false }
        );
      } else if (reason === 'locale') {
        if (!curDraft) return;
        const activePlaced = lastPlacedSlotRef.current;
        if (!activePlaced || activePlaced.templateId !== curDraft.id) return;
        const currentItems = draftItemsRef.current;
        const targetSlot =
          currentItems.find((it) => it.i === activePlaced.itemId) ??
          currentItems.find(
            (it) => it.x === activePlaced.x && it.y === activePlaced.y
          );
        if (!targetSlot) return;
        await placeMatchIntoTemplateSlot(
          curDraft,
          targetSlot,
          resolved[0],
          targetLocale,
          {
            isHotSwap: true,
            prevSnapshot: {
              prevCard: activePlaced.prevCard,
              prevCrop: activePlaced.prevCrop,
              prevCount: activePlaced.prevCount,
            },
          }
        );
      }
    },
    [placeMatchIntoTemplateSlot]
  );

  /** 模板模式下：整页截图后纯本地检测 Michi 合并格与缝隙，高置信度 1×1 格识别为宝可梦卡，其余格与合并格在 Pro 下裁图上传并保存布局。 */
  const runDirectTemplatePageScan = useCallback(
    async (
      canvas: HTMLCanvasElement,
      draft: RemoteTemplateDraft,
      targetLocale: CardLocale,
      opts?: { created?: boolean }
    ) => {
      setFillingPage(true);
      setScanError(null);
      setActionError(null);
      setTemplateResult(null);
      setMatches([]);
      setLastPlacedSlot(null);
      try {
        const sliceParams = loadSavedSliceParams();
        const index = await loadFingerprintIndex(targetLocale);

        if (templateContextRef.current.selectedDraft?.id !== draft.id) {
          return;
        }

        // 先加载指纹索引，再在合并检测前执行 1×1 卡牌优先守卫：
        // - 高置信度（>= 阈值）的单格强制锁定为 1×1，绝不参与合并；
        // - 同时缓存每格的 top-1 匹配结果，最终凡是 1×1 的格子一律按匹配卡牌填入，不上传截图。
        const topMatchByCell = new Map<string, DisplayMatch>();
        const regions = detectMichiPageRegions(
          canvas,
          draft.cols,
          draft.rows,
          sliceParams,
          (x, y, rect) => {
            const sub = cropRegionToCanvas(canvas, rect);
            try {
              const fp = extractFingerprintFromSource(sub);
              const top = matchFingerprint(fp, index.vectors, index.ids, 1)[0];
              const meta = top
                ? index.cardsById.get(top.externalId)
                : undefined;
              if (top && meta) {
                topMatchByCell.set(`${x}:${y}`, {
                  externalId: top.externalId,
                  score: top.score,
                  meta,
                });
                return top.score >= MICHI_CARD_MATCH_THRESHOLD;
              }
              return false;
            } finally {
              sub.width = 0;
              sub.height = 0;
            }
          }
        );

        type ClassifiedRegion =
          | { kind: 'artwork'; region: DetectedPageRegion }
          | { kind: 'card'; region: DetectedPageRegion; match: DisplayMatch };

        const classified: ClassifiedRegion[] = [];
        for (const region of regions) {
          if (region.w > 1 || region.h > 1) {
            classified.push({ kind: 'artwork', region });
            continue;
          }
          const hit = topMatchByCell.get(`${region.x}:${region.y}`);
          if (hit) {
            classified.push({ kind: 'card', region, match: hit });
          }
        }

        const isPro = templateContextRef.current.isPro;
        const hasMerged = regions.some((r) => r.w > 1 || r.h > 1);
        const artworkItems = classified.filter(
          (c): c is { kind: 'artwork'; region: DetectedPageRegion } =>
            c.kind === 'artwork'
        );
        const cardItems = classified.filter(
          (
            c
          ): c is {
            kind: 'card';
            region: DetectedPageRegion;
            match: DisplayMatch;
          } => c.kind === 'card'
        );

        if (cardItems.length === 0 && artworkItems.length === 0) {
          setScanError('No matching cards found on the scanned page.');
          return;
        }

        // Pro 用户：并发 2 裁剪并上传所有合并格 / 低置信度自定义插画格
        const uploadedCards = new Map<
          string,
          NonNullable<TemplateGridItem['card']>
        >();
        let uploadFailedCount = 0;
        if (isPro && artworkItems.length > 0) {
          let cursor = 0;
          const uploadWorker = async () => {
            while (cursor < artworkItems.length) {
              const idx = cursor++;
              const item = artworkItems[idx]!;
              const { region } = item;
              const sub = cropRegionToCanvas(canvas, region.cropRect);
              try {
                const file = await canvasRegionToFile(
                  sub,
                  `michi-${region.x}-${region.y}`,
                  1000,
                  0.9
                );
                const uploaded = await uploadTemplateSlotImage({
                  file,
                  name: 'Custom art',
                });
                uploadedCards.set(
                  `${region.x}:${region.y}:${region.w}:${region.h}`,
                  uploaded.card
                );
              } catch {
                uploadFailedCount += 1;
              } finally {
                sub.width = 0;
                sub.height = 0;
              }
            }
          };
          await Promise.all(
            Array.from({ length: Math.min(2, artworkItems.length) }, () =>
              uploadWorker()
            )
          );
        }

        if (templateContextRef.current.selectedDraft?.id !== draft.id) {
          return;
        }

        // Pro 用户：若存在合并格或已上传的自定义图，先持久化完整 w×h 布局与自定义 cardId，再逐格落位 1×1 宝可梦卡
        if (isPro && (hasMerged || uploadedCards.size > 0)) {
          const layoutItems: TemplateGridItem[] = regions.map((r) => {
            const key = `${r.x}:${r.y}:${r.w}:${r.h}`;
            const uploaded = uploadedCards.get(key);
            const existing = draftItemsRef.current.find(
              (it) =>
                it.x === r.x && it.y === r.y && it.w === r.w && it.h === r.h
            );
            return {
              i: existing?.i ?? newItemId(),
              x: r.x,
              y: r.y,
              w: r.w,
              h: r.h,
              ...(uploaded ? { card: uploaded } : {}),
            };
          });
          draftItemsRef.current = layoutItems;
          setDraftItems(layoutItems);

          await enqueueDraftMutation(async () => {
            const res = await saveTemplateDraftItems({
              templateId: draft.id,
              items: serializeTemplateItems(layoutItems),
            });
            if (templateContextRef.current.selectedDraft?.id !== draft.id) {
              return;
            }
            const persisted = withEmptyItems(res.items, {
              cols: draft.cols,
              rows: draft.rows,
            });
            draftItemsRef.current = persisted;
            setDraftItems(persisted);
            if (res.similarityMatch !== undefined) {
              setSimilarityMatch(res.similarityMatch);
            }
            setDrafts((prev) =>
              prev.map((d) =>
                d.id === res.id
                  ? {
                      ...d,
                      cardCount: res.cardCount,
                      emptySlots: res.emptySlots,
                      updatedAt: res.updatedAt,
                    }
                  : d
              )
            );
          });
        }

        // 逐格将 1×1 匹配卡乐观落位到 Grid，服务端由 enqueueDraftMutation 严格串行排队将 externalId 解析为真实 cardId
        const placements: Promise<void>[] = [];
        for (const item of cardItems) {
          if (templateContextRef.current.selectedDraft?.id !== draft.id) break;
          const targetSlot = draftItemsRef.current.find(
            (it) => it.x === item.region.x && it.y === item.region.y
          );
          if (!targetSlot) continue;
          placements.push(
            placeMatchIntoTemplateSlot(
              draft,
              targetSlot,
              item.match,
              targetLocale,
              { isHotSwap: false }
            )
          );
        }
        await Promise.all(placements);

        if (templateContextRef.current.selectedDraft?.id !== draft.id) {
          return;
        }
        setLastPlacedSlot(null);

        if (!isPro && (hasMerged || artworkItems.length > 0)) {
          setActionError(
            cardItems.length > 0
              ? 'Merged slots & custom artwork require Pro. Matched Pokémon cards were placed.'
              : 'Merged slots & custom artwork require Pro. Upgrade on BinderPage to unlock.'
          );
        } else if (uploadFailedCount > 0) {
          setActionError(
            `${uploadFailedCount} custom artwork slot${uploadFailedCount > 1 ? 's' : ''} failed to upload.`
          );
        }

        setTemplateResult({
          id: draft.id,
          status: 'draft',
          created: opts?.created,
          cardCount: draftItemsRef.current.filter((it) => Boolean(it.card))
            .length,
          skippedCount: 0,
          editUrl: draft.editUrl,
        });
      } catch (err) {
        setScanError(
          err instanceof Error
            ? err.message
            : 'Failed to scan page into template grid'
        );
      } finally {
        setFillingPage(false);
      }
    },
    [enqueueDraftMutation, placeMatchIntoTemplateSlot]
  );

  const processScanPayload = useCallback(
    async (payload: CapturedCropPayload) => {
      setScanning(false);
      setScanError(null);
      setMatching(true);
      try {
        const { canvas, previewUrl } = await cropCapturedPayload(payload);
        const requestedMode: ScanMode = payload.mode ?? 'auto';

        let resolvedAsPage = requestedMode === 'page';
        let detectedGrid: ReturnType<typeof detectMichiGridDimensions> | null =
          null;
        let precomputedFp: Float32Array | null = null;
        let precomputedSingleMatch: {
          matches: DisplayMatch[];
          elapsedMs: number;
          indexCount: number;
        } | null = null;

        if (requestedMode === 'auto') {
          const started = performance.now();
          const index = await loadFingerprintIndex(locale);
          precomputedFp = extractFingerprintFromSource(canvas);
          const rawMatches = matchFingerprint(
            precomputedFp,
            index.vectors,
            index.ids,
            6
          );
          const resolvedMatches: DisplayMatch[] = [];
          for (const item of rawMatches) {
            const meta = index.cardsById.get(item.externalId);
            if (meta) {
              resolvedMatches.push({
                externalId: item.externalId,
                score: item.score,
                meta,
              });
            }
          }
          precomputedSingleMatch = {
            matches: resolvedMatches,
            elapsedMs: Math.round(performance.now() - started),
            indexCount: index.count,
          };
          const singleScore = rawMatches[0]?.score ?? 0;

          // 1. 整图高置信度直接命中单卡（>= 0.78）：直接走单卡流程
          // 2. 否则尺寸足够时检测网格缝隙，自动判断是否为整页卡册
          if (singleScore < 0.78 && canvas.width >= 160 && canvas.height >= 160) {
            detectedGrid = detectMichiGridDimensions(
              canvas,
              TEMPLATE_GRID_OPTIONS
            );
            const aspect = canvas.width / Math.max(1, canvas.height);

            if (
              detectedGrid.score >= 0.72 ||
              (aspect >= 0.95 && detectedGrid.score >= 0.65)
            ) {
              resolvedAsPage = true;
            } else if (detectedGrid.score >= 0.45) {
              const sliceParams = loadSavedSliceParams();
              const sampleCells = computePageGridCells(
                detectedGrid.cols,
                detectedGrid.rows,
                sliceParams
              );
              let cardCellHits = 0;
              const minCellScore = Math.max(0.74, singleScore + 0.04);
              for (const cell of sampleCells) {
                const sub = cropRegionToCanvas(canvas, {
                  x: Math.round(cell.x * canvas.width),
                  y: Math.round(cell.y * canvas.height),
                  width: Math.max(1, Math.round(cell.w * canvas.width)),
                  height: Math.max(1, Math.round(cell.h * canvas.height)),
                });
                try {
                  const cellFp = extractFingerprintFromSource(sub);
                  const cellTop = matchFingerprint(
                    cellFp,
                    index.vectors,
                    index.ids,
                    1
                  )[0];
                  if (cellTop && cellTop.score >= minCellScore) {
                    cardCellHits += 1;
                    if (cardCellHits >= 2) break;
                  }
                } finally {
                  sub.width = 0;
                  sub.height = 0;
                }
              }
              if (cardCellHits >= 2) {
                resolvedAsPage = true;
              }
            }
          }
        }

        if (resolvedAsPage) {
          setMatching(false);
          const pendingAutoCreate = pendingAutoCreateDraftRef.current;
          pendingAutoCreateDraftRef.current = null;
          const detected =
            detectedGrid ??
            detectMichiGridDimensions(canvas, TEMPLATE_GRID_OPTIONS);
          const {
            isTemplateWorkbench: inTemplate,
            selectedDraft: curDraft,
            newTemplateGrid: fallbackGrid,
          } = templateContextRef.current;
          if (inTemplate) {
            const resolvedCols =
              detected.score >= 0.45 ? detected.cols : fallbackGrid.cols;
            const resolvedRows =
              detected.score >= 0.45 ? detected.rows : fallbackGrid.rows;

            const curGridScore = curDraft
              ? (detected.scoresByKey[`${curDraft.cols}x${curDraft.rows}`] ??
                0)
              : 0;
            const strongGridMismatch =
              Boolean(curDraft) &&
              (detected.cols !== curDraft!.cols ||
                detected.rows !== curDraft!.rows) &&
              detected.score >= 0.65 &&
              detected.score - curGridScore >= 0.18;

            let targetDraft = curDraft;
            let autoCreated = false;
            if (pendingAutoCreate || !targetDraft || strongGridMismatch) {
              setFillingPage(true);
              try {
                const title = resolveDefaultTitle(pendingAutoCreate?.title);
                const createdRes = await createTemplateDraftWithCards({
                  title,
                  cols: resolvedCols,
                  rows: resolvedRows,
                  cards: [],
                  sourceUrl: payload.sourceUrl || undefined,
                });
                const nextDraft: RemoteTemplateDraft = {
                  id: createdRes.id,
                  title,
                  cols: resolvedCols,
                  rows: resolvedRows,
                  cardCount: createdRes.cardCount,
                  emptySlots: resolvedCols * resolvedRows,
                  editUrl: createdRes.editUrl,
                  updatedAt: new Date().toISOString(),
                };
                const emptyGrid = withEmptyItems([], {
                  cols: resolvedCols,
                  rows: resolvedRows,
                });
                createdDraftSimilarityRef.current = {
                  id: createdRes.id,
                  match: createdRes.similarityMatch ?? null,
                };
                skipNextDraftFetchIdRef.current = createdRes.id;
                templateContextRef.current.selectedDraft = nextDraft;
                draftItemsRef.current = emptyGrid;
                setDraftItems(emptyGrid);
                setNewTemplateGrid({
                  cols: resolvedCols,
                  rows: resolvedRows,
                  label: `${resolvedCols}×${resolvedRows}`,
                });
                setDrafts((prev) => [
                  nextDraft,
                  ...prev.filter((d) => d.id !== nextDraft.id),
                ]);
                setSelectedTemplateId(nextDraft.id);
                targetDraft = nextDraft;
                autoCreated = true;
              } catch (err) {
                setFillingPage(false);
                if (err instanceof ApiRequestError && err.status === 401) {
                  setAuthData(null);
                  setDrafts([]);
                }
                setActionError(
                  err instanceof Error
                    ? err.message
                    : 'Failed to create template draft'
                );
                return;
              }
            }
            await runDirectTemplatePageScan(canvas, targetDraft, locale, {
              created: autoCreated,
            });
            return;
          }
          setPageScanSession({
            canvas,
            previewUrl,
            sourceUrl: payload.sourceUrl,
            ...(detected.score >= 0.45
              ? { cols: detected.cols, rows: detected.rows }
              : {}),
          });
          return;
        }
        const fp = precomputedFp ?? extractFingerprintFromSource(canvas);
        canvas.width = 0;
        canvas.height = 0;
        lastFingerprintRef.current = fp;
        await runMatchWithFingerprint(
          fp,
          locale,
          'scan',
          precomputedSingleMatch ?? undefined
        );
      } catch (err) {
        setMatching(false);
        pendingScanSlotRef.current = null;
        pendingAutoCreateDraftRef.current = null;
        setScanError(
          err instanceof Error ? err.message : 'Failed to process crop'
        );
      }
    },
    [locale, runDirectTemplatePageScan, runMatchWithFingerprint]
  );

  // 侧边栏冷启动挂载时，主动消费可能已暂存在 session storage 的识卡结果，防止首次打开丢消息
  useEffect(() => {
    void (async () => {
      try {
        const res = await chrome.storage.session?.get(PENDING_SCAN_RESULT_KEY);
        const pending = res?.[PENDING_SCAN_RESULT_KEY] as
          | CapturedCropPayload
          | undefined;
        if (pending) {
          await chrome.storage.session?.remove(PENDING_SCAN_RESULT_KEY);
          await processScanPayload(pending);
        }
      } catch {
        // ignore
      }
    })();
  }, [processScanPayload]);

  useEffect(() => {
    const listener = (msg: ExtensionMessage) => {
      if (msg.type === 'SCAN_STARTED') {
        setScanError(null);
        setScanning(true);
      } else if (msg.type === 'SCAN_RESULT_READY') {
        void chrome.storage.session
          ?.remove(PENDING_SCAN_RESULT_KEY)
          .catch(() => {});
        void processScanPayload(msg.payload);
      } else if (msg.type === 'SCAN_ERROR') {
        setScanning(false);
        pendingScanSlotRef.current = null;
        pendingAutoCreateDraftRef.current = null;
        setScanError(msg.message);
      } else if (msg.type === 'CROP_CANCELLED') {
        setScanning(false);
        pendingScanSlotRef.current = null;
        pendingAutoCreateDraftRef.current = null;
        if (templateContextRef.current.isTemplateWorkbench) {
          setTargetSlotId(findNextEmptySlot(draftItemsRef.current)?.i ?? null);
        } else {
          setTargetSlotId(null);
        }
      } else if (msg.type === 'AUTH_COMPLETED') {
        void refreshAccountData().finally(() => {
          setLoggingIn(false);
        });
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [processScanPayload, refreshAccountData]);

  const handleStartScan = (mode: ScanMode = 'auto') => {
    if (matching || submitting || draftSaving || fillingPage || uploadingItemId) {
      return;
    }
    setScanError(null);
    setActionError(null);
    setScanning(true);
    chrome.runtime.sendMessage({
      type: 'START_SCAN',
      mode,
    } satisfies ExtensionMessage);
  };

  const handleConfirmPageFill = useCallback(
    async (
      filledCells: Array<{
        x: number;
        y: number;
        externalId: string;
        meta: IndexedCardMeta;
        locale: CardLocale;
      }>
    ) => {
      if (filledCells.length === 0) return;
      if (!selectedBinder || selectedBinder.locked) return;
      setFillingPage(true);
      setActionError(null);
      setBinderResult(null);
      try {
        const res = await appendCardsToBinder({
          binderId: selectedBinder.id,
          pageIndex: resolveLastOccupiedPage(selectedBinder),
          cards: filledCells.map((cell) => ({
            locale: cell.locale,
            externalId: cell.externalId,
          })),
        });
        setBinderResult(res);
        setAuthData((prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((item) =>
                  item.id === selectedBinder.id
                    ? {
                        ...item,
                        cardCount:
                          item.cardCount +
                          (res.addedCount || filledCells.length),
                      }
                    : item
                ),
              }
            : prev
        );
        void refreshAccountData(true);
        setPageScanSession(null);
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 401) {
          setAuthData(null);
          setDrafts([]);
        }
        setActionError(
          err instanceof Error
            ? err.message
            : 'Failed to add scanned page to binder'
        );
      } finally {
        setFillingPage(false);
      }
    },
    [selectedBinder, refreshAccountData]
  );

  const handleLocaleSwitch = (nextLocale: CardLocale) => {
    setLocale(nextLocale);
    if (lastFingerprintRef.current) {
      void runMatchWithFingerprint(
        lastFingerprintRef.current,
        nextLocale,
        'locale'
      );
    }
  };

  const handleOpenLogin = () => {
    setAuthError(null);
    setLoggingIn(true);
    chrome.runtime.sendMessage({
      type: 'OPEN_LOGIN_POPUP',
    } satisfies ExtensionMessage);
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    setActionError(null);
    try {
      await signOutSession();
      hasCachedAccountRef.current = false;
      void chrome.storage.local.remove(ACCOUNT_CACHE_KEY);
      setAuthData(null);
      setDrafts([]);
      setDraftItems([]);
      setTargetSlotId(null);
      setLastPlacedSlot(null);
      setSimilarityMatch(null);
      setDismissedSimilarityKey(null);
      pendingScanSlotRef.current = null;
      setCropSession(null);
      setBinderResult(null);
      setTemplateResult(null);
      setAvatarFailed(false);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to sign out'
      );
    } finally {
      setSigningOut(false);
    }
  };

  const avatarSrc = useMemo(() => {
    const raw = authData?.user.image?.trim();
    if (!raw) return null;
    return raw.startsWith('/') ? `${SITE_BASE_URL}${raw}` : raw;
  }, [authData?.user.image]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarSrc]);

  const activeMatch = matches[selectedMatchIdx] ?? null;

  const handleCopyId = async () => {
    if (!activeMatch) return;
    await navigator.clipboard.writeText(activeMatch.externalId);
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1500);
  };

  // 加载当前选中模板草稿的水合卡位，供网格编辑器实时展示与编辑（带请求序号防快速切换竞态）
  const loadSelectedDraftDetail = useCallback(
    async (draftId: string, silent = false) => {
      const seq = ++draftFetchSeqRef.current;
      if (!draftId) {
        setDraftItems([]);
        setTargetSlotId(null);
        setSimilarityMatch(null);
        setDraftLoading(false);
        return;
      }
      if (!silent) setDraftLoading(true);
      try {
        const detail = await fetchTemplateDraftDetail(draftId);
        if (seq !== draftFetchSeqRef.current) return;
        if (!detail) {
          setDraftItems([]);
          setTargetSlotId(null);
          setSimilarityMatch(null);
          return;
        }
        const normalized = withEmptyItems(detail.items, {
          cols: detail.cols,
          rows: detail.rows,
        });
        setDraftItems(normalized);
        if (detail.similarityMatch !== undefined) {
          setSimilarityMatch(detail.similarityMatch);
        }
        if (!silent && !pendingScanSlotRef.current) {
          setTargetSlotId(findNextEmptySlot(normalized)?.i ?? null);
        }
        setDrafts((prev) =>
          prev.map((d) =>
            d.id === detail.id
              ? {
                  ...d,
                  cardCount: detail.cardCount,
                  emptySlots: detail.emptySlots,
                  updatedAt: detail.updatedAt,
                }
              : d
          )
        );
      } catch (err) {
        if (seq !== draftFetchSeqRef.current) return;
        // 草稿已在主站发布或删除时静默清理失效选中态，避免在未选中模板的空态下残留 Template draft not found 报错
        if (
          err instanceof ApiRequestError &&
          (err.status === 404 || err.code === 'DRAFT_NOT_FOUND')
        ) {
          setDraftItems([]);
          setTargetSlotId(null);
          setSimilarityMatch(null);
          setActionError(null);
          setDrafts((prev) => prev.filter((d) => d.id !== draftId));
          setSelectedTemplateId((cur) => (cur === draftId ? '' : cur));
          return;
        }
        if (!silent) {
          setActionError(
            err instanceof Error ? err.message : 'Failed to load template grid'
          );
        }
      } finally {
        if (!silent && seq === draftFetchSeqRef.current) {
          setDraftLoading(false);
        }
      }
    },
    []
  );

  const authUserId = authData?.user.id ?? null;
  const activeDraftId = selectedDraft?.id ?? '';
  useEffect(() => {
    draftSaveSeqRef.current += 1;
    setDraftSaving(false);
    setTargetSlotId(null);
    setArtSearchTargetItemId(null);
    setLastPlacedSlot(null);
    setActionError(null);
    if (
      activeDraftId &&
      createdDraftSimilarityRef.current?.id === activeDraftId
    ) {
      setSimilarityMatch(createdDraftSimilarityRef.current.match);
      createdDraftSimilarityRef.current = null;
    } else {
      setSimilarityMatch(null);
    }
    setDismissedSimilarityKey(null);
    pendingScanSlotRef.current = null;
    if (!authUserId || targetMode !== 'template' || !activeDraftId) {
      if (!activeDraftId) setDraftItems([]);
      return;
    }
    if (skipNextDraftFetchIdRef.current === activeDraftId) {
      skipNextDraftFetchIdRef.current = null;
      return;
    }
    void loadSelectedDraftDetail(activeDraftId);
  }, [authUserId, targetMode, activeDraftId, loadSelectedDraftDetail]);

  const binderOptions = useMemo<SearchableOption[]>(
    () =>
      (authData?.items ?? []).map((b) => ({
        value: b.id,
        label: b.title,
        badge: `${b.layout.cols}×${b.layout.rows}`,
        disabled: b.locked,
        suffix: b.locked ? '(Pro)' : undefined,
      })),
    [authData]
  );

  const templateOptions = useMemo<SearchableOption[]>(
    () =>
      drafts.map((d) => ({
        value: d.id,
        label: d.title || 'Untitled Draft',
        badge: `${d.cols}×${d.rows}`,
      })),
    [drafts]
  );

  const addCardToBinder = async (
    binder: RemoteBinderItem,
    options?: { scanNext?: boolean }
  ) => {
    if (!activeMatch || binder.locked) return;
    setSubmitting(true);
    setActionError(null);
    setBinderResult(null);
    setTemplateResult(null);
    try {
      const res = await appendCardsToBinder({
        binderId: binder.id,
        pageIndex: resolveLastOccupiedPage(binder),
        cards: [{ locale, externalId: activeMatch.externalId }],
      });
      setBinderResult(res);
      setAuthData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) =>
                item.id === binder.id
                  ? {
                      ...item,
                      cardCount: item.cardCount + (res.addedCount || 1),
                    }
                  : item
              ),
            }
          : prev
      );
      void refreshAccountData(true);
      if (options?.scanNext) {
        handleStartScan();
      }
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthData(null);
        setDrafts([]);
      }
      setActionError(
        err instanceof Error ? err.message : 'Failed to add card'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const persistDraftItems = useCallback(
    async (nextItems: TemplateGridItem[]) => {
      if (!selectedDraft) return;
      const targetDraft = selectedDraft;
      const saveSeq = ++draftSaveSeqRef.current;
      const prevItems = draftItemsRef.current;
      const normalized = withEmptyItems(nextItems, {
        cols: targetDraft.cols,
        rows: targetDraft.rows,
      });
      draftItemsRef.current = normalized;
      setDraftItems(normalized);
      setDraftSaving(true);
      setActionError(null);
      await enqueueDraftMutation(async () => {
        // 若队列前面有刚完成的 place_card，已将真实 cardId 回填进 draftItemsRef.current，直接读取最新状态序列化
        if (saveSeq !== draftSaveSeqRef.current) return;
        const latestItems =
          templateContextRef.current.selectedDraft?.id === targetDraft.id
            ? draftItemsRef.current
            : normalized;
        try {
          const res = await saveTemplateDraftItems({
            templateId: targetDraft.id,
            items: serializeTemplateItems(latestItems),
          });
          const stillOnDraft =
            templateContextRef.current.selectedDraft?.id === targetDraft.id;
          if (saveSeq !== draftSaveSeqRef.current || !stillOnDraft) {
            setDrafts((prev) =>
              prev.map((d) =>
                d.id === res.id
                  ? {
                      ...d,
                      cardCount: res.cardCount,
                      emptySlots: res.emptySlots,
                      updatedAt: res.updatedAt,
                    }
                  : d
              )
            );
            return;
          }
          const persisted = withEmptyItems(res.items, {
            cols: targetDraft.cols,
            rows: targetDraft.rows,
          });
          draftItemsRef.current = persisted;
          setDraftItems(persisted);
          setTargetSlotId((prev) => {
            if (prev && persisted.some((it) => it.i === prev && !it.card)) {
              return prev;
            }
            return findNextEmptySlot(persisted)?.i ?? null;
          });
          setLastPlacedSlot((prev) => {
            if (!prev || prev.templateId !== targetDraft.id) return prev;
            const moved = persisted.find((it) => it.i === prev.itemId);
            if (!moved || !moved.card) return null;
            return {
              ...prev,
              x: moved.x,
              y: moved.y,
              slotNumber:
                slotDisplayNumber(persisted, moved.i) ?? prev.slotNumber,
            };
          });
          if (res.similarityMatch !== undefined) {
            setSimilarityMatch(res.similarityMatch);
          }
          setDrafts((prev) =>
            prev.map((d) =>
              d.id === res.id
                ? {
                    ...d,
                    cardCount: res.cardCount,
                    emptySlots: res.emptySlots,
                    updatedAt: res.updatedAt,
                  }
                : d
            )
          );
        } catch (err) {
          const stillOnDraft =
            templateContextRef.current.selectedDraft?.id === targetDraft.id;
          if (saveSeq !== draftSaveSeqRef.current || !stillOnDraft) return;
          draftItemsRef.current = prevItems;
          setDraftItems(prevItems);
          if (err instanceof ApiRequestError && err.status === 401) {
            setAuthData(null);
            setDrafts([]);
          }
          setActionError(
            err instanceof Error
              ? err.message
              : 'Failed to save template changes'
          );
        } finally {
          if (saveSeq === draftSaveSeqRef.current) {
            setDraftSaving(false);
          }
        }
      });
    },
    [selectedDraft, enqueueDraftMutation]
  );

  const handleProRequired = useCallback((feature: 'merge' | 'upload') => {
    setActionError(
      feature === 'merge'
        ? 'Merging slots is a Pro feature. Upgrade on BinderPage to unlock.'
        : 'Uploading custom images is a Pro feature. Upgrade on BinderPage to unlock.'
    );
  }, []);

  const handleOpenCropForFile = useCallback(
    async (item: TemplateGridItem, file: File) => {
      if (!selectedDraft) return;
      if (!authData?.isPro) {
        handleProRequired('upload');
        return;
      }
      const validationError = validateImageFile(file);
      if (validationError) {
        setActionError(validationError);
        return;
      }
      setActionError(null);
      try {
        const originalDataUrl = await compressOriginalToDataUrl(file);
        const baseName =
          file.name.replace(/\.[^.]+$/, '').trim().slice(0, 60) ||
          'Custom image';
        setCropSession({
          item,
          imageSrc: originalDataUrl,
          originalDataUrl,
          originalKey: null,
          name: baseName,
          aspect: slotAspectRatio(
            { cols: selectedDraft.cols, rows: selectedDraft.rows },
            item.w,
            item.h
          ),
        });
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Could not read image file'
        );
      }
    },
    [selectedDraft, authData?.isPro, handleProRequired]
  );

  const handleOpenCropForWebImageUrl = useCallback(
    async (item: TemplateGridItem, imageUrl: string) => {
      if (!selectedDraft) return;
      if (!authData?.isPro) {
        handleProRequired('upload');
        return;
      }
      setActionError(null);
      setUploadingItemId(item.i);
      try {
        const res = await fetch(imageUrl);
        if (!res.ok) {
          throw new Error(`Failed to fetch image (${res.status})`);
        }
        let blob = await res.blob();
        const supportedTypes = new Set([
          'image/png',
          'image/jpeg',
          'image/webp',
        ]);
        if (!supportedTypes.has(blob.type)) {
          const bitmap = await createImageBitmap(blob);
          try {
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas 2D context unavailable');
            ctx.drawImage(bitmap, 0, 0);
            const converted = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob((b) => resolve(b), 'image/png')
            );
            if (!converted) {
              throw new Error('Unsupported image format');
            }
            blob = converted;
          } finally {
            bitmap.close();
          }
        }
        const ext =
          blob.type === 'image/jpeg'
            ? 'jpg'
            : blob.type === 'image/webp'
              ? 'webp'
              : 'png';
        const file = new File([blob], `artwork.${ext}`, { type: blob.type });
        setUploadingItemId(null);
        await handleOpenCropForFile(item, file);
      } catch (err) {
        setUploadingItemId(null);
        setActionError(
          err instanceof Error
            ? err.message
            : 'Could not load image from webpage'
        );
      }
    },
    [selectedDraft, authData?.isPro, handleProRequired, handleOpenCropForFile]
  );

  const handleSearchOriginalArt = useCallback(async (item: TemplateGridItem) => {
    const rawUrl = item.card?.image?.trim();
    if (!rawUrl) return;
    const resolvedUrl = rawUrl.startsWith('/')
      ? `${SITE_BASE_URL}${rawUrl}`
      : rawUrl;
    setArtSearchTargetItemId(item.i);
    setActionError(null);

    const loadPngBlob = async (): Promise<Blob> => {
      const res = await fetch(resolvedUrl);
      if (!res.ok) throw new Error(`Failed to fetch slot image (${res.status})`);
      const blob = await res.blob();
      if (blob.type === 'image/png') return blob;
      const bitmap = await createImageBitmap(blob);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return blob;
        ctx.drawImage(bitmap, 0, 0);
        const converted = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png')
        );
        return converted ?? blob;
      } finally {
        bitmap.close();
      }
    };

    try {
      // 在点击同步栈内立即启动剪贴板写入（传 Promise<Blob> 避免异步 fetch 后丢失用户手势权限）
      const pngBlobPromise = loadPngBlob();
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        void navigator.clipboard
          .write([new ClipboardItem({ 'image/png': pngBlobPromise })])
          .catch(() => {});
      }

      const pngBlob = await pngBlobPromise;
      const imageDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to encode slot image'));
        reader.readAsDataURL(pngBlob);
      });

      chrome.runtime.sendMessage({
        type: 'SEARCH_ARTWORK_ON_GOOGLE',
        imageUrl: resolvedUrl,
        imageDataUrl,
        filename: 'michi-artwork.png',
      } satisfies ExtensionMessage);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Failed to prepare image for Google Lens'
      );
    }
  }, []);

  const handleRequestUpload = useCallback(
    (item: TemplateGridItem) => {
      if (!authData?.isPro) {
        handleProRequired('upload');
        return;
      }
      uploadTargetItemRef.current = item;
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
        fileInputRef.current.click();
      }
    },
    [authData?.isPro, handleProRequired]
  );

  const handleRequestCrop = useCallback(
    (item: TemplateGridItem) => {
      if (!selectedDraft || !item.card) return;
      if (!authData?.isPro) {
        handleProRequired('upload');
        return;
      }
      const existingKey = item.crop?.source?.startsWith(
        'template-covers/originals/'
      )
        ? item.crop.source
        : extractOriginalKeyFromUrl(item.card.image);
      const source = existingKey
        ? resolveOriginalImageUrl(existingKey)
        : item.card.image;
      setActionError(null);
      setCropSession({
        item,
        imageSrc: source,
        originalDataUrl: null,
        originalKey: existingKey,
        name: item.card.name || 'Custom image',
        aspect: slotAspectRatio(
          { cols: selectedDraft.cols, rows: selectedDraft.rows },
          item.w,
          item.h
        ),
        initialCrop: item.crop
          ? {
              x: item.crop.x,
              y: item.crop.y,
              zoom: item.crop.zoom,
              ...(item.crop.area ? { area: item.crop.area } : {}),
            }
          : undefined,
      });
    },
    [selectedDraft, authData?.isPro, handleProRequired]
  );

  const handleCropConfirm = useCallback(
    async (result: { crop: CropConfirmValue }) => {
      if (!cropSession || !selectedDraft) return;
      const targetItem = cropSession.item;
      setUploadingItemId(targetItem.i);
      setActionError(null);
      try {
        let nextCard = targetItem.card;
        let resolvedOriginalKey = cropSession.originalKey;

        if (cropSession.originalDataUrl) {
          // 首次上传：只传原图单次落盘到 originals/，不再生成裁剪副本
          const originalFile = await dataUrlToFile(
            cropSession.originalDataUrl,
            'template-original'
          );
          const uploaded = await uploadTemplateSlotImage({
            file: originalFile,
            name: cropSession.name,
          });
          nextCard = uploaded.card;
          resolvedOriginalKey = uploaded.originalKey;
        } else if (cropSession.originalKey) {
          const alreadyUsingOriginal =
            Boolean(targetItem.card) &&
            (targetItem.crop?.area != null ||
              extractOriginalKeyFromUrl(targetItem.card?.image) ===
                cropSession.originalKey);
          if (!alreadyUsingOriginal) {
            // 历史旧卡槽 card.image 仍指向旧 slots/ 裁剪副本：切回已有原图记录，不重传图片
            const uploaded = await uploadTemplateSlotImage({
              originalKey: cropSession.originalKey,
              name: cropSession.name,
            });
            nextCard = uploaded.card;
            resolvedOriginalKey = uploaded.originalKey ?? cropSession.originalKey;
          }
        } else {
          // 极少数无 originalKey 的历史旧图兜底：统一格式并压缩后再转存一次原图到 originals/
          const res = await fetch(cropSession.imageSrc);
          if (!res.ok) throw new Error(`Failed to fetch image (${res.status})`);
          let blob = await res.blob();
          const supportedTypes = new Set([
            'image/png',
            'image/jpeg',
            'image/webp',
          ]);
          if (!supportedTypes.has(blob.type)) {
            const bitmap = await createImageBitmap(blob);
            try {
              const canvas = document.createElement('canvas');
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
              const ctx = canvas.getContext('2d');
              if (!ctx) throw new Error('Canvas 2D context unavailable');
              ctx.drawImage(bitmap, 0, 0);
              const converted = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob((b) => resolve(b), 'image/png')
              );
              if (!converted) throw new Error('Unsupported image format');
              blob = converted;
            } finally {
              bitmap.close();
            }
          }
          const ext =
            blob.type === 'image/png'
              ? 'png'
              : blob.type === 'image/jpeg'
                ? 'jpg'
                : 'webp';
          const rawFile = new File([blob], `template-original.${ext}`, {
            type: blob.type,
          });
          const compressedDataUrl = await compressOriginalToDataUrl(rawFile);
          const originalFile = await dataUrlToFile(
            compressedDataUrl,
            'template-original'
          );
          const uploaded = await uploadTemplateSlotImage({
            file: originalFile,
            name: cropSession.name,
          });
          nextCard = uploaded.card;
          resolvedOriginalKey = uploaded.originalKey;
        }

        const nextItems = draftItemsRef.current.map((it) =>
          it.i === targetItem.i
            ? {
                ...it,
                ...(nextCard ? { card: nextCard } : {}),
                crop: resolvedOriginalKey
                  ? {
                      source: resolvedOriginalKey,
                      x: result.crop.x,
                      y: result.crop.y,
                      zoom: result.crop.zoom,
                      area: result.crop.area,
                    }
                  : undefined,
              }
            : it
        );
        setCropSession(null);
        if (artSearchTargetItemIdRef.current === targetItem.i) {
          setArtSearchTargetItemId(null);
        }
        await persistDraftItems(nextItems);
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Failed to upload image'
        );
      } finally {
        setUploadingItemId(null);
      }
    },
    [cropSession, selectedDraft, persistDraftItems]
  );

  const handleScanEmptySlot = (item: TemplateGridItem) => {
    if (!selectedDraft || submitting || draftSaving || uploadingItemId) return;
    pendingScanSlotRef.current = item;
    setTargetSlotId(item.i);
    handleStartScan('card');
  };

  const handleRescanSlot = (item: TemplateGridItem) => {
    if (!selectedDraft || submitting || draftSaving || uploadingItemId) return;
    pendingScanSlotRef.current = item;
    setTargetSlotId(item.i);
    handleStartScan('card');
  };

  const handleScanNextTemplateSlot = () => {
    if (!selectedDraft || submitting || draftSaving || uploadingItemId) return;
    const currentItems = draftItemsRef.current;
    const target =
      (targetSlotId
        ? currentItems.find((it) => it.i === targetSlotId && !it.card)
        : null) ?? findNextEmptySlot(currentItems);
    pendingScanSlotRef.current = null;
    setTargetSlotId(target?.i ?? null);
    handleStartScan('auto');
  };

  const handleSelectMatchIdx = (idx: number) => {
    setSelectedMatchIdx(idx);
    setBinderResult(null);
    setTemplateResult(null);
    setActionError(null);

    if (
      isTemplateWorkbench &&
      selectedDraft &&
      lastPlacedSlot &&
      lastPlacedSlot.templateId === selectedDraft.id &&
      !submitting &&
      !draftSaving
    ) {
      const nextMatch = matches[idx];
      if (!nextMatch) return;
      const targetSlot =
        draftItemsRef.current.find((it) => it.i === lastPlacedSlot.itemId) ??
        draftItemsRef.current.find(
          (it) => it.x === lastPlacedSlot.x && it.y === lastPlacedSlot.y
        );
      if (!targetSlot) return;
      void placeMatchIntoTemplateSlot(
        selectedDraft,
        targetSlot,
        nextMatch,
        locale,
        {
          isHotSwap: true,
          prevSnapshot: {
            prevCard: lastPlacedSlot.prevCard,
            prevCrop: lastPlacedSlot.prevCrop,
            prevCount: lastPlacedSlot.prevCount,
          },
        }
      );
    }
  };

  const handleUndoLastPlaced = async () => {
    if (
      !selectedDraft ||
      !lastPlacedSlot ||
      lastPlacedSlot.templateId !== selectedDraft.id ||
      submitting ||
      draftSaving
    ) {
      return;
    }
    const target = lastPlacedSlot;
    const nextItems = draftItemsRef.current.map((item) => {
      const matched =
        item.i === target.itemId ||
        (item.x === target.x && item.y === target.y);
      if (!matched) return item;
      if (target.prevCard) {
        return {
          ...item,
          card: target.prevCard,
          crop: target.prevCrop,
          count: target.prevCount,
        };
      }
      const { card: _c, crop: _cr, count: _cnt, ...rest } = item;
      return rest;
    });

    setLastPlacedSlot(null);
    setMatches([]);
    setSelectedMatchIdx(0);
    setTargetSlotId(target.itemId);
    await persistDraftItems(nextItems);
  };

  const handleDismissLastPlaced = () => {
    setLastPlacedSlot(null);
    setMatches([]);
    setSelectedMatchIdx(0);
    setActionError(null);
  };

  const handleClearSlot = useCallback(
    (item: TemplateGridItem) => {
      if (!item.card) return;
      if (lastPlacedSlotRef.current?.itemId === item.i) {
        setLastPlacedSlot(null);
        setMatches([]);
        setSelectedMatchIdx(0);
      }
      void persistDraftItems(clearItemCard(draftItemsRef.current, item.i));
    },
    [persistDraftItems]
  );

  const handleSelectBinder = (binderId: string) => {
    setSelectedBinderId(binderId);
    setBinderResult(null);
    setActionError(null);
  };

  const handleCreateBinder = async (title: string) => {
    const resolvedTitle = resolveDefaultTitle(title);
    setSubmitting(true);
    setActionError(null);
    setBinderResult(null);
    setTemplateResult(null);
    try {
      const res = await createBinderWithCards({
        title: resolvedTitle,
        cols: newBinderGrid.cols,
        rows: newBinderGrid.rows,
        cards: [],
      });
      setSelectedBinderId(res.binderId);
      setBinderResult(res);
      await refreshAccountData(true);
      if (!activeMatch) {
        handleStartScan();
      }
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthData(null);
        setDrafts([]);
      }
      setActionError(
        err instanceof Error ? err.message : 'Failed to create binder'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectTemplate = (templateId: string) => {
    setSelectedTemplateId(templateId);
    setTemplateResult(null);
    setLastPlacedSlot(null);
    setActionError(null);
  };

  const handleCreateTemplate = async (title: string) => {
    const resolvedTitle = resolveDefaultTitle(title);
    setSubmitting(true);
    setActionError(null);
    setBinderResult(null);
    setTemplateResult(null);
    setLastPlacedSlot(null);
    try {
      const sourceUrl = await getActiveTabSourceUrl();
      const res = await createTemplateDraftWithCards({
        title: resolvedTitle,
        cols: newTemplateGrid.cols,
        rows: newTemplateGrid.rows,
        cards: [],
        sourceUrl,
      });
      const nextDraft: RemoteTemplateDraft = {
        id: res.id,
        title: resolvedTitle,
        cols: newTemplateGrid.cols,
        rows: newTemplateGrid.rows,
        cardCount: res.cardCount,
        emptySlots: newTemplateGrid.cols * newTemplateGrid.rows,
        editUrl: res.editUrl,
        updatedAt: new Date().toISOString(),
      };
      const emptyGrid = withEmptyItems([], {
        cols: newTemplateGrid.cols,
        rows: newTemplateGrid.rows,
      });
      createdDraftSimilarityRef.current = {
        id: res.id,
        match: res.similarityMatch ?? null,
      };
      skipNextDraftFetchIdRef.current = res.id;
      templateContextRef.current.selectedDraft = nextDraft;
      draftItemsRef.current = emptyGrid;
      setDraftItems(emptyGrid);
      setDrafts((prev) => [
        nextDraft,
        ...prev.filter((d) => d.id !== nextDraft.id),
      ]);
      setSelectedTemplateId(res.id);
      setTemplateResult({ ...res, created: true });
      void refreshAccountData(true);
      setScanning(true);
      chrome.runtime.sendMessage({
        type: 'START_SCAN',
        mode: 'auto',
      } satisfies ExtensionMessage);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAuthData(null);
        setDrafts([]);
      }
      setActionError(
        err instanceof Error ? err.message : 'Failed to create template draft'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddButtonClick = () => {
    if (selectedBinder) void addCardToBinder(selectedBinder);
  };

  const handleAddAndScanNext = () => {
    if (selectedBinder) {
      void addCardToBinder(selectedBinder, { scanNext: true });
    }
  };

  // 侧边栏内快捷键：扫描中按 ESC 直接退出框选；Alt+Shift+A 随时触发识卡；Enter 触发下一步扫描/添加
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (signOutOpen || cropSession || pageScanSession) return;

      if (event.key === 'Escape' || event.code === 'Escape') {
        const target = event.target as HTMLElement | null;
        const inPopupControl = Boolean(
          target?.closest(
            'input, textarea, [role="combobox"], [role="listbox"], [role="dialog"]'
          )
        );
        if (scanning) {
          event.preventDefault();
          event.stopPropagation();
          setScanning(false);
          pendingScanSlotRef.current = null;
          pendingAutoCreateDraftRef.current = null;
          if (isTemplateWorkbench) {
            setTargetSlotId(
              findNextEmptySlot(draftItemsRef.current)?.i ?? null
            );
          } else {
            setTargetSlotId(null);
          }
          chrome.runtime.sendMessage({
            type: 'CANCEL_SCAN',
          } satisfies ExtensionMessage);
          return;
        }
        // 即使本地 scanning 状态已重置，非下拉/输入框场景下按 ESC 也幂等触发一次取消，避免遮罩残留
        if (!inPopupControl) {
          chrome.runtime.sendMessage({
            type: 'CANCEL_SCAN',
          } satisfies ExtensionMessage);
        }
        return;
      }

      if (event.altKey && event.shiftKey && event.code === 'KeyA') {
        event.preventDefault();
        if (isTemplateWorkbench && selectedDraft) {
          handleScanNextTemplateSlot();
        } else {
          handleStartScan();
        }
        return;
      }

      if (
        event.key !== 'Enter' ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing
      ) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A' ||
          target.isContentEditable ||
          target.closest('[role="combobox"], [role="listbox"], [role="dialog"]'))
      ) {
        return;
      }

      if (isTemplateWorkbench) {
        if (
          submitting ||
          draftSaving ||
          fillingPage ||
          scanning ||
          matching ||
          !selectedDraft
        ) {
          return;
        }
        event.preventDefault();
        handleScanNextTemplateSlot();
        return;
      }

      if (submitting || scanning || !activeMatch) return;
      if (!selectedBinder || selectedBinder.locked) return;

      event.preventDefault();
      handleAddAndScanNext();
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  const renderGridPicker = (
    current: GridOption,
    onChange: (opt: GridOption) => void,
    restrictToFree3x3 = false
  ) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-medium text-muted-foreground">
          Grid size
        </span>
        <span className="font-mono text-[11px] font-medium text-foreground">
          {current.cols}×{current.rows}
          {restrictToFree3x3 ? ' (Free)' : ''}
        </span>
      </div>
      <GridSizePicker
        value={{ cols: current.cols, rows: current.rows }}
        disabled={restrictToFree3x3}
        lockedOnlyStandard={restrictToFree3x3}
        gridClassName="mx-auto w-full max-w-[192px]"
        onChange={({ cols, rows }) =>
          onChange({ cols, rows, label: `${cols}×${rows}` })
        }
      />
    </div>
  );

  const activePlaced =
    isTemplateWorkbench &&
    selectedDraft &&
    lastPlacedSlot &&
    lastPlacedSlot.templateId === selectedDraft.id
      ? lastPlacedSlot
      : null;

  const similarityWarning = useMemo(() => {
    if (!similarityMatch) return null;
    return dismissedSimilarityKey === similarityMatchKey(similarityMatch)
      ? null
      : similarityMatch;
  }, [similarityMatch, dismissedSimilarityKey]);

  const scanningSlotNumber =
    isTemplateWorkbench && targetSlotId
      ? slotDisplayNumber(draftItems, targetSlotId)
      : null;

  /** 统一的识卡结果卡片：未登录、Binder 模式、Template 模式保持一致结构，Template 模式附带已落位槽位状态与 Undo。 */
  const renderMatchResultSection = () => {
    if (matching) {
      return (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-border bg-card py-10 text-xs text-muted-foreground">
          <IconLoader2 className="size-5 animate-spin text-primary" />
          <span>Matching against {CARD_LOCALE_META[locale].label} index…</span>
        </div>
      );
    }

    if (!activeMatch) return null;

    return (
      <section className="space-y-3">
        {/* 语言分段切换 + 匹配耗时 */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-lg bg-muted/80 p-0.5">
            {CARD_LOCALES.map((loc) => {
              const meta = CARD_LOCALE_META[loc];
              const active = loc === locale;
              return (
                <button
                  key={loc}
                  type="button"
                  onClick={() => handleLocaleSwitch(loc)}
                  className={cn(
                    'cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-all',
                    active
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {meta.short}
                </button>
              );
            })}
          </div>
          {elapsedMs !== null && indexCount !== null && (
            <span className="font-mono text-[11px] text-muted-foreground">
              {elapsedMs} ms
            </span>
          )}
        </div>

        {/* 主匹配卡面与信息 */}
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          {activePlaced && (
            <div className="flex items-center justify-between gap-2 border-b border-success/20 bg-success/10 px-3 py-1.5 text-[11px] text-success">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                {submitting ? (
                  <IconLoader2 className="size-3.5 shrink-0 animate-spin" />
                ) : (
                  <IconCheck className="size-3.5 shrink-0" />
                )}
                <span className="truncate">
                  {submitting
                    ? `Updating slot #${activePlaced.slotNumber}…`
                    : `Placed in slot #${activePlaced.slotNumber}`}
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={submitting || draftSaving}
                  onClick={() => void handleUndoLastPlaced()}
                  className="cursor-pointer rounded px-1.5 py-0.5 font-medium text-success transition-colors hover:bg-success/15 disabled:opacity-50"
                >
                  Undo
                </button>
                <button
                  type="button"
                  title="Dismiss"
                  onClick={handleDismissLastPlaced}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-success/80 transition-colors hover:bg-success/15 hover:text-success"
                >
                  <IconX className="size-3" />
                </button>
              </div>
            </div>
          )}

          <div className="flex gap-3.5 p-3">
            <div className="flex w-[104px] shrink-0 items-center justify-center rounded-xl bg-muted/50 p-1.5">
              <img
                src={cardImageUrl(activeMatch.externalId, locale)}
                alt={activeMatch.meta.name}
                className="aspect-[63/88] w-full rounded-md object-contain shadow-xs"
              />
            </div>

            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 py-0.5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
                      confidenceMeta(activeMatch.score).className
                    )}
                  >
                    <span>{confidenceMeta(activeMatch.score).label}</span>
                    <span className="font-mono opacity-80">
                      {(activeMatch.score * 100).toFixed(0)}%
                    </span>
                  </span>
                </div>

                <h2 className="line-clamp-2 text-[15px] leading-snug font-semibold tracking-tight text-foreground">
                  {activeMatch.meta.name}
                </h2>

                <p className="truncate text-xs text-muted-foreground">
                  {activeMatch.meta.setName}
                </p>

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                    #{activeMatch.meta.number}
                  </span>
                  {activeMatch.meta.rarity && (
                    <span className="max-w-[120px] truncate rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {activeMatch.meta.rarity}
                    </span>
                  )}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => void handleCopyId()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {copiedId ? (
                    <IconCheck className="size-3 text-success" />
                  ) : (
                    <IconCopy className="size-3" />
                  )}
                  <span>
                    {copiedId ? 'Copied ID' : activeMatch.externalId}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* 其他候选卡 */}
          {matches.length > 1 && (
            <div className="border-t border-border bg-muted/20 px-3 py-2.5">
              <p className="mb-2 text-[11px] font-medium text-muted-foreground">
                {activePlaced
                  ? `Other matches · click to swap slot #${activePlaced.slotNumber}`
                  : 'Other matches'}
              </p>
              <div className="grid grid-cols-5 gap-1.5">
                {matches.slice(0, 5).map((m, idx) => (
                  <button
                    key={m.externalId}
                    type="button"
                    onClick={() => handleSelectMatchIdx(idx)}
                    title={`${m.meta.name} (${(m.score * 100).toFixed(1)}%)`}
                    className={cn(
                      'cursor-pointer overflow-hidden rounded-md border bg-background transition-all',
                      idx === selectedMatchIdx
                        ? 'border-primary ring-2 ring-primary/30'
                        : 'border-border opacity-70 hover:opacity-100'
                    )}
                  >
                    <img
                      src={cardImageUrl(m.externalId, locale)}
                      alt={m.meta.name}
                      className="aspect-[63/88] w-full object-contain"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <main className="flex flex-1 flex-col gap-5 p-4">
        {isTemplateWorkbench ? (
          /* 已登录 Template 工作台：顶部选模板 → 核心 Grid 固定不跳动 → 底部标准识卡结果卡片（扫描后出现） */
          <>
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  Save to
                </span>
                {selectedDraft && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {selectedDraft.cols}×{selectedDraft.rows} ·{' '}
                    {selectedDraft.cardCount} cards
                  </span>
                )}
              </div>

              <Tabs
                value={targetMode}
                onValueChange={(value) => {
                  if (value === 'binder' || value === 'template') {
                    setTargetMode(value);
                    setActionError(null);
                  }
                }}
              >
                <TabsList className="w-full">
                  <TabsTrigger value="binder">
                    <IconBook2 className="size-3.5" />
                    <span>Binder</span>
                  </TabsTrigger>
                  <TabsTrigger value="template">
                    <IconLayoutGrid className="size-3.5" />
                    <span>Template</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              <div className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <SearchableSelect
                    options={templateOptions}
                    value={selectedTemplateId}
                    placeholder="Select or create draft"
                    searchPlaceholder="Search or enter title (optional)…"
                    emptyHint="Click below to create with a random name"
                    createLabel={(q) => `Create "${q}" (${newTemplateGrid.label})`}
                    emptyCreateLabel={`New Draft (${newTemplateGrid.label})`}
                    renderCreateExtra={() =>
                      renderGridPicker(newTemplateGrid, setNewTemplateGrid, false)
                    }
                    busy={submitting}
                    onSelect={handleSelectTemplate}
                    onCreate={handleCreateTemplate}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={
                    matching ||
                    submitting ||
                    draftSaving ||
                    fillingPage ||
                    Boolean(uploadingItemId)
                  }
                  onClick={() => {
                    pendingAutoCreateDraftRef.current = {};
                    handleStartScan('auto');
                  }}
                  title="New draft & scan (auto-detects card or binder page)"
                  className="shrink-0"
                >
                  <IconPlus className="size-4" />
                </Button>
              </div>
            </section>

            {/* 扫描工具栏：统一单卡与整页框选识别 */}
            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="default"
                  disabled={
                    matching ||
                    submitting ||
                    draftSaving ||
                    fillingPage ||
                    Boolean(uploadingItemId)
                  }
                  onClick={() => {
                    if (selectedDraft) {
                      handleScanNextTemplateSlot();
                    } else {
                      handleStartScan('auto');
                    }
                  }}
                  title="Click a card or binder page, or drag to select"
                  className="flex-1"
                >
                  {fillingPage ? (
                    <>
                      <IconLoader2 className="size-4 animate-spin" />
                      <span>Filling page…</span>
                    </>
                  ) : scanning ? (
                    <>
                      <IconLoader2 className="size-4 animate-spin" />
                      <span>Click or drag on page…</span>
                    </>
                  ) : (
                    <>
                      <IconFocus2 className="size-4" />
                      <span>Scan</span>
                    </>
                  )}
                </Button>
                <ShortcutKeycaps
                  shortcut={scanShortcut}
                  isMac={isMac}
                  title="Keyboard shortcut"
                  className="shrink-0"
                />
              </div>
            </section>

            {/* 核心 Grid 编辑器（固定在上方，避免扫描结果出现/收起时引起上下跳动） */}
            <section className="space-y-3">
              {selectedDraft && similarityWarning && (
                <div
                  className="flex items-start justify-between gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
                  role="status"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <IconAlertTriangle
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span
                      className="min-w-0 line-clamp-2 leading-snug"
                      title={similarityWarning.title || 'Untitled'}
                    >
                      <span>
                        {similarityWarning.kind === 'exact'
                          ? 'Matches published template '
                          : similarityWarning.kind === 'source'
                            ? 'Source link already used by '
                            : 'Very similar to '}
                      </span>
                      <span className="font-medium">
                        {`“${similarityWarning.title || 'Untitled'}”`}
                      </span>
                      {similarityWarning.kind === 'similar' ? (
                        <span className="tabular-nums">
                          {` (${similarityWarning.similarity}% match)`}
                        </span>
                      ) : null}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <a
                      href={`${SITE_BASE_URL}/binder-template/${similarityWarning.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:opacity-80"
                    >
                      <span>View</span>
                      <IconExternalLink
                        className="size-3"
                        aria-hidden="true"
                      />
                    </a>
                    <button
                      type="button"
                      aria-label="Dismiss similarity warning"
                      onClick={() =>
                        setDismissedSimilarityKey(
                          similarityMatchKey(similarityWarning)
                        )
                      }
                      className="flex size-5 cursor-pointer items-center justify-center rounded transition-colors hover:bg-warning/15"
                    >
                      <IconX className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}

              {selectedDraft && artSearchTargetItemId && (
                <div
                  className="flex items-start justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary"
                  role="status"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <IconPhotoSearch
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 leading-snug">
                      <span className="font-medium">
                        Replacing slot #
                        {slotDisplayNumber(draftItems, artSearchTargetItemId) ??
                          ''}
                        :{' '}
                      </span>
                      <span className="text-foreground/80">
                        Copy the original image, then press{' '}
                        {isMac ? '⌘V' : 'Ctrl+V'} (or drag it onto the slot).
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="Cancel artwork search"
                    onClick={() => setArtSearchTargetItemId(null)}
                    className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded transition-colors hover:bg-primary/15"
                  >
                    <IconX className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              {selectedDraft ? (
                <TemplateGridEditor
                  layout={{
                    cols: selectedDraft.cols,
                    rows: selectedDraft.rows,
                  }}
                  items={draftItems}
                  loading={draftLoading}
                  saving={draftSaving || fillingPage}
                  disabled={submitting || fillingPage}
                  scanning={scanning}
                  uploadingItemId={uploadingItemId}
                  searchingArtItemId={artSearchTargetItemId}
                  editUrl={selectedDraft.editUrl}
                  isPro={authData!.isPro}
                  targetSlotId={targetSlotId}
                  lastPlacedItemId={activePlaced?.itemId ?? null}
                  scanShortcut={scanShortcut}
                  isMac={isMac}
                  onItemsChange={(nextItems) =>
                    void persistDraftItems(nextItems)
                  }
                  onScanEmptySlot={handleScanEmptySlot}
                  onRescanSlot={handleRescanSlot}
                  onRequestUpload={handleRequestUpload}
                  onDropImageFile={(item, file) =>
                    void handleOpenCropForFile(item, file)
                  }
                  onDropImageUrl={(item, url) =>
                    void handleOpenCropForWebImageUrl(item, url)
                  }
                  onSearchOriginalArt={(item) =>
                    void handleSearchOriginalArt(item)
                  }
                  onRequestCrop={handleRequestCrop}
                  onClearSlot={handleClearSlot}
                  onProRequired={handleProRequired}
                />
              ) : (
                <div className="rounded-xl border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-xs text-muted-foreground">
                  Select or create a template draft above to start filling its
                  grid.
                </div>
              )}

              {actionError && (
                <p className="text-xs text-destructive">{actionError}</p>
              )}

              {templateResult && (
                <div className="flex items-center justify-between rounded-xl bg-success/10 px-3 py-2 text-xs text-success">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <IconCheck className="size-3.5 shrink-0" />
                    <span>
                      {templateResult.created
                        ? 'Created draft'
                        : 'Updated template draft'}
                    </span>
                  </span>
                  <a
                    href={templateResult.editUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
                  >
                    <span>Open</span>
                    <IconExternalLink className="size-3.5" />
                  </a>
                </div>
              )}
            </section>

            {/* 扫描中提示 / 扫描报错 / 标准识卡结果卡片（位于 Grid 下方，不挤压 Grid 位置） */}
            {scanning && !matching && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary">
                <span className="inline-flex items-center gap-2 font-medium">
                  <IconLoader2 className="size-3.5 animate-spin" />
                  <span>
                    {scanningSlotNumber && pendingScanSlotRef.current
                      ? `Click a card or drag on page for slot #${scanningSlotNumber}…`
                      : 'Click a card or binder page, or drag to select…'}
                  </span>
                </span>
                <span className="font-mono text-[10px] opacity-75">Esc</span>
              </div>
            )}

            {scanError && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {scanError}
              </div>
            )}

            {renderMatchResultSection()}
          </>
        ) : authData ? (
          /* 已登录 Binder 工作台：顶部选卡册 → 统一单卡与整页框选识别工具栏 → 识卡结果与添加操作 */
          <>
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  Save to
                </span>
                {selectedBinder && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {selectedBinder.layout.cols}×{selectedBinder.layout.rows} ·{' '}
                    {selectedBinder.cardCount} cards
                  </span>
                )}
              </div>

              <Tabs
                value={targetMode}
                onValueChange={(value) => {
                  if (value === 'binder' || value === 'template') {
                    setTargetMode(value);
                    setActionError(null);
                  }
                }}
              >
                <TabsList className="w-full">
                  <TabsTrigger value="binder">
                    <IconBook2 className="size-3.5" />
                    <span>Binder</span>
                  </TabsTrigger>
                  <TabsTrigger value="template">
                    <IconLayoutGrid className="size-3.5" />
                    <span>Template</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              <div className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <SearchableSelect
                    options={binderOptions}
                    value={selectedBinderId}
                    placeholder="Select or create binder"
                    searchPlaceholder="Search or enter title (optional)…"
                    emptyHint="Click below to create with a random name"
                    createLabel={(q) => `Create "${q}" (${newBinderGrid.label})`}
                    emptyCreateLabel={`New Binder (${newBinderGrid.label})`}
                    renderCreateExtra={() =>
                      renderGridPicker(
                        newBinderGrid,
                        setNewBinderGrid,
                        !authData.isPro
                      )
                    }
                    busy={submitting}
                    onSelect={handleSelectBinder}
                    onCreate={handleCreateBinder}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={submitting || fillingPage}
                  onClick={() => void handleCreateBinder('')}
                  title={`New ${newBinderGrid.label} binder & scan`}
                  className="shrink-0"
                >
                  <IconPlus className="size-4" />
                </Button>
              </div>
            </section>

            {/* 扫描工具栏：统一单卡与整页框选识别 */}
            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="default"
                  disabled={matching || submitting || fillingPage}
                  onClick={() => handleStartScan('auto')}
                  title="Click a card or binder page, or drag to select"
                  className="flex-1"
                >
                  {scanning ? (
                    <>
                      <IconLoader2 className="size-4 animate-spin" />
                      <span>Click or drag on page…</span>
                    </>
                  ) : (
                    <>
                      <IconFocus2 className="size-4" />
                      <span>{activeMatch ? 'Scan Again' : 'Scan'}</span>
                    </>
                  )}
                </Button>
                <ShortcutKeycaps
                  shortcut={scanShortcut}
                  isMac={isMac}
                  title="Keyboard shortcut"
                  className="shrink-0"
                />
              </div>

              {scanError && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {scanError}
                </div>
              )}

              {activeMatch && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    className="flex-1"
                    onClick={handleAddAndScanNext}
                    disabled={
                      submitting ||
                      !activeMatch ||
                      !selectedBinder ||
                      selectedBinder.locked
                    }
                  >
                    {submitting ? (
                      <IconLoader2 className="size-4 animate-spin" />
                    ) : (
                      <IconFocus2 className="size-4" />
                    )}
                    <span>Add &amp; Scan Next</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0"
                    title="Add to Binder only"
                    onClick={handleAddButtonClick}
                    disabled={
                      submitting ||
                      !activeMatch ||
                      !selectedBinder ||
                      selectedBinder.locked
                    }
                  >
                    <IconBook2 className="size-4" />
                    <span>Add</span>
                  </Button>
                </div>
              )}

              {actionError && (
                <p className="text-xs text-destructive">{actionError}</p>
              )}

              {binderResult && (
                <div className="flex items-center justify-between rounded-xl bg-success/10 px-3 py-2 text-xs text-success">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <IconCheck className="size-3.5 shrink-0" />
                    <span>
                      {binderResult.created
                        ? binderResult.addedCount > 0
                          ? 'Created binder & added card'
                          : 'Created binder'
                        : binderResult.addedCount > 1
                          ? `Added ${binderResult.addedCount} cards to binder`
                          : 'Added to binder'}
                    </span>
                  </span>
                  <a
                    href={binderResult.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
                  >
                    <span>Open</span>
                    <IconExternalLink className="size-3.5" />
                  </a>
                </div>
              )}
            </section>

            {renderMatchResultSection()}
          </>
        ) : (
          /* 未登录态：仅在未登录时展示虚线大引导卡片 */
          <>
            {!activeMatch && !matching ? (
              <section className="space-y-2.5">
                <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-muted/30 px-4 py-6 text-center">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <IconFocus2 className="size-5" />
                  </div>

                  <div className="space-y-1">
                    <h1 className="text-sm font-semibold tracking-tight text-foreground">
                      Scan Pokémon cards or pages
                    </h1>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Click a card or binder page, or drag to crop anywhere on
                      this page.
                    </p>
                  </div>

                  <Button
                    type="button"
                    size="lg"
                    disabled={matching || fillingPage}
                    onClick={() => handleStartScan('auto')}
                    className="mt-1 w-full"
                  >
                    {scanning ? (
                      <>
                        <IconLoader2 className="size-4 animate-spin" />
                        <span>Click or drag on page…</span>
                      </>
                    ) : (
                      <>
                        <IconFocus2 className="size-4" />
                        <span>Scan on Page</span>
                      </>
                    )}
                  </Button>

                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>Shortcut</span>
                    <ShortcutKeycaps
                      shortcut={scanShortcut}
                      isMac={isMac}
                      kbdClassName="bg-background text-foreground"
                    />
                  </div>
                </div>

                {scanError && (
                  <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    {scanError}
                  </div>
                )}
              </section>
            ) : (
              <section className="space-y-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="default"
                    disabled={matching || fillingPage}
                    onClick={() => handleStartScan('auto')}
                    title="Click a card or binder page, or drag to select"
                    className="flex-1"
                  >
                    {scanning ? (
                      <>
                        <IconLoader2 className="size-4 animate-spin" />
                        <span>Click or drag on page…</span>
                      </>
                    ) : (
                      <>
                        <IconFocus2 className="size-4" />
                        <span>Scan Again</span>
                      </>
                    )}
                  </Button>
                  <ShortcutKeycaps
                    shortcut={scanShortcut}
                    isMac={isMac}
                    title="Keyboard shortcut"
                    className="shrink-0"
                  />
                </div>

                {scanError && (
                  <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    {scanError}
                  </div>
                )}
              </section>
            )}

            {renderMatchResultSection()}

            <section className="space-y-3 border-t border-border/70 pt-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  Save to
                </span>
              </div>

              <Tabs
                value={targetMode}
                onValueChange={(value) => {
                  if (value === 'binder' || value === 'template') {
                    setTargetMode(value);
                    setActionError(null);
                  }
                }}
              >
                <TabsList className="w-full">
                  <TabsTrigger value="binder">
                    <IconBook2 className="size-3.5" />
                    <span>Binder</span>
                  </TabsTrigger>
                  <TabsTrigger value="template">
                    <IconLayoutGrid className="size-3.5" />
                    <span>Template</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              {authLoading ? (
                <div className="flex items-center justify-center gap-2 rounded-xl bg-muted/40 px-3 py-6 text-xs text-muted-foreground">
                  <IconLoader2 className="size-4 animate-spin" />
                  <span>Signing in…</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2.5 rounded-xl bg-muted/40 px-3 py-4 text-center">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Sign in to save identified cards to your Binder or Template
                    drafts.
                  </p>
                  {authError && (
                    <p className="text-xs text-destructive">{authError}</p>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    title={
                      loggingIn ? 'Click to focus sign-in window' : undefined
                    }
                    onClick={handleOpenLogin}
                  >
                    {loggingIn && (
                      <IconLoader2 className="size-3.5 animate-spin" />
                    )}
                    <span>
                      {loggingIn
                        ? 'Waiting for sign-in…'
                        : 'Sign in to BinderPage'}
                    </span>
                  </Button>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {/* Footer — 固定底部单行栏：未登录显示品牌主站入口+Sign in，已登录显示头像昵称+主站入口+Sign out */}
      <footer className="sticky bottom-0 z-20 flex h-13 shrink-0 items-center justify-between gap-2 border-t border-border bg-background/95 px-4 backdrop-blur-sm">
        {authLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <IconLoader2 className="size-4 animate-spin" />
            <span>Signing in…</span>
          </div>
        ) : authData ? (
          (() => {
            const extraBinderSlots = Math.max(
              0,
              Math.floor(authData.extraBinderSlots ?? 0)
            );
            const hasAddonOnly = !authData.isPro && extraBinderSlots > 0;
            return (
              <>
                <div
                  className="flex min-w-0 items-center gap-2.5"
                  title={authData.user.name || authData.user.email}
                >
                  <span className="relative inline-flex shrink-0">
                    <span
                      className={cn(
                        'flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-muted-foreground',
                        authData.isPro
                          ? 'border-transparent ring-[1.5px] ring-primary/90 ring-offset-[1.5px] ring-offset-background'
                          : hasAddonOnly
                            ? 'border-transparent ring-[1.5px] ring-warning/80 ring-offset-[1.5px] ring-offset-background'
                            : null
                      )}
                    >
                      {avatarSrc && !avatarFailed ? (
                        <img
                          src={avatarSrc}
                          alt={authData.user.name || 'User'}
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarFailed(true)}
                          className="size-full object-cover"
                        />
                      ) : (
                        <IconUser className="size-[55%]" />
                      )}
                    </span>
                    {extraBinderSlots > 0 ? (
                      <span className="pointer-events-none absolute -top-1 -right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[9px] leading-none font-semibold whitespace-nowrap text-warning-foreground ring-[1.5px] ring-background tabular-nums">
                        <span className="sr-only">
                          {`${extraBinderSlots} extra binder${extraBinderSlots > 1 ? 's' : ''}`}
                        </span>
                        <span aria-hidden="true">{`+${extraBinderSlots}`}</span>
                      </span>
                    ) : null}
                    {authData.isPro ? (
                      <span className="pointer-events-none absolute -bottom-1.5 left-1/2 inline-flex h-[13px] -translate-x-1/2 items-center justify-center rounded-full bg-brand px-1.5 text-[8px] leading-none font-bold tracking-wider text-brand-foreground uppercase ring-[1.5px] ring-background">
                        <span className="sr-only">Pro member</span>
                        <span aria-hidden="true">Pro</span>
                      </span>
                    ) : null}
                  </span>
                  <span className="truncate text-xs font-medium text-foreground">
                    {authData.user.name || authData.user.email}
                  </span>
                  {IS_DEV && (
                    <span
                      title={`Dev build · ${SITE_BASE_URL}`}
                      className="shrink-0 rounded bg-warning/20 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold tracking-wider text-warning"
                    >
                      DEV
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <a
                    href={SITE_BASE_URL}
                    target="_blank"
                    rel="noreferrer"
                    title="Open BinderPage"
                    className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <span>BinderPage</span>
                    <IconExternalLink className="size-3" />
                  </a>
                  <span className="h-3 w-px bg-border" aria-hidden="true" />
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={signingOut}
                    onClick={() => setSignOutOpen(true)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
                  </Button>
                </div>
              </>
            );
          })()
        ) : (
          <>
            <a
              href={SITE_BASE_URL}
              target="_blank"
              rel="noreferrer"
              title="Open BinderPage"
              className="group flex min-w-0 items-center gap-1.5 rounded-md py-1 transition-opacity hover:opacity-80"
            >
              <img
                src="/logo.svg"
                alt="BinderPage"
                className="size-4.5 shrink-0 dark:hidden"
              />
              <img
                src="/logo-dark.svg"
                alt="BinderPage"
                className="hidden size-4.5 shrink-0 dark:block"
              />
              <img
                src="/wordmark.svg"
                alt=""
                aria-hidden="true"
                className="h-[15px] w-auto translate-y-[1.5px] dark:hidden"
              />
              <img
                src="/wordmark-dark.svg"
                alt=""
                aria-hidden="true"
                className="hidden h-[15px] w-auto translate-y-[1.5px] dark:block"
              />
              <IconExternalLink className="ml-0.5 size-3 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover:opacity-100" />
              {IS_DEV && (
                <span
                  title={`Dev build · ${SITE_BASE_URL}`}
                  className="ml-1 shrink-0 rounded bg-warning/20 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold tracking-wider text-warning"
                >
                  DEV
                </span>
              )}
            </a>
            <Button
              type="button"
              variant="outline"
              size="sm"
              title={loggingIn ? 'Click to focus sign-in window' : undefined}
              onClick={handleOpenLogin}
            >
              {loggingIn && <IconLoader2 className="size-3.5 animate-spin" />}
              <span>{loggingIn ? 'Signing in…' : 'Sign in'}</span>
            </Button>
          </>
        )}
      </footer>

      {/* 退出登录二次确认弹窗（与主站 SignOutConfirmDialog 保持一致） */}
      <AlertDialog open={signOutOpen} onOpenChange={setSignOutOpen}>
        <AlertDialogContent
          size="sm"
          onBackdropClick={() => setSignOutOpen(false)}
        >
          <AlertDialogHeader>
            <AlertDialogMedia>
              <IconLogout />
            </AlertDialogMedia>
            <AlertDialogTitle>Sign out?</AlertDialogTitle>
            <AlertDialogDescription>
              You can sign back in anytime to access your synced binders and
              templates.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setSignOutOpen(false);
                void handleSignOut();
              }}
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 隐藏文件选择器：供模板网格卡槽上传自定义图片 */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const target = uploadTargetItemRef.current;
          uploadTargetItemRef.current = null;
          if (file && target) {
            void handleOpenCropForFile(target, file);
          }
        }}
      />

      {/* 模板自定义图片裁剪弹窗 */}
      <ImageCropDialog
        open={Boolean(cropSession)}
        imageSrc={cropSession?.imageSrc ?? null}
        aspect={cropSession?.aspect ?? 8 / 11}
        initialCrop={cropSession?.initialCrop}
        busy={Boolean(uploadingItemId)}
        onCancel={() => setCropSession(null)}
        onConfirm={handleCropConfirm}
      />

      {/* 整页卡册截图切分与批量识卡弹窗（仅用于 Binder 与未登录态；Template 模式已直填 Grid） */}
      <PageGridScanDialog
        open={Boolean(pageScanSession) && !isTemplateWorkbench}
        canvas={pageScanSession?.canvas ?? null}
        previewUrl={pageScanSession?.previewUrl ?? null}
        cols={pageScanSession?.cols ?? selectedBinder?.layout.cols ?? 3}
        rows={pageScanSession?.rows ?? selectedBinder?.layout.rows ?? 3}
        locale={locale}
        filling={fillingPage}
        targetKind="binder"
        canFill={Boolean(authData && selectedBinder && !selectedBinder.locked)}
        onLocaleChange={(next) => setLocale(next)}
        onCancel={() => {
          if (!fillingPage) setPageScanSession(null);
        }}
        onConfirmFill={(cells) => void handleConfirmPageFill(cells)}
      />
    </div>
  );
}
