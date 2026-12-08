import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";

// Inside `<alias> --run`, Claude Code exports CLAUDE_SECURESTORAGE_CONFIG_DIR /
// CLAUDE_CONFIG_DIR for that alias's private credential store, and any shell
// opened from the session (`!`, the Bash tool) inherits them. A `claude`
// child spawned with the inherited env therefore reads, logs out of, and logs
// into *that alias's* store. `add` once did exactly that: logging in a new
// account overwrote another alias's tokens. Every direct `claude` spawn must
// pass an explicit env (see globalClaudeAuthEnv for the global store).

const SRC = join(import.meta.dir, "..", "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith(".ts") ? [path] : [];
  });
}

// The argument list of a call starting at `open` (index of its "(").
function callArgs(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

describe("claude child processes", () => {
  test("every claude child process gets an explicit env", () => {
    const offenders: string[] = [];
    let found = 0;
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf-8");
      // Any call shaped like f("claude", [args...], ...): spawn, spawnSync,
      // and wrappers such as refresh's runLoginCommand.
      for (const match of text.matchAll(/\b\w+\(\s*"claude"\s*,\s*\[/g)) {
        found++;
        const args = callArgs(text, match.index! + match[0].indexOf("("));
        if (!/\benv\b|globalClaudeAuthEnv\(/.test(args)) {
          const line = text.slice(0, match.index).split("\n").length;
          offenders.push(`${file.slice(SRC.length + 1)}:${line}`);
        }
      }
    }
    expect(found).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
