import { describe, expect, it } from 'vitest';
import {
  applyWallClearance,
  CHAIR_RING_RADIUS,
  CHAIR_SIZE,
  MAX_CHAIR_OWNER_DIST_M,
  MAX_TABLES_PER_ZONE,
  planZoneApprovals,
  planZones,
  resolveZoneRecipe,
  ROUND_TABLE_INSET_M,
  TABLE_DIAMETER,
  WALL_CLEARANCE_M,
} from './plan-approve';
import { evaluateHumanFactors, AISLE_CLEARANCE_THRESHOLD_M, CHAIR_GAP_THRESHOLD_M } from './human-factors';
import { detectFurnitureOverlap, BBOX_OVERLAP_TOLERANCE_M } from './plan-scoring';
import { getCatalogByType } from './furniture-catalog';
import { withDefaultDoor } from './plan-annotation';
import type { PlanAnnotation, ZoneSemanticType } from './plan-annotation';

function zone(
  id: string,
  x: number,
  z: number,
  width: number,
  depth: number,
  zoneType: ZoneSemanticType = 'roundtable',
  label = '圆桌区',
): PlanAnnotation {
  return {
    id,
    kind: 'zone',
    label,
    stageNo: 1,
    geometry: { kind: 'rect', x, z, width, depth },
    zoneType,
  };
}

const isTable = (p: { spec: { type: string } }) => p.spec.type === 'dining-table';
const isChair = (p: { spec: { type: string } }) => p.spec.type === 'dining-chair';

describe('planZoneApprovals / planZones', () => {
  it('空 zone 标注数组返回空列表', () => {
    expect(planZoneApprovals([], 0.5)).toEqual([]);
    expect(planZones([], 0.5).placements).toEqual([]);
  });

  it('宽高 <= 0 的退化矩形：placement 空，skipped 给原因', () => {
    const ann = zone('z1', 0, 0, 0, 2);
    const out = planZones([ann], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped).toHaveLength(1);
    expect(out.skipped[0].reason).toContain('画得太小');
  });

  it('内缩后放不下一张桌的小矩形按圆桌配方跳过', () => {
    const small = zone('z1', 0, 0, 1.0, 1.0);
    const out = planZones([small], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped[0].reason).toContain('圆桌区');
  });

  it('足够大的矩形按 pitch 落网格点，且每桌按 catalog chairsPerTable 摆 8 椅', () => {
    const ann = zone('z1', -4.5, -4.5, 9, 9);
    const items = planZoneApprovals([ann], 0.5);
    expect(items.filter(isTable)).toHaveLength(MAX_TABLES_PER_ZONE);
    expect(items.filter(isChair)).toHaveLength(MAX_TABLES_PER_ZONE * 8);
  });

  it('椅子相对桌心落在 CHAIR_RING_RADIUS 环上，且每件椅都带 ownerTableId', () => {
    const ann = zone('z1', -4.5, -4.5, 9, 9);
    const items = planZoneApprovals([ann], 0.5);
    for (const t of items.filter(isTable)) {
      const ring = items.filter(
        (i) => isChair(i) && Math.abs(Math.hypot(i.x - t.x, i.z - t.z) - CHAIR_RING_RADIUS) < 0.05,
      );
      expect(ring).toHaveLength(8);
      for (const c of ring) {
        expect(c.ownerTableId).toBe(`${t.x}|${t.z}`);
      }
    }
  });

  it('网格点被矩形边界裁剪：桌心必须落在内缩区内（内缩含整圈椅子）', () => {
    const ann = zone('z1', -4.5, -4.5, 9, 9);
    const inset = ROUND_TABLE_INSET_M;
    for (const p of planZoneApprovals([ann], 0.5)) {
      if (!isTable(p)) continue;
      expect(p.x).toBeGreaterThanOrEqual(-4.5 + inset - 1e-6);
      expect(p.x).toBeLessThanOrEqual(4.5 - inset + 1e-6);
      expect(p.z).toBeGreaterThanOrEqual(-4.5 + inset - 1e-6);
      expect(p.z).toBeLessThanOrEqual(4.5 - inset + 1e-6);
    }
  });

  it('route / measure 标注被忽略', () => {
    const route: PlanAnnotation = {
      id: 'r1',
      kind: 'route',
      label: '宾客动线',
      stageNo: 1,
      geometry: { kind: 'polyline', points: [{ x: 0, z: 0 }, { x: 2, z: 2 }] },
    };
    const measure: PlanAnnotation = {
      id: 'm1',
      kind: 'measure',
      label: '测距',
      stageNo: 1,
      geometry: { kind: 'measure', from: { x: 0, z: 0 }, to: { x: 3, z: 3 } },
    };
    expect(planZoneApprovals([route, measure], 0.5)).toEqual([]);
  });

  it('密度旋钮不报错（密档 pitch 更小）', () => {
    const ann = zone('z1', -6, -3, 12, 6);
    const sparse = planZoneApprovals([ann], 0);
    const dense = planZoneApprovals([ann], 1);
    expect(sparse.filter(isTable)).toHaveLength(MAX_TABLES_PER_ZONE);
    expect(dense.filter(isTable)).toHaveLength(MAX_TABLES_PER_ZONE);
  });

  // ---- 第 11 批：四种语义 zone ----

  it('签到区：一字排开签到台，每台配一把工作椅', () => {
    const ann = zone('c1', 0, 0, 6, 2, 'checkin', '签到区');
    const out = planZones([ann], 0.5);
    expect(out.skipped).toEqual([]);
    const desks = out.placements.filter((p) => p.spec.name === '签到台');
    const chairs = out.placements.filter((p) => p.spec.name === '工作椅');
    // 6m 可用 ≈ 5.4m / 1.8m → 3 台
    expect(desks.length).toBeGreaterThanOrEqual(2);
    expect(desks).toHaveLength(chairs.length);
    // 椅子在桌子后面（z 更大）
    for (let i = 0; i < desks.length; i++) {
      expect(chairs[i].z).toBeGreaterThan(desks[i].z);
    }
  });

  it('签到区太小被跳过并说人话', () => {
    const out = planZones([zone('c1', 0, 0, 1, 1, 'checkin')], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped[0].reason).toContain('签到区');
  });

  it('打卡区：一面背景墙 + 两盆绿植，前方留空', () => {
    const ann = zone('p1', 0, 0, 4, 3, 'photo', '打卡区');
    const out = planZones([ann], 0.5);
    expect(out.skipped).toEqual([]);
    expect(out.placements.filter((p) => p.spec.name === '打卡背景墙')).toHaveLength(1);
    expect(out.placements.filter((p) => p.spec.name === '绿植')).toHaveLength(2);
    // 只落 3 件，不往人站立的空地里塞家具
    expect(out.placements).toHaveLength(3);
  });

  it('打卡区太窄被跳过并说人话', () => {
    const out = planZones([zone('p1', 0, 0, 1, 1, 'photo')], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped[0].reason).toContain('打卡区');
  });

  it('休息区：两排长椅对坐、中间留通道', () => {
    const ann = zone('r1', 0, 0, 5, 3, 'rest', '休息区');
    const out = planZones([ann], 0.5);
    expect(out.skipped).toEqual([]);
    const benches = out.placements.filter((p) => p.spec.name === '长椅');
    // 5m → 两排 × 每排 2 张 = 4 张
    expect(benches.length).toBeGreaterThanOrEqual(2);
    expect(benches.length % 2).toBe(0);
  });

  it('休息区太浅被跳过并说人话', () => {
    const out = planZones([zone('r1', 0, 0, 5, 1, 'rest')], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped[0].reason).toContain('休息区');
  });

  it('混合多区：placement 带对的 zoneType，skipped 逐区罗列', () => {
    const out = planZones(
      [
        zone('a', -4.5, -4.5, 9, 9),
        zone('b', 0, 0, 1, 1, 'checkin', '签到区'),
        zone('c', 0, 0, 4, 3, 'photo', '打卡区'),
      ],
      0.5,
    );
    const types = new Set(out.placements.map((p) => p.zoneType));
    expect(types).toEqual(new Set(['roundtable', 'photo']));
    expect(out.skipped).toHaveLength(1);
    expect(out.skipped[0].zoneId).toBe('b');
  });

  // ---- 第 12 批：对抗用例 A / G / 未知类型降级 ----

  it('A. 极小签到区 0.8×0.6m → skipped 含「太小」或「签到区」', () => {
    const out = planZones([zone('tiny', 0, 0, 0.8, 0.6, 'checkin', '迷你签到')], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped.length).toBeGreaterThanOrEqual(1);
    const joined = out.skipped.map((s) => s.reason).join('\n');
    expect(joined).toMatch(/太小|签到区/);
  });

  it('G. 4 类 zone 混合（roundtable+checkin+photo+rest）→ planZones 不崩，每类都有产出或各自 skipped', () => {
    const out = planZones(
      [
        zone('r', -8, -3, 4, 4, 'roundtable', '圆桌区'),
        zone('c', -2, -3, 4, 2, 'checkin', '签到区'),
        zone('p',  3, -3, 4, 3, 'photo', '打卡区'),
        zone('s', -2,  1, 5, 3, 'rest', '休息区'),
      ],
      0.5,
    );
    // 不崩就行；每类要么有 placements 要么在 skipped 里出现。
    const seenZoneTypes = new Set(out.placements.map((p) => p.zoneType));
    const seenSkippedIds = new Set(out.skipped.map((s) => s.zoneId));
    const expected = ['r', 'c', 'p', 's'];
    for (const id of expected) {
      const hasPlacement = [...seenZoneTypes].length > 0 && out.placements.some((p) => p.zoneId === id);
      const isSkipped = seenSkippedIds.has(id);
      expect(hasPlacement || isSkipped).toBe(true);
    }
  });

  it('未知 zoneType（如 "storage"）→ 不摆任何家具，skipped 含「未知」或「通用」', () => {
    // 用类型断言注入一个 4 类之外的字符串，模拟未来扩展或外部非法值。
    const unknownZone = {
      ...zone('x', 0, 0, 5, 4),
      zoneType: 'storage' as unknown as ZoneSemanticType,
    };
    const out = planZones([unknownZone], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped.length).toBe(1);
    expect(out.skipped[0].zoneId).toBe('x');
    expect(out.skipped[0].reason).toMatch(/未知|通用/);
  });

  it('SC-19 §五.4：无 zoneType 的区不兜底成圆桌——不落家具，skipped 说人话（S1③ 回归）', () => {
    // 故意不走 zone() 助手（它默认补 roundtable），构造真正无 zoneType 的标注：
    // 旧兜底曾把这种注入区摆满 3 桌 24 椅（docs/32 §三.S1③ 实测）。
    const untyped: PlanAnnotation = {
      id: 'u1',
      kind: 'zone',
      label: '外部注入区',
      stageNo: 1,
      geometry: { kind: 'rect', x: -4.5, z: -4.5, width: 9, depth: 9 },
    };
    const out = planZones([untyped], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped).toHaveLength(1);
    expect(out.skipped[0].zoneId).toBe('u1');
    expect(out.skipped[0].reason).toContain('没选类型');
  });

  it('SC-19 §五.4：预留区（reserved）不摆任何家具、也不进 skipped——留空是语义本身', () => {
    const out = planZones([zone('k1', -4, 1, 8, 2, 'reserved', '消防疏散')], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped).toEqual([]);
  });
});

// ---- 4.0.1 布置质量：椅子组团 + 墙退距 + 默认南门 ----

describe('椅子组团（primary 桌 / secondary 椅）', () => {
  it('椅子数守恒：每桌 8 椅，3 桌共 24 椅，无散落空地', () => {
    const ann = zone('z1', -4.5, -4.5, 9, 9);
    const out = planZones([ann], 0.5);
    const tables = out.placements.filter(isTable);
    const chairs = out.placements.filter(isChair);
    expect(tables).toHaveLength(MAX_TABLES_PER_ZONE);
    expect(chairs).toHaveLength(MAX_TABLES_PER_ZONE * 8);
  });

  it('每件餐椅都带 ownerTableId，且到所属桌心距离 ≤ MAX_CHAIR_OWNER_DIST_M', () => {
    const ann = zone('z1', -4.5, -4.5, 9, 9);
    const out = planZones([ann], 0.5);
    const tableByKey = new Map<string, { x: number; z: number }>();
    for (const t of out.placements.filter(isTable)) {
      tableByKey.set(`${t.x}|${t.z}`, { x: t.x, z: t.z });
    }
    for (const c of out.placements.filter(isChair)) {
      expect(c.ownerTableId).toBeDefined();
      const owner = tableByKey.get(c.ownerTableId!);
      expect(owner, `椅 ${c.x},${c.z} 的 ownerTableId=${c.ownerTableId} 找不到对应桌`).toBeDefined();
      const d = Math.hypot(c.x - owner!.x, c.z - owner!.z);
      expect(d).toBeLessThanOrEqual(MAX_CHAIR_OWNER_DIST_M + 1e-6);
    }
  });

  it('椅子 rotation 朝向桌心：与「椅→桌心」方位角推导的朝向偏差 < 0.05 rad', () => {
    const ann = zone('z1', -4.5, -4.5, 9, 9);
    const out = planZones([ann], 0.5);
    const tableByKey = new Map<string, { x: number; z: number }>();
    for (const t of out.placements.filter(isTable)) {
      tableByKey.set(`${t.x}|${t.z}`, { x: t.x, z: t.z });
    }
    let checked = 0;
    for (const c of out.placements.filter(isChair)) {
      const owner = tableByKey.get(c.ownerTableId!);
      if (!owner) continue;
      // 椅心位置 θ（相对桌心）：chair = table + R(cosθ, sinθ)
      const dx = c.x - owner.x;
      const dz = c.z - owner.z;
      const theta = Math.atan2(dz, dx);
      // 期望 rotation = atan2(-cosθ, sinθ)
      const expectedRot = Math.atan2(-Math.cos(theta), Math.sin(theta));
      let diff = Math.abs(c.rotation - expectedRot);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      expect(diff).toBeLessThan(0.05);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(8);
  });
});

describe('applyWallClearance 墙退距', () => {
  const ROOM = { width: 10, height: 8 };

  it('家具贴西墙越界 → 向内平移到距墙 0.3m', () => {
    // 签到台 1.4×0.6，中心放在 x=-4.8（西半宽 5，台左沿 -4.8-0.7=-5.5 < -5+0.3=-4.7）。
    const placements = [
      {
        spec: { type: 'table', name: '签到台', category: 'desk', width: 1.4, depth: 0.6, height: 0.75, color: '#4A7C59', icon: '🖊️' },
        x: -4.8, z: 0, rotation: 0, zoneId: 'z1', zoneType: 'checkin' as ZoneSemanticType,
      },
    ];
    const out = applyWallClearance(placements, ROOM);
    expect(out.skipped).toEqual([]);
    expect(out.placements).toHaveLength(1);
    const p = out.placements[0]!;
    // 左沿 = x - 0.7；应 ≥ -5 + 0.3 = -4.7 → x ≥ -4.0
    expect(p.x).toBeGreaterThanOrEqual(-4.0 - 1e-6);
    // 退距：左沿到西墙距离 ≥ 0.3
    expect(p.x - 0.7 - (-5)).toBeGreaterThanOrEqual(WALL_CLEARANCE_M - 1e-6);
  });

  it('椅子背侧（背向桌子那侧）距墙 ≥ 0.6m，其余侧 0.3m', () => {
    // 桌在 (0, 0)，椅在 (-1.0, 0)（椅在桌西侧，背朝西墙）。
    // 西墙退距应为 0.6m；椅半宽 0.225。
    // 期望椅中心 x ≥ -5 + 0.6 + 0.225 = -4.175。
    const placements = [
      {
        spec: { type: 'dining-table', name: '圆桌', category: 'table', width: 1.2, depth: 1.2, height: 0.75, color: '#A0522D', icon: '🟫' },
        x: 0, z: 0, rotation: 0, zoneId: 'z1', zoneType: 'roundtable' as ZoneSemanticType,
      },
      {
        spec: { type: 'dining-chair', name: '餐椅', category: 'chair', width: 0.45, depth: 0.45, height: 0.9, color: '#5D4037', icon: '🪑' },
        x: -4.8, z: 0, rotation: 0, zoneId: 'z1', zoneType: 'roundtable' as ZoneSemanticType,
        ownerTableId: '0|0',
      },
    ];
    const out = applyWallClearance(placements, ROOM);
    // 桌在中心不动；椅内移但不与桌重叠（椅在 -4.8，桌在 0，距离远，不撞）。
    expect(out.skipped).toEqual([]);
    const chair = out.placements.find((p) => p.spec.type === 'dining-chair')!;
    // 椅背朝西，西墙退距 0.6 → 椅左沿 ≥ -5+0.6 = -4.4（round2 后容差 0.01）
    expect(chair.x - 0.225 - (-5)).toBeGreaterThanOrEqual(0.58);
  });

  it('平移后与其他家具 AABB 相交 → 该件进 skipped，reason 含「贴墙放不下」', () => {
    // 两件签到台都在西墙外；第一件内移到 x=-4.0，第二件若也想内移到 -4.0 会叠在一起。
    const spec = { type: 'table', name: '签到台', category: 'desk', width: 1.4, depth: 0.6, height: 0.75, color: '#4A7C59', icon: '🖊️' };
    const placements = [
      { spec, x: -4.8, z: 0, rotation: 0, zoneId: 'z1', zoneType: 'checkin' as ZoneSemanticType },
      { spec, x: -4.8, z: 0.1, rotation: 0, zoneId: 'z1', zoneType: 'checkin' as ZoneSemanticType },
    ];
    const out = applyWallClearance(placements, ROOM);
    expect(out.placements.length).toBe(1);
    expect(out.skipped.length).toBe(1);
    expect(out.skipped[0].reason).toContain('贴墙放不下');
  });

  it('没贴墙也没内移就撞上的家具，reason 直说「位置压住」，不再假报贴墙', () => {
    // 两件签到台都在房间中央（没有任何墙顶），AABB 直接相交——
    // 旧文案把这种几何自撞也报成「贴墙放不下」，掩盖真实冲突（docs/32 §三.3）。
    const spec = { type: 'table', name: '签到台', category: 'desk', width: 1.4, depth: 0.6, height: 0.75, color: '#4A7C59', icon: '🖊️' };
    const placements = [
      { spec, x: 0, z: 0, rotation: 0, zoneId: 'z1', zoneType: 'checkin' as ZoneSemanticType },
      { spec, x: 0.5, z: 0, rotation: 0, zoneId: 'z1', zoneType: 'checkin' as ZoneSemanticType },
    ];
    const out = applyWallClearance(placements, ROOM);
    expect(out.placements.length).toBe(1);
    expect(out.skipped.length).toBe(1);
    expect(out.skipped[0].reason).toContain('位置压住');
    expect(out.skipped[0].reason).not.toContain('贴墙');
  });
});

describe('圆桌环几何回归（G5：与 catalog Ø1.8 同步 + 环距过检查层）', () => {
  const ann = zone('z1', -8, -5, 16, 10);
  const out = planZones([ann], 0.5);
  const tables = out.placements.filter(isTable);
  const chairs = out.placements.filter(isChair);

  it('常数自检：TABLE_DIAMETER 与 furniture-catalog 圆桌条目同步，环半径满足 8 椅均布', () => {
    const catalogTable = getCatalogByType('dining-table')!;
    expect(TABLE_DIAMETER).toBe(catalogTable.width);
    expect(TABLE_DIAMETER).toBe(catalogTable.depth);
    // 同环相邻椅弦长 2r·sin(π/8) ≥ 0.9 − 0.015（round2 量化最坏余量）。
    const chord = 2 * CHAIR_RING_RADIUS * Math.sin(Math.PI / 8);
    expect(chord).toBeGreaterThanOrEqual(CHAIR_GAP_THRESHOLD_M - 0.015);
    // 椅内缘距桌缘 > AABB 容差，椅脚不许伸进桌面。
    expect(CHAIR_RING_RADIUS - CHAIR_SIZE / 2 - TABLE_DIAMETER / 2).toBeGreaterThan(BBOX_OVERLAP_TOLERANCE_M);
  });

  it('生成产物直接过检查层：无 CHAIR_GAP、无 BBOX_OVERLAP', () => {
    expect(tables.length).toBeGreaterThanOrEqual(1);
    const hf = evaluateHumanFactors(out.placements, [ann]);
    expect(hf.filter((v) => v.code === 'CHAIR_GAP')).toEqual([]);
    expect(detectFurnitureOverlap(out.placements)).toEqual([]);
  });

  it('椅子 footprint 整个留在 zone 里（不越入口边，不触发墙退距吞件）', () => {
    const g = ann.geometry;
    if (g.kind !== 'rect') return;
    for (const c of [...chairs, ...tables]) {
      expect(c.x - c.spec.width / 2).toBeGreaterThanOrEqual(g.x - 1e-6);
      expect(c.x + c.spec.width / 2).toBeLessThanOrEqual(g.x + g.width + 1e-6);
      expect(c.z - c.spec.depth / 2).toBeGreaterThanOrEqual(g.z - 1e-6);
      expect(c.z + c.spec.depth / 2).toBeLessThanOrEqual(g.z + g.depth + 1e-6);
    }
  });
});

describe('休息区对坐通道（G7：生成中心距与检查阈值同源）', () => {
  it('对坐长椅中心距 = 阈值，过人体工学检查（不再自产 AISLE_CLEARANCE）', () => {
    const ann = zone('r1', -2.5, -1.5, 5, 3, 'rest', '休息区');
    const out = planZones([ann], 0.5);
    expect(out.skipped).toEqual([]);
    const benches = out.placements.filter((p) => p.spec.type === 'bench');
    expect(benches.length).toBeGreaterThanOrEqual(2);
    const facing = benches.filter((b, i) => benches.some((o, j) => j > i && Math.abs(o.x - b.x) < 0.01 && o.z !== b.z));
    expect(facing.length).toBeGreaterThanOrEqual(2);
    for (const v of evaluateHumanFactors(out.placements, [ann])) {
      expect(v.code).not.toBe('AISLE_CLEARANCE');
    }
  });

  it('太浅的休息区被跳过并说人话（下限 = 对坐距 + 椅深 + 余量）', () => {
    const out = planZones([zone('r2', 0, 0, 5, 2.0, 'rest')], 0.5);
    expect(out.placements).toEqual([]);
    expect(out.skipped[0]!.reason).toContain('休息区');
    // 下限公式与生成器同源：对坐距 + 长椅深 + 0.2 余量 = 2.3。
    const benchDepth = getCatalogByType('bench')!.depth;
    expect(out.skipped[0]!.reason).toContain((AISLE_CLEARANCE_THRESHOLD_M + benchDepth + 0.2).toFixed(1));
  });
});

describe('withDefaultDoor 默认南门', () => {
  it('无 door 标注 → 合成推测南门，宽度保持未知', () => {
    const ann = zone('z1', -4.5, -4.5, 9, 9);
    const out = withDefaultDoor([ann]);
    expect(out).toHaveLength(2);
    const door = out.find((a) => a.kind === 'door');
    expect(door).toBeDefined();
    expect(door!.geometry.kind).toBe('door');
    if (door!.geometry.kind === 'door') {
      expect(door!.geometry.wall).toBe('south');
      expect(door!.geometry.widthM).toBeNull();
      expect(door!.geometry.position).toBe(0);
    }
  });

  it('已有 door 标注 → 原样返回（不重复添加）', () => {
    const existingDoor: PlanAnnotation = {
      id: 'user-door',
      kind: 'door',
      label: '东门',
      stageNo: 1,
      geometry: { kind: 'door', wall: 'east', position: 1.2, widthM: 1.2 },
    };
    const out = withDefaultDoor([existingDoor]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('user-door');
  });

  it('不可变：原数组未被修改', () => {
    const arr = [zone('z1', 0, 0, 4, 4)];
    const out = withDefaultDoor(arr);
    expect(arr).toHaveLength(1);
    expect(out).toHaveLength(2);
  });
});

describe('resolveZoneRecipe 配方覆盖白名单', () => {
  it('无风格、无覆盖或未命中该类型时回落原类型', () => {
    expect(resolveZoneRecipe('roundtable')).toBe('roundtable');
    expect(resolveZoneRecipe('roundtable', {})).toBe('roundtable');
    expect(resolveZoneRecipe('rest', { recipeOverride: { roundtable: 'desk' } })).toBe('rest');
  });

  it('白名单内的覆盖生效（圆桌区可改课桌式 / 签到式）', () => {
    expect(resolveZoneRecipe('roundtable', { recipeOverride: { roundtable: 'desk' } })).toBe('desk');
    expect(resolveZoneRecipe('roundtable', { recipeOverride: { roundtable: 'checkin' } })).toBe('checkin');
  });

  it('白名单外或该类型没有白名单时回落原类型，不硬套', () => {
    expect(resolveZoneRecipe('roundtable', { recipeOverride: { roundtable: 'photo' } })).toBe('roundtable');
    expect(resolveZoneRecipe('checkin', { recipeOverride: { checkin: 'desk' } })).toBe('checkin');
  });
});
