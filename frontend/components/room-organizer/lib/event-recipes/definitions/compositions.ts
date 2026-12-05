/**
 * 首批组合定义（R1）：真实目录角色 + 局部坐标。
 *
 * 坐标口径（见 types.ts `CompositionPart`）：原点 = 组合中心，+y = 组合正面；
 * dx / dy 是零件的**中心偏移**，单位米，不是左上角。占地包络由各件权威外廓算出，不手填。
 * 组合容量只表达「这一套能容纳多少人」，没有座位语义的给 0。
 */

import type { CompositionDef } from '../types';

/** 单个折叠椅：座椅区的最小重复单元。 */
export const CHAIR_UNIT: CompositionDef = {
  id: 'comp-chair',
  version: 1,
  label: '折叠椅',
  parts: [{ role: 'chair', slot: 'chair', dx: 0, dy: 0, rotationDeg: 0, required: true }],
  capacity: 1,
};

/** 单面指示牌架：导视、展架、背景框架的共同最小单元。 */
export const SIGNAGE_UNIT: CompositionDef = {
  id: 'comp-signage',
  version: 1,
  label: '指示牌架',
  parts: [{ role: 'banner-stand', slot: 'frame', dx: 0, dy: 0, rotationDeg: 0, required: true }],
  capacity: 0,
};

/** 标准摊位：市集 / 品牌展示的重复单元（内置 booth-2x2 的真实占地）。 */
export const BOOTH_UNIT: CompositionDef = {
  id: 'comp-booth',
  version: 1,
  label: '标准摊位',
  parts: [{ role: 'booth', slot: 'booth', dx: 0, dy: 0, rotationDeg: 0, required: true }],
  capacity: 2,
  note: '2×2 m 摊位，按 2 名工作人员同时对客的口径计容量',
};

/**
 * 舞台基础：舞台 + 两侧音箱。
 * 舞台 8×6（`scale-fg:stage` 权威外廓），音箱 0.7×0.7 落在台口两角，朝观众。
 */
export const STAGE_BASE: CompositionDef = {
  id: 'comp-stage-base',
  version: 1,
  label: '舞台基础',
  parts: [
    { role: 'stage-platform', slot: 'stage', dx: 0, dy: 0, rotationDeg: 0, required: true },
    { role: 'speaker', slot: 'speaker-l', dx: -3.4, dy: 3.25, rotationDeg: 0, required: false },
    { role: 'speaker', slot: 'speaker-r', dx: 3.4, dy: 3.25, rotationDeg: 0, required: false },
  ],
  capacity: 0,
  note: '台口在 +y 侧；音箱落在台口两角，不压在舞台面上',
};

/**
 * 签到台：台面 + 一侧展架。
 * **缺件**：`counter` 目录里没有真实尺度台面（见 catalog-roles），
 * 本组合保留定义，生成时会记 `missing-catalog`，不得用占位模型冒充已落位。
 */
export const CHECKIN_DESK: CompositionDef = {
  id: 'comp-checkin-desk',
  version: 1,
  label: '签到台',
  parts: [
    { role: 'counter', slot: 'counter', dx: 0, dy: 0, rotationDeg: 0, required: true },
    { role: 'banner-stand', slot: 'stand', dx: 1.4, dy: 0, rotationDeg: 0, required: false },
  ],
  capacity: 0,
  note: '签到台面缺素材，本轮只落展架，缺口如实上报',
};

/**
 * 一桌八椅：交流 / 咨询区的一张圆桌。
 * 圆桌直径 1.6 m；8 把椅子沿半径 1.32 m 均布（含桌沿 0.8 + 椅深一半 0.28 + 间隙），
 * 朝向圆心，保证椅子整体在桌外。
 */
const ROUND_TABLE_8: CompositionDef = {
  id: 'comp-round-table-8',
  version: 1,
  label: '圆桌八椅',
  parts: [
    { role: 'table-round', slot: 'table', dx: 0, dy: 0, rotationDeg: 0, required: true },
    ...Array.from({ length: 8 }, (_, index) => {
      const angle = (index * Math.PI) / 4;
      // 椅子中心到桌心的距离：桌面在 2D 里是**方框**（1.6×1.6），对角线半径 1.13；
      // 斜角椅子的最近点还要再让出自身半对角线约 0.37 → 取 1.60，斜角椅子才不戳进桌角。
      const radius = 1.6;
      const dx = Math.round(radius * Math.cos(angle) * 1000) / 1000;
      const dy = Math.round(radius * Math.sin(angle) * 1000) / 1000;
      // 椅子朝桌心：+y 是椅子正面，故旋转到「正面指向桌心」
      const rotationDeg = Math.round((angle * 180) / Math.PI + 180);
      return { role: 'chair', slot: `chair-${index + 1}`, dx, dy, rotationDeg, required: true };
    }),
  ],
  capacity: 8,
};

export const COMPOSITIONS: readonly CompositionDef[] = [
  CHAIR_UNIT,
  SIGNAGE_UNIT,
  BOOTH_UNIT,
  STAGE_BASE,
  CHECKIN_DESK,
  ROUND_TABLE_8,
];
