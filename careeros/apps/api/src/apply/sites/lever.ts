// Lever hosted postings: jobs.lever.co/<company>/<uuid>, form at …/apply.
// Selectors checked against jobs.lever.co/spotify/a7434f24-…/apply (fixtures/lever.html): each question is
// `li.application-question` with `.application-label` text ("✱" marks required) and controls addressed by `name`
// (name, email, phone, location, org, urls[LinkedIn], resume, cards[…][fieldN], surveysResponses[…]).
// The page always embeds an invisible hCaptcha; it only counts as a challenge once it becomes visible.
import {
  byName, cleanLabel, closest, confirmationText, find, findAll, hasRequiredMark, isHiddenInput, onHost, optionsOf, parseHtml, q, SEGMENT, textOf,
  type AtsSiteModule, type El, type FormField,
} from './common';

const HOSTS = ['jobs.lever.co', 'jobs.eu.lever.co'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function controlsOf(li: El) {
  return findAll(li, (e) => (e.tag === 'input' && !isHiddenInput(e)) || e.tag === 'textarea' || e.tag === 'select')
    .filter((e) => !!e.attrs.name && !/display:\s*none/.test(e.attrs.style ?? ''));
}

export const lever: AtsSiteModule = {
  site: 'LEVER',
  label: 'Lever',
  applyUrl(u) {
    if (!onHost(u, HOSTS)) return null;
    const [company, id, tail, ...rest] = u.pathname.split('/').filter(Boolean);
    if (!company || !SEGMENT.test(company) || !UUID.test(id ?? '') || rest.length || (tail && tail !== 'apply')) return null;
    return `https://${u.hostname.toLowerCase()}/${company}/${id.toLowerCase()}/apply`;
  },
  formSelector: 'form input[name="email"]',
  submitName: /^submit application$/i,

  scan(html) {
    const root = parseHtml(html);
    const form = find(root, (e) => e.tag === 'form') ?? root;
    const out: FormField[] = [];
    for (const li of findAll(form, (e) => e.tag === 'li' && /(^|\s)application-question(\s|$)/.test(e.attrs.class ?? ''))) {
      // Nested questions (a card inside a card) are handled at the innermost li.
      if (find(li, (e) => e !== li && e.tag === 'li' && /application-question/.test(e.attrs.class ?? ''))) continue;
      const controls = controlsOf(li);
      if (!controls.length) continue;
      const first = controls[0];
      const labelEl = find(li, (e) => /(^|\s)application-label(\s|$)/.test(e.attrs.class ?? ''));
      const raw = labelEl ? textOf(labelEl) : textOf(li).slice(0, 300);
      const type = (first.attrs.type ?? 'text').toLowerCase();
      const required = hasRequiredMark(raw) || controls.some((c) => c.attrs.required !== undefined);
      if (type === 'radio' || type === 'checkbox') {
        const name = first.attrs.name;
        const group = controls.filter((c) => c.attrs.name === name);
        const options = group.map((c) => ({ label: textOf(closest(c, (e) => e.tag === 'label')) || c.attrs.value || '', value: c.attrs.value ?? '', selector: `${byName(name)}[value=${q(c.attrs.value ?? '')}]` }));
        out.push({ label: cleanLabel(raw), required, kind: type, selector: byName(name), options });
        continue;
      }
      const kind = first.tag === 'textarea' ? 'textarea' : first.tag === 'select' ? 'select' : type === 'file' ? 'file'
        : /location-input/.test(first.attrs.class ?? '') ? 'combobox' : 'text';
      out.push({ label: cleanLabel(raw), required, kind, selector: byName(first.attrs.name), inputType: type, options: first.tag === 'select' ? optionsOf(first) : [] });
    }
    return out;
  },

  confirmation(html, url) {
    return confirmationText(html, /application submitted|thank(s| you) for applying|we('ve| have) received your application/i)
      ?? (/\/thanks\/?$/.test(new URL(url).pathname) ? 'Lever showed its thank-you page' : null);
  },
};
