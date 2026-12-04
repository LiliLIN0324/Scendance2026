import { describe, expect, it } from 'vitest';
import { chineseToolLabel, formatDurationClock, isWriteTool } from './agent-chat-store';

describe('chineseToolLabel 工具名中文标签', () => {
  it('查看场地类工具归入「查看场地」', () => {
    for (const tool of ['list_items', 'query_region', 'get_map']) {
      expect(chineseToolLabel(tool)).toBe('查看场地');
    }
  });

  it('摆放类工具归入「摆放物件」', () => {
    for (const tool of ['place_item', 'apply_layout', 'laybanquet', 'buildstage', 'arrangeseating', 'scatterdecor']) {
      expect(chineseToolLabel(tool)).toBe('摆放物件');
    }
  });

  it('标注规划与巡场体检各自归组', () => {
    expect(chineseToolLabel('set_annotation')).toBe('标注规划');
    expect(chineseToolLabel('update_plan')).toBe('标注规划');
    expect(chineseToolLabel('audit_settle')).toBe('巡场体检');
  });

  it('未知工具名原样返回；比较时忽略大小写', () => {
    expect(chineseToolLabel('place_item')).toBe('摆放物件');
    expect(chineseToolLabel('Place_Item')).toBe('摆放物件');
    expect(chineseToolLabel('mystery_tool')).toBe('mystery_tool');
  });
});

describe('isWriteTool 写入类判定', () => {
  it('摆放/标注/规划类为写入工具', () => {
    for (const tool of ['place_item', 'apply_layout', 'laybanquet', 'buildstage', 'arrangeseating', 'scatterdecor', 'set_annotation', 'update_plan']) {
      expect(isWriteTool(tool)).toBe(true);
    }
  });

  it('只读查询不是写入工具', () => {
    expect(isWriteTool('list_items')).toBe(false);
    expect(isWriteTool('query_region')).toBe(false);
    expect(isWriteTool('audit_settle')).toBe(false);
  });
});

describe('formatDurationClock 毫秒转 mm:ss', () => {
  it('不足一分钟秒数补零', () => {
    expect(formatDurationClock(0)).toBe('0:00');
    expect(formatDurationClock(5000)).toBe('0:05');
  });

  it('分钟与秒正常拆分', () => {
    expect(formatDurationClock(65000)).toBe('1:05');
    expect(formatDurationClock(125000)).toBe('2:05');
  });

  it('超过一小时分钟数可大于 59，不折成小时', () => {
    expect(formatDurationClock(3600000)).toBe('60:00');
  });

  it('负值兜底为 0:00', () => {
    expect(formatDurationClock(-3000)).toBe('0:00');
  });
});
