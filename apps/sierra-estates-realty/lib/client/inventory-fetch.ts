import { fetchInventoryResponse } from './inventory-pages';
type InventoryPayload = {
  units?: unknown[];
  compoundCounts?: Record<string, number>;
  count?: number;
  [key: string]: unknown;
};

const INVENTORY_TTL_MS = 60_000;

const cache = new Map<string, { data: InventoryPayload; expiresAt: number }>();
const inFlight = new Map<string, Promise<InventoryPayload>>();

export async function fetchInventory<T = InventoryPayload>(
  query = '',
): Promise<T> {
  const url = query ? `/api/inventory${query}` : '/api/inventory';
  const now = Date.now();
  const cached = cache.get(url);

  if (cached && cached.expiresAt > now) {
    return cached.data as T;
  }

  const pending = inFlight.get(url);
  if (pending) return pending as Promise<T>;

  const request = fetchInventoryResponse(url)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Inventory request failed with ${response.status}`);
      }
      const data = (await response.json()) as InventoryPayload;
      cache.set(url, { data, expiresAt: Date.now() + INVENTORY_TTL_MS });
      return data as T;
    })
    .finally(() => {
      inFlight.delete(url);
    });

  inFlight.set(url, request as Promise<InventoryPayload>);
  return request as Promise<T>;
}
