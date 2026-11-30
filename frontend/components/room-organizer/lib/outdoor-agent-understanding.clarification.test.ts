import { describe, expect, it } from 'vitest';
import { outdoorClarificationQuestion } from './outdoor-agent-understanding';
import { createStarterOutdoorPlan } from './outdoor-project-store';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

function planWithStage(): SitePlanData {
  const plan = createStarterOutdoorPlan();
  plan.facilities = [
    {
      id: 'stage-1',
      name: '舞台',
      templateId: 'stage',
      zoneId: '',
      position: { x: 8, y: 0 },
      rotationDeg: 0,
      size: { width: 2, depth: 2 },
      notes: '',
    },
  ];
  return plan;
}

describe('outdoorClarificationQuestion：矛盾指令与模糊移动的本地追问', () => {
  it('同一句既要求全程直线又要求拐直角 → 返回二选一追问', () => {
    const question = outdoorClarificationQuestion('这条路全程保持直线，又要拐一个直角', planWithStage(), []);
    expect(question).not.toBeNull();
    expect(question).toContain('直线');
  });

  it('明确方向距离的普通移动不触发追问', () => {
    expect(outdoorClarificationQuestion('把舞台往东挪两米', planWithStage(), [])).toBeNull();
  });

  it('模糊移动且有唯一选中设施 → 追问该设施位置', () => {
    const question = outdoorClarificationQuestion('把它往这边挪', planWithStage(), ['stage-1']);
    expect(question).not.toBeNull();
    expect(question).toContain('舞台');
  });

  it('模糊移动但没有可定位目标 → 通用追问', () => {
    const question = outdoorClarificationQuestion('把它往这边挪', planWithStage(), []);
    expect(question).not.toBeNull();
    expect(question).toContain('哪个');
  });
});
