import { checkTransition, isEditable, nextStatuses, STATUSES } from './pipeline';

describe('application pipeline', () => {
  it('lets members request approval but only admins approve or reject', () => {
    expect(checkTransition('DRAFT', 'PENDING_APPROVAL', 'MEMBER')).toEqual({ ok: true });
    expect(checkTransition('PENDING_APPROVAL', 'APPROVED', 'MEMBER')).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(checkTransition('PENDING_APPROVAL', 'DRAFT', 'MEMBER', 'fix it')).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(checkTransition('PENDING_APPROVAL', 'APPROVED', 'ADMIN')).toEqual({ ok: true });
    expect(checkTransition('PENDING_APPROVAL', 'APPROVED', 'OWNER')).toEqual({ ok: true });
  });

  it('requires a note to reject', () => {
    expect(checkTransition('PENDING_APPROVAL', 'DRAFT', 'ADMIN')).toMatchObject({ ok: false, reason: 'note_required' });
    expect(checkTransition('PENDING_APPROVAL', 'DRAFT', 'ADMIN', '   ')).toMatchObject({ ok: false, reason: 'note_required' });
    expect(checkTransition('PENDING_APPROVAL', 'DRAFT', 'ADMIN', 'Tighten the intro')).toEqual({ ok: true });
  });

  it('reaches SUBMITTED only from APPROVED', () => {
    for (const from of STATUSES) {
      const r = checkTransition(from, 'SUBMITTED', 'OWNER');
      expect(r.ok).toBe(from === 'APPROVED');
    }
  });

  it('rejects illegal edges as illegal, regardless of role', () => {
    expect(checkTransition('DRAFT', 'APPROVED', 'OWNER')).toMatchObject({ ok: false, reason: 'illegal' });
    expect(checkTransition('DRAFT', 'DRAFT', 'OWNER')).toMatchObject({ ok: false, reason: 'illegal' });
    expect(checkTransition('REJECTED', 'DRAFT', 'OWNER')).toMatchObject({ ok: false, reason: 'illegal' });
    expect(checkTransition('WITHDRAWN', 'SUBMITTED', 'OWNER')).toMatchObject({ ok: false, reason: 'illegal' });
  });

  it('gives viewers no moves at all', () => {
    for (const from of STATUSES) expect(nextStatuses(from, 'VIEWER')).toEqual([]);
  });

  it('lists the moves each role can make', () => {
    expect(nextStatuses('PENDING_APPROVAL', 'MEMBER')).toEqual(['WITHDRAWN']);
    expect(nextStatuses('PENDING_APPROVAL', 'ADMIN')).toEqual(['APPROVED', 'DRAFT', 'WITHDRAWN']);
    expect(nextStatuses('APPROVED', 'MEMBER')).toContain('SUBMITTED');
  });

  it('only drafts are editable', () => {
    expect(STATUSES.filter(isEditable)).toEqual(['DRAFT']);
  });
});
