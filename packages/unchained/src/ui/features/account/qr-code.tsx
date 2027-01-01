import { encode } from "uqr";

/** The blank edge that scanners need around a code, in modules. */
const QUIET = 4;

/** One path for all dark modules, joined along each row. */
export function qrPath(text: string): { path: string; size: number } {
  const { data } = encode(text, { ecc: "M", border: 0 });
  let path = "";
  for (const [y, row] of data.entries()) {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const from = x;
      while (row[x + 1]) x++;
      const width = x + 1 - from;
      path += `M${from + QUIET} ${y + QUIET}h${width}v1h-${width}z`;
    }
  }
  return { path, size: data.length + 2 * QUIET };
}

/** Drawn here in the browser, so what it holds is never sent to an image service. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { path, size } = qrPath(text);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-44 rounded-lg shadow-[0_0_0_1px_var(--line-strong)]"
    >
      {/* Always dark on light: many scanners can't read it the other way round. */}
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
