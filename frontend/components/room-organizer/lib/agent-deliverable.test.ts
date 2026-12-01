import { expect, it } from 'vitest';
import { requestsProposalOnly, requestsZonesOnly } from './agent-deliverable';
it.each(['先设计一版发布会', '先只做分区', '不要写入，先出方案', '预览一下'])('明确的草稿请求不直落：%s', text => { expect(requestsProposalOnly(text)).toBe(true); });
it.each(['做一场80人发布会', '摆上80把椅子', '按这个方案开工'])('普通执行请求不额外打断：%s', text => { expect(requestsProposalOnly(text)).toBe(false); });
it('分区单项与整版续作区分', () => {
  expect(requestsZonesOnly('先只做分区')).toBe(true);
  expect(requestsZonesOnly('先做分区然后摆放物料')).toBe(false);
});
