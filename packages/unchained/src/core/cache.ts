interface Entry {
  value: Promise<unknown>;
  expires: number;
}

/** Keeps results for a short time. Callers that ask at once share one piece of work. */
export class ShortCache {
  private entries = new Map<string, Entry>();

  constructor(
    private ttl: number,
    private max: number,
  ) {}

  get<T>(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const found = this.entries.get(key);
    if (found && found.expires > now) return found.value as Promise<T>;
    const entry: Entry = { value: load(), expires: now + this.ttl };
    // Deleting first moves the key to the end, so the oldest entry is always the first one.
    this.entries.delete(key);
    this.entries.set(key, entry);
    for (const [old, e] of this.entries) {
      if (this.entries.size <= this.max && e.expires > now) break;
      this.entries.delete(old);
    }
    entry.value.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    return entry.value as Promise<T>;
  }
}
