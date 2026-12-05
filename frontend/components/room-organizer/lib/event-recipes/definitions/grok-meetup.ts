/**
 * Grok Bot Meetup 活动配方（R1 首个端到端样本）。
 *
 * 依据：`docs/fixtures/grok-meetup/brief.md`。
 * 场地按 30×35 m ≈ 1,050 ㎡ 草坪设预算；同时人数与到场总数分列，
 * **不拿 802 报名反推坐席**（12-01 口径遗留）。
 */

import type { ActivityRecipeDef } from '../types';

export const GROK_MEETUP: ActivityRecipeDef = {
  id: 'grok-meetup',
  version: 1,
  label: 'Grok Bot Meetup（技术分享 + 交流）',
  // 先长后短：匹配器按关键词长度从长到短比对，避免「Grok」泛词抢走别的说法。
  match: ['grok bot meetup', 'grok bot 见面会', 'grok meetup', 'grok 线下聚会'],
  zones: [
    { key: 'checkin', recipe: 'zone-checkin', requirement: 'required', role: 'entry', share: [0.03, 0.08], adjacentTo: [] },
    { key: 'stage', recipe: 'zone-stage', requirement: 'required', role: 'core', share: [0.08, 0.18] },
    {
      key: 'seating',
      recipe: 'zone-seating',
      requirement: 'required',
      role: 'core',
      share: [0.15, 0.35],
      adjacentTo: ['stage'],
    },
    {
      key: 'standing',
      recipe: 'zone-standing',
      requirement: 'conditional',
      role: 'support',
      share: [0.05, 0.2],
      adjacentTo: ['stage'],
      when: { keywords: ['开放麦', '站席', '站立', '溢出'] },
    },
    {
      key: 'lounge',
      recipe: 'zone-lounge',
      requirement: 'conditional',
      role: 'support',
      share: [0.05, 0.15],
      when: { keywords: ['交流', '咨询', 'networking', '讨论'] },
    },
    {
      key: 'booth',
      recipe: 'zone-booth',
      requirement: 'optional',
      role: 'support',
      share: [0.03, 0.1],
      awayFrom: ['stage'],
    },
    { key: 'photo', recipe: 'zone-photo', requirement: 'optional', role: 'support', share: [0.02, 0.06] },
    {
      key: 'service',
      recipe: 'zone-service',
      requirement: 'conditional',
      role: 'logistics',
      share: [0.02, 0.06],
      when: { paramAtLeast: { key: 'totalAttendees', min: 150 } },
    },
  ],
  roads: [
    { key: 'main', kind: 'pedestrian', carrier: 'walk', widthM: 3, role: 'main', geometry: 'entrance-spine' },
    { key: 'cross', kind: 'pedestrian', carrier: 'walk', widthM: 2, role: 'secondary', geometry: 'cross' },
    {
      key: 'service',
      kind: 'service',
      carrier: 'mixed',
      widthM: 2.5,
      role: 'service',
      geometry: 'service-edge',
      needsEvidence: true,
    },
  ],
  reuse: ['stage-platform', 'toilet', 'bin'],
  params: [
    {
      key: 'headcount',
      label: '同时在场人数',
      unit: 'person',
      min: 20,
      max: 400,
      designDefault: 120,
      derivable: false,
      basis: '报名 802 ≠ 同时在场；120 是本轮设计假设，可由用户改',
    },
    {
      key: 'totalAttendees',
      label: '到场总人数',
      unit: 'person',
      min: 20,
      max: 2000,
      designDefault: 802,
      derivable: false,
      basis: '12-01 签到 802 人；只用于签到吞吐与服务量，不参与坐席换算',
    },
    {
      key: 'shareSlots',
      label: '分享场次',
      unit: 'count',
      min: 1,
      max: 8,
      designDefault: 4,
      derivable: false,
      basis: '报名表每场 8–10 分钟；按报名表确认后调',
    },
    {
      key: 'seatingRatio',
      label: '坐席占比',
      unit: 'ratio',
      min: 0,
      max: 1,
      designDefault: 0.3,
      derivable: false,
      basis: '同时在场人数中坐下观看的比例；12-01 只摆了 18 座，明显偏低',
    },
  ],
  note: '首个端到端样本。签到台面、长桌、铁马三个角色缺素材，生成时如实记缺口，不阻塞其余分区。',
};
