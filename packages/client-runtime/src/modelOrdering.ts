import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

export interface ModelSlugItem {
  readonly slug: string;
}

export interface ProviderModelItem extends ModelSlugItem {
  readonly instanceId: ProviderInstanceId;
}

export function providerModelKey(instanceId: ProviderInstanceId, slug: string): string {
  return `${instanceId}:${slug}`;
}

function rankByValue(values: ReadonlyArray<string>): ReadonlyMap<string, number> {
  return new Map(Arr.map(values, (value, index) => [value, index] as const));
}

function toSet(
  values: ReadonlySet<string> | ReadonlyArray<string> | undefined,
): ReadonlySet<string> {
  return values instanceof Set ? values : new Set(values ?? []);
}

function byOptionalRank<T>(rank: (item: T) => number | undefined): Order.Order<T> {
  return Order.mapInput(Order.Number, (item: T) => rank(item) ?? Number.POSITIVE_INFINITY);
}

function byTrueFirst<T>(predicate: (item: T) => boolean): Order.Order<T> {
  return Order.mapInput(Order.flip(Order.Boolean), predicate);
}

export function sortModelsForProviderInstance<T extends ModelSlugItem>(
  models: ReadonlyArray<T>,
  options?: {
    readonly modelOrder?: ReadonlyArray<string>;
    readonly favoriteModels?: ReadonlySet<string> | ReadonlyArray<string>;
    readonly groupFavorites?: boolean;
  },
): T[] {
  const modelOrder = options?.modelOrder ?? [];
  const favoriteModels = toSet(options?.favoriteModels);
  const orderBySlug = rankByValue(modelOrder);
  const originalOrder = rankByValue(Arr.map(models, (model) => model.slug));
  const orders: Array<Order.Order<T>> = [
    ...(options?.groupFavorites === true
      ? [byTrueFirst<T>((model) => favoriteModels.has(model.slug))]
      : []),
    byOptionalRank((model) => orderBySlug.get(model.slug)),
    byOptionalRank((model) => originalOrder.get(model.slug)),
  ];

  return Arr.sort(models, Order.combineAll(orders));
}

export function sortProviderModelItems<T extends ProviderModelItem>(
  items: ReadonlyArray<T>,
  options?: {
    readonly favoriteModelKeys?: ReadonlySet<string> | ReadonlyArray<string>;
    readonly groupFavorites?: boolean;
    readonly instanceOrder?: ReadonlyArray<ProviderInstanceId>;
    /** Model keys to show first, by rank, as `recentModelRanks` returns. */
    readonly recentRanks?: ReadonlyMap<string, number>;
  },
): T[] {
  const favoriteModelKeys = toSet(options?.favoriteModelKeys);
  const recentRanks = options?.recentRanks;
  const instanceOrder = new Map(
    Arr.map(options?.instanceOrder ?? [], (instanceId, index) => [instanceId, index] as const),
  );
  const originalOrder = rankByValue(
    Arr.map(items, (item) => providerModelKey(item.instanceId, item.slug)),
  );
  const orders: Array<Order.Order<T>> = [
    ...(recentRanks
      ? [byOptionalRank<T>((item) => recentRanks.get(providerModelKey(item.instanceId, item.slug)))]
      : []),
    ...(options?.groupFavorites === true
      ? [
          byTrueFirst<T>((item) =>
            favoriteModelKeys.has(providerModelKey(item.instanceId, item.slug)),
          ),
        ]
      : []),
    byOptionalRank((item) => instanceOrder.get(item.instanceId)),
    byOptionalRank((item) => originalOrder.get(providerModelKey(item.instanceId, item.slug))),
  ];

  return Arr.sort(items, Order.combineAll(orders));
}

/**
 * Ranks the models of threads with a message in the last `days` days, most threads first, then
 * the most recent message. Keeps the top `limit`.
 * ponytail: counts each thread once for its current model, so a thread that switched models
 * credits only the last one; record each pick if that ever skews the ranking.
 */
export function recentModelRanks(
  threads: ReadonlyArray<{
    readonly modelSelection: { readonly instanceId: ProviderInstanceId; readonly model: string };
    readonly latestUserMessageAt: string | null;
  }>,
  now: number,
  options?: { readonly days?: number; readonly limit?: number },
): ReadonlyMap<string, number> {
  const since = now - (options?.days ?? 14) * 86_400_000;
  const usage = new Map<string, { count: number; last: number }>();
  for (const thread of threads) {
    const at = thread.latestUserMessageAt ? Date.parse(thread.latestUserMessageAt) : Number.NaN;
    if (!(at >= since)) continue;
    const key = providerModelKey(thread.modelSelection.instanceId, thread.modelSelection.model);
    const seen = usage.get(key);
    usage.set(key, { count: (seen?.count ?? 0) + 1, last: Math.max(seen?.last ?? 0, at) });
  }
  const ranked = [...usage]
    .sort(([, a], [, b]) => b.count - a.count || b.last - a.last)
    .slice(0, options?.limit ?? 5);
  return new Map(ranked.map(([key], index) => [key, index] as const));
}
