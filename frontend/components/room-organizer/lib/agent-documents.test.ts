// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '@/lib/test-support-memory-storage';
import { strToU8, zipSync } from 'fflate';
import { agentDocumentContext, agentDocumentStoreNotice, agentDocumentStoreProblem, extractAgentDocument, isAgentDocument, parseDelimitedRows, readAgentDocuments, rememberAgentDocuments } from './agent-documents';

let mem: MemoryStorage;
beforeEach(() => {
  mem = new MemoryStorage();
  vi.stubGlobal('Storage', MemoryStorage);
  vi.stubGlobal('localStorage', mem);
  window.localStorage = mem;
});
afterEach(() => { mem?.clear(); vi.unstubAllGlobals(); });

const file = (name: string, bytes: Uint8Array): File => ({ name, size: bytes.byteLength,
  arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }) as File;

describe('聊天资料读取和来源', () => {
  it('保留带逗号、换行和双引号的 CSV 单元格', () => {
    expect(parseDelimitedRows('姓名,关系\r\n"张,三","三舅\n同行"\r\n"李""四",朋友'))
      .toEqual([['姓名', '关系'], ['张,三', '三舅\n同行'], ['李"四', '朋友']]);
  });
  it('真实解压 DOCX 段落，并可在后续对话检索来源', async () => {
    const bytes = zipSync({ 'word/document.xml': strToU8('<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>仪式区靠湖，保留人行路</w:t></w:r></w:p><w:p><w:r><w:t>三舅一家三人同桌</w:t></w:r></w:p></w:body></w:document>') });
    const doc = await extractAgentDocument(file('需求.docx', bytes));
    expect(doc.sections).toEqual([{ location: '第 1 段', text: '仪式区靠湖，保留人行路' }, { location: '第 2 段', text: '三舅一家三人同桌' }]);
    rememberAgentDocuments('project-a:chat-a', [doc]);
    expect(readAgentDocuments('project-a:chat-b')).toEqual([]);
    expect(JSON.stringify(agentDocumentContext(readAgentDocuments('project-a:chat-a'), '三舅怎么安排'))).toContain('三舅一家三人同桌');
  });
  it('读取具名 XLSX 工作表和单元格，不丢空列位置', async () => {
    const bytes = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="urn:relationships"><sheets><sheet name="宾客" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8('<sst><si><t>男方三舅</t></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2" t="inlineStr"><is><t>一家三人</t></is></c></row></sheetData></worksheet>'),
    });
    const doc = await extractAgentDocument(file('名单.xlsx', bytes));
    expect(doc.sections).toEqual([{ location: '宾客 · 第 2 行', text: 'A2=男方三舅 | C2=一家三人' }]);
  });
  it('凭据和链接不进入模型摘录，资料原文仍然保留', () => {
    const doc = { id: 'doc', name: '资料.txt', format: 'txt', extractedAt: 'today', warnings: [], sections: [{ location: '第 1 行', text: '参考 https://example.com 私有密钥：abc123' }] };
    const context = JSON.stringify(agentDocumentContext([doc], '参考'));
    expect(context).not.toContain('https://');
    expect(context).not.toContain('abc123');
    expect(doc.sections[0].text).toContain('abc123');
  });
  it('坏格式明确失败，不导入伪造的空资料', async () => {
    await expect(extractAgentDocument(file('名单.xlsx', strToU8('not a zip')))).rejects.toThrow();
    expect(() => parseDelimitedRows('"未闭合')).toThrow('引号未闭合');
  });
});

describe('isAgentDocument 资料扩展名白名单', () => {
  it('五类文档扩展名命中（大小写不敏感）', () => {
    for (const name of ['a.pdf', 'b.docx', 'c.xlsx', 'd.csv', 'e.TXT', 'f.PDF']) {
      expect(isAgentDocument({ name })).toBe(true);
    }
  });

  it('图片、无扩展名与近似后缀不命中', () => {
    for (const name of ['a.jpg', 'b.png', 'c', 'd.pdfx', 'e.doc']) {
      expect(isAgentDocument({ name })).toBe(false);
    }
  });
});

/**
 * 2026-12-05：原来 rememberAgentDocuments 直接覆盖写——本机资料是坏 JSON 或数组里有条目不完整时，
 * 读出来是空/少一条，下一次上传就把原内容静默换成「这次新读的资料」，用户既不知道也拿不回来。
 * 现在先原样另存备份再写，并给一句事实句；备份都写不进去就不动主键。
 */
describe('本机资料读不出来时不再静默覆盖', () => {
  const scope = 'project-a:chat-a';
  const storedKey = `scendance:agent-documents:${scope}`;
  const backupKey = `${storedKey}:unreadable-backup`;
  const doc = (id: string) => ({ id, name: `${id}.txt`, format: 'txt', extractedAt: 'today', warnings: [], sections: [{ location: '第 1 行', text: `${id} 内容` }] });

  it('坏 JSON：原串进备份键，主键只写新资料，返回值只有新资料', () => {
    mem.setItem(storedKey, '{"docs": [');
    expect(agentDocumentStoreProblem(scope)).toBe('unreadable');
    expect(readAgentDocuments(scope)).toEqual([]);
    expect(rememberAgentDocuments(scope, [doc('new')])).toEqual([doc('new')]);
    expect(mem.getItem(backupKey)).toBe('{"docs": [');
    expect(readAgentDocuments(scope)).toEqual([doc('new')]);
    expect(agentDocumentStoreNotice('unreadable')).toBe('本机原有资料读不出来，原内容已另存备份；这次只保存了新资料。');
  });

  it('不是数组：同样按读不出来处理并留备份', () => {
    mem.setItem(storedKey, '{"id":"doc"}');
    expect(agentDocumentStoreProblem(scope)).toBe('unreadable');
    rememberAgentDocuments(scope, [doc('new')]);
    expect(mem.getItem(backupKey)).toBe('{"id":"doc"}');
  });

  it('数组里有一条不完整：能读出的照常保留，原数组整体进备份', () => {
    const raw = JSON.stringify([doc('good'), { id: 'broken', name: 'broken.txt' }]);
    mem.setItem(storedKey, raw);
    expect(agentDocumentStoreProblem(scope)).toBe('invalid-entry');
    expect(readAgentDocuments(scope)).toEqual([doc('good')]);
    expect(rememberAgentDocuments(scope, [doc('new')])).toEqual([doc('good'), doc('new')]);
    expect(mem.getItem(backupKey)).toBe(raw);
    expect(agentDocumentStoreNotice('invalid-entry')).toBe('本机原有资料里有一条不完整，原内容已另存备份；这次保存的是能读出的部分加新资料。');
  });

  it('没有读不出来的情况：不写备份键，也没有提示文案', () => {
    rememberAgentDocuments(scope, [doc('first')]);
    expect(agentDocumentStoreProblem(scope)).toBeNull();
    expect(agentDocumentStoreNotice(null)).toBeNull();
    expect(mem.getItem(backupKey)).toBeNull();
    expect(rememberAgentDocuments(scope, [doc('second')])).toEqual([doc('first'), doc('second')]);
    expect(mem.getItem(backupKey)).toBeNull();
  });

  it('备份写不进去：主键一个字节都不动，并如实报错', () => {
    const raw = '{"docs": [';
    mem.setItem(storedKey, raw);
    const original = mem.setItem.bind(mem);
    vi.spyOn(mem, 'setItem').mockImplementation((name: string, value: string) => {
      if (name === backupKey) throw new Error('QuotaExceededError');
      return original(name, value);
    });
    expect(() => rememberAgentDocuments(scope, [doc('new')])).toThrow('本机存不下备份，原资料已保留，这次没有覆盖它；请释放存储空间后重试。');
    expect(mem.getItem(storedKey)).toBe(raw);
    expect(readAgentDocuments(scope)).toEqual([]);
  });

  it('条数超上限仍然抛错且不动主键（既有语义不变）', () => {
    const many = Array.from({ length: 12 }, (_, index) => doc(`d${index}`));
    mem.setItem(storedKey, JSON.stringify(many));
    expect(() => rememberAgentDocuments(scope, [doc('extra')])).toThrow('本次对话资料较多，请另开对话或拆分资料；原资料保留。');
    expect(readAgentDocuments(scope)).toHaveLength(12);
    expect(mem.getItem(backupKey)).toBeNull();
  });
});
