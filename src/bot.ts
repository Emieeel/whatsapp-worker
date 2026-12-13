import type { Logger } from 'pino';
import { makeAsk, Pseudonyms, type AskFn } from './ai.js';
import { chartFrom, chartPanels, chartSvg, compareChartSvg, compareSeries, gameStart, renderPng } from './chart.js';
import { helpText, parseCommand, type Command } from './commands.js';
import { normalizeIdForAlias, type AppConfig } from './config.js';
import type { Store } from './db.js';
import { GAMES } from './games/index.js';
import { generateJoke } from './joke.js';
import {
  buildDaily,
  buildHighscores,
  buildOverview,
  buildWeekly,
  formatDaily,
  formatHighscores,
  formatOverview,
  formatWeekly,
  type DailyStandings,
} from './leaderboard.js';
import { makeNameLookup } from './names.js';
import {
  buildBotPrompt,
  buildOtherPrompt,
  findPlayers,
  buildRoastPrompt,
  generateBotRoast,
  generateOtherRoast,
  generateRoast,
  resolveRoastTarget,
  ROAST_DAYS,
  type BotFacts,
  type Candidate,
  type RoastResult,
  type ChatContext,
  type RoastTarget,
} from './roast.js';
import { ingestMessage, type IncomingMessage } from './scores.js';
import { addDays, dayKey, formatDayMonth, isSunday, minutesOfDay, weekStart } from './time.js';

/** What the bot needs from the chat transport. Implemented by WhatsAppClient (and fakes in tests). */
export interface Messenger {
  send(text: string): Promise<void>;
  /** Send a PNG with a caption. */
  sendImage(png: Buffer, caption: string): Promise<void>;
  /** All known ids (LID and phone JID) of current group members, or null if unknown. */
  memberIds(): Promise<Set<string> | null>;
}

export interface BotDeps {
  now?: () => Date;
  random?: () => number;
  /** Claude client; defaults to one built from the config (null without an API key). */
  ask?: AskFn | null;
}

/** Commands older than this are from a backlog (e.g. after a restart) and are not answered. */
const COMMAND_MAX_AGE_S = 120;
/** Minimum time between two answers to the same command. */
const COMMAND_COOLDOWN_MS = 30_000;
/** !roast is the fun one: a shorter cooldown, so a quick second request is not silently dropped. */
const ROAST_COOLDOWN_MS = 10_000;
const CHART_COOLDOWN_MS = 15_000;
/** A chart shows at most this many days. */
const CHART_DAYS = 90;
/** Earlier roasts per target that are shown to the model, so it does not repeat itself. */
const ROAST_MEMORY = 3;
/** Chat sent along with one roast, in characters (about 1000 tokens). */
const MAX_CHAT_CHARS = 3500;
/** Number of calendar weeks in the !weken overview. */
const OVERVIEW_WEEKS = 6;

export class ScoreBot {
  /** Cooldown per request (command + argument), so different requests are not blocked by each other. */
  private readonly lastAnswered = new Map<string, number>();
  /** Per roast target: recent roasts (with tokens) and the last running joke used. Lost on restart. */
  private readonly roastMemory = new Map<string, { recent: string[]; lastNote?: string }>();
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly ask: AskFn | null;

  constructor(
    private readonly cfg: AppConfig,
    private readonly store: Store,
    private readonly messenger: Messenger,
    private readonly log: Logger,
    deps: BotDeps = {},
  ) {
    this.now = deps.now ?? (() => new Date());
    this.random = deps.random ?? Math.random;
    this.ask = deps.ask !== undefined ? deps.ask : makeAsk(cfg.ai, log);
  }

  get roastAvailable(): boolean {
    return this.cfg.ai.roast && this.ask !== null;
  }

  today(): string {
    return dayKey(this.now(), this.cfg.timezone);
  }

  /** Other group messages: kept for a few days as roast material, when chat context is on. */
  handleChatMessage(msg: IncomingMessage): void {
    const days = this.cfg.chatContextDays;
    if (days <= 0) return;
    const keepSince = Math.floor(this.now().getTime() / 1000) - days * 86_400;
    this.store.addChat(
      { id: msg.id, ts: msg.timestamp, player_jid: msg.playerJid, name: msg.pushName?.trim() || '?', text: msg.text },
      keepSince,
    );
  }

  /**
   * Chat for one roast: the target's own messages, messages that mention them, and the latest
   * messages of the group, at most `MAX_CHAT_CHARS` together (newest kept).
   */
  private roastChat(candidates: Candidate[], target?: Candidate): ChatContext | undefined {
    const days = this.cfg.chatContextDays;
    if (days <= 0) return undefined;
    const all = this.store.chatSince(Math.floor(this.now().getTime() / 1000) - days * 86_400);
    if (all.length === 0) return undefined;
    const names = target
      ? [target.name, ...(target.altNames ?? [])].map((n) => n.split(/\s+/)[0]!.toLocaleLowerCase('nl')).filter((n) => n.length >= 3)
      : [];
    const own = target ? all.filter((m) => m.player_jid === target.jid).slice(-15) : [];
    const about = names.length ? all.filter((m) => names.some((n) => m.text.toLocaleLowerCase('nl').includes(n))).slice(-10) : [];
    const latest = all.slice(-20);
    const chosen = [...new Map([...own, ...about, ...latest].map((m) => [m.id, m])).values()].sort((a, b) => a.ts - b.ts);
    const lines: ChatContext['lines'] = [];
    let chars = 0;
    for (const m of chosen.reverse()) {
      chars += m.text.length + 20;
      if (chars > MAX_CHAT_CHARS) break;
      lines.unshift({ jid: m.player_jid, name: candidates.find((c) => c.jid === m.player_jid)?.name ?? m.name, text: m.text, ts: m.ts });
    }
    return { lines, players: candidates };
  }

  /** Entry point for every message from the target group. */
  async handleGroupMessage(msg: IncomingMessage): Promise<void> {
    const parsed = parseCommand(msg.text);
    if (parsed) {
      await this.handleCommand(parsed.command, parsed.arg, msg);
      return;
    }

    for (const r of ingestMessage(this.store, msg, this.cfg.timezone)) {
      const level = r.outcome === 'inserted' || r.outcome === 'replaced' ? 'info' : 'debug';
      this.log[level](
        { game: r.game, score: r.score, day: r.day, player: msg.pushName, outcome: r.outcome, reason: r.reason },
        r.outcome === 'stale' ? 'Ignored old result' : 'Score received',
      );
    }
  }

  private async handleCommand(command: Command, arg: string | undefined, msg: IncomingMessage): Promise<void> {
    const ageS = this.now().getTime() / 1000 - msg.timestamp;
    if (ageS > COMMAND_MAX_AGE_S) {
      this.log.debug({ command, ageS }, 'Ignoring old command');
      return;
    }
    if (command === 'roast' && !this.roastAvailable) {
      this.log.info('Ignoring !roast: set ANTHROPIC_API_KEY (and keep ENABLE_ROAST on) to use it');
      return;
    }
    const cooldownKey = `${command} ${(arg ?? '').trim().toLocaleLowerCase('nl')}`;
    const last = this.lastAnswered.get(cooldownKey) ?? 0;
    const cooldown = command === 'roast' ? ROAST_COOLDOWN_MS : command === 'chart' ? CHART_COOLDOWN_MS : COMMAND_COOLDOWN_MS;
    if (this.now().getTime() - last < cooldown) {
      this.log.debug({ command }, 'Command on cooldown');
      return;
    }
    this.lastAnswered.set(cooldownKey, this.now().getTime());
    this.log.info({ command }, 'Answering command');

    const day = this.today();
    let text: string | null;
    if (command === 'stand') text = formatDaily(await this.daily(day), { final: false });
    else if (command === 'week') text = formatWeekly(this.weekly(day), { final: false });
    else if (command === 'overview') text = formatOverview(this.overview(day));
    else if (command === 'highscore') text = formatHighscores(this.highscores());
    else if (command === 'lowscore') text = formatHighscores(this.highscores(true), true);
    else if (command === 'chart') {
      const chart = await this.chart(arg, { jid: msg.playerJid, pushName: msg.pushName });
      text = null;
      if ('error' in chart) text = chart.error;
      else {
        try {
          await this.messenger.sendImage(chart.png, chart.caption);
        } catch (err) {
          this.log.error({ err: (err as Error).message }, 'Failed to send chart');
        }
      }
    } else if (command === 'roast') {
      text = await this.roast(arg, { requester: { jid: msg.playerJid, pushName: msg.pushName, phoneJid: msg.phoneJid } });
    }
    else text = helpText(this.cfg.leaderboardTime, { roast: this.roastAvailable });
    if (text) await this.safeSend(text);
  }

  async daily(day: string): Promise<DailyStandings> {
    const rows = this.store.scoresForDay(day);
    return buildDaily(rows, day, this.nameLookup(), await this.expectedPlayers(day));
  }

  weekly(day: string) {
    const from = weekStart(day);
    return buildWeekly(this.store.scoresBetween(from, day), from, day, this.nameLookup());
  }

  /**
   * `!grafiek [name] [game]`: a PNG of one player's scores (default: the requester; all games
   * unless one is named). Returns the image, or a short error text to send instead.
   */
  async chart(
    query: string | undefined,
    requester?: { jid: string; pushName?: string },
  ): Promise<{ png: Buffer; caption: string } | { error: string }> {
    const nameOf = this.nameLookup();
    const words = (query ?? '').trim().split(/\s+/).filter(Boolean);
    const gameWord = (w: string) => {
      const q = w.toLocaleLowerCase('nl');
      return q.length >= 3 ? GAMES.find((g) => g.id.startsWith(q) || g.name.toLocaleLowerCase('nl').startsWith(q)) : undefined;
    };
    const games = words.map(gameWord).filter((g): g is (typeof GAMES)[number] => g !== undefined);
    const who = words.filter((w) => !gameWord(w)).join(' ');

    const candidates: Candidate[] = this.store.players().map((p) => ({
      jid: p.jid,
      name: nameOf(p.jid),
      phoneJid: p.phone_jid ?? undefined,
      altNames: [p.name],
    }));
    if (['iedereen', 'allen', 'alle', 'iedereens', 'groep'].includes(who.toLocaleLowerCase('nl'))) {
      return this.groupChart(games, candidates);
    }
    let player: Candidate | undefined;
    if (!who || ['mij', 'me', 'ik'].includes(who.toLocaleLowerCase('nl'))) {
      if (requester) player = candidates.find((c) => c.jid === requester.jid) ?? { jid: requester.jid, name: nameOf(requester.jid, requester.pushName) };
    } else {
      const matches = findPlayers(who, candidates);
      if (matches.length > 1) return { error: `🤔 Wie bedoel je: ${matches.map((m) => m.name).join(' of ')}?` };
      player = matches[0];
      if (!player) return { error: `🤔 Wie is ${who.slice(0, 30)}?` };
    }
    if (!player) return { error: '🤔 Voor wie?' };

    const to = this.today();
    const rows = this.store.scoresBetween('0000-01-01', to);
    const from = chartFrom(rows, player.jid, to, CHART_DAYS);
    const played = (g: (typeof GAMES)[number]) => rows.some((r) => r.player_jid === player!.jid && r.game === g.id && r.game_day >= from);
    const shown = (games.length > 0 ? games : GAMES).filter(played);
    if (shown.length === 0) return { error: `📉 ${player.name} heeft nog geen scores${games.length ? ` voor ${games.map((g) => g.name).join(' en ')}` : ''}.` };

    const title = `${player.name} · ${shown.length === 1 ? shown[0]!.name : 'alle spellen'}`;
    const png = await renderPng(chartSvg({ title, from, to, panels: chartPanels(rows, player.jid, shown, from, to), connectGaps: true }));
    return { png, caption: `📈 ${title}` };
  }

  /**
   * `!grafiek iedereen`: every game, one line per player (7-day average).
   * `!grafiek iedereen <game>`: one panel per player, same axes, raw scores.
   */
  private async groupChart(
    games: Array<(typeof GAMES)[number]>,
    candidates: Candidate[],
  ): Promise<{ png: Buffer; caption: string } | { error: string }> {
    const to = this.today();
    const windowStart = addDays(to, -(CHART_DAYS - 1));
    const rows = this.store.scoresBetween(windowStart, to);
    // Everyone keeps the same colour in every chart: in order of their first score, then name.
    const first = new Map<string, string>();
    for (const r of this.store.scoresBetween('0000-01-01', to)) {
      const cur = first.get(r.player_jid);
      if (!cur || r.game_day < cur) first.set(r.player_jid, r.game_day);
    }
    const players = [...candidates].sort(
      (a, b) => (first.get(a.jid) ?? '9999').localeCompare(first.get(b.jid) ?? '9999') || a.name.localeCompare(b.name, 'nl'),
    );
    const played = (g: (typeof GAMES)[number]) => rows.some((r) => r.game === g.id);
    const shown = (games.length > 0 ? games : GAMES).filter(played);
    if (shown.length === 0) return { error: '📉 Nog geen scores in deze periode.' };

    if (games.length === 1) {
      const game = shown[0]!;
      const from = gameStart(rows, game, windowStart, to);
      const active = players
        .map((p, i) => ({ p, i }))
        .filter(({ p }) => rows.some((r) => r.game === game.id && r.player_jid === p.jid));
      const scores = rows.filter((r) => r.game === game.id).map((r) => r.score);
      const svg = compareChartSvg({
        title: `Iedereen · ${game.name}`,
        to,
        yRange: { min: Math.min(...scores), max: Math.max(...scores) },
        panels: active.map(({ p, i }) => ({
          game,
          from,
          label: p.name,
          colorIndex: i,
          showAverage: true,
          series: compareSeries(rows, game, [p], from, to),
        })),
      });
      return { png: await renderPng(svg), caption: `📈 Iedereen · ${game.name}` };
    }

    const svg = compareChartSvg({
      title: `Iedereen · ${shown.length === 1 ? shown[0]!.name : 'alle spellen'}`,
      subtitle: 'gemiddelde laatste 7 dagen',
      to,
      panels: shown.map((game) => {
        const from = gameStart(rows, game, windowStart, to);
        return { game, from, series: compareSeries(rows, game, players, from, to, 7) };
      }),
    });
    return { png: await renderPng(svg), caption: '📈 Iedereen · alle spellen (*gemiddelde laatste 7 dagen*)' };
  }

  highscores(lowest = false) {
    return buildHighscores(this.store.scoresBetween('0000-01-01', '9999-12-31'), this.nameLookup(), lowest);
  }

  overview(day: string) {
    const from = addDays(weekStart(day), -7 * (OVERVIEW_WEEKS - 1));
    return buildOverview(this.store.scoresBetween(from, day), day, OVERVIEW_WEEKS, this.nameLookup());
  }

  /**
   * `!roast [query]`: a player (name, mention, "mij", or a topic like "Jans geheugen"), the bot
   * itself ("jezelf"), or anyone/anything else; a random active player without a query.
   * Returns the message to send, or null when there is nothing to say.
   */
  async roast(
    query?: string,
    opts: {
      requester?: { jid: string; pushName?: string; phoneJid?: string };
      showPrompt?: (prompt: string) => void;
    } = {},
  ): Promise<string | null> {
    const day = this.today();
    const nameOf = this.nameLookup();
    const candidates: Candidate[] = this.store.players().map((p) => ({
      jid: p.jid,
      name: nameOf(p.jid),
      phoneJid: p.phone_jid ?? undefined,
      altNames: [p.name],
    }));
    const r = opts.requester;
    const requester = r
      ? (candidates.find((c) => c.jid === r.jid) ?? { jid: r.jid, name: nameOf(r.jid, r.pushName), phoneJid: r.phoneJid })
      : undefined;

    let target: RoastTarget;
    if (query) {
      const resolved = resolveRoastTarget(query, candidates, requester);
      if ('ambiguous' in resolved) return `🤔 Wie bedoel je: ${resolved.ambiguous.map((m) => m.name).join(' of ')}?`;
      target = resolved;
    } else {
      const active = (await this.expectedPlayers(day)).sort();
      const jid = active[Math.floor(this.random() * active.length)];
      if (!jid) return null;
      target = { kind: 'player', player: candidates.find((c) => c.jid === jid) ?? { jid, name: nameOf(jid) } };
    }

    const key =
      target.kind === 'player' ? target.player.jid : target.kind === 'bot' ? 'bot' : `other:${target.text.toLocaleLowerCase('nl')}`;
    const memory = this.roastMemory.get(key) ?? { recent: [] };
    let result: RoastResult | null;
    let usedNote: string | undefined;

    if (target.kind === 'player') {
      const player = target.player;
      const rows = this.store.scoresBetween(addDays(day, -(ROAST_DAYS - 1)), day);
      usedNote = this.pickNote(this.notesFor(player), memory.lastNote);
      const ctx = {
        today: day,
        timeZone: this.cfg.timezone,
        notes: usedNote ? [usedNote] : [],
        topic: target.topic,
        recent: memory.recent,
        allTime: this.store.scoresBetween('0000-01-01', '9999-12-31'),
        chat: this.roastChat(candidates, player),
      };
      opts.showPrompt?.(buildRoastPrompt(rows, player, new Pseudonyms(), ctx));
      if (!this.ask) return null;
      result = await generateRoast(rows, player, this.ask, ctx);
    } else if (target.kind === 'bot') {
      const facts = this.botFacts();
      const notes = this.cfg.roastNotes.get('bot') ?? [];
      const chat = this.roastChat(candidates);
      opts.showPrompt?.(buildBotPrompt(facts, notes, memory.recent, chat));
      if (!this.ask) return null;
      result = await generateBotRoast(facts, this.ask, notes, memory.recent, chat);
    } else {
      const chat = this.roastChat(candidates);
      opts.showPrompt?.(buildOtherPrompt(target.text, requester, target.mentioned, new Pseudonyms(), memory.recent, chat));
      if (!this.ask) return null;
      result = await generateOtherRoast(target.text, requester, target.mentioned, this.ask, memory.recent, chat);
    }
    if (!result) return null;

    this.roastMemory.set(key, {
      recent: [...memory.recent, result.tokens].slice(-ROAST_MEMORY),
      lastNote: usedNote ?? memory.lastNote,
    });
    this.log.info({ target: target.kind === 'player' ? target.player.name : target.kind }, 'Roast generated');
    return `🔥 ${result.text}`;
  }

  private notesFor(player: Candidate): string[] {
    const phone = player.phoneJid ?? this.store.players().find((p) => p.jid === player.jid)?.phone_jid ?? undefined;
    return (
      this.cfg.roastNotes.get(normalizeIdForAlias(player.jid)) ??
      (phone ? this.cfg.roastNotes.get(normalizeIdForAlias(phone)) : undefined) ??
      []
    );
  }

  /** Running jokes are seasoning: only half of the roasts get one, and never the same twice in a row. */
  private pickNote(notes: string[], last?: string): string | undefined {
    if (notes.length === 0 || this.random() >= 0.5) return undefined;
    const options = notes.length > 1 ? notes.filter((n) => n !== last) : notes;
    return options[Math.floor(this.random() * options.length)];
  }

  private botFacts(): BotFacts {
    const rows = this.store.scoresBetween('0000-01-01', '9999-12-31');
    const since = rows.reduce((min, r) => (r.game_day < min ? r.game_day : min), this.today());
    return {
      scores: rows.length,
      players: new Set(rows.map((r) => r.player_jid)).size,
      since: formatDayMonth(since),
      games: [...new Set(rows.map((r) => r.game))].map((id) => GAMES.find((g) => g.id === id)?.name ?? id),
    };
  }

  /** The 22:00 post: daily standings, plus the weekly summary on Sundays. Idempotent per day. */
  async postScheduled(day = this.today()): Promise<void> {
    if (!this.store.wasPosted('daily', day)) {
      const standings = await this.daily(day);
      if (standings.scoreCount === 0) {
        this.log.info({ day }, 'No scores today; skipping daily leaderboard');
      } else {
        const joke = this.cfg.ai.dailyJoke && this.ask ? await generateJoke(standings, this.ask) : null;
        if (await this.safeSend(formatDaily(standings, { final: true, joke: joke ?? undefined }))) {
          this.markPosted('daily', day);
        }
      }
    }

    if (isSunday(day) && !this.store.wasPosted('weekly', day)) {
      const summary = this.weekly(day);
      if (summary.games.length === 0) {
        this.log.info({ day }, 'No scores this week; skipping weekly summary');
      } else if (await this.safeSend(formatWeekly(summary, { final: true }))) {
        this.markPosted('weekly', day);
      }
    }
  }

  /** After a restart: if today's post time has passed and nothing was posted yet, post now. */
  async catchUp(): Promise<void> {
    const { hour, minute } = this.cfg.leaderboardTime;
    if (minutesOfDay(this.now(), this.cfg.timezone) >= hour * 60 + minute) {
      this.log.info('Post time already passed today; checking for a missed leaderboard');
      await this.postScheduled();
    }
  }

  private markPosted(kind: string, day: string): void {
    // A dry run must not stop the real bot from posting later.
    if (!this.cfg.dryRun) this.store.markPosted(kind, day);
  }

  private async safeSend(text: string): Promise<boolean> {
    try {
      await this.messenger.send(text);
      return true;
    } catch (err) {
      this.log.error({ err: (err as Error).message }, 'Failed to send message');
      return false;
    }
  }

  private nameLookup() {
    return makeNameLookup(this.cfg.aliases, this.store.players());
  }

  /** Players active in the last N days who are still in the group. */
  private async expectedPlayers(day: string): Promise<string[]> {
    const active = this.store.activePlayersSince(addDays(day, -this.cfg.activePlayerDays));
    const members = await this.messenger.memberIds().catch(() => null);
    if (!members) return active;
    const phoneOf = new Map(this.store.players().map((p) => [p.jid, p.phone_jid]));
    return active.filter((jid) => {
      const phone = phoneOf.get(jid);
      return members.has(jid) || (phone ? members.has(phone) : false);
    });
  }
}
