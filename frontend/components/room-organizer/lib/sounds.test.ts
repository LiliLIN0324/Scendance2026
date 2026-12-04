/**
 * 界面提示音合成护栏（2026-12-05 第二十批）。
 *
 * 为什么补：`sounds.ts` 是一整套 Web Audio 合成（无音频资源、无三方库），零测试。
 * 它坏掉没人会发现：听不到提示音只是「好像少了点什么」，而**报错**才会被看见——
 * 但它偏偏是放在 `place` / `remove` / `rotate` / `success` 这种高频交互里的，
 * 一次抛错就可能把摆放/删除整条交互打断。另外它有三处刻意的降级：
 * 没有 `window`（SSR/静态导出预渲染）、没有 `AudioContext`（老浏览器/无头环境）、
 * 构造函数抛错（音频设备不可用）——这三条都必须「安静地什么都不做」。
 *
 * 钉住：四类提示音的波形/频率/时长/峰值增益；包络三段（起 0 → 0.01 s 线性到峰值 →
 * 时长处指数衰减到 0.0001）；频率下限 40 Hz；`connect` 链是 振荡器 → 增益 → destination；
 * `start(now)` / `stop(now + 时长 + 0.02)`；上下文单例；suspended 时先 `resume()` 且
 * 不阻塞播放、resume 被拒也不抛；三条降级路径不抛错；`webkitAudioContext` 回退。
 *
 * 没钉的：`CUE_SPECS` 未导出，`Math.max(40, endFreq)` 的 40 Hz 下限在现有四类提示音
 * （endFreq 最低 140）下走不到，只能靠注释守住；未知 cue 名会在 `spec.type` 上抛
 * TypeError（类型签名挡住，运行时没有第二道防线）——现状如此，未作为契约钉住。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface ParamCall { method: string; value: number; time: number }

class FakeParam {
  calls: ParamCall[] = [];
  setValueAtTime(value: number, time: number) { this.calls.push({ method: 'setValueAtTime', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.calls.push({ method: 'linearRampToValueAtTime', value, time }); }
  exponentialRampToValueAtTime(value: number, time: number) { this.calls.push({ method: 'exponentialRampToValueAtTime', value, time }); }
}

class FakeOscillator {
  type = 'sine';
  frequency = new FakeParam();
  connect = vi.fn((node: unknown) => node);
  start = vi.fn();
  stop = vi.fn();
}

class FakeGain {
  gain = new FakeParam();
  connect = vi.fn((node: unknown) => node);
}

class FakeContext {
  static instances: FakeContext[] = [];
  state: 'running' | 'suspended' = 'running';
  currentTime = 1.5;
  destination = { id: 'destination' };
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  resume = vi.fn(() => Promise.resolve());
  constructor() { FakeContext.instances.push(this); }
  createOscillator() { const node = new FakeOscillator(); this.oscillators.push(node); return node; }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node; }
}

type PlaySound = (cue: 'place' | 'remove' | 'rotate' | 'success') => void;

let playSound: PlaySound;

/** 重新加载模块：上下文单例是模块级状态，每个用例都要从干净状态开始。 */
async function loadModule() {
  vi.resetModules();
  ({ playSound } = await import('./sounds'));
}

function installContext(Ctor: unknown) {
  vi.stubGlobal('window', { AudioContext: Ctor });
}

beforeEach(async () => {
  FakeContext.instances = [];
  await loadModule();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 播放一次并返回这次新建的振荡器/增益节点。 */
function play(cue: 'place' | 'remove' | 'rotate' | 'success') {
  playSound(cue);
  const ctx = FakeContext.instances.at(-1)!;
  return { ctx, oscillator: ctx.oscillators.at(-1)!, gain: ctx.gains.at(-1)! };
}

describe('playSound 降级路径', () => {
  it('没有 window（SSR / 静态预渲染）时安静返回，不抛错', () => {
    vi.stubGlobal('window', undefined);
    expect(() => playSound('place')).not.toThrow();
    expect(FakeContext.instances).toHaveLength(0);
  });

  it('浏览器没有 AudioContext 也没有 webkitAudioContext 时安静返回', () => {
    vi.stubGlobal('window', {});
    expect(() => playSound('success')).not.toThrow();
  });

  it('AudioContext 构造函数抛错（音频设备不可用）时不抛错', () => {
    const boom = vi.fn(() => { throw new Error('NotSupportedError'); });
    installContext(boom);
    expect(() => playSound('remove')).not.toThrow();
    expect(boom).toHaveBeenCalledTimes(1);
  });

  it('构造函数抛错后下次仍会再试（不把失败缓存成永久静音）', () => {
    const boom = vi.fn(() => { throw new Error('NotSupportedError'); });
    installContext(boom);
    playSound('place');
    playSound('place');
    expect(boom).toHaveBeenCalledTimes(2);
  });

  it('只有 webkitAudioContext 时走回退构造函数', () => {
    vi.stubGlobal('window', { webkitAudioContext: FakeContext });
    playSound('rotate');
    expect(FakeContext.instances).toHaveLength(1);
    expect(FakeContext.instances[0].oscillators).toHaveLength(1);
  });

  it('AudioContext 存在时优先用它，不碰 webkit 回退', () => {
    const webkit = vi.fn();
    vi.stubGlobal('window', { AudioContext: FakeContext, webkitAudioContext: webkit });
    playSound('place');
    expect(FakeContext.instances).toHaveLength(1);
    expect(webkit).not.toHaveBeenCalled();
  });
});

describe('playSound 上下文单例与恢复', () => {
  it('上下文只建一次，后续播放复用', () => {
    installContext(FakeContext);
    playSound('place');
    playSound('remove');
    playSound('rotate');
    playSound('success');
    expect(FakeContext.instances).toHaveLength(1);
    expect(FakeContext.instances[0].oscillators).toHaveLength(4);
  });

  it('suspended 时先 resume，且不阻塞本次播放', () => {
    installContext(FakeContext);
    playSound('place');
    const ctx = FakeContext.instances[0];
    ctx.state = 'suspended';
    playSound('success');
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.oscillators).toHaveLength(2);
  });

  it('running 时不调用 resume', () => {
    installContext(FakeContext);
    playSound('place');
    expect(FakeContext.instances[0].resume).not.toHaveBeenCalled();
  });

  it('resume 被拒绝也不抛错，播放照常排程', async () => {
    installContext(FakeContext);
    playSound('place');
    const ctx = FakeContext.instances[0];
    ctx.state = 'suspended';
    ctx.resume = vi.fn(() => Promise.reject(new Error('NotAllowedError')));
    expect(() => playSound('success')).not.toThrow();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.oscillators).toHaveLength(2);
    await Promise.resolve();
  });
});

describe('playSound 四类提示音', () => {
  const SPECS = {
    place: { type: 'triangle', startFreq: 320, endFreq: 540, duration: 0.13, peakGain: 0.12 },
    remove: { type: 'sawtooth', startFreq: 380, endFreq: 140, duration: 0.18, peakGain: 0.1 },
    rotate: { type: 'square', startFreq: 220, endFreq: 220, duration: 0.05, peakGain: 0.08 },
    success: { type: 'sine', startFreq: 660, endFreq: 990, duration: 0.32, peakGain: 0.14 },
  } as const;

  it.each(Object.keys(SPECS) as Array<keyof typeof SPECS>)('%s：波形、频率、包络、时长按规格排程', (cue) => {
    installContext(FakeContext);
    const spec = SPECS[cue];
    const { ctx, oscillator, gain } = play(cue);
    const now = ctx.currentTime;

    expect(oscillator.type).toBe(spec.type);
    expect(oscillator.frequency.calls).toEqual([
      { method: 'setValueAtTime', value: spec.startFreq, time: now },
      { method: 'exponentialRampToValueAtTime', value: Math.max(40, spec.endFreq), time: now + spec.duration },
    ]);
    expect(gain.gain.calls).toEqual([
      { method: 'setValueAtTime', value: 0, time: now },
      { method: 'linearRampToValueAtTime', value: spec.peakGain, time: now + 0.01 },
      { method: 'exponentialRampToValueAtTime', value: 0.0001, time: now + spec.duration },
    ]);
    expect(oscillator.start).toHaveBeenCalledWith(now);
    expect(oscillator.stop).toHaveBeenCalledWith(now + spec.duration + 0.02);
  });

  it.each(Object.keys(SPECS) as Array<keyof typeof SPECS>)('%s：连接链是 振荡器 → 增益 → destination', (cue) => {
    installContext(FakeContext);
    const { ctx, oscillator, gain } = play(cue);
    expect(oscillator.connect).toHaveBeenCalledTimes(1);
    expect(oscillator.connect).toHaveBeenCalledWith(gain);
    expect(gain.connect).toHaveBeenCalledTimes(1);
    expect(gain.connect).toHaveBeenCalledWith(ctx.destination);
  });

  it('每次播放都新建一对节点（不复用已停止的振荡器）', () => {
    installContext(FakeContext);
    const first = play('place');
    const second = play('place');
    expect(second.oscillator).not.toBe(first.oscillator);
    expect(second.gain).not.toBe(first.gain);
  });

  it('峰值增益都远小于 1（提示音不该削波），频率都在可听范围内', () => {
    for (const spec of Object.values(SPECS)) {
      expect(spec.peakGain).toBeGreaterThan(0);
      expect(spec.peakGain).toBeLessThan(0.5);
      expect(spec.startFreq).toBeGreaterThanOrEqual(40);
      expect(spec.endFreq).toBeGreaterThanOrEqual(40);
      expect(spec.startFreq).toBeLessThan(2000);
      expect(spec.endFreq).toBeLessThan(2000);
      expect(spec.duration).toBeGreaterThan(0.01);
      expect(spec.duration).toBeLessThan(0.5);
    }
  });

  it('上升/下降方向符合语义：放件与成功上行，移除下行，旋转保持不变', () => {
    expect(SPECS.place.endFreq).toBeGreaterThan(SPECS.place.startFreq);
    expect(SPECS.success.endFreq).toBeGreaterThan(SPECS.success.startFreq);
    expect(SPECS.remove.endFreq).toBeLessThan(SPECS.remove.startFreq);
    expect(SPECS.rotate.endFreq).toBe(SPECS.rotate.startFreq);
  });
});
