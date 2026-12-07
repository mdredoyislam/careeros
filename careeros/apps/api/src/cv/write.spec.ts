import { sample } from './cv.fixture';
import { guardWrite, writePrompt } from './write';

describe('guardWrite', () => {
  it('accepts a summary built from CV facts', () => {
    const c = sample();
    const r = guardWrite(c, 'summary', undefined, { summary: 'Frontend engineer building React and TypeScript products, focused on performance.', bullets: [] });
    expect(r.summary).toContain('React');
    expect(r.kept).toEqual([]);
  });

  it('keeps the original summary when the model invents a number', () => {
    const c = sample();
    const r = guardWrite(c, 'summary', undefined, { summary: 'Frontend engineer with 10 years of React experience.', bullets: [] });
    expect(r.summary).toBe(c.summary);
    expect(r.kept[0]).toMatch(/new number "10"/);
  });

  it('reverts only the bullets that add facts, one for one', () => {
    const c = sample();
    const r = guardWrite(c, 'experience', 0, { summary: '', bullets: [
      'Led 4 engineers rebuilding the merchant dashboard in React and TypeScript',
      'Reduced page load time by 38% through bundle splitting and API caching',
      'Built a Kubernetes service sending 2 million receipts monthly',
    ] });
    expect(r.bullets).toHaveLength(4);
    expect(r.bullets![0]).toMatch(/^Led 4 engineers/);
    expect(r.bullets![1]).toMatch(/^Reduced/);
    expect(r.bullets![2]).toBe(c.experience[0].bullets[2]);
    expect(r.bullets![3]).toBe(c.experience[0].bullets[3]);
    expect(r.kept).toHaveLength(1);
  });

  it('only sends the chosen entry for bullet rewrites', () => {
    const p = writePrompt(sample(), 'project', 0);
    expect(p).toContain('Taka Tracker');
    expect(p).not.toContain('bKash');
  });
});
