import {
  IconCrop,
  IconExternalLink,
  IconLayoutGrid,
  IconLoader2,
  IconLock,
  IconPhotoPlus,
  IconPhotoSearch,
  IconPlus,
  IconRefresh,
  IconX,
} from '@tabler/icons-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from 'react';
import {
  GridLayout,
  type Compactor,
  type LayoutItem as GridItemRect,
} from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import { ShortcutKeycaps } from '@/components/ui/shortcut-keycaps';
import {
  type GridLayoutSpec,
  PAGE_INSET_X,
  type TemplateGridItem,
  applyItemLayout,
  getCroppedImageStyle,
  getItemCropArea,
  isCustomCard,
  isInside,
  pageAspectRatio,
  pageCellMetrics,
  rectsOverlap,
  withEmptyItems,
} from '@/lib/template-grid';
import { cn } from '@/lib/utils';

interface TemplateGridEditorProps {
  layout: GridLayoutSpec;
  items: TemplateGridItem[];
  loading?: boolean;
  saving?: boolean;
  disabled?: boolean;
  scanning?: boolean;
  uploadingItemId?: string | null;
  editUrl?: string;
  isPro: boolean;
  targetSlotId?: string | null;
  lastPlacedItemId?: string | null;
  searchingArtItemId?: string | null;
  scanShortcut?: string;
  isMac?: boolean;
  onItemsChange: (nextItems: TemplateGridItem[]) => void;
  onScanEmptySlot: (item: TemplateGridItem) => void;
  onRescanSlot: (item: TemplateGridItem) => void;
  onScanNext?: () => void;
  onScanPage?: () => void;
  onRequestUpload: (item: TemplateGridItem) => void;
  onDropImageFile: (item: TemplateGridItem, file: File) => void;
  onDropImageUrl?: (item: TemplateGridItem, imageUrl: string) => void;
  onSearchOriginalArt?: (item: TemplateGridItem) => void;
  onRequestCrop: (item: TemplateGridItem) => void;
  onClearSlot: (item: TemplateGridItem) => void;
  onProRequired: (feature: 'merge' | 'upload') => void;
}

/**
 * 量容器宽度：与主站 page-preview.tsx 一致，用 clientWidth + ResizeObserver，
 * 首帧量到 0 时用 rAF 补测，容器尺寸变化时自动同步。
 */
function useBoxWidth(): {
  ref: RefObject<HTMLDivElement | null>;
  width: number;
} {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const read = () => {
      const next = node.clientWidth;
      if (next > 0) setWidth((prev) => (prev === next ? prev : next));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    const raf = requestAnimationFrame(read);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);
  return { ref, width };
}

function toRect(item: TemplateGridItem, lockResize = false): GridItemRect {
  if (lockResize) {
    return {
      i: item.i,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      minW: item.w,
      maxW: item.w,
      minH: item.h,
      maxH: item.h,
    };
  }
  return { i: item.i, x: item.x, y: item.y, w: item.w, h: item.h };
}

function sameLayout(
  a: readonly GridItemRect[] | null,
  b: readonly GridItemRect[]
): boolean {
  if (!a || a.length !== b.length) return false;
  for (const item of b) {
    const match = a.find((x) => x.i === item.i);
    if (!match) return false;
    if (
      match.x !== item.x ||
      match.y !== item.y ||
      match.w !== item.w ||
      match.h !== item.h
    ) {
      return false;
    }
  }
  return true;
}

/**
 * 与主站 page-preview.tsx 完全一致的拖拽换位算法：
 * 以拖拽开始前的快照为基准，把 draggedId 放到 (targetX, targetY)，
 * 目标区域里的块整体换进 draggedId 腾出的空位，其余块保持原位。
 */
function swapRglLayout(
  startRects: readonly GridItemRect[],
  draggedId: string,
  targetX: number,
  targetY: number
): GridItemRect[] {
  const origin = startRects.find((r) => r.i === draggedId);
  if (!origin || (origin.x === targetX && origin.y === targetY)) {
    return startRects.map((r) => ({ ...r, moved: false }));
  }

  const target = { x: targetX, y: targetY, w: origin.w, h: origin.h };
  const displaced = startRects.filter(
    (r) => r.i !== draggedId && rectsOverlap(r, target)
  );

  if (!displaced.every((r) => isInside(r, target))) {
    return startRects.map((r) => ({ ...r, moved: false }));
  }

  const movedMap = new Map<string, { x: number; y: number }>();
  movedMap.set(draggedId, { x: targetX, y: targetY });

  if (!rectsOverlap(origin, target)) {
    const shiftX = origin.x - targetX;
    const shiftY = origin.y - targetY;
    for (const r of displaced) {
      movedMap.set(r.i, { x: r.x + shiftX, y: r.y + shiftY });
    }
  } else if (origin.x === targetX) {
    const dy = targetY - origin.y;
    const shiftY = dy < 0 ? Math.max(-dy, origin.h) : -Math.max(dy, origin.h);
    for (const r of displaced) {
      movedMap.set(r.i, { x: r.x, y: r.y + shiftY });
    }
  } else if (origin.y === targetY) {
    const dx = targetX - origin.x;
    const shiftX = dx < 0 ? Math.max(-dx, origin.w) : -Math.max(dx, origin.w);
    for (const r of displaced) {
      movedMap.set(r.i, { x: r.x + shiftX, y: r.y });
    }
  } else {
    if (!displaced.every((r) => r.w === 1 && r.h === 1)) {
      return startRects.map((r) => ({ ...r, moved: false }));
    }
    const vacated: Array<{ x: number; y: number }> = [];
    for (let y = origin.y; y < origin.y + origin.h; y++) {
      for (let x = origin.x; x < origin.x + origin.w; x++) {
        if (
          x < targetX ||
          x >= targetX + origin.w ||
          y < targetY ||
          y >= targetY + origin.h
        ) {
          vacated.push({ x, y });
        }
      }
    }
    if (vacated.length !== displaced.length) {
      return startRects.map((r) => ({ ...r, moved: false }));
    }
    const sortedDisplaced = [...displaced].sort(
      (a, b) => a.y - b.y || a.x - b.x
    );
    sortedDisplaced.forEach((r, idx) => {
      movedMap.set(r.i, vacated[idx]!);
    });
  }

  return startRects.map((r) => {
    const nextPos = movedMap.get(r.i);
    return nextPos
      ? { ...r, x: nextPos.x, y: nextPos.y, moved: false }
      : { ...r, moved: false };
  });
}

function isEditableTarget(node: EventTarget | null): boolean {
  if (!(node instanceof HTMLElement)) return false;
  const tag = node.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return node.isContentEditable;
}

function extractClipboardImage(data: DataTransfer | null): File | null {
  if (!data) return null;
  if (data.items) {
    for (const entry of Array.from(data.items)) {
      if (entry.kind === 'file' && entry.type.startsWith('image/')) {
        const file = entry.getAsFile();
        if (file) return file;
      }
    }
  }
  if (data.files) {
    for (const file of Array.from(data.files)) {
      if (file.type.startsWith('image/')) return file;
    }
  }
  return null;
}

function hasDraggedImage(event: DragEvent): boolean {
  const types = Array.from(event.dataTransfer?.types ?? []);
  return (
    types.includes('Files') ||
    types.includes('text/uri-list') ||
    types.includes('text/html')
  );
}

function extractDraggedImageUrl(data: DataTransfer | null): string | null {
  if (!data) return null;
  const html = data.getData('text/html');
  if (html) {
    const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (match?.[1] && /^https?:\/\//i.test(match[1])) {
      return match[1].replace(/&amp;/g, '&');
    }
  }
  const uriList = data.getData('text/uri-list') || data.getData('text/plain');
  if (uriList) {
    const first = uriList
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#'));
    if (first && /^https?:\/\//i.test(first)) {
      return first;
    }
  }
  return null;
}

/**
 * 侧边栏模板网格编辑器：与主站 page-preview.tsx 统一使用 react-grid-layout（GridLayout + swapCompactor）。
 * - 完整保持主站 8:11 卡位比例、拖拽换位、右下角拖角合并/拆分（Pro）、拖拽图片上传、悬停粘贴图片；
 * - 点空槽直接触发定点扫描落位；已有卡槽通过悬停按钮进行重扫替换、上传自定义图、搜原图、裁剪或移除。
 */
export function TemplateGridEditor({
  layout,
  items,
  loading = false,
  saving = false,
  disabled = false,
  scanning = false,
  uploadingItemId = null,
  editUrl,
  isPro,
  targetSlotId = null,
  lastPlacedItemId = null,
  searchingArtItemId = null,
  scanShortcut,
  isMac = false,
  onItemsChange,
  onScanEmptySlot,
  onRescanSlot,
  onScanNext,
  onScanPage,
  onRequestUpload,
  onDropImageFile,
  onDropImageUrl,
  onSearchOriginalArt,
  onRequestCrop,
  onClearSlot,
  onProRequired,
}: TemplateGridEditorProps) {
  const { ref: containerRef, width } = useBoxWidth();
  const [live, setLive] = useState<GridItemRect[] | null>(null);
  const [dropHoverId, setDropHoverId] = useState<string | null>(null);
  // 缩放被拦截（非 Pro 或非法跨块合并）时递增，强制 GridLayout 回退内部布局态
  const [layoutResetKey, setLayoutResetKey] = useState(0);
  // react-grid-layout@2.3.0 的 GridItemInner 将实时坐标存在 ref 中，手势期间轻量触发重渲染保证跟手
  const [, setGestureTick] = useState(0);

  const dragStartRef = useRef<{ id: string; rects: GridItemRect[] } | null>(
    null
  );
  const resizeRef = useRef<{ id: string; items: TemplateGridItem[] } | null>(
    null
  );
  const dragJustEndedRef = useRef(false);
  const hoveredSlotRef = useRef<{ i: string; x: number; y: number } | null>(
    null
  );

  const isBusy = loading || saving || disabled || Boolean(uploadingItemId);
  const mergeLocked = !isPro;

  const pasteHandlerRef = useRef({
    items,
    isBusy,
    searchingArtItemId,
    onDropImageFile,
    onDropImageUrl,
  });
  pasteHandlerRef.current = {
    items,
    isBusy,
    searchingArtItemId,
    onDropImageFile,
    onDropImageUrl,
  };

  // 支持直接复制图片后按 Cmd/Ctrl+V 粘贴到卡槽：优先粘贴到鼠标悬停卡槽，其次粘贴到当前搜原图高亮卡槽
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const hovered = hoveredSlotRef.current;
      const {
        items: curItems,
        isBusy: curBusy,
        searchingArtItemId: activeArtId,
        onDropImageFile: handleFile,
        onDropImageUrl: handleUrl,
      } = pasteHandlerRef.current;
      if (curBusy || dragStartRef.current || resizeRef.current) return;
      if (!hovered && !activeArtId) return;
      if (
        isEditableTarget(event.target) ||
        isEditableTarget(document.activeElement)
      ) {
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="alertdialog"]')
      ) {
        return;
      }
      const targetItem = hovered
        ? (curItems.find((entry) => entry.i === hovered.i) ??
          curItems.find(
            (entry) => entry.x === hovered.x && entry.y === hovered.y
          ))
        : activeArtId
          ? curItems.find((entry) => entry.i === activeArtId)
          : undefined;
      if (!targetItem) {
        hoveredSlotRef.current = null;
        return;
      }
      const file = extractClipboardImage(event.clipboardData);
      if (file) {
        event.preventDefault();
        handleFile(targetItem, file);
        return;
      }
      const imgUrl = extractDraggedImageUrl(event.clipboardData);
      if (imgUrl && handleUrl) {
        event.preventDefault();
        handleUrl(targetItem, imgUrl);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  const aspect = useMemo(() => pageAspectRatio(layout), [layout]);
  const pageWidth = width > 0 ? width / (1 - PAGE_INSET_X) : 0;
  const metrics = pageCellMetrics(layout, pageWidth || 1);
  const { gap, cellH } = metrics;

  // 按阅读顺序（从上到下、从左到右）为每个槽位分配 1-based 编号
  const slotNumberById = useMemo(() => {
    const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
    const map = new Map<string, number>();
    sorted.forEach((item, idx) => map.set(item.i, idx + 1));
    return map;
  }, [items]);

  const nextSlotNumber = targetSlotId
    ? (slotNumberById.get(targetSlotId) ?? null)
    : null;
  const hasEmptySlot = useMemo(
    () => items.some((item) => !item.card),
    [items]
  );

  // 与主站一致：自定义 compactor 关闭默认竖向挤压，拖拽时直接与目标位置的块互换
  const swapCompactor = useMemo<Compactor>(
    () => ({
      type: null,
      allowOverlap: true,
      compact(nextLayout) {
        const drag = dragStartRef.current;
        if (drag) {
          const moved = nextLayout.find((r) => r.i === drag.id);
          if (moved) {
            return swapRglLayout(drag.rects, drag.id, moved.x, moved.y);
          }
        }
        return nextLayout.map((r) => ({ ...r, moved: false }));
      },
    }),
    []
  );

  const dragConfig = useMemo(
    () => ({ cancel: '.binder-no-drag', threshold: 6 }),
    []
  );
  const resizeConfig = useMemo(() => ({ enabled: !isBusy }), [isBusy]);
  const gridConfig = useMemo(
    () => ({
      cols: layout.cols,
      rowHeight: cellH,
      margin: [gap, gap] as [number, number],
      containerPadding: [0, 0] as [number, number],
      maxRows: layout.rows,
    }),
    [layout.cols, layout.rows, cellH, gap]
  );

  const rects = useMemo<GridItemRect[]>(
    () => live ?? items.map((item) => toRect(item, mergeLocked)),
    [live, items, mergeLocked]
  );

  // item 增删或网格行列切换时丢弃进行中的临时布局
  const itemIds = items.map((item) => item.i).join('|');
  useEffect(() => {
    setLive(null);
  }, [itemIds, layout.cols, layout.rows]);

  const commit = (nextItems: TemplateGridItem[]) => {
    const unchanged =
      nextItems.length === items.length &&
      nextItems.every((item, index) => {
        const before = items[index];
        return (
          before &&
          before.i === item.i &&
          before.x === item.x &&
          before.y === item.y &&
          before.w === item.w &&
          before.h === item.h &&
          before.card?.id === item.card?.id
        );
      });
    if (!unchanged) onItemsChange(nextItems);
  };

  const isDense = layout.cols >= 4;

  return (
    <div className="space-y-2">
      {/* 顶部状态栏：焦点槽位、保存态、快捷扫描按钮、主站入口 */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="font-semibold text-foreground">Grid</span>
          {saving ? (
            <span className="inline-flex items-center gap-1 text-primary">
              <IconLoader2 className="size-3 animate-spin" />
              <span>Saving…</span>
            </span>
          ) : uploadingItemId ? (
            <span className="inline-flex items-center gap-1 text-primary">
              <IconLoader2 className="size-3 animate-spin" />
              <span>Uploading…</span>
            </span>
          ) : !loading && nextSlotNumber ? (
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
              Next #{nextSlotNumber}
            </span>
          ) : !loading && !hasEmptySlot && items.length > 0 ? (
            <span className="rounded bg-success/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-success">
              Full
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onScanPage && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onScanPage}
              title={`Select a full ${layout.cols}×${layout.rows} binder page image on page`}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              <IconLayoutGrid className="size-3.5 text-muted-foreground" />
              <span>Page</span>
            </button>
          )}

          {onScanNext && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onScanNext}
              title={
                nextSlotNumber
                  ? `Scan directly into slot #${nextSlotNumber}`
                  : 'Scan card'
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {scanning && <IconLoader2 className="size-3.5 animate-spin" />}
              <span>
                {scanning
                  ? 'Scanning…'
                  : nextSlotNumber
                    ? `Scan #${nextSlotNumber}`
                    : 'Scan'}
              </span>
              {!scanning && scanShortcut && (
                <ShortcutKeycaps
                  shortcut={scanShortcut}
                  isMac={isMac}
                  variant="inline"
                />
              )}
            </button>
          )}

          {editUrl && (
            <a
              href={editUrl}
              target="_blank"
              rel="noreferrer"
              title="Open on BinderPage"
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <IconExternalLink className="size-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* 卡页画板：与主站 PagePreview 保持相同的容器比例、cqw 内边距与 react-grid-layout */}
      <div
        style={{ aspectRatio: String(aspect) }}
        data-page-surface="theme"
        onMouseLeave={() => {
          hoveredSlotRef.current = null;
        }}
        className="relative w-full select-none overflow-hidden rounded-xl border border-border bg-muted/45 shadow-inner [container-type:inline-size]"
      >
        <div className="size-full px-[3.75cqw] py-[2cqw]">
          <div
            ref={containerRef}
            className={cn(
              'relative size-full',
              isBusy && 'pointer-events-none'
            )}
          >
            {loading || width <= 0 ? (
              <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <IconLoader2 className="size-4 animate-spin text-primary" />
                <span>Loading grid…</span>
              </div>
            ) : (
              <GridLayout
                key={`${layout.cols}x${layout.rows}:${layoutResetKey}`}
                className="binder-grid"
                compactor={swapCompactor}
                dragConfig={dragConfig}
                resizeConfig={resizeConfig}
                gridConfig={gridConfig}
                layout={rects}
                onDrag={() => {
                  setGestureTick((n) => n + 1);
                }}
                onDragStart={(current, oldItem) => {
                  if (!oldItem || isBusy) return;
                  dragStartRef.current = {
                    id: oldItem.i,
                    rects: current.map((r) => ({
                      i: r.i,
                      x: r.x,
                      y: r.y,
                      w: r.w,
                      h: r.h,
                    })),
                  };
                }}
                onDragStop={(next) => {
                  dragStartRef.current = null;
                  dragJustEndedRef.current = true;
                  setLive(null);
                  if (!isBusy) {
                    commit(applyItemLayout(items, next));
                  }
                  window.setTimeout(() => {
                    dragJustEndedRef.current = false;
                  }, 0);
                }}
                onLayoutChange={(next) => {
                  if (!dragStartRef.current && !resizeRef.current) return;
                  setLive((prev) =>
                    sameLayout(prev, next) ? prev : [...next]
                  );
                }}
                onResize={() => {
                  if (mergeLocked || isBusy) return;
                  setGestureTick((n) => n + 1);
                }}
                onResizeStart={(_next, oldItem) => {
                  if (!oldItem || isBusy) return;
                  if (mergeLocked) {
                    resizeRef.current = null;
                    setLive(null);
                    onProRequired('merge');
                    return;
                  }
                  resizeRef.current = { id: oldItem.i, items };
                }}
                onResizeStop={(next) => {
                  if (mergeLocked || isBusy) {
                    resizeRef.current = null;
                    setLive(null);
                    setLayoutResetKey((n) => n + 1);
                    return;
                  }
                  const snapshot = resizeRef.current;
                  resizeRef.current = null;
                  setLive(null);
                  let nextItems = items;
                  if (snapshot) {
                    const grown = next.find((rect) => rect.i === snapshot.id);
                    if (grown) {
                      const blocked = snapshot.items.some(
                        (item) =>
                          item.i !== snapshot.id &&
                          rectsOverlap(item, grown) &&
                          !isInside(item, grown)
                      );
                      if (blocked) {
                        setLayoutResetKey((n) => n + 1);
                        return;
                      }
                      if (grown.w > 1 || grown.h > 1) {
                        nextItems = snapshot.items.filter(
                          (item) =>
                            item.i === snapshot.id || !isInside(item, grown)
                        );
                      }
                    }
                  }
                  commit(
                    withEmptyItems(applyItemLayout(nextItems, next), layout)
                  );
                }}
                width={width}
              >
                {rects.map((rect) => {
                  const item = items.find((entry) => entry.i === rect.i);
                  if (!item) return <div key={rect.i} />;

                  const hasCard = Boolean(item.card);
                  const custom = isCustomCard(item.card);
                  const isUploadingThis = uploadingItemId === item.i;
                  const isDropTarget = dropHoverId === item.i;
                  const isTargeted = targetSlotId === item.i;
                  const isJustPlaced = lastPlacedItemId === item.i;
                  const isSearchingArt = searchingArtItemId === item.i;
                  const isMerged = item.w > 1 || item.h > 1;
                  const slotNum = slotNumberById.get(item.i);

                  return (
                    <div
                      key={rect.i}
                      onMouseEnter={() => {
                        hoveredSlotRef.current = {
                          i: rect.i,
                          x: item.x,
                          y: item.y,
                        };
                      }}
                      onMouseLeave={() => {
                        if (
                          hoveredSlotRef.current?.i === rect.i ||
                          (hoveredSlotRef.current?.x === item.x &&
                            hoveredSlotRef.current?.y === item.y)
                        ) {
                          hoveredSlotRef.current = null;
                        }
                      }}
                      onClick={() => {
                        if (dragJustEndedRef.current) {
                          dragJustEndedRef.current = false;
                          return;
                        }
                        if (isBusy) return;
                        if (!hasCard) {
                          onScanEmptySlot(item);
                        }
                      }}
                      onDragOver={(e) => {
                        if (isBusy || !hasDraggedImage(e)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                        if (dropHoverId !== item.i) setDropHoverId(item.i);
                      }}
                      onDragLeave={(e) => {
                        if (
                          !e.currentTarget.contains(
                            e.relatedTarget as Node | null
                          )
                        ) {
                          if (dropHoverId === item.i) setDropHoverId(null);
                        }
                      }}
                      onDrop={(e) => {
                        if (!hasDraggedImage(e)) return;
                        setDropHoverId(null);
                        if (isBusy) return;
                        const file = e.dataTransfer.files?.[0];
                        if (file) {
                          e.preventDefault();
                          e.stopPropagation();
                          onDropImageFile(item, file);
                          return;
                        }
                        const imgUrl = extractDraggedImageUrl(e.dataTransfer);
                        if (imgUrl && onDropImageUrl) {
                          e.preventDefault();
                          e.stopPropagation();
                          onDropImageUrl(item, imgUrl);
                        }
                      }}
                      className={cn(
                        'group/slot relative overflow-hidden rounded-[6px] border transition-[border-color,box-shadow] duration-150',
                        hasCard
                          ? 'cursor-grab border-border/70 bg-background/80 active:cursor-grabbing'
                          : 'cursor-pointer border-dashed border-border/90 bg-background/55 hover:border-primary/60 hover:bg-primary/5',
                        isDropTarget &&
                          'z-20 border-solid border-primary bg-primary/10 ring-2 ring-primary/50',
                        isJustPlaced &&
                          'border-success ring-2 ring-success/60',
                        isSearchingArt &&
                          'z-10 border-primary ring-2 ring-primary',
                        isTargeted &&
                          !hasCard &&
                          'border-primary bg-background ring-2 ring-primary/35'
                      )}
                    >
                      {hasCard && item.card ? (
                        (() => {
                          const cropArea = getItemCropArea(item.crop);
                          return (
                            <img
                              src={item.card.image}
                              alt={item.card.name}
                              draggable={false}
                              style={
                                cropArea
                                  ? getCroppedImageStyle(cropArea)
                                  : undefined
                              }
                              className={cn(
                                'pointer-events-none',
                                !cropArea &&
                                  (
                                    custom
                                      ? 'size-full object-cover'
                                      : 'size-full object-contain p-[2px]'
                                  )
                              )}
                            />
                          );
                        })()
                      ) : (
                        <div
                          className={cn(
                            'flex size-full flex-col items-center justify-center gap-0.5 transition-colors group-hover/slot:text-primary',
                            isTargeted
                              ? 'text-primary'
                              : 'text-muted-foreground/65'
                          )}
                        >
                          <IconPlus
                            className={cn(isDense ? 'size-3.5' : 'size-4')}
                          />
                          {!isDense && slotNum != null && (
                            <span className="text-[9px] font-medium">
                              {isTargeted ? `Scan #${slotNum}` : `#${slotNum}`}
                            </span>
                          )}
                        </div>
                      )}

                      {/* 上传中遮罩 */}
                      {isUploadingThis && (
                        <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/75 backdrop-blur-[1px]">
                          <IconLoader2 className="size-4 animate-spin text-primary" />
                        </div>
                      )}

                      {/* 槽位悬浮工具条 */}
                      {!isBusy && (
                        <div
                          className={cn(
                            'binder-no-drag pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-end gap-0.5 p-1 opacity-0 transition-opacity group-hover/slot:opacity-100',
                            hasCard &&
                              'bg-gradient-to-b from-black/60 via-black/30 to-transparent pb-3'
                          )}
                        >
                          {hasCard && (
                            <button
                              type="button"
                              title="Rescan & replace card"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onRescanSlot(item);
                              }}
                              className={cn(
                                'pointer-events-auto inline-flex cursor-pointer items-center justify-center rounded-md bg-black/70 text-white backdrop-blur-xs transition-colors hover:bg-black/90',
                                isDense ? 'size-5' : 'size-5.5'
                              )}
                            >
                              <IconRefresh className="size-3" />
                            </button>
                          )}

                          <button
                            type="button"
                            title={
                              isPro
                                ? 'Upload custom image'
                                : 'Upload custom image (Pro)'
                            }
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onRequestUpload(item);
                            }}
                            className={cn(
                              'pointer-events-auto relative inline-flex cursor-pointer items-center justify-center rounded-md bg-black/70 text-white backdrop-blur-xs transition-colors hover:bg-black/90',
                              isDense ? 'size-5' : 'size-5.5'
                            )}
                          >
                            <IconPhotoPlus className="size-3" />
                            {!isPro && (
                              <IconLock className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-amber-500 p-[1px] text-white" />
                            )}
                          </button>

                          {hasCard && (isMerged || custom) && onSearchOriginalArt && (
                            <button
                              type="button"
                              title="Search original art on Google Lens"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSearchOriginalArt(item);
                              }}
                              className={cn(
                                'pointer-events-auto inline-flex cursor-pointer items-center justify-center rounded-md bg-black/70 text-white backdrop-blur-xs transition-colors hover:bg-primary',
                                isDense ? 'size-5' : 'size-5.5'
                              )}
                            >
                              <IconPhotoSearch className="size-3" />
                            </button>
                          )}

                          {hasCard && custom && (
                            <button
                              type="button"
                              title="Crop image"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onRequestCrop(item);
                              }}
                              className={cn(
                                'pointer-events-auto inline-flex cursor-pointer items-center justify-center rounded-md bg-black/70 text-white backdrop-blur-xs transition-colors hover:bg-black/90',
                                isDense ? 'size-5' : 'size-5.5'
                              )}
                            >
                              <IconCrop className="size-3" />
                            </button>
                          )}

                          {hasCard && (
                            <button
                              type="button"
                              title="Remove card"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onClearSlot(item);
                              }}
                              className={cn(
                                'pointer-events-auto inline-flex cursor-pointer items-center justify-center rounded-md bg-black/70 text-white backdrop-blur-xs transition-colors hover:bg-destructive',
                                isDense ? 'size-5' : 'size-5.5'
                              )}
                            >
                              <IconX className="size-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </GridLayout>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
