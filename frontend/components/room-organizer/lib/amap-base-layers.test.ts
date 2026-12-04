import { describe, expect, it, vi } from 'vitest';
import { AMAP_BASE_MODES, applyAmapBaseMode, layersForMode, pluginIdsForMode } from './amap-base-layers';

function fakeAmap() {
  const calls: string[] = [];
  class Layer {
    constructor(public kind: string) {}
    setMap(target: unknown) { calls.push(`${this.kind}:${target ? 'on' : 'off'}`); }
  }
  return {
    calls,
    AMap: {
      plugin: (_ids: string[], cb: () => void) => cb(),
      TileLayer: {
        Satellite: class extends Layer { constructor() { super('Satellite'); } },
        RoadNet: class extends Layer { constructor() { super('RoadNet'); } },
        Traffic: class extends Layer { constructor() { super('Traffic'); } },
      },
    },
    map: { id: 'map' },
  };
}

describe('选址地图底图模式', () => {
  it('卫星+注记 = 卫星在下、注记在上', () => {
    expect(layersForMode('labels')).toEqual(['Satellite', 'RoadNet']);
    expect(pluginIdsForMode('labels')).toEqual(['AMap.TileLayer.Satellite', 'AMap.TileLayer.RoadNet']);
  });

  it('标准模式不挂任何层', () => {
    expect(layersForMode('normal')).toEqual([]);
  });

  it('切换时先摘旧层再挂新层', async () => {
    const { AMap, map, calls } = fakeAmap();
    const first = await applyAmapBaseMode({ AMap, map, mode: 'labels', mounted: [] });
    expect(calls).toEqual(['Satellite:on', 'RoadNet:on']);

    const second = await applyAmapBaseMode({ AMap, map, mode: 'traffic', mounted: first });
    expect(calls).toEqual(['Satellite:on', 'RoadNet:on', 'Satellite:off', 'RoadNet:off', 'Traffic:on']);
    expect(second).toHaveLength(1);

    await applyAmapBaseMode({ AMap, map, mode: 'normal', mounted: second });
    expect(calls.at(-1)).toBe('Traffic:off');
  });

  it('层插件缺失时不抛错，只挂能挂的', async () => {
    const { AMap, map } = fakeAmap();
    const partial = { plugin: AMap.plugin, TileLayer: { Satellite: AMap.TileLayer.Satellite } };
    const next = await applyAmapBaseMode({ AMap: partial, map, mode: 'labels', mounted: [] });
    expect(next).toHaveLength(1);
  });

  it('插件加载抛错也能继续', async () => {
    const { AMap, map } = fakeAmap();
    const boom = { plugin: () => { throw new Error('no plugin'); }, TileLayer: AMap.TileLayer };
    const next = await applyAmapBaseMode({ AMap: boom, map, mode: 'satellite', mounted: [] });
    expect(next).toHaveLength(1);
  });

  it('默认模式排在最前，是卫星+注记', () => {
    expect(AMAP_BASE_MODES[0]?.value).toBe('labels');
  });

  it('夜间用高德自己的暗色样式，其余用标准样式', async () => {
    const { AMap } = fakeAmap();
    const styles: string[] = [];
    const map = { setMapStyle: (style: string) => styles.push(style) };
    await applyAmapBaseMode({ AMap, map, mode: 'dark', mounted: [] });
    await applyAmapBaseMode({ AMap, map, mode: 'labels', mounted: [] });
    expect(styles).toEqual(['amap://styles/dark', 'amap://styles/whitesmoke']);
  });

  it('没地图实例时直接返回空，不碰插件', async () => {
    const { AMap } = fakeAmap();
    const plugin = vi.spyOn(AMap, 'plugin');
    const next = await applyAmapBaseMode({ AMap, map: null, mode: 'labels', mounted: [] });
    expect(next).toEqual([]);
    expect(plugin).not.toHaveBeenCalled();
  });
});
