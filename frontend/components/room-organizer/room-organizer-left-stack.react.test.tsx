// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { layoutStore } from './hooks/use-layout-store';
import { makeFloor, makeLayout } from './lib/__testfixtures__/fixtures';
import { STORAGE_KEY } from './lib/constants';
import { openGenerationSheet, resetGenerationSheetForTests } from './lib/generation-sheet';
import { INITIAL_LAYOUT } from './lib/initial-layout';
import { RoomOrganizer } from './room-organizer';
import { MemoryStorage } from '../../lib/test-support-memory-storage';

const mem = new MemoryStorage();
Object.defineProperty(globalThis, 'Storage', { configurable: true, value: MemoryStorage });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: mem });
Object.defineProperty(window, 'localStorage', { configurable: true, value: mem });

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

beforeEach(() => {
  resetGenerationSheetForTests();
  mem.clear();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  // jsdom 没有 Element.scrollTo；Agent 对话区的钉底 effect 在挂载时会调用。
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value() {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  const layout = makeLayout({ id: 'left-stack-pair', name: '左栏单卡', width: 12, height: 9, roof: { style: 'none' }, floors: [makeFloor({ id: 'floor', items: [] })] });
  layoutStore.setState({ layout, activeFloorIndex: 0 });
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
});

afterEach(() => {
  cleanup();
  resetGenerationSheetForTests();
  layoutStore.setState({ layout: INITIAL_LAYOUT, activeFloorIndex: 0 });
  mem.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// 2026-12-01 用户：「侧边不要出现这种半屏，半屏的代码去掉，默认就是整个的。」
// 原来这两条断言的是「两张卡各占一半 + 一根分隔条」，现在反过来钉：栏里只有一张卡、占满整栏。
it('开生成卡时把规划卡收掉：栏里只留一张卡，也没有分隔条', async () => {
  render(<RoomOrganizer />);
  fireEvent.click(screen.getByRole('button', { name: '规划' }));
  const outdoor = await screen.findByTestId('outdoor-left-card');
  expect(outdoor.hasAttribute('hidden')).toBe(false);

  // 2026-11-30：开卡走生成卡自己的 store（左轨已无「创作」钮）。
  act(() => openGenerationSheet({ scope: 'venue' }));
  const sheet = await screen.findByTestId('generation-sheet');

  await waitFor(() => expect(outdoor.hasAttribute('hidden')).toBe(true));
  expect(sheet.hasAttribute('hidden')).toBe(false);
  expect(screen.queryByTestId('left-stack-splitter')).toBeNull();
  expect(screen.queryByTestId('left-stack-swap')).toBeNull();
  expect(outdoor.className).not.toContain('is-stack-first');
  expect(outdoor.className).not.toContain('is-stack-second');
  expect(sheet.className).not.toContain('is-stack-first');
  expect(sheet.className).not.toContain('is-stack-second');
});

it('生成卡占栏时点左轨「规划」：规划卡整栏回来，生成卡收掉', async () => {
  render(<RoomOrganizer />);
  act(() => openGenerationSheet({ scope: 'venue' }));
  const sheet = await screen.findByTestId('generation-sheet');
  expect(sheet.hasAttribute('hidden')).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: '规划' }));
  const outdoor = await screen.findByTestId('outdoor-left-card');
  await waitFor(() => expect(outdoor.hasAttribute('hidden')).toBe(false));
  // 生成卡关掉后整张卸载（GenerationSheetHost 在 !open 时 return null）。
  await waitFor(() => expect(screen.queryByTestId('generation-sheet')).toBeNull());
});