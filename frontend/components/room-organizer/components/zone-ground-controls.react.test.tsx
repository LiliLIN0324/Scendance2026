// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PlanGroundSurface } from '../../../../supabase/functions/_shared/site-plan';
import * as ground from '../lib/ground-materials';
import ZoneGroundControls from './zone-ground-controls';

const images: HTMLImageElement[] = [];
beforeEach(() => {
  vi.stubGlobal('Image', class {
    constructor() {
      const image = document.createElement('img');
      images.push(image);
      return image;
    }
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(initial: PlanGroundSurface | null = null) {
  const change = vi.fn();
  function Host() {
    const [value, setValue] = useState(initial);
    return <ZoneGroundControls zoneName="观众区" value={value} onChange={next => { change(next); setValue(next); }} />;
  }
  const view = render(<Host />);
  return { change, ...view };
}
const button = (name: string) => screen.getByRole('button', { name });
const turn = () => screen.getByRole('button', { name: /^转向 90°/ });

it('两行紧凑色样来自本机8款缩略图，初始不填充，无错误占位或转向按钮', () => {
  const request = vi.spyOn(ground, 'requestGroundImage');
  const { change } = mount();
  const grid = screen.getByRole('group', { name: '铺地材质' });
  expect(within(grid).getAllByRole('button')).toHaveLength(9);
  expect(getComputedStyle(grid).gridTemplateColumns).toBe('repeat(5, minmax(0, 1fr))');
  expect(button('不填充').getAttribute('aria-pressed')).toBe('true');
  for (const material of ground.groundMaterials) {
    const tile = button(material.name);
    expect(tile.getAttribute('aria-pressed')).toBe('false');
    expect(tile.querySelector('img')?.getAttribute('src')).toBe(ground.groundAssetUrl(material.thumbnail.file));
    expect(getComputedStyle(tile).minHeight).toBe('32px');
    tile.focus();
    expect(document.activeElement).toBe(tile);
  }
  fireEvent.click(button('不填充'));
  expect(change).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('button', { name: /^转向/ })).toBeNull();
});

it('选择、换材质保留方向，90°回绕，不填充清空；同款不重复提交', () => {
  const { change } = mount();
  fireEvent.click(button('苔绿草地'));
  expect(change).toHaveBeenLastCalledWith({ materialId: 'grass-moss', rotationDeg: 0 });
  fireEvent.click(button('苔绿草地'));
  expect(change).toHaveBeenCalledTimes(1);
  fireEvent.click(turn());
  expect(turn().getAttribute('aria-label')).toContain('当前 90°');
  fireEvent.click(button('浅木色地板'));
  expect(change).toHaveBeenLastCalledWith({ materialId: 'wood-warm-oak', rotationDeg: 90 });
  for (const rotationDeg of [180, 270, 0]) {
    fireEvent.click(turn());
    expect(change).toHaveBeenLastCalledWith({ materialId: 'wood-warm-oak', rotationDeg });
    expect(turn().getAttribute('aria-label')).toContain(`当前 ${rotationDeg}°`);
  }
  fireEvent.click(button('不填充'));
  expect(change).toHaveBeenLastCalledWith(null);
  expect(change).toHaveBeenCalledTimes(7);
  expect(button('不填充').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('button', { name: /^转向/ })).toBeNull();
  fireEvent.click(button('不填充'));
  expect(change).toHaveBeenCalledTimes(7);
  fireEvent.click(button('浅木色地板'));
  expect(change).toHaveBeenLastCalledWith({ materialId: 'wood-warm-oak', rotationDeg: 0 });
});

it('控件只请求选中albedo，不请求其normal、roughness或其他材质贴图', () => {
  const request = vi.spyOn(ground, 'requestGroundImage');
  const material = ground.getGroundMaterial('paving-warm-gray')!;
  const { change } = mount({ materialId: 'paving-warm-gray', rotationDeg: 270 });
  expect(button('暖灰方砖').getAttribute('aria-pressed')).toBe('true');
  expect(request.mock.calls).toEqual([[material.maps.albedo.file]]);
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(button('暖灰方砖'));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(turn());
  expect(change).toHaveBeenCalledExactlyOnceWith({ materialId: 'paving-warm-gray', rotationDeg: 0 });
  expect(request.mock.calls).toEqual([[material.maps.albedo.file]]);
});

it('禁用时材质、不填充与转向均不提交，父级回灌直接刷新选中和角度', () => {
  const change = vi.fn();
  const { rerender } = render(<ZoneGroundControls zoneName="观众区" disabled value={{ materialId: 'carpet-sand', rotationDeg: 180 }} onChange={change} />);
  for (const tile of screen.getAllByRole('button')) {
    expect((tile as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(tile);
  }
  expect(change).not.toHaveBeenCalled();
  rerender(<ZoneGroundControls zoneName="观众区" value={{ materialId: 'carpet-charcoal', rotationDeg: 90 }} onChange={change} />);
  expect(button('炭灰地毯').getAttribute('aria-pressed')).toBe('true');
  expect(button('沙米地毯').getAttribute('aria-pressed')).toBe('false');
  expect(turn().getAttribute('aria-label')).toContain('当前 90°');
  rerender(<ZoneGroundControls zoneName="观众区" value={null} onChange={change} />);
  expect(button('不填充').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('button', { name: /^转向/ })).toBeNull();
  fireEvent.click(button('不填充'));
  expect(change).not.toHaveBeenCalled();
});

it('真实Image错误回调才显示一条失败事实；切换隔离、重试恢复，不改方案', () => {
  const material = ground.getGroundMaterial('concrete-soft-gray')!;
  const { change } = mount({ materialId: 'concrete-soft-gray', rotationDeg: 90 });
  const image = images.findLast(item => item.getAttribute('src') === ground.groundAssetUrl(material.maps.albedo.file))!;
  expect(image).toBeInstanceOf(HTMLImageElement);
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.error(image);
  expect(screen.getByRole('status').textContent).toBe('铺地贴图加载失败重试');
  expect(screen.getAllByText('铺地贴图加载失败')).toHaveLength(1);
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(button('不填充'));
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(button('浅灰混凝土'));
  expect(screen.getByRole('status')).toBeTruthy();
  change.mockClear();
  fireEvent.click(button('重试'));
  const retry = images.findLast(item => item.getAttribute('src') === ground.groundAssetUrl(material.maps.albedo.file))!;
  expect(retry).not.toBe(image);
  expect(screen.queryByRole('status')).toBeNull();
  Object.defineProperties(retry, { naturalWidth: { value: 1024 }, naturalHeight: { value: 1024 } });
  fireEvent.load(retry);
  expect(ground.requestGroundImage(material.maps.albedo.file)).toBe(retry);
  expect(screen.queryByRole('status')).toBeNull();
  expect(change).not.toHaveBeenCalled();
});

it('大小和不透明度即时调整，换材质与转向保留设置，不填充不显示材质滑杆', () => {
  const { change } = mount({ materialId: 'grass-moss', rotationDeg: 0 });
  const size = screen.getByRole('slider', { name: '填充大小' });
  const opacity = screen.getByRole('slider', { name: '材质不透明度' });
  expect((size as HTMLInputElement).value).toBe('2');
  expect((opacity as HTMLInputElement).value).toBe('1');
  for (const scale of [0.25, 8, 4]) {
    fireEvent.change(size, { target: { value: String(scale) } });
    expect(change).toHaveBeenLastCalledWith({ materialId: 'grass-moss', rotationDeg: 0, scale });
  }
  fireEvent.change(opacity, { target: { value: '0' } });
  expect(change).toHaveBeenLastCalledWith({ materialId: 'grass-moss', rotationDeg: 0, scale: 4, opacity: 0 });
  fireEvent.click(button('浅木色地板'));
  fireEvent.click(turn());
  expect(change).toHaveBeenLastCalledWith({ materialId: 'wood-warm-oak', rotationDeg: 90, scale: 4, opacity: 0 });
  fireEvent.change(opacity, { target: { value: '0.4' } });
  expect(opacity.getAttribute('aria-valuetext')).toBe('40%');
  fireEvent.click(button('不填充'));
  expect(screen.queryByRole('slider')).toBeNull();
  expect(change).toHaveBeenLastCalledWith(null);
});

it('禁用滑杆不提交，外部回灌恢复大小与不透明度', () => {
  const change = vi.fn();
  const { rerender } = render(<ZoneGroundControls zoneName="观众区" disabled value={{ materialId: 'grass-moss', rotationDeg: 0 }} onChange={change} />);
  for (const slider of screen.getAllByRole('slider')) {
    expect((slider as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(slider, { target: { value: '0.5' } });
  }
  expect(change).not.toHaveBeenCalled();
  rerender(<ZoneGroundControls zoneName="观众区" value={{ materialId: 'grass-moss', rotationDeg: 0, scale: 8, opacity: 0.4 }} onChange={change} />);
  expect((screen.getByRole('slider', { name: '填充大小' }) as HTMLInputElement).value).toBe('8');
  expect((screen.getByRole('slider', { name: '材质不透明度' }) as HTMLInputElement).value).toBe('0.4');
  expect(change).not.toHaveBeenCalled();
});

it('卸载清理图片订阅，失败通知不会写入方案', () => {
  const unsubscribe = vi.fn();
  const subscribe = vi.spyOn(ground, 'subscribeGroundImages').mockReturnValue(unsubscribe);
  const { unmount, change } = mount();
  expect(subscribe).toHaveBeenCalledTimes(1);
  const notify = subscribe.mock.calls[0][0];
  unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  act(() => { notify(); });
  expect(change).not.toHaveBeenCalled();
});
