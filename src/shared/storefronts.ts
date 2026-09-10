// iTunes storefronts selectable as the alt storefront in track search. Each
// country's catalog metadata (title script, availability) can differ, so
// offering a few makes it possible to find tracks the default misses.
export const STOREFRONTS = [
  { code: 'gb', label: '🇬🇧 UK (default)' },
  { code: 'jp', label: '🇯🇵 Japan (native titles)' },
  { code: 'us', label: '🇺🇸 United States' },
  { code: 'au', label: '🇦🇺 Australia' },
  { code: 'ca', label: '🇨🇦 Canada' },
  { code: 'de', label: '🇩🇪 Germany' },
  { code: 'fr', label: '🇫🇷 France' },
  { code: 'kr', label: '🇰🇷 South Korea' },
  { code: 'tw', label: '🇹🇼 Taiwan' },
  { code: 'hk', label: '🇭🇰 Hong Kong' },
  { code: 'sg', label: '🇸🇬 Singapore' },
] as const;

export type StorefrontCode = (typeof STOREFRONTS)[number]['code'];

const STOREFRONT_CODES = new Set<string>(STOREFRONTS.map((s) => s.code));

export function isStorefrontCode(value: string | null | undefined): value is StorefrontCode {
  return !!value && STOREFRONT_CODES.has(value);
}
