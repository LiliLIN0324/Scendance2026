import { describe, expect, it } from 'vitest';
import { INFRA_CATEGORY_ORDER } from './oneplan-catalog';
import {
  ACTIVITY_BUCKETS, CARD_BY_INFRA_CLASS, GARDEN_BUCKETS, LIBRARY_CARD_LABEL, LIBRARY_CARD_ORDER,
  cardForBucket, cardForInfraClass,
} from './library-cards';

describe('library-cards', () => {
  it('原「基础设施」17 类都有去处，没有一类落回已删除的兜底桶', () => {
    for (const label of INFRA_CATEGORY_ORDER) {
      const card = cardForInfraClass(label);
      expect(card, label).not.toBeNull();
      expect(LIBRARY_CARD_LABEL[card!]).toBeTruthy();
      expect(['site', 'traffic', 'equipment', 'dining', 'vehicles']).toContain(card);
    }
    expect(Object.keys(CARD_BY_INFRA_CLASS).sort()).toEqual([...INFRA_CATEGORY_ORDER].sort());
  });

  it('17 类按用途分卡：场地/交通/设备/家具各拿自己的那一组', () => {
    expect(cardForInfraClass('建筑物')).toBe('site');
    expect(cardForInfraClass('卫生间')).toBe('site');
    expect(cardForInfraClass('交通管理')).toBe('traffic');
    expect(cardForInfraClass('安全保障')).toBe('traffic');
    expect(cardForInfraClass('品牌标识')).toBe('equipment');
    expect(cardForInfraClass('电气设备')).toBe('equipment');
    expect(cardForInfraClass('家具')).toBe('dining');
    expect(cardForInfraClass('食品饮料')).toBe('dining');
    expect(cardForInfraClass('车辆')).toBe('vehicles');
  });

  it('不是 17 类的类目（活动包、图元、出入口图标）不归卡，交给面板另算', () => {
    expect(cardForInfraClass('图元与其它')).toBeNull();
    expect(cardForInfraClass('集市·展会·市集包')).toBeNull();
  });

  it('素材家族按现场用途落卡：场地杂项不被当成交通工具', () => {
    expect(cardForBucket('structure')).toBe('site');
    expect(cardForBucket('exhibition')).toBe('site');
    // 垃圾桶 / 隔离柱 / 货架 / 工作台：物料表把它们折成「运输」，但它们留在场地。
    expect(cardForBucket('logistics')).toBe('site');
    expect(cardForBucket('storage')).toBe('site');
    expect(cardForBucket('tools')).toBe('site');
    expect(cardForBucket('seating')).toBe('dining');
    expect(cardForBucket('food')).toBe('dining');
    expect(cardForBucket('signage')).toBe('equipment');
    expect(cardForBucket('audio')).toBe('equipment');
    expect(cardForBucket('stage')).toBe('events');
    expect(cardForBucket('plants')).toBe('garden');
    expect(cardForBucket('people')).toBe('labor');
    expect(cardForBucket('vehicles')).toBe('vehicles');
  });

  it('没登记的家族收进场地与后勤，不丢素材', () => {
    expect(cardForBucket('brand-new-family')).toBe('site');
    expect(cardForBucket('')).toBe('site');
  });

  it('活动与园艺各占各的桶，互不重叠', () => {
    expect(ACTIVITY_BUCKETS).not.toContain('plants');
    expect(GARDEN_BUCKETS).toEqual(['plants']);
  });

  it('卡片顺序以收藏打头，且每张卡都有中文名', () => {
    expect(LIBRARY_CARD_ORDER[0]).toBe('fav');
    expect(new Set(LIBRARY_CARD_ORDER).size).toBe(LIBRARY_CARD_ORDER.length);
    for (const card of LIBRARY_CARD_ORDER) {
      expect(LIBRARY_CARD_LABEL[card]).toBeTruthy();
      expect(LIBRARY_CARD_LABEL[card]).not.toBe('基础设施');
    }
  });
});