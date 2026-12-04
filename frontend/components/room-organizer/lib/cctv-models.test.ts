/**
 * CCTV 机型清单的索引自洽：查找/分型函数不回错条目，每型都有代表机型且代表机型
 * 型别对得上；清单本体 id 唯一、视场角与红外距离在物理范围内，品牌/型号/分辨率不缺字。
 */
import { describe, expect, it } from 'vitest';
import {
  CCTV_MODELS,
  CCTV_TYPE_BLURB,
  CCTV_TYPE_ORDER,
  getCctvModel,
  modelsOfType,
  REPRESENTATIVE_MODEL_BY_TYPE,
  type CctvModelType,
} from './cctv-models';

describe('getCctvModel', () => {
  it('空 id 或未知 id 返回 undefined，不凭空造机型', () => {
    expect(getCctvModel(undefined)).toBeUndefined();
    expect(getCctvModel('')).toBeUndefined();
    expect(getCctvModel('does-not-exist')).toBeUndefined();
  });

  it('命中返回同一条目', () => {
    const hit = getCctvModel('hik-2cd2143g2');
    expect(hit?.brand).toBe('Hikvision');
    expect(hit?.id).toBe('hik-2cd2143g2');
  });
});

describe('modelsOfType', () => {
  it('按型过滤，返回的条目型别全部一致', () => {
    for (const type of CCTV_TYPE_ORDER) {
      const list = modelsOfType(type);
      expect(list.length).toBeGreaterThan(0);
      for (const entry of list) expect(entry.type).toBe(type);
    }
  });
});

describe('代表机型与分型文案', () => {
  it('每型代表机型真实存在，且登记的型别与条目一致', () => {
    for (const type of CCTV_TYPE_ORDER) {
      const representativeId = REPRESENTATIVE_MODEL_BY_TYPE[type];
      const entry = getCctvModel(representativeId);
      expect(entry, `代表机型 ${representativeId}`).toBeDefined();
      expect(entry!.type).toBe(type);
    }
  });

  it('分型文案与排序覆盖全部五型，无缺项', () => {
    const order: CctvModelType[] = [...CCTV_TYPE_ORDER];
    expect(order).toHaveLength(5);
    for (const type of order) expect(CCTV_TYPE_BLURB[type]).toBeTruthy();
  });
});

describe('清单字段自洽', () => {
  it('id 唯一，视场角 0–180°、红外距离为正，必填文案非空', () => {
    const ids = new Set<string>();
    for (const entry of CCTV_MODELS) {
      expect(ids.has(entry.id), `重复 id ${entry.id}`).toBe(false);
      ids.add(entry.id);
      expect(entry.fov).toBeGreaterThan(0);
      expect(entry.fov).toBeLessThanOrEqual(180);
      expect(entry.range).toBeGreaterThan(0);
      expect(entry.brand.trim()).not.toBe('');
      expect(entry.model.trim()).not.toBe('');
      expect(entry.resolution.trim()).not.toBe('');
    }
  });
});
