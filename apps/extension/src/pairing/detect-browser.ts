import type { Browser } from '@fav/shared';

export const BROWSER_NAMES: Record<Browser, string> = {
  chrome: 'Chrome',
  brave: 'Brave',
  edge: 'Edge',
  vivaldi: 'Vivaldi',
  other: 'My browser',
};

const BROWSER_BY_BRAND: [brand: string, browser: Browser][] = [
  ['Brave', 'brave'],
  ['Microsoft Edge', 'edge'],
  ['Vivaldi', 'vivaldi'],
  ['Google Chrome', 'chrome'],
];

type NavigatorWithBrands = Navigator & { userAgentData?: { brands: { brand: string }[] } };

/** A best guess, only used for the label. Vivaldi may pass for Chrome. */
export function detectBrowser(): Browser {
  const brands = (navigator as NavigatorWithBrands).userAgentData?.brands.map(({ brand }) => brand) ?? [];

  return BROWSER_BY_BRAND.find(([brand]) => brands.includes(brand))?.[1] ?? 'other';
}
