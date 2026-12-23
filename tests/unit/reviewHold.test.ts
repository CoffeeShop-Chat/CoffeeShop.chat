import { describe, expect, it } from 'vitest';
import { pendingReportLimit, reviewDetail, shouldHold } from '../../server/reviewHold';

describe('review hold rule', () => {
  it('holds for any overdue urgent report', () => {
    expect(shouldHold({ pending: 1, overdueUrgent: 1 }, 50)).toBe(true);
    expect(shouldHold({ pending: 1, overdueUrgent: 1 }, 0)).toBe(true);
    expect(shouldHold({ pending: 1, overdueUrgent: 0 }, 50)).toBe(false);
  });

  it('holds above the backlog limit, and never when the limit is 0', () => {
    expect(shouldHold({ pending: 50, overdueUrgent: 0 }, 50)).toBe(false);
    expect(shouldHold({ pending: 51, overdueUrgent: 0 }, 50)).toBe(true);
    expect(shouldHold({ pending: 5000, overdueUrgent: 0 }, 0)).toBe(false);
  });

  it('reads the backlog limit, keeping 50 for anything that is not a whole number', () => {
    expect(pendingReportLimit(undefined)).toBe(50);
    expect(pendingReportLimit('')).toBe(50);
    expect(pendingReportLimit(' 120 ')).toBe(120);
    expect(pendingReportLimit('0')).toBe(0);
    for (const value of ['-1', '2.5', '1e3', 'many']) expect(pendingReportLimit(value)).toBe(50);
  });

  it('describes the queue with counts only', () => {
    expect(reviewDetail('held', { pending: 7, overdueUrgent: 2 })).toBe(
      'Reports waiting for review: 7. Urgent reports past their 24-hour deadline: 2. ' +
      'New sign-ups are paused and reopen when these are reviewed. Signed-in users are not affected.');
    expect(reviewDetail('released', { pending: 3, overdueUrgent: 0 })).toBe(
      'Reports waiting for review: 3. No urgent report is overdue. New sign-ups are open again.');
  });
});
