// Tiny read-only DOM helpers over parse5, so site parsers run on saved HTML in tests and on page.content() live.
import { parse } from 'parse5';

export interface El { tag: string; attrs: Record<string, string>; children: El[]; parent: El | null; text?: string }

type P5 = { nodeName: string; tagName?: string; value?: string; attrs?: { name: string; value: string }[]; childNodes?: P5[]; content?: P5 };

function convert(n: P5, parent: El | null): El {
  const el: El = { tag: n.nodeName === '#text' ? '#text' : (n.tagName ?? n.nodeName), attrs: {}, children: [], parent };
  if (n.nodeName === '#text') el.text = n.value ?? '';
  for (const a of n.attrs ?? []) el.attrs[a.name] = a.value;
  const kids = n.content?.childNodes ?? n.childNodes ?? []; // <template> keeps its children in .content
  el.children = kids.filter((k) => k.nodeName !== '#comment').map((k) => convert(k, el));
  return el;
}

export const parseHtml = (html: string): El => convert(parse(html) as unknown as P5, null);

export function* walk(el: El): Generator<El> {
  yield el;
  for (const c of el.children) yield* walk(c);
}

export const findAll = (root: El, pred: (e: El) => boolean): El[] => [...walk(root)].filter((e) => e.tag !== '#text' && pred(e));
export const find = (root: El, pred: (e: El) => boolean): El | null => findAll(root, pred)[0] ?? null;

/** Visible-ish text: script/style dropped, whitespace collapsed. */
export function textOf(el: El | null): string {
  if (!el) return '';
  const out: string[] = [];
  const rec = (e: El) => {
    if (e.tag === '#text') { out.push(e.text ?? ''); return; }
    if (e.tag === 'script' || e.tag === 'style' || e.tag === 'noscript') return;
    e.children.forEach(rec);
    if (/^(p|div|li|br|h\d|section|article|tr)$/.test(e.tag)) out.push(' ');
  };
  rec(el);
  return out.join('').replace(/\s+/g, ' ').trim();
}

export function closest(el: El, pred: (e: El) => boolean): El | null {
  for (let p: El | null = el; p; p = p.parent) if (p.tag !== '#text' && pred(p)) return p;
  return null;
}

/** Matches data-test / data-qa / data-cy attributes, the test hooks these sites ship. */
export const hook = (e: El, re: RegExp) => ['data-test', 'data-qa', 'data-cy', 'data-testid'].some((k) => e.attrs[k] !== undefined && re.test(e.attrs[k]));

export function titleOf(root: El): string {
  return textOf(find(root, (e) => e.tag === 'title'));
}
