/**
 * 看图预算闸护栏（2026-12-05 第十二批）。
 *
 * 为什么补：`agent-vision.ts` 是 2026-12-01 A1「看图进工具循环」新加的，零测试。
 * 需求提取与 Agent 工具循环共用这一条预算口径，闸松了会把整条请求撑爆，
 * 闸紧了会静默少送图——而它的约定是「超出的张数由调用方如实说明，不静默丢弃」，
 * 所以 `skipped` 必须如实数。
 */
import { describe, expect, it } from 'vitest';
import { VISION_PAYLOAD_BUDGET, visionImagesWithinBudget } from './agent-vision';

const dataImage = (length: number, tag = 'a'): string => {
  const prefix = 'data:image/png;base64,';
  return prefix + tag.repeat(Math.max(0, length - prefix.length));
};

describe('visionImagesWithinBudget', () => {
  it('预算内的图按原顺序全送，skipped 为 0', () => {
    const urls = [dataImage(10, 'a'), dataImage(20, 'b'), dataImage(30, 'c')];
    const result = visionImagesWithinBudget(urls);
    expect(result.images).toEqual(urls);
    expect(result.skipped).toBe(0);
  });

  it('空数组不报错，返回空结果', () => {
    expect(visionImagesWithinBudget([])).toEqual({ images: [], skipped: 0 });
  });

  it('非 data:image/ 的地址直接跳过，且不计入 skipped（它们本来就不占内联预算）', () => {
    const result = visionImagesWithinBudget(['https://example.com/a.png', 'blob:abc', '', 'data:text/plain;base64,AAA']);
    expect(result.images).toEqual([]);
    // 调用方只该为「本该送却送不进去」的图道歉，远程地址不算。
    expect(result.skipped).toBe(0);
  });

  it('恰好等于预算仍算预算内（边界是 > 而不是 >=）', () => {
    const exact = dataImage(VISION_PAYLOAD_BUDGET);
    expect(visionImagesWithinBudget([exact])).toEqual({ images: [exact], skipped: 0 });
  });

  it('超预算的图被跳过并如实计数，不静默丢弃', () => {
    const big = dataImage(VISION_PAYLOAD_BUDGET + 1);
    const result = visionImagesWithinBudget([big]);
    expect(result.images).toEqual([]);
    expect(result.skipped).toBe(1);
  });

  it('累加超预算后仍继续看后面的图：一张大图不会挡住后面的小图', () => {
    const small = dataImage(1000, 's');
    const big = dataImage(VISION_PAYLOAD_BUDGET - 500, 'b'); // 单张够小，但加上 small 就超了
    const tail = dataImage(200, 't');
    const result = visionImagesWithinBudget([small, big, tail]);
    expect(result.images).toEqual([small, tail]);
    expect(result.skipped).toBe(1);
  });

  it('预算只统计 data:image/，远程地址不消耗额度', () => {
    const second = dataImage(50, 'g');
    const first = dataImage(VISION_PAYLOAD_BUDGET - second.length, 'f'); // 两张加起来正好等于预算
    const remote = 'https://example.com/huge.png';
    const result = visionImagesWithinBudget([first, remote, second]);
    // 远程地址既不进 images 也不占额度，所以第二张小图仍能进，且合计正好贴住预算。
    expect(result.images).toEqual([first, second]);
    expect(result.skipped).toBe(0);
  });

  it('预算常量钉住：3.9M 字符，与请求体上限同源', () => {
    expect(VISION_PAYLOAD_BUDGET).toBe(3_900_000);
  });
});
