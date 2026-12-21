// Writes the README preview cards from made-up numbers, each card marked as
// sample data, so no real person's year is ever published as an example.
//   bun scripts/wrapped-samples.ts <out-dir>
// Then turn each SVG into an image (any browser at 1080×1350) for docs/images/.
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { analyzeWrapped, type WrappedReport } from "../src/lib/wrapped/analyze";
import { renderCardSvg } from "../src/lib/wrapped/cards";
import { buildStory, type Lang } from "../src/lib/wrapped/story";

const YEAR = 2026;
const at = (month: number, day: number, hour: number) => new Date(YEAR, month - 1, day, hour).getTime();

export function sampleReport(): WrappedReport {
  const base = analyzeWrapped({
    year: YEAR, since: 0, until: 0, usage: [], prompts: [], turns: [], pings: [], commits: [], repos: [],
    repoBorn: {}, projectOf: {}, warnings: [], codexCache: { tokens: 0, cacheRead: 0 },
  }, at(12, 20, 12));
  return {
    ...base,
    activeDays: 287,
    tokens: { ...base.tokens, total: 18_600_000_000, byTool: { claude: 9_800_000_000, codex: 7_100_000_000, opencode: 1_700_000_000 } },
    prompts: { ...base.prompts, total: 6_420 },
    code: { ...base.code, added: 1_284_000, deleted: 402_000, commits: 3_918 },
    insights: {
      ...base.insights,
      persona: "conductor",
      autonomy: { turns: 6_420, stepsMedian: 12, stepsP90: 64, durationMedianMs: 4 * 60_000, durationP90Ms: 31 * 60_000, longestMs: (3 * 60 + 12) * 60_000, longestAt: at(9, 14, 23) },
      concurrency: { peakSessions: 12, peakAt: at(10, 21, 15), peakProjects: 5, peakProjectsAt: at(10, 21, 15), typical: 3 },
    },
  };
}

const out = process.argv[2];
if (!out) {
  console.error("usage: bun scripts/wrapped-samples.ts <out-dir>");
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const report = sampleReport();
for (const lang of ["zh", "en"] as Lang[]) {
  const cards = buildStory(report, lang);
  const marked = cards.map((card) => ({ ...card, note: lang === "zh" ? "示例数据，不是真实用户的报告" : "Sample data, not a real person's year" }));
  marked.forEach((card, index) => {
    if (!["cover", "autonomy", "persona"].includes(card.id)) return;
    writeFileSync(join(out, `wrapped-${lang}-${card.id}.svg`), renderCardSvg(card, index, marked.length, lang, YEAR));
  });
}
console.log(`wrote sample cards to ${out}`);
