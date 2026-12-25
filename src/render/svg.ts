const NS = 'http://www.w3.org/2000/svg';
export type Attrs = Record<string, string | number>;

export function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, parent?: Element): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  set(node, attrs);
  parent?.append(node);
  return node;
}

export function set(node: Element, attrs: Attrs): void {
  for (const k in attrs) {
    const v = String(attrs[k]);
    if (node.getAttribute(k) !== v) node.setAttribute(k, v);
  }
}

export function show(node: SVGElement, visible: boolean): void {
  const v = visible ? '' : 'none';
  if (node.style.display !== v) node.style.display = v;
}

/** Reused nodes for things that come and go every frame. */
export class Pool<T extends SVGElement> {
  private readonly nodes: T[] = [];
  private used = 0;
  constructor(private readonly make: () => T, private readonly max: number) {}
  begin(): void {
    this.used = 0;
  }
  next(): T | null {
    if (this.used >= this.max) return null;
    const node = (this.nodes[this.used] ??= this.make());
    this.used++;
    show(node, true);
    return node;
  }
  end(): void {
    for (let i = this.used; i < this.nodes.length; i++) show(this.nodes[i]!, false);
  }
}

export const n = (x: number): number => Math.round(x * 100) / 100;
export const degrees = (a: number): number => n((a * 180) / Math.PI);
export const polar = (r: number, a: number): string => `${n(r * Math.cos(a))} ${n(r * Math.sin(a))}`;
export const arc = (r: number, a0: number, a1: number): string =>
  `M${polar(r, a0)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${polar(r, a1)}`;
