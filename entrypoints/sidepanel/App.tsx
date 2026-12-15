import {
  IconArrowBigUp,
  IconBook2,
  IconCheck,
  IconChevronUp,
  IconCommand,
  IconCopy,
  IconCornerDownLeft,
  IconExternalLink,
  IconFocus2,
  IconLayoutGrid,
  IconLoader2,
  IconLogout,
  IconOption,
  IconUser,
} from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { Kbd, KbdGroup } from '@/components/ui/kbd';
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
  appendCardsToBinder,
  appendCardsToTemplateDraft,
  createBinderWithCards,
  createTemplateDraftWithCards,
  fetchSessionAndBinders,
  fetchTemplateDrafts,
  signOutSession,
} from '@/lib/binderpage-api';
import {
  type IndexedCardMeta,
  extractFingerprintFromSource,
  loadFingerprintIndex,
  matchFingerprint,
} from '@/lib/card-identifier';
import { SITE_BASE_URL, cardImageUrl } from '@/lib/config';
import {
  CARD_LOCALES,
  CARD_LOCALE_META,
  type CardLocale,
  type GridOption,
  TEMPLATE_GRID_OPTIONS,
} from '@/lib/locales';
import type { CapturedCropPayload, ExtensionMessage } from '@/lib/messages';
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

const SELECTION_STORAGE_KEY = 'pci_last_target_v1';
const ACCOUNT_CACHE_KEY = 'pci_account_cache_v1';
const PENDING_SCAN_RESULT_KEY = 'pci_pending_scan_result_v1';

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

type ShortcutToken =
  | { kind: 'option' }
  | { kind: 'shift' }
  | { kind: 'command' }
  | { kind: 'control' }
  | { kind: 'enter' }
  | { kind: 'text'; label: string };

function parseShortcutTokens(shortcut: string, isMac: boolean): ShortcutToken[] {
  const raw = shortcut.trim();
  if (!raw) return [];

  // Chrome 在 macOS 上返回的快捷键常为连写符号（如 "⌥⇧P"、"⌘⇧P"），Windows/Linux 则为 "Alt+Shift+P"
  const parts = raw.includes('+')
    ? raw
        .split('+')
        .map((part) => part.trim())
        .filter(Boolean)
    : Array.from(raw).reduce<string[]>((acc, ch) => {
        if ('⌘⌥⇧⌃↵'.includes(ch)) {
          acc.push(ch);
        } else {
          const prev = acc[acc.length - 1];
          if (prev && !'⌘⌥⇧⌃↵'.includes(prev)) {
            acc[acc.length - 1] = prev + ch;
          } else {
            acc.push(ch);
          }
        }
        return acc;
      }, []);

  return parts.map((part): ShortcutToken => {
    const lower = part.toLowerCase();
    if (part === '⌥' || lower === 'option' || (isMac && lower === 'alt')) {
      return { kind: 'option' };
    }
    if (part === '⇧' || (isMac && lower === 'shift')) {
      return { kind: 'shift' };
    }
    if (part === '⌘' || lower === 'command' || lower === 'cmd' || lower === 'meta') {
      return { kind: 'command' };
    }
    if (part === '⌃' || (isMac && (lower === 'ctrl' || lower === 'control' || lower === 'macctrl'))) {
      return { kind: 'control' };
    }
    if (part === '↵' || (isMac && (lower === 'enter' || lower === 'return'))) {
      return { kind: 'enter' };
    }
    return { kind: 'text', label: part };
  });
}

function ShortcutKeycaps({
  shortcut,
  isMac,
  kbdClassName,
  className,
  title,
}: {
  shortcut: string;
  isMac: boolean;
  kbdClassName?: string;
  className?: string;
  title?: string;
}) {
  const tokens = parseShortcutTokens(shortcut, isMac);
  return (
    <KbdGroup className={className} title={title}>
      {tokens.map((token, idx) => {
        if (token.kind === 'option') {
          return (
            <Kbd key={`opt-${idx}`} className={kbdClassName} aria-label="Option">
              <IconOption stroke={2} />
            </Kbd>
          );
        }
        if (token.kind === 'shift') {
          return (
            <Kbd key={`shift-${idx}`} className={kbdClassName} aria-label="Shift">
              <IconArrowBigUp stroke={2} />
            </Kbd>
          );
        }
        if (token.kind === 'command') {
          return (
            <Kbd key={`cmd-${idx}`} className={kbdClassName} aria-label="Command">
              <IconCommand stroke={2} />
            </Kbd>
          );
        }
        if (token.kind === 'control') {
          return (
            <Kbd key={`ctrl-${idx}`} className={kbdClassName} aria-label="Control">
              <IconChevronUp stroke={2} />
            </Kbd>
          );
        }
        if (token.kind === 'enter') {
          return (
            <Kbd key={`enter-${idx}`} className={kbdClassName} aria-label="Return">
              <IconCornerDownLeft stroke={2} />
            </Kbd>
          );
        }
        return (
          <Kbd
            key={`txt-${idx}-${token.label}`}
            className={cn(token.label.length > 1 && 'px-1.5', kbdClassName)}
          >
            {token.label}
          </Kbd>
        );
      })}
    </KbdGroup>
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

  const isMac = useMemo(() => isMacPlatform(), []);
  const [scanShortcut, setScanShortcut] = useState(
    isMac ? '⌥⇧P' : 'Alt+Shift+P'
  );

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
        if (saved?.mode === 'binder' || saved?.mode === 'template') {
          setTargetMode(saved.mode);
        }
        if (typeof saved?.binderId === 'string') {
          setSelectedBinderId(saved.binderId);
        }
        if (typeof saved?.templateId === 'string') {
          setSelectedTemplateId(saved.templateId);
        }

        // 优先用本地缓存秒开登录态与列表，避免每次打开侧边栏都卡在 Checking session
        const cached = res[ACCOUNT_CACHE_KEY] as
          | Partial<CachedAccountData>
          | undefined;
        if (cached?.authData?.user?.id) {
          hasCachedAccountRef.current = true;
          setAuthData(cached.authData);
          setDrafts(Array.isArray(cached.drafts) ? cached.drafts : []);
          setAuthLoading(false);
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
      const draftItems = draftsRes?.items ?? [];
      setDrafts(draftItems);

      if (bindersRes) {
        void chrome.storage.local.set({
          [ACCOUNT_CACHE_KEY]: {
            authData: bindersRes,
            drafts: draftItems,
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

      if (draftItems.length > 0) {
        setSelectedTemplateId((prev) => {
          if (prev && draftItems.some((d) => d.id === prev)) {
            return prev;
          }
          return draftItems[0]?.id ?? '';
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

  const runMatchWithFingerprint = useCallback(
    async (fp: Float32Array, targetLocale: CardLocale) => {
      setMatching(true);
      setScanError(null);
      setActionError(null);
      setBinderResult(null);
      setTemplateResult(null);
      try {
        const started = performance.now();
        const index = await loadFingerprintIndex(targetLocale);
        const rawMatches = matchFingerprint(fp, index.vectors, index.ids, 6);
        setElapsedMs(Math.round(performance.now() - started));
        setIndexCount(index.count);

        const resolved: DisplayMatch[] = [];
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
        setMatches(resolved);
        setSelectedMatchIdx(0);
      } catch (err) {
        setMatches([]);
        setScanError(
          err instanceof Error
            ? err.message
            : `Failed to load ${targetLocale.toUpperCase()} card index`
        );
      } finally {
        setMatching(false);
      }
    },
    []
  );

  const processScanPayload = useCallback(
    async (payload: CapturedCropPayload) => {
      setScanning(false);
      setScanError(null);
      try {
        const { canvas } = await cropCapturedPayload(payload);
        const fp = extractFingerprintFromSource(canvas);
        lastFingerprintRef.current = fp;
        await runMatchWithFingerprint(fp, locale);
      } catch (err) {
        setScanError(
          err instanceof Error ? err.message : 'Failed to process crop'
        );
      }
    },
    [locale, runMatchWithFingerprint]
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
        setScanError(msg.message);
      } else if (msg.type === 'CROP_CANCELLED') {
        setScanning(false);
      } else if (msg.type === 'AUTH_COMPLETED') {
        void refreshAccountData().finally(() => {
          setLoggingIn(false);
        });
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [processScanPayload, refreshAccountData]);

  const handleStartScan = () => {
    setScanError(null);
    setScanning(true);
    chrome.runtime.sendMessage({
      type: 'START_SCAN',
    } satisfies ExtensionMessage);
  };

  const handleLocaleSwitch = (nextLocale: CardLocale) => {
    setLocale(nextLocale);
    if (lastFingerprintRef.current) {
      void runMatchWithFingerprint(lastFingerprintRef.current, nextLocale);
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

  const selectedBinder = useMemo(
    () => authData?.items.find((b) => b.id === selectedBinderId) ?? null,
    [authData, selectedBinderId]
  );

  const selectedDraft = useMemo(
    () => drafts.find((d) => d.id === selectedTemplateId) ?? null,
    [drafts, selectedTemplateId]
  );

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

  const addCardToTemplate = async (
    templateId: string,
    options?: { scanNext?: boolean }
  ) => {
    if (!activeMatch) return;
    setSubmitting(true);
    setActionError(null);
    setBinderResult(null);
    setTemplateResult(null);
    try {
      const res = await appendCardsToTemplateDraft({
        templateId,
        cards: [{ locale, externalId: activeMatch.externalId }],
      });
      setTemplateResult(res);
      setDrafts((prev) =>
        prev.map((d) =>
          d.id === templateId
            ? {
                ...d,
                cardCount: d.cardCount + (res.addedCount ?? 1),
              }
            : d
        )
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

  const handleSelectBinder = (binderId: string) => {
    setSelectedBinderId(binderId);
    setBinderResult(null);
    setActionError(null);
  };

  const handleCreateBinder = async (title: string) => {
    setSubmitting(true);
    setActionError(null);
    setBinderResult(null);
    setTemplateResult(null);
    try {
      const res = await createBinderWithCards({
        title,
        cols: newBinderGrid.cols,
        rows: newBinderGrid.rows,
        cards: [],
      });
      setSelectedBinderId(res.binderId);
      setBinderResult(res);
      await refreshAccountData(true);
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
    setActionError(null);
  };

  const handleCreateTemplate = async (title: string) => {
    setSubmitting(true);
    setActionError(null);
    setBinderResult(null);
    setTemplateResult(null);
    try {
      const sourceUrl = await getActiveTabSourceUrl();
      const res = await createTemplateDraftWithCards({
        title,
        cols: newTemplateGrid.cols,
        rows: newTemplateGrid.rows,
        cards: [],
        sourceUrl,
      });
      setSelectedTemplateId(res.id);
      setTemplateResult({ ...res, created: true });
      await refreshAccountData(true);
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
    if (targetMode === 'binder') {
      if (selectedBinder) void addCardToBinder(selectedBinder);
    } else if (selectedDraft) {
      void addCardToTemplate(selectedDraft.id);
    }
  };

  const handleAddAndScanNext = () => {
    if (targetMode === 'binder') {
      if (selectedBinder) {
        void addCardToBinder(selectedBinder, { scanNext: true });
      }
    } else if (selectedDraft) {
      void addCardToTemplate(selectedDraft.id, { scanNext: true });
    }
  };

  // 侧边栏内快捷键：扫描中按 ESC 直接退出框选；Alt+Shift+P 随时触发识卡；识别完成后按 Enter 直接 Add & Scan Next
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (signOutOpen) return;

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

      if (event.altKey && event.shiftKey && event.code === 'KeyP') {
        event.preventDefault();
        handleStartScan();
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

      if (submitting || scanning || !activeMatch) return;
      const canAdd =
        targetMode === 'binder'
          ? Boolean(selectedBinder && !selectedBinder.locked)
          : Boolean(selectedDraft);
      if (!canAdd) return;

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
      <p className="px-0.5 text-[11px] font-medium text-muted-foreground">
        Grid size
      </p>
      <div className="grid grid-cols-4 gap-1">
        {TEMPLATE_GRID_OPTIONS.map((opt) => {
          const active =
            opt.cols === current.cols && opt.rows === current.rows;
          const locked =
            restrictToFree3x3 && (opt.cols !== 3 || opt.rows !== 3);
          return (
            <button
              key={opt.label}
              type="button"
              disabled={locked}
              title={locked ? 'Pro plan only' : opt.label}
              onClick={() => onChange(opt)}
              className={cn(
                'cursor-pointer rounded-md border py-1 font-mono text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background text-foreground hover:bg-muted'
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <main className="flex flex-1 flex-col gap-5 p-4">
        {/* 识卡区域：未识别时展示紧凑引导卡片，已识别后自动收起为顶部快捷条 */}
        {!activeMatch && !matching ? (
          <section className="space-y-2.5">
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-muted/30 px-4 py-6 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <IconFocus2 className="size-5" />
              </div>

              <div className="space-y-1">
                <h1 className="text-sm font-semibold tracking-tight text-foreground">
                  Scan any Pokémon card
                </h1>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Click a card image or drag to crop anywhere on this page.
                </p>
              </div>

              <Button
                type="button"
                size="lg"
                onClick={handleStartScan}
                className="mt-1 w-full"
              >
                {scanning ? (
                  <>
                    <IconLoader2 className="size-4 animate-spin" />
                    <span>Click a card or drag on page…</span>
                  </>
                ) : (
                  <>
                    <IconFocus2 className="size-4" />
                    <span>Scan Card on Page</span>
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
                onClick={handleStartScan}
                className="flex-1"
              >
                {scanning ? (
                  <>
                    <IconLoader2 className="size-4 animate-spin" />
                    <span>Click a card or drag on page…</span>
                  </>
                ) : (
                  <>
                    <IconFocus2 className="size-4" />
                    <span>Scan Another Card</span>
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

        {/* 识别结果区 */}
        {matching ? (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-border bg-card py-12 text-xs text-muted-foreground">
            <IconLoader2 className="size-5 animate-spin text-primary" />
            <span>
              Matching against {CARD_LOCALE_META[locale].label} index…
            </span>
          </div>
        ) : activeMatch ? (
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
                    Other matches
                  </p>
                  <div className="grid grid-cols-5 gap-1.5">
                    {matches.slice(0, 5).map((m, idx) => (
                      <button
                        key={m.externalId}
                        type="button"
                        onClick={() => {
                          setSelectedMatchIdx(idx);
                          setBinderResult(null);
                          setTemplateResult(null);
                          setActionError(null);
                        }}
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
        ) : null}

        {/* 保存目标区：无外层 Card 包裹，清晰分隔 */}
        <section className="space-y-3 border-t border-border/70 pt-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Save to
            </span>
            {authData &&
              (targetMode === 'binder' && selectedBinder ? (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {selectedBinder.layout.cols}×{selectedBinder.layout.rows} ·{' '}
                  {selectedBinder.cardCount} cards
                </span>
              ) : targetMode === 'template' && selectedDraft ? (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {selectedDraft.cols}×{selectedDraft.rows} ·{' '}
                  {selectedDraft.cardCount} cards
                </span>
              ) : null)}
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

          {authLoading && !authData ? (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-muted/40 px-3 py-6 text-xs text-muted-foreground">
              <IconLoader2 className="size-4 animate-spin" />
              <span>Signing in…</span>
            </div>
          ) : !authData ? (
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
                title={loggingIn ? 'Click to focus sign-in window' : undefined}
                onClick={handleOpenLogin}
              >
                {loggingIn && <IconLoader2 className="size-3.5 animate-spin" />}
                <span>
                  {loggingIn ? 'Waiting for sign-in…' : 'Sign in to BinderPage'}
                </span>
              </Button>
            </div>
          ) : targetMode === 'binder' ? (
            <div className="space-y-2.5">
              <SearchableSelect
                options={binderOptions}
                value={selectedBinderId}
                placeholder="Select or create binder"
                searchPlaceholder="Search binders…"
                emptyHint="No binders yet — type a name to create"
                createLabel={(q) => `Create "${q}" (${newBinderGrid.label})`}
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
            </div>
          ) : (
            <div className="space-y-2.5">
              <SearchableSelect
                options={templateOptions}
                value={selectedTemplateId}
                placeholder="Select or create draft"
                searchPlaceholder="Search template drafts…"
                emptyHint="No drafts yet — type a name to create"
                createLabel={(q) => `Create "${q}" (${newTemplateGrid.label})`}
                renderCreateExtra={() =>
                  renderGridPicker(newTemplateGrid, setNewTemplateGrid, false)
                }
                busy={submitting}
                onSelect={handleSelectTemplate}
                onCreate={handleCreateTemplate}
              />

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  className="flex-1"
                  onClick={handleAddAndScanNext}
                  disabled={submitting || !activeMatch || !selectedDraft}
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
                  title="Add to Template only"
                  onClick={handleAddButtonClick}
                  disabled={submitting || !activeMatch || !selectedDraft}
                >
                  <IconLayoutGrid className="size-4" />
                  <span>Add</span>
                </Button>
              </div>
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

          {templateResult && (
            <div className="flex items-center justify-between rounded-xl bg-success/10 px-3 py-2 text-xs text-success">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <IconCheck className="size-3.5 shrink-0" />
                <span>
                  {templateResult.created
                    ? (templateResult.addedCount ?? 0) > 0
                      ? 'Created draft & added card'
                      : 'Created draft'
                    : 'Added to template draft'}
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
      </main>

      {/* Footer — 固定底部单行栏：未登录显示品牌主站入口+Sign in，已登录显示头像昵称+主站入口+Sign out */}
      <footer className="sticky bottom-0 z-20 flex h-13 shrink-0 items-center justify-between gap-2 border-t border-border bg-background/95 px-4 backdrop-blur-sm">
        {authLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <IconLoader2 className="size-4 animate-spin" />
            <span>Signing in…</span>
          </div>
        ) : authData ? (
          <>
            <div
              className="flex min-w-0 items-center gap-2"
              title={authData.user.name || authData.user.email}
            >
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-muted-foreground',
                  authData.isPro &&
                    'border-transparent ring-2 ring-primary ring-offset-1 ring-offset-background'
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
                  <IconUser className="size-3.5" />
                )}
              </span>
              <span className="truncate text-xs font-medium text-foreground">
                {authData.user.name || authData.user.email}
              </span>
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
    </div>
  );
}
