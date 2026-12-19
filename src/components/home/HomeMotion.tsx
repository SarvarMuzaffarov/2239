import React, { useEffect, useRef, useState } from 'react';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useInViewOnce<T extends HTMLElement>(threshold = 0.08) {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    if (prefersReducedMotion()) return true;
    return !('IntersectionObserver' in window);
  });

  useEffect(() => {
    if (inView) return;
    const node = ref.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold, rootMargin: '0px 0px -30px 0px' }
    );

    observer.observe(node);
    // Safety fallback so content is never trapped invisible on older WebViews
    const fallbackTimer = window.setTimeout(() => setInView(true), 1400);

    return () => {
      observer.disconnect();
      window.clearTimeout(fallbackTimer);
    };
  }, [inView, threshold]);

  return { ref, inView };
}

interface AnimatedRevealProps {
  children: React.ReactNode;
  delayMs?: number;
  className?: string;
}

export const AnimatedReveal: React.FC<AnimatedRevealProps> = ({
  children,
  delayMs = 0,
  className = '',
}) => {
  const { ref, inView } = useInViewOnce<HTMLDivElement>(0.06);

  return (
    <div
      ref={ref}
      style={delayMs > 0 ? { transitionDelay: `${delayMs}ms` } : undefined}
      className={`home-reveal ${inView ? 'home-reveal-visible' : ''} ${className}`}
    >
      {children}
    </div>
  );
};

interface CountUpNumberProps {
  value: number;
  durationMs?: number;
  active?: boolean;
  className?: string;
}

export const CountUpNumber: React.FC<CountUpNumberProps> = ({
  value,
  durationMs = 850,
  active = true,
  className = '',
}) => {
  const [display, setDisplay] = useState<number>(() =>
    prefersReducedMotion() ? value : 0
  );
  const lastValueRef = useRef<number>(value);

  useEffect(() => {
    if (!active) return;
    if (prefersReducedMotion() || value <= 0) {
      setDisplay(value);
      lastValueRef.current = value;
      return;
    }

    let rafId = 0;
    const startTime = performance.now();
    const startVal = lastValueRef.current !== value && display > 0 ? display : 0;
    lastValueRef.current = value;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Ease-out cubic for natural deceleration
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(startVal + (value - startVal) * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [value, durationMs, active]);

  return <span className={className}>{display}</span>;
};
