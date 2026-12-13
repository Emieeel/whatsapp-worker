import { beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../src/db.js';
import {
  buildDaily,
  buildHighscores,
  buildOverview,
  buildWeekly,
  formatDaily,
  formatHighscores,
  formatOverview,
  formatWeekly,
  rankEntries,
} from '../src/leaderboard.js';
import { makeNameLookup } from '../src/names.js';
import { ingestMessage } from '../src/scores.js';
import { cet, MAPTAP, message, POLDER } from './helpers.js';

const TZ = 'Europe/Amsterdam';
const ANNA = '1001@lid';
const BOB = '1002@lid';
const CARLA = '1003@lid';

function play(store: Store, jid: string, name: string, day: string, polder?: number, map?: number) {
  const date = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
  const puzzle = 100 + Number(day.slice(8));
  const timestamp = cet(`${day}T12:00:00`);
  if (polder !== undefined) ingestMessage(store, message({ text: POLDER(puzzle, polder), playerJid: jid, pushName: name, timestamp }), TZ);
  if (map !== undefined) ingestMessage(store, message({ text: MAPTAP(date, map), playerJid: jid, pushName: name, timestamp }), TZ);
}

describe('ranking', () => {
  it('assigns competition ranks with ties', () => {
    const ranked = rankEntries([
      { name: 'C', value: 10 },
      { name: 'A', value: 30 },
      { name: 'B', value: 30 },
      { name: 'D', value: 5 },
    ]);
    expect(ranked.map((e) => [e.name, e.rank])).toEqual([
      ['A', 1],
      ['B', 1],
      ['C', 3],
      ['D', 4],
    ]);
  });
});

describe('daily standings', () => {
  let store: Store;
  beforeEach(() => {
    store = new Store(':memory:');
  });

  it('ranks each game separately and lists who has not played', () => {
    play(store, ANNA, 'Anna', '2026-11-06', 4478, 902);
    play(store, BOB, 'Bob', '2026-11-06', 4210, 944);
    play(store, CARLA, 'Carla', '2026-11-05', 3000);

    const names = makeNameLookup(new Map([['1002@lid', 'Bobby']]), store.players());
    const s = buildDaily(store.scoresForDay('2026-11-06'), '2026-11-06', names, [ANNA, BOB, CARLA]);

    expect(formatDaily(s, { final: true })).toBe(
      [
        '🏆 *Dagstand vrijdag 6 november*',
        '',
        '📍 *Polderprikker* #106',
        '🥇 Anna — 4478',
        '🥈 Bobby — 4210',
        '',
        '🗺️ *MapTap*',
        '🥇 Bobby — 944',
        '🥈 Anna — 902',
        '',
        '😴 Nog niet gespeeld: Carla',
      ].join('\n'),
    );
  });

  it('says so when nobody played', () => {
    const s = buildDaily([], '2026-11-06', makeNameLookup(new Map(), []));
    expect(formatDaily(s, { final: false })).toContain('Nog geen scores vandaag');
  });
});

describe('weekly summary', () => {
  it('ranks each game by average score and counts day wins', () => {
    const store = new Store(':memory:');
    play(store, ANNA, 'Anna', '2026-11-02', 5000, 1000);
    play(store, BOB, 'Bob', '2026-11-02', 4000, 900);
    play(store, BOB, 'Bob', '2026-11-03', 2500);
    play(store, ANNA, 'Anna', '2026-11-04', 3000);
    play(store, BOB, 'Bob', '2026-11-04', 3000); // tie: both win Wednesday

    const names = makeNameLookup(new Map(), store.players());
    const w = buildWeekly(store.scoresBetween('2026-11-02', '2026-11-08'), '2026-11-02', '2026-11-08', names);
    expect(formatWeekly(w, { final: true })).toBe(
      [
        '📅 *Weekoverzicht 2 – 8 november*',
        '',
        '📍 *Polderprikker* (gemiddelde)',
        '🥇 Anna — 4000 (2 dagen)',
        '🥈 Bob — 3167 (3 dagen)',
        '🏅 Dagwinsten: Anna 2 · Bob 2',
        '',
        '🗺️ *MapTap* (gemiddelde)',
        '🥇 Anna — 1000 (1 dag)',
        '🥈 Bob — 900 (1 dag)',
        '🏅 Dagwinsten: Anna 1',
      ].join('\n'),
    );
  });
});

describe('overview', () => {
  it('shows the winner per game per week, completed-week wins and averages', () => {
    const store = new Store(':memory:');
    play(store, ANNA, 'Anna', '2026-10-20', 5000, 1000); // week 19-25 Oct
    play(store, BOB, 'Bob', '2026-10-21', 2500);
    play(store, BOB, 'Bob', '2026-10-27', 4000, 900); // week 26 Oct - 1 Nov
    play(store, ANNA, 'Anna', '2026-11-03', 3000); // current week
    play(store, BOB, 'Bob', '2026-11-04', 4000, 800);

    const names = makeNameLookup(new Map(), store.players());
    const o = buildOverview(store.scoresBetween('2026-09-28', '2026-11-06'), '2026-11-06', 6, names);
    expect(formatOverview(o)).toBe(
      [
        '📈 *Overzicht per week* (gemiddelde per spel)',
        '',
        '*Deze week* (2 – 6 november)',
        '📍 Bob 4000 · 🗺️ Bob 800',
        '',
        '*26 oktober – 1 november*',
        '📍 Bob 4000 · 🗺️ Bob 900',
        '',
        '*19 – 25 oktober*',
        '📍 Anna 5000 · 🗺️ Anna 1000',
        '',
        '🏆 *Weekwinsten*',
        '📍 Anna 1× · Bob 1×',
        '🗺️ Anna 1× · Bob 1×',
        '',
        '📊 *Gemiddeld sinds 20 oktober*',
        '📍 Anna 4000 · Bob 3500',
        '🗺️ Anna 1000 · Bob 850',
      ].join('\n'),
    );
  });

  it('says so when there is nothing yet', () => {
    expect(formatOverview(buildOverview([], '2026-11-06', 6, makeNameLookup(new Map(), [])))).toContain('Nog geen scores');
  });
});

describe('highscores', () => {
  it("lists everyone's best score per game with the first day it was reached", () => {
    const store = new Store(':memory:');
    play(store, ANNA, 'Anna', '2026-10-20', 4000, 990);
    play(store, ANNA, 'Anna', '2026-11-03', 4800, 990); // same MapTap best later: keeps 20 Oct
    play(store, BOB, 'Bob', '2026-11-04', 4800, 1000);
    const text = formatHighscores(buildHighscores(store.scoresBetween('0000-01-01', '9999-12-31'), makeNameLookup(new Map(), store.players())));
    expect(text).toBe(
      [
        '🏅 *Highscores*',
        '',
        '📍 *Polderprikker*',
        '🥇 Anna — 4800 (3 nov)',
        '🥇 Bob — 4800 (4 nov)',
        '',
        '🗺️ *MapTap*',
        '🥇 Bob — 1000 (4 nov)',
        '🥈 Anna — 990 (20 okt)',
      ].join('\n'),
    );
  });
});

describe('lowscores', () => {
  it("lists everyone's worst score per game, lowest first with a poop", () => {
    const store = new Store(':memory:');
    play(store, ANNA, 'Anna', '2026-10-20', 4000, 600);
    play(store, ANNA, 'Anna', '2026-11-03', 1200, 990);
    play(store, BOB, 'Bob', '2026-11-04', 2500, 700);
    play(store, CARLA, 'Carla', '2026-11-05', 3100);
    const rows = store.scoresBetween('0000-01-01', '9999-12-31');
    expect(formatHighscores(buildHighscores(rows, makeNameLookup(new Map(), store.players()), true), true)).toBe(
      [
        '💩 *Lowscores*',
        '',
        '📍 *Polderprikker*',
        '💩 Anna — 1200 (3 nov)',
        '🤡 Bob — 2500 (4 nov)',
        '🥴 Carla — 3100 (5 nov)',
        '',
        '🗺️ *MapTap*',
        '💩 Anna — 600 (20 okt)',
        '🤡 Bob — 700 (4 nov)',
      ].join('\n'),
    );
  });
});

describe('lower is better (Globle)', () => {
  const glob = (day: string, n: number) => `🌎 ${new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}, 2026 🌍\n🟩 = ${n}\n#globle`;
  function playGloble(store: Store, jid: string, name: string, day: string, n: number) {
    ingestMessage(store, message({ text: glob(day, n), playerJid: jid, pushName: name, timestamp: cet(`${day}T12:00:00`) }), TZ);
  }

  it('ranks fewest guesses first in the day, the week and the highscores', () => {
    const store = new Store(':memory:');
    playGloble(store, ANNA, 'Anna', '2026-12-14', 2);
    playGloble(store, BOB, 'Bob', '2026-12-14', 5);
    playGloble(store, ANNA, 'Anna', '2026-12-15', 4);
    playGloble(store, BOB, 'Bob', '2026-12-15', 1);
    const names = makeNameLookup(new Map(), store.players());
    const rows = store.scoresBetween('2026-12-01', '2026-12-31');

    const day = formatDaily(buildDaily(rows, '2026-12-14', names), { final: false });
    expect(day).toContain('🌎 *Globle*\n🥇 Anna — 2 pogingen\n🥈 Bob — 5 pogingen');

    const week = formatWeekly(buildWeekly(rows, '2026-12-14', '2026-12-20', names), { final: false });
    // Both average 3 guesses: a shared first place, ordered by name.
    expect(week).toContain('🥇 Anna — 3 pogingen (2 dagen)\n🥇 Bob — 3 pogingen (2 dagen)');
    expect(week).toContain('🏅 Dagwinsten: Anna 1 · Bob 1');

    const high = formatHighscores(buildHighscores(rows, names));
    expect(high).toContain('🌎 *Globle*\n🥇 Bob — 1 poging (15 dec)\n🥈 Anna — 2 pogingen (14 dec)');
    const low = formatHighscores(buildHighscores(rows, names, true), true);
    expect(low).toContain('🌎 *Globle*\n💩 Bob — 5 pogingen (14 dec)\n🤡 Anna — 4 pogingen (15 dec)');
  });

  it('shows averages with one decimal', () => {
    const store = new Store(':memory:');
    playGloble(store, ANNA, 'Anna', '2026-12-14', 2);
    playGloble(store, ANNA, 'Anna', '2026-12-15', 3);
    playGloble(store, ANNA, 'Anna', '2026-12-16', 3);
    const rows = store.scoresBetween('2026-12-01', '2026-12-31');
    const week = formatWeekly(buildWeekly(rows, '2026-12-14', '2026-12-20', makeNameLookup(new Map(), store.players())), { final: false });
    expect(week).toContain('🥇 Anna — 2,7 pogingen (3 dagen)');
  });
});
