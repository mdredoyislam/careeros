// CV generation: Markdown -> styled HTML -> PDF (headless Chrome).
// Every template is ATS-safe: one column, real selectable text, standard fonts, standard headings,
// no tables, images, icons or text boxes. They differ only in typography and spacing.
import fs from 'node:fs';
import path from 'node:path';
import { Marked } from 'marked';
import { chromium } from 'playwright-core';
import { P } from './paths.mjs';
import { dropPrivate } from './ats.mjs';

const BASE = `
  * { box-sizing: border-box; }
  body { margin: 0; color: #1d232b; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  h1, h2, h3 { break-after: avoid; } li, h3 + ul { break-inside: avoid; }
  ul { padding: 0; } a { color: inherit; text-decoration: none; }
  h3 + p { margin-top: 0; }
`;

export const TEMPLATES = {
  modern: {
    label: 'Modern', blurb: 'Blue accent headings, clean sans-serif. Good default for tech roles.',
    css: `
      @page { size: A4; margin: 14mm 15mm; }
      body { font: 10.5pt/1.45 "Helvetica Neue", Helvetica, Arial, sans-serif; }
      h1 { font-size: 22pt; margin: 0 0 3px; letter-spacing: -.3px; color: #0f1b2d; }
      h1 + p { margin: 0 0 12px; color: #4a5563; font-size: 9.8pt; }
      h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: .9px; color: #0b5cad;
           border-bottom: 1.2px solid #c9d6e6; padding-bottom: 2px; margin: 14px 0 6px; }
      h3 { font-size: 10.8pt; margin: 9px 0 2px; color: #0f1b2d; }
      ul { margin: 3px 0 6px 15px; } li { margin: 1.5px 0; } p { margin: 3px 0; }
      strong { color: #0f1b2d; }`,
  },
  classic: {
    label: 'Classic', blurb: 'Serif type, centred header, black and white. Banks, corporates, bdjobs.',
    css: `
      @page { size: A4; margin: 16mm 17mm; }
      body { font: 10.8pt/1.42 Georgia, "Times New Roman", serif; color: #111; }
      h1 { font-size: 21pt; margin: 0 0 3px; text-align: center; font-weight: 700; letter-spacing: .4px; }
      h1 + p { margin: 0 0 12px; text-align: center; font-size: 9.8pt; color: #333; }
      h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: 1.4px; font-weight: 700;
           border-bottom: 1px solid #111; padding-bottom: 2px; margin: 14px 0 6px; }
      h3 { font-size: 10.8pt; margin: 8px 0 2px; }
      ul { margin: 3px 0 6px 17px; } li { margin: 1.5px 0; } p { margin: 3px 0; }`,
  },
  compact: {
    label: 'Compact', blurb: 'Tighter spacing to fit more on one page. Use when you have lots to say.',
    css: `
      @page { size: A4; margin: 10mm 12mm; }
      body { font: 9.6pt/1.36 Arial, Helvetica, sans-serif; }
      h1 { font-size: 18pt; margin: 0 0 1px; }
      h1 + p { margin: 0 0 7px; color: #444; font-size: 9pt; }
      h2 { font-size: 10pt; text-transform: uppercase; letter-spacing: .7px; color: #1f3a5f;
           background: #eef2f7; padding: 2px 6px; margin: 9px 0 4px; }
      h3 { font-size: 9.9pt; margin: 5px 0 1px; }
      ul { margin: 2px 0 4px 14px; } li { margin: .5px 0; } p { margin: 2px 0; }`,
  },
  minimal: {
    label: 'Minimal', blurb: 'Lots of white space, grey section labels. Design-leaning and startup roles.',
    css: `
      @page { size: A4; margin: 18mm 20mm; }
      body { font: 10.4pt/1.55 "Helvetica Neue", Helvetica, Arial, sans-serif; color: #222; }
      h1 { font-size: 24pt; margin: 0 0 4px; font-weight: 300; letter-spacing: -.5px; }
      h1 + p { margin: 0 0 16px; color: #666; font-size: 9.6pt; }
      h2 { font-size: 9pt; text-transform: uppercase; letter-spacing: 2px; color: #888; font-weight: 600; margin: 18px 0 6px; }
      h3 { font-size: 10.6pt; margin: 9px 0 2px; font-weight: 600; }
      ul { margin: 3px 0 6px 14px; } li { margin: 2px 0; } p { margin: 3px 0; }`,
  },
};

// Default template chosen in the dashboard; the agent uses it too.
const SETTINGS = () => path.join(P.data, 'cv-settings.json');
export function cvSettings() {
  try { return { template: 'modern', ...JSON.parse(fs.readFileSync(SETTINGS(), 'utf8')) }; } catch { return { template: 'modern' }; }
}
export function saveCvSettings(s) {
  const next = { ...cvSettings(), ...s };
  if (!TEMPLATES[next.template]) throw new Error('unknown template');
  fs.mkdirSync(P.data, { recursive: true });
  fs.writeFileSync(SETTINGS(), JSON.stringify(next, null, 2));
  return next;
}

export function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'cv';
}

// Raw HTML in the Markdown is escaped, so nothing in a CV can inject markup into the preview or PDF.
const md = new Marked({ renderer: { html: ({ text }) => text.replace(/</g, '&lt;') } });

// On screen (dashboard preview) draw an A4 sheet with a faint line where each page ends.
const SCREEN = `@media screen {
  html { background: #e6e9ef; }
  body { width: 210mm; min-height: 297mm; margin: 14px auto; padding: 15mm; background-color: #fff; box-shadow: 0 2px 14px rgba(0,0,0,.14);
         background-image: repeating-linear-gradient(to bottom, transparent 0 calc(297mm - 1px), #f3a8a8 calc(297mm - 1px) 297mm); }
}`;

export function cvHtml(markdown, template, { screen = false } = {}) {
  const t = TEMPLATES[template] || TEMPLATES[cvSettings().template] || TEMPLATES.modern;
  const clean = dropPrivate(markdown);
  const title = (clean.match(/^#\s+(.+)/m)?.[1] || 'CV').replace(/[<>&"]/g, '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} – CV</title>
<style>${BASE}${t.css}${screen ? SCREEN : ''}</style></head><body>${md.parse(clean)}</body></html>`;
}

export async function renderCv({ markdown, name, template }) {
  const base = slug(name);
  fs.mkdirSync(P.cvs, { recursive: true });
  const mdPath = path.join(P.cvs, `${base}.md`);
  const pdfPath = path.join(P.cvs, `${base}.pdf`);
  fs.writeFileSync(mdPath, markdown);
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  try {
    const page = await browser.newPage();
    await page.setContent(cvHtml(markdown, template), { waitUntil: 'load' });
    await page.pdf({ path: pdfPath, format: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally { await browser.close(); }
  return { mdPath, pdfPath, template: TEMPLATES[template] ? template : cvSettings().template };
}
