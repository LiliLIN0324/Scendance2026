// @vitest-environment jsdom
/**
 * Bingo「按风格配一套」面板护栏（2026-12-05 第二十六批）。
 *
 * 为什么补：这个面板有两条会被静默弄坏的路径：
 * ① 用户写一句提示词 → 面板自己从提示词里**派生风格名**（去掉开头祈使词、按标点截断、限 20 字、
 *    空了回落「我的灵感」）。派生错了不会报错，只会存下一个奇怪的名字，或者把「帮我」当名字。
 * ② `paletteOnly` 模式（现有设施配色预览）必须**不新增模板物件**：它要滤掉办公/卧室两套、
 *    隐藏「这套主要用在」选择、把按钮文案换成「预览这套配色」。这三条任一漏掉，预览就会真的
 *    往画布上摆东西——那正是这个模式存在的理由要防的事。
 */
import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { STYLE_BUNDLES, STYLE_SET_OPTIONS, listStyleBundles, saveCustomStyle } from '../lib/style-bundles';
import { StyleBundlePanel, StyleBundleThumb } from './style-bundle-panel';

/** 只在个别用例里替换保存结果；默认走生产实现。 */
type SaveStorage = Parameters<(typeof import('../lib/style-bundles'))['saveCustomStyle']>[1];
let saveImpl: ((input: { name: string; prompt: string; setKey: string }, storage?: SaveStorage) => unknown) | null = null;

vi.mock('../lib/style-bundles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/style-bundles')>();
  return {
    ...actual,
    saveCustomStyle: (input: { name: string; prompt: string; setKey: string }, storage?: SaveStorage) =>
      (saveImpl ? saveImpl(input, storage) : actual.saveCustomStyle(input, storage)),
  };
});

/** jsdom 会把 #E8DCC8 归一成 rgb(232, 220, 200)，比较前先过一遍同样的归一化。 */
function asCssBackground(color: string): string {
  const probe = document.createElement('span');
  probe.style.background = color;
  return probe.style.background;
}

let mem: MemoryStorage;

beforeEach(() => {
  saveImpl = null;
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
});

function view(props: Partial<Parameters<typeof StyleBundlePanel>[0]> = {}) {
  const onPick = vi.fn();
  const rendered = render(<StyleBundlePanel onPick={onPick} {...props} />);
  const dialog = rendered.container.querySelector('.sc-style-panel') as HTMLElement;
  const textarea = rendered.container.querySelector('textarea') as HTMLTextAreaElement;
  const submit = rendered.container.querySelector('.sc-style-save-act') as HTMLButtonElement;
  const presetButtons = () => Array.from(rendered.container.querySelectorAll('ul[aria-label="风格套"] .sc-style-btn'));
  const customButtons = () => Array.from(rendered.container.querySelectorAll('ul[aria-label="自存风格"] .sc-style-btn'));
  return { ...rendered, dialog, textarea, submit, onPick, presetButtons, customButtons };
}

describe('StyleBundlePanel 骨架', () => {
  it('是带读屏名的对话框，标题与副标题各一句', () => {
    const { dialog } = view();
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-label')).toBe('按风格配一套');
    expect(dialog.querySelector('strong')?.textContent).toBe('按风格配一套');
    expect(dialog.querySelector('header p')?.textContent).toBe('选一套气质，或写一句提示词存成自己的风格。');
  });

  it('不传 onClose 就不出「收起」按钮（不是每个挂载点都能收）', () => {
    expect(view().container.querySelector('.sc-style-panel-close')).toBeNull();
    const withClose = view({ onClose: vi.fn() });
    const close = withClose.container.querySelector('.sc-style-panel-close') as HTMLButtonElement;
    expect(close.getAttribute('aria-label')).toBe('关闭风格套');
    expect(close.getAttribute('type')).toBe('button');
    expect(close.textContent).toBe('收起');
  });

  it('推荐风格列表与生产 STYLE_BUNDLES 一一对应，卡片带读屏名与提示', () => {
    const { presetButtons } = view();
    expect(presetButtons()).toHaveLength(STYLE_BUNDLES.length);
    const first = presetButtons()[0] as HTMLButtonElement;
    expect(first.getAttribute('aria-label')).toBe(`按${STYLE_BUNDLES[0].name}配一套`);
    expect(first.getAttribute('title')).toBe(`${STYLE_BUNDLES[0].prompt}\n${STYLE_BUNDLES[0].note}`);
    expect(first.querySelector('strong')?.textContent).toBe(STYLE_BUNDLES[0].name);
    expect(first.querySelector('small')?.textContent).toBe(STYLE_BUNDLES[0].prompt);
    expect(first.querySelector('.sc-style-thumb')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('缩略色块按 bundle.swatches 逐色渲染', () => {
    const { container } = render(<StyleBundleThumb bundle={STYLE_BUNDLES[0]} />);
    const swatches = Array.from(container.querySelectorAll('.sc-style-swatch'));
    expect(swatches).toHaveLength(STYLE_BUNDLES[0].swatches.length);
    expect(swatches.map(node => (node as HTMLElement).style.background)).toEqual(STYLE_BUNDLES[0].swatches.map(asCssBackground));
  });

  it('small 只在显式传的时候加（不把 undefined 当 false 传下去）', () => {
    const plain = render(<StyleBundleThumb bundle={STYLE_BUNDLES[0]} />);
    expect(plain.container.querySelector('.sc-style-thumb')?.className).toBe('sc-style-thumb');
    const small = render(<StyleBundleThumb bundle={STYLE_BUNDLES[0]} small />);
    expect(small.container.querySelector('.sc-style-thumb')?.className).toBe('sc-style-thumb is-small');
  });

  it('点哪张卡就把哪一套原对象交给 onPick', () => {
    const { presetButtons, onPick } = view();
    fireEvent.click(presetButtons()[2]);
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0][0]).toBe(STYLE_BUNDLES[2]);
  });

  it('disabled 时所有卡片与保存都不可点', () => {
    const { presetButtons, submit, textarea, onPick } = view({ disabled: true });
    expect((presetButtons()[0] as HTMLButtonElement).disabled).toBe(true);
    expect(submit.disabled).toBe(true);
    expect(textarea.disabled).toBe(true);
    fireEvent.click(presetButtons()[0]);
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('StyleBundlePanel 自存风格', () => {
  it('没有自存风格时不出「我存的风格」区', () => {
    const { container } = view();
    expect(container.querySelector('ul[aria-label="自存风格"]')).toBeNull();
  });

  it('存一条：出现在自存区、带删除钮、保存后清空输入并立刻按它配一套', () => {
    const { container, textarea, submit, onPick, customButtons } = view();
    fireEvent.change(textarea, { target: { value: '雾蓝色、安静克制，带一点金属感' } });
    fireEvent.click(submit);
    expect(onPick).toHaveBeenCalledTimes(1);
    const saved = onPick.mock.calls[0][0];
    expect(saved.custom).toBe(true);
    expect(saved.prompt).toBe('雾蓝色、安静克制，带一点金属感');
    expect(textarea.value).toBe('');
    expect(container.querySelector('ul[aria-label="自存风格"]')).not.toBeNull();
    expect(customButtons()).toHaveLength(1);
    expect((customButtons()[0] as HTMLButtonElement).getAttribute('aria-label')).toBe(`按${saved.name}配一套`);
    const remove = container.querySelector('.sc-style-remove') as HTMLButtonElement;
    expect(remove.getAttribute('aria-label')).toBe(`删除风格 ${saved.name}`);
    expect(remove.textContent).toBe('删除');
  });

  it('风格名从提示词派生：去掉开头祈使词、按标点截断、限 20 字', () => {
    const cases: Array<[string, string]> = [
      ['想要雾蓝色安静克制', '雾蓝色安静克制'],
      ['希望 暖木色 晚宴', '暖木色 晚宴'],
      // 只剥开头一处：剥完「请帮我」后剩下的「做一套」不再剥。
      ['请帮我做一套深色墨金', '做一套深色墨金'],
      ['帮我配一个白亚麻', '配一个白亚麻'],
      ['做一个奶油会客', '奶油会客'],
      ['做一套黑白极简', '黑白极简'],
      ['需要一点金属感', '一点金属感'],
      ['来一个松木户外', '松木户外'],
      ['雾蓝色，安静克制', '雾蓝色'],
      ['雾蓝色。安静克制', '雾蓝色'],
      ['雾蓝色；安静克制', '雾蓝色'],
      ['雾蓝色、安静克制', '雾蓝色'],
      ['雾蓝色,安静克制', '雾蓝色'],
      ['雾蓝色!安静克制', '雾蓝色'],
      ['雾蓝色？安静克制', '雾蓝色'],
      ['第一行\n第二行', '第一行'],
    ];
    for (const [prompt, expectedName] of cases) {
      const { textarea, submit, onPick, unmount } = view();
      fireEvent.change(textarea, { target: { value: prompt } });
      fireEvent.click(submit);
      expect(onPick.mock.calls[0][0].name).toBe(expectedName);
      unmount();
      mem.clear();
    }
  });

  it('派生名超过 20 字就截到 20 字', () => {
    const { textarea, submit, onPick } = view();
    fireEvent.change(textarea, { target: { value: '一二三四五六七八九十一二三四五六七八九十超出部分' } });
    fireEvent.click(submit);
    expect(onPick.mock.calls[0][0].name).toHaveLength(20);
  });

  it('派生不出名字（提示词全是祈使词）回落「我的灵感」', () => {
    const { textarea, submit, onPick } = view();
    fireEvent.change(textarea, { target: { value: '想要' } });
    fireEvent.click(submit);
    expect(onPick.mock.calls[0][0].name).toBe('我的灵感');
  });

  it('空提示词不能提交：保存按钮禁用', () => {
    const { textarea, submit, onPick } = view();
    expect(submit.disabled).toBe(true);
    fireEvent.change(textarea, { target: { value: '   ' } });
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(onPick).not.toHaveBeenCalled();
  });

  it('提示词上限 80 字', () => {
    expect(view().textarea.getAttribute('maxlength')).toBe('80');
  });

  it('保存层拒绝时把原因写在状态行里，不动输入、不回调', () => {
    // 面板自己走不到这条分支（名字有回落、提示词非空、用途来自固定选项），所以直接换掉保存层。
    saveImpl = () => ({ ok: false, message: '先给风格起个短名。' });
    const { container, textarea, submit, onPick } = view();
    fireEvent.change(textarea, { target: { value: '雾蓝色' } });
    fireEvent.click(submit);
    const note = container.querySelector('.sc-style-note') as HTMLElement;
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toBe('先给风格起个短名。');
    expect(textarea.value).toBe('雾蓝色');
    expect(onPick).not.toHaveBeenCalled();
    expect(container.querySelector('ul[aria-label="自存风格"]')).toBeNull();
  });

  it('保存成功后的状态行是「收到，我按『名字』来配一套。」', () => {
    const { container, textarea, submit } = view();
    fireEvent.change(textarea, { target: { value: '雾蓝色安静克制' } });
    fireEvent.click(submit);
    expect(container.querySelector('.sc-style-note')?.textContent).toBe('收到，我按「雾蓝色安静克制」来配一套。');
  });

  it('删除自存风格：列表立刻少一条，且不触发 onPick', () => {
    saveCustomStyle({ name: '雾蓝', prompt: '雾蓝色', setKey: 'lounge' }, mem);
    const { container, onPick, customButtons } = view();
    expect(customButtons()).toHaveLength(1);
    fireEvent.click(container.querySelector('.sc-style-remove') as HTMLButtonElement);
    expect(container.querySelector('ul[aria-label="自存风格"]')).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
    expect(listStyleBundles(mem).some(bundle => bundle.custom)).toBe(false);
  });

  it('默认落在「会客」这套，可切到其余三套并回显按下态', () => {
    const { container } = view();
    const chips = Array.from(container.querySelectorAll('.sc-style-set-chips button')) as HTMLButtonElement[];
    expect(chips.map(chip => chip.textContent)).toEqual(STYLE_SET_OPTIONS.map(option => option.label));
    expect(chips[0].getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(chips[2]);
    expect(chips[2].getAttribute('aria-pressed')).toBe('true');
    expect(chips[0].getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('.sc-style-sets legend')?.textContent).toBe('这套主要用在');
  });

  it('存下来的那套真的按选中的用途存', () => {
    const { container, textarea, submit, onPick } = view();
    fireEvent.click((container.querySelectorAll('.sc-style-set-chips button')[1]) as HTMLButtonElement);
    fireEvent.change(textarea, { target: { value: '白亚麻晚宴' } });
    fireEvent.click(submit);
    expect(onPick.mock.calls[0][0].setKey).toBe('dining');
  });
});

describe('StyleBundlePanel paletteOnly 配色预览模式', () => {
  it('副标题与按钮文案都换成预览口径', () => {
    const { dialog, submit } = view({ paletteOnly: true });
    expect(dialog.querySelector('header p')?.textContent).toBe('现有设施配色预览；不新增模板物件、不改变占地或通路。');
    expect(submit.textContent).toBe('预览这套配色');
  });

  it('不出「这套主要用在」选择（预览不改用途）', () => {
    const { container } = view({ paletteOnly: true });
    expect(container.querySelector('.sc-style-sets')).toBeNull();
  });

  it('滤掉办公与卧室两套（预览不该往画布摆书桌和床）', () => {
    const { presetButtons } = view({ paletteOnly: true });
    const names = presetButtons().map(button => button.querySelector('strong')?.textContent);
    expect(names).toEqual(STYLE_BUNDLES.filter(bundle => !['home-office', 'bedroom'].includes(bundle.setKey)).map(bundle => bundle.name));
    expect(names).not.toContain('清透办公');
    expect(names).not.toContain('柔雾卧室');
  });

  it('点卡片照样把那一套交给 onPick（由上层决定只改配色）', () => {
    const { presetButtons, onPick } = view({ paletteOnly: true });
    fireEvent.click(presetButtons()[0]);
    expect(onPick.mock.calls[0][0].setKey).not.toBe('home-office');
  });

  it('外部 note 在没有表单状态时显示出来', () => {
    const { container } = view({ note: '已按这套配色预览。' });
    expect(container.querySelector('.sc-style-note')?.textContent).toBe('已按这套配色预览。');
  });

  it('表单自己的状态行压过外部 note', () => {
    const { container, textarea, submit } = view({ note: '外部提示' });
    fireEvent.change(textarea, { target: { value: '雾蓝色' } });
    fireEvent.click(submit);
    expect(container.querySelector('.sc-style-note')?.textContent).toBe('收到，我按「雾蓝色」来配一套。');
  });

  it('本机存储写不进去：状态行说明存不下，输入保留、不回调、不进自存区', () => {
    mem.setItem = () => {
      throw new Error('quota');
    };
    const { container, textarea, submit, onPick } = view();
    fireEvent.change(textarea, { target: { value: '雾蓝色安静克制' } });
    fireEvent.click(submit);
    expect(container.querySelector('.sc-style-note')?.textContent).toBe('浏览器存不下这套风格，本机存储可能已满。');
    expect(textarea.value).toBe('雾蓝色安静克制');
    expect(onPick).not.toHaveBeenCalled();
    expect(container.querySelector('ul[aria-label="自存风格"]')).toBeNull();
  });

  it('删除时本机存储写不进去：状态行说明没删掉，这条风格仍在列表里', () => {
    saveCustomStyle({ name: '雾蓝', prompt: '雾蓝色', setKey: 'lounge' }, mem);
    mem.setItem = () => {
      throw new Error('quota');
    };
    const { container, customButtons } = view();
    fireEvent.click(container.querySelector('.sc-style-remove') as HTMLButtonElement);
    expect(container.querySelector('.sc-style-note')?.textContent).toBe('浏览器存不下这次删除，这条风格还在。');
    expect(customButtons()).toHaveLength(1);
  });
});
