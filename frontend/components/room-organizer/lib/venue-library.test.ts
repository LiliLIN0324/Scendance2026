import { describe, expect, it } from 'vitest';
import {
  emptyVenueLibrary,
  lightVenueLibrary,
  parseVenueLibrary,
  saveVenueFromTemplate,
  venueTemplateById,
  VENUE_LIBRARY_VERSION,
} from './venue-library';

const validRow = {
  id: 'mine-hall-day',
  name: '白日展厅壳',
  blurb: '我们准备的空展墙，可当布置底',
  swatch: '#c5ced6',
  templateId: 'hall-day',
  savedAt: 1700000000000,
};

describe('emptyVenueLibrary / venueTemplateById：空态与模板查表', () => {
  it('空态版本号正确、未点亮、无收藏', () => {
    const empty = emptyVenueLibrary();
    expect(empty.version).toBe(VENUE_LIBRARY_VERSION);
    expect(empty.lit).toBe(false);
    expect(empty.venues).toEqual([]);
  });

  it('模板按 id 命中，未知返回 null', () => {
    expect(venueTemplateById('hall-day')?.name).toBe('白日展厅壳');
    expect(venueTemplateById('no-such-template')).toBeNull();
  });
});

describe('lightVenueLibrary：点亮幂等，已亮返回原对象', () => {
  it('未亮翻转为 true；已亮保持原引用', () => {
    const empty = emptyVenueLibrary();
    const lit = lightVenueLibrary(empty);
    expect(lit.lit).toBe(true);
    expect(lightVenueLibrary(lit)).toBe(lit);
  });
});

describe('saveVenueFromTemplate：按模板追加收藏，重复模板不落第二条', () => {
  it('合法模板追加一条并记录时间戳', () => {
    const saved = saveVenueFromTemplate(emptyVenueLibrary(), 'hall-day', 1700000000000);
    expect(saved.venues).toHaveLength(1);
    expect(saved.venues[0]!.templateId).toBe('hall-day');
    expect(saved.venues[0]!.savedAt).toBe(1700000000000);
  });

  it('未知模板与已收藏模板都返回原状态', () => {
    const once = saveVenueFromTemplate(emptyVenueLibrary(), 'hall-day', 1700000000000);
    expect(saveVenueFromTemplate(once, 'hall-day', 1700000001000)).toBe(once);
    expect(saveVenueFromTemplate(once, 'no-such-template', 1700000001000)).toBe(once);
  });
});

describe('parseVenueLibrary：旧盘数据回环，非法与坏行剔除', () => {
  it('非法 JSON / 结构不符回落 null', () => {
    expect(parseVenueLibrary('not-json')).toBeNull();
    expect(parseVenueLibrary('{"version":2,"lit":false,"venues":[]}')).toBeNull();
    expect(parseVenueLibrary('{"version":1,"lit":"yes","venues":[]}')).toBeNull();
    expect(parseVenueLibrary('{"version":1,"lit":false,"venues":"x"}')).toBeNull();
  });

  it('合法收藏回环；重复模板与坏行被剔除', () => {
    const raw = JSON.stringify({
      version: VENUE_LIBRARY_VERSION,
      lit: true,
      venues: [
        validRow,
        { ...validRow, id: 'mine-hall-day-dup', templateId: 'hall-day' },
        { ...validRow, id: 'bad-swatch', swatch: 'red' },
      ],
    });
    const parsed = parseVenueLibrary(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.venues).toHaveLength(1);
    expect(parsed!.venues[0]!.id).toBe(validRow.id);
    expect(parsed!.lit).toBe(true);
  });
});
