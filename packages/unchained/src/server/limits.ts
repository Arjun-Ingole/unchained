import { AppError } from "../core/errors.ts";

/** Requests per minute. Each limit allows a full minute's worth at once, then refills steadily. */
const PER_MINUTE = {
  /** Requests from people who aren't signed in yet, per address and route. */
  signIn: 30,
  /** Wrong agent tokens, per address. */
  agentSignIn: 30,
  /** Two-factor attempts and settings, per person. Wrong codes also lock the account for a while. */
  mfa: 10,
  /** API requests, per person. */
  api: 600,
  /** MCP requests, per agent. */
  mcp: 120,
  /** Slow work such as checking the whole audit log, per person. */
  expensive: 10,
};
export type LimitOptions = Partial<typeof PER_MINUTE>;

/** Beyond this many callers, the one not seen for longest is forgotten, so memory stays bounded. */
const MAX_KEYS = 50_000;

export class RateLimited extends AppError {
  constructor(
    readonly retryAfter: number,
    message = `Too many requests. Try again in ${retryAfter} seconds.`,
  ) {
    super("rate_limited", message);
  }
}

/**
 * Counts requests in this process only. With several processes, each allows the full amount, so
 * set a shared limit in your proxy if you need an exact one.
 */
export class Limiter {
  private buckets = new Map<string, { left: number; at: number }>();

  constructor(
    private perMinute: number,
    private now: () => number = () => performance.now(),
  ) {
    if (!(perMinute >= 1)) throw new Error("Rate limits must be at least 1 per minute.");
  }

  private left(key: string, at: number): number {
    const last = this.buckets.get(key);
    if (!last) return this.perMinute;
    return Math.min(this.perMinute, last.left + ((at - last.at) * this.perMinute) / 60_000);
  }

  private refuse(left: number): never {
    throw new RateLimited(Math.ceil(((1 - left) * 60) / this.perMinute));
  }

  /** Counts one request, or throws if this key has used up its allowance. */
  take(key: string): void {
    const at = this.now();
    const left = this.left(key, at);
    const allowed = left >= 1;
    // Re-inserting keeps the map ordered by last use.
    this.buckets.delete(key);
    this.buckets.set(key, { left: allowed ? left - 1 : left, at });
    if (this.buckets.size > MAX_KEYS) {
      this.buckets.delete(this.buckets.keys().next().value as string);
    }
    if (!allowed) this.refuse(left);
  }
}

export type Limits = Record<keyof typeof PER_MINUTE, Limiter>;
export function createLimits(options: LimitOptions = {}): Limits {
  const perMinute = { ...PER_MINUTE, ...options };
  return {
    signIn: new Limiter(perMinute.signIn),
    agentSignIn: new Limiter(perMinute.agentSignIn),
    mfa: new Limiter(perMinute.mfa),
    api: new Limiter(perMinute.api),
    mcp: new Limiter(perMinute.mcp),
    expensive: new Limiter(perMinute.expensive),
  };
}

/**
 * The caller's address. X-Forwarded-For can be written by anyone, so it only counts when
 * `trustedProxies` says how many of our own proxies added to it. Each adds one entry on the right.
 */
export function clientAddress(req: Request, socket: string, trustedProxies: number): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",") ?? [];
  const address = (trustedProxies > 0 && forwarded.at(-trustedProxies)?.trim()) || socket;
  // One IPv6 customer usually controls a whole /64, so count it as one caller.
  if (!address.includes(":") || address.includes(".")) return address;
  const [head = "", tail] = address.split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail?.split(":").filter(Boolean) ?? [];
  const gap = Array(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...gap, ...right].slice(0, 4).join(":");
}
