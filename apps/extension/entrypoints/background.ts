import { IS_DEV, SITE_BASE_URL, loginPopupUrl } from '../lib/config';
import type {
  CapturedCropPayload,
  ExtensionMessage,
  ScanMode,
} from '../lib/messages';

const CONTEXT_MENU_ID = 'identify-pokemon-card';
const PENDING_CAPTURE_KEY = 'pci_pending_capture_v1';
export const PENDING_SCAN_RESULT_KEY = 'pci_pending_scan_result_v1';

interface PendingCapture {
  screenshotDataUrl: string;
  tabId: number;
  mode: ScanMode;
}

let loginWindowId: number | null = null;
// 内存兜底（当 storage.session 不可用或配额超限时降级使用）
let memoryPendingCapture: PendingCapture | null = null;
// 递增扫描代际令牌，用于防止 captureVisibleTab 期间收到 CANCEL_SCAN 导致遮罩被晚一步重新注入
let activeScanToken = 0;
let activeScanTabId: number | null = null;

async function savePendingCapture(capture: PendingCapture): Promise<void> {
  memoryPendingCapture = capture;
  try {
    await chrome.storage.session?.set({ [PENDING_CAPTURE_KEY]: capture });
  } catch {
    // 截图超过 session storage 单项限制时回退内存缓存
  }
}

async function readPendingCapture(): Promise<PendingCapture | null> {
  if (memoryPendingCapture) return memoryPendingCapture;
  try {
    const res = await chrome.storage.session?.get(PENDING_CAPTURE_KEY);
    return (res?.[PENDING_CAPTURE_KEY] as PendingCapture | undefined) ?? null;
  } catch {
    return null;
  }
}

async function clearPendingCapture(): Promise<void> {
  memoryPendingCapture = null;
  try {
    await chrome.storage.session?.remove(PENDING_CAPTURE_KEY);
  } catch {
    // ignore
  }
}

async function savePendingResult(payload: CapturedCropPayload): Promise<void> {
  try {
    await chrome.storage.session?.set({ [PENDING_SCAN_RESULT_KEY]: payload });
  } catch {
    // ignore quota errors
  }
}

function sendRuntimeMessageSafe(message: ExtensionMessage) {
  chrome.runtime.sendMessage(message).catch(() => {
    // Side Panel 尚未挂载或已关闭时忽略未接收报错
  });
}

async function teardownOverlayOnTab(tabId: number): Promise<void> {
  await Promise.allSettled([
    chrome.tabs.sendMessage(tabId, {
      type: 'CANCEL_SCAN',
    } satisfies ExtensionMessage),
    chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        window.dispatchEvent(new CustomEvent('__pci_cancel_scan__'));
        document.getElementById('__pokemon_card_identifier_overlay__')?.remove();
      },
    }),
  ]);
}

async function cancelActiveScan(): Promise<void> {
  activeScanToken += 1;
  const pending = await readPendingCapture();
  const targetTabIds = new Set<number>();

  if (pending?.tabId != null) {
    targetTabIds.add(pending.tabId);
  }
  if (activeScanTabId != null) {
    targetTabIds.add(activeScanTabId);
  }

  activeScanTabId = null;
  await clearPendingCapture();

  if (targetTabIds.size === 0) {
    const [active] = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    if (active?.id != null) {
      targetTabIds.add(active.id);
    }
  }

  await Promise.allSettled(
    Array.from(targetTabIds, (tabId) => teardownOverlayOnTab(tabId))
  );
  sendRuntimeMessageSafe({ type: 'CROP_CANCELLED' });
}

async function startScanOnActiveTab(
  explicitTab?: chrome.tabs.Tab,
  scanMode: ScanMode = 'auto'
) {
  const scanToken = ++activeScanToken;
  try {
    let tab = explicitTab;
    if (!tab) {
      const [active] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      tab = active;
    }

    if (scanToken !== activeScanToken) return;

    if (!tab?.id || tab.windowId == null) {
      sendRuntimeMessageSafe({
        type: 'SCAN_ERROR',
        message: 'No active tab found to capture.',
      });
      return;
    }

    const url = tab.url ?? '';
    if (
      url.startsWith('chrome://') ||
      url.startsWith('chrome-extension://') ||
      url.startsWith('edge://') ||
      url.startsWith('about:')
    ) {
      sendRuntimeMessageSafe({
        type: 'SCAN_ERROR',
        message:
          'Chrome blocks capturing internal browser pages. Switch to a webpage (e.g. Reddit, Pinterest) and try again.',
      });
      return;
    }

    activeScanTabId = tab.id;
    sendRuntimeMessageSafe({ type: 'SCAN_STARTED', mode: scanMode });

    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'png',
    });
    if (scanToken !== activeScanToken) return;

    await savePendingCapture({
      screenshotDataUrl: dataUrl,
      tabId: tab.id,
      mode: scanMode,
    });
    if (scanToken !== activeScanToken) {
      await clearPendingCapture();
      return;
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (mode: ScanMode) => {
        (window as unknown as { __pci_scan_mode__?: ScanMode }).__pci_scan_mode__ =
          mode;
      },
      args: [scanMode],
    });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['crop-overlay.js'],
    });
    if (scanToken !== activeScanToken) {
      await clearPendingCapture();
      await teardownOverlayOnTab(tab.id);
    }
  } catch (error) {
    if (scanToken !== activeScanToken) return;
    activeScanTabId = null;
    await clearPendingCapture();
    const message =
      error instanceof Error
        ? error.message
        : 'Could not capture this page. Try reloading the tab.';
    sendRuntimeMessageSafe({
      type: 'SCAN_ERROR',
      message,
    });
  }
}

async function openLoginPopup() {
  try {
    if (loginWindowId != null) {
      try {
        await chrome.windows.update(loginWindowId, { focused: true });
        return;
      } catch {
        loginWindowId = null;
      }
    }

    const width = 480;
    const height = 660;
    let left: number | undefined;
    let top: number | undefined;

    try {
      const current = await chrome.windows.getLastFocused();
      if (
        current.left != null &&
        current.top != null &&
        current.width != null &&
        current.height != null
      ) {
        left = Math.round(current.left + (current.width - width) / 2);
        top = Math.round(current.top + (current.height - height) / 2);
      }
    } catch {
      // 忽略窗口居中计算失败，交由系统默认定位
    }

    const created = await chrome.windows.create({
      url: loginPopupUrl(),
      type: 'popup',
      width,
      height,
      left,
      top,
      focused: true,
    });

    loginWindowId = created.id ?? null;
  } catch {
    loginWindowId = null;
    sendRuntimeMessageSafe({ type: 'AUTH_COMPLETED' });
  }
}

function waitForTabComplete(tabId: number, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (
      updatedId: number,
      info: { status?: string }
    ) => {
      if (updatedId === tabId && info.status === 'complete') done();
    };
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    void chrome.tabs.get(tabId).then((t) => {
      if (t.status === 'complete') done();
    }).catch(done);
  });
}

/**
 * 打开 Google Images 并自动点开 Google Lens 面板、在 MAIN world 以粘贴/文件注入方式直接开始搜图：
 * - 不再使用 url 传参（无论本地 dev 还是线上图，都统一走图片粘贴/上传流程）；
 * - 同时侧边栏已把 PNG 写入系统剪贴板，若页面 DOM 变动也可直接按 ⌘V / Ctrl+V 立即搜索。
 */
async function openGoogleLensSearch(input: {
  imageUrl: string;
  imageDataUrl?: string;
  filename?: string;
}): Promise<void> {
  const tab = await chrome.tabs.create({
    url: 'https://www.google.com/imghp?hl=en',
    active: true,
  });
  if (!tab.id || !input.imageDataUrl) return;
  await waitForTabComplete(tab.id);

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: async (dataUrl: string, filename: string) => {
        const res = await fetch(dataUrl);
        const blob = await res.blob();
        const file = new File([blob], filename, {
          type: blob.type || 'image/png',
        });

        const buildTransfer = () => {
          const dt = new DataTransfer();
          dt.items.add(file);
          return dt;
        };

        const findFileInput = () =>
          document.querySelector<HTMLInputElement>(
            'input[type="file"][name="encoded_image"], input[type="file"]'
          );

        const findLensButton = () =>
          document.querySelector<HTMLElement>(
            'div[role="button"][data-base-lens-url], [data-base-lens-url], div.nDcEnd, [aria-label*="Search by image"], [aria-label*="按图搜索"]'
          );

        // 1. 先点开 Google Images 搜索框里的 Lens 相机按钮，打开上传/粘贴面板
        if (!findFileInput()) {
          for (let i = 0; i < 20; i++) {
            const btn = findLensButton();
            if (btn) {
              btn.click();
              break;
            }
            await new Promise((r) => setTimeout(r, 150));
          }
        }

        // 2. 等待上传面板就绪（出现 file input）
        let fileInput = findFileInput();
        for (let i = 0; i < 30 && !fileInput; i++) {
          await new Promise((r) => setTimeout(r, 150));
          fileInput = findFileInput();
        }

        // 3. 在 MAIN world 派发真实 paste 事件（与 ⌘V 相同路径）
        const pasteEvent = new ClipboardEvent('paste', {
          clipboardData: buildTransfer(),
          bubbles: true,
          cancelable: true,
        });
        (document.activeElement || document).dispatchEvent(pasteEvent);
        document.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData: buildTransfer(),
            bubbles: true,
            cancelable: true,
          })
        );
        window.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData: buildTransfer(),
            bubbles: true,
            cancelable: true,
          })
        );

        // 4. 若 400ms 后页面尚未开始上传/跳转，直接填充 Lens 面板的 file input 并触发 change
        await new Promise((r) => setTimeout(r, 400));
        const inputNow = findFileInput();
        if (inputNow) {
          inputNow.files = buildTransfer().files;
          inputNow.dispatchEvent(new Event('input', { bubbles: true }));
          inputNow.dispatchEvent(new Event('change', { bubbles: true }));
        }
      },
      args: [input.imageDataUrl, input.filename || 'michi-artwork.png'],
    });
  } catch {
    // 注入失败时用户可直接按 ⌘V / Ctrl+V（侧边栏已将图片写入剪贴板）
  }
}

function applyDevBadge() {
  if (!IS_DEV) return;
  void chrome.action.setBadgeText({ text: 'DEV' });
  void chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
  void chrome.action.setBadgeTextColor?.({ color: '#111827' });
}

export default defineBackground(() => {
  // 点击工具栏图标直接打开 Side Panel
  void chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true });
  applyDevBadge();

  chrome.runtime.onInstalled.addListener(() => {
    applyDevBadge();
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_ID,
        title: IS_DEV
          ? 'Scan Pokemon Card / Page (DEV)'
          : 'Scan Pokemon Card / Page',
        contexts: ['page', 'image'],
      });
    });
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.windowId) return;
    if (info.menuItemId !== CONTEXT_MENU_ID) return;
    // sidePanel.open 必须在用户手势同步栈内调用，不能先 await 其他异步 API
    void chrome.sidePanel?.open({ windowId: tab.windowId }).catch(() => {});
    void startScanOnActiveTab(tab);
  });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command !== 'scan-card') return;
    // 直接使用 onCommand 传入的 tab 同步打开 Side Panel，避免先 await tabs.query 导致用户手势失效报错
    if (tab?.windowId != null) {
      void chrome.sidePanel?.open({ windowId: tab.windowId }).catch(() => {});
    }
    void startScanOnActiveTab(tab);
  });

  // 若正在扫描的目标标签页被关闭，及时重置侧边栏扫描态
  chrome.tabs.onRemoved.addListener((closedTabId) => {
    void (async () => {
      const pending = await readPendingCapture();
      if (pending && pending.tabId === closedTabId) {
        await clearPendingCapture();
        sendRuntimeMessageSafe({ type: 'CROP_CANCELLED' });
      }
    })();
  });

  // 监听主站登录弹窗：当 Better Auth 登录成功并跳离 /auth/* 时自动关闭弹窗并通知侧边栏刷新
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (loginWindowId == null || tab.windowId !== loginWindowId) return;
    const url = changeInfo.url ?? tab.url;
    if (!url || !url.startsWith(SITE_BASE_URL)) return;

    try {
      const parsed = new URL(url);
      const isAuthPath = parsed.pathname.startsWith('/auth');
      if (!isAuthPath && changeInfo.status === 'complete') {
        const winId = loginWindowId;
        loginWindowId = null;
        void chrome.windows.remove(winId).catch(() => {});
        sendRuntimeMessageSafe({ type: 'AUTH_COMPLETED' });
      }
    } catch {
      // ignore invalid URL
    }
  });

  chrome.windows.onRemoved.addListener((windowId) => {
    if (windowId === loginWindowId) {
      loginWindowId = null;
      // 用户手动关窗时也通知侧边栏重新校验一次登录态
      sendRuntimeMessageSafe({ type: 'AUTH_COMPLETED' });
    }
  });

  chrome.runtime.onMessage.addListener(
    (message: ExtensionMessage, sender, sendResponse) => {
      if (message.type === 'START_SCAN') {
        void startScanOnActiveTab(undefined, message.mode ?? 'auto');
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'CANCEL_SCAN') {
        void cancelActiveScan().finally(() => {
          sendResponse({ ok: true });
        });
        return true;
      }

      if (message.type === 'OPEN_LOGIN_POPUP') {
        void openLoginPopup();
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'SEARCH_ARTWORK_ON_GOOGLE') {
        void openGoogleLensSearch(message);
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'CROP_SELECTED') {
        activeScanTabId = null;
        void (async () => {
          const pending = await readPendingCapture();
          await clearPendingCapture();

          if (
            !pending ||
            (sender.tab?.id != null && pending.tabId !== sender.tab.id)
          ) {
            sendRuntimeMessageSafe({
              type: 'SCAN_ERROR',
              message: 'Captured screenshot expired. Please click Scan again.',
            });
            return;
          }

          const payload: CapturedCropPayload = {
            screenshotDataUrl: pending.screenshotDataUrl,
            rect: message.rect,
            sourceUrl: message.sourceUrl,
            sourceTitle: message.sourceTitle,
            mode: pending.mode ?? 'auto',
          };

          // 先写入 session storage 兜底，防止首次打开 Side Panel 时监听尚未就绪丢结果
          await savePendingResult(payload);
          sendRuntimeMessageSafe({
            type: 'SCAN_RESULT_READY',
            payload,
          });
        })();
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'CROP_CANCELLED') {
        activeScanToken += 1;
        activeScanTabId = null;
        void clearPendingCapture();
        sendResponse({ ok: true });
        return false;
      }

      return false;
    }
  );
});
