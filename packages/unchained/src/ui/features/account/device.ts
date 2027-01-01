// The order matters: most browsers also claim to be the ones further down.
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\bOPR\/|\bOpera\b/, "Opera"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\bChrome\/|\bCriOS\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "Mac"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

/** "Chrome on Mac". Only a hint, because browsers describe themselves and can say anything. */
export function describeDevice(userAgent: string): { name: string; phone: boolean } {
  const find = (from: [RegExp, string][]) => from.find(([re]) => re.test(userAgent))?.[1];
  const browser = find(BROWSERS);
  const system = find(SYSTEMS);
  const name = browser && system ? `${browser} on ${system}` : (browser ?? system);
  return {
    name: name ?? "Unknown device",
    phone: system === "iPhone" || system === "Android" || system === "iPad",
  };
}
