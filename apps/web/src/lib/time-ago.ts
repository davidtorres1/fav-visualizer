const UNITS: [unit: Intl.RelativeTimeFormatUnit, unitMs: number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

const relativeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "5 minutes ago", "yesterday". Under a minute, or in the future, is "just now". */
export function formatTimeAgo(pastTime: string, currentTimeMs: number): string {
  const elapsedMs = currentTimeMs - Date.parse(pastTime);

  for (const [unit, unitMs] of UNITS) {
    if (elapsedMs >= unitMs) {
      return relativeFormat.format(-Math.floor(elapsedMs / unitMs), unit);
    }
  }

  return 'just now';
}
