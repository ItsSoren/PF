import { useEffect, useState } from 'react';

export type ViewportLayoutMode = 'desktop' | 'mobile-portrait' | 'mobile-landscape';

export interface ViewportInfo {
  width: number;
  height: number;
  offsetTop: number;
  offsetLeft: number;
  isTouch: boolean;
  mode: ViewportLayoutMode;
  isMobile: boolean;
  isLandscape: boolean;
}

function syncCssViewportVars(width: number, height: number, offsetTop: number, offsetLeft: number): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  root.setProperty('--app-w', `${Math.round(width)}px`);
  root.setProperty('--app-h', `${Math.round(height)}px`);
  root.setProperty('--vv-top', `${Math.round(offsetTop)}px`);
  root.setProperty('--vv-left', `${Math.round(offsetLeft)}px`);
}

function readViewportInfo(): ViewportInfo {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 720,
      offsetTop: 0,
      offsetLeft: 0,
      isTouch: false,
      mode: 'desktop',
      isMobile: false,
      isLandscape: true,
    };
  }
  const vv = window.visualViewport;
  const width = Math.max(1, Math.round(vv?.width ?? window.innerWidth));
  const height = Math.max(1, Math.round(vv?.height ?? window.innerHeight));
  const offsetTop = Math.round(vv?.offsetTop ?? 0);
  const offsetLeft = Math.round(vv?.offsetLeft ?? 0);

  syncCssViewportVars(width, height, offsetTop, offsetLeft);

  const isTouch =
    window.matchMedia('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0;
  const isLandscape = width > height;
  // Classify handheld/compact touch screens (phones & small tablets) in portrait or short landscape
  const isMobile = (isTouch && (width < 1024 || height < 560)) || width < 768 || height < 460 || (width <= 960 && height <= 510);
  const mode: ViewportLayoutMode = !isMobile
    ? 'desktop'
    : isLandscape
      ? 'mobile-landscape'
      : 'mobile-portrait';

  return { width, height, offsetTop, offsetLeft, isTouch, mode, isMobile, isLandscape };
}

export function useViewportMode(): ViewportInfo {
  const [info, setInfo] = useState<ViewportInfo>(() => readViewportInfo());

  useEffect(() => {
    let rafId = 0;
    const timers: number[] = [];

    const flushSync = (resetScroll = false) => {
      if (resetScroll && (window.scrollX !== 0 || window.scrollY !== 0)) {
        window.scrollTo(0, 0);
      }
      const next = readViewportInfo();
      setInfo((prev) =>
        prev.width === next.width &&
        prev.height === next.height &&
        prev.offsetTop === next.offsetTop &&
        prev.offsetLeft === next.offsetLeft &&
        prev.mode === next.mode
          ? prev
          : next,
      );
      window.dispatchEvent(new Event('pulsar:viewport-sync'));
    };

    const scheduleSync = (resetScroll = false) => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => flushSync(resetScroll));
    };

    const onResize = () => scheduleSync(false);
    const onOrientationOrSettled = () => {
      // Safari iOS updates visualViewport & chrome bars asynchronously across 100-500ms after rotation
      scheduleSync(true);
      timers.forEach((id) => window.clearTimeout(id));
      timers.length = 0;
      for (const delay of [80, 220, 460]) {
        timers.push(window.setTimeout(() => flushSync(true), delay));
      }
    };

    const vv = window.visualViewport;
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onOrientationOrSettled, { passive: true });
    window.addEventListener('pageshow', onOrientationOrSettled, { passive: true });
    if (vv) {
      vv.addEventListener('resize', onResize, { passive: true });
      vv.addEventListener('scroll', onResize, { passive: true });
    }

    // Immediate post-mount sync so CSS vars match the initial visualViewport on iOS Safari
    flushSync(true);

    return () => {
      cancelAnimationFrame(rafId);
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onOrientationOrSettled);
      window.removeEventListener('pageshow', onOrientationOrSettled);
      if (vv) {
        vv.removeEventListener('resize', onResize);
        vv.removeEventListener('scroll', onResize);
      }
    };
  }, []);

  return info;
}
