import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { z } from "zod";
import { AppError } from "../core/errors.ts";

/*
 * Programs that identify themselves with a web address, as described in "OAuth Client ID Metadata
 * Document" (draft-ietf-oauth-client-id-metadata-document), the method MCP prefers. We fetch that
 * address, so everything here is about not being tricked into fetching something internal.
 */

export interface ClientMetadata {
  name: string;
  redirectUris: string[];
}
export interface Fetched {
  status: number;
  body: string;
  /** The Cache-Control header. */
  cacheControl: string;
}
export type FetchPublic = (url: URL) => Promise<Fetched>;

const MAX_BYTES = 5 * 1024;
const TIMEOUT = 5_000;
const MIN_CACHE = 5 * 60;
const MAX_CACHE = 24 * 3600;
const MAX_CACHED = 200;

const Document = z.object({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(200),
  redirect_uris: z.array(z.string().max(2000)).min(1).max(20),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
});

const reserved = new BlockList();
for (const range of [
  ...["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12"],
  ...["192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15"],
  ...["198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4"],
  // Inside the public IPv6 range. Everything outside that range is refused below.
  ...["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"],
]) {
  const [net = "", bits] = range.split("/");
  reserved.addSubnet(net, Number(bits), net.includes(":") ? "ipv6" : "ipv4");
}

/** False for addresses that belong to this machine, a private network or a special purpose. */
export function isPublic(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !reserved.check(address, "ipv4");
  return version === 6 && /^[23][0-9a-f]{3}:/i.test(address) && !reserved.check(address, "ipv6");
}

/** Whether a client ID has the form of a metadata address. Compared as written, never cleaned up. */
export function isMetadataUrl(id: string): boolean {
  if (!id.startsWith("https://") || id.length > 500 || !URL.canParse(id)) return false;
  const url = new URL(id);
  // Anything the parser had to change, such as dot segments, would be a second spelling.
  const exact = url.href === id && !url.username && !url.password && !id.includes("#");
  const host = url.hostname;
  return exact && url.pathname !== "/" && !host.startsWith("[") && !isIP(host);
}

/** Fetches over HTTPS from a public address only. Redirects aren't followed. */
const fetchPublic: FetchPublic = async (url) => {
  const addresses = await lookup(url.hostname, { all: true });
  const [address] = addresses;
  if (!address || !addresses.every((a) => isPublic(a.address))) throw new Error("not public");
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT),
        // Connects to the address checked above. Looking it up again could give a different one.
        lookup: (_host, options, done) => {
          if (options.all) done(null, [address]);
          else done(null, address.address, address.family);
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) req.destroy(new Error("too large"));
          else chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            cacheControl: String(res.headers["cache-control"] ?? ""),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
};

const refused = (why: string) =>
  new AppError("invalid", `This program can't be connected: ${why}.`);

/** Loads and checks what a program says about itself. Only good answers are remembered. */
export class ClientMetadataLoader {
  private cache = new Map<string, { data: ClientMetadata; until: number }>();

  constructor(private fetchDocument: FetchPublic = fetchPublic) {}

  async load(id: string): Promise<ClientMetadata> {
    const known = this.cache.get(id);
    if (known && known.until > Date.now()) return known.data;
    const res = await this.fetchDocument(new URL(id)).catch(() => {
      throw refused("its address couldn't be loaded");
    });
    if (res.status !== 200) throw refused("its address couldn't be loaded");
    const data = parse(id, res.body);
    const age = Number(/max-age=(\d+)/.exec(res.cacheControl)?.[1] ?? 3600);
    const seconds = Math.min(MAX_CACHE, Math.max(MIN_CACHE, age));
    const oldest = this.cache.keys().next().value;
    if (this.cache.size >= MAX_CACHED && oldest) this.cache.delete(oldest);
    if (!/no-store/.test(res.cacheControl)) {
      this.cache.set(id, { data, until: Date.now() + seconds * 1000 });
    }
    return data;
  }
}

function parse(id: string, body: string): ClientMetadata {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw refused("its description isn't valid");
  }
  const parsed = Document.safeParse(json);
  if (!parsed.success) throw refused("its description isn't complete");
  const d = parsed.data;
  if (d.client_id !== id) throw refused("its description belongs to another address");
  if (d.grant_types && !d.grant_types.includes("authorization_code")) {
    throw refused("it doesn't support this way of connecting");
  }
  if (d.response_types && !d.response_types.includes("code")) {
    throw refused("it doesn't support this way of connecting");
  }
  const methods = d.token_endpoint_auth_methods_supported ?? [
    d.token_endpoint_auth_method ?? "none",
  ];
  if (!methods.includes("none")) throw refused("it needs a kind of sign-in we don't support");
  return { name: d.client_name, redirectUris: d.redirect_uris };
}
