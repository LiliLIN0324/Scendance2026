// @vitest-environment jsdom
/**
 * 角色设计分步面板护栏（2026-12-05 第二十七批）。
 *
 * 为什么补：这条链路每一步都要花钱（参考图 → 四视图 → 绑骨 → 动作重定向），坏掉的表现都是
 * 「安静地白扣一次额度」或「产物取不回来但没人说原因」：
 * ① 没勾额度确认就提交了，或提交失败后勾还留着（下次误触直接再扣一次）；
 * ② 上一步还在提交中又点下一步（`busyStep` 护栏）；
 * ③ 任务还在排队 / 已失败时把「取回」当成成功，或产物里没有可用文件时不说；
 * ④ 绑骨产物取回后没回填到动作重定向那一步（整条链断在第 5 步）；
 * ⑤ 动作一个都不选也能提交。
 *
 * `../lib/character-generate` 只换桩四个 submit；`../lib/lux3d-import` 只换桩 `fetchLux3dTask`；
 * `CHARACTER_STEPS` / `DEFAULT_CHARACTER_ANIMATIONS` / `CHARACTER_ANIMATION_PRESETS` /
 * `imageOutputOf` / `modelOutputOf` 全部用生产实现。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const gen = vi.hoisted(() => ({
  reference: vi.fn(),
  fourView: vi.fn(),
  rig: vi.fn(),
  retarget: vi.fn(),
  fetchTask: vi.fn(),
}));

vi.mock('../lib/character-generate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/character-generate')>();
  return {
    ...actual,
    submitCharacterReference: (...args: unknown[]) => gen.reference(...args),
    submitCharacterFourView: (...args: unknown[]) => gen.fourView(...args),
    submitCharacterRig: (...args: unknown[]) => gen.rig(...args),
    submitCharacterRetarget: (...args: unknown[]) => gen.retarget(...args),
  };
});

vi.mock('../lib/lux3d-import', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/lux3d-import')>();
  return { ...actual, fetchLux3dTask: (...args: unknown[]) => gen.fetchTask(...args) };
});

const { CharacterDesignPanel } = await import('./character-design-panel');
const { CHARACTER_STEPS, DEFAULT_CHARACTER_ANIMATIONS } = await import('../lib/character-flow');
const { CHARACTER_ANIMATION_PRESETS } = await import('../lib/character-generate');

const OK = { ok: true, taskid: 'T-1', lane: 'direct' } as const;

function view() {
  const rendered = render(<CharacterDesignPanel />);
  const chip = rendered.container.querySelector('button.ap-gen-chip') as HTMLButtonElement;
  fireEvent.click(chip);
  const body = rendered.container.querySelector('.sc-material-create-menu') as HTMLElement;
  const sections = Array.from(body.querySelectorAll('section')) as HTMLElement[];
  const buttons = (index: number) => Array.from(sections[index].querySelectorAll('button')) as HTMLButtonElement[];
  const note = () => body.querySelector('p.sc-note[role="status"]')?.textContent ?? '';
  const credit = () => body.querySelector('input[aria-label="确认扣额度后才提交"]') as HTMLInputElement;
  return { ...rendered, chip, body, sections, buttons, note, credit };
}

function readyToSubmit() {
  const v = view();
  fireEvent.change(v.sections[0].querySelector('textarea') as HTMLTextAreaElement, { target: { value: '女性志愿者' } });
  fireEvent.click(v.credit());
  return v;
}

beforeEach(() => {
  gen.reference.mockReset();
  gen.fourView.mockReset();
  gen.rig.mockReset();
  gen.retarget.mockReset();
  gen.fetchTask.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CharacterDesignPanel 骨架', () => {
  it('默认收起，只有一颗「设计新角色」', () => {
    const { container } = render(<CharacterDesignPanel />);
    const button = container.querySelector('button.ap-gen-chip') as HTMLButtonElement;
    expect(container.querySelector('.sc-lib-tree-panel')?.getAttribute('aria-label')).toBe('角色设计');
    expect(button.textContent?.endsWith('设计新角色')).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.sc-material-create-menu')).toBeNull();
  });

  it('点开五步，标题与提示都来自生产 CHARACTER_STEPS', () => {
    const { sections } = view();
    expect(sections).toHaveLength(5);
    CHARACTER_STEPS.forEach((step, index) => {
      const header = sections[index].querySelector('.sc-material-create-field') as HTMLElement;
      expect(header.querySelector('strong')?.textContent).toBe(`${index + 1}. ${step.label}`);
      expect(header.textContent).toContain(step.hint);
    });
  });

  it('再点一次收起', () => {
    const { chip, container } = view();
    fireEvent.click(chip);
    expect(container.querySelector('.sc-material-create-menu')).toBeNull();
  });

  it('没提交过时：没有状态标签、没有「产物已取回」、取回按钮全禁用', () => {
    const { body, buttons } = view();
    expect(body.textContent).not.toContain('产物已取回');
    expect(buttons(0)[1].disabled).toBe(true);
    expect(buttons(1)[1].disabled).toBe(true);
    expect(buttons(3)[1].disabled).toBe(true);
    expect(buttons(4)[1].disabled).toBe(true);
  });
});

describe('CharacterDesignPanel 额度与忙碌护栏', () => {
  it('没勾额度确认：不提交，只提示', () => {
    const v = view();
    fireEvent.change(v.sections[0].querySelector('textarea') as HTMLTextAreaElement, { target: { value: '志愿者' } });
    fireEvent.click(v.buttons(0)[0]);
    expect(gen.reference).not.toHaveBeenCalled();
    expect(v.note()).toBe('请先勾选「确认扣额度」后再提交。');
  });

  it('额度勾的读屏名与说明', () => {
    const { credit } = view();
    expect(credit().getAttribute('aria-label')).toBe('确认扣额度后才提交');
    expect(credit().parentElement?.textContent).toContain('确认扣额度后才会提交');
    expect(credit().checked).toBe(false);
  });

  it('提交中：那一步显示「提交中…」，其它步骤被 busyStep 挡住', async () => {
    let release: (value: unknown) => void = () => undefined;
    gen.reference.mockReturnValue(new Promise(resolve => { release = resolve; }));
    const v = readyToSubmit();
    fireEvent.click(v.buttons(0)[0]);
    await waitFor(() => expect(v.buttons(0)[0].textContent).toBe('提交中…'));
    expect(v.credit().disabled).toBe(true);
    fireEvent.click(v.buttons(0)[0]);
    expect(gen.reference).toHaveBeenCalledTimes(1);
    await act(async () => { release(OK); });
  });

  it('成功：记下任务号与「排队中」，提示去取回；额度勾保留给下一步', async () => {
    gen.reference.mockResolvedValue(OK);
    const v = readyToSubmit();
    fireEvent.click(v.buttons(0)[0]);
    await waitFor(() => expect(v.note()).toBe('已提交生成。完成后点该步的「取回」查看产物。'));
    expect(v.sections[0].textContent).toContain('排队中');
    expect(v.buttons(0)[1].disabled).toBe(false);
    expect(v.credit().checked).toBe(true);
  });

  it('失败：写出原因并清掉额度勾（下次必须重新确认）', async () => {
    gen.reference.mockResolvedValue({ ok: false, stub: false, message: '额度不足。' });
    const v = readyToSubmit();
    fireEvent.click(v.buttons(0)[0]);
    await waitFor(() => expect(v.note()).toBe('额度不足。'));
    expect(v.credit().checked).toBe(false);
  });

  it('stub 失败（没通道）：写提示但不清勾', async () => {
    gen.reference.mockResolvedValue({ ok: false, stub: true, message: '这次还不能提交。' });
    const v = readyToSubmit();
    fireEvent.click(v.buttons(0)[0]);
    await waitFor(() => expect(v.note()).toBe('这次还不能提交。'));
    expect(v.credit().checked).toBe(true);
  });

  it('面板卸载后提交才回来：不写状态也不抛', async () => {
    let release: (value: unknown) => void = () => undefined;
    gen.reference.mockReturnValue(new Promise(resolve => { release = resolve; }));
    const v = readyToSubmit();
    fireEvent.click(v.buttons(0)[0]);
    v.unmount();
    await act(async () => { release(OK); });
    expect(gen.reference).toHaveBeenCalledTimes(1);
  });
});

describe('CharacterDesignPanel 第一步：参考形象', () => {
  it('描述框的读屏名、长度上限与占位提示', () => {
    const textarea = view().sections[0].querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.getAttribute('aria-label')).toBe('角色描述');
    expect(textarea.getAttribute('rows')).toBe('3');
    expect(textarea.getAttribute('maxlength')).toBe('4000');
    expect(textarea.getAttribute('placeholder')).toBe('例如：女性志愿者，红白志愿马甲，A 字站姿，纯白背景，单人，无道具');
  });

  it('空 / 全空格描述不能提交', () => {
    const v = view();
    expect(v.buttons(0)[0].disabled).toBe(true);
    fireEvent.change(v.sections[0].querySelector('textarea') as HTMLTextAreaElement, { target: { value: '   ' } });
    expect(v.buttons(0)[0].disabled).toBe(true);
  });

  it('提交把原话交出去（不做 trim 之外的加工）', async () => {
    gen.reference.mockResolvedValue(OK);
    const v = view();
    fireEvent.change(v.sections[0].querySelector('textarea') as HTMLTextAreaElement, { target: { value: '女性志愿者' } });
    fireEvent.click(v.credit());
    fireEvent.click(v.buttons(0)[0]);
    await waitFor(() => expect(gen.reference).toHaveBeenCalledWith('女性志愿者'));
  });
});

describe('CharacterDesignPanel 第二步：四视图', () => {
  const png = (name = 'ref.png') => new File(['x'], name, { type: 'image/png' });

  function pick(v: ReturnType<typeof view>, file: File) {
    fireEvent.change(v.sections[1].querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });
  }

  it('没选参考图不能提交；补充描述可留空', () => {
    const v = view();
    expect(v.buttons(1)[0].disabled).toBe(true);
    expect((v.sections[1].querySelector('input[aria-label="四视图补充描述"]') as HTMLInputElement).value).toBe('');
  });

  it('选好图后显示文件名并可提交；补充描述为空时传 undefined', async () => {
    gen.fourView.mockResolvedValue(OK);
    const v = view();
    pick(v, png());
    await waitFor(() => expect(v.sections[1].querySelector('p.sc-note')?.textContent).toBe('ref.png'));
    expect(v.buttons(1)[0].disabled).toBe(false);
    fireEvent.click(v.credit());
    fireEvent.click(v.buttons(1)[0]);
    await waitFor(() => expect(gen.fourView).toHaveBeenCalledTimes(1));
    const [dataUrl, extra] = gen.fourView.mock.calls[0] as [string, string | undefined];
    expect(dataUrl.startsWith('data:image/png')).toBe(true);
    expect(extra).toBeUndefined();
  });

  it('写了补充描述就一起交出去', async () => {
    gen.fourView.mockResolvedValue(OK);
    const v = view();
    pick(v, png());
    await waitFor(() => expect(v.buttons(1)[0].disabled).toBe(false));
    fireEvent.change(v.sections[1].querySelector('input[aria-label="四视图补充描述"]') as HTMLInputElement, { target: { value: '背面也要一致' } });
    fireEvent.click(v.credit());
    fireEvent.click(v.buttons(1)[0]);
    await waitFor(() => expect(gen.fourView).toHaveBeenCalledTimes(1));
    expect(gen.fourView.mock.calls[0][1]).toBe('背面也要一致');
  });

  it('非 PNG / JPEG、零字节、超 5 MB 都拒收并给同一句话', async () => {
    const v = view();
    pick(v, new File(['x'], 'a.gif', { type: 'image/gif' }));
    await waitFor(() => expect(v.note()).toBe('请选择不超过 5 MB 的 PNG 或 JPEG 图片。'));
    pick(v, new File([], 'empty.png', { type: 'image/png' }));
    await waitFor(() => expect(v.note()).toBe('请选择不超过 5 MB 的 PNG 或 JPEG 图片。'));
    const big = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
    pick(v, big);
    await waitFor(() => expect(v.note()).toBe('请选择不超过 5 MB 的 PNG 或 JPEG 图片。'));
    expect(v.buttons(1)[0].disabled).toBe(true);
  });

  it('读取失败给一句能照着改的话', async () => {
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      this.onerror?.(null as unknown as ProgressEvent<FileReader>);
    });
    const v = view();
    pick(v, png());
    await waitFor(() => expect(v.note()).toBe('图片读取失败，请重新选择。'));
  });
});

describe('CharacterDesignPanel 第三步：静态人形占位', () => {
  it('这一步只有回填输入框，没有提交按钮（链路未接入）', () => {
    const v = view();
    expect(v.sections[2].textContent).toContain('静态人形由四视图出模');
    expect(v.sections[2].querySelectorAll('button')).toHaveLength(0);
    const input = v.sections[2].querySelector('input[aria-label="静态人形模型地址"]') as HTMLInputElement;
    expect(input.getAttribute('placeholder')).toBe('https://…/model.glb');
  });
});

describe('CharacterDesignPanel 第四步：绑骨', () => {
  it('模型地址不是 https 就不能提交', () => {
    const v = view();
    const input = v.sections[2].querySelector('input[aria-label="静态人形模型地址"]') as HTMLInputElement;
    expect(v.buttons(3)[0].disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'http://x/model.glb' } });
    expect(v.buttons(3)[0].disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'https://x/model.glb' } });
    expect(v.buttons(3)[0].disabled).toBe(false);
  });

  it('提交把模型地址交出去', async () => {
    gen.rig.mockResolvedValue(OK);
    const v = view();
    fireEvent.change(v.sections[2].querySelector('input[aria-label="静态人形模型地址"]') as HTMLInputElement, { target: { value: 'https://x/model.glb' } });
    fireEvent.click(v.credit());
    fireEvent.click(v.buttons(3)[0]);
    await waitFor(() => expect(gen.rig).toHaveBeenCalledWith('https://x/model.glb'));
  });
});

describe('CharacterDesignPanel 第五步：动作重定向', () => {
  it('动作清单来自生产预设，默认勾上 Idle / Walk', () => {
    const v = view();
    const group = v.sections[4].querySelector('[role="group"]') as HTMLElement;
    expect(group.getAttribute('aria-label')).toBe('选择动作');
    const labels = Array.from(group.querySelectorAll('label')).map(label => label.textContent?.trim());
    expect(labels).toEqual(CHARACTER_ANIMATION_PRESETS.map(preset => `${preset.label}（${preset.id}）`));
    const boxes = Array.from(group.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    expect(boxes.map(box => box.checked)).toEqual(CHARACTER_ANIMATION_PRESETS.map(preset => DEFAULT_CHARACTER_ANIMATIONS.includes(preset.id)));
    expect(DEFAULT_CHARACTER_ANIMATIONS).toEqual(['Idle_Loop', 'Walk_Loop']);
  });

  it('能勾掉也能再勾回；一个都不选不能提交', () => {
    const v = view();
    const boxes = Array.from(v.sections[4].querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    expect(boxes[0].checked).toBe(false);
    expect(boxes[1].checked).toBe(false);
    expect(v.buttons(4)[0].disabled).toBe(true);
    fireEvent.click(boxes[0]);
    expect(boxes[0].checked).toBe(true);
  });

  it('没有带骨模型地址不能提交；取回后回填就能提交', async () => {
    gen.rig.mockResolvedValue(OK);
    gen.fetchTask.mockResolvedValue({ status: 2, statusLabel: '已完成', outputs: ['https://x/rig.glb'] });
    const v = view();
    expect(v.buttons(4)[0].disabled).toBe(true);
    fireEvent.change(v.sections[2].querySelector('input[aria-label="静态人形模型地址"]') as HTMLInputElement, { target: { value: 'https://x/model.glb' } });
    fireEvent.click(v.credit());
    fireEvent.click(v.buttons(3)[0]);
    await waitFor(() => expect(v.buttons(3)[1].disabled).toBe(false));
    fireEvent.click(v.buttons(3)[1]);
    await waitFor(() => expect(v.note()).toBe('已取回产物。'));
    expect(v.buttons(4)[0].disabled).toBe(false);
  });

  it('提交把带骨模型地址与当前选中的动作一起交出去', async () => {
    gen.retarget.mockResolvedValue(OK);
    const v = view();
    // 直接走「取回」把 rigUrl 填上：先给绑骨那步一个任务号。
    gen.rig.mockResolvedValue(OK);
    fireEvent.change(v.sections[2].querySelector('input[aria-label="静态人形模型地址"]') as HTMLInputElement, { target: { value: 'https://x/model.glb' } });
    fireEvent.click(v.credit());
    fireEvent.click(v.buttons(3)[0]);
    await waitFor(() => expect(v.buttons(3)[1].disabled).toBe(false));
    gen.fetchTask.mockResolvedValue({ status: 2, statusLabel: '已完成', outputs: ['https://x/rig.glb'] });
    fireEvent.click(v.buttons(3)[1]);
    await waitFor(() => expect(v.buttons(4)[0].disabled).toBe(false));
    const boxes = Array.from(v.sections[4].querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    fireEvent.click(boxes[2]);
    fireEvent.click(v.buttons(4)[0]);
    await waitFor(() => expect(gen.retarget).toHaveBeenCalledWith('https://x/rig.glb', ['Idle_Loop', 'Walk_Loop', 'Idle_Talking_Loop']));
  });
});

describe('CharacterDesignPanel 取回产物', () => {
  async function withTask() {
    gen.reference.mockResolvedValue(OK);
    const v = readyToSubmit();
    fireEvent.click(v.buttons(0)[0]);
    await waitFor(() => expect(v.buttons(0)[1].disabled).toBe(false));
    return v;
  }

  it('排队 / 生成中：只更新状态标签并让你稍后再取', async () => {
    const v = await withTask();
    gen.fetchTask.mockResolvedValue({ status: 1, statusLabel: '生成中', outputs: [] });
    fireEvent.click(v.buttons(0)[1]);
    await waitFor(() => expect(v.note()).toBe('生成中，稍后再点取回。'));
    expect(v.sections[0].textContent).toContain('生成中');
    expect(v.sections[0].textContent).not.toContain('产物已取回');
    expect(gen.fetchTask).toHaveBeenCalledWith('T-1');
  });

  it('失败 / 取消：让你回到该步重新提交，不写产物', async () => {
    const v = await withTask();
    gen.fetchTask.mockResolvedValue({ status: 4, statusLabel: '已失败', outputs: [] });
    fireEvent.click(v.buttons(0)[1]);
    await waitFor(() => expect(v.note()).toBe('已失败，请回到该步重新提交。'));
    expect(v.sections[0].textContent).not.toContain('产物已取回');
  });

  it('成功：挑出图片、显示预览图并标「产物已取回」', async () => {
    const v = await withTask();
    gen.fetchTask.mockResolvedValue({ status: 2, statusLabel: '已完成', outputs: ['https://x/a.txt', 'https://x/a.png'] });
    fireEvent.click(v.buttons(0)[1]);
    await waitFor(() => expect(v.note()).toBe('已取回产物。'));
    const img = v.sections[0].querySelector('img.sc-lib-tile-photo') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://x/a.png');
    expect(img.getAttribute('alt')).toBe('ref 预览');
    expect(img.style.maxWidth).toBe('160px');
    expect(v.sections[0].textContent).toContain('产物已取回');
  });

  it('产物里没有可用文件：说清楚，不写产物', async () => {
    const v = await withTask();
    gen.fetchTask.mockResolvedValue({ status: 2, statusLabel: '已完成', outputs: ['https://x/a.txt'] });
    fireEvent.click(v.buttons(0)[1]);
    await waitFor(() => expect(v.note()).toBe('产物里没找到可用的图片或模型文件。'));
    expect(v.sections[0].querySelector('img')).toBeNull();
  });

  it('取回报错：显示底层原因；非 Error 落兜底句', async () => {
    const v = await withTask();
    gen.fetchTask.mockRejectedValueOnce(new Error('任务号格式无效，无法取回模型。'));
    fireEvent.click(v.buttons(0)[1]);
    await waitFor(() => expect(v.note()).toBe('任务号格式无效，无法取回模型。'));
    gen.fetchTask.mockRejectedValueOnce('boom');
    fireEvent.click(v.buttons(0)[1]);
    await waitFor(() => expect(v.note()).toBe('取回任务失败，请稍后重试。'));
  });

  it('模型产物是一个新窗口链接，文字截到 80 字', async () => {
    gen.rig.mockResolvedValue(OK);
    const v = view();
    fireEvent.change(v.sections[2].querySelector('input[aria-label="静态人形模型地址"]') as HTMLInputElement, { target: { value: 'https://x/model.glb' } });
    fireEvent.click(v.credit());
    fireEvent.click(v.buttons(3)[0]);
    await waitFor(() => expect(v.buttons(3)[1].disabled).toBe(false));
    const long = `https://x/${'a'.repeat(120)}.glb`;
    gen.fetchTask.mockResolvedValue({ status: 2, statusLabel: '已完成', outputs: [long] });
    fireEvent.click(v.buttons(3)[1]);
    await waitFor(() => expect(v.note()).toBe('已取回产物。'));
    const link = v.sections[3].querySelector('a.sc-note') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(long);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noreferrer');
    expect(link.textContent).toBe(long.slice(0, 80));
  });

  it('没有任务号时点取回什么都不做', () => {
    const v = view();
    fireEvent.click(v.buttons(0)[1]);
    expect(gen.fetchTask).not.toHaveBeenCalled();
  });
});
