import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SMART_ZONE_PREVIEW_DEBOUNCE_MS, createSmartZonePreviewScheduler } from "./smart-zone-autopreview";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("参数自动预览调度", () => {
  it("停手 200 ms 后出一次预览", () => {
    const onPreview = vi.fn();
    const scheduler = createSmartZonePreviewScheduler<{ gap: number }>({ onPreview });
    scheduler.schedule({ gap: 1 });
    expect(onPreview).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SMART_ZONE_PREVIEW_DEBOUNCE_MS);
    expect(onPreview).toHaveBeenCalledExactlyOnceWith({ gap: 1 });
  });

  it("连续改参只认最后一次：早先那次被作废，不回写", () => {
    const onPreview = vi.fn();
    const scheduler = createSmartZonePreviewScheduler<{ gap: number }>({ onPreview });
    scheduler.schedule({ gap: 1 });
    vi.advanceTimersByTime(120);
    scheduler.schedule({ gap: 2 });
    vi.advanceTimersByTime(120);
    scheduler.schedule({ gap: 3 });
    vi.advanceTimersByTime(SMART_ZONE_PREVIEW_DEBOUNCE_MS);
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onPreview).toHaveBeenCalledWith({ gap: 3 });
  });

  it("输入非法：立刻撤掉已经送出的预览，不等去抖", () => {
    const onPreview = vi.fn();
    const scheduler = createSmartZonePreviewScheduler<{ gap: number } | null>({ onPreview });
    scheduler.schedule({ gap: 1 });
    vi.advanceTimersByTime(SMART_ZONE_PREVIEW_DEBOUNCE_MS);
    expect(onPreview).toHaveBeenCalledExactlyOnceWith({ gap: 1 });
    onPreview.mockClear();
    scheduler.schedule(null);
    expect(onPreview).toHaveBeenCalledExactlyOnceWith(null);
    // 撤掉之后不得再送出别的版本。
    vi.advanceTimersByTime(500);
    expect(onPreview).toHaveBeenCalledTimes(1);
  });

  it("还没送出去过预览时，不发无意义的撤掉通知", () => {
    const onPreview = vi.fn();
    const scheduler = createSmartZonePreviewScheduler<{ gap: number } | null>({ onPreview });
    scheduler.schedule({ gap: 1 });
    scheduler.schedule(null);
    expect(onPreview).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(onPreview).not.toHaveBeenCalled();
  });

  it("取消在途预览：到点也不送", () => {
    const onPreview = vi.fn();
    const scheduler = createSmartZonePreviewScheduler<{ gap: number }>({ onPreview });
    scheduler.schedule({ gap: 1 });
    scheduler.cancel();
    vi.advanceTimersByTime(500);
    expect(onPreview).not.toHaveBeenCalled();
  });

  it("flush：确定动作跳过去抖立即送出", () => {
    const onPreview = vi.fn();
    const scheduler = createSmartZonePreviewScheduler<{ gap: number } | null>({ onPreview });
    scheduler.flush({ gap: 9 });
    expect(onPreview).toHaveBeenCalledExactlyOnceWith({ gap: 9 });
    vi.advanceTimersByTime(500);
    expect(onPreview).toHaveBeenCalledTimes(1);
  });
});
