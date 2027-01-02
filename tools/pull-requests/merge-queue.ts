// Pull requests take turns to be merged, so that main can't change under one while its tests run. tools/pull-requests/pr.ts
// uses this. Whoever merges works on a machine of its own, and GitHub is all they share, so the queue is there:
// each PR that waits has a comment on one issue, its ticket, and the oldest ticket's turn it is.
//
// GitHub numbers comments in the order they were made. A ticket is edited every minute for as long as its PR waits;
// one that isn't belongs to a command that was stopped, and loses its place. The times compared are
// all GitHub's, as clocks differ.

import { byUs } from './stamp.ts';

/** The issue "Merge queue". */
export const QUEUE = 'issues/292/comments';
/** How often a ticket is renewed, and how long one that isn't keeps its place. */
export const RENEW_SECONDS = 60,
  LOST_AFTER_SECONDS = 240;

/** A comment on the queue's issue. */
export interface Ticket {
  id: number;
  body: string;
  updated_at: string;
  author_association: string;
}

const WAITS = 'is waiting for its turn to be merged, or is being merged.';

/** What a PR's ticket says. The time makes each edit a change, or GitHub would ignore it. */
export const ticketText = (pr: number): string => `PR #${pr} ${WAITS} (Still so at ${new Date().toISOString()}.)`;

/** The PR a ticket is for, or undefined if the comment is something else. */
export function ticketFor(t: Ticket): number | undefined {
  const pr = /^PR #(\d+) /.exec(t.body);
  return pr && byUs(t) && t.body.startsWith(WAITS, pr[0].length) ? Number(pr[1]) : undefined;
}

/** The tickets among these comments, oldest first: those that keep their place, and those that have lost it by the time the newest was renewed. */
export function sorted(comments: Ticket[]): { waiting: Ticket[]; lost: Ticket[] } {
  const ours = comments.filter((t) => ticketFor(t) !== undefined).sort((a, b) => a.id - b.id);
  const now = Math.max(...ours.map((t) => Date.parse(t.updated_at)));
  const isLost = (t: Ticket) => now - Date.parse(t.updated_at) > LOST_AFTER_SECONDS * 1000;
  return { waiting: ours.filter((t) => !isLost(t)), lost: ours.filter(isLost) };
}

/** Sends a request to GitHub's API for this repository, and returns the answer. */
export type Ask = <T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  fields?: Record<string, string>,
) => Promise<T>;

/** A PR's place in the queue. */
export class Place {
  private readonly ask: Ask;
  private readonly pr: number;
  private ticket: number | undefined;
  /** When it was last renewed, by this computer's clock. */
  private renewed = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(ask: Ask, pr: number) {
    this.ask = ask;
    this.pr = pr;
  }

  /** Takes up the place this PR still has from a command that was stopped, if it has one. */
  async resume(): Promise<void> {
    const mine = sorted(await this.comments()).waiting.find((t) => ticketFor(t) === this.pr);
    if (!mine) return;
    this.ticket = mine.id;
    this.renewed = Date.now();
    await this.renew();
    this.keep();
  }

  /** Joins the queue at its end, unless this PR has a place. */
  async join(): Promise<void> {
    if (this.ticket === undefined) await this.resume();
    if (this.ticket !== undefined) return;
    this.ticket = (await this.ask<Ticket>('POST', QUEUE, { body: ticketText(this.pr) })).id;
    this.renewed = Date.now();
    this.keep();
  }

  /** The PRs whose turn comes before this one's, or undefined while that can't be said. It has to be asked again just before a merge, as a ticket can lose its place. */
  async ahead(): Promise<number[] | undefined> {
    if (this.ticket === undefined) await this.join();
    const { waiting, lost } = sorted(await this.comments());
    // Whoever is waiting tidies up.
    for (const t of lost) await this.ask('DELETE', `issues/comments/${t.id}`).catch(() => {});
    if (lost.some((t) => t.id === this.ticket)) this.ticket = undefined;
    const mine = waiting.find((t) => t.id === this.ticket);
    if (!mine) {
      await this.renew(); // finds out whether the ticket is gone, or only not listed yet
      return undefined;
    }
    // (A request that GitHub took without answering can have left this PR two tickets.)
    return waiting.filter((t) => t.id < mine.id && ticketFor(t) !== this.pr).map((t) => ticketFor(t)!);
  }

  /** Leaves the queue, so that the next PR has its turn. A ticket that can't be deleted loses its place soon. */
  async leave(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.ticket === undefined) return;
    this.ticket = undefined;
    const mine = (await this.comments().catch(() => [])).filter((t) => ticketFor(t) === this.pr);
    for (const t of mine) await this.ask('DELETE', `issues/comments/${t.id}`).catch(() => {});
  }

  private async comments(): Promise<Ticket[]> {
    const all: Ticket[] = [];
    for (let page = 1; ; page++) {
      const some = await this.ask<Ticket[]>('GET', `${QUEUE}?per_page=100&page=${page}`);
      all.push(...some);
      if (some.length < 100) return all;
    }
  }

  private keep(): void {
    this.timer ??= setInterval(() => void this.renew(), RENEW_SECONDS * 1000).unref();
  }

  /** Shows that somebody still waits with this ticket. If it is gone, or is too old, there is none until the next `join`. */
  private async renew(): Promise<void> {
    const ticket = this.ticket;
    if (ticket === undefined) return;
    if (Date.now() - this.renewed > LOST_AFTER_SECONDS * 1000) {
      // this computer slept, and others may have had their turn
      this.ticket = undefined;
      await this.ask('DELETE', `issues/comments/${ticket}`).catch(() => {});
      return;
    }
    try {
      await this.ask<Ticket>('PATCH', `issues/comments/${ticket}`, { body: ticketText(this.pr) });
      this.renewed = Date.now();
    } catch (e) {
      if (String(e).includes('HTTP 404') && this.ticket === ticket) this.ticket = undefined; // (else GitHub didn't answer: the next time will do)
    }
  }
}
