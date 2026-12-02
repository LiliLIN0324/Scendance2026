// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOrder } from '../../lib/pay/client';
import { MemoryStorage } from '../../lib/test-support-memory-storage';
import { MembershipPlans } from './membership-plans';

/**
 * 会员订阅区块（mock 通道，不触网）。断言口径是「按位置」：
 * pill 只在对应状态渲染（等待支付结果只出现在 pending），没有该条件就不出现。
 */
let mem: MemoryStorage;
beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('membership plans', () => {
  it('默认按年：专业版年价 + 月均行，免费版是当前方案，企业版不进线上支付', async () => {
    render(<MembershipPlans />);
    await waitFor(() => expect(screen.getByText(/当前：免费版/)).toBeTruthy());

    expect(screen.getByText('¥799.00')).toBeTruthy();
    expect(screen.getByText(/月均 ¥66\.58，按年一次付清/)).toBeTruthy();
    // 团队年付超限已下架：年态下团队卡强制月付，¥3,999 不出现
    expect(screen.queryByText('¥3999.00')).toBeNull();

    // 免费版：当前方案（禁用），没有升级按钮
    const current = screen.getByRole('button', { name: '当前方案' });
    expect((current as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '升级免费版' })).toBeNull();

    // 企业版只列权益与线下事实句，不渲染下单按钮
    expect(screen.queryByRole('button', { name: '升级企业版' })).toBeNull();
    expect(screen.getByText('线下合同，不进线上支付。')).toBeTruthy();
    // 企业版价格暂未定：价格位显示面议，不出现固定报价
    expect(screen.getByText('面议')).toBeTruthy();
    expect(screen.queryByText('¥12,800')).toBeNull();
  });

  it('切到按月：月价出现，年付月均行消失', async () => {
    render(<MembershipPlans />);
    await waitFor(() => expect(screen.getByText(/当前：免费版/)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '按月' }));
    expect(screen.getByText('¥99.00')).toBeTruthy();
    expect(screen.getByText('¥399.00')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/月均/)).toBeNull());
  });

  it('mock 通道点升级专业版：直接已开通，等待支付结果不渲染', async () => {
    render(<MembershipPlans />);
    await waitFor(() => expect(screen.getByText(/当前：免费版/)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '升级专业版' }));

    await waitFor(() => expect(screen.getByText('已开通')).toBeTruthy());
    expect(screen.getByText('模拟支付 · 未真实扣款')).toBeTruthy();
    expect(screen.getByText(/专业版已开通，有效期至/)).toBeTruthy();
    expect(screen.getByText(/到期后方案转只读，不删除数据；不自动续费。/)).toBeTruthy();
    // 状态回执按条件渲染：mock 直接到账，不存在等待态
    expect(screen.queryByText('等待支付结果')).toBeNull();
    expect(screen.queryByText('支付宝扫码支付')).toBeNull();
    // 订单行
    expect(screen.getByText('应付')).toBeTruthy();
    expect(screen.getByText('2 次 / 月')).toBeTruthy();
  });

  it('团队版当前：专业版是更低档，不出现升级专业版入口', async () => {
    await createOrder({ sku: 'sub_team_m' });
    render(<MembershipPlans />);
    await waitFor(() => expect(screen.getByText(/当前：团队版/)).toBeTruthy());

    const current = screen.getByRole('button', { name: '当前方案' });
    expect((current as HTMLButtonElement).disabled).toBe(true);
    // 专业版低于当前团队版：定价页不提供降档购买入口
    expect(screen.queryByRole('button', { name: '升级专业版' })).toBeNull();
    expect(screen.queryByRole('button', { name: '升级团队版' })).toBeNull();
  });

  it('弹窗变体：默认会员订阅，三档卡 + 企业版，按次包不出现', async () => {
    render(<MembershipPlans variant="modal" />);
    await waitFor(() => expect(screen.getByText(/当前：免费版/)).toBeTruthy());

    expect(screen.getByRole('button', { name: '会员订阅' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '按次重建' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('面议')).toBeTruthy();
    expect(screen.getByText('线下合同，不进线上支付。')).toBeTruthy();
    expect(screen.queryByText('单次重建')).toBeNull();
  });

  it('弹窗变体：切到按次重建，订阅卡与企业版让位给次数包', async () => {
    render(<MembershipPlans variant="modal" />);
    await waitFor(() => expect(screen.getByText(/当前：免费版/)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '按次重建' }));
    expect(screen.getByText('单次重建')).toBeTruthy();
    expect(screen.getByText('3 次重建')).toBeTruthy();
    expect(screen.getByText('10 次重建')).toBeTruthy();
    expect(screen.getByText('一次 = 一次重建任务，与照片张数无关；单张照片不计数。')).toBeTruthy();
    expect(screen.getByText('整单未使用可在 7 天内申请原路退款。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '定价与退款说明' })).toBeNull();
    expect(screen.getByRole('button', { name: /模拟支付|去支付/ })).toBeTruthy();
    expect(screen.queryByText('面议')).toBeNull();
    expect(screen.queryByText(/当前：免费版/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '会员订阅' }));
    expect(screen.getByText(/当前：免费版/)).toBeTruthy();
    expect(screen.queryByText('单次重建')).toBeNull();
  });

  it('全页变体不渲染弹窗 tab', async () => {
    render(<MembershipPlans />);
    await waitFor(() => expect(screen.getByText(/当前：免费版/)).toBeTruthy());

    expect(screen.queryByRole('button', { name: '会员订阅' })).toBeNull();
    expect(screen.queryByRole('button', { name: '按次重建' })).toBeNull();
  });

  it('免费权益之外的项目灰显（—），勾选项带对勾', () => {
    render(<MembershipPlans />);
    const off = screen.getAllByText('白标客户分享');
    expect(off.length).toBeGreaterThanOrEqual(2);
    // 权益清单条目齐全（同一条目在多张卡重复，按出现次数断言）
    expect(screen.getAllByText('物料清单导出').length).toBe(2); // 免费版灰显 + 专业版包含
    expect(screen.getAllByText('白标客户分享').length).toBe(3); // 免/专灰显 + 团队版包含
    expect(screen.getByText('版本与审批留痕')).toBeTruthy();
    expect(screen.getByText('3 个席位，增席 ¥99 / 席 / 月')).toBeTruthy();
  });
});
