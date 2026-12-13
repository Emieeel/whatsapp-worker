export interface ParsedScore {
  score: number;
  maxScore: number;
  /**
   * Identifier of the puzzle, e.g. the puzzle number. If the same puzzle already showed
   * up on an earlier day, the result is treated as a re-post and ignored.
   */
  puzzle?: string;
  /**
   * Calendar date printed in the result (games that print a date instead of a number).
   * The result only counts if this matches the day the message was sent.
   */
  puzzleDate?: { month: number; day: number };
}

export interface GameParser {
  /** Stable id, stored in the database. Never change it once scores exist. */
  id: string;
  /** Display name used in leaderboards. */
  name: string;
  emoji: string;
  /** Maximum attainable score; rejects impossible results and gives context in roasts. */
  maxScore: number;
  /**
   * Timezone that decides which day a result counts for, when the game's daily puzzle does not
   * switch at local midnight (e.g. 'UTC'). Defaults to the bot's timezone.
   */
  dayTimeZone?: string;
  /** Fewer is better (e.g. the number of guesses); rankings, records and charts turn around. */
  lowerIsBetter?: boolean;
  /** Dutch unit shown after the score: [singular, plural], e.g. ['poging', 'pogingen']. */
  unit?: [string, string];
  /** Decimals for averages (default 0). */
  averageDecimals?: number;
  /** First day (YYYY-MM-DD) that counts; earlier results are ignored. */
  startDay?: string;
  /** Return the score if `text` is a result for this game, otherwise null. */
  parse(text: string): ParsedScore | null;
}
