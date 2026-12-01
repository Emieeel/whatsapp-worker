import { describe, expect, it } from 'vitest';
import { ConnectionWatch, makeAlerter } from '../src/alert.js';
import { silentLogger } from './helpers.js';

describe('ConnectionWatch', () => {
  it('alerts once after the delay and once when the connection is back', async () => {
    const sent: string[] = [];
    let connected = true;
    let t = 0;
    const watch = new ConnectionWatch(async (title) => void sent.push(title), 15, () => connected, () => '405 Connection Failure', () => t);
    await watch.tick();
    connected = false;
    for (t = 0; t <= 30 * 60_000; t += 60_000) await watch.tick();
    expect(sent).toEqual(['Scorebot heeft geen verbinding']);
    connected = true;
    await watch.tick();
    await watch.tick();
    expect(sent).toEqual(['Scorebot heeft geen verbinding', 'Scorebot is weer verbonden']);
  });

  it('does not alert for a short hiccup', async () => {
    const sent: string[] = [];
    let connected = false;
    let t = 0;
    const watch = new ConnectionWatch(async (title) => void sent.push(title), 15, () => connected, () => undefined, () => t);
    for (t = 0; t < 10 * 60_000; t += 60_000) await watch.tick();
    connected = true;
    await watch.tick();
    expect(sent).toEqual([]);
  });
});

describe('makeAlerter', () => {
  it('posts to ntfy with the e-mail header, and is off without an address', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    expect(makeAlerter({ ntfyTopic: 't', afterMinutes: 15 }, silentLogger, fake)).toBeNull();
    await makeAlerter({ email: 'a@example.com', ntfyTopic: 'scorebot-x', afterMinutes: 15 }, silentLogger, fake)!('Titel', 'Tekst');
    expect(calls[0]!.url).toBe('https://ntfy.sh/scorebot-x');
    expect(calls[0]!.init.headers).toMatchObject({ Title: 'Titel', Email: 'a@example.com' });
    expect(calls[0]!.init.body).toBe('Tekst');
  });
});
