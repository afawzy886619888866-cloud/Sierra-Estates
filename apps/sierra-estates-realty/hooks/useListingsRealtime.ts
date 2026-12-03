'use client';

import { useEffect } from 'react';

export function useListingsRealtime(..._args: unknown[]) {
  useEffect(() => {
    // Realtime updates are a no-op in local in-memory mode.
    return;
  }, []);
}
