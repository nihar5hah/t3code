import type { OrchestrationV2ProviderTurnTokenUsage } from "@t3tools/contracts/orchestrationV2";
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

/** A provider reporting once per call must wait for timing, even when two calls have equal inputs. */
export interface FinalStep {
  readonly seconds: number | null;
  /** OpenCode counts reasoning apart from output; Claude's and Codex's output include it. */
  readonly addsReasoning: boolean;
}

function callOutputTokens(usage: Usage, addsReasoning: boolean) {
  return (usage.outputTokens ?? 0) + (addsReasoning ? (usage.reasoningOutputTokens ?? 0) : 0);
}

/**
 * Claude reports a call at stream start and end with equal input counts; output growth over that
 * gap is its speed. OpenCode and Codex report once per finished call, so `finalStep` times their
 * final call. Speed is total tokens over total time for the last few calls.
 */
export function nextTokenStats(
  previous: TokenStats,
  usage: Usage | null,
  finalStep: FinalStep | null = null,
): TokenStats {
  const prior = previous.sample;
  if (usage && finalStep !== null) {
    if (finalStep.seconds === null || usage.updatedAt === previous.stepTimedAt) {
      return { ...previous, sample: usage };
    }
    const tokens = callOutputTokens(usage, finalStep.addsReasoning);
    if (tokens <= 0 || finalStep.seconds <= 0) {
      return { ...previous, sample: usage, stepTimedAt: usage.updatedAt };
    }
    return {
      ...withCall(previous, { tokens, seconds: finalStep.seconds }),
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

type TimedTurn = {
  readonly id: string;
  readonly status: string;
  readonly startedAt: DateTime.Utc | null;
  readonly tokenUsage?: Usage | undefined;
};

/**
 * Seconds of a completed turn's final model call: from the last other item's end (or the turn's
 * start) to the final reply's end. On real OpenCode turns this matched OpenCode's own per-call
 * timing within 2%, including the wait for the first token.
 */
export function finalStepSeconds(
  turn: TimedTurn | undefined,
  entries: ReadonlyArray<{
    readonly item: {
      readonly type: string;
      readonly phase?: string | undefined;
      readonly delivery?: string | undefined;
      readonly deferredWork?: unknown;
      readonly providerTurnId?: string | null | undefined;
      readonly completedAt?: DateTime.Utc | null | undefined;
    };
  }>,
): number | null {
  if (turn?.status !== "completed" || !turn.startedAt) return null;
  // Collapsed work can hide the last tool's end, leaving no reliable start for this call.
  if (entries.some(({ item }) => item.providerTurnId === turn.id && item.deferredWork)) return null;
  const ended = entries.flatMap(({ item }) =>
    item.providerTurnId === turn.id &&
    item.completedAt &&
    item.phase !== "commentary" &&
    item.phase !== "partial_answer" &&
    item.delivery !== "async"
      ? [{ type: item.type, at: DateTime.toEpochMillis(item.completedAt) }]
      : [],
  );
  const isReply = (type: string) => type === "assistant_message" || type === "proposed_plan";
  const end = Math.max(...ended.filter((e) => isReply(e.type)).map((e) => e.at));
  const start = Math.max(
    DateTime.toEpochMillis(turn.startedAt),
    ...ended
      .filter((e) => !isReply(e.type) && e.type !== "reasoning" && e.at < end)
      .map((e) => e.at),
  );
  if (turn.tokenUsage && Date.parse(turn.tokenUsage.updatedAt) < start) return null;
  return Number.isFinite(end) && end > start ? (end - start) / 1000 : null;
}

/** The final step to time for providers that report usage once per finished call, else null. */
export function finalStepFor(
  driver: string | undefined,
  ...args: Parameters<typeof finalStepSeconds>
): FinalStep | null {
  if (driver !== "opencode" && driver !== "codex") return null;
  return { seconds: finalStepSeconds(...args), addsReasoning: driver === "opencode" };
}

type TurnTotals = {
  readonly localCommand?: boolean | undefined;
  readonly usageStatus?: string | undefined;
  readonly inputTokens?: number | undefined;
  readonly cachedInputTokens?: number | undefined;
};

/** The latest completed turn's totals on a provider thread, such as Antigravity's per-turn usage. */
export function latestTurnTotals(
  turns: ReadonlyArray<{
    readonly providerThreadId: string | null;
    readonly completedAt: DateTime.Utc | null;
    readonly turnTokenUsage?: TurnTotals | undefined;
  }>,
  providerThreadId: string | undefined,
): TurnTotals | null {
  let latest: (typeof turns)[number] | undefined;
  for (const turn of turns) {
    if (turn.providerThreadId !== providerThreadId || !turn.completedAt) continue;
    if (turn.turnTokenUsage?.inputTokens === undefined) continue;
    if (!latest?.completedAt || DateTime.isGreaterThan(turn.completedAt, latest.completedAt)) {
      latest = turn;
    }
  }
  return latest?.turnTokenUsage ?? null;
}

export function cacheHitPercent(
  usage: Pick<Usage, "inputTokens" | "cachedInputTokens"> | null | undefined,
): number | null {
  if (!usage?.inputTokens || usage.cachedInputTokens === undefined) return null;
  if (usage.cachedInputTokens > usage.inputTokens) return null;
  return (usage.cachedInputTokens / usage.inputTokens) * 100;
}

/** Replay just this reply's saved counters. Elapsed time includes tools, speed uses the final call. */
export function responseStats(
  driver: string | undefined,
  turn: TimedTurn & {
    readonly completedAt: DateTime.Utc | null;
    readonly turnTokenUsage?: TurnTotals | undefined;
  },
  entries: Parameters<typeof finalStepSeconds>[1],
) {
  const totals = turn.turnTokenUsage;
  if (turn.status !== "completed" || totals?.localCommand) return null;
  const elapsed =
    turn.startedAt && turn.completedAt
      ? DateTime.toEpochMillis(turn.completedAt) - DateTime.toEpochMillis(turn.startedAt)
      : 0;
  // Claude's persisted sample has no streaming baseline. Time its last call like Codex.
  const seconds =
    driver === "claudeAgent"
      ? finalStepSeconds(turn, entries)
      : finalStepFor(driver, turn, entries)?.seconds;
  const tokens = turn.tokenUsage ? callOutputTokens(turn.tokenUsage, driver === "opencode") : 0;
  return {
    tokensPerSecond: seconds && tokens > 0 ? tokens / seconds : null,
    cacheHitPercent:
      cacheHitPercent(turn.tokenUsage) ??
      (totals?.usageStatus === "complete" ? cacheHitPercent(totals) : null),
    durationMs: elapsed > 0 ? elapsed : null,
  };
}

/**
 * Watches the thread's usage samples so the speed is ready whenever the details card opens.
 * Without live usage, as with Antigravity, the cache rate comes from the latest turn's totals.
 */
export function useTokenStats(
  usage: Usage | null,
  threadKey: string | null,
  finalStep: FinalStep | null = null,
  turnTotals: TurnTotals | null = null,
): TokenStatsView {
  const [state, setState] = useState<{ threadKey: string | null; stats: TokenStats }>(() => ({
    threadKey,
    stats: nextTokenStats(EMPTY_TOKEN_STATS, usage, finalStep),
  }));
  // Each sample is folded in once, during render, as React advises for derived state. A final
  // step can finish timing after its sample arrives, so an untimed sample is retried.
  if (state.threadKey !== threadKey) {
    setState({ threadKey, stats: nextTokenStats(EMPTY_TOKEN_STATS, usage, finalStep) });
  } else if (
    usage?.updatedAt !== state.stats.sample?.updatedAt ||
    (finalStep?.seconds != null && usage !== null && usage.updatedAt !== state.stats.stepTimedAt)
  ) {
    setState({ threadKey, stats: nextTokenStats(state.stats, usage, finalStep) });
  }
  return {
    tokensPerSecond: state.threadKey === threadKey ? state.stats.tokensPerSecond : null,
    cacheHitPercent: cacheHitPercent(usage) ?? cacheHitPercent(turnTotals),
  };
}
