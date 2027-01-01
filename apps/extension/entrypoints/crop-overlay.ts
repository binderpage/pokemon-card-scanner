import type { ExtensionMessage, ScanMode } from '../lib/messages';

const HOST_ID = '__pokemon_card_identifier_overlay__';
const CANCEL_EVENT = '__pci_cancel_scan__';

interface CardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 检测鼠标下方是否存在目标图像元素（img / canvas / 背景图）。
 * - card 模式（单槽位定向重扫）：仅匹配单卡比例（约 63:88，容差 0.58–0.88）与单卡尺寸；
 * - auto / page 模式：同时支持单张卡牌图与整页卡册大图（最小 100×100，宽高比 0.45–2.2），一键点选或拖拽框选均可。
 */
function findCardRectAtPoint(
  host: HTMLElement,
  clientX: number,
  clientY: number,
  mode: ScanMode
): CardRect | null {
  const prevPointer = host.style.pointerEvents;
  host.style.pointerEvents = 'none';
  const elements = document.elementsFromPoint(clientX, clientY);
  host.style.pointerEvents = prevPointer;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isCardOnly = mode === 'card';

  for (const el of elements) {
    if (el === host || el === document.documentElement || el === document.body) {
      continue;
    }

    const isImgOrCanvas = el.tagName === 'IMG' || el.tagName === 'CANVAS';
    const hasBgImage =
      !isImgOrCanvas &&
      el instanceof HTMLElement &&
      getComputedStyle(el).backgroundImage.includes('url(');

    if (!isImgOrCanvas && !hasBgImage) continue;

    const r = el.getBoundingClientRect();
    const x = Math.max(0, r.left);
    const y = Math.max(0, r.top);
    const right = Math.min(vw, r.right);
    const bottom = Math.min(vh, r.bottom);
    const width = right - x;
    const height = bottom - y;

    if (width < 40 || height < 56) {
      continue;
    }

    const ratio = width / height;
    const matchesSingleCard =
      width <= 620 && height <= 860 && ratio >= 0.58 && ratio <= 0.88;
    if (matchesSingleCard) {
      return { x, y, width, height };
    }

    const areaRatio = (width * height) / Math.max(1, vw * vh);
    const maxAreaRatio = hasBgImage ? 0.65 : 0.9;
    if (
      !isCardOnly &&
      width >= 100 &&
      height >= 100 &&
      ratio >= 0.45 &&
      ratio <= 2.2 &&
      areaRatio < maxAreaRatio
    ) {
      return { x, y, width, height };
    }
  }

  return null;
}

/**
 * 按需注入的轻量全屏框选遮罩（Unlisted Script，编译输出为 crop-overlay.js）：
 * 使用 Shadow DOM 隔离样式，不污染宿主页面。
 * - 支持直接点击单张卡牌图快速选中
 * - 支持按住拖拽框选
 * - 支持点击定起点、移动后再点击定终点（两点框选）
 */
export default defineUnlistedScript(() => {
  // 若已有旧遮罩，先派发清理事件卸载旧监听器再移除 DOM
  window.dispatchEvent(new CustomEvent(CANCEL_EVENT));
  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;user-select:none;-webkit-user-select:none;';

  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `
    .backdrop {
      position: fixed;
      inset: 0;
      background: rgba(9, 9, 11, 0.35);
      cursor: crosshair;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .hint {
      position: fixed;
      top: 16px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(24, 24, 27, 0.92);
      color: #fafafa;
      font-size: 13px;
      font-weight: 500;
      padding: 8px 12px 8px 16px;
      border-radius: 999px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
      pointer-events: none;
      display: flex;
      align-items: center;
      gap: 10px;
      white-space: nowrap;
    }
    .hint button {
      pointer-events: auto;
      cursor: pointer;
      border: none;
      background: rgba(255, 255, 255, 0.16);
      color: #fafafa;
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 11px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      transition: background 120ms ease;
    }
    .hint button:hover {
      background: rgba(255, 255, 255, 0.28);
    }
    .hover-box {
      position: fixed;
      display: none;
      border: 2px solid #3b82f6;
      border-radius: 6px;
      background: rgba(59, 130, 246, 0.12);
      box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.35) inset;
      pointer-events: none;
      box-sizing: border-box;
    }
    .hover-badge {
      position: absolute;
      bottom: -24px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(24, 24, 27, 0.92);
      color: #93c5fd;
      font-size: 11px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 4px;
      white-space: nowrap;
    }
    .selection {
      position: fixed;
      display: none;
      border: 2px solid #facc15;
      border-radius: 6px;
      box-shadow: 0 0 0 9999px rgba(9, 9, 11, 0.48), 0 0 0 1px rgba(0, 0, 0, 0.4) inset;
      pointer-events: none;
      box-sizing: border-box;
    }
    .badge {
      position: absolute;
      bottom: -26px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(24, 24, 27, 0.9);
      color: #facc15;
      font-size: 11px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      padding: 2px 7px;
      border-radius: 4px;
      white-space: nowrap;
    }
  `;

  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';

  const rawMode = (window as unknown as { __pci_scan_mode__?: ScanMode })
    .__pci_scan_mode__;
  const scanMode: ScanMode =
    rawMode === 'card' || rawMode === 'page' ? rawMode : 'auto';
  const isCardOnly = scanMode === 'card';

  const hint = document.createElement('div');
  hint.className = 'hint';
  const hintLabel = document.createElement('span');
  hintLabel.textContent = isCardOnly
    ? 'Click a card or drag to select'
    : 'Click a card or page, or drag to select';
  const escButton = document.createElement('button');
  escButton.type = 'button';
  escButton.textContent = 'ESC';
  escButton.title = 'Cancel (ESC)';
  hint.append(hintLabel, escButton);

  const hoverBox = document.createElement('div');
  hoverBox.className = 'hover-box';
  const hoverBadge = document.createElement('div');
  hoverBadge.className = 'hover-badge';
  hoverBadge.textContent = 'Click to scan';
  hoverBox.appendChild(hoverBadge);

  const selection = document.createElement('div');
  selection.className = 'selection';
  const badge = document.createElement('div');
  badge.className = 'badge';
  selection.appendChild(badge);

  shadow.append(style, backdrop, hoverBox, selection, hint);
  document.documentElement.appendChild(host);

  let startX = 0;
  let startY = 0;
  let pointerDown = false;
  let dragging = false;
  let clickBoxActive = false;
  let hoveredCard: CardRect | null = null;
  let hoverRafId: number | null = null;
  let lastHoverPoint: { x: number; y: number } | null = null;

  const updateSelectionBox = (currentX: number, currentY: number) => {
    const x = Math.min(startX, currentX);
    const y = Math.min(startY, currentY);
    const width = Math.abs(currentX - startX);
    const height = Math.abs(currentY - startY);

    selection.style.display = 'block';
    selection.style.left = `${x}px`;
    selection.style.top = `${y}px`;
    selection.style.width = `${width}px`;
    selection.style.height = `${height}px`;

    if (width > 12 && height > 12) {
      const ratio = width / height;
      const ideal = 63 / 88;
      const close = Math.abs(ratio - ideal) < 0.14;
      badge.textContent =
        isCardOnly && close
          ? `${Math.round(width)}×${Math.round(height)} · Card ratio`
          : `${Math.round(width)}×${Math.round(height)}`;
    } else {
      badge.textContent = '';
    }
  };

  let cleanedUp = false;

  const onRuntimeMessage = (message: ExtensionMessage) => {
    if (message.type === 'CANCEL_SCAN') {
      cleanup();
    }
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (hoverRafId != null) {
      cancelAnimationFrame(hoverRafId);
      hoverRafId = null;
    }
    window.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('mouseup', onMouseUp, true);
    window.removeEventListener(CANCEL_EVENT, cleanup);
    chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    host.remove();
  };

  const cancel = () => {
    cleanup();
    void chrome.runtime.sendMessage({
      type: 'CROP_CANCELLED',
    } satisfies ExtensionMessage);
  };

  const submitRect = (rect: CardRect) => {
    cleanup();
    void chrome.runtime.sendMessage({
      type: 'CROP_SELECTED',
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      },
      sourceUrl: window.location.href,
      sourceTitle: document.title,
    } satisfies ExtensionMessage);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      cancel();
    }
  };

  escButton.addEventListener('mousedown', (event) => {
    event.stopPropagation();
  });
  escButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });

  backdrop.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();

    // 两点框选模式下，第二次点击直接确认框选区域
    if (clickBoxActive) {
      clickBoxActive = false;
      const x = Math.min(startX, event.clientX);
      const y = Math.min(startY, event.clientY);
      const width = Math.abs(event.clientX - startX);
      const height = Math.abs(event.clientY - startY);
      if (width < 20 || height < 20) {
        cancel();
        return;
      }
      submitRect({ x, y, width, height });
      return;
    }

    pointerDown = true;
    dragging = false;
    startX = event.clientX;
    startY = event.clientY;
  });

  const onMouseMove = (event: MouseEvent) => {
    if (clickBoxActive) {
      updateSelectionBox(event.clientX, event.clientY);
      return;
    }

    if (pointerDown) {
      const dx = Math.abs(event.clientX - startX);
      const dy = Math.abs(event.clientY - startY);
      if (!dragging && (dx >= 8 || dy >= 8)) {
        dragging = true;
        hoverBox.style.display = 'none';
      }
      if (dragging) {
        updateSelectionBox(event.clientX, event.clientY);
      }
      return;
    }

    // 未拖拽时通过 rAF 节流检测鼠标下方的单张卡牌图，避免在重 DOM 页面掉帧
    lastHoverPoint = { x: event.clientX, y: event.clientY };
    if (hoverRafId == null) {
      hoverRafId = requestAnimationFrame(() => {
        hoverRafId = null;
        if (!lastHoverPoint || pointerDown || clickBoxActive) return;
        hoveredCard = findCardRectAtPoint(
          host,
          lastHoverPoint.x,
          lastHoverPoint.y,
          scanMode
        );
        if (hoveredCard) {
          hoverBox.style.display = 'block';
          hoverBox.style.left = `${hoveredCard.x}px`;
          hoverBox.style.top = `${hoveredCard.y}px`;
          hoverBox.style.width = `${hoveredCard.width}px`;
          hoverBox.style.height = `${hoveredCard.height}px`;
          backdrop.style.cursor = 'pointer';
        } else {
          hoverBox.style.display = 'none';
          backdrop.style.cursor = 'crosshair';
        }
      });
    }
  };

  const onMouseUp = (event: MouseEvent) => {
    if (!pointerDown) return;
    pointerDown = false;

    if (dragging) {
      dragging = false;
      const x = Math.min(startX, event.clientX);
      const y = Math.min(startY, event.clientY);
      const width = Math.abs(event.clientX - startX);
      const height = Math.abs(event.clientY - startY);
      if (width < 20 || height < 20) {
        cancel();
        return;
      }
      submitRect({ x, y, width, height });
      return;
    }

    // 单击（未拖拽）：若命中的是目标图，直接选中识别；否则进入两点框选模式
    const cardAtClick =
      hoveredCard ??
      findCardRectAtPoint(host, event.clientX, event.clientY, scanMode);
    if (cardAtClick) {
      submitRect(cardAtClick);
      return;
    }

    clickBoxActive = true;
    hoverBox.style.display = 'none';
    backdrop.style.cursor = 'crosshair';
    hintLabel.textContent = 'Move mouse and click again to finish';
    updateSelectionBox(event.clientX, event.clientY);
  };

  window.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener(CANCEL_EVENT, cleanup);
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
});
