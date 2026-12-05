/**
 * 自动预览的调度（2026-12-05 参数化排布闭环 C3）。
 *
 * 口径（计划 §3.2）：
 * - 参数合法后停手 200 ms 自动算一次候选；200 ms 是交互目标，不是实测值；
 * - 只显示最新一次计算结果：连续改参时旧的那一次直接作废，不回写；
 * - 输入非法 / 取消 / 换区 / 卸载 → 旧结果不得回写，撤掉的只是预览，不落盘、不进历史；
 * - 预览永远不是保存：正式落盘仍然只走既有那一次「应用」。
 *
 * 纯调度器：不碰画布、不读方案，便于单测钉住「只认最后一次」。
 */
export const SMART_ZONE_PREVIEW_DEBOUNCE_MS = 200;

export interface SmartZonePreviewScheduler<T> {
  /** 排一次预览。rule 为 null 表示「输入非法 / 取消」，只撤预览。 */
  schedule(rule: T | null): void;
  /** 撤掉在途的预览（不触发回调）。 */
  cancel(): void;
  /** 立刻把这一版送出去（跳过去抖）：用于「应用」这类确定动作。 */
  flush(rule: T | null): void;
}

export interface SmartZonePreviewOptions<T> {
  /** 预览结果的去处。参数为 null 表示撤掉预览。 */
  onPreview: (rule: T | null) => void;
  /** 去抖时长，默认 200 ms。 */
  delayMs?: number;
}

export function createSmartZonePreviewScheduler<T>(options: SmartZonePreviewOptions<T>): SmartZonePreviewScheduler<T> {
  const delayMs = options.delayMs ?? SMART_ZONE_PREVIEW_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: T | null = null;
  let hasPending = false;
  /** 已经送出去的那一版：有它才谈得上「撤掉」。 */
  let hasSent = false;

  const clear = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    schedule(rule) {
      clear();
      if (rule === null) {
        // 输入非法或取消：立刻撤掉预览，不等去抖——留着旧候选会让人按了不该按的。
        // 还没送出去过预览时不必通知：没有可撤的东西。
        hasPending = false;
        pending = null;
        if (!hasSent) return;
        hasSent = false;
        options.onPreview(null);
        return;
      }
      pending = rule;
      hasPending = true;
      timer = setTimeout(() => {
        timer = null;
        if (!hasPending) return;
        hasPending = false;
        const value = pending as T;
        pending = null;
        hasSent = true;
        options.onPreview(value);
      }, delayMs);
    },
    cancel() {
      clear();
      hasPending = false;
      pending = null;
    },
    flush(rule) {
      clear();
      hasPending = false;
      pending = null;
      hasSent = rule !== null;
      options.onPreview(rule);
    },
  };
}
