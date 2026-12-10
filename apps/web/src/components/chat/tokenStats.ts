import type { OrchestrationV2ProviderTurnTokenUsage } from "@t3tools/contracts";
import { useState } from "react";

type Usage = Pick<
  OrchestrationV2ProviderTurnTokenUsage,
  "inputTokens" | "cachedInputTokens" | "outputTokens" | "updatedAt"
>;

export interface TokenStats {
  readonly sample: Usage | null;
  /** The last few measured calls, newest last. */
  readonly recent: ReadonlyArray<{ readonly tokens: number; readonly seconds: number }>;
  readonly tokensPerSecond: number | null;
}

const SPEED_WINDOW = 5;
export const EMPTY_TOKEN_STATS: TokenStats = { sample: null, recent: [], tokensPerSecond: null };

/** What the thread details card shows for the latest model call. */
export interface TokenStatsView {
  readonly tokensPerSecond: number | null;
  readonly cacheHitPercent: number | null;
}

/**
 * Claude reports a model call's usage when its stream starts and again when it ends, with the
 * same input counts; output growth over that gap is the generation speed. The shown speed is
 * total tokens over total time for the last few calls, so a tiny reply barely moves it. A sample
 * for a new call keeps the last speed. Codex reports once per call, so it never yields a speed.
 */
export function nextTokenStats(previous: TokenStats, usage: Usage | null): TokenStats {
  const prior = previous.sample;
  if (!usage || !prior || usage.inputTokens === undefined) {
    return { ...previous, sample: usage };
  }
  const sameCall =
    usage.inputTokens === prior.inputTokens && usage.cachedInputTokens === prior.cachedInputTokens;
  const tokens = (usage.outputTokens ?? 0) - (prior.outputTokens ?? 0);
  const seconds = (Date.parse(usage.updatedAt) - Date.parse(prior.updatedAt)) / 1000;
  if (!sameCall || tokens <= 0 || seconds <= 0) return { ...previous, sample: usage };
  const recent = [...previous.recent, { tokens, seconds }].slice(-SPEED_WINDOW);
  const total = recent.reduce(
    (sum, call) => ({ tokens: sum.tokens + call.tokens, seconds: sum.seconds + call.seconds }),
    { tokens: 0, seconds: 0 },
  );
  return { sample: usage, recent, tokensPerSecond: total.tokens / total.seconds };
}

export function cacheHitPercent(usage: Usage | null): number | null {
  if (!usage?.inputTokens || usage.cachedInputTokens === undefined) return null;
  return (usage.cachedInputTokens / usage.inputTokens) * 100;
}

/** Watches the thread's usage samples so the speed is ready whenever the details card opens. */
export function useTokenStats(usage: Usage | null, threadKey: string | null): TokenStatsView {
  const [state, setState] = useState<{ threadKey: string | null; stats: TokenStats }>({
    threadKey,
    stats: { ...EMPTY_TOKEN_STATS, sample: usage },
  });
  // Each sample is folded in once, during render, as React advises for derived state.
  if (state.threadKey !== threadKey) {
    setState({ threadKey, stats: { ...EMPTY_TOKEN_STATS, sample: usage } });
  } else if (usage?.updatedAt !== state.stats.sample?.updatedAt) {
    setState({ threadKey, stats: nextTokenStats(state.stats, usage) });
  }
  return {
    tokensPerSecond: state.threadKey === threadKey ? state.stats.tokensPerSecond : null,
    cacheHitPercent: cacheHitPercent(usage),
  };
}
