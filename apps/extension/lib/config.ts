const rawSiteUrl = (
  import.meta.env.VITE_BINDERPAGE_URL || 'https://binderpage.com'
).replace(/\/+$/, '');

const rawR2Url = (
  import.meta.env.VITE_R2_PUBLIC_URL || 'https://r2.binderpage.com'
).replace(/\/+$/, '');

export const IS_DEV = import.meta.env.DEV;
export const SITE_BASE_URL = rawSiteUrl;
export const R2_PUBLIC_BASE_URL = rawR2Url;
export const EXTENSION_SOURCE = 'chrome_extension';

export function cardImageUrl(externalId: string, locale = 'en'): string {
  const normalizedLocale = locale?.trim() || 'en';
  const path =
    normalizedLocale === 'en'
      ? `/card-images/xs/${externalId}.webp`
      : `/card-images/xs/${normalizedLocale}/${externalId}.webp`;
  return `${R2_PUBLIC_BASE_URL}${path}`;
}

export function fingerprintBaseUrl(locale: string): string {
  return `${SITE_BASE_URL}/card-fingerprints/${locale}`;
}

export function loginPopupUrl(): string {
  return `${SITE_BASE_URL}/auth/login?source=${EXTENSION_SOURCE}`;
}
