// Plain, ATS-friendly resume HTML built server-side from CvContent, printed to PDF by the submitter. Every value is
// escaped: CV text is user input and the page is rendered in a real browser.
import type { CvContent } from '../jobs/match';
import { esc } from '../mail/templates';

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(s).filter(Boolean) : []);

const CSS = `
@page { size: A4; margin: 16mm 16mm 18mm; }
* { box-sizing: border-box; }
body { font-family: Helvetica, Arial, sans-serif; color: #111; font-size: 10.5pt; line-height: 1.4; margin: 0; }
h1 { font-size: 20pt; margin: 0 0 2pt; }
.headline { font-size: 11.5pt; color: #333; margin: 0 0 4pt; }
.contact { font-size: 9.5pt; color: #333; margin: 0 0 10pt; }
h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: .06em; border-bottom: 1px solid #999; padding-bottom: 2pt; margin: 12pt 0 6pt; }
.row { display: flex; justify-content: space-between; gap: 12pt; font-weight: 600; }
.sub { color: #444; font-size: 9.5pt; margin-bottom: 2pt; }
ul { margin: 2pt 0 8pt 14pt; padding: 0; } li { margin: 0 0 2pt; }
p { margin: 0 0 6pt; }`;

export function resumeHtml(cv: CvContent): string {
  const b = cv.basics ?? {};
  const contact = [s(b.email), s(b.phone), s(b.location), ...list(b.links)].filter(Boolean).map(esc).join(' · ');
  const exp = (cv.experience ?? []).map((e) => `
    <div class="row"><span>${esc(s(e.title))}${s(e.company) ? `, ${esc(s(e.company))}` : ''}</span><span>${esc([s(e.start), s(e.end)].filter(Boolean).join(' – '))}</span></div>
    ${s(e.location) ? `<div class="sub">${esc(s(e.location))}</div>` : ''}
    ${list(e.bullets).length ? `<ul>${list(e.bullets).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`).join('');
  const edu = (Array.isArray(cv.education) ? cv.education : []).map((raw) => {
    const e = (raw ?? {}) as Record<string, unknown>;
    return `<div class="row"><span>${esc(s(e.degree))}${s(e.school) ? `, ${esc(s(e.school))}` : ''}</span><span>${esc([s(e.start), s(e.end)].filter(Boolean).join(' – '))}</span></div>`;
  }).join('');
  const projects = (Array.isArray(cv.projects) ? cv.projects : []).map((raw) => {
    const p = (raw ?? {}) as Record<string, unknown>;
    return `<div class="row"><span>${esc(s(p.name))}</span><span>${esc(s(p.link))}</span></div>${list(p.bullets).length ? `<ul>${list(p.bullets).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  }).join('');
  const skills = list(cv.skills);
  const certs = list(cv.certifications);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(s(b.name) || 'Resume')}</title><style>${CSS}</style></head><body>
<h1>${esc(s(b.name))}</h1>${s(b.headline) ? `<p class="headline">${esc(s(b.headline))}</p>` : ''}<p class="contact">${contact}</p>
${s(cv.summary) ? `<h2>Summary</h2><p>${esc(s(cv.summary))}</p>` : ''}
${exp ? `<h2>Experience</h2>${exp}` : ''}
${skills.length ? `<h2>Skills</h2><p>${skills.map(esc).join(', ')}</p>` : ''}
${projects ? `<h2>Projects</h2>${projects}` : ''}
${edu ? `<h2>Education</h2>${edu}` : ''}
${certs.length ? `<h2>Certifications</h2><ul>${certs.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
</body></html>`;
}

/** The cover letter as its own page, for forms that only take it as a file. */
export function coverHtml(letter: string, name: string): string {
  const paras = letter.split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(name || 'Cover letter')}</title><style>${CSS} p { margin: 0 0 10pt; }</style></head><body>${paras}</body></html>`;
}
