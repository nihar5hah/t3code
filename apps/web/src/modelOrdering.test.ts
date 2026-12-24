import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { recentModelRanks, sortProviderModelItems } from "@t3tools/client-runtime/model-ordering";

const codex = "codex" as ProviderInstanceId;
const claude = "claude" as ProviderInstanceId;
const now = Date.parse("2026-12-10T12:00:00Z");
const thread = (instanceId: ProviderInstanceId, model: string, daysAgo: number | null) => ({
  modelSelection: { instanceId, model },
  latestUserMessageAt: daysAgo === null ? null : new Date(now - daysAgo * 86_400_000).toISOString(),
});

describe("recentModelRanks", () => {
  it("ranks most recently used first and skips old or empty threads", () => {
    const ranks = recentModelRanks(
      [
        thread(claude, "opus", 1),
        thread(codex, "gpt", 5),
        thread(codex, "gpt", 6),
        thread(claude, "sonnet", 0),
        thread(claude, "haiku", 30),
        thread(claude, "fable", null),
      ],
      now,
    );
    expect([...ranks.keys()]).toEqual(["claude:sonnet", "claude:opus", "codex:gpt"]);
  });

  it("puts a model first as soon as it is the latest used, however often others ran", () => {
    // Opus ran in many threads; then this thread switched to Fable and ran after them.
    const opusThreads = [0.5, 0.4, 0.3, 0.2].map((days) => thread(claude, "opus", days));
    const ranks = recentModelRanks([...opusThreads, thread(claude, "fable", 0.1)], now);
    expect([...ranks.keys()]).toEqual(["claude:fable", "claude:opus"]);
  });

  it("gives every place to a model the picker can show", () => {
    // "sub2/opus" is an alias the picker has no row for; it must not take the only place.
    const ranks = recentModelRanks(
      [thread(claude, "sub2/opus", 1), thread(claude, "sub2/opus", 2), thread(claude, "opus", 3)],
      now,
      { limit: 1, isListed: (key) => key !== "claude:sub2/opus" },
    );
    expect([...ranks.keys()]).toEqual(["claude:opus"]);
  });

  it("puts ranked models first when sorting", () => {
    const items = [
      { instanceId: claude, slug: "opus" },
      { instanceId: codex, slug: "gpt" },
    ];
    const sorted = sortProviderModelItems(items, {
      recentRanks: new Map([["codex:gpt", 0]]),
    });
    expect(sorted.map((item) => item.slug)).toEqual(["gpt", "opus"]);
  });
});
