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
    expect(wrapped.name).toBe("claudex-wrapped");
    expect(wrapped.version).toBe(packageJson.version);
    expect(wrapped.dependencies).toBeUndefined();
  });
});
