type Child = Node | string | null | false;
type Props = Partial<Record<string, string | number | boolean | ((e: Event) => void)>>;

/** Tiny element helper: `on*` props become listeners, everything else an attribute. Text is never parsed as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v !== undefined) node.setAttribute(k, String(v));
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

export function text(node: Element, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

export function visible(node: HTMLElement, on: boolean): void {
  if (node.hidden === on) node.hidden = !on;
}
