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

/** 与主站 BINDER_GRID_OPTIONS 保持一致的 8 种标准网格尺寸 */
export const TEMPLATE_GRID_OPTIONS: GridOption[] = [
  { cols: 3, rows: 3, label: '3×3' },
  { cols: 2, rows: 2, label: '2×2' },
  { cols: 4, rows: 3, label: '4×3' },
  { cols: 4, rows: 4, label: '4×4' },
  { cols: 4, rows: 5, label: '4×5' },
  { cols: 5, rows: 4, label: '5×4' },
  { cols: 5, rows: 5, label: '5×5' },
  { cols: 6, rows: 6, label: '6×6' },
];
