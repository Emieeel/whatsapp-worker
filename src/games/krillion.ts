import type { GameParser } from './types.js';
import { normalizeText } from './util.js';

// Krillion #132 🦐
// 305
//
// 🐟🦑🏮🐟🐟🫧🦑
// https://krillion.io/
//
// Seven prompts of at most 100 points. The emoji after the number (the "dive buddy") varies.
// The score must be the first thing after the header, on the same or the next line, so the
// bot's own leaderboard ("*Krillion* #132\n🥇 Name — 305") never parses as a result.
const PATTERN = /krillion\s*#\s*(\d{1,6})(?!\d)[^\d\n]{0,16}?[^\S\n]*\n?[^\S\n]*(\d{1,3})(?=[^\S\n]*(?:$|pts\b|points\b|punten\b|·))/im;

export const krillion: GameParser = {
  id: 'krillion',
  name: 'Krillion',
  emoji: '🦐',
  maxScore: 700,
  // A new dive opens at midnight UTC (01:00 in Amsterdam in winter): a result posted at 00:30
  // still belongs to the previous day's dive.
  dayTimeZone: 'UTC',
  parse(text) {
    const m = PATTERN.exec(normalizeText(text));
    if (!m) return null;
    const score = Number(m[2]);
    if (score > 700) return null;
    return { score, maxScore: 700, puzzle: String(Number(m[1])) };
  },
};
