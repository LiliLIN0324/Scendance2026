import { describe, expect, it } from 'vitest';
import {
  sceneScriptIssuesHaveError,
  type SceneScriptIssue,
} from '../supabase/functions/_shared/scene-script-contract.ts';

const warning: SceneScriptIssue = {
  code: 'W_AISLE_NARROW',
  severity: 'warning',
  path: 'zones[1].rect.w',
  message: '通道偏窄，建议加宽到 1.2 米。',
};
const error: SceneScriptIssue = {
  code: 'E_ZONE_OUTSIDE',
  severity: 'error',
  path: 'zones[0].rect',
  message: '该分区越过场地边界。',
};

describe('sceneScriptIssuesHaveError：error 才阻断编译，warning 存活', () => {
  it('空问题列表返回 false', () => {
    expect(sceneScriptIssuesHaveError([])).toBe(false);
  });

  it('只有 warning 返回 false', () => {
    expect(sceneScriptIssuesHaveError([warning])).toBe(false);
  });

  it('出现任意一条 error 返回 true', () => {
    expect(sceneScriptIssuesHaveError([error])).toBe(true);
    expect(sceneScriptIssuesHaveError([warning, error])).toBe(true);
  });
});
