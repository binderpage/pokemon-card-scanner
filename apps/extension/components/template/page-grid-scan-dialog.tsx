import {
  IconCheck,
  IconLayoutGrid,
  IconLoader2,
  IconRefresh,
  IconScan,
  IconX,
} from '@tabler/icons-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  type IndexedCardMeta,
  extractFingerprintFromSource,
  loadFingerprintIndex,
  matchFingerprint,
} from '@/lib/card-identifier';
import { cardImageUrl } from '@/lib/config';
import { CARD_LOCALES, CARD_LOCALE_META, type CardLocale } from '@/lib/locales';
import {
  DEFAULT_PAGE_SLICE_PARAMS,
  type PageGridSliceParams,
  computePageGridCells,
  loadSavedSliceParams,
  saveSliceParams,
  sliceCanvasIntoCells,
} from '@/lib/page-grid-slice';
import { cn } from '@/lib/utils';

export interface PageCellMatchCandidate {
  externalId: string;
  score: number;
  meta: IndexedCardMeta;
}

export interface PageCellScanResult {
  col: number;
  row: number;
  candidates: PageCellMatchCandidate[];
  selectedIdx: number;
}

interface PageGridScanDialogProps {
  open: boolean;
  canvas: HTMLCanvasElement | null;
  previewUrl: string | null;
  cols: number;
  rows: number;
  locale: CardLocale;
  filling?: boolean;
  canFill?: boolean;
  targetKind?: 'template' | 'binder';
  onLocaleChange: (next: CardLocale) => void;
  onCancel: () => void;
  onConfirmFill: (
    results: Array<{
      x: number;
      y: number;
      externalId: string;
      meta: IndexedCardMeta;
      locale: CardLocale;
    }>
  ) => void;
}

function scoreBadgeClass(score: number): string {
  if (score >= 0.85) return 'bg-success text-white';
  if (score >= 0.72) return 'bg-warning text-black';
  return 'bg-zinc-800/90 text-white';
}

export function PageGridScanDialog({
  open,
  canvas,
  previewUrl,
  cols,
  rows,
  locale,
  filling = false,
  canFill = true,
  targetKind = 'template',
  onLocaleChange,
  onCancel,
  onConfirmFill,
}: PageGridScanDialogProps) {
  const [params, setParams] = useState<PageGridSliceParams>(() =>
    typeof window !== 'undefined'
      ? loadSavedSliceParams()
      : DEFAULT_PAGE_SLICE_PARAMS
  );
  const [scanning, setScanning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<PageCellScanResult[] | null>(null);
  const [showAdjust, setShowAdjust] = useState(false);
  const lastFingerprintsRef = useRef<Float32Array[] | null>(null);
  const autoScanKeyRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);

  const cells = useMemo(
    () => computePageGridCells(cols, rows, params),
    [cols, rows, params]
  );

  useEffect(() => {
    if (!open || !canvas || !previewUrl) {
      autoScanKeyRef.current = null;
      return;
    }
    const key = `${previewUrl}:${cols}x${rows}`;
    if (autoScanKeyRef.current === key) return;
    autoScanKeyRef.current = key;
    cancelledRef.current = false;
    setError(null);
    setResults(null);
    setElapsedMs(null);
    setShowAdjust(false);
    lastFingerprintsRef.current = null;
    void runScanWithLocale(locale, false);
    return () => {
      cancelledRef.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, canvas, previewUrl, cols, rows]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !filling && !scanning) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, filling, scanning, onCancel]);

  if (!open || !canvas || !previewUrl) return null;

  const updateParam = (key: keyof PageGridSliceParams, value: number) => {
    setParams((prev) => {
      const next = { ...prev, [key]: value };
      saveSliceParams(next);
      return next;
    });
  };

  async function runScanWithLocale(
    targetLocale: CardLocale,
    reuseExistingFingerprints = false
  ) {
    if (!canvas) return;
    setScanning(true);
    setError(null);
    setShowAdjust(false);
    try {
      const started = performance.now();
      let fingerprints = reuseExistingFingerprints
        ? lastFingerprintsRef.current
        : null;
      if (!fingerprints) {
        const subCanvases = sliceCanvasIntoCells(canvas, cells);
        fingerprints = subCanvases.map((c) => extractFingerprintFromSource(c));
        lastFingerprintsRef.current = fingerprints;
      }

      const index = await loadFingerprintIndex(targetLocale);
      if (cancelledRef.current) return;
      const nextResults: PageCellScanResult[] = cells.map((cell, i) => {
        const fp = fingerprints![i]!;
        const raw = matchFingerprint(fp, index.vectors, index.ids, 5);
        const candidates: PageCellMatchCandidate[] = [];
        for (const match of raw) {
          const meta = index.cardsById.get(match.externalId);
          if (meta) {
            candidates.push({
              externalId: match.externalId,
              score: match.score,
              meta,
            });
          }
        }
        return {
          col: cell.col,
          row: cell.row,
          candidates,
          selectedIdx: 0,
        };
      });

      setElapsedMs(Math.round(performance.now() - started));
      setResults(nextResults);
    } catch (err) {
      if (cancelledRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : `Failed to match cards in ${targetLocale.toUpperCase()} index`
      );
      setShowAdjust(true);
    } finally {
      if (!cancelledRef.current) {
        setScanning(false);
      }
    }
  }

  const handleLocaleClick = (nextLocale: CardLocale) => {
    onLocaleChange(nextLocale);
    if (results && lastFingerprintsRef.current) {
      void runScanWithLocale(nextLocale, true);
    }
  };

  const handleFill = () => {
    if (!results) return;
    const payload = results
      .map((entry) => {
        const picked = entry.candidates[entry.selectedIdx];
        if (!picked) return null;
        return {
          x: entry.col,
          y: entry.row,
          externalId: picked.externalId,
          meta: picked.meta,
          locale,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    onConfirmFill(payload);
  };

  const totalCells = cols * rows;
  const matchedCount = results
    ? results.filter((r) => Boolean(r.candidates[r.selectedIdx])).length
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Scan binder page"
    >
      <div className="flex max-h-[94vh] w-full max-w-[380px] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <IconLayoutGrid className="size-4 text-primary" />
            <h2 className="text-sm font-semibold">
              {`Scan ${cols}×${rows} Page`}
            </h2>
          </div>
          <button
            type="button"
            disabled={filling || scanning}
            onClick={onCancel}
            aria-label="Close"
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <IconX className="size-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5">
          {/* Language Switch */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center rounded-lg bg-muted/80 p-0.5">
              {CARD_LOCALES.map((loc) => {
                const active = loc === locale;
                return (
                  <button
                    key={loc}
                    type="button"
                    disabled={scanning || filling}
                    onClick={() => handleLocaleClick(loc)}
                    className={cn(
                      'cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-all disabled:opacity-50',
                      active
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {CARD_LOCALE_META[loc].short}
                  </button>
                );
              })}
            </div>
            {elapsedMs !== null && (
              <span className="font-mono text-[11px] text-muted-foreground">
                {`${elapsedMs} ms`}
              </span>
            )}
          </div>

          {!results && !showAdjust ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-border bg-muted/25 py-12 text-xs text-muted-foreground">
              <IconLoader2 className="size-5 animate-spin text-primary" />
              <span>{`Scanning ${totalCells} cards…`}</span>
            </div>
          ) : !results ? (
            <>
              {/* 手动微调网格对齐 */}
              <div className="relative overflow-hidden rounded-xl border border-border bg-black/90">
                <img
                  src={previewUrl}
                  alt="Selected binder page"
                  className="block w-full select-none"
                  draggable={false}
                />
                {cells.map((cell) => (
                  <div
                    key={`${cell.col}-${cell.row}`}
                    style={{
                      left: `${cell.x * 100}%`,
                      top: `${cell.y * 100}%`,
                      width: `${cell.w * 100}%`,
                      height: `${cell.h * 100}%`,
                    }}
                    className="pointer-events-none absolute rounded-[3px] border border-primary/90 bg-primary/10 shadow-[0_0_0_1px_rgba(0,0,0,0.25)]"
                  />
                ))}
              </div>

              {/* 对齐微调滑块 */}
              <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Align grid to cards
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setParams(DEFAULT_PAGE_SLICE_PARAMS);
                      saveSliceParams(DEFAULT_PAGE_SLICE_PARAMS);
                    }}
                    className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                  >
                    Reset
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                  <label className="space-y-1">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Margin X</span>
                      <span className="font-mono text-foreground">{`${params.insetX}%`}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={15}
                      step={0.5}
                      value={params.insetX}
                      onChange={(e) =>
                        updateParam('insetX', Number(e.target.value))
                      }
                      className="w-full accent-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Margin Y</span>
                      <span className="font-mono text-foreground">{`${params.insetY}%`}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={15}
                      step={0.5}
                      value={params.insetY}
                      onChange={(e) =>
                        updateParam('insetY', Number(e.target.value))
                      }
                      className="w-full accent-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Gap X</span>
                      <span className="font-mono text-foreground">{`${params.gapX}%`}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={0.5}
                      value={params.gapX}
                      onChange={(e) =>
                        updateParam('gapX', Number(e.target.value))
                      }
                      className="w-full accent-primary"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Gap Y</span>
                      <span className="font-mono text-foreground">{`${params.gapY}%`}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={0.5}
                      value={params.gapY}
                      onChange={(e) =>
                        updateParam('gapY', Number(e.target.value))
                      }
                      className="w-full accent-primary"
                    />
                  </label>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Step 2: 识别结果预览 */}
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{`${matchedCount}/${totalCells} matched`}</span>
                <button
                  type="button"
                  onClick={() => {
                    setResults(null);
                    setShowAdjust(true);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-primary hover:underline"
                >
                  <IconRefresh className="size-3" />
                  <span>Adjust grid</span>
                </button>
              </div>

              <div
                style={{
                  gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                }}
                className="grid gap-1.5 rounded-xl border border-border bg-muted/35 p-2"
              >
                {results.map((entry) => {
                  const picked = entry.candidates[entry.selectedIdx];
                  if (!picked) {
                    return (
                      <div
                        key={`${entry.col}-${entry.row}`}
                        className="flex aspect-[63/88] items-center justify-center rounded-md border border-dashed border-border text-[10px] text-muted-foreground"
                      >
                        ?
                      </div>
                    );
                  }
                  return (
                    <div
                      key={`${entry.col}-${entry.row}`}
                      title={`${picked.meta.name} #${picked.meta.number} (${Math.round(picked.score * 100)}%)`}
                      className="relative overflow-hidden rounded-md border border-border bg-background"
                    >
                      <img
                        src={cardImageUrl(picked.externalId, locale)}
                        alt={picked.meta.name}
                        className="aspect-[63/88] w-full object-contain"
                      />
                      <span
                        className={cn(
                          'absolute right-0.5 bottom-0.5 rounded px-1 py-px font-mono text-[9px] font-semibold shadow-xs',
                          scoreBadgeClass(picked.score)
                        )}
                      >
                        {`${Math.round(picked.score * 100)}%`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {results && !canFill && (
            <p className="rounded-lg bg-muted/60 px-3 py-2 text-[11px] text-muted-foreground">
              {targetKind === 'binder'
                ? 'Select an unlocked Binder to add scanned cards.'
                : 'Sign in and select a Template draft to fill slots.'}
            </p>
          )}

          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={filling || scanning}
            onClick={onCancel}
          >
            Cancel
          </Button>
          {!results ? (
            <Button
              type="button"
              size="sm"
              disabled={scanning}
              onClick={() => void runScanWithLocale(locale, false)}
            >
              {scanning ? (
                <IconLoader2 className="size-3.5 animate-spin" />
              ) : (
                <IconScan className="size-3.5" />
              )}
              <span>
                {scanning ? 'Scanning…' : `Scan ${totalCells} Cards`}
              </span>
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!canFill || filling || matchedCount === 0}
              onClick={handleFill}
            >
              {filling ? (
                <IconLoader2 className="size-3.5 animate-spin" />
              ) : (
                <IconCheck className="size-3.5" />
              )}
              <span>
                {filling
                  ? targetKind === 'binder'
                    ? 'Adding…'
                    : 'Filling…'
                  : canFill
                    ? targetKind === 'binder'
                      ? `Add to Binder (${matchedCount})`
                      : `Fill Template (${matchedCount})`
                    : 'Sign in to Fill'}
              </span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
