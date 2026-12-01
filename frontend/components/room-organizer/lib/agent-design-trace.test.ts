import { expect, it } from 'vitest';
import { appendDesignStep, DESIGN_TRACE_LIMIT_NOTICE } from './agent-design-trace';

it('超过 20 步仍保留早期过程，没有过去只存十步的截断', () => {
  const steps = Array.from({ length: 25 }, (_, index) => `处理 ${index + 1}`)
    .reduce<string[]>((prior, step) => appendDesignStep(prior, step), []);
  expect(steps).toHaveLength(25);
  expect(steps[0]).toBe('处理 1');
  expect(steps.at(-1)).toBe('处理 25');
});
it('到达记录上限时明说，既不静默截断也不无限增长', () => {
  const steps = Array.from({ length: 160 }, (_, index) => `处理 ${index + 1}`)
    .reduce<string[]>((prior, step) => appendDesignStep(prior, step), []);
  expect(steps).toHaveLength(150);
  expect(steps[0]).toBe('处理 1');
  expect(steps.at(-1)).toBe(DESIGN_TRACE_LIMIT_NOTICE);
});
