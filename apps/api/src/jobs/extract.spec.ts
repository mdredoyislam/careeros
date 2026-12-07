import { extractJob, htmlToText, sourceFor } from './extract';

describe('htmlToText', () => {
  it('drops scripts and styles, keeps structure and decodes entities', () => {
    const t = htmlToText('<html><head><title>x</title><style>p{}</style></head><body><script>alert(1)</script><h1>Role &amp; Co</h1><ul><li>One</li><li>Two&#39;s</li></ul></body></html>');
    expect(t).not.toMatch(/alert|p\{\}/);
    expect(t).toContain('Role & Co');
    expect(t).toContain("- Two's");
  });
});

describe('extractJob', () => {
  it('prefers JSON-LD JobPosting', () => {
    const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, {
      '@type': 'JobPosting', title: 'Backend Engineer', description: '<p>Build APIs with Node.js and PostgreSQL.</p>',
      hiringOrganization: { '@type': 'Organization', name: 'Acme Ltd' }, jobLocationType: 'TELECOMMUTE',
      jobLocation: { address: { addressLocality: 'Dhaka', addressCountry: 'BD' } },
      baseSalary: { currency: 'USD', value: { minValue: 3000, maxValue: 4000, unitText: 'MONTH' } },
    }] };
    const html = `<meta property="og:title" content="Wrong at Wrong"><script type="application/ld+json">${JSON.stringify(ld)}</script>`;
    expect(extractJob(html, 'https://x.test/j')).toMatchObject({
      title: 'Backend Engineer', company: 'Acme Ltd', location: 'Dhaka, BD', remote: true,
      description: 'Build APIs with Node.js and PostgreSQL.', salary: 'USD 3000–4000 / month',
    });
  });

  it('falls back to og:title "Role at Company" and the page text', () => {
    const html = '<meta property="og:title" content="Data Analyst at Globex | Jobs"><body><p>Analyse sales data in SQL and Excel.</p></body>';
    expect(extractJob(html, 'https://jobs.globex.test/1')).toMatchObject({ title: 'Data Analyst', company: 'Globex', remote: false, description: 'Analyse sales data in SQL and Excel.' });
  });

  it('survives malformed JSON-LD', () => {
    const html = '<script type="application/ld+json">{nope</script><title>Designer - Initech</title><p>Design things.</p>';
    expect(extractJob(html, 'https://initech.test')).toMatchObject({ title: 'Designer', company: 'Initech' });
  });
});

describe('sourceFor', () => {
  it('tags known boards by real hostname', () => {
    expect(sourceFor('https://www.linkedin.com/jobs/view/1')).toBe('LINKEDIN');
    expect(sourceFor('https://jobs.bdjobs.com/x')).toBe('BDJOBS');
    expect(sourceFor('https://linkedin.com.evil.test/')).toBe('URL');
  });
});
