// Ashby hosted job boards: jobs.ashbyhq.com/<company>/<uuid>, form at …/application.
// Selectors checked against jobs.ashbyhq.com/ramp/34413f8d-…/application (fixtures/ashby.html): each question is a
// `.ashby-application-form-field-entry[data-field-path]` with a `label.ashby-application-form-question-title` (a hashed
// `_required_…` class marks required); system fields are `_systemfield_name|email|location|resume`.
// The page loads an invisible reCAPTCHA Enterprise; only a visible challenge stops the run.
import {
  byId, cleanLabel, closest, confirmationText, find, findAll, hasRequiredMark, isHiddenInput, onHost, optionsOf, parseHtml, q, SEGMENT, textOf,
  type AtsSiteModule, type FormField,
} from './common';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ashby: AtsSiteModule = {
  site: 'ASHBY',
  label: 'Ashby',
  applyUrl(u) {
    if (!onHost(u, ['jobs.ashbyhq.com'])) return null;
    const [company, id, tail, ...rest] = u.pathname.split('/').filter(Boolean);
    if (!company || !SEGMENT.test(decodeURIComponent(company).replace(/ /g, '-')) || !UUID.test(id ?? '') || rest.length || (tail && tail !== 'application')) return null;
    return `https://jobs.ashbyhq.com/${company}/${id.toLowerCase()}/application`;
  },
  formSelector: '#_systemfield_email, input[name="_systemfield_email"]',
  submitName: /^submit application$/i,

  scan(html) {
    const root = parseHtml(html);
    const out: FormField[] = [];
    for (const entry of findAll(root, (e) => /ashby-application-form-field-entry/.test(e.attrs.class ?? '') && !!e.attrs['data-field-path'])) {
      const path = entry.attrs['data-field-path'];
      const labelEl = find(entry, (e) => e.tag === 'label' && /question-title/.test(e.attrs.class ?? ''))
        ?? find(entry, (e) => e.tag === 'label');
      const raw = textOf(labelEl);
      const scope = `[data-field-path=${q(path)}]`;
      const controls = findAll(entry, (e) => (e.tag === 'input' && !isHiddenInput(e)) || e.tag === 'textarea' || e.tag === 'select');
      const required = /(^|\s)_required_/.test(labelEl?.attrs.class ?? '') || hasRequiredMark(raw) || controls.some((c) => c.attrs.required !== undefined);
      const base = { label: cleanLabel(raw), required };
      if (find(entry, (e) => /ashby-application-form-input-yesno(\s|$)/.test(e.attrs.class ?? ''))) {
        out.push({ ...base, kind: 'yesno', selector: scope, options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] });
        continue;
      }
      const c = controls[0];
      if (!c) continue;
      const type = (c.attrs.type ?? 'text').toLowerCase();
      const sel = c.attrs.id ? byId(c.attrs.id) : `${scope} ${c.tag}${c.attrs.role ? `[role=${q(c.attrs.role)}]` : `[type=${q(type)}]`}`;
      if (type === 'radio' || type === 'checkbox') {
        const group = controls.filter((x) => x.attrs.type === type);
        const options = group.map((x) => ({ label: textOf(closest(x, (e) => e.tag === 'label')) || x.attrs.value || '', value: x.attrs.value ?? '', selector: `${scope} input[value=${q(x.attrs.value ?? '')}]` }));
        out.push({ ...base, kind: type, selector: `${scope} input[type=${q(type)}]`, options });
        continue;
      }
      const kind = c.tag === 'textarea' ? 'textarea' : c.tag === 'select' ? 'select' : type === 'file' ? 'file' : c.attrs.role === 'combobox' ? 'combobox' : 'text';
      out.push({ ...base, kind, selector: sel, inputType: type === 'file' ? c.attrs.accept : type, options: c.tag === 'select' ? optionsOf(c) : [] });
    }
    return out;
  },

  confirmation(html) {
    return confirmationText(html, /thank(s| you) for applying|application (was |has been )?(successfully )?submitted|we('ve| have) received your application/i);
  },
};
