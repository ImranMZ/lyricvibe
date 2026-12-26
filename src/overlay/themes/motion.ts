import type { EnterKind } from './tokens';
import type { ReducedMotionPref } from '../../core/storage';

export function prefersReducedMotion(mode: ReducedMotionPref): boolean {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export interface MotionSpec {
  enter: EnterKind;
  enterMs: number;
  exitMs: number;
  ease: string;
}

export function entranceFrames(kind: EnterKind, reduced: boolean): Keyframe[] {
  if (reduced) return [{ opacity: 0 }, { opacity: 1 }];
  switch (kind) {
    case 'slam':
      return [
        { opacity: 0, transform: 'translateY(28px) scale(.92)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' },
      ];
    case 'rise':
      return [
        { opacity: 0, transform: 'translateY(18px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ];
    case 'pop':
      return [
        { opacity: 0, transform: 'scale(.82)' },
        { opacity: 1, transform: 'scale(1.04)', offset: 0.68 },
        { opacity: 1, transform: 'scale(1)' },
      ];
    case 'slide':
      return [
        { opacity: 0, transform: 'translateX(28px)' },
        { opacity: 1, transform: 'translateX(0)' },
      ];
    case 'fade':
    default:
      return [{ opacity: 0 }, { opacity: 1 }];
  }
}

export function exitFrames(kind: EnterKind, reduced: boolean): Keyframe[] {
  if (reduced) return [{ opacity: 1 }, { opacity: 0 }];
  switch (kind) {
    case 'rise':
    case 'fade':
      return [
        { opacity: 1, transform: 'translateY(0)' },
        { opacity: 0, transform: 'translateY(-14px)' },
      ];
    case 'slide':
      return [
        { opacity: 1, transform: 'translateX(0)' },
        { opacity: 0, transform: 'translateX(-22px)' },
      ];
    default:
      return [
        { opacity: 1, transform: 'translateY(0) scale(1)' },
        { opacity: 0, transform: 'translateY(-12px) scale(.97)' },
      ];
  }
}

export function animateSafe(
  el: Element,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
): Animation | null {
  try {
    if (typeof (el as HTMLElement).animate !== 'function') return null;
    return el.animate(frames, options);
  } catch {
    return null;
  }
}
