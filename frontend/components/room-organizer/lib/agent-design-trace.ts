export const DESIGN_TRACE_LIMIT = 150;
export const DESIGN_TRACE_LIMIT_NOTICE = '过程记录已达 150 条，后续记录未展开。';

/** 保留整条正常施工记录；到达显示上限时明确标记，不静默裁掉较早步骤。 */
export function appendDesignStep(steps: readonly string[], text: string): string[] {
  if (steps.at(-1) === text || steps.at(-1) === DESIGN_TRACE_LIMIT_NOTICE) return steps as string[];
  if (steps.length >= DESIGN_TRACE_LIMIT - 1) return [...steps.slice(0, DESIGN_TRACE_LIMIT - 1), DESIGN_TRACE_LIMIT_NOTICE];
  return [...steps, text];
}
