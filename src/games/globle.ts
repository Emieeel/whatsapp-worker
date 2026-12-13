import type { GameParser } from './types.js';
import { monthFromName, normalizeText } from './util.js';

// 🌎 Dec 13, 2026 🌍
// 🔥 1 | Avg. Guesses: 3
// 🟥🟧🟩 = 3
//
// https://globle-game.com
// #globle
//
// The score is the number of guesses: fewer is better.
const PATTERN = /🌎\s*([a-z]{3,9})\.?\s+(\d{1,2}),?\s+\d{4}\s*🌍[\s\S]{0,160}?=\s*(\d{1,3})(?!\d)/i;

export const globle: GameParser = {
  id: 'globle',
  name: 'Globle',
  emoji: '🌎',
  maxScore: 250, // there are about 200 countries; anything above is not a real result
  lowerIsBetter: true,
  unit: ['poging', 'pogingen'],
  averageDecimals: 1,
  startDay: '2026-12-14', // the group's first Globle day (13 December was a try-out)
  parse(text) {
    const t = normalizeText(text);
    if (!/globle|avg\.?\s*guesses/i.test(t)) return null;
    const m = PATTERN.exec(t);
    if (!m) return null;
    const month = monthFromName(m[1]!);
    const score = Number(m[3]);
    if (month === null || score < 1 || score > 250) return null;
    return { score, maxScore: 250, puzzleDate: { month, day: Number(m[2]) } };
  },
};
