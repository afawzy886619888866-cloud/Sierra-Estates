'use client';

/**
 * Reveal-on-scroll + counter animation — port of initReveal()/initCounters()
 * in deploy/shared.js. Call once per page after content renders.
 */
import { useEffect } from 'react';

export function useReveal(deps: unknown[] = []) {
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('.rv:not(.in)'));

    if (reduce || !('IntersectionObserver' in window)) {
      nodes.forEach((el) => el.classList.add('in'));
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            // Visible HTML first. Motion adds depth, it never reveals hidden content.
            if (e.target instanceof HTMLElement && typeof e.target.animate === 'function') {
              const position = nodes.indexOf(e.target);
              e.target.animate([{ translate: '0 32px' }, { translate: '0 0' }], {
                duration: 850, delay: Math.min(position % 4, 3) * 100,
                easing: 'cubic-bezier(.16,1,.3,1)', fill: 'none',
              });
            }
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        });
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.06 }
    );
    nodes.forEach((el) => io.observe(el));

    // Safety net: anything already within the viewport gets revealed.
    const timer = window.setTimeout(() => {
      document.querySelectorAll<HTMLElement>('.rv:not(.in)').forEach((el) => {
        if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add('in');
      });
    }, 600);

    return () => {
      io.disconnect();
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export function useCounters(deps: unknown[] = []) {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('[data-count]'));
    if (!els.length) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !('IntersectionObserver' in window)) {
      els.forEach((el) => {
        const prefix = el.getAttribute('data-prefix') || '';
        const suffix = el.getAttribute('data-suffix') || '';
        const raw = el.getAttribute('data-count') || '';
        el.textContent = `${prefix}${raw}${suffix}`;
      });
      return;
    }

    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const el = e.target as HTMLElement;
        io.unobserve(el);
        const target = parseFloat(el.getAttribute('data-count') || '0');
        const prefix = el.getAttribute('data-prefix') || '';
        const suffix = el.getAttribute('data-suffix') || '';
        const dur = 1400;
        let start = 0;
        const step = (ts: number) => {
          if (!start) start = ts;
          const k = Math.min(1, (ts - start) / dur);
          const eased = 1 - Math.pow(1 - k, 3);
          const val = target * eased;
          const formatted = target % 1 ? val.toFixed(1) : Math.round(val).toLocaleString();
          el.textContent = `${prefix}${formatted}${suffix}`;
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }, { threshold: 0.3 });

    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
