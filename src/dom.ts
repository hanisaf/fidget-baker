type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, any> | null;
/** Tiny element builder. on* are listeners, everything else is a property or attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && !k.includes('-') && k !== 'list') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const put = (c: Child): void => { if (Array.isArray(c)) c.forEach(put); else if (c != null && c !== false) el.append(c instanceof Node ? c : String(c)); };
  put(kids);
  return el;
}
export function svg(markup: string): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstElementChild as SVGSVGElement;
}
