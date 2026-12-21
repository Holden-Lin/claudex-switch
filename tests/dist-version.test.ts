import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import packageJson from "../package.json";

describe("dist bundle metadata", () => {
  test("keeps the committed dist version in sync with package.json", () => {
    const bundle = readFileSync("./dist/claudex-switch.js", "utf-8");
    const match = bundle.match(
      /name:\s*"claudex-switch",\s+version:\s*"([^"]+)"/,
    );

    expect(match?.[1]).toBe(packageJson.version);
  });
});

describe("claudex-wrapped package metadata", () => {
  test("is versioned with claudex-switch, so each release publishes the matching report", () => {
    const wrapped = JSON.parse(readFileSync("./packages/claudex-wrapped/package.json", "utf-8"));
    expect(wrapped.name).toBe("@claudex-switch/wrapped");
    expect(wrapped.publishConfig).toEqual({ access: "public" });
    expect(wrapped.bin).toEqual({ "claudex-wrapped": "cli.js" });
    expect(wrapped.version).toBe(packageJson.version);
    expect(wrapped.dependencies).toBeUndefined();
  });
});

describe("Wrapped command", () => {
  test("every user-facing file names the scoped npm command, not the old unscoped one", () => {
    const files = ["README.md", "README.en.md", "packages/claudex-wrapped/README.md", ".github/workflows/release.yml",
      "src/index.ts", "src/wrapped-cli.ts", "src/commands/wrapped.ts", "src/lib/wrapped/cards.ts", "src/lib/wrapped/story.ts"];
    for (const file of files) {
      expect({ file, old: /npx claudex-wrapped|"claudex-wrapped@/.test(readFileSync(file, "utf-8")) }).toEqual({ file, old: false });
    }
  });
});
