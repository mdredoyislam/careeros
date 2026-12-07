// Trimmed real-shape responses from each board. Shared by unit specs and the e2e fake DiscoveryHttp.
export const remotive = {
  'job-count': 2,
  jobs: [
    { id: 101, url: 'https://remotive.com/remote-jobs/software-dev/react-engineer-101', title: 'Senior React Engineer', company_name: 'Acme Remote',
      candidate_required_location: 'Worldwide', publication_date: '2026-12-01T10:00:00', description: '<p>We use <b>React</b> &amp; TypeScript.</p><script>alert(1)</script>' },
    { id: 102, url: 'javascript:alert(1)', title: '  ', company_name: 'No Title Co', candidate_required_location: 'USA', publication_date: '2026-12-01', description: 'x' },
    { id: 103, url: 'https://remotive.com/remote-jobs/103', title: 'Go Backend Developer', company_name: 'Gopher Inc',
      candidate_required_location: 'Europe', publication_date: 'not a date', description: '<p>Go and Kubernetes</p>' },
  ],
};

export const arbeitnow = {
  data: [
    { slug: 'react-dev-berlin-1', company_name: 'Berlin GmbH', title: 'React Developer', description: '<p>React, GraphQL</p>', remote: false,
      url: 'https://www.arbeitnow.com/jobs/react-dev-berlin-1', tags: [], job_types: [], location: 'Berlin', created_at: 1764583200 },
    { slug: 'koch-2', company_name: 'Restaurant', title: 'Koch (m/w/d)', description: 'Kochen', remote: false, url: 'https://www.arbeitnow.com/jobs/koch-2', location: 'Hamburg', created_at: 1764583200 },
  ],
};

export const greenhouse = {
  jobs: [
    { id: 4001, title: 'Frontend Engineer, React', absolute_url: 'https://boards.greenhouse.io/acme/jobs/4001', location: { name: 'Remote - US' },
      updated_at: '2026-11-30T12:00:00-05:00', first_published: '2026-11-20T12:00:00-05:00', company_name: 'Acme',
      content: '&lt;p&gt;Build &lt;strong&gt;React&lt;/strong&gt; apps&lt;/p&gt;' },
    { id: 4002, title: 'Accountant', absolute_url: 'https://boards.greenhouse.io/acme/jobs/4002', location: { name: 'NYC' }, content: 'Ledgers' },
  ],
};

export const lever = [
  { id: 'aaa-111', text: 'React Native Engineer', hostedUrl: 'https://jobs.lever.co/beta/aaa-111', categories: { location: 'Dhaka', commitment: 'Full-time' },
    workplaceType: 'remote', createdAt: 1764000000000, descriptionPlain: 'Ship React Native apps.', description: '<div>Ship</div>' },
  { id: 'bbb-222', text: 'Office Manager', hostedUrl: 'https://jobs.lever.co/beta/bbb-222', categories: { location: 'Dhaka' }, workplaceType: 'onsite', descriptionPlain: 'Run the office.' },
];

export const rss = `<?xml version="1.0"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Jobs</title>
<item><title><![CDATA[React Engineer (Remote)]]></title><link>https://feed.test/jobs/1</link><guid isPermaLink="false">job-1</guid>
<pubDate>Mon, 30 Nov 2026 09:00:00 GMT</pubDate><dc:creator>Feedly Co</dc:creator>
<description><![CDATA[<p>Work with <a href="javascript:x">React</a> &amp; Node</p><img src=x onerror=alert(1)>]]></description></item>
<item><title>Python Developer</title><link>https://feed.test/jobs/2</link><description>Django &lt;b&gt;stack&lt;/b&gt;</description></item>
<item><title></title><link>https://feed.test/jobs/3</link></item>
</channel></rss>`;

export const atom = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Jobs</title>
<entry><title type="html">Staff React Engineer &amp;amp; Lead</title><link rel="self" href="https://atom.test/self/1"/><link rel="alternate" href="https://atom.test/jobs/1"/>
<id>urn:uuid:1</id><updated>2026-11-29T08:00:00Z</updated><author><name>Atom Labs</name></author><summary>React &lt;em&gt;and&lt;/em&gt; design systems</summary></entry>
<entry><title>Data Analyst</title><link href="https://atom.test/jobs/2"/><id>urn:uuid:2</id><content type="html">&lt;p&gt;SQL&lt;/p&gt;</content></entry>
</feed>`;

// Ashby posting API (api.ashbyhq.com/posting-api/job-board/<board>): plain-text descriptions, isListed can hide a job.
export const ashby = {
  apiVersion: '1',
  jobs: [
    { id: '7458d4e9-da2e-47bd-98cb-adfda43d42b2', title: 'Senior Frontend Engineer (React)', department: 'Engineering', team: 'Product', employmentType: 'FullTime',
      location: 'Remote - European Union', secondaryLocations: [{ location: 'Spain' }], publishedAt: '2026-11-28T14:29:08.532+00:00', isListed: true, isRemote: true,
      workplaceType: 'Remote', jobUrl: 'https://jobs.ashbyhq.com/acme/7458d4e9-da2e-47bd-98cb-adfda43d42b2',
      applyUrl: 'https://jobs.ashbyhq.com/acme/7458d4e9-da2e-47bd-98cb-adfda43d42b2/application',
      descriptionHtml: '<p>Build <b>React</b> apps</p>', descriptionPlain: 'Build React apps with TypeScript.' },
    { id: 'b2', title: 'React Lead (hidden)', location: 'London', isListed: false, isRemote: false, jobUrl: 'https://jobs.ashbyhq.com/acme/b2', descriptionPlain: 'React' },
    { id: 'c3', title: 'Office Manager', location: 'London', publishedAt: '2026-11-20T09:00:00.000+00:00', isListed: true, isRemote: false, workplaceType: 'OnSite',
      jobUrl: 'https://jobs.ashbyhq.com/acme/c3', descriptionHtml: '<p>Run the office</p>', descriptionPlain: '' },
  ],
};

// Workable widget API (apply.workable.com/api/v1/widget/accounts/<account>?details=true).
export const workable = {
  name: 'Zego',
  description: '<p>Commercial motor insurance.</p>',
  jobs: [
    { title: 'React Native Developer', shortcode: 'C5803F4090', code: 'RN-1', employment_type: 'Full-time', telecommuting: true, department: 'Engineering',
      url: 'https://apply.workable.com/j/C5803F4090', shortlink: 'https://apply.workable.com/j/C5803F4090', application_url: 'https://apply.workable.com/j/C5803F4090/apply',
      published_on: '2026-12-02', created_at: '2026-12-01', country: 'United Kingdom', city: 'London', state: 'England',
      locations: [{ country: 'United Kingdom', countryCode: 'GB', city: 'London', region: 'England', hidden: false }],
      description: '<h3>About</h3><p>Ship <strong>React Native</strong> apps.</p>' },
    { title: 'Claims Handler', shortcode: '2A63F5AA84', telecommuting: false, url: 'https://apply.workable.com/j/2A63F5AA84', published_on: '2026-12-01',
      country: 'Greece', city: 'Athens', state: 'Attica', locations: [], description: '<p>Handle claims.</p>' },
  ],
};

// Jobicy unified endpoint (jobicy.com/api/jobs). Public access: keep the returned Jobicy URL as the link.
export const jobicy = {
  apiVersion: '2.4.1', jobCount: 2, nextCursor: null, hasMore: false, appliedFilters: { count: 50, tag: 'react' }, statusCode: 200, success: true,
  friendlyNotice: 'Please ensure Jobicy is clearly credited with a direct link to the source.',
  jobs: [
    { id: 167756, url: 'https://jobicy.com/jobs/167756-senior-react-engineer', jobSlug: '167756-senior-react-engineer', jobTitle: 'Senior React Engineer',
      companySlug: 'cresta', companyName: 'Cresta', companyLogo: false, jobIndustry: ['Software Engineering'], jobType: ['Full-Time'], jobGeo: 'Canada,  USA',
      jobLevel: 'Senior', jobExcerpt: 'Cresta builds AI for contact centers.', jobDescription: '<p><a href="https://jobicy.com/company/cresta">Cresta</a> uses React &amp; Go.</p>',
      pubDate: '2026-12-06T08:41:37+00:00', expiryDate: '2027-01-05T23:59:59+00:00' },
    { id: 167757, url: 'javascript:alert(1)', jobTitle: 'React Developer', companyName: 'Nowhere', jobGeo: 'Anywhere', jobExcerpt: 'React', jobDescription: '',
      pubDate: 'not a date' },
  ],
};

// Himalayas search API (himalayas.app/jobs/api/search?q=…). Empty locationRestrictions means worldwide.
export const himalayas = {
  updatedAt: 1796562457, offset: 0, limit: 20, totalCount: 2,
  jobs: [
    { title: 'Senior React Full-stack Developer', excerpt: 'Join a remote product team.', companyName: 'Marketfully', companySlug: 'marketfully',
      employmentType: 'Full Time', seniority: ['Senior'], locationRestrictions: [], timezoneRestrictions: [], categories: ['React'],
      description: '<h3>Role</h3><p>React and <em>Node</em>.</p>', pubDate: 1796562457, expiryDate: 1801746456,
      applicationLink: 'https://himalayas.app/companies/marketfully/jobs/senior-react-full-stack-developer?utm_source=api',
      guid: 'https://himalayas.app/companies/marketfully/jobs/senior-react-full-stack-developer' },
    { title: 'React Native Developer', excerpt: 'Mobile apps for clinics.', companyName: 'CFRA', locationRestrictions: ['India', 'Bangladesh'],
      description: '', pubDate: 1796560000, applicationLink: 'https://himalayas.app/companies/cfra/jobs/react-native-developer',
      guid: 'https://himalayas.app/companies/cfra/jobs/react-native-developer' },
  ],
};

// Remote OK (remoteok.com/api): element 0 is the legal notice, not a job.
export const remoteok = [
  { last_updated: 1796562004, legal: 'API Terms of Service: Please link back (with follow, and without nofollow!) to the URL on Remote OK and mention Remote OK as a source.' },
  { slug: 'remote-senior-react-engineer-ruvixx-1138621', id: '1138621', epoch: 1796475604, date: '2026-12-05T13:00:04+00:00', company: 'Ruvixx', position: 'Senior React Engineer',
    tags: ['react', 'typescript'], description: '<p><span>React and TypeScript</span></p><ul><li>Remote (LATAM)</li></ul>', location: 'Latin America',
    apply_url: 'https://remoteOK.com/remote-jobs/remote-senior-react-engineer-ruvixx-1138621', url: 'https://remoteOK.com/remote-jobs/remote-senior-react-engineer-ruvixx-1138621' },
  { slug: 'remote-react-developer-gno-1138620', id: '1138620', epoch: 1796474407, company: 'GNO Partners', position: 'React Developer', tags: ['react'],
    description: '<p>React work</p>', location: '', url: 'https://tracker.example/r?to=elsewhere' },
  { slug: 'remote-ppc-manager-1138619', id: '1138619', epoch: 1796473204, company: 'Ads Co', position: 'PPC Manager', description: '<p>Amazon ads</p>', location: 'Asia',
    url: 'https://remoteOK.com/remote-jobs/remote-ppc-manager-1138619' },
];

// bdjobs.com: search list (api.bdjobs.com) and one job's details. Field names and typos ("CompnayName") are theirs.
export const bdjobsSearch = {
  message: 'Success', statuscode: '1',
  data: [
    { Jobid: '1562428', jobTitle: 'Frontend Engineer, Next.js / React', companyName: 'Yemico INC', deadlineDB: '2026-12-31T00:00:00Z', publishDate: '2026-12-01T09:02:00Z',
      experience: 'At least 4 years', location: 'Anywhere in Bangladesh', jobContext: null, jobDescription: 'Bachelor of Science (BSc) in Computer Science', JobType: 'FullTime', WorkPlace: 'Office' },
    { Jobid: '1564000', jobTitle: 'React Developer (Remote)', companyName: 'Remote Co', publishDate: '2026-12-03T09:00:00Z', location: 'Dhaka', jobContext: '<p>React &amp; TypeScript</p>', WorkPlace: 'Home' },
    { Jobid: 'x"><script>', jobTitle: 'Bad id', companyName: 'Evil' },
    { Jobid: '1565000', jobTitle: '  ', companyName: 'No title' },
  ],
  premiumData: [{ Jobid: '1562428', jobTitle: 'Frontend Engineer, Next.js / React', companyName: 'Yemico INC' }],
  common: { total_records_found: 4 },
};
export const bdjobsDetail = {
  statuscode: '0', message: 'Success',
  data: [{
    JobId: '1562428', JobFound: 'True', CompnayName: 'Yemico INC', JobTitle: 'Frontend Engineer, Next.js / React',
    JobDescription: '<p><strong>Job Context:</strong></p><p>Build our <b>Next.js</b> storefront.</p>',
    SkillsRequired: 'Next.js, React.js, TypeScript, Tailwind CSS', experience: '<ul><li>At least 4 years</li></ul>',
    AdditionJobRequirements: '<ul><li>REST APIs</li></ul>', JobLocation: 'Anywhere in Bangladesh', JobNature: 'Full Time', JobWorkPlace: 'Work at office',
    JobSalaryRangeText: 'Negotiable', OnlineApply: 'True',
    ApplyEmail: 'Send your CV to the given email <a href="mailto:jobs@yemico.test">jobs@yemico.test</a> or Email your CV from <strong>My Bdjobs</strong> account',
  }],
};
