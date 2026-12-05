import { describe, expect, it } from 'vitest';
import { OFFICIAL_ACTIVITY_IDS } from './activities';
import { renderMatrixMarkdown, runActivityMatrix, type ActivityMatrixRecord } from './activity-acceptance';

/** 矩阵跑一次就够：30 轮真实生成，全部走目录解析与几何判定。 */
let cached: Promise<ActivityMatrixRecord[]> | null = null;
function matrix(): Promise<ActivityMatrixRecord[]> {
  cached ??= runActivityMatrix();
  return cached;
}

describe('活动支持状态矩阵（R7 · 计划 §6.2 / §15 A22）', () => {
  it('官网 15 类全部有配方引用、正例落实体、不足例如实降级', async () => {
    const records = await matrix();
    expect(records.map(record => record.activityId)).toEqual([...OFFICIAL_ACTIVITY_IDS]);
    for (const record of records) {
      expect(record.listed, `${record.activityId}：没进官网名单`).toBe(true);
      expect(record.recipeWritten, `${record.activityId}：有分区配方没在注册表里`).toBe(true);
      expect(record.generated, `${record.activityId}：正例没落下实体`).toBe(true);
      expect(record.degradesHonestly, `${record.activityId}：不足例假装完成`).toBe(true);
      // 真实场景已验只能由人给的现场证据决定，本地测试不能冒充。
      expect(record.realSiteVerified).toBe('未验');
    }
  });

  it('正例里每个分区都有真实实体，不是只有名字的色块', async () => {
    const records = await matrix();
    for (const record of records) {
      const positive = record.positive;
      expect(positive.contractValid, `${record.activityId}：方案没过共享契约`).toBe(true);
      expect(positive.zoneCount, `${record.activityId}：一个区都没排`).toBeGreaterThan(0);
      expect(positive.facilityCount, `${record.activityId}：一件实体都没落`).toBeGreaterThan(0);
      expect(positive.roadCount, `${record.activityId}：一条道路都没排`).toBeGreaterThan(0);
      for (const zone of positive.zones) {
        // 有实体，或者如实记了缺件 / 放不下——两种都不许是「静悄悄的空区」。
        const honest = zone.facilityCount > 0
          || zone.shape === 'keep-clear'
          || zone.missingRequired.length > 0
          || zone.missingOptional.length > 0
          || zone.blocked.length > 0
          || zone.zoneGaps.length > 0;
        expect(honest, `${record.activityId} / ${zone.zoneName}：既没实体也没缺口记录`).toBe(true);
        expect(zone.internalClearM, `${record.activityId} / ${zone.zoneName}：区里没留通路净宽`).toBeGreaterThan(0);
        if (zone.completion === 'complete') {
          // 保持畅通范围本来就不摆物件；别的形态标完成必须有实体。
          if (zone.shape !== 'keep-clear') expect(zone.facilityCount, `${record.activityId} / ${zone.zoneName}：标完成却没实体`).toBeGreaterThan(0);
          expect(zone.roadConnections, `${record.activityId} / ${zone.zoneName}：标完成却没接到路`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('不足例：空间不够时整体不假装完成，自称完成的分区确实完整', async () => {
    const records = await matrix();
    for (const record of records) {
      const insufficient = record.insufficient;
      // 整体不能是「全做成了」：要么有分区没排出来，要么容量明显低于正例。
      const droppedZones = insufficient.zoneCount < record.positive.zoneCount;
      const lowerCapacity = insufficient.capacity.actual < record.positive.capacity.actual;
      expect(droppedZones || lowerCapacity, `${record.activityId}：狭小场地里既没少排区也没掉容量`).toBe(true);
      expect(insufficient.gaps.length, `${record.activityId}：狭小场地里一条缺口都没有`).toBeGreaterThan(0);
      // 小分区确实放得下时可以说完成——但不许缺件、也不许没接路。
      for (const zone of insufficient.zones.filter(item => item.completion === 'complete')) {
        expect(zone.missingRequired.length, `${record.activityId} / ${zone.zoneName}：缺必需件却标完成`).toBe(0);
        expect(zone.roadConnections, `${record.activityId} / ${zone.zoneName}：没接路却标完成`).toBeGreaterThan(0);
      }
    }
  });

  it('台账 Markdown 把 15 类逐行列出，真实场景一栏留「未验」', async () => {
    const records = await matrix();
    const markdown = renderMatrixMarkdown(records);
    for (const id of OFFICIAL_ACTIVITY_IDS) expect(markdown).toContain(id);
    expect(markdown.split('\n')).toHaveLength(OFFICIAL_ACTIVITY_IDS.length + 2);
    expect(markdown.match(/未验/g)?.length).toBe(OFFICIAL_ACTIVITY_IDS.length);
  });
});
