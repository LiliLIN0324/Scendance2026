/**
 * 墙体挤出几何护栏（2026-12-05 第二十批）。
 *
 * 为什么补：`interior-walls.ts` 现在只剩 `buildExtrudedWallGeometry` 一个导出，零测试，
 * 却是**两处**墙体的共同几何：壳体外墙（`structure-builder.ts`，2.6 m 隔墙的门窗洞）与
 * 室内分区墙（`plan-indoor-walls.ts`，3.5 m 分区墙的门洞/窗洞）。它坏掉的表现是
 * 「墙看上去有点不对」——洞没开、洞开歪、或者墙多出一截——不报错，所以只能靠护栏。
 *
 * 钉住：
 *   - 外轮廓：x ∈ [-length/2, length/2]、y ∈ [0, height]、z ∈ [-thickness/2, thickness/2]
 *     （无倒角，精确贴合；厚度方向居中，墙才对称立在线上）；
 *   - 洞口只挖洞、不改外轮廓；
 *   - 重叠洞口先合并（earcut 拒绝重叠洞，否则出幻影填充/自交三角）——与等效单洞逐顶点相同；
 *   - 相邻（边贴边）洞口同样合并，避免留一条零宽墙缝；
 *   - 退化洞口（宽 0 / 高 0 / 负尺寸）被跳过，几何与无洞时逐顶点相同；
 *   - 互不重叠的洞口各自成洞；
 *   - 同参两次构建逐顶点相同（`THREE.Shape` 自带随机 uuid，签名比对前不参与）。
 *
 * 现状记录（非契约）：洞口一旦越出墙轮廓（centerAlongWall/width 或 height 超出），
 * earcut 会把洞的顶点也算进几何，**墙体悄悄长出墙外**（实测 4 m 墙的包围盒 max x 变成
 * 3.5 m、3 m 高的墙 max y 变成 4 m），洞口本身也不再正确。当前两个调用方都把洞口夹在
 * 墙内（`wall-openings.ts` 的 `buildOpening` 夹宽度与中心；`lib/plan-indoor-walls.ts`
 * 对过宽的门窗直接拒开并夹中心与高度），所以线上走不到。将来若出现第三条不夹紧的
 * 调用方，这条记录会先红——那时应改 `buildExtrudedWallGeometry` 自己夹紧，而不是放宽这里。
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildExtrudedWallGeometry } from './interior-walls';

interface Opening {
  centerAlongWall: number;
  bottomFromFloor: number;
  width: number;
  height: number;
}

const DOOR: Opening = { centerAlongWall: 0, bottomFromFloor: 0, width: 1, height: 2.1 };

function build(length: number, height: number, thickness: number, openings: readonly Opening[] = []) {
  return buildExtrudedWallGeometry(THREE, length, height, thickness, openings);
}

function positions(geometry: THREE.BufferGeometry): number[] {
  return Array.from(geometry.getAttribute('position').array as ArrayLike<number>);
}

function vertexCount(geometry: THREE.BufferGeometry): number {
  return geometry.getAttribute('position').count;
}

function bounds(geometry: THREE.BufferGeometry) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  return { min: box.min.toArray(), max: box.max.toArray() };
}

function hasNonFinite(geometry: THREE.BufferGeometry): boolean {
  return positions(geometry).some((value) => !Number.isFinite(value));
}

/**
 * 前后两个端面的面积。几何是非索引的（`index === null`），三角形就是连续的 9 个数；
 * 端面三角形的三个顶点 z 全等于 ±thickness/2，侧面三角形跨两个 z，不计入。
 *
 * 这是本文件最关键的一条不变量：端面面积必须等于「墙面积 − 洞口并集面积」。
 * 顶点数量对不对看不出来，但只要 earcut 出幻影填充（洞没挖掉）或自交三角形
 * （面积被重复计算），这个数就会偏。
 */
function capAreas(geometry: THREE.BufferGeometry, thickness: number): { front: number; back: number } {
  const flat = positions(geometry);
  const front = thickness / 2;
  const back = -thickness / 2;
  const result = { front: 0, back: 0 };
  for (let i = 0; i + 8 < flat.length; i += 9) {
    const xs = [flat[i]!, flat[i + 3]!, flat[i + 6]!];
    const ys = [flat[i + 1]!, flat[i + 4]!, flat[i + 7]!];
    const zs = [flat[i + 2]!, flat[i + 5]!, flat[i + 8]!];
    const isFront = zs.every((z) => Math.abs(z - front) < 1e-4);
    const isBack = zs.every((z) => Math.abs(z - back) < 1e-4);
    if (!isFront && !isBack) continue;
    const area = Math.abs((xs[1]! - xs[0]!) * (ys[2]! - ys[0]!) - (xs[2]! - xs[0]!) * (ys[1]! - ys[0]!)) / 2;
    if (isFront) result.front += area;
    else result.back += area;
  }
  return result;
}

/** 墙面积 4 × 3 = 12 m²（本文件统一用 4 m × 3 m × 0.2 m 的墙段）。 */
const WALL_AREA = 12;

describe('buildExtrudedWallGeometry 外轮廓', () => {
  it('无洞口时贴合墙段：x 居中、y 落地、z 以墙线为中心', () => {
    const { min, max } = bounds(build(4, 3, 0.2));
    expect(min[0]).toBeCloseTo(-2, 5);
    expect(max[0]).toBeCloseTo(2, 5);
    expect(min[1]).toBeCloseTo(0, 5);
    expect(max[1]).toBeCloseTo(3, 5);
    expect(min[2]).toBeCloseTo(-0.1, 5);
    expect(max[2]).toBeCloseTo(0.1, 5);
  });

  it('没有倒角：包围盒不超出墙段尺寸', () => {
    const { min, max } = bounds(build(6, 2.6, 0.12));
    expect(max[0] - min[0]).toBeCloseTo(6, 5);
    expect(max[1] - min[1]).toBeCloseTo(2.6, 5);
    expect(max[2] - min[2]).toBeCloseTo(0.12, 5);
  });

  it('厚度只影响 Z 方向，墙高只影响 Y，长度只影响 X', () => {
    const thin = bounds(build(4, 3, 0.1));
    const thick = bounds(build(4, 3, 0.3));
    expect(thick.min[0]).toBeCloseTo(thin.min[0], 5);
    expect(thick.max[0]).toBeCloseTo(thin.max[0], 5);
    expect(thick.min[1]).toBeCloseTo(thin.min[1], 5);
    expect(thick.max[1]).toBeCloseTo(thin.max[1], 5);
    expect(thick.min[2]).toBeCloseTo(-0.15, 5);
    expect(thick.max[2]).toBeCloseTo(0.15, 5);

    const tall = bounds(build(4, 3.5, 0.2));
    expect(tall.max[1]).toBeCloseTo(3.5, 5);
    expect(tall.max[0]).toBeCloseTo(2, 5);

    const long = bounds(build(8, 3, 0.2));
    expect(long.min[0]).toBeCloseTo(-4, 5);
    expect(long.max[0]).toBeCloseTo(4, 5);
  });

  it('厚度方向始终居中（墙体对称立在线上，不偏向一侧）', () => {
    for (const thickness of [0.05, 0.12, 0.2, 0.4]) {
      const { min, max } = bounds(build(4, 3, thickness));
      expect(min[2] + max[2]).toBeCloseTo(0, 5);
      expect(max[2]).toBeCloseTo(thickness / 2, 5);
    }
  });

  it('带 position / normal / uv，可直接进 MeshStandardMaterial', () => {
    const geometry = build(4, 3, 0.2, [DOOR]);
    expect(Object.keys(geometry.attributes).sort()).toEqual(['normal', 'position', 'uv']);
    expect(hasNonFinite(geometry)).toBe(false);
  });
});

describe('buildExtrudedWallGeometry 洞口', () => {
  it('洞口只挖洞，不改外轮廓', () => {
    const plain = bounds(build(4, 3, 0.2));
    const holed = bounds(build(4, 3, 0.2, [DOOR]));
    expect(holed.min).toEqual(plain.min);
    expect(holed.max).toEqual(plain.max);
    expect(hasNonFinite(build(4, 3, 0.2, [DOOR]))).toBe(false);
  });

  it('开洞后顶点数变多（洞真的挖掉了墙料）', () => {
    expect(vertexCount(build(4, 3, 0.2, [DOOR]))).toBeGreaterThan(vertexCount(build(4, 3, 0.2)));
  });

  it('互不重叠的两个洞口各自成洞', () => {
    const two = build(4, 3, 0.2, [
      { centerAlongWall: -1, bottomFromFloor: 0, width: 1, height: 2.1 },
      { centerAlongWall: 1, bottomFromFloor: 0, width: 1, height: 2.1 },
    ]);
    expect(vertexCount(two)).toBeGreaterThan(vertexCount(build(4, 3, 0.2, [DOOR])));
    expect(hasNonFinite(two)).toBe(false);
  });

  it('重叠洞口先合并：与等效单洞逐顶点相同', () => {
    const overlapping = build(4, 3, 0.2, [
      { centerAlongWall: 0, bottomFromFloor: 0, width: 1, height: 2.1 },
      { centerAlongWall: 0.5, bottomFromFloor: 0, width: 1, height: 2.1 },
    ]);
    const merged = build(4, 3, 0.2, [{ centerAlongWall: 0.25, bottomFromFloor: 0, width: 1.5, height: 2.1 }]);
    expect(positions(overlapping)).toEqual(positions(merged));
  });

  it('边贴边的洞口也合并，不留零宽墙缝', () => {
    const touching = build(4, 3, 0.2, [
      { centerAlongWall: -0.5, bottomFromFloor: 0, width: 1, height: 2.1 },
      { centerAlongWall: 0.5, bottomFromFloor: 0, width: 1, height: 2.1 },
    ]);
    const fused = build(4, 3, 0.2, [{ centerAlongWall: 0, bottomFromFloor: 0, width: 2, height: 2.1 }]);
    expect(positions(touching)).toEqual(positions(fused));
  });

  it('不同高度的重叠洞口合并成包围盒（略多挖，不会出幻影填充）', () => {
    const mixed = build(4, 3, 0.2, [
      { centerAlongWall: 0, bottomFromFloor: 0, width: 1, height: 2.1 },
      { centerAlongWall: 0.5, bottomFromFloor: 1, width: 1, height: 1 },
    ]);
    const boxed = build(4, 3, 0.2, [{ centerAlongWall: 0.25, bottomFromFloor: 0, width: 1.5, height: 2.1 }]);
    expect(positions(mixed)).toEqual(positions(boxed));
    expect(hasNonFinite(mixed)).toBe(false);
  });

  it('退化洞口（宽 0 / 高 0 / 负尺寸）被跳过，几何与无洞时相同', () => {
    const plain = positions(build(4, 3, 0.2));
    const degenerate = positions(
      build(4, 3, 0.2, [
        { centerAlongWall: 0, bottomFromFloor: 0, width: 0, height: 2.1 },
        { centerAlongWall: 1, bottomFromFloor: 1, width: 1, height: 0 },
        { centerAlongWall: -1, bottomFromFloor: 1, width: -1, height: 2 },
        { centerAlongWall: 0.5, bottomFromFloor: 0, width: 1, height: -0.5 },
      ]),
    );
    expect(degenerate).toEqual(plain);
  });

  it('窗洞不落地：底边按窗台高起，端面只少掉窗洞那 1.56 m²', () => {
    const window = build(4, 3, 0.2, [{ centerAlongWall: 0, bottomFromFloor: 0.9, width: 1.2, height: 1.3 }]);
    const door = build(4, 3, 0.2, [DOOR]);
    const { min, max } = bounds(window);
    expect(min[1]).toBeCloseTo(0, 5);
    expect(max[1]).toBeCloseTo(3, 5);
    const area = capAreas(window, 0.2);
    expect(area.front).toBeCloseTo(WALL_AREA - 1.2 * 1.3, 3);
    expect(area.back).toBeCloseTo(WALL_AREA - 1.2 * 1.3, 3);
    // 洞在墙上的位置不同 → 顶点坐标不同。
    expect(positions(window)).not.toEqual(positions(door));
  });

  it('门洞底边贴在墙底边上（洞与外轮廓相接）：顶点数与完全内置的窗洞不同，但面积同样正确', () => {
    const door = build(4, 3, 0.2, [DOOR]);
    const window = build(4, 3, 0.2, [{ centerAlongWall: 0, bottomFromFloor: 0.9, width: 1.2, height: 1.3 }]);
    // 门洞 bottomFromFloor = 0，洞的下边与墙底边重合；窗洞完全在墙内。
    // earcut 对这两种情况的三角化不同（实测 84 vs 96 顶点），所以不能拿顶点数当契约，
    // 只能拿面积当契约。
    expect(vertexCount(door)).not.toBe(vertexCount(window));
    const area = capAreas(door, 0.2);
    expect(area.front).toBeCloseTo(WALL_AREA - 1 * 2.1, 3);
    expect(area.back).toBeCloseTo(WALL_AREA - 1 * 2.1, 3);
    expect(hasNonFinite(door)).toBe(false);
  });

  it('洞口贴近墙端仍在轮廓内时，墙不会变长', () => {
    const { min, max } = bounds(
      build(4, 3, 0.2, [{ centerAlongWall: 1.5, bottomFromFloor: 0, width: 1, height: 2.1 }]),
    );
    expect(max[0]).toBeCloseTo(2, 5);
    expect(min[0]).toBeCloseTo(-2, 5);
  });
});

describe('buildExtrudedWallGeometry 确定性', () => {
  it('同参两次构建逐顶点相同', () => {
    const a = build(4, 3, 0.2, [{ centerAlongWall: 0, bottomFromFloor: 0.9, width: 1.2, height: 1.3 }]);
    const b = build(4, 3, 0.2, [{ centerAlongWall: 0, bottomFromFloor: 0.9, width: 1.2, height: 1.3 }]);
    expect(positions(a)).toEqual(positions(b));
  });

  it('洞口顺序不影响挖掉的总面积（earcut 的顶点顺序会变，不能拿逐顶点相同当契约）', () => {
    const forward = build(4, 3, 0.2, [
      { centerAlongWall: -1, bottomFromFloor: 0, width: 1, height: 2.1 },
      { centerAlongWall: 1, bottomFromFloor: 0.9, width: 1, height: 1.2 },
    ]);
    const backward = build(4, 3, 0.2, [
      { centerAlongWall: 1, bottomFromFloor: 0.9, width: 1, height: 1.2 },
      { centerAlongWall: -1, bottomFromFloor: 0, width: 1, height: 2.1 },
    ]);
    const expected = WALL_AREA - 1 * 2.1 - 1 * 1.2;
    expect(capAreas(forward, 0.2).front).toBeCloseTo(expected, 3);
    expect(capAreas(backward, 0.2).front).toBeCloseTo(expected, 3);
    expect(bounds(forward)).toEqual(bounds(backward));
    expect(hasNonFinite(forward)).toBe(false);
    expect(hasNonFinite(backward)).toBe(false);
  });

  it('每次构建是独立几何对象（不共享可变状态）', () => {
    const a = build(4, 3, 0.2, [DOOR]);
    const b = build(4, 3, 0.2, [DOOR]);
    expect(a).not.toBe(b);
    expect(a.getAttribute('position')).not.toBe(b.getAttribute('position'));
    a.translate(0, 0, 5);
    expect(bounds(b).max[2]).toBeCloseTo(0.1, 5);
  });
});

describe('buildExtrudedWallGeometry 端面面积（洞真的挖掉了墙料）', () => {
  const cases: Array<[string, readonly Opening[], number]> = [
    ['无洞口', [], WALL_AREA],
    ['一个落地门洞', [DOOR], WALL_AREA - 1 * 2.1],
    ['一个窗洞', [{ centerAlongWall: 0, bottomFromFloor: 0.9, width: 1.2, height: 1.3 }], WALL_AREA - 1.2 * 1.3],
    [
      '两个互不重叠的门洞',
      [
        { centerAlongWall: -1, bottomFromFloor: 0, width: 1, height: 2.1 },
        { centerAlongWall: 1, bottomFromFloor: 0, width: 1, height: 2.1 },
      ],
      WALL_AREA - 2 * 2.1,
    ],
    [
      '重叠洞口合并后只挖并集',
      [
        { centerAlongWall: 0, bottomFromFloor: 0, width: 1, height: 2.1 },
        { centerAlongWall: 0.5, bottomFromFloor: 0, width: 1, height: 2.1 },
      ],
      WALL_AREA - 1.5 * 2.1,
    ],
    [
      '边贴边洞口合并后只挖并集',
      [
        { centerAlongWall: -0.5, bottomFromFloor: 0, width: 1, height: 2.1 },
        { centerAlongWall: 0.5, bottomFromFloor: 0, width: 1, height: 2.1 },
      ],
      WALL_AREA - 2 * 2.1,
    ],
    [
      '不同高度重叠洞口按包围盒挖',
      [
        { centerAlongWall: 0, bottomFromFloor: 0, width: 1, height: 2.1 },
        { centerAlongWall: 0.5, bottomFromFloor: 1, width: 1, height: 1 },
      ],
      WALL_AREA - 1.5 * 2.1,
    ],
    [
      '退化洞口等于没挖',
      [
        { centerAlongWall: 0, bottomFromFloor: 0, width: 0, height: 2.1 },
        { centerAlongWall: 1, bottomFromFloor: 1, width: 1, height: 0 },
        { centerAlongWall: -1, bottomFromFloor: 1, width: -1, height: 2 },
      ],
      WALL_AREA,
    ],
  ];

  it.each(cases)('%s：前后端面面积都等于 墙面积 − 洞口面积', (_label, openings, expected) => {
    const geometry = build(4, 3, 0.2, openings);
    const area = capAreas(geometry, 0.2);
    expect(area.front).toBeCloseTo(expected, 3);
    expect(area.back).toBeCloseTo(expected, 3);
    expect(hasNonFinite(geometry)).toBe(false);
  });
});

describe('buildExtrudedWallGeometry 洞口越界（现状记录，非契约）', () => {
  it('洞口越过墙端时几何会外溢——所以调用方必须自己把洞口夹在墙内', () => {
    const outside = build(4, 3, 0.2, [{ centerAlongWall: 2.5, bottomFromFloor: 0, width: 2, height: 2.1 }]);
    const { max } = bounds(outside);
    // 现状：墙长到 3.5 m（墙段只有 4 m，中心在 0 → 右端应为 2 m）。
    expect(max[0]).toBeGreaterThan(2);
    expect(hasNonFinite(outside)).toBe(false);
  });

  it('洞口高过墙顶时几何会高出墙顶——所以调用方必须把洞口高度夹到墙高内', () => {
    const above = build(4, 3, 0.2, [{ centerAlongWall: 0, bottomFromFloor: 2, width: 1, height: 2 }]);
    const { max } = bounds(above);
    expect(max[1]).toBeGreaterThan(3);
    expect(hasNonFinite(above)).toBe(false);
  });
});
