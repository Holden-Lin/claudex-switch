import { execFileSync } from "child_process";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { computeActivity, emptyActivityCache, localDay, renderActivityLines } from "../../src/lib/activity";

// Run in a fresh process: changing TZ or mocking Date in bun:test can give
// JavaScript and git different views of the local timezone.
const home = process.env.CLAUDEX_TEST_HOME!;
const repo = join(home, "repo");
const now = Date.parse(process.env.ACTIVITY_TEST_NOW!);
await mkdir(repo, { recursive: true });
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
git("init", "-q");
git("config", "user.email", "me@example.test");
git("config", "user.name", "Test");
const timestamps = [
  "2026-11-15T00:01:00Z",
  "2026-11-15T09:59:00Z",
  "2026-11-15T10:01:00Z",
  "2026-11-15T15:01:00Z",
  "2026-11-15T23:59:00Z",
  "2026-11-16T00:01:00Z",
];
const records = [];
for (const [i, timestamp] of timestamps.entries()) {
  if (Date.parse(timestamp) > now) continue;
  await writeFile(join(repo, `file${i}.ts`), "const x = 1;\n");
  git("add", ".");
  execFileSync("git", ["-C", repo, "commit", "-qm", "fixture"], {
    stdio: "ignore",
    env: { ...process.env, GIT_AUTHOR_DATE: timestamp, GIT_COMMITTER_DATE: timestamp },
  });
  records.push({ type: "assistant", timestamp, cwd: repo, message: { id: `m${i}`, usage: { input_tokens: 10 ** i } } });
}
const logs = join(home, ".claude", "projects", "test");
await mkdir(logs, { recursive: true });
await writeFile(join(logs, "session.jsonl"), records.map(r => JSON.stringify(r)).join("\n"));
const result = await computeActivity(now);
const cache = { ...emptyActivityCache(), ...result, finishedAt: now };
console.log(JSON.stringify({ today: localDay(now), ...result, rendered: renderActivityLines(cache, now) }));
