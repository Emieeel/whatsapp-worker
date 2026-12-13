// Which way is better for a game. Most games: higher scores; Globle: fewer guesses.
import type { GameParser } from './types.js';

export const lowerIsBetter = (g: GameParser) => g.lowerIsBetter === true;

/** True if `a` is a better score than `b` in this game. */
export const beats = (g: GameParser, a: number, b: number) => (lowerIsBetter(g) ? a < b : a > b);

export const bestOf = (g: GameParser, xs: number[]) => (lowerIsBetter(g) ? Math.min(...xs) : Math.max(...xs));
export const worstOf = (g: GameParser, xs: number[]) => (lowerIsBetter(g) ? Math.max(...xs) : Math.min(...xs));

/** Averages are whole numbers, or with `averageDecimals` decimals (3.4 guesses). */
export function roundAverage(g: GameParser, x: number): number {
  const f = 10 ** (g.averageDecimals ?? 0);
  return Math.round(x * f) / f;
}

/** Dutch number, with a decimal comma when needed: 3,4 */
export const formatNumber = (x: number) => String(x).replace('.', ',');

/** "4478", or "3 pogingen" / "1 poging" for games with a unit. */
export function formatScore(g: GameParser, x: number): string {
  if (!g.unit) return formatNumber(x);
  return `${formatNumber(x)} ${x === 1 ? g.unit[0] : g.unit[1]}`;
}

/** For prompts: "max 5000" or "number of guesses, fewer is better". */
export const scaleText = (g: GameParser) =>
  lowerIsBetter(g) ? 'number of guesses, fewer is better' : `max ${g.maxScore}`;
