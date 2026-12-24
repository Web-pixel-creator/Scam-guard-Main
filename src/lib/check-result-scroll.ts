const CARD_TOP_GUTTER = 12;

/** Keep the result card's start below the header and its first advice in view if it fits. */
export function resultScrollOffset(
  cardTop: number,
  adviceBottom: number,
  visibleTop: number,
  visibleBottom: number,
): number {
  const height = visibleBottom - visibleTop;
  if (height <= 0) return 0;
  // If a keyboard leaves only a sliver, don't let the gutter hide the card entirely.
  const target = visibleTop + (height > CARD_TOP_GUTTER ? CARD_TOP_GUTTER : 0);
  if (cardTop >= target && adviceBottom <= visibleBottom) return 0;
  return cardTop - target;
}
