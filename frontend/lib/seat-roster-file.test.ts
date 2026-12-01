import { describe, expect, it } from 'vitest';
import { parseRosterFile, parseRosterNames, rosterEntriesToText } from './seat-roster-input';

/**
 * 名单文件入口（P4 ①）按纯函数断言：
 * - 表头不当人、引号内的逗号不当分隔、BOM 不弄脏第一行；
 * - 读不到人时必须报错，不能回一份空名单让入口以为读成功；
 * - 行号是文件里的物理行号，用户能照着行改。
 */
describe('parseRosterFile', () => {
  it('CSV 跳过表头，姓名与角色各归各位', () => {
    const result = parseRosterFile({ name: '嘉宾.csv', text: '姓名,角色\n张三,主宾\n李四,摄像\n' });
    expect(result.errors).toEqual([]);
    expect(result.entries).toEqual([
      { name: '张三', role: '主宾' },
      { name: '李四', role: '摄像' },
    ]);
  });

  it('CSV 引号内逗号与转义引号不当分隔', () => {
    const result = parseRosterFile({
      name: 'a.csv',
      text: '姓名,角色\n"王五","主持, 前排"\n"赵六","说 ""开场"" 那句"\n',
    });
    expect(result.errors).toEqual([]);
    expect(result.entries).toEqual([
      { name: '王五', role: '主持, 前排' },
      { name: '赵六', role: '说 "开场" 那句' },
    ]);
  });

  it('TSV 按制表符切，角色里的逗号原样保留', () => {
    const result = parseRosterFile({ name: '嘉宾.tsv', text: '张三\t主持, 前排\n李四\n' });
    expect(result.errors).toEqual([]);
    expect(result.entries).toEqual([
      { name: '张三', role: '主持, 前排' },
      { name: '李四', role: '' },
    ]);
  });

  it('不带扩展名且没有分隔符的文本，按每行一人读', () => {
    const result = parseRosterFile({ name: '名单', text: '张三\n李四\n' });
    expect(result.errors).toEqual([]);
    expect(result.entries.map(entry => entry.name)).toEqual(['张三', '李四']);
  });

  it('BOM 不影响第一行是姓名', () => {
    const result = parseRosterFile({ name: 'b.csv', text: '\uFEFF张三,主宾\n' });
    expect(result.errors).toEqual([]);
    expect(result.entries).toEqual([{ name: '张三', role: '主宾' }]);
  });

  it('空文件要报错，不返回一份假成功', () => {
    const result = parseRosterFile({ name: 'c.csv', text: '\n\n' });
    expect(result.entries).toEqual([]);
    expect(result.errors).toEqual(['文件里没有名单：第一列写姓名。']);
  });

  it('重名按文件里的物理行号报', () => {
    const result = parseRosterFile({ name: 'd.csv', text: '姓名,角色\r\n张三,主宾\r\n李四,摄像\r\n张三,灯光\r\n' });
    expect(result.entries.map(entry => entry.name)).toEqual(['张三', '李四']);
    expect(result.errors).toEqual(['第 4 行：张三 重复，同名嘉宾只能有一位。']);
  });

  it('回填成文本后，角色里的逗号不会再被切开', () => {
    const text = rosterEntriesToText([{ name: '王五', role: '主持, 前排' }]);
    expect(text).toBe('王五\t主持, 前排');
    expect(parseRosterNames(text).entries).toEqual([{ name: '王五', role: '主持, 前排' }]);
  });
});