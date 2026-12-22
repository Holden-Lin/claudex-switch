import { describe, expect, test } from "bun:test";
import {
  isModelEffort,
  providerEffortLevels,
  resolveModelShorthand,
  splitModelEffort,
} from "../src/lib/model-shorthand";

describe("resolveModelShorthand", () => {
  test("expands a bare claude version into the opus series", () => {
    expect(resolveModelShorthand("claude", "4.8")).toBe("claude-opus-4-8");
    expect(resolveModelShorthand("claude", "4.7")).toBe("claude-opus-4-7");
    expect(resolveModelShorthand("claude", "4.6")).toBe("claude-opus-4-6");
  });

  test("accepts an explicit claude series prefix", () => {
    expect(resolveModelShorthand("claude", "opus-4.8")).toBe(
      "claude-opus-4-8",
    );
    expect(resolveModelShorthand("claude", "sonnet-4.6")).toBe(
      "claude-sonnet-4-6",
    );
    expect(resolveModelShorthand("claude", "haiku-4.5")).toBe(
      "claude-haiku-4-5",
    );
    expect(resolveModelShorthand("claude", "fable-5")).toBe("claude-fable-5");
    expect(resolveModelShorthand("claude", "opus4.8")).toBe("claude-opus-4-8");
    expect(resolveModelShorthand("claude", "sonnet5")).toBe("claude-sonnet-5");
    expect(resolveModelShorthand("claude", "fable5.1")).toBe(
      "claude-fable-5-1",
    );
  });

  test("expands a bare claude 5.x version into the opus series", () => {
    expect(resolveModelShorthand("claude", "5")).toBe("claude-opus-5");
    expect(resolveModelShorthand("claude", "5.1")).toBe("claude-opus-5-1");
  });

  test("expands opus 5.5", () => {
    expect(resolveModelShorthand("claude", "5.5")).toBe("claude-opus-5-5");
    expect(resolveModelShorthand("claude", "opus5.5")).toBe("claude-opus-5-5");
    expect(resolveModelShorthand("claude", "opus-5.5")).toBe("claude-opus-5-5");
    expect(resolveModelShorthand("claude", "5.6")).toBe("claude-opus-5-6");
  });

  test("maps a bare fable alias to the latest fable", () => {
    expect(resolveModelShorthand("claude", "fable")).toBe("claude-fable-5-2");
    expect(resolveModelShorthand("claude", "FABLE")).toBe("claude-fable-5-2");
  });

  test("keeps an explicit older fable version reachable", () => {
    expect(resolveModelShorthand("claude", "fable5.1")).toBe("claude-fable-5-1");
    expect(resolveModelShorthand("claude", "claude-fable-5-1")).toBe("claude-fable-5-1");
    expect(resolveModelShorthand("claude", "fable5.2")).toBe("claude-fable-5-2");
  });

  test("keeps versioned fable aliases pinned", () => {
    expect(resolveModelShorthand("claude", "fable5")).toBe("claude-fable-5");
    expect(resolveModelShorthand("claude", "fable-5")).toBe("claude-fable-5");
    expect(resolveModelShorthand("claude", "opus-5")).toBe("claude-opus-5");
  });

  test("expands a bare codex version into the gpt series", () => {
    expect(resolveModelShorthand("codex", "5.5")).toBe("gpt-5.5-sol");
    expect(resolveModelShorthand("codex", "5.4")).toBe("gpt-5.4-sol");
    expect(resolveModelShorthand("codex", "5")).toBe("gpt-5-sol");
  });

  test.each(["6.1", "6.2", "6", "5.6"])("bare Codex %s always selects sol", (version) => {
    expect(resolveModelShorthand("codex", version)).toBe(`gpt-${version}-sol`);
  });

  test("maps aliased codex versions to their full model id", () => {
    expect(resolveModelShorthand("codex", "5.6")).toBe("gpt-5.6-sol");
    expect(resolveModelShorthand("codex", "6")).toBe("gpt-6-sol");
    expect(resolveModelShorthand("codex", "gpt-5.6-sol")).toBe("gpt-5.6-sol");
    expect(resolveModelShorthand("codex", "gpt-5.6-luna")).toBe("gpt-5.6-luna");
  });

  test("named codex aliases track the newest generation of each tier", () => {
    expect(resolveModelShorthand("codex", "astra")).toBe("gpt-6.3-astra");
    expect(resolveModelShorthand("codex", "sol")).toBe("gpt-6.2-sol");
    expect(resolveModelShorthand("codex", "Sol")).toBe("gpt-6.2-sol");
    expect(resolveModelShorthand("codex", "luna")).toBe("gpt-6-luna");
    expect(resolveModelShorthand("codex", "terra")).toBe("gpt-6.1-terra");
    expect(resolveModelShorthand("codex", "Terra")).toBe("gpt-6.1-terra");
    expect(resolveModelShorthand("codex", "gpt-5.6-terra")).toBe("gpt-5.6-terra");
    expect(resolveModelShorthand("codex", "gpt-6-sol")).toBe("gpt-6-sol");
    expect(resolveModelShorthand("codex", "gpt-6.1-sol")).toBe("gpt-6.1-sol");
  });

  test("latest astra and sol aliases preserve older full model ids", () => {
    expect(resolveModelShorthand("codex", "Astra")).toBe("gpt-6.3-astra");
    expect(resolveModelShorthand("codex", "sol")).toBe("gpt-6.2-sol");
    expect(resolveModelShorthand("codex", "gpt-6-astra")).toBe("gpt-6-astra");
    expect(resolveModelShorthand("codex", "gpt-6.2-astra")).toBe("gpt-6.2-astra");
    expect(resolveModelShorthand("codex", "gpt-6.1-sol")).toBe("gpt-6.1-sol");
  });

  test("honors an explicitly typed gpt id verbatim", () => {
    expect(resolveModelShorthand("codex", "gpt-5.6")).toBe("gpt-5.6");
    expect(resolveModelShorthand("codex", "gpt5.6")).toBe("gpt-5.6");
  });

  test("accepts an explicit gpt prefix", () => {
    expect(resolveModelShorthand("codex", "gpt-5.5")).toBe("gpt-5.5");
    expect(resolveModelShorthand("codex", "gpt5.5")).toBe("gpt-5.5");
  });

  test("passes through fully qualified model ids unchanged", () => {
    expect(
      resolveModelShorthand("claude", "claude-sonnet-4-20250514"),
    ).toBe("claude-sonnet-4-20250514");
    expect(resolveModelShorthand("codex", "gpt-5-mini")).toBe("gpt-5-mini");
    expect(resolveModelShorthand("codex", "gpt-5-codex")).toBe("gpt-5-codex");
  });

  test("trims whitespace and preserves empty input", () => {
    expect(resolveModelShorthand("claude", "  4.8  ")).toBe(
      "claude-opus-4-8",
    );
    expect(resolveModelShorthand("codex", "")).toBe("");
  });
});

describe("splitModelEffort", () => {
  test("splits a trailing effort tier off the model", () => {
    expect(splitModelEffort("4.8 max")).toEqual({
      model: "4.8",
      effort: "max",
    });
    expect(splitModelEffort("5.6 XHigh")).toEqual({
      model: "5.6",
      effort: "xhigh",
    });
    const terra = splitModelEffort("terra high");
    expect(resolveModelShorthand("codex", terra.model)).toBe("gpt-6.1-terra");
    expect(terra.effort).toBe("high");
  });

  test("leaves non-effort suffixes untouched", () => {
    expect(splitModelEffort("4.8")).toEqual({ model: "4.8" });
    expect(splitModelEffort("gpt-5 turbo")).toEqual({ model: "gpt-5 turbo" });
  });
});

describe("isModelEffort", () => {
  test("recognizes effort tiers case-insensitively", () => {
    expect(isModelEffort("max")).toBe(true);
    expect(isModelEffort("XHIGH")).toBe(true);
    expect(isModelEffort("minimal")).toBe(true);
    expect(isModelEffort("ultra")).toBe(true);
    expect(isModelEffort("turbo")).toBe(false);
    expect(isModelEffort(undefined)).toBe(false);
  });
});

describe("providerEffortLevels", () => {
  test("claude and codex support different tiers", () => {
    expect(providerEffortLevels("claude").has("max")).toBe(true);
    expect(providerEffortLevels("claude").has("ultracode")).toBe(true);
    expect(providerEffortLevels("claude").has("minimal")).toBe(false);
    expect(providerEffortLevels("codex").has("minimal")).toBe(true);
    expect(providerEffortLevels("codex").has("max")).toBe(true);
    expect(providerEffortLevels("codex").has("ultra")).toBe(true);
    expect(providerEffortLevels("codex").has("ultracode")).toBe(false);
  });
});
