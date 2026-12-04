/**
 * personnelAccess：把人行步道拼成有向图，只对「从已确认入口能走到、也能走到已确认出口」
 * 的点位给结论。护栏锁五类分支——双向连通、audience 收窄、非人行滤除、未确认节点不计入、
 * 单侧断裂不假定连通。它是规划图，不是现场实测通道，不通就回 null，不硬凑路线。
 */
import { describe, expect, it } from 'vitest';

import type {
  PlanNode,
  PlanRoute,
  SitePlanData,
} from '../../../../supabase/functions/_shared/site-plan';
import { personnelAccess } from './outdoor-personnel-access';

const walk = (over: Partial<PlanRoute> = {}): PlanRoute => ({
  id: 'r1',
  kind: 'pedestrian',
  name: '主步道',
  points: [{ x: 0, y: 50 }, { x: 100, y: 50 }],
  oneWay: false,
  notes: '',
  ...over,
});

const node = (
  x: number,
  y: number,
  kind: PlanNode['kind'],
  verification: PlanNode['verification'] = 'user-confirmed',
): PlanNode => ({
  id: `n-${x}-${y}`,
  kind,
  name: kind,
  position: { x, y },
  verification,
  notes: '',
});

const plan = (routes: PlanRoute[], nodes: PlanNode[]): SitePlanData =>
  ({
    schemaVersion: 1,
    boundary: [],
    zones: [],
    facilities: [],
    routes,
    nodes,
    workers: [],
  }) as unknown as SitePlanData;

describe('personnelAccess 人行可达性', () => {
  it('双向步道两端都有已确认入口/出口 → 端点连通，路线进入可达子集', () => {
    const access = personnelAccess(
      plan(
        [walk()],
        [node(0, 50, 'entry'), node(100, 50, 'exit')],
      ),
      'visitors',
    );
    expect(access.routes.map(r => r.id)).toEqual(['r1']);
    expect(access.paths({ x: 0, y: 50 })).not.toBeNull();
    expect(access.paths({ x: 100, y: 50 })).not.toBeNull();
  });

  it('路线只接待 staff：访客视角下被收窄，不假定访客能走', () => {
    const access = personnelAccess(
      plan([walk({ audiences: ['staff'] })], [node(0, 50, 'entry'), node(100, 50, 'exit')]),
      'visitors',
    );
    expect(access.routes).toHaveLength(0);
    expect(access.paths({ x: 0, y: 50 })).toBeNull();
  });

  it('非人行（车辆/后勤）不进人员进出图', () => {
    for (const kind of ['vehicle', 'service'] as const) {
      const access = personnelAccess(
        plan([walk({ kind })], [node(0, 50, 'entry'), node(100, 50, 'exit')]),
        'visitors',
      );
      expect(access.routes).toHaveLength(0);
      expect(access.paths({ x: 0, y: 50 })).toBeNull();
    }
  });

  it('节点未经用户确认 → 不计入入口/出口，全线回 null', () => {
    const access = personnelAccess(
      plan(
        [walk()],
        [node(0, 50, 'entry', 'unverified'), node(100, 50, 'exit', 'map-evidenced')],
      ),
      'visitors',
    );
    expect(access.routes).toHaveLength(0);
    expect(access.paths({ x: 0, y: 50 })).toBeNull();
  });

  it('只有入口没有出口（单侧断裂）→ 不假定走到出口，回 null', () => {
    const access = personnelAccess(
      plan([walk()], [node(0, 50, 'entry')]),
      'visitors',
    );
    expect(access.routes).toHaveLength(0);
    expect(access.paths({ x: 0, y: 50 })).toBeNull();
    expect(access.paths({ x: 100, y: 50 })).toBeNull();
  });
});
