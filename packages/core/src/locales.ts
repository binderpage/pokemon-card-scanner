export const CARD_LOCALES = ['en', 'ja', 'fr', 'ko', 'zh'] as const;

export type CardLocale = (typeof CARD_LOCALES)[number];

export const CARD_LOCALE_META: Record<
  CardLocale,
  { flag: string; label: string; short: string }
> = {
  en: { flag: '🇺🇸', label: 'English', short: 'EN' },
  ja: { flag: '🇯🇵', label: 'Japanese', short: 'JA' },
  fr: { flag: '🇫🇷', label: 'French', short: 'FR' },
  ko: { flag: '🇰🇷', label: 'Korean', short: 'KO' },
  zh: { flag: '🇨🇳', label: 'Chinese', short: 'ZH' },
};

export interface GridOption {
  cols: number;
  rows: number;
  label: string;
}

export const BINDER_MIN_GRID = 2;
export const BINDER_MAX_COLS = 6;
export const BINDER_MAX_ROWS = 6;

/** 全量可选网格（2×2 ~ 6×6），3×3 排首位作为默认项。 */
export const TEMPLATE_GRID_OPTIONS: GridOption[] = [
  { cols: 3, rows: 3, label: '3×3' },
  ...Array.from(
    { length: BINDER_MAX_COLS - BINDER_MIN_GRID + 1 },
    (_, ci) => ci + BINDER_MIN_GRID
  ).flatMap((cols) =>
    Array.from(
      { length: BINDER_MAX_ROWS - BINDER_MIN_GRID + 1 },
      (_, ri) => ri + BINDER_MIN_GRID
    )
      .filter((rows) => !(cols === 3 && rows === 3))
      .map((rows) => ({ cols, rows, label: `${cols}×${rows}` }))
  ),
];

export function isValidGridSize(
  value: unknown
): value is { cols: number; rows: number } {
  if (
    !value ||
    typeof value !== 'object' ||
    typeof (value as { cols?: unknown }).cols !== 'number' ||
    typeof (value as { rows?: unknown }).rows !== 'number'
  ) {
    return false;
  }
  const { cols, rows } = value as { cols: number; rows: number };
  return (
    Number.isInteger(cols) &&
    Number.isInteger(rows) &&
    cols >= BINDER_MIN_GRID &&
    cols <= BINDER_MAX_COLS &&
    rows >= BINDER_MIN_GRID &&
    rows <= BINDER_MAX_ROWS
  );
}
