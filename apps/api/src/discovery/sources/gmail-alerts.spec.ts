import { bodyText, GMAIL_QUERY, GmailAlertsSource, parseMessage, parseSubject, parseUpworkSubject, type GmailMessage } from './gmail-alerts';

const enc = (s: string) => Buffer.from(s).toString('base64url');
const msg = (id: string, subject: string, body: string, mimeType = 'text/plain', from = 'LinkedIn <jobalerts-noreply@linkedin.com>'): GmailMessage => ({
  id, internalDate: '1764979200000',
  payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }], parts: [{ mimeType, body: { data: enc(body) } }] },
});
const UPWORK = 'Upwork <donotreply@upwork.com>';

describe('gmail alert parsing', () => {
  it('reads common alert subjects', () => {
    expect(parseSubject('Senior Backend Engineer at Acme Ltd')).toEqual({ title: 'Senior Backend Engineer', company: 'Acme Ltd' });
    expect(parseSubject('Acme is hiring: Product Designer')).toEqual({ title: 'Product Designer', company: 'Acme' });
    expect(parseSubject('Data Analyst - Brac Bank - Dhaka')).toEqual({ title: 'Data Analyst', company: 'Brac Bank' });
    expect(parseSubject('Frontend Developer at Pathao and 5 more')).toEqual({ title: 'Frontend Developer', company: 'Pathao' });
  });

  it('refuses to guess on digest subjects', () => {
    expect(parseSubject('30 new jobs for you')).toBeNull();
    expect(parseSubject('Your weekly summary')).toBeNull();
  });

  it('extracts the LinkedIn job link from a plain-text body', () => {
    const lead = parseMessage(msg('m1', 'Senior Backend Engineer at Acme Ltd', 'View job: https://www.linkedin.com/comm/jobs/view/4012345678?trk=x\nRemote'));
    expect(lead).toMatchObject({ source: 'GMAIL_ALERTS', externalId: 'm1', title: 'Senior Backend Engineer', company: 'Acme Ltd', url: 'https://www.linkedin.com/comm/jobs/view/4012345678' });
    expect(lead!.postedAt).toEqual(new Date(1764979200000));
  });

  it('strips html and finds links in href', () => {
    const html = '<style>.x{}</style><p>Hi</p><a href="https://www.indeed.com/viewjob?jk=abc123">Data Analyst</a>';
    expect(bodyText(msg('m', 's', html, 'text/html').payload)).not.toContain('<');
    expect(parseMessage(msg('m2', 'Data Analyst - Brac Bank - Dhaka', html, 'text/html'))!.url).toBe('https://www.indeed.com/viewjob?jk=abc123');
  });

  it('leaves url null when no job link is present', () => {
    expect(parseMessage(msg('m3', 'QA Engineer at Shohoz', 'Open the app to see more.'))!.url).toBeNull();
  });
});

describe('upwork and himalayas alerts', () => {
  it('searches the new senders', () => {
    expect(GMAIL_QUERY).toContain('upwork.com');
    expect(GMAIL_QUERY).toContain('himalayas.app');
  });

  it('reads single-job Upwork subjects, keeping dashes in the title', () => {
    expect(parseUpworkSubject('New job: Shopify Developer - Theme Customization')).toBe('Shopify Developer - Theme Customization');
    expect(parseUpworkSubject('Job alert: "React Native app for clinic bookings"')).toBe('React Native app for clinic bookings');
    expect(parseUpworkSubject('5 new jobs match your saved search')).toBeNull();
    expect(parseUpworkSubject('New jobs: 12 matches for "react"')).toBeNull();
    expect(parseUpworkSubject('Your weekly earnings summary')).toBeNull();
  });

  it('takes the Upwork job link from an HTML alert and never invents a client', () => {
    const html = `<table><tr><td><a href="https://www.upwork.com/jobs/Shopify-Developer-Theme-Customization_~021862345678901234567/?referrer_url_path=%2Fab%2Ffind-work">Shopify Developer</a></td></tr>
      <tr><td>Hourly: $25-$40 · Intermediate · Est. time: 1 to 3 months</td></tr><tr><td><a href="https://www.upwork.com/nx/find-work/">See more jobs</a></td></tr></table>`;
    const lead = parseMessage(msg('u1', 'New job: Shopify Developer - Theme Customization', html, 'text/html', UPWORK));
    expect(lead).toMatchObject({
      source: 'GMAIL_ALERTS', externalId: 'u1', title: 'Shopify Developer - Theme Customization', company: 'Unknown',
      url: 'https://www.upwork.com/jobs/Shopify-Developer-Theme-Customization_~021862345678901234567/',
    });
  });

  it('accepts /jobs/~id and /freelance-jobs/apply/ links', () => {
    expect(parseMessage(msg('u2', 'New job: Data entry', 'Apply: https://www.upwork.com/jobs/~01abc123def456ghi7', 'text/plain', UPWORK))!.url).toBe('https://www.upwork.com/jobs/~01abc123def456ghi7');
    expect(parseMessage(msg('u3', 'New job: Logo design', 'https://www.upwork.com/freelance-jobs/apply/Logo-design_~01ff00ee11dd22cc33/', 'text/plain', UPWORK))!.url)
      .toBe('https://www.upwork.com/freelance-jobs/apply/Logo-design_~01ff00ee11dd22cc33/');
  });

  it('skips Upwork mail without a job link or with a digest subject', () => {
    expect(parseMessage(msg('u4', 'New job: Logo design', 'Open Upwork to see it: https://www.upwork.com/nx/find-work/', 'text/plain', UPWORK))).toBeNull();
    expect(parseMessage(msg('u5', '7 new jobs for you', 'https://www.upwork.com/jobs/~01abc123def456ghi7', 'text/plain', UPWORK))).toBeNull();
    // A look-alike sender is not Upwork: the generic parser finds no job pattern here.
    expect(parseMessage(msg('u6', 'New job: Logo design', 'https://www.upwork.com/jobs/~01abc123def456ghi7', 'text/plain', 'x <a@upwork.com.evil.test>'))?.url ?? null).toBeNull();
  });

  it('links Himalayas alerts to the job on Himalayas', () => {
    const body = 'Senior React Engineer at Marketfully\\nhttps://himalayas.app/companies/marketfully/jobs/senior-react-engineer?utm_source=alert';
    expect(parseMessage(msg('h1', 'Senior React Engineer at Marketfully', body, 'text/plain', 'Himalayas <jobs@himalayas.app>'))).toMatchObject({
      title: 'Senior React Engineer', company: 'Marketfully', url: 'https://himalayas.app/companies/marketfully/jobs/senior-react-engineer',
    });
  });
});

describe('GmailAlertsSource', () => {
  it('lists then fetches messages with the read-only token', async () => {
    const tokens = { accessToken: jest.fn(async () => ({ token: 't', provider: 'GOOGLE', externalId: 's', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] })) };
    const getJson = jest.fn(async (url: string) => url.includes('?q=')
      ? { status: 200, json: { messages: [{ id: 'm1' }, { id: 'bad/../id' }] } }
      : { status: 200, json: msg('m1', 'QA Engineer at Shohoz', 'x') });
    const src = new GmailAlertsSource(tokens as never, { getJson, postForm: jest.fn() } as never);
    const leads = await src.fetch({ keywords: [], remoteOnly: false, boards: [] }, { workspaceId: 'w', connectionId: 'c' });
    expect(tokens.accessToken).toHaveBeenCalledWith('w', 'c');
    expect(getJson).toHaveBeenCalledTimes(2);
    expect(leads).toHaveLength(1);
    expect(leads[0].title).toBe('QA Engineer');
  });

  it('needs a connection', async () => {
    const src = new GmailAlertsSource({} as never, {} as never);
    await expect(src.fetch({ keywords: [], remoteOnly: false, boards: [] }, { workspaceId: 'w' })).rejects.toThrow(/Gmail/);
  });
});
