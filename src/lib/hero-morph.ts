import { flushSync } from "react-dom";

/**
 * Wide-screen hero morph (D-126). Switching between the first hero layout and
 * the widened checker runs inside a same-document view transition: the card
 * grows to the left, the visitor's text slides with it and the hero copy fades
 * out, instead of the page snapping. Narrow screens, reduced motion and
 * browsers without view transitions switch at once.
 *
 * While `html[data-vp-morph]` is set, viper.css names the card, header and
 * accessibility launcher for the transition. `bare` drops the card's own frame
 * from the snapshots so the transition group can draw one frame that grows
 * smoothly; the frame comes back just before the end, when the morph has all
 * but settled and the live snapshot lines up with the group.
 */
const MORPH_MEDIA = "(min-width: 961px) and (prefers-reduced-motion: no-preference)";
/** Keep in sync with `::view-transition-group(vp-checker)` in viper.css. */
export const HERO_MORPH_MS = 480;
const BARE_MS = HERO_MORPH_MS - 80;

let activeMorph = 0;

export function morphHeroLayout(update: () => void): void {
  if (
    typeof document === "undefined" ||
    typeof document.startViewTransition !== "function" ||
    !window.matchMedia(MORPH_MEDIA).matches
  ) {
    update();
    return;
  }
  const root = document.documentElement;
  const morph = ++activeMorph;
  root.dataset.vpMorph = "bare";
  const dress = window.setTimeout(() => {
    if (morph === activeMorph) root.dataset.vpMorph = "on";
  }, BARE_MS);
  const settle = () => {
    window.clearTimeout(dress);
    // A newer morph may have replaced this one; leave its names in place.
    if (morph === activeMorph) delete root.dataset.vpMorph;
  };
  let transition: ViewTransition;
  try {
    transition = document.startViewTransition(() => flushSync(update));
  } catch {
    settle();
    update();
    return;
  }
  // A skipped transition rejects `ready`; the layout still switches.
  transition.ready.catch(() => undefined);
  transition.updateCallbackDone.catch(() => undefined);
  transition.finished.then(settle, settle);
}

export function resetHeroMorphForTests(): void {
  activeMorph = 0;
}
