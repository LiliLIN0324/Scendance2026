// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FollowupChips } from './proposal-followup-chips';
afterEach(cleanup);
const ctx={guests:80,seats:80,short:false,banquet:false,review:false};
it('正常预览的续问位置不渲染固定示例或重复换版动作',()=>{
  const {container}=render(<FollowupChips plan={{overlapCount:0,blocked:null}} ctx={ctx}/>);
  expect(container.querySelector('.ap-followup-chips')).toBeNull();
});
it('只有实际重叠时显示对应修复动作，修好后该位置消失',()=>{
  const prefill=vi.fn();
  const view=render(<FollowupChips plan={{overlapCount:2,blocked:null}} ctx={ctx} onPrefill={prefill}/>);
  fireEvent.click(screen.getByRole('button',{name:'先把重叠的挪开'}));
  expect(prefill).toHaveBeenCalledWith('把叠在一起的物料挪开');
  view.rerender(<FollowupChips plan={{overlapCount:0,blocked:null}} ctx={ctx} onPrefill={prefill}/>);
  expect(view.container.querySelector('.ap-followup-chips')).toBeNull();
});
