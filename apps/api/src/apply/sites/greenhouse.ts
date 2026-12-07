// Greenhouse hosted job boards (job-boards.greenhouse.io, legacy boards.greenhouse.io which 301s there).
// Selectors checked against the public form at job-boards.greenhouse.io/gitlab/jobs/8771512002 (fixtures/greenhouse.html):
// every question is `<label id="<id>-label" for="<id>">`, required ones end in "*" or carry aria-required="true", resume and
// cover letter are `input[type=file]#resume|#cover_letter` inside `[role=group][aria-labelledby=upload-label-…]`.
import {
  byId, cleanLabel, confirmationText, find, findAll, hasRequiredMark, onHost, optionsOf, parseHtml, SEGMENT, textOf,
  type AtsSiteModule, type FormField,
} from './common';

const HOSTS = ['job-boards.greenhouse.io', 'boards.greenhouse.io', 'job-boards.eu.greenhouse.io', 'boards.eu.greenhouse.io'];

export const greenhouse: AtsSiteModule = {
  site: 'GREENHOUSE',
  label: 'Greenhouse',
  applyUrl(u) {
    if (!onHost(u, HOSTS)) return null;
    const [company, jobs, id, ...rest] = u.pathname.split('/').filter(Boolean);
    if (!company || jobs !== 'jobs' || !/^\d{1,20}$/.test(id ?? '') || rest.length || !SEGMENT.test(company) || company === 'embed') return null;
    const host = u.hostname.includes('.eu.') ? 'job-boards.eu.greenhouse.io' : 'job-boards.greenhouse.io';
    return `https://${host}/${company}/jobs/${id}`;
  },
  formSelector: 'form input#first_name, form input#email',
  submitName: /^submit application$/i,

  scan(html) {
    const root = parseHtml(html);
    const form = find(root, (e) => e.tag === 'form') ?? root;
    const out: FormField[] = [];
    for (const label of findAll(form, (e) => e.tag === 'label' && /-label$/.test(e.attrs.id ?? '') && !!e.attrs.for)) {
      const id = label.attrs.for;
      const control = find(form, (e) => e.attrs.id === id && /^(input|select|textarea)$/.test(e.tag));
      if (!control) continue;
      const raw = textOf(label);
      const required = hasRequiredMark(raw) || control.attrs['aria-required'] === 'true';
      const type = (control.attrs.type ?? 'text').toLowerCase();
      const kind = control.tag === 'textarea' ? 'textarea'
        : control.tag === 'select' ? 'select'
          : /select__input/.test(control.attrs.class ?? '') || control.attrs.role === 'combobox' ? 'combobox'
            : type === 'checkbox' ? 'checkbox' : type === 'file' ? 'file' : 'text';
      out.push({ label: cleanLabel(raw), required, kind, selector: byId(id), inputType: type, options: control.tag === 'select' ? optionsOf(control) : [] });
    }
    for (const group of findAll(form, (e) => e.attrs.role === 'group' && /^upload-label-/.test(e.attrs['aria-labelledby'] ?? ''))) {
      const input = find(group, (e) => e.tag === 'input' && e.attrs.type === 'file' && !!e.attrs.id);
      const heading = find(root, (e) => e.attrs.id === group.attrs['aria-labelledby']);
      if (!input) continue;
      const raw = textOf(heading);
      out.push({ label: cleanLabel(raw), required: group.attrs['aria-required'] === 'true' || hasRequiredMark(raw), kind: 'file', selector: byId(input.attrs.id), inputType: input.attrs.accept, options: [] });
    }
    // Multi-select questions render as a fieldset of checkboxes with a legend.
    for (const fs of findAll(form, (e) => e.tag === 'fieldset')) {
      const boxes = findAll(fs, (e) => e.tag === 'input' && (e.attrs.type === 'checkbox' || e.attrs.type === 'radio'));
      if (!boxes.length) continue;
      const raw = textOf(find(fs, (e) => e.tag === 'legend'));
      if (!raw) continue;
      const options = boxes.map((b) => ({ label: textOf(find(form, (e) => e.tag === 'label' && e.attrs.for === b.attrs.id)) || b.attrs.value || '', value: b.attrs.id ?? '' }))
        .filter((o) => o.value).map((o) => ({ ...o, selector: byId(o.value) }));
      out.push({ label: cleanLabel(raw), required: hasRequiredMark(raw) || fs.attrs['aria-required'] === 'true', kind: boxes[0].attrs.type === 'radio' ? 'radio' : 'checkbox', selector: options.map((o) => byId(o.value)).join(', '), options });
    }
    return out;
  },

  confirmation(html, url) {
    return confirmationText(html, /thank you for applying|application (has been |was )?(submitted|received)|we('ve| have) received your application/i)
      ?? (/\/confirmation\b/.test(url) ? 'Greenhouse showed its confirmation page' : null);
  },
};
