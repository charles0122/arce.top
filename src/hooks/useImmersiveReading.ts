import {useEffect} from 'react';

/** html class toggled while immersive reading is active */
export const IMMERSIVE_READING_CLASS = 'immersive-reading';

/** scrollY above this → enter immersive */
export const IMMERSIVE_ENTER_PX = 120;

/** scrollY at or below this → exit immersive (hysteresis vs enter) */
export const IMMERSIVE_EXIT_PX = 40;

/**
 * Pure transition for scroll + Esc-latch.
 * Esc sets escLatched=true and forces exit; latch clears only after scrollY <= EXIT,
 * so a still-scrolled page does not instantly re-enter on the next scroll event.
 */
export function computeImmersiveReadingTransition(
  scrollY: number,
  isImmersive: boolean,
  escLatched: boolean,
): {nextImmersive: boolean; nextEscLatched: boolean} {
  if (scrollY <= IMMERSIVE_EXIT_PX) {
    return {nextImmersive: false, nextEscLatched: false};
  }
  if (escLatched) {
    return {nextImmersive: false, nextEscLatched: true};
  }
  if (scrollY > IMMERSIVE_ENTER_PX) {
    return {nextImmersive: true, nextEscLatched: false};
  }
  // between EXIT and ENTER: keep current immersive bit
  return {nextImmersive: isImmersive, nextEscLatched: false};
}

function getScrollY(): number {
  return window.scrollY || document.documentElement.scrollTop || 0;
}

function setImmersiveClass(active: boolean): void {
  document.documentElement.classList.toggle(IMMERSIVE_READING_CLASS, active);
}

/**
 * Blog post page only: caller must mount this solely inside BlogPostPage.
 * No localStorage. Cleans listeners + class on unmount.
 */
export function useImmersiveReading(): void {
  useEffect(() => {
    let isImmersive = false;
    let escLatched = false;

    const apply = (): void => {
      const {nextImmersive, nextEscLatched} = computeImmersiveReadingTransition(
        getScrollY(),
        isImmersive,
        escLatched,
      );
      isImmersive = nextImmersive;
      escLatched = nextEscLatched;
      setImmersiveClass(isImmersive);
    };

    const onScroll = (): void => {
      apply();
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      escLatched = true;
      isImmersive = false;
      setImmersiveClass(false);
    };

    apply();
    window.addEventListener('scroll', onScroll, {passive: true});
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('keydown', onKeyDown);
      document.documentElement.classList.remove(IMMERSIVE_READING_CLASS);
    };
  }, []);
}
