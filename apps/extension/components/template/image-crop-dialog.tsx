import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import {
  IconCrop,
  IconLoader2,
  IconRotate,
  IconX,
  IconZoomIn,
} from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { type CropAreaPercent, sanitizeCropArea } from '@/lib/template-grid';
import { cn } from '@/lib/utils';

export interface CropStateValue {
  x: number;
  y: number;
  zoom: number;
  area?: CropAreaPercent;
}

export interface CropConfirmValue extends CropStateValue {
  area: CropAreaPercent;
}

interface ImageCropDialogProps {
  open: boolean;
  imageSrc: string | null;
  aspect: number;
  initialCrop?: CropStateValue;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (result: {
    crop: CropConfirmValue;
  }) => void | Promise<void>;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const STAGE_PADDING = 16;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 轻量无依赖图片裁剪弹窗（适配 Chrome Side Panel 窄屏）：
 * - 支持拖拽平移、滚轮/滑块缩放（1× ~ 4×）、重置；
 * - 裁剪框严格锁定目标卡槽的真实宽高比（含合并多格）；
 * - 确认时只输出百分比裁剪框（area）与偏移缩放参数，不生成裁剪副本图。
 */
export function ImageCropDialog({
  open,
  imageSrc,
  aspect,
  initialCrop,
  busy = false,
  onCancel,
  onConfirm,
}: ImageCropDialogProps) {
  const [stageNode, setStageNode] = useState<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 300, height: 240 });
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const appliedAreaRef = useRef(false);

  // 监听裁剪舞台尺寸（使用 callback ref，避免 Portal 异步挂载漏绑 ResizeObserver）
  useEffect(() => {
    if (!open || !stageNode) return;
    const update = () => {
      const rect = stageNode.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stageNode);
    return () => observer.disconnect();
  }, [open, stageNode]);

  // 远程 R2/站内原图先经扩展 host_permissions 拉取为本地 blob: URL，绕开 CORS 与无 CORS 缓存污染
  useEffect(() => {
    appliedAreaRef.current = false;
    if (!open || !imageSrc) {
      setResolvedSrc(null);
      return;
    }
    setError(null);
    setNaturalSize(null);
    setZoom(clamp(initialCrop?.zoom ?? 1, MIN_ZOOM, MAX_ZOOM));
    setOffset({
      x: Number.isFinite(initialCrop?.x) ? initialCrop!.x : 0,
      y: Number.isFinite(initialCrop?.y) ? initialCrop!.y : 0,
    });

    const isRemote =
      imageSrc.startsWith('http://') || imageSrc.startsWith('https://');
    if (!isRemote) {
      setResolvedSrc(imageSrc);
      return;
    }

    let active = true;
    let objectUrl: string | null = null;
    const controller = new AbortController();
    setResolvedSrc(null);

    void (async () => {
      try {
        const res = await fetch(imageSrc, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedSrc(objectUrl);
      } catch {
        if (!active || controller.signal.aborted) return;
        setResolvedSrc(imageSrc);
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, imageSrc, initialCrop]);

  // 计算裁剪框尺寸（严格按 aspect 拟合进舞台内）
  const cropBox = useMemo(() => {
    const availW = Math.max(80, stageSize.width - STAGE_PADDING * 2);
    const availH = Math.max(80, stageSize.height - STAGE_PADDING * 2);
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 8 / 11;
    let width = availW;
    let height = width / safeAspect;
    if (height > availH) {
      height = availH;
      width = height * safeAspect;
    }
    return { width, height };
  }, [stageSize.width, stageSize.height, aspect]);

  // 计算 zoom=1 时刚好完整覆盖裁剪框的基础缩放比与渲染尺寸
  const coverMetrics = useMemo(() => {
    if (!naturalSize || naturalSize.width <= 0 || naturalSize.height <= 0) {
      return null;
    }
    const coverScale = Math.max(
      cropBox.width / naturalSize.width,
      cropBox.height / naturalSize.height
    );
    const baseW = naturalSize.width * coverScale;
    const baseH = naturalSize.height * coverScale;
    const dispW = baseW * zoom;
    const dispH = baseH * zoom;
    const maxOffsetX = Math.max(0, (dispW - cropBox.width) / 2);
    const maxOffsetY = Math.max(0, (dispH - cropBox.height) / 2);
    return { coverScale, baseW, baseH, dispW, dispH, maxOffsetX, maxOffsetY };
  }, [naturalSize, cropBox.width, cropBox.height, zoom]);

  // 优先按百分比裁剪框（area）反算当前舞台的初始 zoom 与 offset，避免主站与侧边栏舞台尺寸不同导致跨端二次裁剪错位
  useEffect(() => {
    if (appliedAreaRef.current || !open || !naturalSize) return;
    const area = sanitizeCropArea(initialCrop?.area);
    if (!area) return;
    const coverScale = Math.max(
      cropBox.width / naturalSize.width,
      cropBox.height / naturalSize.height
    );
    const sw = (area.width / 100) * naturalSize.width;
    const sh = (area.height / 100) * naturalSize.height;
    const sx = (area.x / 100) * naturalSize.width;
    const sy = (area.y / 100) * naturalSize.height;
    if (sw <= 0 || sh <= 0 || coverScale <= 0) return;

    const nextZoom = clamp(
      Math.max(
        cropBox.width / (sw * coverScale),
        cropBox.height / (sh * coverScale)
      ),
      MIN_ZOOM,
      MAX_ZOOM
    );
    const totalScale = coverScale * nextZoom;
    const dispW = naturalSize.width * totalScale;
    const dispH = naturalSize.height * totalScale;
    const maxOffsetX = Math.max(0, (dispW - cropBox.width) / 2);
    const maxOffsetY = Math.max(0, (dispH - cropBox.height) / 2);
    const nextX = clamp(
      (naturalSize.width / 2 - (sx + sw / 2)) * totalScale,
      -maxOffsetX,
      maxOffsetX
    );
    const nextY = clamp(
      (naturalSize.height / 2 - (sy + sh / 2)) * totalScale,
      -maxOffsetY,
      maxOffsetY
    );
    appliedAreaRef.current = true;
    setZoom(Number(nextZoom.toFixed(3)));
    setOffset({ x: nextX, y: nextY });
  }, [open, naturalSize, initialCrop?.area, cropBox.width, cropBox.height]);

  const clampedOffset = useMemo(() => {
    if (!coverMetrics) return offset;
    return {
      x: clamp(offset.x, -coverMetrics.maxOffsetX, coverMetrics.maxOffsetX),
      y: clamp(offset.y, -coverMetrics.maxOffsetY, coverMetrics.maxOffsetY),
    };
  }, [offset, coverMetrics]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !coverMetrics || busy || rendering) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: clampedOffset.x,
      origY: clampedOffset.y,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !coverMetrics) return;
    const nextX = clamp(
      drag.origX + (event.clientX - drag.startX),
      -coverMetrics.maxOffsetX,
      coverMetrics.maxOffsetX
    );
    const nextY = clamp(
      drag.origY + (event.clientY - drag.startY),
      -coverMetrics.maxOffsetY,
      coverMetrics.maxOffsetY
    );
    setOffset({ x: nextX, y: nextY });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
  };

  const wheelEnabled = Boolean(coverMetrics) && !busy && !rendering;
  useEffect(() => {
    if (!open || !wheelEnabled || !stageNode) return;
    const onNativeWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = -event.deltaY * 0.0025;
      setZoom((prev) =>
        clamp(Number((prev + delta).toFixed(3)), MIN_ZOOM, MAX_ZOOM)
      );
    };
    stageNode.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => stageNode.removeEventListener('wheel', onNativeWheel);
  }, [open, wheelEnabled, stageNode]);

  const handleReset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleConfirm = useCallback(async () => {
    if (!coverMetrics || !naturalSize) return;
    setRendering(true);
    setError(null);
    try {
      const totalScale = coverMetrics.coverScale * zoom;
      const imgLeftInCrop =
        (cropBox.width - coverMetrics.dispW) / 2 + clampedOffset.x;
      const imgTopInCrop =
        (cropBox.height - coverMetrics.dispH) / 2 + clampedOffset.y;

      const sx = clamp(-imgLeftInCrop / totalScale, 0, naturalSize.width - 1);
      const sy = clamp(-imgTopInCrop / totalScale, 0, naturalSize.height - 1);
      const sw = clamp(
        cropBox.width / totalScale,
        1,
        naturalSize.width - sx
      );
      const sh = clamp(
        cropBox.height / totalScale,
        1,
        naturalSize.height - sy
      );

      const area = sanitizeCropArea({
        x: (sx / naturalSize.width) * 100,
        y: (sy / naturalSize.height) * 100,
        width: (sw / naturalSize.width) * 100,
        height: (sh / naturalSize.height) * 100,
      });
      if (!area) {
        throw new Error('Invalid crop area');
      }

      await onConfirm({
        crop: {
          x: Math.round(clampedOffset.x * 100) / 100,
          y: Math.round(clampedOffset.y * 100) / 100,
          zoom: Math.round(zoom * 100) / 100,
          area,
        },
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to crop image'
      );
    } finally {
      setRendering(false);
    }
  }, [
    coverMetrics,
    naturalSize,
    zoom,
    cropBox.width,
    cropBox.height,
    clampedOffset.x,
    clampedOffset.y,
    onConfirm,
  ]);

  const isWorking = busy || rendering;

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isWorking) onCancel();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs" />
        <DialogPrimitive.Popup className="fixed top-1/2 left-1/2 z-50 flex w-[calc(100%-1.5rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-none">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <IconCrop className="size-4 text-primary" />
              <DialogPrimitive.Title className="text-sm font-semibold">
                Crop image
              </DialogPrimitive.Title>
            </div>
            <button
              type="button"
              disabled={isWorking}
              onClick={onCancel}
              aria-label="Close"
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
            >
              <IconX className="size-4" />
            </button>
          </div>

          {/* Interactive crop stage */}
          <div className="space-y-3 p-3.5">
            <div
              ref={setStageNode}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className={cn(
                'relative h-[250px] w-full touch-none select-none overflow-hidden rounded-lg bg-zinc-950',
                coverMetrics && !isWorking ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
              )}
            >
              {resolvedSrc && (
                <img
                  src={resolvedSrc}
                  alt="Crop preview"
                  crossOrigin={
                    resolvedSrc.startsWith('http://') ||
                    resolvedSrc.startsWith('https://')
                      ? 'anonymous'
                      : undefined
                  }
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    setNaturalSize({
                      width: img.naturalWidth,
                      height: img.naturalHeight,
                    });
                  }}
                  onError={() => setError('Could not load source image')}
                  style={
                    coverMetrics
                      ? {
                          width: `${coverMetrics.dispW}px`,
                          height: `${coverMetrics.dispH}px`,
                          transform: `translate(-50%, -50%) translate(${clampedOffset.x}px, ${clampedOffset.y}px)`,
                        }
                      : undefined
                  }
                  className={cn(
                    'pointer-events-none absolute top-1/2 left-1/2 max-w-none',
                    !coverMetrics && 'opacity-0'
                  )}
                />
              )}

              {!coverMetrics && !error && (
                <div className="absolute inset-0 flex items-center justify-center text-xs text-zinc-400">
                  <IconLoader2 className="size-5 animate-spin" />
                </div>
              )}

              {/* Crop frame + dimmed mask */}
              <div
                style={{
                  width: `${cropBox.width}px`,
                  height: `${cropBox.height}px`,
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)',
                }}
                className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[4px] border border-white/90"
              >
                {/* 3×3 九宫格参考线 */}
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/25" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/25" />
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/25" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/25" />
              </div>
            </div>

            {/* Zoom controls */}
            <div className="flex items-center gap-2.5">
              <IconZoomIn className="size-4 shrink-0 text-muted-foreground" />
              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.05}
                value={zoom}
                disabled={isWorking || !coverMetrics}
                onChange={(e) => setZoom(Number(e.target.value))}
                aria-label="Zoom"
                className="h-1.5 flex-1 cursor-pointer accent-primary disabled:opacity-40"
              />
              <span className="w-9 text-right font-mono text-[11px] text-muted-foreground">
                {zoom.toFixed(1)}×
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={isWorking}
                onClick={handleReset}
                title="Reset crop"
              >
                <IconRotate className="size-3.5" />
              </Button>
            </div>

            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-border bg-muted/40 px-3.5 py-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isWorking}
              onClick={onCancel}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isWorking || !coverMetrics}
              onClick={() => void handleConfirm()}
            >
              {isWorking && <IconLoader2 className="size-3.5 animate-spin" />}
              <span>{isWorking ? 'Saving…' : 'Apply'}</span>
            </Button>
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
