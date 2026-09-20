export type Route = { path: string; params: Record<string, string>; query: URLSearchParams };
type Handler = (route: Route) => void | Promise<void>;

/** Hash router: routes such as #/beranda or #/order/<id> keep the page shareable without server routes. */
export function createRouter(routes: Record<string, Handler>, fallback: string) {
  const compiled = Object.entries(routes).map(([pattern, handler]) => {
    const names: string[] = [];
    const source = pattern.replace(/:[A-Za-z_]+/g, (token) => { names.push(token.slice(1)); return '([^/]+)'; });
    return { regex: new RegExp('^' + source + '$'), names, handler };
  });
  let current = '';

  function resolve(): Route {
    const raw = window.location.hash.replace(/^#/, '') || fallback;
    const [path = fallback, search = ''] = raw.split('?');
    return { path, params: {}, query: new URLSearchParams(search) };
  }

  async function run(): Promise<void> {
    const route = resolve();
    for (const entry of compiled) {
      const match = entry.regex.exec(route.path);
      if (!match) continue;
      entry.names.forEach((name, index) => { route.params[name] = decodeURIComponent(match[index + 1] ?? ''); });
      current = route.path;
      await entry.handler(route);
      return;
    }
    navigate(fallback);
  }

  function navigate(path: string): void {
    if (window.location.hash === '#' + path) void run();
    else window.location.hash = path;
  }

  const listener = () => { void run(); };
  return {
    start(): void { window.addEventListener('hashchange', listener); void run(); },
    stop(): void { window.removeEventListener('hashchange', listener); },
    navigate,
    refresh(): void { void run(); },
    get path(): string { return current; },
  };
}
