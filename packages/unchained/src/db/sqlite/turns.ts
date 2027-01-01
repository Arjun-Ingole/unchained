import { DatabaseError } from "../errors.ts";

/** Hands out connections, one user at a time each. Whoever has to wait too long gets an error. */
export class Turns<T> {
  private waiting: ((item: T) => void)[] = [];
  private free: T[];

  constructor(
    private items: T[],
    private limit = 10_000,
  ) {
    this.free = [...items];
  }

  /** Waits until nobody uses any of them, and keeps them all. */
  async end(close: (item: T) => void): Promise<void> {
    for (const item of await Promise.all(this.items.map(() => this.next()))) close(item);
  }

  async use<R>(work: (item: T) => Promise<R>): Promise<R> {
    const item = await this.next();
    try {
      return await work(item);
    } finally {
      const next = this.waiting.shift();
      if (next) next(item);
      else this.free.push(item);
    }
  }

  private async next(): Promise<T> {
    return this.free.pop() ?? this.queue();
  }

  private queue(): Promise<T> {
    return new Promise((resolve, reject) => {
      const got = (item: T) => {
        clearTimeout(timer);
        resolve(item);
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(got), 1);
        reject(new DatabaseError("timeout", "wait", "Another change took too long."));
      }, this.limit);
      this.waiting.push(got);
    });
  }
}
