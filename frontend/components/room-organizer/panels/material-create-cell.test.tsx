// @vitest-environment jsdom
/**
 * 物料生成「＋」护栏（2026-12-05 第二十七批）。
 *
 * 为什么补：这颗按钮同时是「花钱」和「开面板」两个动作的入口，坏掉的表现都是安静的——
 * ① 没勾额度确认也提交了（真扣额度）或勾了却提交不了；
 * ② 失败后额度勾被清掉但提示没了 / stub 失败不该清勾却清了；
 * ③ 云端 lane 成功后还往本机「我的生成」里塞一条永远取不回的记录；
 * ④ 面板开了关不掉（点外面 / Esc 失效），或点面板里反而被关掉；
 * ⑤ 传了 onGenerate 还弹本地小菜单（2026-11-15 已统一交给生成面板）；
 * ⑥ 图片入口收了 5 MB 以外或非 PNG/JPEG 的文件。
 *
 * `../lib/material-generate`（提交 / 待取回列表 / staged 订阅）与 `../lib/facility-generated-models` 换桩；
 * `generatedObjectName` 与 `CREDIT_CONFIRM_LABEL` 用生产实现。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERATED_OBJECT_NAME_MAX, generatedObjectName } from '../lib/generated-object-name';
import { CREDIT_CONFIRM_LABEL } from '../lib/site-recon-mock';
import type { BackendSession } from '@/lib/backend-session';

const mg = vi.hoisted(() => ({
  submit: vi.fn(),
  add: vi.fn(),
  subscribe: vi.fn(),
  consume: vi.fn(),
}));

vi.mock('../lib/material-generate', () => ({
  submitMaterialGenerate: (...args: unknown[]) => mg.submit(...args),
  addPendingMaterial: (...args: unknown[]) => mg.add(...args),
  subscribeStagedMaterialGenerate: (listener: (request: { kind: 'text' | 'image'; prompt: string; nonce: number }) => void) => {
    mg.subscribe(listener);
    return () => undefined;
  },
}));

vi.mock('../lib/facility-generated-models', () => ({
  consumeFacilityGenerateLink: (...args: unknown[]) => mg.consume(...args),
}));

const { MaterialCreateCell } = await import('./material-create-cell');

const okDirect = { ok: true, taskid: 'T1', kind: 'text', lane: 'direct' } as const;
const okCloud = { ok: true, taskid: 'T2', kind: 'text', lane: 'cloud' } as const;

function panel(): HTMLElement | null {
  return document.body.querySelector('.sc-material-create-menu');
}

/** 只渲染、不点开（入口按钮语义用）。 */
function renderCell(props: Parameters<typeof MaterialCreateCell>[0] = {}) {
  const rendered = render(<MaterialCreateCell {...props} />);
  return { ...rendered, trigger: rendered.container.querySelector('button') as HTMLButtonElement };
}

/** 渲染并点开本地小菜单。 */
function open(props: Parameters<typeof MaterialCreateCell>[0] = {}) {
  const rendered = renderCell(props);
  if (!props.onGenerate) fireEvent.click(rendered.trigger);
  return rendered;
}

function noteText(): string {
  return panel()?.querySelector('.sc-note[role="status"]')?.textContent ?? '';
}

function goText() {
  fireEvent.click(panel()!.querySelector('button[role="menuitem"]') as HTMLButtonElement);
}

function goImage() {
  const items = panel()!.querySelectorAll('button[role="menuitem"]');
  fireEvent.click(items[1] as HTMLButtonElement);
}

function typePrompt(value: string) {
  fireEvent.change(panel()!.querySelector('textarea') as HTMLTextAreaElement, { target: { value } });
}

function creditBox(): HTMLInputElement {
  return panel()!.querySelector('input[type="checkbox"]') as HTMLInputElement;
}

function submitButton(): HTMLButtonElement {
  return panel()!.querySelector('button[type="submit"]') as HTMLButtonElement;
}

beforeEach(() => {
  mg.submit.mockReset();
  mg.add.mockReset();
  mg.subscribe.mockReset();
  mg.consume.mockReset();
  vi.stubGlobal('crypto', { randomUUID: () => 'uuid-1' });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MaterialCreateCell 入口按钮', () => {
  it('composer / action 用同一套类名，tile 用物料卡类名；chat 是内联形态、没有入口按钮', () => {
    expect(renderCell().trigger.className).toBe('ap-plus-btn ap-generate-btn');
    expect(renderCell({ variant: 'action' }).trigger.className).toBe('ap-gen-chip');
    expect(renderCell({ variant: 'tile' }).trigger.className).toBe('sc-material-card sc-material-plus');
    const chat = renderCell({ variant: 'chat' });
    expect(chat.container.querySelector('button.ap-plus-btn')).toBeNull();
    expect(chat.container.querySelector('.sc-material-create-menu.is-inline')).not.toBeNull();
  });

  it('只有 action 变体把「生成物料」写在按钮上；tile 写「＋ 生成」；图标对读屏隐藏', () => {
    const action = renderCell({ variant: 'action' }).trigger;
    expect(action.textContent?.endsWith('生成物料')).toBe(true);
    const composer = renderCell().trigger;
    expect(composer.textContent).not.toContain('生成物料');
    expect(composer.querySelector('.sc-material-symbol')?.getAttribute('aria-hidden')).toBe('true');
    expect(renderCell({ variant: 'tile' }).trigger.textContent).toBe('＋生成');
    expect(composer.getAttribute('aria-label')).toBe('生成物料');
  });

  it('读屏语义：默认是菜单，开了才有 aria-controls', () => {
    const { trigger } = renderCell();
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(panel()!.id);
  });

  it('disabled 时按钮不可点', () => {
    expect(renderCell({ disabled: true }).trigger.disabled).toBe(true);
    expect(renderCell().trigger.disabled).toBe(false);
  });

  it('传了 onGenerate：只开生成面板，不弹本地小菜单', () => {
    const onGenerate = vi.fn();
    const { trigger } = renderCell({ onGenerate });
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(trigger);
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
  });

  it('外壳类名按变体分（tile 才有 sc-material-tile）', () => {
    expect(renderCell().container.querySelector('.ap-generate')).not.toBeNull();
    expect(renderCell({ variant: 'tile' }).container.querySelector('.sc-material-tile.sc-material-create')).not.toBeNull();
  });
});

describe('MaterialCreateCell 小菜单开关', () => {
  it('点开是菜单，两条入口逐字；再点一次收起', () => {
    const { trigger } = open();
    expect(panel()!.getAttribute('role')).toBe('menu');
    expect(panel()!.getAttribute('aria-label')).toBe('生成物料');
    const items = Array.from(panel()!.querySelectorAll('button[role="menuitem"]')).map(b => b.textContent);
    expect(items).toEqual(['通过描述生成物料', '拍照/图片生成物料']);
    fireEvent.click(trigger);
    expect(panel()).toBeNull();
  });

  it('点面板外面收起', () => {
    open();
    fireEvent.pointerDown(document.body);
    expect(panel()).toBeNull();
  });

  it('点面板里面不收起', () => {
    open();
    fireEvent.pointerDown(panel()!);
    expect(panel()).not.toBeNull();
  });

  it('Esc 收起', () => {
    open();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(panel()).toBeNull();
  });

  it('其它键不收起', () => {
    open();
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(panel()).not.toBeNull();
  });

  it('关掉后不再监听（Esc / 外部点击都不报错也不再做事）', () => {
    const { trigger } = open();
    fireEvent.click(trigger);
    expect(panel()).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(document.body);
    expect(panel()).toBeNull();
  });

  it('「收起」把模式退回菜单，下次打开不是表单', () => {
    const { trigger } = open();
    goText();
    fireEvent.click(panel()!.querySelector('.sc-material-create-dismiss') as HTMLButtonElement);
    expect(panel()).toBeNull();
    fireEvent.click(trigger);
    expect(panel()!.getAttribute('role')).toBe('menu');
  });

  it('面板定位：默认贴在按钮上方，openBelow 贴在下方；左右不出画', () => {
    const { trigger } = renderCell();
    fireEvent.click(trigger);
    expect((panel() as HTMLElement).style.left).toBe('8px');
    expect((panel() as HTMLElement).style.bottom).toBe('776px');
    cleanup();

    const below = renderCell({ openBelow: true });
    fireEvent.click(below.trigger);
    expect((panel() as HTMLElement).style.top).toBe('8px');
    cleanup();

    const far = renderCell();
    vi.spyOn(far.trigger, 'getBoundingClientRect').mockReturnValue({ left: 5000, top: 100, bottom: 140, right: 5040, width: 40, height: 40, x: 5000, y: 100, toJSON: () => ({}) } as DOMRect);
    fireEvent.click(far.trigger);
    expect((panel() as HTMLElement).style.left).toBe(`${window.innerWidth - 290}px`);
  });
});

describe('MaterialCreateCell 描述生成', () => {
  it('进表单后是 dialog，读屏名与控件都对得上', () => {
    open();
    goText();
    expect(panel()!.getAttribute('role')).toBe('dialog');
    expect(panel()!.getAttribute('aria-label')).toBe('通过描述生成物料');
    const textarea = panel()!.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.getAttribute('aria-label')).toBe('物料描述');
    expect(textarea.getAttribute('rows')).toBe('3');
    expect(textarea.getAttribute('maxlength')).toBe('200');
    expect(textarea.getAttribute('placeholder')).toBe('例如：一把沙滩折叠椅');
  });

  it('空提示词 / 全空格不能提交', () => {
    open();
    goText();
    expect(submitButton().disabled).toBe(true);
    typePrompt('   ');
    expect(submitButton().disabled).toBe(true);
    expect(mg.submit).not.toHaveBeenCalled();
  });

  it('没勾额度确认：不提交，勾选框标 aria-invalid', () => {
    open();
    goText();
    typePrompt('一把沙滩折叠椅');
    expect(creditBox().getAttribute('aria-label')).toBe(CREDIT_CONFIRM_LABEL);
    expect(creditBox().parentElement?.textContent).toContain('确认扣额度后才会提交');
    fireEvent.click(submitButton());
    expect(mg.submit).not.toHaveBeenCalled();
    expect(creditBox().getAttribute('aria-invalid')).toBe('true');
  });

  it('勾上后 aria-invalid 消失，提交的是 trim 过的提示词', async () => {
    mg.submit.mockResolvedValue(okDirect);
    open();
    goText();
    typePrompt('  一把沙滩折叠椅  ');
    fireEvent.click(creditBox());
    expect(creditBox().getAttribute('aria-invalid')).toBe('false');
    fireEvent.click(submitButton());
    await waitFor(() => expect(mg.submit).toHaveBeenCalledTimes(1));
    expect(mg.submit).toHaveBeenCalledWith({ kind: 'text', prompt: '一把沙滩折叠椅' }, {});
  });

  it('提交中按钮与输入都禁用，文案变「提交中…」', async () => {
    let release: (value: unknown) => void = () => undefined;
    mg.submit.mockReturnValue(new Promise(resolve => { release = resolve; }));
    open();
    goText();
    typePrompt('椅子');
    fireEvent.click(creditBox());
    fireEvent.click(submitButton());
    await waitFor(() => expect(submitButton().textContent).toBe('提交中…'));
    expect(submitButton().disabled).toBe(true);
    expect((panel()!.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(true);
    await act(async () => { release(okDirect); });
  });

  it('成功（本机 / 直连）：清输入清勾、落待取回 + 设施链接、提示去「我的生成」看', async () => {
    mg.submit.mockResolvedValue(okDirect);
    const prompt = '一把深色沙滩折叠椅';
    const shortName = generatedObjectName(prompt);
    open();
    goText();
    typePrompt(prompt);
    fireEvent.click(creditBox());
    fireEvent.click(submitButton());
    await waitFor(() => expect(noteText()).toBe('已开始生成。完成后可在「我的生成」查看。'));
    expect(mg.add).toHaveBeenCalledWith({ id: 'pending:T1', name: shortName, shipped: false });
    expect(mg.consume).toHaveBeenCalledWith('T1', shortName);
    // 入库只留短名：整段提示词是规格，不是物件名（画布标签 / 候选条会被长句撑爆）。
    expect(shortName.length).toBeLessThan(prompt.length);
    expect(shortName.length).toBeLessThanOrEqual(GENERATED_OBJECT_NAME_MAX);
    expect((panel()!.querySelector('textarea') as HTMLTextAreaElement).value).toBe('');
    expect(creditBox().checked).toBe(false);
  });

  it('成功（云端队列）：提示自动进画布，且不落本机待取回', async () => {
    mg.submit.mockResolvedValue(okCloud);
    open();
    goText();
    typePrompt('椅子');
    fireEvent.click(creditBox());
    fireEvent.click(submitButton());
    await waitFor(() => expect(noteText()).toBe('已开始生成。完成后会自动加入画布。'));
    expect(mg.add).not.toHaveBeenCalled();
    expect(mg.consume).not.toHaveBeenCalled();
  });

  it('失败：把原因写出来，并清掉额度勾（下次必须重新确认）', async () => {
    mg.submit.mockResolvedValue({ ok: false, stub: false, message: '额度不足。' });
    open();
    goText();
    typePrompt('椅子');
    fireEvent.click(creditBox());
    fireEvent.click(submitButton());
    await waitFor(() => expect(noteText()).toBe('额度不足。'));
    expect(creditBox().checked).toBe(false);
    expect((panel()!.querySelector('textarea') as HTMLTextAreaElement).value).toBe('椅子');
    expect(mg.add).not.toHaveBeenCalled();
  });

  it('stub 失败（没通道）：写提示但不清勾——通道可能马上接上', async () => {
    mg.submit.mockResolvedValue({ ok: false, stub: true, message: '这次还不能提交。' });
    open();
    goText();
    typePrompt('椅子');
    fireEvent.click(creditBox());
    fireEvent.click(submitButton());
    await waitFor(() => expect(noteText()).toBe('这次还不能提交。'));
    expect(creditBox().checked).toBe(true);
  });

  it('返回按钮回到菜单', () => {
    open();
    goText();
    fireEvent.click(panel()!.querySelector('.sc-material-create-actions button[type="button"]') as HTMLButtonElement);
    expect(panel()!.getAttribute('role')).toBe('menu');
  });

  it('登录云项目后走服务端队列：带 provider aholo 与请求号', async () => {
    mg.submit.mockResolvedValue(okCloud);
    const createGenerationJob = vi.fn().mockResolvedValue({ id: 'J1' });
    const uploadGenerationReference = vi.fn().mockResolvedValue({ id: 'R1' });
    const controller = { createGenerationJob, uploadGenerationReference } as unknown as BackendSession;
    open({ controller });
    goText();
    typePrompt('椅子');
    fireEvent.click(creditBox());
    fireEvent.click(submitButton());
    await waitFor(() => expect(mg.submit).toHaveBeenCalledTimes(1));
    const options = mg.submit.mock.calls[0][1] as { cloud: { createJob: (p: string, o: { kind: string }) => Promise<{ id: string }>; uploadReference: (f: File) => Promise<{ id: string }> } };
    expect(Object.keys(options)).toEqual(['cloud']);
    await options.cloud.createJob('椅子', { kind: 'text' });
    expect(createGenerationJob).toHaveBeenCalledWith('椅子', 'uuid-1', { kind: 'text', provider: 'aholo' });
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    await options.cloud.uploadReference(file);
    expect(uploadGenerationReference).toHaveBeenCalledWith(file);
  });
});

describe('MaterialCreateCell 图片生成', () => {
  const png = (name = 'chair.png') => new File(['x'], name, { type: 'image/png' });

  function pick(file: File) {
    const input = panel()!.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
  }

  it('进表单后读屏名与 accept 对得上；没选图不能提交', () => {
    open();
    goImage();
    expect(panel()!.getAttribute('aria-label')).toBe('拍照/图片生成物料');
    expect((panel()!.querySelector('input[type="file"]') as HTMLInputElement).getAttribute('accept')).toBe('image/png,image/jpeg');
    expect(submitButton().disabled).toBe(true);
  });

  it('选好图后显示文件名，提交按钮可用', async () => {
    open();
    goImage();
    pick(png());
    await waitFor(() => expect(panel()!.querySelector('p.sc-note')?.textContent).toBe('chair.png'));
    expect(submitButton().disabled).toBe(false);
  });

  it('非 PNG / JPEG、零字节、超 5 MB 都拒收并给同一句话', async () => {
    open();
    goImage();
    pick(new File(['x'], 'a.gif', { type: 'image/gif' }));
    await waitFor(() => expect(noteText()).toBe('请选择不超过 5 MB 的 PNG 或 JPEG 图片。'));
    expect(submitButton().disabled).toBe(true);

    pick(new File([], 'empty.png', { type: 'image/png' }));
    await waitFor(() => expect(noteText()).toBe('请选择不超过 5 MB 的 PNG 或 JPEG 图片。'));

    pick(new File(['x'], 'big.png', { type: 'image/png' }));
    const big = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
    pick(big);
    await waitFor(() => expect(noteText()).toBe('请选择不超过 5 MB 的 PNG 或 JPEG 图片。'));
  });

  it('读取失败给一句能照着改的话', async () => {
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      this.onerror?.(null as unknown as ProgressEvent<FileReader>);
    });
    open();
    goImage();
    pick(png());
    await waitFor(() => expect(noteText()).toBe('图片读取失败，请重新选择。'));
    expect(submitButton().disabled).toBe(true);
  });

  it('提交：带 data URL 与文件名，成功后落待取回（名字去掉扩展名）', async () => {
    mg.submit.mockResolvedValue({ ...okDirect, kind: 'image' });
    open();
    goImage();
    pick(png('沙滩椅.png'));
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    fireEvent.click(creditBox());
    fireEvent.click(submitButton());
    await waitFor(() => expect(mg.submit).toHaveBeenCalledTimes(1));
    const payload = mg.submit.mock.calls[0][0] as { kind: string; imageDataUrl: string; prompt: string };
    expect(payload.kind).toBe('image');
    expect(payload.imageDataUrl.startsWith('data:image/png')).toBe(true);
    expect(payload.prompt).toBe('沙滩椅.png');
    await waitFor(() => expect(noteText()).toBe('已开始生成。完成后可在「我的生成」查看。'));
    const shortName = generatedObjectName('沙滩椅', '图片物料');
    expect(mg.add).toHaveBeenCalledWith({ id: 'pending:T1', name: shortName, shipped: false });
    expect(mg.consume).toHaveBeenCalledWith('T1', shortName);
  });

  it('没勾额度确认不提交', async () => {
    open();
    goImage();
    pick(png());
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    fireEvent.click(submitButton());
    expect(mg.submit).not.toHaveBeenCalled();
    expect(creditBox().getAttribute('aria-invalid')).toBe('true');
  });
});

describe('MaterialCreateCell 对话点名生成', () => {
  it('不传 listenForAsk 就不订阅', () => {
    open();
    expect(mg.subscribe).not.toHaveBeenCalled();
  });

  it('活动对话点名「用描述生成」：打开表单并填上原话，仍须确认额度', () => {
    open({ listenForAsk: true });
    expect(mg.subscribe).toHaveBeenCalledTimes(1);
    const listener = mg.subscribe.mock.calls[0][0] as (r: { kind: 'text' | 'image'; prompt: string; nonce: number }) => void;
    act(() => { listener({ kind: 'text', prompt: '一把藤椅', nonce: 1 }); });
    expect(panel()!.getAttribute('aria-label')).toBe('通过描述生成物料');
    expect((panel()!.querySelector('textarea') as HTMLTextAreaElement).value).toBe('一把藤椅');
    expect(creditBox().checked).toBe(false);
    expect(mg.submit).not.toHaveBeenCalled();
  });

  it('点名「用图片生成」：开图片表单并提示先选图', () => {
    open({ listenForAsk: true });
    const listener = mg.subscribe.mock.calls[0][0] as (r: { kind: 'text' | 'image'; prompt: string; nonce: number }) => void;
    act(() => { listener({ kind: 'image', prompt: '', nonce: 2 }); });
    expect(panel()!.getAttribute('aria-label')).toBe('拍照/图片生成物料');
    expect(noteText()).toBe('请选一张照片。确认额度后才会提交。');
  });
});

describe('MaterialCreateCell 对话内联形态', () => {
  it('chat 变体不要入口按钮，直接渲染一组选项', () => {
    const { container } = render(<MaterialCreateCell variant="chat" />);
    expect(container.querySelector('button.ap-plus-btn')).toBeNull();
    const group = container.querySelector('.sc-material-create-menu.is-inline') as HTMLElement;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.textContent).toContain('你想怎么添加物料？');
    expect(Array.from(group.querySelectorAll('.sc-library-chat-choices button')).map(b => b.textContent)).toEqual(['用描述生成', '用图片生成']);
  });

  it('给了 importSlot 才出「导入素材」，点了把槽位内容摆出来并能返回', () => {
    const { container } = render(<MaterialCreateCell variant="chat" importSlot={<p>导入区</p>} />);
    const choices = Array.from(container.querySelectorAll('.sc-library-chat-choices button')).map(b => b.textContent);
    expect(choices).toEqual(['导入素材', '用描述生成', '用图片生成']);
    fireEvent.click(container.querySelectorAll('.sc-library-chat-choices button')[0] as HTMLButtonElement);
    expect(container.textContent).toContain('导入区');
    expect(container.querySelector('.sc-material-create-menu')?.textContent).toContain('返回');
  });

  it('内联形态没有「收起」（它本来就嵌在对话里）', () => {
    const { container } = render(<MaterialCreateCell variant="chat" />);
    fireEvent.click(container.querySelectorAll('.sc-library-chat-choices button')[0] as HTMLButtonElement);
    expect(container.querySelector('.sc-material-create-dismiss')).toBeNull();
  });
});
