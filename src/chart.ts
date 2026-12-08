// Score charts for !grafiek: hand-written SVG, rendered to PNG with resvg (no browser, no Python).
import fs from 'node:fs';
import type { ScoreRow } from './db.js';
import type { GameParser } from './games/index.js';
import { addDays, daysBetween } from './time.js';

export interface ChartPanel {
  game: GameParser;
  /** First day on this panel's x axis (each game starts at the player's first score in it). */
  from: string;
  /** Score per day in [from, to]; days without a score are missing. */
  points: Map<string, number>;
}

export interface ChartSpec {
  title: string;
  from: string;
  to: string;
  panels: ChartPanel[];
  /** Join points across missed days (true) or break the line there (false). */
  connectGaps: boolean;
}

const WIDTH = 900;
const PANEL_HEIGHT = 280;
const MARGIN = { left: 70, right: 24, top: 46, bottom: 56 };
const TITLE_HEIGHT = 44;

const COLORS = {
  background: '#ffffff',
  text: '#1f2328',
  muted: '#6b7280',
  grid: '#e5e7eb',
  line: '#2563eb',
  average: '#f59e0b',
  best: '#16a34a',
  worst: '#dc2626',
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const monthNames = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const dayLabel = (day: string) => `${Number(day.slice(8))} ${monthNames[Number(day.slice(5, 7)) - 1]}`;

/** Round axis bounds: a few steps that look nice for the data range. */
function niceAxis(min: number, max: number): { lo: number; hi: number; step: number } {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const raw = (max - min) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
}

function panelSvg(panel: ChartPanel, spec: ChartSpec, top: number): string {
  const days = daysBetween(panel.from, spec.to);
  const x0 = MARGIN.left;
  const x1 = WIDTH - MARGIN.right;
  const y0 = top + MARGIN.top;
  const y1 = top + PANEL_HEIGHT - MARGIN.bottom;
  const x = (i: number) => (days.length === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (days.length - 1));

  const scores = [...panel.points.values()];
  const out: string[] = [];
  if (spec.panels.length > 1) {
    out.push(`<text x="${x0}" y="${top + 28}" font-size="20" font-weight="bold" fill="${COLORS.text}">${esc(panel.game.name)}</text>`);
  }

  if (scores.length === 0) {
    out.push(`<text x="${(x0 + x1) / 2}" y="${(y0 + y1) / 2}" font-size="16" text-anchor="middle" fill="${COLORS.muted}">Nog niet gespeeld in deze periode</text>`);
    return out.join('\n');
  }

  const { lo, hi, step } = niceAxis(Math.min(...scores), Math.max(...scores));
  const y = (v: number) => y1 - ((y1 - y0) * (v - lo)) / (hi - lo);

  // Horizontal grid with labels
  for (let v = lo; v <= hi + 1e-9; v += step) {
    out.push(`<line x1="${x0}" y1="${y(v)}" x2="${x1}" y2="${y(v)}" stroke="${COLORS.grid}" stroke-width="1"/>`);
    out.push(`<text x="${x0 - 8}" y="${y(v) + 5}" font-size="13" text-anchor="end" fill="${COLORS.muted}">${Math.round(v)}</text>`);
  }
  // Date labels: about 6 along the axis
  const every = Math.max(1, Math.round(days.length / 6));
  days.forEach((d, i) => {
    if (i % every !== 0 && i !== days.length - 1) return;
    if (i === days.length - 1 && i % every !== 0 && i % every < every / 2) return; // avoid overlapping labels
    out.push(`<text x="${x(i)}" y="${y1 + 22}" font-size="13" text-anchor="middle" fill="${COLORS.muted}">${dayLabel(d)}</text>`);
  });

  // Average
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  out.push(`<line x1="${x0}" y1="${y(avg)}" x2="${x1}" y2="${y(avg)}" stroke="${COLORS.average}" stroke-width="2" stroke-dasharray="7 5"/>`);

  // Line segments: break at missed days unless connectGaps
  const segments: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  days.forEach((d, i) => {
    const v = panel.points.get(d);
    if (v === undefined) {
      if (!spec.connectGaps && current.length > 0) {
        segments.push(current);
        current = [];
      }
      return;
    }
    current.push([x(i), y(v)]);
  });
  if (current.length > 0) segments.push(current);
  for (const seg of segments) {
    if (seg.length < 2) continue;
    out.push(`<polyline points="${seg.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')}" fill="none" stroke="${COLORS.line}" stroke-width="2.5" stroke-linejoin="round"/>`);
  }

  // Points, with best and worst highlighted
  const best = Math.max(...scores);
  const worst = Math.min(...scores);
  days.forEach((d, i) => {
    const v = panel.points.get(d);
    if (v === undefined) return;
    const color = v === best ? COLORS.best : v === worst ? COLORS.worst : COLORS.line;
    out.push(`<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${v === best || v === worst ? 5.5 : 4}" fill="${color}"/>`);
  });
  const bestDay = days.find((d) => panel.points.get(d) === best)!;
  const worstDay = days.find((d) => panel.points.get(d) === worst)!;
  out.push(
    `<text x="${x0}" y="${y1 + 46}" font-size="14" fill="${COLORS.muted}">` +
      `<tspan fill="${COLORS.best}">● beste ${best} (${dayLabel(bestDay)})</tspan>    ` +
      `<tspan fill="${COLORS.worst}">● slechtste ${worst} (${dayLabel(worstDay)})</tspan>    ` +
      `<tspan fill="${COLORS.average}">- - gemiddeld ${Math.round(avg)}</tspan>    ` +
      `${scores.length} van ${days.length} dagen</text>`,
  );
  return out.join('\n');
}

export function chartSvg(spec: ChartSpec): string {
  const height = TITLE_HEIGHT + spec.panels.length * (PANEL_HEIGHT + 16);
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="DejaVu Sans, sans-serif">`,
    `<rect width="100%" height="100%" fill="${COLORS.background}"/>`,
    `<text x="${MARGIN.left}" y="32" font-size="24" font-weight="bold" fill="${COLORS.text}">${esc(spec.title)}</text>`,
    `<text x="${WIDTH - MARGIN.right}" y="32" font-size="15" text-anchor="end" fill="${COLORS.muted}">${dayLabel(spec.panels.reduce((min, p) => (p.from < min ? p.from : min), spec.to))} – ${dayLabel(spec.to)}</text>`,
  ];
  spec.panels.forEach((p, i) => parts.push(panelSvg(p, spec, TITLE_HEIGHT + i * (PANEL_HEIGHT + 16))));
  parts.push('</svg>');
  return parts.join('\n');
}

/** Debian/Ubuntu location of fonts-dejavu-core; resvg does not always find system fonts by itself. */
const FONT_FILES = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'];

export async function renderPng(svg: string): Promise<Buffer> {
  // Loaded lazily: the native renderer costs memory only when a chart is made.
  const { Resvg } = await import('@resvg/resvg-js');
  const fontFiles = FONT_FILES.filter((f) => fs.existsSync(f));
  const resvg = new Resvg(svg, { font: { fontFiles, loadSystemFonts: fontFiles.length === 0, defaultFontFamily: 'DejaVu Sans' } });
  return Buffer.from(resvg.render().asPng());
}

/** Panels for one player's scores in [from, to]; each game's axis starts at their first score in it. */
export function chartPanels(rows: ScoreRow[], playerJid: string, games: readonly GameParser[], from: string, to: string): ChartPanel[] {
  return games.map((game) => {
    const own = rows.filter((r) => r.player_jid === playerJid && r.game === game.id && r.game_day >= from && r.game_day <= to);
    const first = own.reduce((min, r) => (r.game_day < min ? r.game_day : min), to);
    return {
      game,
      from: own.length > 0 ? first : from,
      points: new Map(own.map((r) => [r.game_day, r.score] as const)),
    };
  });
}

/** Start of the chart window: `days` back from `to`, but not before the player's first score. */
export function chartFrom(rows: ScoreRow[], playerJid: string, to: string, days: number): string {
  const first = rows.filter((r) => r.player_jid === playerJid).reduce((min, r) => (r.game_day < min ? r.game_day : min), to);
  const windowStart = addDays(to, -(days - 1));
  return first > windowStart ? first : windowStart;
}
