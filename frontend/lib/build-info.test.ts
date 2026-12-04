/**
 * formatBuildInfo：关于页复制的构建身份。版本/提交由构建期注入，缺省时落兜底文案，
 * 不编造版本号或提交哈希。
 */
import { describe, expect, it } from 'vitest';
import { formatBuildInfo } from './build-info';

describe('formatBuildInfo', () => {
  it('版本与提交都在 → 拼成两行身份', () => {
    expect(formatBuildInfo({ version: '1.2.3', commit: 'abc1234' })).toBe(
      'Scendance 1.2.3\n提交 abc1234',
    );
  });

  it('两者都缺 → 两条兜底文案，不留空行', () => {
    const text = formatBuildInfo({ version: '', commit: '' });
    expect(text).toContain('版本未写入这次构建');
    expect(text).toContain('提交未写入这次构建');
    expect(text).not.toContain('Scendance \n');
  });

  it('只缺提交 → 版本行保留，提交行落兜底', () => {
    const text = formatBuildInfo({ version: '2.0.0', commit: '' });
    expect(text).toContain('Scendance 2.0.0');
    expect(text).toContain('提交未写入这次构建');
  });
});
