import { describe, expect, spyOn, test } from "bun:test";
import { chmod, mkdir, readFile, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { gzipSync } from "zlib";
import { wrapped } from "../src/commands/wrapped";
import { analyzeWrapped, type WrappedReport } from "../src/lib/wrapped/analyze";
import type { DeviceInfo, RepoCommit, UsageEvent, WrappedData } from "../src/lib/wrapped/collect";
import { renderCardSvg, renderHtml } from "../src/lib/wrapped/cards";
import { buildStory, withoutPhrases } from "../src/lib/wrapped/story";
import { encodeExport, exportData, localDevice, mergeData, parseExport, type ExportFile } from "../src/lib/wrapped/devices";
import { collectRemote, HOST_PATTERN, remotePlan, remoteScript } from "../src/lib/wrapped/remote";
import { buildShareSource, KIT_SCRIPT, loadKit, recommended, shareFor, type ShareData, type TemplateId } from "../src/lib/wrapped/share/share";
import { AGENT_PROMPTS, renderSite, SAMPLE_CARDS } from "../src/lib/wrapped/share/site";
import { repoIdentity } from "../src/lib/wrapped/collect";
import { findRenderer, isPng } from "../src/lib/wrapped/png";
import { reportHandler } from "../src/lib/wrapped/serve";
import { createServer } from "http";
import { resetTestHome, TEST_HOME } from "./helpers";

const kit = loadKit();
const at = (month: number, day: number, hour = 12, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();

function emptyData(): WrappedData {
  return {
    year: 2026, since: at(1, 1, 0), until: new Date(2027, 0, 1).getTime(), usage: [], prompts: [], turns: [], pings: [], commits: [], repos: [],
    warnings: [], codexCache: { tokens: 0, cacheRead: 0 }, repoBorn: {}, projectOf: {},
  };
}

function commit(hash: string, repo: string, when: number, added = 10): RepoCommit {
  const d = new Date(when);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { hash, contentKey: `subject ${hash}\0src/a.ts\t${added}\t0`, day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, hour: d.getHours(), at: when, added, deleted: 0, files: ["src/a.ts"], repo };
}

function usage(session: string, when: number, tokens: number, cwd = "/w/secret-project"): UsageEvent {
  return { tool: "claude", at: when, tokens, model: "claude-x", session, cwd };
}

/** A busy year with project names and a phrase that must stay private unless chosen. */
function heavyReport(): WrappedReport {
  const data = emptyData();
  data.projectOf = { "/w/secret-project": "secret-project", "/w/<b>evil</b>": "<b>evil</b>" };
  for (let day = 1; day <= 200; day++) {
    const when = new Date(2026, 0, day, 10).getTime();
    data.usage.push(usage(`s${day}`, when, 60_000_000), usage(`t${day}`, when + 60_000, 1_000_000, "/w/<b>evil</b>"));
    data.prompts.push({ tool: "claude", at: when, cwd: "/w/secret-project", text: "继续" });
    data.commits.push(commit(`c${day}`, "secret-project", when, 400));
    data.turns.push({ tool: "claude", at: when, steps: 12, durationMs: 600_000 });
    for (let s = 0; s < 5; s++) data.pings.push({ tool: "codex", at: when + s * 1000, session: `p${day}-${s}`, cwd: "/w/secret-project" });
  }
  return analyzeWrapped(data, at(12, 20));
}

describe("share kit", () => {
  test("is self-contained script text, safe to inline in a page", () => {
    expect(KIT_SCRIPT).not.toMatch(/<\/script/i);
    expect(typeof new Function(`${KIT_SCRIPT}; return WrappedKit(qrcode)`)().render).toBe("function");
  });

  test("sanitizes everything that can come from a link", () => {
    const d = kit.sanitize({
      v: 1, year: 2026, lang: "xx", template: "nope", theme: "neon", ratio: "2:1", nick: "@@" + "很长".repeat(30) + "\u202e",
      title: "<script>alert(1)</script>", qr: "yes",
      stats: [{ id: "tokens", value: 5 }, { id: "tokens", value: 9 }, { id: "bogus", value: 1 }, { id: "days", value: 9999 }, { id: "lateNight", value: -1 }, { id: "streak", value: 3 }],
      phrase: { text: "x", count: 1.5 }, projects: ["a", "", 7, "b", "c", "d"], topLang: "Brainfuck", extra: "dropped",
    })!;
    expect(d).toEqual({
      v: 1, year: 2026, lang: "en", template: "starter", theme: "classic", ratio: "4:5", nick: "很长".repeat(12), title: "<script>alert(1)",
      stats: [{ id: "tokens", value: 5 }, { id: "streak", value: 3 }], qr: false, projects: ["a", "b", "c"],
    });
    expect(kit.sanitize({ v: 2, year: 2026 })).toBeNull();
    expect(kit.sanitize({ v: 1, year: 1999 })).toBeNull();
    const svg = kit.render({ ...d, nick: "<img src=x onerror=alert(1)>" });
    expect(svg).not.toContain("<img");
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&lt;script&gt;");
  });

  test("links round-trip and reject anything malformed", () => {
    const d = kit.sanitize({ v: 1, year: 2026, lang: "ja", template: "fun", theme: "festive", ratio: "9:16", nick: "ほのか", title: "",
      stats: [{ id: "peakHour", value: 2 }, { id: "lateNight", value: 0.314159 }], qr: true, phrase: { text: "继续", count: 1284 } })!;
    const code = kit.encode(d)!;
    expect(kit.decode(code)).toEqual(d);
    expect(kit.shareUrl(d)).toBe(`${kit.SITE}#${code}`);
    expect(kit.shareUrl(d)!.length).toBeLessThan(400);
    for (const bad of ["", "!!!", "e30", "W10", "a".repeat(5000), Buffer.from('[1,2026,0,"tokens",0,0,"","",[["tokens",1e20]],0,0,0,0]').toString("base64url")]) {
      const out = kit.decode(bad);
      if (out) expect(out.stats).toEqual([]);
    }
    expect(kit.decode("!!!")).toBeNull();
  });

  test("draws every template, theme and size", () => {
    for (const ratio of ["1:1", "4:5", "9:16"] as const) {
      for (const theme of ["classic", "mono", "festive"] as const) {
        for (const template of Object.keys(kit.TEMPLATES) as TemplateId[]) {
          const svg = kit.render({ v: 1, year: 2026, lang: "zh", template, theme, ratio, nick: "n", title: "", qr: true, stats: [{ id: "tokens", value: 123456789012 }, { id: "days", value: 300 }] } as ShareData);
          const [w, h] = { "1:1": [1080, 1080], "4:5": [1080, 1350], "9:16": [1080, 1920] }[ratio];
          expect(svg).toStartWith(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"`);
          expect(svg).toContain("Claudex Switch");
          expect(svg).toContain("github.com/Holden-Lin/claudex-switch");
        }
      }
    }
  });

  test("the promotional QR code carries the public page, never the person's figures", () => {
    const qrPath = (svg: string) => [...svg.matchAll(/<path d="([^"]+)" fill="#111"\/>/g)].map((m) => m[1]);
    const a = kit.render({ v: 1, year: 2026, lang: "zh", template: "tokens", theme: "classic", ratio: "4:5", nick: "a", title: "", qr: true, stats: [{ id: "tokens", value: 1e9 }] } as ShareData);
    const b = kit.render({ v: 1, year: 2026, lang: "zh", template: "tokens", theme: "classic", ratio: "4:5", nick: "bbb", title: "x", qr: true, stats: [{ id: "tokens", value: 5e10 }, { id: "days", value: 9 }] } as ShareData);
    expect(qrPath(a)).toHaveLength(1);
    expect(qrPath(a)).toEqual(qrPath(b));
  });
});

describe("share source", () => {
  test("project names and phrases reach no public output unless chosen", () => {
    const report = heavyReport();
    const source = buildShareSource(report);
    expect(source.projects).toContain("secret-project");
    expect(Object.keys(source).sort()).toEqual(["estimated", "phrase", "projects", "templates", "topLang", "values", "year"]);
    for (const { id } of source.templates) {
      for (const lang of ["zh", "en", "ja"] as const) {
        const d = shareFor(source, id, { lang, qr: true });
        const outputs = [kit.render(d), kit.shareText(d), kit.shareUrl(d) ?? "", JSON.stringify(d), Buffer.from(kit.encode(d)!, "base64url").toString()];
        for (const out of outputs) {
          expect(out).not.toContain("secret-project");
          expect(out).not.toContain("evil");
          expect(out).not.toContain("继续");
        }
      }
    }
    const opted = shareFor(source, "fun", { lang: "zh", showProjects: true, showPhrase: true });
    expect(kit.render(opted)).toContain("secret-project");
    expect(kit.render(opted)).toContain("&lt;b&gt;evil");
    expect(kit.render(opted)).toContain("继续");
  });

  test("recommends what the data supports, and still gives a light user a card", () => {
    const heavy = buildShareSource(heavyReport());
    const picks = recommended(heavy);
    expect(picks.length).toBeGreaterThanOrEqual(2);
    expect(picks.length).toBeLessThanOrEqual(3);
    expect(picks).not.toContain("starter");
    expect(picks[0]).toBe("tokens");

    const unusual = heavyReport();
    unusual.insights.concurrency = { peakSessions: 19, typical: 2, peakAt: at(12, 1), peakProjects: 3, peakProjectsAt: at(12, 1) };
    const personal = buildShareSource(unusual);
    expect(recommended(personal)[0]).toBe("conductor");
    expect(shareFor(personal, "conductor", { lang: "zh" }).qr).toBe(true);
    expect(shareFor(personal, "conductor", { lang: "zh", qr: false }).qr).toBe(false);

    const light = emptyData();
    light.usage.push(usage("only", at(3, 2), 12_000));
    light.prompts.push({ tool: "claude", at: at(3, 2), cwd: null, text: "hi" });
    const lightSource = buildShareSource(analyzeWrapped(light, at(12, 20)));
    expect(recommended(lightSource)).toEqual(["starter"]);
    const card = shareFor(lightSource, "starter", { lang: "zh" });
    expect(card.stats.every((s) => s.value > 0)).toBe(true);
    expect(card.stats[0]!.id).toBe("days");

    const nothing = buildShareSource(analyzeWrapped(emptyData(), at(12, 20)));
    expect(recommended(nothing)).toEqual(["starter"]);
    expect(kit.render(shareFor(nothing, "starter", { lang: "en" }))).toContain("<svg");
  });

  test("the report page holds both languages, starting in the detected one", () => {
    for (const [lang, other, htmlLang] of [["zh", "en", "zh-CN"], ["en", "zh", "en"]] as const) {
      const html = renderHtml(heavyReport(), lang);
      expect(html).toContain(`<html lang="${htmlLang}">`);
      const [shown, waiting] = html.split('<template id="otherPage">') as [string, string];
      expect(shown).toContain(`<div class="page" data-page="${lang}">`);
      expect(waiting).toContain(`<div class="page" data-page="${other}">`);
      expect(shown).toContain(`data-lang="${lang}" lang="${htmlLang}" aria-pressed="true"`);
      // The switch carries the open slide over by its id, so both languages need the same slides.
      const ids = (part: string) => [...part.matchAll(/class="card[^"]*" data-id="([^"]+)"/g)].map((m) => m[1]);
      expect(ids(shown)).toEqual(ids(waiting));
    }
  });

  test("the report page carries the studio, with names escaped", () => {
    const html = renderHtml(heavyReport(), "zh");
    expect(html).toContain("制作我的年度名片");
    expect(html).toContain("WrappedKit(qrcode)");
    // The share card is a card of the report, between the story and the closing page.
    const order = [...html.matchAll(/class="card[^"]*" data-id="([^"]+)"/g)].map((m) => m[1]);
    expect(order.slice(-3)).toEqual(["persona", "share", "end"]);
    // The last page: the demo keeps its full height, and the grey notes below stay on the other pages.
    expect(html).toContain(".end > * { flex: none; }");
    expect(html).toContain(".at-end .hint, .at-end .notes { display: none; }");
    expect(html).not.toContain("<b>evil");
    expect(html).toContain("\\u003cb>evil");
  });
});

describe("story cards without project names", () => {
  test("PNG export draws the anonymous version, including the headline", () => {
    const report = heavyReport();
    const story = buildStory(report, "zh");
    const project = story.findIndex((c) => c.id === "project");
    expect(project).toBeGreaterThan(-1);
    const shown = renderCardSvg(story[project]!, project, story.length, "zh", 2026);
    expect(shown).toContain("secret-project");
    expect(shown).toContain('data-headline="anon" display="none"');
    for (const [i, card] of story.entries()) {
      const svg = renderCardSvg(card, i, story.length, "zh", 2026, { anon: true });
      expect(svg).not.toContain("secret-project");
      expect(svg).not.toContain("evil");
    }
    // Catchphrases stay out of exported story cards unless asked for.
    expect(story.map((c, i) => renderCardSvg(c, i, story.length, "zh", 2026)).join("")).toContain("继续");
    const plain = buildStory(withoutPhrases(report), "zh");
    for (const [i, card] of plain.entries()) expect(renderCardSvg(card, i, plain.length, "zh", 2026, { anon: true })).not.toContain("继续");
  });
});

describe("several machines", () => {
  const mini: DeviceInfo = { id: "aaaaaaaaaaaa", label: "mini", kind: "Mac mini" };
  const laptop: DeviceInfo = { id: "bbbbbbbbbbbb", label: "work-laptop", kind: "MacBook Pro" };
  const server: DeviceInfo = { id: "cccccccccccc", label: "box", kind: "Linux" };

  function machine(extra: (d: WrappedData) => void): WrappedData {
    const d = emptyData();
    d.projectOf = { "/w/app": "app", "/w/shared": "shared" };
    d.repoRoots = { app: ["1111111"], shared: ["2222222"] };
    extra(d);
    return d;
  }

  test("an export holds figures, not prompts or paths", () => {
    const d = machine((d) => {
      d.usage.push(usage("s1", at(2, 1), 100, "/w/app"), usage("/Users/someone/.claude/projects/x/abc.jsonl", at(2, 1), 5, "/w/app"));
      d.prompts.push({ tool: "claude", at: at(2, 1), cwd: "/Users/someone/w/app", text: "my secret prompt" });
      d.commits.push(commit("h1", "app", at(2, 1)));
    });
    const file = exportData(d, laptop);
    const text = JSON.stringify(file);
    expect(text).not.toContain("my secret prompt");
    expect(text).not.toContain("/w/app");
    expect(text).not.toContain("/Users/someone");
    expect(text).not.toContain("subject h1");
    expect(parseExport(encodeExport(file))).toEqual(JSON.parse(text));
  });

  test("rejects junk and drops malformed rows", () => {
    expect(() => parseExport(Buffer.from("hello"))).toThrow("not a Wrapped export");
    expect(() => parseExport(gzipSync(Buffer.from(JSON.stringify({ format: "claudex-wrapped-export", v: 1 }))))).toThrow();
    const file = parseExport(Buffer.from(JSON.stringify({
      format: "claudex-wrapped-export", v: 1, year: 2026, device: { id: "abcdef123456", label: "x".repeat(99), kind: "Linux" },
      usage: [["claude", 1, 5, null, "m", "s", "p"], ["rm -rf", 1, 5], ["codex", -1, 5], "row"], warnings: ["git-missing", "evil"],
      repoRoots: { app: ["zzz", "abcdef1"] }, repoBorn: { app: "2026-01-01", bad: "yesterday" },
    })));
    expect(file.usage).toHaveLength(1);
    expect(file.warnings).toEqual(["git-missing"]);
    expect(file.repoRoots).toEqual({ app: ["abcdef1"] });
    expect(file.repoBorn).toEqual({ app: "2026-01-01" });
    expect(file.device.label).toBe("device");
  });

  test("merges events, then counts every copy once", () => {
    const local = machine((d) => {
      d.usage.push(usage("only-mini", at(3, 1, 10), 1000, "/w/app"), usage("copied", at(3, 2, 10), 500, "/w/app"));
      d.prompts.push({ tool: "claude", at: at(3, 1, 10), cwd: "/w/app", text: "继续" });
      d.commits.push(commit("same-hash", "app", at(3, 1, 11)), commit("mini-only", "app", at(3, 3, 11)));
      d.pings.push({ tool: "codex", at: at(3, 5, 10), session: "x1", cwd: null });
    });
    const laptopData = machine((d) => {
      // A copied ~/.claude: the same session, more of it on the laptop.
      d.usage.push(usage("copied", at(3, 2, 10), 500, "/w/app"), usage("copied", at(3, 2, 11), 700, "/w/app"));
      d.usage.push(usage("only-laptop", at(3, 5, 10, 2), 2000, "/w/shared"));
      d.prompts.push({ tool: "claude", at: at(3, 1, 10), cwd: "/w/app", text: "继续" });
      d.commits.push(commit("same-hash", "app", at(3, 1, 11)), commit("laptop-only", "shared", at(3, 6, 11)));
    });
    const serverData = machine((d) => {
      // A different repo that happens to share the name "app".
      d.repoRoots = { app: ["9999999"] };
      d.commits.push(commit("server-commit", "app", at(4, 1, 9)));
    });
    const imports: ExportFile[] = [parseExport(encodeExport(exportData(laptopData, laptop))), parseExport(encodeExport(exportData(serverData, server)))];
    const { data, skipped } = mergeData(local, mini, imports);
    expect(skipped).toEqual([]);
    const report = analyzeWrapped(data, at(12, 20));

    expect(report.tokens.total).toBe(1000 + 500 + 700 + 2000);
    expect(data.duplicates).toEqual({ tokens: 500, sessions: 1, commits: 1, prompts: 1 });
    expect(report.code.commits).toBe(4);
    expect(report.prompts.total).toBe(1);
    expect(report.devices!.map((d) => d.kind)).toEqual(["MacBook Pro", "Mac mini", "Linux"]);
    expect(report.devices![0]!.tokens).toBe(500 + 700 + 2000);
    expect(report.multi!.peakDevices).toBe(2);
    expect(report.multi!.firstParallelDay).toBe("2026-03-05");
    expect(report.projects.map((p) => p.name).sort()).toEqual(["app", "app · Linux", "shared"]);
    expect(report.activeDays).toBe(new Set(["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-05", "2026-03-06", "2026-04-01"]).size);

    // Importing the same machine again, or this machine's own export, changes nothing.
    const again = mergeData(local, mini, [...imports, imports[0]!, parseExport(encodeExport(exportData(local, mini)))]);
    expect(again.skipped.map((s) => s.reason)).toEqual(["same-device", "this-machine"]);
    expect(analyzeWrapped(again.data, at(12, 20)).tokens.total).toBe(report.tokens.total);

    // Story card and share card name machines by kind only.
    const story = buildStory(report, "zh");
    const card = story.find((c) => c.id === "devices")!;
    const svg = renderCardSvg(card, 0, story.length, "zh", 2026);
    expect(svg).toContain("MacBook Pro");
    expect(svg).not.toContain("work-laptop");
    const source = buildShareSource(report);
    expect(recommended(source)[0]).toBe("cluster");
    const share = shareFor(source, "cluster", { lang: "en" });
    expect(share.stats[0]).toEqual({ id: "devices", value: 3 });
    expect(JSON.stringify(share) + kit.render(share)).not.toContain("work-laptop");
  });

  test("same-named projects from two imported machines stay apart unless their roots meet", () => {
    const a = machine((d) => { d.repoRoots = { app: ["aaaaaaa"] }; d.usage.push(usage("ua", at(5, 1), 100, "/w/app")); });
    const b = machine((d) => { d.repoRoots = { app: ["bbbbbbb"] }; d.usage.push(usage("ub", at(5, 2), 300, "/w/app")); });
    const c = machine((d) => { d.repoRoots = { app: ["aaaaaaa"] }; d.usage.push(usage("uc", at(5, 3), 50, "/w/app")); });
    const empty = emptyData();
    const { data } = mergeData(empty, mini, [a, b, c].map((d, i) => exportData(d, [laptop, server, { id: "dddddddddddd", label: "third", kind: "Linux" }][i]!)));
    const projects = analyzeWrapped(data, at(12, 20)).projects;
    expect(projects.map((p) => [p.name, p.tokens]).sort()).toEqual([["app · Linux", 300], ["app", 150]]);
  });

  test("matches a later import against a previously disambiguated project", () => {
    const a = machine((d) => { d.repoRoots = { app: ["aaaaaaa"] }; d.usage.push(usage("a", at(5, 1), 100, "/w/app")); });
    const b = machine((d) => { d.repoRoots = { app: ["bbbbbbb"] }; d.usage.push(usage("b", at(5, 2), 300, "/w/app")); });
    const c = machine((d) => { d.repoRoots = { app: ["bbbbbbb"] }; d.usage.push(usage("c", at(5, 3), 50, "/w/app")); });
    const imports = [b, c].map((d, i) => exportData(d, [laptop, server][i]!));
    const projects = analyzeWrapped(mergeData(a, mini, imports).data, at(12, 20)).projects;
    expect(projects.map((p) => [p.name, p.tokens]).sort()).toEqual([["app · MacBook Pro", 350], ["app", 100]]);
  });

  test("merges rewritten clones by remote identity and old exports by shared roots", () => {
    const id = repoIdentity("git@github.com:Owner/app.git")!;
    expect(id).toBe(repoIdentity("https://user:secret@github.com/owner/app.git"));
    expect(id).not.toBe(repoIdentity("https://github.com/another/app"));
    const a = machine((d) => { d.repoOrigins = { app: [id] }; d.repoRoots = { app: ["aaaaaaa"] }; d.usage.push(usage("a", at(5, 1), 100, "/w/app")); });
    const b = machine((d) => { d.repoOrigins = { app: [id] }; d.repoRoots = { app: ["bbbbbbb"] }; d.usage.push(usage("b", at(5, 2), 300, "/w/app")); });
    const c = machine((d) => { d.repoRoots = { app: ["bbbbbbb"] }; d.usage.push(usage("c", at(5, 3), 50, "/w/app")); });
    const file = parseExport(encodeExport(exportData(b, laptop)));
    expect(file.repoOrigins).toEqual({ app: [id] });
    expect(JSON.stringify(file)).not.toContain("github.com");
    const old = exportData(c, server);
    delete old.repoOrigins;
    const projects = analyzeWrapped(mergeData(a, mini, [file, parseExport(encodeExport(old))]).data, at(12, 20)).projects;
    expect(projects.map((p) => [p.name, p.tokens])).toEqual([["app", 450]]);
  });

  test.skipIf(process.platform !== "darwin")("falls back from Unknown hardware name to the Mac model identifier", async () => {
    const bin = join(TEST_HOME, "model-bin");
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, "system_profiler"), `#!/bin/sh\necho '{"SPHardwareDataType":[{"machine_name":"Unknown"}]}'\n`);
    await writeFile(join(bin, "sysctl"), '#!/bin/sh\necho MacBookPro16,1\n');
    await chmod(join(bin, "system_profiler"), 0o755);
    await chmod(join(bin, "sysctl"), 0o755);
    const previous = process.env.PATH;
    process.env.PATH = bin;
    try { expect(localDevice().kind).toBe("MacBook Pro"); }
    finally { process.env.PATH = previous; }
  });

  test("a Codex thread copied to two machines adds its cache split once", () => {
    const withThread = (extra: number) => machine((d) => {
      d.usage.push({ tool: "codex", at: at(6, 1), tokens: 2_000_000, model: "gpt", session: "thread-1", cwd: null });
      d.codexCache = { tokens: 2_000_000 + extra, cacheRead: 2_000_000, bySession: { "thread-1": [2_000_000, 2_000_000], ...(extra ? { "thread-2": [extra, 0] as [number, number] } : {}) } };
    });
    const local = withThread(0);
    local.usage.push({ ...usage("claude-1", at(6, 2), 2_000_000), cacheRead: 0 });
    const before = analyzeWrapped(local, at(12, 20)).insights.cacheShare!.share;
    const { data } = mergeData(local, mini, [exportData(withThread(1_000_000), laptop)]);
    expect(data.codexCache.tokens).toBe(3_000_000);
    expect(data.codexCache.cacheRead).toBe(2_000_000);
    expect(before).toBeCloseTo(0.5);
    // Thread 1 once, thread 2 (only on the laptop) added: 2M cached of 5M.
    expect(analyzeWrapped(data, at(12, 20)).insights.cacheShare!.share).toBeCloseTo(0.4);
  });

  test("a commit from another time zone lands on this machine's day", () => {
    const when = Date.UTC(2026, 5, 30, 23, 30);
    const other = machine((d) => d.commits.push({ ...commit("tz", "app", when), day: "2026-07-01", hour: 8 }));
    const { data } = mergeData(machine(() => {}), mini, [parseExport(encodeExport(exportData(other, laptop)))]);
    const c = data.commits.find((x) => x.hash === "tz")!;
    expect(c.hour).toBe(new Date(when).getHours());
  });
});

describe("remote collection", () => {
  test("host names cannot smuggle options or shell", () => {
    for (const bad of ["-oProxyCommand=x", "a;b", "a b", "$(x)", "a'b", ""]) expect(HOST_PATTERN.test(bad)).toBe(false);
    for (const good of ["mac-mini", "user@box.example", "100.105.19.83", "jh_tokyo"]) expect(HOST_PATTERN.test(good)).toBe(true);
    expect(remoteScript("node - --export -")).not.toContain("'");
  });

  test("pins the remote side to this exact code", async () => {
    const npx = await remotePlan(2026, "1.41.0", "/nowhere/src/index.ts");
    expect(npx.stdin).toBeNull();
    expect(npx.command).toContain("npx -y @claudex-switch/wrapped@1.41.0 --export - --year 2026");
    await expect(remotePlan(2026, "latest", "/nowhere/x.ts")).rejects.toThrow();
    // The bundle is an ES module: Node must read stdin as one (Node 18/20 default to CommonJS).
    await resetTestHome();
    const bundle = join(TEST_HOME, "pkg", "cli.js");
    await mkdir(join(TEST_HOME, "pkg"), { recursive: true });
    await writeFile(bundle, "export {};\n");
    const piped = await remotePlan(2026, "1.41.0", bundle);
    expect(piped.stdin).not.toBeNull();
    expect(piped.command).toContain("exec node --input-type=module - --export - --year 2026");
  });

  test("reads another machine's export over ssh", async () => {
    await resetTestHome();
    const exportFile = join(TEST_HOME, "remote.wrapped");
    const d = emptyData();
    d.usage.push(usage("r1", at(5, 1), 42, "/w/app"));
    d.projectOf = { "/w/app": "app" };
    await writeFile(exportFile, encodeExport(exportData(d, { id: "dddddddddddd", label: "remote", kind: "Linux" })));
    const fakeSsh = join(TEST_HOME, "fake-ssh");
    await writeFile(fakeSsh, `#!/bin/sh\ncat >/dev/null\nfor a in "$@"; do last="$a"; done\ncase "$last" in *"--export - --year 2026"*) cat "${exportFile}";; *) echo bad >&2; exit 3;; esac\n`);
    await chmod(fakeSsh, 0o755);
    const plan = { command: remoteScript("node - --export - --year 2026"), stdin: Buffer.from("// script") };
    const file = await collectRemote("box", plan, { ...process.env, CLAUDEX_WRAPPED_SSH: fakeSsh });
    expect(file.device.kind).toBe("Linux");
    expect(file.usage).toHaveLength(1);
    await expect(collectRemote("box", { command: "other", stdin: null }, { ...process.env, CLAUDEX_WRAPPED_SSH: fakeSsh })).rejects.toThrow("bad");
  });
});

describe("public page", () => {
  test("is static, self-contained and offers every way in", () => {
    const html = renderSite();
    expect(html).toContain("Content-Security-Policy");
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html.replace(/<script>[\s\S]*?<\/script>/g, "")).not.toMatch(/(src|href)="https?:\/\/(?!github\.com\/Holden-Lin\/claudex-switch)/);
    expect(html).toContain("npx @claudex-switch/wrapped");
    for (const lang of ["zh", "en", "ja"] as const) expect(AGENT_PROMPTS[lang]).toContain("npx -y @claudex-switch/wrapped --png");
    for (const sample of SAMPLE_CARDS) {
      for (const lang of ["zh", "en", "ja"] as const) {
        const card = { ...sample, lang, phrase: sample.phrase ? { ...sample.phrase, text: sample.phrase.text[lang] } : undefined };
        expect(kit.sanitize(card)).not.toBeNull();
        // An English visitor sees no Chinese or Japanese on a sample, quotation marks included.
        if (lang === "en") expect(kit.render(card).replace(/font-family=(["']).*?\1/g, "") + kit.shareText(card)).not.toMatch(/[\u3000-\u30ff\u4e00-\u9fff]/);
      }
    }
  });
});

describe("--png", () => {
  test("writes cards, share text and a summary; SVG when no browser is around", async () => {
    await resetTestHome();
    const dir = join(TEST_HOME, "cards");
    const previous = process.env.CLAUDEX_WRAPPED_BROWSER;
    process.env.CLAUDEX_WRAPPED_BROWSER = "none";
    const log = spyOn(console, "log").mockImplementation(() => {});
    const err = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(findRenderer()).toBeNull();
      await wrapped(["--png", dir, "--year", "2026", "--lang", "ja", "--nick", "tester"], "npx");
    } finally {
      log.mockRestore();
      err.mockRestore();
      if (previous === undefined) delete process.env.CLAUDEX_WRAPPED_BROWSER;
      else process.env.CLAUDEX_WRAPPED_BROWSER = previous;
    }
    const summary = JSON.parse(await readFile(join(dir, "summary.json"), "utf-8"));
    expect(summary.renderer).toBeNull();
    expect(summary.containsProjectNames).toBe(false);
    // The images and the report they come from are one output.
    expect(dirname(summary.report)).toBe(dir);
    expect(await readFile(summary.report, "utf-8")).toContain('data-id="share"');
    expect(summary.cards[0].lang).toBe("ja");
    expect(summary.cards[0].file).toEndWith(".svg");
    expect(await readFile(summary.cards[0].file, "utf-8")).toContain("@tester");
    expect(await readFile(join(dir, "share.txt"), "utf-8")).toContain("https://holden-lin.github.io/claudex-switch/wrapped/");
    await mkdir(dir, { recursive: true });
  });
});

describe("--serve", () => {
  test("only the owner, through Tailscale, with the secret path, reading", async () => {
    const server = createServer(reportHandler("tok123", "me@example.com", Buffer.from("<p>report</p>")));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const status = async (path: string, init: RequestInit = {}) => (await fetch(base + path, init)).status;
    try {
      const me = { "tailscale-user-login": "me@example.com" };
      expect(await status("/tok123/", { headers: me })).toBe(200);
      expect(await status("/tok123/")).toBe(404);
      expect(await status("/tok123/", { headers: { "tailscale-user-login": "other@example.com" } })).toBe(404);
      expect(await status("/wrong/", { headers: me })).toBe(404);
      expect(await status("/tok123/", { method: "POST", headers: me })).toBe(404);
    } finally {
      server.close();
    }
  });

  test("PNG check needs the exact size", () => {
    const png = Buffer.alloc(32);
    png.write("\x89PNG", 0, "latin1");
    png.writeUInt32BE(1080, 16);
    png.writeUInt32BE(1350, 20);
    expect(isPng(png, 1080, 1350)).toBe(true);
    expect(isPng(png, 1080, 1080)).toBe(false);
    expect(isPng(null, 1080, 1350)).toBe(false);
  });
});
