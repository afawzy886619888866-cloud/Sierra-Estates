'use client';

import { useEffect } from 'react';

export function useReveal(_deps?: unknown[]) {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const els = document.querySelectorAll('.rv');
    els.forEach((el) => el.classList.add('in'));
  }, [_deps]);
}
