// Workable hosted careers pages: apply.workable.com/<account>/j/<shortcode>/, form at …/apply/.
// Selectors checked against apply.workable.com/blueground/j/DF694D45CA/apply/ (fixtures/workable.html): controls carry
// `aria-labelledby="<id>_label"` and `aria-required`, yes/no questions are `fieldset[role=radiogroup][data-ui=QA_…]`,
// file inputs carry `data-ui="resume"`, the cover letter is `textarea#cover_letter`. A hidden Turnstile container is
// always present; it only counts once visible.
import {
  byId, byName, cleanLabel, confirmationText, find, findAll, isHiddenInput, onHost, optionsOf, parseHtml, q, SEGMENT, textOf,
  type AtsSiteModule, type El, type FormField,
} from './common';

const CODE = /^[A-Z0-9]{6,16}$/i;
const stripOptional = (s: string) => s.replace(/\(optional\)/i, '').trim();

function labelFor(root: El, el: El): string {
  const ids = (el.attrs['aria-labelledby'] ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => textOf(find(root, (e) => e.attrs.id === id))).filter(Boolean)[0] ?? '';
}

export const workable: AtsSiteModule = {
  site: 'WORKABLE',
  label: 'Workable',
  applyUrl(u) {
    if (!onHost(u, ['apply.workable.com'])) return null;
    const parts = u.pathname.split('/').filter(Boolean);
    // Short links: /j/<code>[/apply] redirect to /<account>/j/<code>/; the host is re-checked after navigation.
    if (parts[0] === 'j' && CODE.test(parts[1] ?? '') && parts.length <= 3 && (!parts[2] || parts[2] === 'apply')) return `https://apply.workable.com/j/${parts[1]}/apply/`;
    const [account, j, code, tail, ...rest] = parts;
    if (!account || !SEGMENT.test(account) || j !== 'j' || !CODE.test(code ?? '') || rest.length || (tail && tail !== 'apply')) return null;
    return `https://apply.workable.com/${account}/j/${code}/apply/`;
  },
  formSelector: 'form input[name="email"]',
  submitName: /^submit application$/i,

  scan(html) {
    const root = parseHtml(html);
    const form = find(root, (e) => e.tag === 'form') ?? root;
    const out: FormField[] = [];
    const seenRadio = new Set<string>();
    for (const fs of findAll(form, (e) => e.tag === 'fieldset' && (e.attrs.role === 'radiogroup' || e.attrs.role === 'group'))) {
      const inputs = findAll(fs, (e) => e.tag === 'input' && (e.attrs.type === 'radio' || e.attrs.type === 'checkbox'));
      if (!inputs.length) continue;
      const type = inputs[0].attrs.type as 'radio' | 'checkbox';
      inputs.forEach((i) => i.attrs.name && seenRadio.add(i.attrs.name));
      const raw = labelFor(root, fs);
      const options = inputs.map((i) => {
        const wrapper = find(form, (e) => e.attrs.id === `wrapper_${i.attrs.id}`);
        return { label: textOf(find(form, (e) => e.attrs.id === `radio_label_${i.attrs.id}`)) || textOf(wrapper) || i.attrs.value || '', value: i.attrs.value ?? '', selector: wrapper ? byId(wrapper.attrs.id) : byId(i.attrs.id ?? '') };
      });
      const required = inputs.some((i) => i.attrs['aria-required'] === 'true' || i.attrs.required !== undefined);
      out.push({ label: cleanLabel(stripOptional(raw)), required, kind: type, selector: fs.attrs['data-ui'] ? `fieldset[data-ui=${q(fs.attrs['data-ui'])}]` : byName(inputs[0].attrs.name ?? ''), options });
    }
    for (const c of findAll(form, (e) => (e.tag === 'input' && !isHiddenInput(e)) || e.tag === 'textarea' || e.tag === 'select')) {
      const type = (c.attrs.type ?? 'text').toLowerCase();
      if ((type === 'radio' || type === 'checkbox') && seenRadio.has(c.attrs.name ?? '')) continue;
      if (c.attrs['aria-hidden'] === 'true' && type !== 'file') continue; // city/postcode/country mirrors of the address field
      if (type === 'search' || /^iti/.test(c.attrs.class ?? '') && type !== 'tel') continue;
      const raw = labelFor(root, c);
      if (!raw) continue;
      const kind = c.tag === 'textarea' ? 'textarea' : c.tag === 'select' ? 'select' : type === 'file' ? 'file' : type === 'checkbox' ? 'checkbox' : 'text';
      const selector = c.attrs['data-ui'] && type === 'file' ? `input[type=file][data-ui=${q(c.attrs['data-ui'])}]` : c.attrs.id ? byId(c.attrs.id) : byName(c.attrs.name ?? '');
      out.push({
        label: cleanLabel(stripOptional(raw)), required: c.attrs['aria-required'] === 'true' || c.attrs.required !== undefined,
        kind, selector, inputType: type === 'file' ? c.attrs.accept : type, options: c.tag === 'select' ? optionsOf(c) : [],
      });
    }
    return out;
  },

  confirmation(html) {
    return confirmationText(html, /thank(s| you) for (applying|your application)|application (has been |was )?(successfully )?(submitted|sent|received)/i);
  },
};
