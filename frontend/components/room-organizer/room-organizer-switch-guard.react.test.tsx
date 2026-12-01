// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {layoutStore} from './hooks/use-layout-store';
import {makeFloor,makeLayout} from './lib/__testfixtures__/fixtures';
import {INITIAL_LAYOUT} from './lib/initial-layout';
import {STORAGE_KEY} from './lib/constants';
import {projectSessionScope} from './lib/project-session-scope';
import {readonlyComposerDrafts,resetVolatileAssistantMemoriesForTests,seedVolatileComposerDraftForTests} from './panels/agent-panel';
import {MemoryStorage} from '../../lib/test-support-memory-storage';
import type {UsePlanAnnotationsResult} from './hooks/use-plan-annotations';
import type {ActivitySwitchGuard} from './lib/local-activity-switch-guard';

const mem=new MemoryStorage();
Object.defineProperty(globalThis,'Storage',{configurable:true,value:MemoryStorage});
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:mem});
Object.defineProperty(window,'localStorage',{configurable:true,value:mem});

vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn()}),usePathname:()=> '/',useSearchParams:()=>new URLSearchParams()}));
const captured=vi.hoisted(()=>({annotation:null as UsePlanAnnotationsResult|null,guard:null as ActivitySwitchGuard|null}));
vi.mock('./hooks/use-plan-annotations',async original=>{const actual=await original<typeof import('./hooks/use-plan-annotations')>();return {...actual,usePlanAnnotations(){const value=actual.usePlanAnnotations();captured.annotation=value;return value;}};});
vi.mock('./panels/activities-gallery-mount',async()=>{const {useLocalActivitySwitchGuard}=await import('./lib/local-activity-switch-guard');return {ActivitiesGalleryMount(){captured.guard=useLocalActivitySwitchGuard();return null;}};});
import {RoomOrganizer} from './room-organizer';

beforeEach(()=>{vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute('open');}});
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute('open','');}});
});
afterEach(()=>{cleanup();captured.annotation=null;captured.guard=null;layoutStore.setState({layout:INITIAL_LAYOUT,activeFloorIndex:0});mem.clear();resetVolatileAssistantMemoriesForTests();vi.restoreAllMocks();vi.unstubAllGlobals();});
it('exposes the real workbench draft guard to the activity gallery and refuses an unsaved zone',async()=>{
 const layout=makeLayout({id:'guard-integration',name:'本地活动',width:12,height:9,roof:{style:'none'},floors:[makeFloor({id:'f',items:[]})]});
 layoutStore.setState({layout,activeFloorIndex:0});localStorage.setItem(STORAGE_KEY,JSON.stringify(layout));render(<RoomOrganizer/>);
 await waitFor(()=>expect(captured.guard).not.toBeNull());expect(captured.annotation).not.toBeNull();
 act(()=>captured.annotation!.addZoneRects([{zoneType:'desk',label:'未应用区域',rect:{x:0,z:0,width:4,depth:3}}]));
 expect(()=>captured.guard!.capture()).toThrow('未应用的规划草稿');
 expect(captured.annotation!.getSnapshot().draft?.annotations[0]?.label).toBe('未应用区域');
 expect(layoutStore.getState().layout.id).toBe('guard-integration');
});
 it('输入框里未发送的文本不再拦切换：拦项清单里不再出现「未发送的活动对话」',async()=>{
  const layout=makeLayout({id:'guard-composer',name:'本地活动',width:12,height:9,roof:{style:'none'},floors:[makeFloor({id:'f',items:[]})]});
  layoutStore.setState({layout,activeFloorIndex:0});localStorage.setItem(STORAGE_KEY,JSON.stringify(layout));
  const scope=projectSessionScope('guard-composer');
  seedVolatileComposerDraftForTests(scope,null,'把签到区往门口挪一米');
  render(<RoomOrganizer/>);
  await waitFor(()=>expect(captured.guard).not.toBeNull());
  let thrown='';
  try{captured.guard!.capture();}catch(error){thrown=error instanceof Error?error.message:String(error);}
  // jsdom 裸渲染里持久化栈与 brief 载入各有一批环境性拦项，抛哪条都可能；
  // 但只要有人把「未发送的活动对话」重新拦回切换守卫，这里必挂——本测试钉的就是这个回归。
  expect(thrown).not.toContain('未发送的活动对话');
  // 拦截从未发生时草稿必须原样留在本活动：切走再切回，输入框要能填回这段话（还原路径由 zone-race 测试覆盖）。
  expect(readonlyComposerDrafts(scope)[0]?.text).toBe('把签到区往门口挪一米');
});
// 2026-12-01 用户指名：未保存草稿横幅不能一直铺在画布顶上——× 收起成胶囊、点开再展开，下载后自动消失。
it('未保存草稿横幅可以×收起成胶囊、再展开，下载后自动消失',async()=>{
 const a=makeLayout({id:'banner-a',name:'活动甲',width:12,height:9,roof:{style:'none'},floors:[makeFloor({id:'f',items:[]})]});
 const b=makeLayout({id:'banner-b',name:'活动乙',width:12,height:9,roof:{style:'none'},floors:[makeFloor({id:'f',items:[]})]});
 layoutStore.setState({layout:a,activeFloorIndex:0});localStorage.setItem(STORAGE_KEY,JSON.stringify(a));
 render(<RoomOrganizer/>);
 await waitFor(()=>expect(captured.guard).not.toBeNull());
 // 有改动才值得暂留：未改过的 outgoing 与存盘一致时不产生草稿。
 act(()=>{layoutStore.setState({layout:{...a,width:a.width+1},activeFloorIndex:0});});
 act(()=>{layoutStore.setState({layout:b,activeFloorIndex:0});});
 expect(screen.queryByRole('button',{name:'下载「活动甲」草稿'})).not.toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'收起未保存草稿提示'}));
 const pill=screen.getByRole('button',{name:/未保存的布局草稿 1 份/});
 expect(screen.queryByRole('button',{name:'收起未保存草稿提示'})).toBeNull();
 fireEvent.click(pill);
 expect(screen.getByRole('button',{name:'收起未保存草稿提示'})).not.toBeNull();
 Object.defineProperty(URL,'createObjectURL',{configurable:true,value:()=> 'blob:draft'});
 Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:()=>{}});
 const clicked=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
 fireEvent.click(screen.getByRole('button',{name:'下载「活动甲」草稿'}));
 await waitFor(()=>expect(screen.queryByRole('button',{name:'下载「活动甲」草稿'})).toBeNull());
 expect(clicked).toHaveBeenCalled();
});
