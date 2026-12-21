// Builds the public Wrapped page for GitHub Pages:
//   bun scripts/build-site.ts <out-dir>
// <out-dir>/wrapped/index.html is the page; the site root forwards to it.
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { renderSite } from "../src/lib/wrapped/share/site";

const out = process.argv[2];
if (!out) {
  console.error("usage: bun scripts/build-site.ts <out-dir>");
  process.exit(1);
}
mkdirSync(join(out, "wrapped"), { recursive: true });
writeFileSync(join(out, "wrapped", "index.html"), renderSite());
writeFileSync(join(out, "index.html"), `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=wrapped/"><link rel="canonical" href="wrapped/"><title>Claudex Switch</title></head><body><a href="wrapped/">Claudex Switch · Wrapped</a></body></html>\n`);
writeFileSync(join(out, ".nojekyll"), "");
console.log(`wrote ${join(out, "wrapped", "index.html")}`);
