import { confirmDialog } from './components.js';

/** A `?name=value` carried on the current hash route (the Admin search sends users to "/order?q=CED-…"). */
export function routeQuery(name: string): string | null {
  const search = window.location.hash.split('?')[1];
  return search ? new URLSearchParams(search).get(name) : null;
}

export type Route = { path: string; params: Record<string, string>; query: URLSearchParams };
type Handler = (route: Route, host: HTMLElement) => void | Promise<void>;

/**
 * Hash router: routes such as #/beranda or #/order/<id> keep the page shareable without server routes.
 * Every navigation mounts the matched view into a brand-new child of `container` instead of the previous
 * view's own element. If a previous view's async work (a slow fetch, a stray timer) resolves after the user
 * has already navigated away, it mounts onto its now-discarded, detached host — harmless — instead of
 * overwriting the page the user is currently looking at with stale or blank content.
 */
export function createRouter(container: HTMLElement, routes: Record<string, Handler>, fallback: string) {
  const compiled = Object.entries(routes).map(([pattern, handler]) => {
    const names: string[] = [];
    const source = pattern.replace(/:[A-Za-z_]+/g, (token) => { names.push(token.slice(1)); return '([^/]+)'; });
    return { regex: new RegExp('^' + source + '$'), names, handler };
  });
  let current = '';
  let dirty = false;
  let currentHash = window.location.hash;

  // Generic unsaved-form guard for page forms (Owner request, 28 Sep 2026): any edit inside a <form> of the current
  // view marks it dirty, submitting clears the mark, and leaving the view then asks first. Search/filter fields sit
  // outside forms or under [data-guard="off"], so they never trigger it.
  const markDirty = (event: Event) => {
    const target = event.target as HTMLElement | null;
    if (!target || !target.closest('form') || target.closest('[data-guard="off"]') || target.closest('dialog')) return;
    dirty = true;
  };
  container.addEventListener('input', markDirty);
  container.addEventListener('change', markDirty);
  container.addEventListener('submit', () => { dirty = false; });
  const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);

  async function mayLeave(): Promise<boolean> {
    if (!dirty) return true;
    const leave = await confirmDialog('Tinggalkan halaman ini?', 'Data yang sudah Anda isi belum tersimpan dan akan hilang jika Anda pindah halaman.', 'Ya, tinggalkan', true);
    if (leave) dirty = false;
    return leave;
  }

  function resolve(): Route {
    const raw = window.location.hash.replace(/^#/, '') || fallback;
    const [path = fallback, search = ''] = raw.split('?');
    return { path, params: {}, query: new URLSearchParams(search) };
  }

  async function run(): Promise<void> {
    const route = resolve();
    currentHash = window.location.hash;
    dirty = false;
    for (const entry of compiled) {
      const match = entry.regex.exec(route.path);
      if (!match) continue;
      entry.names.forEach((name, index) => { route.params[name] = decodeURIComponent(match[index + 1] ?? ''); });
      current = route.path;
      const host = document.createElement('div');
      // Every route change gets the same soft fade-in (ce-route-enter, ui.css) — one shared transition instead of
      // each view inventing its own, and it respects prefers-reduced-motion for free (global rule in ui.css).
      host.className = 'ce-route-enter';
      container.replaceChildren(host);
      await entry.handler(route, host);
      return;
    }
    navigate(fallback);
  }

  function navigate(path: string): void {
    if (window.location.hash === '#' + path) void mayLeave().then((ok) => { if (ok) void run(); });
    else window.location.hash = path;
  }

  const listener = () => {
    const target = window.location.hash;
    if (!dirty) { void run(); return; }
    // The hash already moved; put the old one back silently (replaceState never fires hashchange) while asking.
    window.history.replaceState(null, '', currentHash || '#');
    void mayLeave().then((ok) => {
      if (!ok) return;
      window.history.replaceState(null, '', target);
      void run();
    });
  };
  return {
    start(): void { window.addEventListener('hashchange', listener); void run(); },
    stop(): void { window.removeEventListener('hashchange', listener); window.removeEventListener('beforeunload', beforeUnload); },
    navigate,
    refresh(): void { void run(); },
    get path(): string { return current; },
  };
}
