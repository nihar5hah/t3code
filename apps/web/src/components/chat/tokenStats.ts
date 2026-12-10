import type { OrchestrationV2ProviderTurnTokenUsage } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useState } from "react";

type Usage = Pick<
  OrchestrationV2ProviderTurnTokenUsage,
  "inputTokens" | "cachedInputTokens" | "outputTokens" | "reasoningOutputTokens" | "updatedAt"
>;

export interface TokenStats {
  readonly sample: Usage | null;
  /** `updatedAt` of the last sample timed by its final step, so it is timed once. */
  readonly stepTimedAt: string | null;
  /** The last few measured calls, newest last. */
  readonly recent: ReadonlyArray<{ readonly tokens: number; readonly seconds: number }>;
  readonly tokensPerSecond: number | null;
}

const SPEED_WINDOW = 5;
export const EMPTY_TOKEN_STATS: TokenStats = {
  sample: null,
  stepTimedAt: null,
  recent: [],
  tokensPerSecond: null,
};

/** What the thread details card shows for the latest model call. */
export interface TokenStatsView {
  readonly tokensPerSecond: number | null;
  readonly cacheHitPercent: number | null;
}

function withCall(previous: TokenStats, call: { tokens: number; seconds: number }) {
  const recent = [...previous.recent, call].slice(-SPEED_WINDOW);
  const total = recent.reduce(
    (sum, entry) => ({ tokens: sum.tokens + entry.tokens, seconds: sum.seconds + entry.seconds }),
    { tokens: 0, seconds: 0 },
  );
  return { recent, tokensPerSecond: total.tokens / total.seconds };
}

/**
 * Claude reports a call at stream start and end with equal input counts; output growth over that
 * gap is its speed. OpenCode reports once per turn, so `stepSeconds` times its final call. Speed
 * is total tokens over total time for the last few calls; Codex never yields one.
 */
export function nextTokenStats(
  previous: TokenStats,
  usage: Usage | null,
  stepSeconds: number | null = null,
): TokenStats {
  const prior = previous.sample;
  if (usage && stepSeconds !== null) {
    if (usage.updatedAt === previous.stepTimedAt) return { ...previous, sample: usage };
    // OpenCode counts reasoning apart from output; Claude's output already includes it.
    const tokens = (usage.outputTokens ?? 0) + (usage.reasoningOutputTokens ?? 0);
    if (tokens <= 0 || stepSeconds <= 0) {
      return { ...previous, sample: usage, stepTimedAt: usage.updatedAt };
    }
    return {
      ...withCall(previous, { tokens, seconds: stepSeconds }),
      sample: usage,
      stepTimedAt: usage.updatedAt,
    };
  }
  if (!usage || !prior || usage.inputTokens === undefined) {
    return { ...previous, sample: usage };
  }
  const sameCall =
    usage.inputTokens === prior.inputTokens && usage.cachedInputTokens === prior.cachedInputTokens;
  const tokens = (usage.outputTokens ?? 0) - (prior.outputTokens ?? 0);
  const seconds = (Date.parse(usage.updatedAt) - Date.parse(prior.updatedAt)) / 1000;
  if (!sameCall || tokens <= 0 || seconds <= 0) return { ...previous, sample: usage };
  return { ...previous, ...withCall(previous, { tokens, seconds }), sample: usage };
}

/**
 * Seconds of a completed turn's final model call: from the last other item's end (or the turn's
 * start) to the final reply's end. On real OpenCode turns this matched OpenCode's own per-call
 * timing within 2%, including the wait for the first token.
 */
export function finalStepSeconds(
  turn:
    | {
        readonly id: string;
        readonly status: string;
        readonly startedAt: DateTime.Utc | null;
      }
    | undefined,
  entries: ReadonlyArray<{
    readonly item: {
      readonly type: string;
      readonly providerTurnId?: string | null | undefined;
      readonly completedAt?: DateTime.Utc | null | undefined;
    };
  }>,
): number | null {
  if (turn?.status !== "completed" || !turn.startedAt) return null;
  const ended = entries.flatMap(({ item }) =>
    item.providerTurnId === turn.id && item.completedAt
      ? [{ type: item.type, at: DateTime.toEpochMillis(item.completedAt) }]
      : [],
  );
  const end = Math.max(...ended.filter((e) => e.type === "assistant_message").map((e) => e.at));
  const start = Math.max(
    DateTime.toEpochMillis(turn.startedAt),
    ...ended
      .filter((e) => e.type !== "assistant_message" && e.type !== "reasoning" && e.at < end)
      .map((e) => e.at),
  );
  return Number.isFinite(end) && end > start ? (end - start) / 1000 : null;
}

export function cacheHitPercent(usage: Usage | null): number | null {
  if (!usage?.inputTokens || usage.cachedInputTokens === undefined) return null;
  return (usage.cachedInputTokens / usage.inputTokens) * 100;
}

/** Watches the thread's usage samples so the speed is ready whenever the details card opens. */
export function useTokenStats(
  usage: Usage | null,
  threadKey: string | null,
  stepSeconds: number | null = null,
): TokenStatsView {
  const [state, setState] = useState<{ threadKey: string | null; stats: TokenStats }>(() => ({
    threadKey,
    stats: nextTokenStats(EMPTY_TOKEN_STATS, usage, stepSeconds),
  }));
  // Each sample is folded in once, during render, as React advises for derived state. A final
  // step can finish timing after its sample arrives, so an untimed sample is retried.
  if (state.threadKey !== threadKey) {
    setState({ threadKey, stats: nextTokenStats(EMPTY_TOKEN_STATS, usage, stepSeconds) });
  } else if (
    usage?.updatedAt !== state.stats.sample?.updatedAt ||
    (stepSeconds !== null && usage !== null && usage.updatedAt !== state.stats.stepTimedAt)
  ) {
    setState({ threadKey, stats: nextTokenStats(state.stats, usage, stepSeconds) });
  }
  return {
    tokensPerSecond: state.threadKey === threadKey ? state.stats.tokensPerSecond : null,
    cacheHitPercent: cacheHitPercent(usage),
  };
}
