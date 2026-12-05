import { describe, expect, it } from 'vitest';
import type { PlanZone, SitePlanData } from '../../../../supabase/functions/_shared/site-plan';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import {
  checkEditScope,
  deliveryIdentityGate,
  planDesignTurn,
  runPlanQualityCheck,
  scopeRefusal,
  wantsPlanMutation,
} from './design-method-run';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function zone(n: number, name: string, x = 0, y = 0): PlanZone {
  return {
    id: uuid(n), name, semantic: 'audience', notes: '',
    polygon: [{ x, y }, { x: x + 10, y }, { x: x + 10, y: y + 10 }, { x, y: y + 10 }],
  };
}

function facility(n: number, name: string, zoneId: string, x = 2, y = 2, locked = false) {
  return {
    id: uuid(n), templateId: 'chair', name, zoneId, locked,
    position: { x, y }, rotationDeg: 0, size: { width: 0.6, depth: 0.6 },
  };
}

function planOf(extra: Partial<SitePlanData> = {}): SitePlanData {
  return {
    ...createStarterOutdoorPlan(),
    boundary: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
    zones: [zone(1, '交流区', 0, 0), zone(2, '舞台', 20, 0), zone(3, '签到区', 40, 0)],
    facilities: [
      facility(11, '交流沙发', uuid(1), 2, 2),
      facility(12, '舞台音箱', uuid(2), 22, 2, true),
      facility(13, '签到处', uuid(3), 42, 2),
    ],
    ...extra,
  } as SitePlanData;
}

describe('本轮方法落地', () => {
  it('只改交流区：作用域落到真实 zoneId，舞台/签到进入保留项', () => {
    const plan = planOf();
    const turn = planDesignTurn({ instruction: '只改交流区，舞台和签到区别动，品牌蓝保留', plan });
    expect(turn.selection.task).toBe('local-edit');
    expect(turn.scope.zoneIds).toEqual([uuid(1)]);
    expect(turn.scope.preserved).toEqual(expect.arrayContaining(['舞台', '签到区']));
    expect(turn.note).toContain('M07 局部改版');
    expect(turn.downstream).toEqual({ shots: true, package: true });
  });

  it('改项目名不加载任何方法', () => {
    const turn = planDesignTurn({ instruction: '把项目名字改成「秋日分享会」', plan: planOf() });
    expect(turn.selection.methods).toEqual([]);
    expect(turn.note).toBe('本轮不加载设计方法');
  });

  it('人数未知时不编数字，只在方法说明里标待确认', () => {
    const turn = planDesignTurn({ instruction: '把交流区弄松一点', plan: planOf() });
    expect(turn.selection.factGaps).toContain('人数未确认：到场/同时在场/座位三口径都还没定');
    expect(turn.note).not.toMatch(/\d+\s*人/);
  });
});

describe('局部改版作用域闸', () => {
  const scope = {
    mode: 'local' as const,
    narrowed: true,
    zoneNames: ['交流区'],
    zoneIds: [uuid(1)],
    excluded: ['签到台'],
    preserved: ['舞台'],
  };

  it('只动目标区内的设施：通过，并列出目标区变化', () => {
    const before = planOf();
    const after = structuredClone(before);
    after.facilities = after.facilities.map(item => item.id === uuid(11) ? { ...item, position: { x: 4, y: 4 } } : item);
    const result = checkEditScope({ before, after, scope });
    expect(result.ok).toBe(true);
    expect(result.changes.join('')).toContain('交流沙发');
  });

  it('无关区或锁定项被改动：拒绝并指出对象', () => {
    const before = planOf();
    const after = structuredClone(before);
    after.facilities = after.facilities.map(item => item.id === uuid(12) ? { ...item, position: { x: 24, y: 4 } } : item);
    const result = checkEditScope({ before, after, scope });
    expect(result.ok).toBe(false);
    expect(result.violations[0]!.kind).toBe('locked-changed');
    expect(result.violations[0]!.message).toContain('舞台音箱');
    expect(scopeRefusal(result.violations)).toContain('未应用这次修改');
  });

  it('无关分区的名字或边界被改：拒绝', () => {
    const before = planOf();
    const after = structuredClone(before);
    after.zones = after.zones.map(item => item.id === uuid(2) ? { ...item, name: '主舞台' } : item);
    const result = checkEditScope({ before, after, scope });
    expect(result.ok).toBe(false);
    expect(result.violations[0]!.kind).toBe('outside-zone');
  });

  it('用户排除的签到台被重新加回：拒绝', () => {
    const before = planOf({ zones: [zone(1, '交流区'), zone(2, '舞台')] });
    const after = structuredClone(before);
    after.zones = [...after.zones, zone(4, '签到台', 40, 0)];
    const result = checkEditScope({ before, after, scope });
    expect(result.ok).toBe(false);
    expect(result.violations.some(item => item.kind === 'excluded-reintroduced')).toBe(true);
  });

  it('保留的舞台被删除：拒绝', () => {
    const before = planOf();
    const after = structuredClone(before);
    after.zones = after.zones.filter(item => item.id !== uuid(2));
    after.facilities = after.facilities.filter(item => item.zoneId !== uuid(2));
    const result = checkEditScope({ before, after, scope });
    expect(result.ok).toBe(false);
    expect(result.violations.some(item => item.kind === 'preserved-changed')).toBe(true);
  });
});

describe('方案质检', () => {
  const selection = planDesignTurn({ instruction: '出给客户前检查一遍，别整体重做', plan: planOf() }).selection;

  it('控制样本不误报：干净方案没有 blocker', () => {
    const report = runPlanQualityCheck({ plan: planOf(), selection, brief: '120 人的分享会' });
    expect(report.ok).toBe(true);
    expect(report.findings.filter(item => item.status === 'blocker')).toEqual([]);
  });

  it('几何冲突读现有校验器，定位到对象/分区', () => {
    const plan = planOf();
    const block = {
      id: uuid(50), kind: 'pedestrian' as const, carrier: 'walk' as const, name: '主通道',
      points: [{ x: 0, y: 2 }, { x: 10, y: 2 }], oneWay: false, widthM: 4, notes: '',
    };
    const report = runPlanQualityCheck({ plan: { ...plan, routes: [block] }, selection, brief: '' });
    expect(report.ok).toBe(false);
    const collision = report.findings.find(item => item.id.startsWith('geometry:'));
    expect(collision?.status).toBe('blocker');
    expect(collision?.facilityIds).toEqual([uuid(11)]);
    expect(collision?.retry).toBe('M04');
  });

  it('用户排除的项仍在方案里：报需求 blocker，并退回布局', () => {
    const turn = planDesignTurn({ instruction: '只改交流区，不要签到，舞台别动', plan: planOf() });
    expect(turn.selection.scope.excluded).toContain('签到');
    const report = runPlanQualityCheck({ plan: planOf(), selection: turn.selection, brief: '' });
    expect(report.findings.some(item => item.category === 'requirement' && item.status === 'blocker')).toBe(true);
  });

  it('缺尺度只标未检查，不冒充通过', () => {
    const { anchor: _anchor, ...rest } = planOf();
    const plan = rest as SitePlanData;
    const report = runPlanQualityCheck({ plan, selection, brief: '' });
    expect(report.unchecked).toContain('米制尺度依据未确认');
    expect(report.findings.some(item => item.id === 'evidence:base' && item.status === 'unchecked')).toBe(true);
    expect(report.summary).not.toContain('全部通过');
  });

  it('人数未知时不算容量，也不编人数', () => {
    const report = runPlanQualityCheck({ plan: planOf(), selection, brief: '' });
    expect(report.unchecked.join('')).toContain('人数未确认');
    expect(report.findings.some(item => item.id === 'capacity:estimate')).toBe(false);
  });

  it('消防/标识/无障碍没有核验规则时列未检查，不冒充通过', () => {
    const report = runPlanQualityCheck({ plan: planOf(), selection, brief: '120 人的分享会' });
    expect(report.unchecked.join('')).toContain('消防');
    expect(report.unchecked.join('')).toContain('标识');
    expect(report.summary).not.toContain('全部通过');
  });

  it('人数已知但面积不够：给上限并标待核实，不直接宣布不可行', () => {
    const report = runPlanQualityCheck({ plan: planOf(), selection, brief: '600 人的分享会' });
    const capacity = report.findings.find(item => item.id === 'capacity:estimate');
    expect(capacity?.status).toBe('warn');
    expect(capacity?.detail).toContain('100');
    expect(capacity?.detail).toContain('600');
    expect(report.unchecked.join('')).not.toContain('人数未确认');
  });

  it('一张图失败不要求重做布局：机位方法的失败处理只退该产物', () => {
    const report = runPlanQualityCheck({ plan: planOf(), selection, brief: '' });
    expect(report.ok).toBe(true);
    expect(report.findings.every(item => item.retry !== 'M04' || item.category === 'geometry')).toBe(true);
  });
});

describe('只读质检不截断修改请求', () => {
  it('纯检查：不走修改路径', () => {
    expect(wantsPlanMutation('帮我质检这版方案，按 M10 检查动线、容量、消防和标识，不要改图。')).toBe(false);
  });

  it('检查并新增/调整：必须继续走修改路径', () => {
    expect(wantsPlanMutation('检查一下这版，再给交流区加一排椅子')).toBe(true);
    expect(wantsPlanMutation('看看哪里有问题，把签到区挪到入口')).toBe(true);
  });

  it('「别改舞台」这类否定句不算修改意图', () => {
    expect(wantsPlanMutation('按 M10 检查一遍，别改舞台，也不要挪座位')).toBe(false);
  });
});

describe('交付身份', () => {
  it('布局改了以后旧确认不能出正式包', () => {
    expect(deliveryIdentityGate({ currentVersion: 'plan:a', confirmedVersion: 'plan:b', requested: 'formal' })).toEqual({
      ok: false,
      reason: '方案在确认后被修改，旧确认不能用于正式包；请重新确认。',
    });
    expect(deliveryIdentityGate({ currentVersion: 'plan:a', confirmedVersion: 'plan:a', requested: 'formal' }).ok).toBe(true);
    expect(deliveryIdentityGate({ currentVersion: 'plan:a', confirmedVersion: null, requested: 'draft' }).ok).toBe(true);
  });
});
