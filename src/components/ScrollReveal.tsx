import { ReactNode, useEffect, useRef, useState } from 'react';

interface ScrollRevealProps {
  children: ReactNode;
  className?: string;
  delayMs?: number;
}

/**
 * Bidirectional scroll-reveal wrapper:
 * - Animates smoothly upward when entering from below (scrolling down).
 * - Animates smoothly downward when re-entering from above (scrolling back up).
 */
export function ScrollReveal({ children, className = '', delayMs = 0 }: ScrollRevealProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [hiddenDirection, setHiddenDirection] = useState<'below' | 'above'>('below');

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisible(true);
      return;
    }

    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
          } else {
            // Determine whether the element scrolled off above or below the viewport
            setHiddenDirection(entry.boundingClientRect.top < 0 ? 'above' : 'below');
            setVisible(false);
          }
        }
      },
      {
        threshold: 0.08,
        rootMargin: '-20px 0px -20px 0px',
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const hiddenTransform =
    hiddenDirection === 'above'
      ? 'opacity-0 -translate-y-7 scale-[0.985]'
      : 'opacity-0 translate-y-7 scale-[0.985]';

  return (
    <div
      ref={ref}
      style={{ transitionDelay: visible ? `${delayMs}ms` : '0ms' }}
      className={`transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[transform,opacity] ${
        visible ? 'opacity-100 translate-y-0 scale-100' : hiddenTransform
      } ${className}`}
    >
      {children}
    </div>
  );
}
