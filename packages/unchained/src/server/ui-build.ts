import { join } from "node:path";
import type { BunPlugin } from "bun";
import tailwind from "bun-plugin-tailwind";

export type Assets = Map<string, { body: Blob; type: string; immutable: boolean }>;

const UI = join(import.meta.dir, "../ui");

/**
 * Bundles the UI in memory. Serving it ourselves lets every response carry a strict CSP.
 * `pages` holds the source file of each custom page; the browser loads one when it is opened.
 */
export async function buildUi(pages: Record<string, string> = {}): Promise<Assets> {
  const result = await Bun.build({
    entrypoints: [join(UI, "index.html")],
    plugins: [customPages(pages), tailwind],
    splitting: true,
    minify: true,
    publicPath: "/",
    naming: { chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const assets: Assets = new Map();
  for (const out of result.outputs) {
    const html = out.path.endsWith(".html");
    const path = html ? "/" : `/${out.path.replace(/^\.?\//, "")}`;
    const body = path.endsWith(".css") ? extractFonts(await out.text(), assets) : out;
    assets.set(path, { body, type: out.type, immutable: !html });
  }
  await addThemeScript(assets);
  return assets;
}

/**
 * Puts the saved theme on the page before anything is drawn. Bun merges the page's scripts into
 * one module, which runs too late and would show a flash of the wrong theme.
 */
async function addThemeScript(assets: Assets) {
  const { outputs } = await Bun.build({
    entrypoints: [join(UI, "theme-boot.ts")],
    format: "iife",
    minify: true,
    naming: "[name]-[hash].[ext]",
  });
  const page = assets.get("/");
  const [script] = outputs;
  if (!page || !script) throw new Error("The UI couldn't be built.");
  const path = `/${script.path.replace(/^\.?\//, "")}`;
  assets.set(path, { body: script, type: script.type, immutable: true });
  const html = (await page.body.text()).replace("<head>", `<head><script src="${path}"></script>`);
  assets.set("/", { ...page, body: new Blob([html], { type: page.type }) });
}

/** Provides "unchained:pages", and gives pages the same copies of the libraries the app uses. */
const customPages = (pages: Record<string, string>): BunPlugin => ({
  name: "custom-pages",
  setup(build) {
    build.onResolve({ filter: /^unchained:pages$/ }, () => ({
      path: "pages",
      namespace: "custom-pages",
    }));
    build.onLoad({ filter: /.*/, namespace: "custom-pages" }, () => ({
      loader: "js",
      contents: `export const customPages = {${Object.entries(pages)
        .map(([name, file]) => `${JSON.stringify(name)}: () => import(${JSON.stringify(file)})`)
        .join(",")}};`,
    }));
    build.onResolve({ filter: /^unchained\/ui$/ }, () => ({ path: join(UI, "public.ts") }));
    // Two copies of React on one page don't work together, so a page never brings its own.
    build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, ({ path }) => ({
      path: Bun.resolveSync(path, UI),
    }));
  },
});

/**
 * Bun inlines fonts into CSS as data: URLs, which our CSP blocks and which makes every visitor
 * download every alphabet. Serve them as files instead, so browsers fetch only what they need.
 */
function extractFonts(css: string, assets: Assets): Blob {
  const type = "font/woff2";
  const out = css.replace(/url\("?data:font\/woff2;base64,([^")]+)"?\)/g, (_, data: string) => {
    const bytes = Buffer.from(data, "base64");
    const path = `/font-${Bun.hash(bytes).toString(36)}.woff2`;
    assets.set(path, { body: new Blob([bytes], { type }), type, immutable: true });
    return `url(${path})`;
  });
  return new Blob([out], { type: "text/css;charset=utf-8" });
}
