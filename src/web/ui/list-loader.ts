/**
 * One loader for a list that also refreshes by itself (Cak Ed, 22 Des 2026: what waits for verification must show at once).
 * - `fresh`: a person opened the list or changed the tab or filter: the waiting state shows, and a failure is told.
 * - `page`: another page of the same list: the rows stay until the new ones are in, and a failure is told.
 * - `quiet`: a live refresh: nothing on screen moves unless the rows really changed, and a failure keeps the last list.
 * The newest request always wins, so a slow refresh for the tab someone just left never replaces the tab they are on.
 */
export type LoadMode = 'fresh' | 'page' | 'quiet';

export function createListLoader<T>(parts: { read: () => Promise<T>; wait: () => void; draw: (result: T) => void; fail: (error: unknown) => void }): (mode?: LoadMode) => Promise<void> {
  let newest = 0;
  let blank = true;
  let shown = '';
  return async (mode = 'fresh') => {
    const mine = ++newest;
    if (mode === 'fresh') { blank = true; parts.wait(); }
    try {
      const result = await parts.read();
      if (mine !== newest) return;
      const signature = JSON.stringify(result);
      if (mode === 'quiet' && !blank && signature === shown) return;
      parts.draw(result);
      blank = false;
      shown = signature;
    } catch (error) {
      if (mine === newest && (mode !== 'quiet' || blank)) { blank = true; parts.fail(error); }
    }
  };
}
