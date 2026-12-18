/**
 * Classification visual vocabulary — official chess.com badge images
 * (self-hosted in frontend/public/badges/) + matched palette + glyph fallbacks.
 */
import type { Classification } from '@backend/analysis/classify';

/** URL of the official chess.com badge image for a classification. */
export const badgeUrl = (cls: Classification): string =>
  `${import.meta.env.BASE_URL}badges/${cls}.svg`;

export const CLASS_COLORS: Record<Classification, string> = {
  brilliant: '#006960',
  great: '#285c8a',
  best: '#254e42',
  excellent: '#254e42',
  good: '#3f5049',
  book: '#755231',
  forced: '#485858',
  inaccuracy: '#84590c',
  mistake: '#9f4502',
  miss: '#ae362d',
  blunder: '#ae272c',
};

export const CLASS_LABELS: Record<Classification, string> = {
  brilliant: 'Brilliant',
  great: 'Great move',
  best: 'Best move',
  excellent: 'Excellent',
  good: 'Good',
  book: 'Book',
  forced: 'Forced',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  miss: 'Miss',
  blunder: 'Blunder',
};

/** Order classifications appear in the summary table. */
export const CLASS_ORDER: Classification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'forced',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

/**
 * SVG fragment for a classification badge at the top-right of a square —
 * the official chess.com badge image (chessground customSvg space:
 * 100×100 viewBox per square).
 */
export const badgeSvg = (cls: Classification): string =>
  `<g class="st-badge"><image href="${badgeUrl(cls)}" x="68" y="-4" width="34" height="34"/></g>`;

/** Small inline HTML badge (move list, coach header, summary). */
export const badgeHtml = (cls: Classification): string =>
  `<img class="badge" src="${badgeUrl(cls)}" alt="${CLASS_LABELS[cls]}" draggable="false">`;
