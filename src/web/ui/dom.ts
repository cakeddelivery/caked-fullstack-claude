export type Child = Node | string | number | null | undefined | false | readonly Child[];
type Attrs = Record<string, unknown>;

function append(parent: Node, child: Child): void {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) { for (const item of child) append(parent, item); return; }
  parent.appendChild(typeof child === 'object' && 'nodeType' in child ? child : document.createTextNode(String(child)));
}

/** Builds elements with textContent only. Data never reaches innerHTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = String(value);
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (value === true) element.setAttribute(key, '');
    else element.setAttribute(key, String(value));
  }
  for (const child of children) append(element, child);
  return element;
}

export function mount(node: Element, ...children: Child[]): void {
  // Content that replaces a loading skeleton eases in; a quiet refresh (no skeleton before it) swaps without any flash.
  const afterSkeleton = node.firstElementChild?.classList.contains('ce-skeleton') === true;
  node.replaceChildren();
  for (const child of children) append(node, child);
  if (afterSkeleton) for (const added of Array.from(node.children)) if (!added.classList.contains('ce-skeleton')) added.classList.add('ce-content-in');
}

const URL_RE = /(https?:\/\/[^\s]+)/g;
/** Splits plain text on http(s) URLs and turns each one into a real link, so a shared-location message (or any
 * chat text containing a link) is tappable. Never touches innerHTML — same text-node-only guarantee as `h`. */
export function linkify(text: string): Child[] {
  return text.split(URL_RE).map((part) => (/^https?:\/\//.test(part) ? h('a', { href: part, target: '_blank', rel: 'noopener noreferrer' }, part) : part));
}
export function el<T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error('Missing element ' + selector);
  return node;
}
