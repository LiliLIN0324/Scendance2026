import { describe, expect, it } from 'vitest';
import { eventOperationsSchema } from '../../../supabase/functions/_shared/event-operations-contract';
import { makeLayout } from '../room-organizer/lib/__testfixtures__/fixtures';
import { defaultDaySheetDay } from './day-sheet-export';

const shanghaiNow = '2026-12-04T10:00:00+08:00';
const today = '2026-12-04';
const futureDay = '2026-12-20';

const task = (plannedStartAt: string | null) => ({
  id: crypto.randomUUID(),
  title: '签到',
  phase: 'event' as const,
  ...(plannedStartAt ? { plannedStartAt } : {}),
});

describe('defaultDaySheetDay', () => {
  it('排期含今天时返回今天', () => {
    const layout = makeLayout({
      id: 'day-today',
      eventOperations: eventOperationsSchema.parse({ dataKind: 'real', tasks: [
        task('2026-12-04T14:00:00+08:00'),
        task('2026-12-20T09:00:00+08:00'),
      ] }),
    });
    expect(defaultDaySheetDay(layout, shanghaiNow)).toBe(today);
  });

  it('排期不含今天时返回最早的排期日', () => {
    const layout = makeLayout({
      id: 'day-first',
      eventOperations: eventOperationsSchema.parse({ dataKind: 'real', tasks: [
        task('2026-12-20T01:00:00+00:00'),
      ] }),
    });
    expect(defaultDaySheetDay(layout, shanghaiNow)).toBe(futureDay);
  });

  it('完全没有排期时回落今天', () => {
    const layout = makeLayout({
      id: 'day-empty',
      eventOperations: eventOperationsSchema.parse({ dataKind: 'real', tasks: [] }),
    });
    expect(defaultDaySheetDay(layout, shanghaiNow)).toBe(today);
  });

  it('任务未排计划开始时间时不计入候选日', () => {
    const layout = makeLayout({
      id: 'day-unscheduled',
      eventOperations: eventOperationsSchema.parse({ dataKind: 'real', tasks: [task(null)] }),
    });
    expect(defaultDaySheetDay(layout, shanghaiNow)).toBe(today);
  });

  it('生成时间无效时返回空串交给执行单报错', () => {
    const layout = makeLayout({ id: 'day-bad' });
    expect(defaultDaySheetDay(layout, 'not-a-date')).toBe('');
  });
});
