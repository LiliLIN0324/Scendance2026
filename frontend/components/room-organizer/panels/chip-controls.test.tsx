// @vitest-environment jsdom
/**
 * 状态条里的药丸按钮与行内命名框护栏（2026-12-05 第二十四批）。
 *
 * 为什么补：`ChipNameField` 是 #374 用来自替 `window.prompt` 的行内命名框。它坏掉的表现很具体：
 * ① 空名也能提交（生成一堆叫「」的方案）；
 * ② Esc 取消时把事件漏出去，顺手把选区清掉或把抽屉关掉（注释写明「Cancel here, without also
 * deselecting or closing a drawer」）；
 * ③ 提交的是没 trim 的原文（前后空格进方案名）。
 * 三条都不报错，只有用户觉得「这个框很怪」。`ChipButton` 是它和状态条共用的药丸按钮。
 */
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChipButton, ChipNameField } from './chip-controls';

function setup(props: Partial<Parameters<typeof ChipNameField>[0]> = {}) {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <ChipNameField
      label="方案名"
      initialValue="初版"
      submitLabel="保存"
      onSubmit={onSubmit}
      onCancel={onCancel}
      {...props}
    />,
  );
  const input = view.container.querySelector('input') as HTMLInputElement;
  return { ...view, input, onSubmit, onCancel };
}

describe('ChipButton 药丸按钮', () => {
  it('默认 type=button（放在 form 里也不会误提交）', () => {
    const { container } = render(<ChipButton title="复制">复制</ChipButton>);
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('title')).toBe('复制');
    expect(button.textContent).toBe('复制');
  });

  it('可指定 type=submit（命名框的保存按钮用它）', () => {
    const { container } = render(<ChipButton type="submit" title="保存">保存</ChipButton>);
    expect(container.querySelector('button')?.getAttribute('type')).toBe('submit');
  });

  it('禁用时不可点、鼠标是 not-allowed、整体变淡', () => {
    const onClick = vi.fn();
    const { container } = render(<ChipButton title="保存" disabled onClick={onClick}>保存</ChipButton>);
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.style.cursor).toBe('not-allowed');
    expect(button.style.opacity).toBe('0.45');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('可用时点击照常回调，鼠标是 pointer、不变淡', () => {
    const onClick = vi.fn();
    const { container } = render(<ChipButton title="复制" onClick={onClick}>复制</ChipButton>);
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.style.cursor).toBe('pointer');
    expect(button.style.opacity).toBe('1');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('ChipNameField 行内命名框', () => {
  it('打开即聚焦，输入框有读屏名，初值原样在里面', () => {
    const { input, container } = setup();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-label')).toBe('方案名');
    expect(input.value).toBe('初版');
    expect(container.querySelector('form')).not.toBeNull();
  });

  it('聚焦时全选（像它替掉的那个对话框一样，改名不用先删）', () => {
    const { input } = setup();
    const select = vi.spyOn(input, 'select');
    fireEvent.focus(input);
    expect(select).toHaveBeenCalled();
  });

  it('回车提交的是 trim 过的名字', () => {
    const { input, onSubmit } = setup();
    fireEvent.change(input, { target: { value: '  夏日音乐节  ' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('夏日音乐节');
  });

  it('空名或全空格不能提交：保存按钮禁用，提交也不回调', () => {
    const { input, onSubmit, container } = setup();
    const submit = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    fireEvent.change(input, { target: { value: '   ' } });
    expect(submit.disabled).toBe(true);
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('有名字时保存按钮可用，点了就提交', () => {
    const { input, onSubmit, container } = setup();
    const submit = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    fireEvent.change(input, { target: { value: '音乐节' } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(onSubmit).toHaveBeenCalledWith('音乐节');
  });

  it('Esc 取消：自己吃掉事件，不许冒出去顺手取消选区或关抽屉', () => {
    const { input, onCancel } = setup();
    const outerKeyDown = vi.fn();
    document.addEventListener('keydown', outerKeyDown);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(outerKeyDown).not.toHaveBeenCalled();
    document.removeEventListener('keydown', outerKeyDown);
  });

  it('Esc 以外的键不取消', () => {
    const { input, onCancel } = setup();
    for (const key of ['Enter', 'a', 'ArrowLeft', 'Tab']) fireEvent.keyDown(input, { key });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('点右侧关闭按钮也是取消，且它不是 submit（不会顺手提交）', () => {
    const { container, onCancel, onSubmit } = setup();
    const cancel = container.querySelector('button[aria-label="取消"]') as HTMLButtonElement;
    expect(cancel.getAttribute('type')).toBe('button');
    expect(cancel.getAttribute('title')).toBe('取消');
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('名字长度有上限，默认 60，可按调用方给', () => {
    const { input } = setup();
    expect(input.getAttribute('maxlength')).toBe('60');
    const longer = setup({ maxLength: 12 });
    expect(longer.input.getAttribute('maxlength')).toBe('12');
  });
});
