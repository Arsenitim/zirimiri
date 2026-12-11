// Bar height rises with the square root of the summed rainfall, relative to the busiest
// interval on the timeline, so drizzle stays visible beside a downpour. It is an
// activity cue, never a regional rainfall estimate.
export function activityHeight(
  totalMm: number,
  peakMm: number,
  maxHeight: number,
): number {
  if (!(peakMm > 0)) return 2;
  const share = Math.sqrt(Math.max(0, Math.min(totalMm, peakMm)) / peakMm);
  return Math.max(2, share * maxHeight);
}
