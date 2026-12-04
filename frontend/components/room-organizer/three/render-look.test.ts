import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  applyRendererLook,
  BASE_ENVIRONMENT_INTENSITY,
  BASE_EXPOSURE,
  DEFAULT_EVENT_LIGHTING,
  LOOK_PRESETS,
  makeBackdropTexture,
  mixPresetHex,
  placeAccentLight,
  placeKeyLight,
  placeWashLights,
  resolveLook,
  SHADOW_LOOK,
} from './render-look';
import { deriveSceneLighting, NEUTRAL_SAMPLE } from './scene-lighting';
import type { EventLighting, LookPreset, ResolvedLook } from './render-look';
import type { SceneLighting } from './scene-lighting';

/**
 * render-look.ts 是编辑器 3D 视图、只读分享查看器、导出 PNG 三处**唯一**的色彩/光照档案。
 * 它被写出来就是为了修「同一套家具在编辑器里通透、在查看器和导出 PNG 里发灰」——
 * 这里任何一处漂移，用户只会在成图里看到色差，界面上不会有任何报错。
 */

const LIGHTINGS: readonly EventLighting[] = ['neutral', 'warm', 'cool'];

const MATCHED: SceneLighting = {
  exposure: 0.93,
  ambient: { color: 0x112233, intensity: 0.31 },
  hemisphere: { sky: 0x445566, ground: 0x778899, intensity: 0.44 },
  sun: { color: 0xaabbcc, intensity: 0.77 },
  envIntensity: 0.28,
  contrast: 1.02,
  saturation: 0.98,
  kelvin: 5200,
  perceived: 0.61,
};

/** 预设 → ResolvedLook 的字段映射（`key` 在两边含义不同：预设里是颜色，解出后 `key` 是强度）。 */
function expectedFromPreset(preset: LookPreset): ResolvedLook {
  return {
    exposure: preset.exposure,
    environment: preset.environment,
    background: preset.background,
    skyZenith: preset.skyZenith,
    sky: preset.sky,
    ground: preset.ground,
    hemisphere: preset.hemisphere,
    ambientColor: preset.sky,
    ambient: preset.ambient,
    keyColor: preset.key,
    key: preset.keyIntensity,
    spotColors: preset.spots,
    spotStrength: preset.spotStrength,
    accentColor: preset.accent,
    accentStrength: preset.accentStrength,
  };
}

describe('LOOK_PRESETS', () => {
  it('恰好三套预设，键就是三种色温', () => {
    expect(Object.keys(LOOK_PRESETS).sort()).toEqual(['cool', 'neutral', 'warm']);
  });

  it('每套预设的数值都有限，强度与曝光为正，色光恰好两盏', () => {
    for (const lighting of LIGHTINGS) {
      const preset = LOOK_PRESETS[lighting];
      for (const [key, value] of Object.entries(preset)) {
        if (typeof value === 'number') {
          expect(Number.isFinite(value), `${lighting}.${key}`).toBe(true);
        }
      }
      expect(preset.keyIntensity).toBeGreaterThan(0);
      expect(preset.hemisphere).toBeGreaterThan(0);
      expect(preset.ambient).toBeGreaterThan(0);
      expect(preset.spotStrength).toBeGreaterThan(0);
      expect(preset.accentStrength).toBeGreaterThan(0);
      expect(preset.environment).toBeGreaterThan(0);
      expect(preset.exposure).toBeGreaterThan(0);
      expect(preset.spots).toHaveLength(2);
    }
  });

  it('没有显式选择时的默认色温是 warm——编辑器与查看器必须同档', () => {
    expect(DEFAULT_EVENT_LIGHTING).toBe('warm');
  });

  it('首帧基准曝光与环境强度取 neutral 预设，事件光照架挂载前后不跳色', () => {
    expect(BASE_EXPOSURE).toBe(LOOK_PRESETS.neutral.exposure);
    expect(BASE_ENVIRONMENT_INTENSITY).toBe(LOOK_PRESETS.neutral.environment);
  });

  it('阴影设置三处共享且已冻结：pcf / 2048 / 负 bias / 正 normalBias', () => {
    expect(SHADOW_LOOK).toEqual({ type: 'pcf', mapSize: 2048, bias: -0.00025, normalBias: 0.035 });
    expect(Object.isFrozen(SHADOW_LOOK)).toBe(true);
  });
});

describe('resolveLook', () => {
  it('没有实拍匹配时逐字段映射预设', () => {
    for (const lighting of LIGHTINGS) {
      expect(resolveLook(lighting)).toEqual(expectedFromPreset(LOOK_PRESETS[lighting]));
    }
  });

  it('预设里的 key 是颜色、解出后的 key 是强度——两处不串位', () => {
    const resolved = resolveLook('warm');
    expect(resolved.keyColor).toBe(LOOK_PRESETS.warm.key);
    expect(resolved.key).toBe(LOOK_PRESETS.warm.keyIntensity);
    expect(resolved.keyColor).not.toBe(resolved.key);
  });

  it('环境光颜色跟天空色走，不是跟地面走', () => {
    for (const lighting of LIGHTINGS) {
      expect(resolveLook(lighting).ambientColor).toBe(LOOK_PRESETS[lighting].sky);
    }
  });

  it('未知色温回落 neutral 且不抛错', () => {
    expect(resolveLook('daylight' as EventLighting)).toEqual(expectedFromPreset(LOOK_PRESETS.neutral));
  });

  it('matched 为 null / undefined 都走预设路径', () => {
    expect(resolveLook('cool', null)).toEqual(expectedFromPreset(LOOK_PRESETS.cool));
    expect(resolveLook('cool', undefined)).toEqual(expectedFromPreset(LOOK_PRESETS.cool));
  });

  it('有实拍匹配时，亮度与色温项全部来自匹配结果', () => {
    const resolved = resolveLook('warm', MATCHED);
    expect(resolved.exposure).toBe(MATCHED.exposure);
    expect(resolved.environment).toBe(MATCHED.envIntensity);
    expect(resolved.sky).toBe(MATCHED.hemisphere.sky);
    expect(resolved.ground).toBe(MATCHED.hemisphere.ground);
    expect(resolved.hemisphere).toBe(MATCHED.hemisphere.intensity);
    expect(resolved.ambientColor).toBe(MATCHED.ambient.color);
    expect(resolved.ambient).toBe(MATCHED.ambient.intensity);
    expect(resolved.keyColor).toBe(MATCHED.sun.color);
    expect(resolved.key).toBe(MATCHED.sun.intensity);
  });

  it('有实拍匹配时背景渐变仍按预设走，不被匹配结果覆盖', () => {
    const resolved = resolveLook('cool', MATCHED);
    expect(resolved.background).toBe(LOOK_PRESETS.cool.background);
    expect(resolved.skyZenith).toBe(LOOK_PRESETS.cool.skyZenith);
  });

  it('实拍已定义色温时关掉人工色光：强度归零、颜色仍按预设', () => {
    const resolved = resolveLook('warm', MATCHED);
    expect(resolved.spotStrength).toBe(0);
    expect(resolved.accentStrength).toBe(0);
    expect(resolved.spotColors).toEqual(LOOK_PRESETS.warm.spots);
    expect(resolved.accentColor).toBe(LOOK_PRESETS.warm.accent);
  });

  it('接真推导结果（deriveSceneLighting）时字段齐全且无 NaN', () => {
    const lighting = deriveSceneLighting(NEUTRAL_SAMPLE);
    const resolved = resolveLook(DEFAULT_EVENT_LIGHTING, lighting);
    for (const [key, value] of Object.entries(resolved)) {
      if (typeof value === 'number') expect(Number.isFinite(value), key).toBe(true);
    }
    expect(resolved.spotStrength).toBe(0);
    expect(resolved.accentStrength).toBe(0);
    expect(resolved.exposure).toBe(lighting.exposure);
  });
});

describe('applyRendererLook', () => {
  it('三处统一：sRGB 输出 + ACES 色调映射 + 基准曝光 + 阴影开启 + PCF', () => {
    const renderer = {
      outputColorSpace: '',
      toneMapping: 0,
      toneMappingExposure: 0,
      shadowMap: { enabled: false, type: 0 },
    };
    applyRendererLook(THREE, renderer as unknown as Parameters<typeof applyRendererLook>[1]);
    expect(renderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(renderer.toneMappingExposure).toBe(BASE_EXPOSURE);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(renderer.shadowMap.type).toBe(THREE.PCFShadowMap);
  });

  it('不再用已废弃的 PCFSoftShadowMap', () => {
    const renderer = {
      outputColorSpace: '',
      toneMapping: 0,
      toneMappingExposure: 0,
      shadowMap: { enabled: false, type: 0 },
    };
    applyRendererLook(THREE, renderer as unknown as Parameters<typeof applyRendererLook>[1]);
    expect(renderer.shadowMap.type).not.toBe(THREE.PCFSoftShadowMap);
  });
});

describe('makeBackdropTexture', () => {
  const black = 0x000000;
  const white = 0xffffff;

  it('是 1×256 的 RGBA 竖向渐变，alpha 全不透明', () => {
    const texture = makeBackdropTexture(THREE, black, white);
    const data = texture.image.data as Uint8Array;
    expect(texture.image.width).toBe(1);
    expect(texture.image.height).toBe(256);
    expect(data).toHaveLength(256 * 4);
    for (let y = 0; y < 256; y += 1) expect(data[y * 4 + 3]).toBe(255);
  });

  it('纹理按导出需要设置：sRGB、线性过滤、不建 mipmap、已标脏', () => {
    const texture = makeBackdropTexture(THREE, black, white);
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(texture.magFilter).toBe(THREE.LinearFilter);
    expect(texture.minFilter).toBe(THREE.LinearFilter);
    expect(texture.generateMipmaps).toBe(false);
    expect(texture.version).toBeGreaterThan(0);
  });

  it('第 0 行是地平线、最后一行是天顶（WebGL 从底部开始）', () => {
    const texture = makeBackdropTexture(THREE, black, white);
    const data = texture.image.data as Uint8Array;
    expect([data[0], data[1], data[2]]).toEqual([255, 255, 255]);
    const last = 255 * 4;
    expect([data[last], data[last + 1], data[last + 2]]).toEqual([0, 0, 0]);
  });

  it('从地平线到天顶单调变暗，没有回弹或断层', () => {
    const data = makeBackdropTexture(THREE, black, white).image.data as Uint8Array;
    for (let y = 1; y < 256; y += 1) {
      expect(data[y * 4]).toBeLessThanOrEqual(data[(y - 1) * 4]);
    }
  });

  it('地平线在下三分之一多留一点：走到 65% 高度只走了约 70% 的色程', () => {
    const data = makeBackdropTexture(THREE, black, white).image.data as Uint8Array;
    // t = 1 - y/255；y=89 时 t≈0.651，正好落在拐点上。
    const blendAtKnee = data[89 * 4] / 255;
    expect(blendAtKnee).toBeGreaterThan(0.69);
    expect(blendAtKnee).toBeLessThan(0.71);
    // 拐点以下仍是线性段（每行降幅更大），拐点以上收窄。
    const stepBelow = data[88 * 4] - data[89 * 4];
    const stepAbove = data[89 * 4] - data[90 * 4];
    expect(stepBelow).toBeGreaterThanOrEqual(stepAbove);
  });

  it('两个端点色相同就得到纯色渐变（不出现色带）', () => {
    const data = makeBackdropTexture(THREE, 0x336699, 0x336699).image.data as Uint8Array;
    for (let y = 0; y < 256; y += 1) {
      expect([data[y * 4], data[y * 4 + 1], data[y * 4 + 2]]).toEqual([0x33, 0x66, 0x99]);
    }
  });
});

describe('mixPresetHex', () => {
  it('t=0 取 a、t=1 取 b', () => {
    expect(mixPresetHex(0x123456, 0xabcdef, 0)).toBe(0x123456);
    expect(mixPresetHex(0x123456, 0xabcdef, 1)).toBe(0xabcdef);
  });

  it('通道不串位：只混同一通道', () => {
    expect(mixPresetHex(0xff0000, 0x0000ff, 0.5)).toBe(0x800080);
    expect(mixPresetHex(0x00ff00, 0x000000, 0.5)).toBe(0x008000);
  });

  it('结果永远落在 0..0xffffff，且四舍五入', () => {
    expect(mixPresetHex(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    expect(mixPresetHex(0x000000, 0xffffff, 0.001)).toBe(0x000000);
    expect(mixPresetHex(0x000000, 0xffffff, 0.999)).toBe(0xffffff);
    for (const t of [0, 0.1, 0.33, 0.5, 0.66, 0.9, 1]) {
      const mixed = mixPresetHex(0x0a0b0c, 0xf1f2f3, t);
      expect(mixed).toBeGreaterThanOrEqual(0);
      expect(mixed).toBeLessThanOrEqual(0xffffff);
    }
  });
});

/** 机位是浮点乘出来的（6 × 0.3 = 1.7999999999999998），逐分量比而不是整体 toEqual。 */
function expectVec3(actual: THREE.Vector3, expected: readonly [number, number, number]): void {
  const values = actual.toArray();
  expected.forEach((value, index) => expect(values[index]).toBeCloseTo(value, 10));
}

describe('灯光机位', () => {
  it('主光位置与阴影相机：左右上下对称、far 有 60 兜底、投影矩阵已刷新', () => {
    const key = new THREE.DirectionalLight();
    placeKeyLight(key, 10, 6, 3);
    expectVec3(key.position, [4, Math.max(3 * 2.4, 10 * 0.75), 1.8]);
    expectVec3(key.target.position, [0, 0, 0]);
    const extent = Math.max(10, 6) * 0.7 + 2;
    const camera = key.shadow.camera;
    expect([camera.left, camera.right, camera.top, camera.bottom]).toEqual([-extent, extent, extent, -extent]);
    expect(camera.far).toBe(Math.max(60, extent * 5));
    // 正交投影矩阵已按新范围重算：elements[0] = 2 / (right - left)。
    expect(camera.projectionMatrix.elements[0]).toBeCloseTo(1 / extent, 10);
  });

  it('主光高度在小场地里由宽度兜底（不让灯贴到地上）', () => {
    const key = new THREE.DirectionalLight();
    placeKeyLight(key, 4, 4, 1);
    expect(key.position.y).toBe(4 * 0.75);
    const extent = 4 * 0.7 + 2;
    expect(key.shadow.camera.far).toBe(60);
    expect(key.shadow.camera.right).toBe(extent);
  });

  it('两盏色光左右对称、略高于人眼、打向地面内侧', () => {
    const spots = [new THREE.SpotLight(), new THREE.SpotLight()] as const;
    placeWashLights(spots, 10, 6, 3);
    expectVec3(spots[0].position, [-3.4, 2.82, -1.92]);
    expectVec3(spots[1].position, [3.4, 2.82, -1.92]);
    expectVec3(spots[0].target.position, [-1.6, 0, 0.78]);
    expectVec3(spots[1].target.position, [1.6, 0, 0.78]);
    expect(spots[0].distance).toBe(20);
    expect(spots[1].distance).toBe(20);
  });

  it('暖色点光在正前方柱前，距离按最大边 1.5 倍', () => {
    const accent = new THREE.PointLight();
    placeAccentLight(accent, 10, 6, 3);
    expectVec3(accent.position, [0, 1.86, 1.92]);
    expect(accent.distance).toBe(15);
  });
});
