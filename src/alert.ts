import type { Logger } from 'pino';

export interface AlertConfig {
  /** ntfy.sh topic for push alerts (subscribe to it in the ntfy app). Without it there are no alerts. */
  ntfyTopic?: string;
  /** Alert when the bot has been without a WhatsApp connection this long. */
  afterMinutes: number;
}

export type AlertFn = (title: string, message: string) => Promise<void>;

/** Push notification through ntfy.sh (no account needed; anyone who knows the topic can read it). */
export function makeAlerter(cfg: AlertConfig, log: Logger, fetchImpl: typeof fetch = fetch): AlertFn | null {
  const topic = cfg.ntfyTopic;
  if (!topic) return null;
  return async (title, message) => {
    try {
      const res = await fetchImpl(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
        method: 'POST',
        headers: { Title: title, Tags: 'robot', Priority: 'high' },
        body: message,
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) log.warn({ status: res.status, body: (await res.text()).slice(0, 200) }, 'Alert was not accepted');
      else log.info({ title }, 'Alert sent');
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Could not send alert');
    }
  };
}

/**
 * Watches the connection: one alert after `afterMinutes` offline, one when it is back.
 * Call `tick()` every minute; `now` is injectable for tests.
 */
export class ConnectionWatch {
  private downSince: number | null = null;
  private alerted = false;

  constructor(
    private readonly alert: AlertFn,
    private readonly afterMinutes: number,
    private readonly isConnected: () => boolean,
    private readonly lastProblem: () => string | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  async tick(): Promise<void> {
    if (this.isConnected()) {
      if (this.alerted) {
        await this.alert('Scorebot is weer verbonden', 'De scorebot is weer verbonden met WhatsApp.');
      }
      this.downSince = null;
      this.alerted = false;
      return;
    }
    this.downSince ??= this.now();
    const minutes = Math.floor((this.now() - this.downSince) / 60_000);
    if (!this.alerted && minutes >= this.afterMinutes) {
      this.alerted = true;
      const problem = this.lastProblem();
      await this.alert(
        'Scorebot heeft geen verbinding',
        `De scorebot is al ${minutes} minuten niet verbonden met WhatsApp` +
          `${problem ? ` (laatste fout: ${problem})` : ''}. Scores worden nu niet bijgehouden.`,
      );
    }
  }

  /** The bot was logged out: say so right away (and do not repeat it on the next tick). */
  async loggedOut(): Promise<void> {
    this.alerted = true;
    await this.alert(
      'Scorebot is uitgelogd',
      'WhatsApp heeft de scorebot uitgelogd. Hij moet opnieuw gekoppeld worden met een koppelcode.',
    );
  }
}
