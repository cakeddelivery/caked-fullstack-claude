/** Something that only shows while the page is at rest: `moved()` hides it at once, and it comes back after `delay` ms without
 * another movement. `apply` runs only when the state changes. */
export function idleReveal(delay: number, apply: (shown: boolean) => void): { moved: () => void; stop: () => void } {
  let shown = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => { shown = true; apply(true); }, delay);
  };
  wait();
  return {
    moved: () => {
      if (stopped) return;
      if (shown) { shown = false; apply(false); }
      wait();
    },
    stop: () => { stopped = true; clearTimeout(timer); },
  };
}
