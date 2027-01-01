import { describe, expect, test } from "bun:test";
import { encode } from "uqr";
import { hoursText } from "../src/ui/features/access/duration.ts";
import { describeDevice } from "../src/ui/features/account/device.ts";
import { qrPath } from "../src/ui/features/account/qr-code.tsx";
import { returnAddress, signInProblem } from "../src/ui/features/session/return-address.ts";

describe("coming back from sign-in", () => {
  test("keeps the exact address, so a link or an agent's consent page survives it", () => {
    const search = "?client_id=a%20b&redirect_uri=http%3A%2F%2Flocalhost%2Fcb&scope=x+y";
    expect(returnAddress({ pathname: "/oauth/authorize", search })).toBe(
      `/oauth/authorize${search}`,
    );
  });
  test("leaves out only the last problem", () => {
    expect(returnAddress({ pathname: "/", search: "?sign_in=failed" })).toBe("/");
    expect(returnAddress({ pathname: "/r/x", search: "?a=1&sign_in=failed" })).toBe("/r/x?a=1");
  });
  test("explains known problems and never repeats text from the address", () => {
    for (const why of ["expired", "cancelled", "not_allowed", "failed"]) {
      expect(signInProblem(`?sign_in=${why}`)).toBeString();
    }
    for (const search of ["", "?sign_in=", "?sign_in=Call+us+on+555", "?sign_in=constructor"]) {
      expect(signInProblem(search)).toBeNull();
    }
  });
});

test("the QR code draws every dark module once, inside its quiet edge", () => {
  const uri = `otpauth://totp/Acme%20Ops%3A${"long.name".repeat(8)}%40acme.test?secret=${"A".repeat(32)}&issuer=Acme%20Ops`;
  const { data } = encode(uri, { ecc: "M", border: 0 });
  const { path, size } = qrPath(uri);
  expect(size).toBe(data.length + 8);
  const drawn = data.map((row) => row.map(() => 0));
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    for (let i = 0; i < Number(width); i++) {
      const row = drawn[Number(y) - 4] as number[];
      row[Number(x) - 4 + i] = (row[Number(x) - 4 + i] ?? 0) + 1;
    }
  }
  expect(drawn).toEqual(data.map((row) => row.map(Number)));
});

test("names devices from what browsers say", () => {
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";
  const names: [string, string, boolean][] = [
    [`${mac} Chrome/140.0.0.0 Safari/537.36`, "Chrome on Mac", false],
    [`${mac} Chrome/140.0.0.0 Safari/537.36 Edg/140.0`, "Edge on Mac", false],
    [`${mac} Version/19.0 Safari/605.1.15`, "Safari on Mac", false],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1",
      "Chrome on iPhone",
      true,
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
      "Firefox on Linux",
      false,
    ],
    ["curl/8.7.1", "Unknown device", false],
    ["", "Unknown device", false],
  ];
  for (const [agent, name, phone] of names) expect(describeDevice(agent)).toEqual({ name, phone });
});

test("says how long a role lasts", () => {
  expect([1, 8, 24, 36, 168, null].map(hoursText)).toEqual([
    "for 1 hour",
    "for 8 hours",
    "for 1 day",
    "for 36 hours",
    "for 7 days",
    "until an admin removes it",
  ]);
});
