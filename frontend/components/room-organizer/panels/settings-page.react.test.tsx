// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from './settings-page';

afterEach(cleanup);

/** 「本方案」页只读 planSettings；报价抬头默认继承团队。 */
function renderPlanPage(options: { quote?: Record<string, unknown> } = {}) {
  const onPlanSettingsChange = vi.fn();
  render(<SettingsPage
    preferences={{ lengthUnit: 'm', showMeasurements: true }}
    onPreferenceChange={() => {}}
    preferenceStatus=""
    layout={{ planSettings: options.quote ? { quote: options.quote } : {} } as never}
    onPlanSettingsChange={onPlanSettingsChange as never}
    studioSettings={{ companyName: '拾光活动', quoteContact: '终树' }}
    paneRequest={{ serial: 1, pane: 'plan' }}
  />);
  return onPlanSettingsChange;
}

describe('本方案页的报价抬头', () => {
  it('shows the inherited value as text and writes the override on Enter', async () => {
    const onChange = renderPlanPage();
    // 默认态是文本（B 方案），且没有覆盖时不出「跟随团队」。
    expect(screen.getByLabelText('本方案公司名').textContent).toBe('拾光活动');
    expect(screen.queryByRole('button', { name: '跟随团队' })).toBeNull();

    fireEvent.click(screen.getByLabelText('本方案公司名'));
    const input = screen.getByLabelText('本方案公司名') as HTMLInputElement;
    expect(input.value).toBe('拾光活动');
    fireEvent.change(input, { target: { value: '幕景二组' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const next = onChange.mock.calls.at(-1)?.[0] as { quote?: { companyName?: string } };
    expect(next.quote?.companyName).toBe('幕景二组');
  });

  it('drops the edit on Esc without writing anything', () => {
    const onChange = renderPlanPage();
    fireEvent.click(screen.getByLabelText('本方案报价人'));
    fireEvent.change(screen.getByLabelText('本方案报价人'), { target: { value: '临时值' } });
    fireEvent.keyDown(screen.getByLabelText('本方案报价人'), { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('本方案报价人').textContent).toBe('终树');
  });

  it('offers 跟随团队 once this plan overrides the team value', () => {
    renderPlanPage({ quote: { companyName: '幕景二组' } });
    expect(screen.getByLabelText('本方案公司名').textContent).toBe('幕景二组');
    expect(screen.getByRole('button', { name: '跟随团队' })).toBeTruthy();
  });

  it('renders the logo as a thumbnail and labels the button 替换', () => {
    renderPlanPage({ quote: { logoUrl: 'https://example.com/logo.png' } });
    expect(screen.getByAltText('本方案标志').getAttribute('src')).toBe('https://example.com/logo.png');
    expect(screen.getByRole('button', { name: '上传本方案标志' }).textContent).toBe('替换');
  });
});
