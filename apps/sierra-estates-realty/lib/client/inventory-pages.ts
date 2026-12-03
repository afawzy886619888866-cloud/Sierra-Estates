import type { InventoryUnit } from '@/lib/inventory/types';

export class InventoryTraversalError extends Error {
  partial: { units: InventoryUnit[]; complete: boolean };
  resume: () => Promise<{ units: InventoryUnit[]; complete: boolean }>;
  constructor(
    message: string,
    partial: { units: InventoryUnit[]; complete: boolean },
    resumeFn?: () => Promise<{ units: InventoryUnit[]; complete: boolean }>,
  ) {
    super(message);
    this.partial = partial;
    this.resume = resumeFn ?? (async () => partial);
  }
}

export async function fetchInventoryResponse(
  url = '/api/inventory',
  init?: RequestInit,
): Promise<Response> {
  return fetch(url, { cache: 'no-store', ...init });
}

export async function loadInventoryPages(
  query = '',
  opts?: {
    signal?: AbortSignal;
    onProgress?: (progress: { units: InventoryUnit[]; complete: boolean }) => void;
  },
): Promise<{ units: InventoryUnit[]; complete: boolean }> {
  const sep = query ? (query.startsWith('?') ? query : `?${query}`) : '';
  const res = await fetch(`/api/inventory${sep}`, {
    signal: opts?.signal,
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new InventoryTraversalError(`HTTP ${res.status}`, { units: [], complete: false });
  }
  const data = await res.json();
  const units: InventoryUnit[] = Array.isArray(data?.units) ? data.units : [];
  const result = { units, complete: true };
  opts?.onProgress?.(result);
  return result;
}
