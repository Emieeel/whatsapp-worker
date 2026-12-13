import type { InsertOutcome, Store } from './db.js';
import { parseScores } from './games/index.js';
import { shortId } from './names.js';
import { addDays, dayKey, resolveMonthDay } from './time.js';

/** The minimum we need from a WhatsApp message. Nothing else is ever stored. */
export interface IncomingMessage {
  id: string;
  /** Canonical player id (LID when known, otherwise phone JID). */
  playerJid: string;
  phoneJid?: string;
  pushName?: string;
  text: string;
  /** Unix seconds. */
  timestamp: number;
}

export type IngestOutcome = InsertOutcome | 'stale';

export interface IngestResult {
  game: string;
  score: number;
  maxScore: number;
  day: string;
  outcome: IngestOutcome;
  reason?: string;
}

/** Parse a group message and store any valid scores in it. Returns one result per game found. */
export function ingestMessage(store: Store, msg: IncomingMessage, timeZone: string): IngestResult[] {
  const found = parseScores(msg.text);
  if (found.length === 0) return [];

  if (msg.phoneJid && msg.phoneJid !== msg.playerJid) {
    // Same person might have been stored under their phone JID before their LID was known.
    store.mergePlayerIds(msg.phoneJid, msg.playerJid);
  }

  const when = new Date(msg.timestamp * 1000);
  const name = msg.pushName?.trim() || shortId(msg.playerJid);
  const results: IngestResult[] = [];
  let anyValid = false;

  for (const { game, result } of found) {
    let day = dayKey(when, game.dayTimeZone ?? timeZone);
    let puzzle = result.puzzle;

    if (result.puzzleDate) {
      // A dated result counts for the date printed on it, if that is yesterday, today or tomorrow:
      // yesterday's result posted after midnight, or tomorrow's from someone in a later timezone.
      const printed = resolveMonthDay(result.puzzleDate.month, result.puzzleDate.day, day);
      if (!printed || ![addDays(day, -1), day, addDays(day, 1)].includes(printed)) {
        const base = { game: game.id, score: result.score, maxScore: result.maxScore, day };
    if (game.startDay && day < game.startDay) {
      results.push({ ...base, outcome: 'stale', reason: `${game.name} counts from ${game.startDay}` });
      continue;
    }
        results.push({ ...base, outcome: 'stale', reason: `result is for ${printed ?? 'an invalid date'}` });
        continue;
      }
      day = printed;
      puzzle ??= printed;
    }
    const base = { game: game.id, score: result.score, maxScore: result.maxScore, day };
    if (game.startDay && day < game.startDay) {
      results.push({ ...base, outcome: 'stale', reason: `${game.name} counts from ${game.startDay}` });
      continue;
    }
    if (puzzle && store.puzzleSeenBefore(game.id, puzzle, day)) {
      results.push({ ...base, outcome: 'stale', reason: `puzzle ${puzzle} was already played on an earlier day` });
      continue;
    }

    anyValid = true;
    const outcome = store.insertScore({
      messageId: msg.id,
      game: game.id,
      gameDay: day,
      playerJid: msg.playerJid,
      displayName: name,
      score: result.score,
      maxScore: result.maxScore,
      puzzle,
      ts: msg.timestamp,
    });
    results.push({ ...base, outcome });
  }

  if (anyValid && msg.pushName?.trim()) {
    store.upsertPlayer(msg.playerJid, msg.phoneJid, msg.pushName.trim(), msg.timestamp);
  }
  return results;
}
