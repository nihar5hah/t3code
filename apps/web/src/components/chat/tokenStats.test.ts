import { describe, expect, it } from "vite-plus/test";

import { EMPTY_TOKEN_STATS, cacheHitPercent, nextTokenStats } from "./tokenStats";

const start = {
  inputTokens: 10_000,
  cachedInputTokens: 9_000,
  outputTokens: 1,
  updatedAt: "2026-12-10T12:00:00.000Z",
};
const end = { ...start, outputTokens: 201, updatedAt: "2026-12-10T12:00:04.000Z" };
const nextCall = {
  ...end,
  inputTokens: 10_500,
  outputTokens: 1,
  updatedAt: "2026-12-10T12:00:09.000Z",
};

// Start and end samples of four real Claude calls, recorded from a live thread.
const recorded = [
  [323985, "13:48:52.405", 6],
  [323985, "13:48:58.068", 578],
  [326068, "13:49:00.396", 34],
  [326068, "13:49:04.535", 407],
  [326693, "13:49:06.369", 34],
  [326693, "13:49:08.623", 286],
  [327147, "13:49:10.480", 31],
  [327147, "13:49:10.836", 78],
] as const;

describe("nextTokenStats", () => {
  it("measures output growth between a call's start and end samples", () => {
    const afterStart = nextTokenStats(EMPTY_TOKEN_STATS, start);
    const afterEnd = nextTokenStats(afterStart, end);
    expect(afterEnd.tokensPerSecond).toBe(50);
    // A new call's first sample keeps the last measured speed.
    expect(nextTokenStats(afterEnd, nextCall).tokensPerSecond).toBe(50);
  });

  it("never invents a speed from one sample per call", () => {
    const first = nextTokenStats(EMPTY_TOKEN_STATS, end);
    expect(nextTokenStats(first, nextCall).tokensPerSecond).toBeNull();
  });

  it("keeps a tiny reply from swinging the speed", () => {
    const stats = recorded.reduce(
      (acc, [cached, time, outputTokens]) =>
        nextTokenStats(acc, {
          inputTokens: cached + 1000,
          cachedInputTokens: cached,
          outputTokens,
          updatedAt: `2026-12-10T${time}Z`,
        }),
      EMPTY_TOKEN_STATS,
    );
    // The last call alone ran at 132 tok/s; all four together ran 1244 tokens in 12.412 s.
    expect(stats.tokensPerSecond).toBeCloseTo(1244 / 12.412, 5);
  });

  it("forgets calls older than the last five", () => {
    let stats = EMPTY_TOKEN_STATS;
    for (let call = 0; call < 6; call += 1) {
      const t0 = Date.parse("2026-12-10T12:00:00Z") + call * 10_000;
      const sample = { inputTokens: 1000 + call, cachedInputTokens: 0 };
      // The first call runs at 10 tok/s, the next five at 100 tok/s.
      const tokens = call === 0 ? 10 : 100;
      stats = nextTokenStats(stats, {
        ...sample,
        outputTokens: 0,
        updatedAt: new Date(t0).toISOString(),
      });
      stats = nextTokenStats(stats, {
        ...sample,
        outputTokens: tokens,
        updatedAt: new Date(t0 + 1000).toISOString(),
      });
    }
    expect(stats.tokensPerSecond).toBe(100);
  });
});

describe("cacheHitPercent", () => {
  it("is cached input over total input", () => {
    expect(cacheHitPercent(start)).toBe(90);
    expect(cacheHitPercent({ ...start, inputTokens: 0 })).toBeNull();
    expect(cacheHitPercent(null)).toBeNull();
  });
});
