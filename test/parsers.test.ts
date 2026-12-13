import { describe, expect, it } from 'vitest';
import { parseScores } from '../src/games/index.js';
import { globle } from '../src/games/globle.js';
import { krillion } from '../src/games/krillion.js';
import { maptap } from '../src/games/maptap.js';
import { polderprikker } from '../src/games/polderprikker.js';
import { timeguessr } from '../src/games/timeguessr.js';

describe('Polderprikker', () => {
  it('parses the canonical share text', () => {
    const text = '#Polderprikker nummer 158 • 4478/5000\n🟦1000 🟦1000 🟩995 🟧504 🟩979\nhttps://polderprikker.nl/';
    expect(polderprikker.parse(text)).toEqual({ score: 4478, maxScore: 5000, puzzle: '158' });
  });

  it.each([
    ['no hash, "nr." and a dash', 'Polderprikker nr. 159 - 3990/5000', 3990, '159'],
    ['thousands separators', '#Polderprikker nummer 160 • 2.345/5.000', 2345, '160'],
    ['no spaces, spaces around slash', '#Polderprikker nummer 161•4999 / 5000', 4999, '161'],
    ['non-breaking spaces', '#Polderprikker nummer 162 • 4478/5000', 4478, '162'],
    ['line break before the score', '#Polderprikker nummer 163\n4478/5000\n🟦1000', 4478, '163'],
    ['chat text around it', 'pfff slecht vandaag\n#POLDERPRIKKER nummer 164 • 812/5000\n🟥0 🟥0', 812, '164'],
    ['zero score', '#Polderprikker nummer 165 • 0/5000', 0, '165'],
    ['link preview noise', '#Polderprikker nummer 166 • 5000/5000\n🟦1000 🟦1000 🟦1000 🟦1000 🟦1000\nhttps://polderprikker.nl/\nPolderprikker - Raad waar in Nederland', 5000, '166'],
  ])('handles %s', (_label, text, score, puzzle) => {
    expect(polderprikker.parse(text)).toEqual({ score, maxScore: 5000, puzzle });
  });

  it.each([
    ['score above max', '#Polderprikker nummer 158 • 5478/5000'],
    ['just talking about it', 'Wie heeft de polderprikker al gedaan?'],
    ['only the link', 'https://polderprikker.nl/'],
    ['no score', '#Polderprikker nummer 158'],
  ])('rejects %s', (_label, text) => {
    expect(polderprikker.parse(text)).toBeNull();
  });
});

describe('MapTap', () => {
  it('parses the canonical share text', () => {
    const text = 'www.maptap.gg November 6\n100🎯 100🎯 93🏆 97🔥 89🎉\nFinal score: 944';
    expect(maptap.parse(text)).toEqual({ score: 944, maxScore: 1000, puzzleDate: { month: 11, day: 6 } });
  });

  it.each([
    ['https, short month, "Final Score" without colon', 'https://maptap.gg Nov 7\n90🎯 80 70 60 50\nFinal Score 812', 812, { month: 11, day: 7 }],
    ['day before month, Dutch month', 'maptap.gg 6 november\n100🎯 100🎯 100🎯 100🎯 100🎯\nFinal score: 1000', 1000, { month: 11, day: 6 }],
    ['link preview after the result', 'www.maptap.gg December 31\n10 20 30 40 50\nFinal score: 321\n\nMapTap - a daily geography game\nmaptap.gg', 321, { month: 12, day: 31 }],
    ['extra whitespace and emoji presentation selectors', 'www.maptap.gg   January  2 \n100🎯️ 93🏆️\nFinal   score :  77', 77, { month: 1, day: 2 }],
  ])('handles %s', (_label, text, score, puzzleDate) => {
    expect(maptap.parse(text)).toEqual({ score, maxScore: 1000, puzzleDate });
  });

  it('accepts a result without a date', () => {
    expect(maptap.parse('maptap.gg\nFinal score: 500')).toEqual({ score: 500, maxScore: 1000 });
  });

  it.each([
    ['score above 1000', 'www.maptap.gg November 6\nFinal score: 1200'],
    ['site mention without score', 'maptap.gg is leuk, probeer het eens'],
    ['score without the site', 'Final score: 900'],
  ])('rejects %s', (_label, text) => {
    expect(maptap.parse(text)).toBeNull();
  });
});

describe('TimeGuessr', () => {
  it('parses the canonical share text', () => {
    const text = [
      'TimeGuessr #1236 — 36,960/50,000',
      '',
      '1️⃣ 🏆6,769 · 📅 8y · 🌍 230.8km',
      '2️⃣ 🏆6,963 · 📅 13y · 🌍 1.1km',
      '3️⃣ 🏆7,409 · 📅 7y · 🌍 490.8km',
      '4️⃣ 🏆8,885 · 📅 5y · 🌍 774m',
      '5️⃣ 🏆6,934 · 📅 13y · 🌍 2.9km',
      '',
      'https://timeguessr.com',
    ].join('\n');
    expect(timeguessr.parse(text)).toEqual({ score: 36960, maxScore: 50000, puzzle: '1236' });
  });

  it.each([
    ['dots in the rounds', 'TimeGuessr #1237 — 21,588/50,000\n\n1️⃣ 🏆1.800 · 📅 16y · 🌍 11948.5km', 21588, '1237'],
    ['the alternative round format', 'TimeGuessr #1239 — 39,035/50,000\n\n1️⃣ 🏆8102 - 📅0y - 🌍909.3km', 39035, '1239'],
    ['a hyphen and dot separators', 'TimeGuessr #1240 - 44.860/50.000', 44860, '1240'],
    ['no separators and extra spaces', 'timeguessr  # 1241  –  4986 / 50000', 4986, '1241'],
  ])('handles %s', (_label, text, score, puzzle) => {
    expect(timeguessr.parse(text)).toEqual({ score, maxScore: 50000, puzzle });
  });

  it.each([
    ['score above max', 'TimeGuessr #1236 — 60,000/50,000'],
    ['just talking about it', 'TimeGuessr is wel leuk, doe je mee?'],
    ['only the link', 'https://timeguessr.com'],
  ])('rejects %s', (_label, text) => {
    expect(timeguessr.parse(text)).toBeNull();
  });
});

describe('Krillion', () => {
  it('parses the canonical share text', () => {
    expect(krillion.parse('Krillion #132 🦐\n305\n\n🐟🦑🏮🐟🐟🫧🦑\nhttps://krillion.io/')).toEqual({
      score: 305,
      maxScore: 700,
      puzzle: '132',
    });
  });

  it.each([
    ['another dive buddy and no link', 'Krillion #133 🐙\n80\n\n⬛🫧🫧🐟🫧🫧🫧', 80, '133'],
    ['score on the same line', 'Krillion #134 🦐 255', 255, '134'],
    ['a points suffix', 'Krillion #135\n700 pts', 700, '135'],
  ])('handles %s', (_label, text, score, puzzle) => {
    expect(krillion.parse(text)).toEqual({ score, maxScore: 700, puzzle });
  });

  it.each([
    ['the bot\'s own leaderboard', '🦐 *Krillion* #132\n🥇 Jan — 305\n🥈 Eva — 240'],
    ['the bot\'s leaderboard without markup', '🦐 Krillion #135\n🥇 Jan — 440\n4. Eva — 255'],
    ['score above 700', 'Krillion #132 🦐\n750'],
    ['just talking about it', 'Krillion is leuk, doe je mee?'],
    ['only the link', 'https://krillion.io/'],
  ])('rejects %s', (_label, text) => {
    expect(krillion.parse(text)).toBeNull();
  });
});

describe('Globle', () => {
  it('parses the share text: the score is the number of guesses', () => {
    const text = '🌎 Dec 13, 2026 🌍\n🔥 1 | Avg. Guesses: 3\n🟥🟧🟩 = 3\n\nhttps://globle-game.com\n#globle';
    expect(globle.parse(text)).toEqual({ score: 3, maxScore: 250, puzzleDate: { month: 12, day: 13 } });
  });

  it.each([
    ['one guess, no link', '🌎 Dec 14, 2026 🌍\n🔥 2 | Avg. Guesses: 2\n🟩 = 1\n#globle', 1],
    ['many guesses', '🌎 Jan 2, 2027 🌍\n🔥 5 | Avg. Guesses: 6.4\n🟨🟧🟧🟥🟥🟥🟥🟥🟥🟧🟧🟩 = 12\nhttps://globle-game.com', 12],
  ])('handles %s', (_label, text, score) => {
    expect(globle.parse(text)?.score).toBe(score);
  });

  it.each([
    ["the bot's own leaderboard", '🌎 *Globle*\n🥇 Jan — 3 pogingen'],
    ['just the link', 'https://globle-game.com'],
    ['talking about it', 'Globle is leuk'],
  ])('rejects %s', (_label, text) => {
    expect(globle.parse(text)).toBeNull();
  });
});

describe('parseScores', () => {
  it('finds both games in one message', () => {
    const text = '#Polderprikker nummer 158 • 4478/5000\n\nwww.maptap.gg November 6\nFinal score: 944';
    expect(parseScores(text).map((r) => [r.game.id, r.result.score])).toEqual([
      ['polderprikker', 4478],
      ['maptap', 944],
    ]);
  });

  it('returns nothing for normal chat', () => {
    expect(parseScores('Hoi allemaal, wie komt er vrijdag?')).toEqual([]);
  });
});
