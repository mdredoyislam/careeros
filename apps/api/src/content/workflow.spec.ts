import { availableActions, transition } from './workflow';

describe('post workflow', () => {
  it('lets members draft, edit and submit but not approve', () => {
    expect(transition('DRAFT', 'submit', 'MEMBER')).toEqual({ ok: true, to: 'PENDING_APPROVAL' });
    expect(transition('PENDING_APPROVAL', 'edit', 'MEMBER')).toEqual({ ok: true, to: 'DRAFT' });
    expect(transition('PENDING_APPROVAL', 'approve', 'MEMBER')).toMatchObject({ ok: false, code: 403 });
    expect(transition('PENDING_APPROVAL', 'reject', 'MEMBER')).toMatchObject({ ok: false, code: 403 });
  });
  it('lets admins and owners approve or reject pending posts only', () => {
    expect(transition('PENDING_APPROVAL', 'approve', 'ADMIN')).toEqual({ ok: true, to: 'APPROVED' });
    expect(transition('PENDING_APPROVAL', 'reject', 'OWNER')).toEqual({ ok: true, to: 'DRAFT' });
    expect(transition('DRAFT', 'approve', 'OWNER')).toMatchObject({ ok: false, code: 400 });
  });
  it('viewers can do nothing', () => {
    expect(availableActions('DRAFT', 'VIEWER')).toEqual([]);
    expect(transition('DRAFT', 'edit', 'VIEWER')).toMatchObject({ ok: false, code: 403 });
  });
  it('schedules only approved (or already scheduled) posts', () => {
    expect(transition('DRAFT', 'schedule', 'OWNER')).toMatchObject({ ok: false, code: 400, message: 'Only approved posts can be scheduled' });
    expect(transition('PENDING_APPROVAL', 'schedule', 'OWNER')).toMatchObject({ ok: false, code: 400 });
    expect(transition('APPROVED', 'schedule', 'MEMBER')).toEqual({ ok: true, to: 'SCHEDULED' });
    expect(transition('SCHEDULED', 'schedule', 'MEMBER')).toEqual({ ok: true, to: 'SCHEDULED' });
  });
  it('editing an approved post drops it back to draft; scheduled posts must be cancelled first', () => {
    expect(transition('APPROVED', 'edit', 'MEMBER')).toEqual({ ok: true, to: 'DRAFT' });
    expect(transition('SCHEDULED', 'edit', 'OWNER')).toMatchObject({ ok: false, code: 400 });
  });
  it('only the scheduler fires or fails, and only scheduled posts', () => {
    expect(transition('SCHEDULED', 'fire', null)).toEqual({ ok: true, to: 'READY' });
    expect(transition('SCHEDULED', 'fire', 'OWNER')).toMatchObject({ ok: false, code: 403 });
    expect(transition('CANCELLED', 'fire', null)).toMatchObject({ ok: false, code: 400 });
    expect(transition('SCHEDULED', 'fail', null)).toEqual({ ok: true, to: 'FAILED' });
    expect(transition('DRAFT', 'submit', null)).toMatchObject({ ok: false, code: 403 });
  });
  it('cancel is terminal', () => {
    expect(transition('SCHEDULED', 'cancel', 'MEMBER')).toEqual({ ok: true, to: 'CANCELLED' });
    expect(transition('CANCELLED', 'cancel', 'OWNER')).toMatchObject({ ok: false });
    expect(availableActions('CANCELLED', 'OWNER')).toEqual(['edit']);
  });
});
