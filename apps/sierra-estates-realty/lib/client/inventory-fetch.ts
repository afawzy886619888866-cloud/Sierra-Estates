export async function fetchInventory<T = unknown>(url = '/api/inventory?limit=300'): Promise<T | null> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) return null;
  return (await res.json()) as T;
}
