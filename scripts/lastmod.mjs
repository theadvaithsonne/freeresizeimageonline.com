// Runs after "astro build" (see package.json): gives every sitemap address the date its content really changed.
// Google uses <lastmod> only when it is accurate; the date of the latest build on all 1,140 pages teaches it to ignore it.
// A page's content = title, description and the text of <main> without the tool widgets (a change to a button is not news).
// The dates are kept in src/data/lastmod.json ({ "/path/": ["hash", "YYYY-MM-DD"] }): commit it after a release.
// First time only: node scripts/lastmod.mjs --seed 2026-12-02 (the day all pages last changed).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const store = join(root, 'src', 'data', 'lastmod.json');
const seedAt = process.argv.indexOf('--seed');
const newDate = seedAt > 0 ? process.argv[seedAt + 1] : new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) throw new Error(`not a date: ${newDate}`);

/** Cuts out each <section> that holds a tool (resizer, PDF maker, calculator), however deeply sections are nested. */
function withoutTools(html) {
  let out = html;
  for (;;) {
    const start = out.search(/<section\b[^>]*\sdata-(tool|pdf|calc)(?=[\s=>])/);
    if (start < 0) return out;
    const tag = /<section\b|<\/section>/g;
    tag.lastIndex = start;
    let depth = 0;
    let end = out.length;
    for (let m = tag.exec(out); m; m = tag.exec(out)) {
      depth += m[0] === '</section>' ? -1 : 1;
      if (depth === 0) {
        end = tag.lastIndex;
        break;
      }
    }
    out = out.slice(0, start) + out.slice(end);
  }
}

export function contentOf(html) {
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
  const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '';
  const main = html.match(/<main\b[\s\S]*<\/main>/)?.[0] ?? '';
  const text = withoutTools(main)
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${title}\n${description}\n${text}`;
}

const dates = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : {};
const sitemapFile = join(dist, 'sitemap.xml');
let changed = 0;
let pages = 0;
const kept = {};
const sitemap = readFileSync(sitemapFile, 'utf8').replace(/<loc>([^<]+)<\/loc>(\s*)<lastmod>[^<]*<\/lastmod>/g, (all, loc, gap) => {
  const path = new URL(loc).pathname;
  const html = readFileSync(join(dist, path, 'index.html'), 'utf8');
  const hash = createHash('sha1').update(contentOf(html)).digest('hex').slice(0, 16);
  const before = dates[path];
  const date = before && before[0] === hash ? before[1] : newDate;
  if (!before || before[0] !== hash) changed++;
  kept[path] = [hash, date];
  pages++;
  return `<loc>${loc}</loc>${gap}<lastmod>${date}</lastmod>`;
});
if (pages === 0) throw new Error('dist/sitemap.xml has no addresses with a lastmod');
writeFileSync(sitemapFile, sitemap);
const lines = Object.keys(kept)
  .sort()
  .map((path) => `  ${JSON.stringify(path)}: ${JSON.stringify(kept[path])}`);
writeFileSync(store, `{\n${lines.join(',\n')}\n}\n`);
console.log(`lastmod: ${pages} addresses, ${changed} with new content${changed ? ` (dated ${newDate})` : ''}`);
