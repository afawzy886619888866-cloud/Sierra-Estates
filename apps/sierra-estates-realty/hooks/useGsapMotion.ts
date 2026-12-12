"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

// Register ScrollTrigger once on the client
if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger);
}

/**
 * Isomorphic layout effect hook to avoid SSR hydration warnings in Next.js App Router.
 */
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface MaskedWordRevealOptions {
  /** Trigger on scroll into view (true) or immediately on mount (false). Default: true */
  scrollTriggered?: boolean;
  /** Stagger delay between words in seconds. Default: 0.045 */
  stagger?: number;
  /** Animation duration in seconds. Default: 0.85 */
  duration?: number;
  /** Initial delay in seconds. Default: 0.05 */
  delay?: number;
  /** ScrollTrigger start position. Default: "top 86%" */
  start?: string;
}

/**
 * Hook 1: Kinetic Masked Word Reveal
 * Attach `containerRef` to a heading/wrapper and place `data-gsap-word` on each
 * inner word `<span>` (wrapped in an `overflow-hidden inline-block` parent span).
 */
export function useMaskedWordReveal<T extends HTMLElement = HTMLElement>(
  options: MaskedWordRevealOptions = {}
): RefObject<T | null> {
  const containerRef = useRef<T | null>(null);
  const {
    scrollTriggered = true,
    stagger = 0.045,
    duration = 0.85,
    delay = 0.05,
    start = "top 86%",
  } = options;

  useIsomorphicLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const ctx = gsap.context(() => {
      const words = el.querySelectorAll<HTMLElement>("[data-gsap-word]");
      if (!words.length) return;

      gsap.set(words, {
        yPercent: 115,
        rotateX: -18,
        opacity: 0,
        transformOrigin: "50% 100%",
      });

      gsap.to(words, {
        yPercent: 0,
        rotateX: 0,
        opacity: 1,
        duration,
        delay,
        stagger,
        ease: "power4.out",
        ...(scrollTriggered
          ? {
              scrollTrigger: {
                trigger: el,
                start,
                once: true,
              },
            }
          : {}),
      });
    }, el);

    return () => ctx.revert();
  }, [scrollTriggered, stagger, duration, delay, start]);

  return containerRef;
}

export interface CounterRollUpOptions {
  /** Target numeric value (e.g., 62, 350, 1500, 1900) */
  endValue: number;
  /** Roll-up duration in seconds. Default: 1.8 */
  duration?: number;
  /** Optional prefix (e.g., "+") */
  prefix?: string;
  /** Optional suffix (e.g., "+", "%", "M") */
  suffix?: string;
  /** Decimal places to format. Default: 0 */
  decimals?: number;
  /** Format with thousands commas (e.g., 1,900). Default: true */
  useGrouping?: boolean;
  /** ScrollTrigger start position. Default: "top 88%" */
  start?: string;
}

/**
 * Hook 2: Animated Metric Counter Roll-Up
 * Attach `counterRef` to the `<span>` displaying the number.
 * Updates `textContent` directly via GSAP without triggering React re-renders.
 */
export function useCounterRollUp<T extends HTMLElement = HTMLSpanElement>(
  options: CounterRollUpOptions
): RefObject<T | null> {
  const counterRef = useRef<T | null>(null);
  const {
    endValue,
    duration = 1.8,
    prefix = "",
    suffix = "",
    decimals = 0,
    useGrouping = true,
    start = "top 88%",
  } = options;

  useIsomorphicLayoutEffect(() => {
    const el = counterRef.current;
    if (!el) return;

    const formatter = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping,
    });

    const ctx = gsap.context(() => {
      const proxy = { val: 0 };
      el.textContent = `${prefix}${formatter.format(0)}${suffix}`;

      gsap.to(proxy, {
        val: endValue,
        duration,
        ease: "power3.out",
        scrollTrigger: {
          trigger: el,
          start,
          once: true,
        },
        onUpdate: () => {
          el.textContent = `${prefix}${formatter.format(proxy.val)}${suffix}`;
        },
      });
    }, el);

    return () => ctx.revert();
  }, [endValue, duration, prefix, suffix, decimals, useGrouping, start]);

  return counterRef;
}

export interface MagneticTiltOptions {
  /** Maximum rotation in degrees along X and Y axes. Default: 6 */
  maxTilt?: number;
  /** Subtle scale boost on hover. Default: 1.015 */
  hoverScale?: number;
  /** CSS perspective distance in px. Default: 900 */
  perspective?: number;
}

/**
 * Hook 3: 3D Magnetic Card Tilt + Cursor Spotlight Coordinates
 * Uses `gsap.quickTo()` for silky 60fps pointer tracking and updates
 * `--spot-x` and `--spot-y` CSS variables for radial gold spotlight glows.
 */
export function useMagneticCardTilt<T extends HTMLElement = HTMLDivElement>(
  options: MagneticTiltOptions = {}
): RefObject<T | null> {
  const cardRef = useRef<T | null>(null);
  const { maxTilt = 6, hoverScale = 1.015, perspective = 900 } = options;

  useIsomorphicLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    // Disable 3D pointer tilt on touch-primary devices for clean scrolling
    const isTouchDevice =
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: coarse)").matches;
    if (isTouchDevice) return;

    const ctx = gsap.context(() => {
      gsap.set(el, {
        transformPerspective: perspective,
        transformStyle: "preserve-3d",
      });

      const rotateXTo = gsap.quickTo(el, "rotateX", {
        duration: 0.35,
        ease: "power3.out",
      });
      const rotateYTo = gsap.quickTo(el, "rotateY", {
        duration: 0.35,
        ease: "power3.out",
      });
      const scaleTo = gsap.quickTo(el, "scale", {
        duration: 0.35,
        ease: "power3.out",
      });

      const handlePointerMove = (e: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        const relX = e.clientX - rect.left;
        const relY = e.clientY - rect.top;

        // Normalized [-0.5, 0.5]
        const normX = relX / rect.width - 0.5;
        const normY = relY / rect.height - 0.5;

        rotateXTo(-normY * maxTilt * 2);
        rotateYTo(normX * maxTilt * 2);
        scaleTo(hoverScale);

        // Expose cursor position to CSS radial-gradient spotlight
        el.style.setProperty("--spot-x", `${relX}px`);
        el.style.setProperty("--spot-y", `${relY}px`);
      };

      const handlePointerLeave = () => {
        rotateXTo(0);
        rotateYTo(0);
        scaleTo(1);
      };

      el.addEventListener("pointermove", handlePointerMove);
      el.addEventListener("pointerleave", handlePointerLeave);

      return () => {
        el.removeEventListener("pointermove", handlePointerMove);
        el.removeEventListener("pointerleave", handlePointerLeave);
      };
    }, el);

    return () => ctx.revert();
  }, [maxTilt, hoverScale, perspective]);

  return cardRef;
}

/**
 * Helper utility to split a headline string into masked word spans
 * ready for `useMaskedWordReveal`.
 */
export function splitWordsForGsap(text: string): string[] {
  return text.trim().split(/\s+/);
}
