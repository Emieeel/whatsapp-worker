import { GAMES } from './games/index.js';

export type Command = 'stand' | 'week' | 'overview' | 'highscore' | 'lowscore' | 'chart' | 'roast' | 'help';

export interface ParsedCommand {
  command: Command;
  /** Only `roast` takes an argument: who or what to roast. */
  arg?: string;
}

/** Chat keyword (Dutch, as typed in the group) -> internal command. */
const KEYWORDS: Record<string, Command> = {
  stand: 'stand',
  week: 'week',
  weken: 'overview',
  highscore: 'highscore',
  highscores: 'highscore',
  lowscore: 'lowscore',
  lowscores: 'lowscore',
  roast: 'roast',
  grafiek: 'chart',
  help: 'help',
};

/** A command must be the whole message. Only `!roast` may be followed by who or what to roast (max 60 chars). */
export function parseCommand(text: string): ParsedCommand | null {
  const m = /^\s*!([a-z]+)(?:\s+(\S.{0,59}?))?\s*$/is.exec(text);
  if (!m) return null;
  const command = KEYWORDS[m[1]!.toLowerCase()];
  if (!command) return null;
  const arg = m[2]?.trim();
  if (arg && command !== 'roast' && command !== 'chart') return null;
  return arg ? { command, arg } : { command };
}

/** "a", "a of b", "a, b of c" */
function dutchList(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} of ${items.at(-1)}`;
}

export function helpText(leaderboardTime: { hour: number; minute: number }, opts: { roast: boolean }): string {
  const time = `${String(leaderboardTime.hour).padStart(2, '0')}:${String(leaderboardTime.minute).padStart(2, '0')}`;
  return [
    '🤖 *Scorebot*',
    `Plak je ${dutchList(GAMES.map((g) => `${g.emoji} ${g.name}`))}-resultaat in de groep; je eerste score per dag telt.`,
    '',
    '*!stand* – vandaag',
    '*!week* – deze week (gemiddelde per spel)',
    '*!weken* – de afgelopen weken',
    '*!highscore* – ieders beste score per spel',
    '*!lowscore* – ieders slechtste score per spel 💩',
    '*!grafiek* [naam] [spel] – grafiek van iemands scores (zonder naam: van jou, zonder spel: alle spellen)',
    '*!grafiek iedereen* – iedereen vergeleken, alle spellen (gemiddelde laatste 7 dagen)',
    '*!grafiek iedereen* [spel] – iedereen onder elkaar voor één spel',
    '   bijv. *!grafiek mij maptap* of *!grafiek iedereen krillion*',
    ...(opts.roast ? ['*!roast* [naam/iets] – roast iemand of iets (zonder naam: willekeurig)'] : []),
    '*!help* – dit bericht',
    '',
    `Elke avond om ${time} de dagstand, zondag ook de week.`,
  ].join('\n');
}
