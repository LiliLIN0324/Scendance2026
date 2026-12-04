import { describe, expect, it } from 'vitest';
import { autoParkingLayout, insetRing, parkingLayoutFits, shiftParkingLayout } from './parking-auto-layout';

const SMALL = { widthM: 2.5, depthM: 5.3 };

function rect(width: number, height: number, angleDeg = 0) {
  const r = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [
    { x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height },
  ].map(p => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos }));
}

describe('insetRing 退缩', () => {
  it('矩形四周退 3 m，面积按 (w-6)(h-6)', () => {
    const ring = insetRing(rect(40, 34), 3);
    const area = Math.abs(
      ring.reduce((sum, p, i) => sum + p.x * ring[(i + 1) % ring.length]!.y - ring[(i + 1) % ring.length]!.x * p.y, 0) / 2,
    );
    expect(area).toBeCloseTo(34 * 28, 1);
  });

  it('退得比场地还大：退回空，不产生负多边形', () => {
    expect(insetRing(rect(10, 10), 8)).toEqual([]);
  });
});

describe('autoParkingLayout 垂直车位', () => {
  it('40×34 排两对双排，每排 16 个，共 64 个，两条车道', () => {
    const result = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6 });
    expect(result.stalls).toHaveLength(64);
    expect(result.bands).toBe(2);
    expect(result.aisles).toHaveLength(2);
    expect(result.singleRow).toBe(false);
    expect(result.angleDeg).toBe(90);
    expect(result.rowAngleDeg).toBeCloseTo(0, 6);
    expect(result.aisles[0]!.widthM).toBe(6);
  });

  it('退化 3 m 后只剩一对（宽度 34 → 每排 13 个）', () => {
    const result = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6, setbackM: 3 });
    expect(result.stalls).toHaveLength(26);
    expect(result.bands).toBe(1);
  });

  it('深度不够一个对停组：单排贴边，另一侧留车道，不硬塞第二排', () => {
    const result = autoParkingLayout({ area: rect(40, 12), stall: SMALL, aisleM: 6 });
    expect(result.singleRow).toBe(true);
    expect(result.stalls).toHaveLength(16);
    // 单排后面仍留一条 6 m 车道（5.3 + 6 = 11.3 ≤ 12）。
    expect(result.aisles).toHaveLength(1);
  });

  it('每个车位四个角都在退缩线内', () => {
    const result = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6, setbackM: 2 });
    for (const stall of result.stalls) {
      const r = (stall.rotationDeg * Math.PI) / 180;
      const ax = Math.cos(r);
      const ay = Math.sin(r);
      for (const [dd, ww] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
        const x = stall.position.x + ax * (SMALL.depthM / 2) * dd - ay * (SMALL.widthM / 2) * ww;
        const y = stall.position.y + ay * (SMALL.depthM / 2) * dd + ax * (SMALL.widthM / 2) * ww;
        expect(x).toBeGreaterThanOrEqual(2 - 1e-6);
        expect(x).toBeLessThanOrEqual(38 + 1e-6);
        expect(y).toBeGreaterThanOrEqual(2 - 1e-6);
        expect(y).toBeLessThanOrEqual(32 + 1e-6);
      }
    }
  });
});

describe('autoParkingLayout 斜列', () => {
  it('60° 斜列：相邻车位中心距放大到 宽/sin60，数量比垂直少', () => {
    const result = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6, angleDeg: 60 });
    expect(result.angleDeg).toBe(60);
    expect(result.stalls).toHaveLength(26);
    const row = result.stalls.filter(s => Math.abs(s.position.y - result.stalls[0]!.position.y) < 1e-6);
    const gaps = row.slice(1).map((s, i) => s.position.x - row[i]!.position.x);
    expect(gaps[0]).toBeCloseTo(2.5 / Math.sin((60 * Math.PI) / 180), 3);
    // 两排对停：一排 60°，对面那排 240°（同一车位轴，车头朝自己那侧车道）。
    for (const stall of result.stalls) expect(stall.rotationDeg % 180).toBeCloseTo(60, 6);
  });

  it('45° 进深约 0.707(深+宽)，同样的 34 m 进深只排一对', () => {
    const result = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6, angleDeg: 45 });
    expect(result.bands).toBe(1);
    expect(result.stalls.length).toBeGreaterThan(0);
  });
});

describe('autoParkingLayout 排向与出入口', () => {
  it('场地整体斜 10°：排向跟着最长边走，车位也跟着转', () => {
    const result = autoParkingLayout({ area: rect(40, 34, -10), stall: SMALL, aisleM: 6 });
    expect(result.rowAngleDeg).toBeCloseTo(350, 6);
    const first = result.stalls[0]!;
    expect(first.rotationDeg).toBeCloseTo(80, 6);
  });

  it('给出入口：拉一条接入车道，压到的车位整格丢弃并计入 dropped', () => {
    const result = autoParkingLayout({
      area: rect(40, 34), stall: SMALL, aisleM: 6, entrance: { x: 20, y: 0 },
    });
    expect(result.driveway).not.toBeNull();
    expect(result.driveway!.to.y).toBeCloseTo(8.3, 6);
    expect(result.dropped).toBeGreaterThan(0);
    expect(result.stalls.length).toBeLessThan(64);
  });

  it('同一块场地不给出入口时一个都不丢', () => {
    const result = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6 });
    expect(result.dropped).toBe(0);
  });
});

describe('autoParkingLayout 边界', () => {
  it('场地浅到连一排车都放不下：返回空车位，不硬塞', () => {
    const result = autoParkingLayout({ area: rect(4, 4), stall: SMALL, aisleM: 6 });
    expect(result.stalls).toEqual([]);
    expect(result.bands).toBe(0);
  });

  it('maxStalls 封顶', () => {
    const result = autoParkingLayout({ area: rect(120, 60), stall: SMALL, aisleM: 6, maxStalls: 30 });
    expect(result.stalls).toHaveLength(30);
  });

  it('大巴车位（3.0×12）在 40×34 只排得下一对', () => {
    const result = autoParkingLayout({
      area: rect(40, 34), stall: { widthM: 3, depthM: 12 }, aisleM: 12,
    });
    expect(result.bands).toBe(1);
    expect(result.stalls.length).toBeGreaterThan(0);
  });
});

describe('画布拖动调整', () => {
  it('沿排向平移：90° 时 du 就是 +x，dv 就是 +y', () => {
    const base = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6, setbackM: 2 });
    const moved = shiftParkingLayout(base, 1.5, -0.5);
    expect(moved.stalls[0]!.position.x).toBeCloseTo(base.stalls[0]!.position.x + 1.5, 6);
    expect(moved.stalls[0]!.position.y).toBeCloseTo(base.stalls[0]!.position.y - 0.5, 6);
    // 只动车，不动退缩后的可用边界。
    expect(moved.usable).toBe(base.usable);
  });

  it('斜列场地：平移跟着排向转，且车头朝向不变', () => {
    const base = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6, angleDeg: 60 });
    const moved = shiftParkingLayout(base, 2, 0);
    const dx = moved.stalls[0]!.position.x - base.stalls[0]!.position.x;
    const dy = moved.stalls[0]!.position.y - base.stalls[0]!.position.y;
    expect(Math.hypot(dx, dy)).toBeCloseTo(2, 6);
    expect(moved.stalls[0]!.rotationDeg).toBe(base.stalls[0]!.rotationDeg);
  });

  it('拖出退缩线就判定不成立：出界那一手不接', () => {
    const base = autoParkingLayout({ area: rect(40, 34), stall: SMALL, aisleM: 6, setbackM: 2 });
    const inside = insetRing(rect(40, 34), 2);
    expect(parkingLayoutFits(base.stalls, inside, SMALL)).toBe(true);
    const far = shiftParkingLayout(base, 0, 14);
    expect(parkingLayoutFits(far.stalls, inside, SMALL)).toBe(false);
  });
});
