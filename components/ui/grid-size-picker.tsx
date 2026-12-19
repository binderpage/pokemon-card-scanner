import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { cn } from '@/lib/utils';

const MIN_GRID_COLS = 2;
const MIN_GRID_ROWS = 2;
const MAX_GRID_COLS = 6;
const MAX_GRID_ROWS = 6;

export interface GridSizeValue {
  cols: number;
  rows: number;
}

export interface GridSizePickerProps {
  value?: GridSizeValue;
  onChange: (layout: GridSizeValue) => void;
  minCols?: number;
  minRows?: number;
  maxCols?: number;
  maxRows?: number;
  /** `outline` 用于卡片与工具栏，`sidebar` 用于编辑器侧边栏。 */
  appearance?: 'outline' | 'sidebar';
  disabled?: boolean;
  /** 锁定时仅 3×3 可用，其余格子显示升级提示。 */
  lockedOnlyStandard?: boolean;
  className?: string;
  gridClassName?: string;
}

function clampGridSize(
  cols: number,
  rows: number,
  minCols: number,
  minRows: number,
  maxCols: number,
  maxRows: number
): GridSizeValue {
  return {
    cols: Math.min(maxCols, Math.max(minCols, Math.round(cols))),
    rows: Math.min(maxRows, Math.max(minRows, Math.round(rows))),
  };
}

/**
 * 与主站 binderpage/src/components/shared/grid-size-picker.tsx 一致的卡册页网格尺寸拖拽选择器
 * （X×Y 矩阵，最小 2×2，最大 6×6，默认 3×3），支持悬停预览、点击/拖拽与方向键调整。
 */
export function GridSizePicker({
  value = { cols: 3, rows: 3 },
  onChange,
  minCols = MIN_GRID_COLS,
  minRows = MIN_GRID_ROWS,
  maxCols = MAX_GRID_COLS,
  maxRows = MAX_GRID_ROWS,
  appearance = 'outline',
  disabled = false,
  lockedOnlyStandard = false,
  className,
  gridClassName,
}: GridSizePickerProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const previewRef = useRef<GridSizeValue | null>(null);
  const [preview, setPreview] = useState<GridSizeValue | null>(null);

  const settled = clampGridSize(
    value.cols,
    value.rows,
    minCols,
    minRows,
    maxCols,
    maxRows
  );
  const display = preview ?? settled;
  const isPreviewing = preview !== null;
  const isLockedPreview =
    lockedOnlyStandard && !(display.cols === 3 && display.rows === 3);

  const updatePreview = useCallback((next: GridSizeValue | null) => {
    const prev = previewRef.current;
    if (
      prev?.cols === next?.cols &&
      prev?.rows === next?.rows &&
      Boolean(prev) === Boolean(next)
    ) {
      return;
    }
    previewRef.current = next;
    setPreview(next);
  }, []);

  const resolveCell = useCallback(
    (clientX: number, clientY: number) => {
      const el = gridRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const rawCol = Math.ceil(((clientX - rect.left) / rect.width) * maxCols);
      const rawRow = Math.ceil(((clientY - rect.top) / rect.height) * maxRows);
      return clampGridSize(rawCol, rawRow, minCols, minRows, maxCols, maxRows);
    },
    [maxCols, maxRows, minCols, minRows]
  );

  const resetDrag = useCallback(() => {
    draggingRef.current = false;
    activePointerIdRef.current = null;
    updatePreview(null);
  }, [updatePreview]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 忽略不支持指针捕获的环境
    }
    draggingRef.current = true;
    activePointerIdRef.current = event.pointerId;
    const cell = resolveCell(event.clientX, event.clientY);
    if (cell) updatePreview(cell);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (draggingRef.current) {
      if (activePointerIdRef.current !== event.pointerId) return;
      const cell = resolveCell(event.clientX, event.clientY);
      if (cell) updatePreview(cell);
      return;
    }
    if (event.pointerType === 'mouse') {
      const cell = resolveCell(event.clientX, event.clientY);
      updatePreview(cell);
    }
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (
      !draggingRef.current ||
      activePointerIdRef.current !== event.pointerId
    ) {
      return;
    }
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }
    const target =
      resolveCell(event.clientX, event.clientY) ?? previewRef.current;
    resetDrag();
    if (
      target &&
      (target.cols !== settled.cols || target.rows !== settled.rows)
    ) {
      onChange({ cols: target.cols, rows: target.rows });
    }
  };

  const handlePointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    resetDrag();
  };

  const handlePointerLeave = () => {
    if (!draggingRef.current) {
      updatePreview(null);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    let nextCols = settled.cols;
    let nextRows = settled.rows;
    if (event.key === 'ArrowRight') nextCols += 1;
    else if (event.key === 'ArrowLeft') nextCols -= 1;
    else if (event.key === 'ArrowDown') nextRows += 1;
    else if (event.key === 'ArrowUp') nextRows -= 1;
    else return;
    event.preventDefault();
    const clamped = clampGridSize(
      nextCols,
      nextRows,
      minCols,
      minRows,
      maxCols,
      maxRows
    );
    if (clamped.cols !== settled.cols || clamped.rows !== settled.rows) {
      onChange(clamped);
    }
  };

  const isSidebar = appearance === 'sidebar';

  return (
    <div className={cn('flex flex-col', className)}>
      <div
        aria-disabled={disabled || undefined}
        aria-label={`Grid size ${display.cols} by ${display.rows}`}
        aria-valuemax={maxCols * maxRows}
        aria-valuemin={minCols * minRows}
        aria-valuenow={display.cols * display.rows}
        aria-valuetext={`${display.cols} columns by ${display.rows} rows`}
        className={cn(
          'grid touch-none select-none rounded-lg border border-border p-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          isSidebar ? 'gap-1 bg-muted/40' : 'gap-1.5 bg-muted/35',
          disabled ? 'cursor-not-allowed opacity-55' : 'cursor-crosshair',
          gridClassName
        )}
        onKeyDown={handleKeyDown}
        onLostPointerCapture={resetDrag}
        onPointerCancel={handlePointerCancel}
        onPointerDown={handlePointerDown}
        onPointerLeave={handlePointerLeave}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        ref={gridRef}
        role="slider"
        style={{
          gridTemplateColumns: `repeat(${maxCols}, minmax(0, 1fr))`,
        }}
        tabIndex={disabled ? -1 : 0}
        title={isLockedPreview ? 'Pro plan only' : undefined}
      >
        {Array.from({ length: maxRows * maxCols }, (_, index) => {
          const col = (index % maxCols) + 1;
          const row = Math.floor(index / maxCols) + 1;
          const active = col <= display.cols && row <= display.rows;
          const isCorner = col === display.cols && row === display.rows;

          return (
            <div
              className={cn(
                'relative flex aspect-square items-center justify-center rounded-[4px] border transition-colors duration-75',
                active
                  ? isPreviewing
                    ? 'border-primary bg-primary/85'
                    : 'border-primary bg-primary'
                  : 'border-border/75 bg-background/85'
              )}
              key={`${col}x${row}`}
            >
              {isCorner ? (
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-primary-foreground/90"
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
