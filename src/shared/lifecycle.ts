/** Whether this process is on its way out (SIGTERM received): read by /health/route so Caddy moves traffic away first. */
export function createLifecycle() {
  let draining = false;
  return { drain: () => { draining = true; }, draining: () => draining };
}
export type Lifecycle = ReturnType<typeof createLifecycle>;
