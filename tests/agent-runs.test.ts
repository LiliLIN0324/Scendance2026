import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {database,owner,editor,outsider,studio,session,scene,chair} from './fixtures.ts';
import {createApi} from '../supabase/functions/_shared/api.ts';
import {agentRunRequestSchema,agentRunSchema} from '../supabase/functions/_shared/agent-contract.ts';
import {agentExecutionMode} from '../supabase/functions/_shared/agent-runner.ts';
import {evaluateCandidates} from '../supabase/functions/_shared/jev.ts';
import {ApiError,canonical,sceneHash,sha256} from '../supabase/functions/_shared/domain.ts';
import {generationCapabilities} from '../supabase/functions/_shared/generation-contract.ts';
import {prepareGenerationRequest} from '../supabase/functions/_shared/generation-input.ts';
const env=(key:string)=>({DEEPSEEK_API_KEY:'fixture',TOKENDANCE_API_KEY:'fixture',HY3_RETIRED:'true',AGENT_ANNOTATION_OBSERVATION_ENABLED:'1'}[key]);
const plan=(x=2)=>({title:`布局 ${x}`,explanation:'已规划桌子，待程序应用。',commands:[{op:'add',materialId:'table',position:{x,z:3},rotation:0,color:'#ffffff'}]});
const tool=(name:string,args:unknown,id:string=crypto.randomUUID())=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const completion=(calls:ReturnType<typeof tool>[])=>new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:calls}}],usage:{total_tokens:10}}));
const scopedObjectA='40000000-0000-4000-8000-000000000001',scopedObjectB='40000000-0000-4000-8000-000000000002';
const scopedScene=()=>{const value=scene();return {...value,objects:[{...chair(),id:scopedObjectA,position:{x:2,z:2}},{...chair(),id:scopedObjectB,position:{x:8,z:8}}]};};

describe('durable bounded DeepSeek Agent',()=>{
 let f:Awaited<ReturnType<typeof database>>;
 beforeAll(async()=>{f=await database();},30000);afterAll(async()=>{await f.db.close();});
 async function input(extra:Record<string,unknown>={}) {const base=scene(),p=await f.rpc(owner,'projects.create',{studioId:studio,name:'Agent test',scene:base});const lease=await f.rpc(owner,'lease.acquire',{projectId:p.id,sessionId:session});return {projectId:p.id,...agentRunRequestSchema.parse({requestId:crypto.randomUUID(),sessionId:session,generation:lease.generation,expectedRevision:0,localRevision:0,scene:base,selectedIds:[],instruction:'直接添加桌子',executionMode:'direct',...extra})};}
 function send(api:ReturnType<typeof createApi>,i:Awaited<ReturnType<typeof input>>) {const {projectId,...body}=i;return api(new Request(`https://api.test/projects/${projectId}/agent-runs`,{method:'POST',headers:{authorization:`Bearer ${owner}`,'content-type':'application/json'},body:JSON.stringify(body)}));}
 function byRequest(api:ReturnType<typeof createApi>,i:Awaited<ReturnType<typeof input>>) {return api(new Request(`https://api.test/projects/${i.projectId}/agent-runs/by-request/${i.requestId}`,{method:'GET',headers:{authorization:`Bearer ${owner}`}}));}
 it.each(['validate_candidate','submit_candidates'])('returns reserved-area feedback through %s and accepts a repaired preview',async name=>{
  const marks={status:'ready',binding:{activityScope:'activity:fixture',activityEpoch:1,sceneRevision:0,floorId:'floor-1',annotationRevision:1},annotations:[{id:'private-mark',kind:'zone',geometry:{kind:'rect',x:-5,z:-3,width:2,depth:2},zoneType:'reserved',source:'unverified'}],notice:'标注是待核验的规划草稿；读取不代表已用于排布或完成安全检查。'};
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:marks}});let feedback='';
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_scene',{})]);
   if(fetcher.mock.calls.length===2)return completion([tool(name,name==='validate_candidate'?plan(2):{candidates:[plan(2)]})]);
   const body=JSON.parse(String(init?.body));feedback=body.messages.filter((m:{role:string})=>m.role==='tool').at(-1).content;
   return completion([tool('submit_candidates',{candidates:[plan(8)]})]);
  });
  const result=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(feedback).toContain('RESERVED_AREA_OCCUPIED');expect(feedback).toContain('annotation-1');expect(feedback).not.toContain('private-mark');
  expect(result.state).toBe('complete');expect(result.candidates).toHaveLength(1);expect(result.candidates[0]!.proposal.candidate.objects[0]!.position.x).toBe(8);
  expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).revision).toBe(0);expect(fetcher).toHaveBeenCalledTimes(3);
 });
 it.each(['ready','unavailable'] as const)('reads an explicitly supplied annotation snapshot via get_scene: %s',async status=>{
  const observation=status==='ready'?{status:'ready',binding:{activityScope:'activity:fixture',activityEpoch:1,sceneRevision:2,floorId:'floor-1',annotationRevision:3},annotations:[{id:'ann-1',kind:'zone',geometry:{kind:'rect',x:-2,z:-1,width:2,depth:1},zoneType:'checkin',source:'unverified'}],notice:'标注是待核验的规划草稿；读取不代表已用于排布或完成安全检查。'}:{status:'unavailable'};
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:observation}});
  let first='',toolResult:any;
  const fetcher=vi.fn(async(_url,init)=>{
   const body=JSON.parse(String(init?.body));
   if(fetcher.mock.calls.length===1){first=JSON.stringify(body.messages);return completion([tool('get_scene',{})]);}
   toolResult=JSON.parse(body.messages.find((message:{role:string})=>message.role==='tool').content);
   return completion([tool('submit_candidates',{candidates:[{title:'讨论草案',explanation:'标注仍需核验。',commands:[]}]})]);
  });
  const result=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(result.state).toBe('complete');expect(fetcher).toHaveBeenCalledTimes(2);
  expect(first).not.toContain('ann-1');expect(first).not.toContain('activity:fixture');
  expect(toolResult.annotationObservation.status).toBe(status);
  if(status==='ready'){
   expect(toolResult.annotationObservation).toMatchObject({sceneRevision:2,annotationRevision:3,bindingStatus:'unverified',coverage:'unknown',coordinateSystem:'scene_venue_corner_meters',annotations:[{id:'annotation-1',kind:'zone',geometry:{kind:'rect',x:4,z:4,width:2,depth:1},zoneType:'checkin',source:'unverified'}]});
   expect(JSON.stringify(toolResult)).not.toContain('activity:fixture');expect(JSON.stringify(toolResult)).not.toContain('floor-1');expect(JSON.stringify(toolResult)).not.toContain('ann-1');
  }
 });
 it('does not validate against marks before the model can observe them',async()=>{
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:{status:'unavailable'}}});let feedback='';
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_scene',{}),tool('validate_candidate',plan())]);
   feedback=JSON.parse(String(init?.body)).messages.filter((m:{role:string})=>m.role==='tool').at(-1).content;
   return completion([tool('submit_candidates',{candidates:[plan()]})]);
  });
  const result=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(feedback).toContain('ANNOTATION_READ_REQUIRED');expect(result.state).toBe('complete');
 });
 it('keeps old get_scene output unchanged when no observation was supplied',async()=>{
  const i=await input({executionMode:'preview'});let toolResult:any;
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_scene',{})]);
   const body=JSON.parse(String(init?.body));toolResult=JSON.parse(body.messages.find((message:{role:string})=>message.role==='tool').content);
   return completion([tool('submit_candidates',{candidates:[{title:'讨论草案',explanation:'待核验。',commands:[]}]})]);
  });
  const result=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(result.state).toBe('complete');expect(toolResult).not.toHaveProperty('annotationObservation');
 });
 it.each(['ready','unavailable'] as const)('requires a prior round to receive annotations before submission: %s',async status=>{
  const marks=status==='ready'?{status:'ready',binding:{activityScope:'activity:fixture',activityEpoch:1,sceneRevision:2,floorId:'floor-1',annotationRevision:3},annotations:[],notice:'标注是待核验的规划草稿；读取不代表已用于排布或完成安全检查。'}:{status:'unavailable'};
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:marks}});
  const candidate={title:'讨论草案',explanation:'供讨论。',commands:[]};let correction:any,receipt:any;
  const fetcher=vi.fn(async(_url,init)=>{
   const body=JSON.parse(String(init?.body));
   if(fetcher.mock.calls.length===1)return completion([tool('submit_candidates',{candidates:[candidate]})]);
   if(fetcher.mock.calls.length===2){correction=JSON.parse(body.messages.filter((m:{role:string})=>m.role==='tool').at(-1).content);return completion([tool('get_scene',{})]);}
   receipt=JSON.parse(body.messages.filter((m:{role:string})=>m.role==='tool').at(-1).content).annotationObservation;
   return completion([tool('submit_candidates',{candidates:[candidate]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(correction).toMatchObject({code:'ANNOTATION_READ_REQUIRED',hint:expect.stringContaining('get_scene')});expect(receipt.status).toBe(status);
  expect(run.state).toBe('complete');expect(fetcher).toHaveBeenCalledTimes(3);
  expect(run.candidates[0]?.proposal.explanation).toContain(status==='ready'?'是否遵守标注尚未独立验证':'规划草案无法核对');
  expect(run.candidates[0]?.proposal.warnings).toEqual(expect.arrayContaining([{code:'ANNOTATION_PREVIEW_ONLY',ids:[]}]));
 });
 it('does not treat reading and submitting in the same model batch as observing the result',async()=>{
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:{status:'unavailable'}}});
  const candidate={title:'讨论草案',explanation:'供讨论。',commands:[]};let errors:any[]=[];
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_scene',{}),tool('submit_candidates',{candidates:[candidate]})]);
   const body=JSON.parse(String(init?.body));errors=body.messages.filter((m:{role:string})=>m.role==='tool').map((m:{content:string})=>JSON.parse(m.content));
   return completion([tool('submit_candidates',{candidates:[candidate]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run.state).toBe('complete');expect(fetcher).toHaveBeenCalledTimes(2);
  expect(errors.some(result=>result.code==='ANNOTATION_READ_REQUIRED')).toBe(true);expect(run.candidates[0]?.proposal.explanation).toContain('规划草案无法核对');
 });
 it('permits a repeat scene read and submission when a prior round already received the snapshot',async()=>{
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:{status:'unavailable'}}});
  const candidate={title:'讨论草案',explanation:'供讨论。',commands:[]};
  const fetcher=vi.fn(async()=>fetcher.mock.calls.length===1?completion([tool('get_scene',{})]):completion([tool('get_scene',{}),tool('submit_candidates',{candidates:[candidate]})]));
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run.state).toBe('complete');expect(fetcher).toHaveBeenCalledTimes(2);
 });
 it('does not reinterpret an earlier rejected tool call ID after reading',async()=>{
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:{status:'unavailable'}}});
  const candidate={title:'讨论草案',explanation:'供讨论。',commands:[]};let replay:any;
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('submit_candidates',{candidates:[candidate]},'repeated-id')]);
   if(fetcher.mock.calls.length===2)return completion([tool('get_scene',{})]);
   if(fetcher.mock.calls.length===3)return completion([tool('submit_candidates',{candidates:[candidate]},'repeated-id')]);
   const body=JSON.parse(String(init?.body));replay=JSON.parse(body.messages.filter((m:{role:string})=>m.role==='tool').at(-1).content);
   return completion([tool('submit_candidates',{candidates:[candidate]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(replay.code).toBe('ANNOTATION_READ_REQUIRED');expect(run.state).toBe('complete');expect(fetcher).toHaveBeenCalledTimes(4);
 });
 it('uses the bounded budget and never publishes when the model repeatedly refuses to read',async()=>{
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:{status:'unavailable'}}});
  const sent:any[]=[];const fetcher=vi.fn(async(_url,init)=>{sent.push(JSON.parse(String(init?.body)));return completion([tool('submit_candidates',{candidates:[{title:'讨论草案',explanation:'供讨论。',commands:[]}]})]);});
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run.state).toBe('failed');expect(run.errorCode).toBe('ANNOTATION_READ_REQUIRED');expect(run.candidates).toEqual([]);expect(fetcher.mock.calls.length).toBeLessThanOrEqual(6);
  expect(sent.at(-1).tools.some((entry:any)=>entry.function.name==='get_scene')).toBe(true);
  expect(JSON.stringify(sent.at(-1).messages)).not.toContain('本轮请只调用 submit_candidates');
 });
 it.each(['outside','empty','polygon'] as const)('reports limited annotation observation honestly: %s',async kind=>{
  const base=scene();if(kind==='polygon'){base.venue.shape='polygon';base.venue.polygon=[{x:0,z:0},{x:12,z:0},{x:12,z:10},{x:0,z:10}];}
  const marks={status:'ready',binding:{activityScope:'activity:private',activityEpoch:1,sceneRevision:2,floorId:'private-floor',annotationRevision:3},annotations:kind==='empty'?[]:[{id:'PRIVATE_ANNOTATION',kind:'zone',geometry:{kind:'rect',x:kind==='outside'?5:-2,z:0,width:2,depth:1},zoneType:'reserved',source:'unverified'}],notice:'标注是待核验的规划草稿；读取不代表已用于排布或完成安全检查。'};
  const i=await input({scene:base,executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:marks}});let observed:any;
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_scene',{})]);
   const body=JSON.parse(String(init?.body));observed=JSON.parse(body.messages.find((message:{role:string})=>message.role==='tool').content).annotationObservation;
   return completion([tool('submit_candidates',{candidates:[{title:'讨论草案',explanation:'需核对。',commands:[]}]})]);
  });
  const result=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(result.state).toBe('complete');
  expect(observed.status).toBe(kind==='empty'?'ready':'unavailable');expect(observed.bindingStatus).toBe('unverified');expect(observed.coverage).toBe('unknown');
  expect(observed.notice).toContain('无门');expect(JSON.stringify(observed)).not.toContain('PRIVATE_ANNOTATION');expect(JSON.stringify(observed)).not.toContain('private-floor');
 });
 it('converts route and door coordinates to the scene origin without exposing local IDs',async()=>{
  const marks={status:'ready',binding:{activityScope:'activity:private',activityEpoch:1,sceneRevision:2,floorId:'private-floor',annotationRevision:3},annotations:[
   {id:'private_route',kind:'route',geometry:{kind:'polyline',points:[{x:-6,z:-5},{x:6,z:5}]},source:'unverified'},
   {id:'private_door',kind:'door',geometry:{kind:'door',wall:'south',position:-2},positionStatus:'inferred',widthStatus:'unknown',directionStatus:'unknown'},
  ],notice:'标注是待核验的规划草稿；读取不代表已用于排布或完成安全检查。'};
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:marks}});let observed:any;
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_scene',{})]);
   const body=JSON.parse(String(init?.body));observed=JSON.parse(body.messages.find((message:{role:string})=>message.role==='tool').content).annotationObservation;
   return completion([tool('submit_candidates',{candidates:[{title:'讨论草案',explanation:'需核对。',commands:[]}]})]);
  });
  const result=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(result.state).toBe('complete');
  expect(observed.annotations).toEqual([{id:'annotation-1',kind:'route',geometry:{kind:'polyline',points:[{x:0,z:0},{x:12,z:10}]},source:'unverified'},{id:'annotation-2',kind:'door',geometry:{kind:'door',wall:'south',position:4},positionStatus:'inferred',widthStatus:'unknown',directionStatus:'unknown'}]);
  expect(JSON.stringify(observed)).not.toContain('private_');
 });
 it('converts measure endpoints and both exact limits of each wall',async()=>{
  const walls=(['north','south','east','west'] as const).flatMap(wall=>{
   const half=wall==='north'||wall==='south'?6:5;
   return [-half,half].map((position,index)=>({id:`${wall}-${index}`,kind:'door',geometry:{kind:'door',wall,position},positionStatus:'unverified',widthStatus:'unknown',directionStatus:'unknown'}));
  });
  const marks={status:'ready',binding:{activityScope:'activity:fixture',activityEpoch:1,sceneRevision:2,floorId:'floor-1',annotationRevision:3},annotations:[{id:'measure',kind:'measure',geometry:{kind:'measure',from:{x:-6,z:-5},to:{x:6,z:5}},source:'unverified'},...walls],notice:'标注是待核验的规划草稿；读取不代表已用于排布或完成安全检查。'};
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:marks}});let observed:any;
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_scene',{})]);
   const body=JSON.parse(String(init?.body));observed=JSON.parse(body.messages.find((message:{role:string})=>message.role==='tool').content).annotationObservation;
   return completion([tool('submit_candidates',{candidates:[{title:'讨论草案',explanation:'需核对。',commands:[]}]})]);
  });
  const result=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(result.state).toBe('complete');
  expect(observed.annotations[0].geometry).toEqual({kind:'measure',from:{x:0,z:0},to:{x:12,z:10}});
  expect(observed.annotations.slice(1).map((item:any)=>item.geometry)).toEqual([
   {kind:'door',wall:'north',position:0},{kind:'door',wall:'north',position:12},
   {kind:'door',wall:'south',position:0},{kind:'door',wall:'south',position:12},
   {kind:'door',wall:'east',position:0},{kind:'door',wall:'east',position:10},
   {kind:'door',wall:'west',position:0},{kind:'door',wall:'west',position:10},
  ]);
 });
 it.each([
  ['route before left',{kind:'route',geometry:{kind:'polyline',points:[{x:-6.01,z:0},{x:0,z:0}]},source:'unverified'}],
  ['route after right',{kind:'route',geometry:{kind:'polyline',points:[{x:0,z:0},{x:6.01,z:0}]},source:'unverified'}],
  ['measure before near',{kind:'measure',geometry:{kind:'measure',from:{x:0,z:-5.01},to:{x:0,z:0}},source:'unverified'}],
  ['measure after far',{kind:'measure',geometry:{kind:'measure',from:{x:0,z:0},to:{x:0,z:5.01}},source:'unverified'}],
  ...(['north','south'] as const).flatMap(wall=>[-6.01,6.01].map(position=>[`${wall} ${position}`,{kind:'door',geometry:{kind:'door',wall,position},positionStatus:'unverified',widthStatus:'unknown',directionStatus:'unknown'}] as const)),
  ...(['east','west'] as const).flatMap(wall=>[-5.01,5.01].map(position=>[`${wall} ${position}`,{kind:'door',geometry:{kind:'door',wall,position},positionStatus:'unverified',widthStatus:'unknown',directionStatus:'unknown'}] as const)),
 ] as Array<readonly [string,Record<string,unknown>]>)('rejects a mark beyond a digital venue boundary: %s',async(_name,item)=>{
  const marks={status:'ready',binding:{activityScope:'activity:fixture',activityEpoch:1,sceneRevision:2,floorId:'floor-1',annotationRevision:3},annotations:[{id:'ann-1',...item}],notice:'标注是待核验的规划草稿；读取不代表已用于排布或完成安全检查。'};
  const i=await input({executionMode:'preview',context:{brief:'',acceptedDecisions:[],recentMessages:[],annotationObservation:marks}});let observed:any;
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_scene',{})]);
   const body=JSON.parse(String(init?.body));observed=JSON.parse(body.messages.find((message:{role:string})=>message.role==='tool').content).annotationObservation;
   return completion([tool('submit_candidates',{candidates:[{title:'讨论草案',explanation:'需核对。',commands:[]}]})]);
  });
  const result=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(result.state).toBe('complete');expect(observed).toMatchObject({status:'unavailable',bindingStatus:'unverified',coverage:'unknown'});
 });
 it.each([
  {label:'default DeepSeek',settings:{DEEPSEEK_API_KEY:'fixture'},expected:'deepseek'},
  {label:'custom compatible',settings:{AGENT_CHAT_BASE_URL:'https://example.test/v1',AGENT_CHAT_KEY:'private-fixture-value',AGENT_CHAT_MODEL:'fixture-model'},expected:'custom'},
  {label:'MiniMax',settings:{AGENT_CHAT_PROFILE:'minimax',MINIMAX_AGENT_TOOLS_ENABLED:'1',AGENT_CHAT_BASE_URL:'https://example.test/v1',AGENT_CHAT_KEY:'private-fixture-value',AGENT_CHAT_MODEL:'fixture-model'},expected:'minimax'},
 ])('attributes $label usage without recording credentials',async({settings,expected})=>{
  const i=await input({executionMode:'preview'}),fetcher=vi.fn(async()=>new Response(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[tool('submit_candidates',{candidates:[plan()]})]}}],usage:{total_tokens:10}})));
  const api=createApi(f.backend,key=>(settings as Record<string,string|undefined>)[key],fetcher),res=await send(api,i);
  expect(res.status).toBe(202);const run=agentRunSchema.parse(await res.json());expect(run.state).toBe('complete');
  const rows=await f.db.query<{usage:unknown}>('select usage from scene_private.agent_runs where id=$1',[run.id]);
  const usage=rows.rows[0]!.usage;expect(Array.isArray(usage)).toBe(true);
  expect(usage).toEqual(expect.arrayContaining([expect.objectContaining({provider:expected})]));
  expect(JSON.stringify(usage)).not.toContain('private-fixture-value');
 });
 it.each([
  {label:'missing provider credentials',settings:{}},
  {label:'incomplete custom configuration',settings:{AGENT_CHAT_BASE_URL:'https://example.test/v1',AGENT_CHAT_MODEL:'fixture-model'}},
 ])('does not create a run or call a model with $label',async({settings})=>{
  const i=await input({executionMode:'preview'}),fetcher=vi.fn(async()=>completion([tool('submit_candidates',{candidates:[plan()]})]));
  const api=createApi(f.backend,key=>(settings as Record<string,string|undefined>)[key],fetcher),res=await send(api,i);
  expect(res.status).toBe(503);expect(fetcher).not.toHaveBeenCalled();
  const rows=await f.db.query<{count:number}>('select count(*)::int as count from scene_private.agent_runs where project_id=$1',[i.projectId]);
  expect(rows.rows[0]!.count).toBe(0);
 });
 it('runs read tool then submit, stores original draft, replays without calling again, applies one undo group',async()=>{
  const i=await input(),fetcher=vi.fn(async()=>fetcher.mock.calls.length===1?completion([tool('get_scene',{})]):completion([tool('submit_candidates',{candidates:[plan()]})]));
  const api=createApi(f.backend,env,fetcher),res=await send(api,i);expect(res.status).toBe(202);const run=agentRunSchema.parse(await res.json());expect(run).toMatchObject({state:'complete',callCount:2,executionMode:'direct'});expect(run.candidates).toHaveLength(1);
  const replay=await send(api,i);expect(replay.status).toBe(200);expect((await replay.json()).id).toBe(run.id);expect(fetcher).toHaveBeenCalledTimes(2);
  const p=run.candidates[0].proposal;expect(p.base_scene).toEqual(i.scene);
  const applied=await f.rpc(owner,'proposals.apply',{...i,proposalId:p.id,baseHash:await sceneHash(i.scene)});expect(applied.scene.objects).toHaveLength(1);expect(applied.previousScene).toEqual(i.scene);expect(applied.undoGroup).toBe(p.id);
 });
 it.each([
  {colors:['#ff0000','#0000ff'],groups:2},
  {colors:['#ff0000','#ff0000'],groups:1},
 ])('reports draft BOM colors without merging different specifications: $colors',async({colors,groups})=>{
  const draft={...scene(),objects:colors.map((color,index)=>({...chair(),color,position:{x:2+index*3,z:2}}))};
  const i=await input({scene:draft,instruction:'仅统计当前草稿物料，不修改场景',executionMode:'preview'});
  const cloudBefore=(await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene;
  let bom:{items:{color:string;quantity:number;size:unknown}[];pricing:string}={items:[],pricing:''};
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_bom',{})]);
   const receipt=JSON.parse(String(init?.body)).messages.find((message:{role:string})=>message.role==='tool');
   bom=JSON.parse(receipt.content);
   return completion([tool('submit_candidates',{candidates:[{title:'物料统计',explanation:'按草稿统计，价格和库存待核实。',commands:[]}]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run).toMatchObject({state:'complete',callCount:2,executionMode:'preview'});
  expect(bom.items).toHaveLength(groups);
  expect(bom.items.map(({color,quantity})=>({color,quantity}))).toEqual(groups===1
   ?[{color:colors[0],quantity:2}]:colors.map(color=>({color,quantity:1})));
  expect(bom.items.every(item=>canonical(item.size)===canonical(draft.objects[0].size))).toBe(true);
  expect(bom.pricing).toMatch(/未提供.*价格.*库存/);
  expect(run.candidates[0].proposal.base_scene).toEqual(draft);
  expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(cloudBefore);
 });
 it('holds 3 independent candidates for JEV and never direct-applies them',async()=>{
  const i=await input({jevEnabled:true}),fetcher=vi.fn(async(url)=>String(url).includes('systemone')?new Response(JSON.stringify({answers:{recommended_plan:{type:'choice',choice:'B',probabilities:{A:0.2,B:0.6,C:0.1,NONE:0.1},confidence:0.7}}})):completion([tool('submit_candidates',{candidates:[plan(2),plan(5),plan(8)]})]));
  const res=await send(createApi(f.backend,env,fetcher),i),run=agentRunSchema.parse(await res.json());expect(run.executionMode).toBe('preview');expect(run.candidates).toHaveLength(3);expect(run.evaluation?.choice).toBe('B');expect(run.candidates.every(c=>c.proposal.base_hash===run.candidates[0].proposal.base_hash)).toBe(true);expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene.objects).toHaveLength(0);
 });
 it.each([false,true])('requires submission on turn 6 after reading and validating, JEV=%s',async(jevEnabled)=>{
  const i=await input({jevEnabled}),candidates=jevEnabled?[plan(2),plan(5),plan(8)]:[plan()];
  const requests:{tool_choice:unknown;thinking:unknown}[]=[];
  const fetcher=vi.fn(async(url,init)=>{
   if(String(url).includes('systemone'))return new Response(JSON.stringify({answers:{recommended_plan:{type:'choice',choice:'B',probabilities:{A:0.2,B:0.6,C:0.1,NONE:0.1},confidence:0.7}}}));
   const request=JSON.parse(String(init?.body));requests.push(request);
   if(requests.length<=4)return completion([tool(requests.length%2?'get_scene':'get_bom',{})]);
   if(requests.length===6&&request.tool_choice?.function?.name==='submit_candidates')return completion([tool('submit_candidates',{candidates})]);
   return completion(candidates.map(candidate=>tool('validate_candidate',candidate)));
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run).toMatchObject({state:'complete',callCount:6,executionMode:jevEnabled?'preview':'direct'});
  expect(requests).toHaveLength(6);expect(requests.slice(0,5).every(request=>request.tool_choice==='auto')).toBe(true);
  expect(requests[5]).toMatchObject({tool_choice:{type:'function',function:{name:'submit_candidates'}},thinking:{type:'disabled'}});
  expect(run.candidates).toHaveLength(candidates.length);expect(run.evaluation?.choice??null).toBe(jevEnabled?'B':null);
  expect(run.candidates.every(candidate=>canonical(candidate.proposal.base_scene)===canonical(i.scene))).toBe(true);
  expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(i.scene);
 });
 it('preserves valid partial candidates when the repair call fails',async()=>{
  const i=await input({jevEnabled:true});let n=0;
  const fetcher=vi.fn(async()=>++n===1?completion([tool('submit_candidates',{candidates:[plan(2),plan(5),{bad:true}]})]):new Response('{}',{status:503}));
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run.state).toBe('complete');expect(run.candidates).toHaveLength(2);expect(run.evaluation?.status).toBe('partial');expect(run.evaluation?.probabilities).toBeUndefined();
 });
 it('does not erase valid candidates if repair produces only invalid candidates',async()=>{
  const i=await input({jevEnabled:true});let n=0;const fetcher=vi.fn(async()=>completion([tool('submit_candidates',{candidates:++n===1?[plan(2),plan(5),{}]:[{}]})]));
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run.candidates).toHaveLength(2);expect(run.evaluation?.status).toBe('partial');
 });
 it('keeps only one candidate with JEV off even when model submits three',async()=>{
  // 默认只要一版：收下第一份就够，不再为「补齐三份」多跑一轮模型。
  const i=await input();const fetcher=vi.fn(async()=>completion([tool('submit_candidates',{candidates:[plan(2),plan(5),plan(8)]})]));
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run.candidates).toHaveLength(1);expect(run.evaluation).toBeNull();expect(fetcher).toHaveBeenCalledOnce();
 });
 it('supports a server feature flag back to the prior proposal flow without re-enabling HY3',async()=>{
   const i=await input({jevEnabled:true});const fetcher=vi.fn(async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({explanation:'兼容方案',commands:plan().commands})}}],usage:{total_tokens:10}})));
   const run=agentRunSchema.parse(await (await send(createApi(f.backend,key=>key==='DEEPSEEK_AGENT_MODE'?'legacy':env(key),fetcher),i)).json());expect(run.state).toBe('complete');expect(run.executionMode).toBe('preview');expect(run.candidates).toHaveLength(1);expect(run.evaluation?.status).toBe('partial');expect(fetcher).toHaveBeenCalledOnce();
  });
 it('attributes a custom provider in legacy preview without recording its endpoint or credential',async()=>{
  const i=await input(),settings:Record<string,string>={DEEPSEEK_AGENT_MODE:'legacy',AGENT_CHAT_BASE_URL:'https://example.test/v1',AGENT_CHAT_KEY:'private-fixture-value',AGENT_CHAT_MODEL:'fixture-model'};
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({explanation:'仅供预览',commands:plan().commands})}}],usage:{total_tokens:10}})));
  const res=await send(createApi(f.backend,key=>settings[key],fetcher),i);expect(res.status).toBe(202);
  const run=agentRunSchema.parse(await res.json());expect(run.state).toBe('complete');
  const rows=await f.db.query<{usage:unknown}>('select usage from scene_private.agent_runs where id=$1',[run.id]);
  const usage=rows.rows[0]!.usage;expect(usage).toEqual(expect.arrayContaining([expect.objectContaining({provider:'custom',mode:'legacy'})]));
  expect(JSON.stringify(usage)).not.toContain('private-fixture-value');expect(JSON.stringify(usage)).not.toContain('example.test');
 });
  it('legacy handler rejects a command for an unselected existing object without writing, and replays the terminal result',async()=>{
   const i=await input({scene:scopedScene(),selectedIds:[scopedObjectA],instruction:'只移动选中的椅子',executionMode:'direct'});
   const payload={explanation:'移动未选中的物件',commands:[{op:'move',id:scopedObjectB,position:{x:7,z:7}}],modelSuggestions:[],materialSuggestions:[]};
   const bodies:{messages:{role:string;content:string}[]}[]=[],response=()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(payload)}}],usage:{total_tokens:10}}));
   const fetcher=vi.fn(async(_url:unknown,init?:RequestInit)=>{bodies.push(JSON.parse(init?.body as string));return response();});
   const api=createApi(f.backend,key=>key==='DEEPSEEK_AGENT_MODE'?'legacy':env(key),fetcher),before=(await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene;
   const run=agentRunSchema.parse(await (await send(api,i)).json());
   expect(run).toMatchObject({state:'failed',candidates:[],errorCode:'AI_INVALID_PROPOSAL',executionMode:'preview'});
   expect(fetcher).toHaveBeenCalledTimes(2);expect(JSON.parse(bodies[1].messages.at(-1)!.content).repair).toMatchObject({code:'INVALID_SELECTION'});expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(before);
   const proposals=await f.db.query<{count:number}>('select count(*)::integer as count from scene_private.agent_proposals where run_id=$1',[run.id]);expect(proposals.rows[0].count).toBe(0);
   const replay=agentRunSchema.parse(await (await send(api,i)).json()),recovered=agentRunSchema.parse(await (await byRequest(api,i)).json());
   expect(replay).toEqual(run);expect(recovered).toEqual(run);expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('ordinary handler repairs an unselected-object rejection once, then moves only the selected object',async()=>{
   const i=await input({scene:scopedScene(),selectedIds:[scopedObjectA],instruction:'只移动选中的椅子',executionMode:'preview'});
   const cloudBefore=(await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene;
   const invalid={title:'越选修复前',explanation:'先误选了未选中物件',commands:[{op:'move',id:scopedObjectB,position:{x:7,z:7}}]};
   const valid={title:'选中物件已修复',explanation:'只移动选中的物件',commands:[{op:'move',id:scopedObjectA,position:{x:4,z:4}}]};
   const fetcher=vi.fn(async()=>fetcher.mock.calls.length===1?completion([tool('submit_candidates',{candidates:[invalid]})]):completion([tool('submit_candidates',{candidates:[valid]})]));
   const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
   expect(run).toMatchObject({state:'complete',callCount:2});expect(run.candidates).toHaveLength(1);expect(fetcher).toHaveBeenCalledTimes(2);
   const objects=run.candidates[0].proposal.candidate.objects;
   expect(objects.find(object=>object.id===scopedObjectA)?.position).toEqual({x:4,z:4});
   expect(objects.find(object=>object.id===scopedObjectB)?.position).toEqual({x:8,z:8});
   expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(cloudBefore);
  });
 it('stops after 6 calls and replays a terminal failed request without rerunning',async()=>{
  const i=await input(),fetcher=vi.fn(async()=>completion([tool('get_scene',{})]));const api=createApi(f.backend,env,fetcher);
  const run=agentRunSchema.parse(await (await send(api,i)).json());expect(run).toMatchObject({state:'failed',callCount:6,errorCode:'AGENT_NO_VALID_CANDIDATE',candidates:[]});await send(api,i);expect(fetcher).toHaveBeenCalledTimes(6);
 });
 it('retains a checked scene at the round limit without treating raw commands as a scene',async()=>{
  const i=await input(),fetcher=vi.fn(async()=>completion([tool('validate_candidate',plan())]));const api=createApi(f.backend,env,fetcher);
  const run=agentRunSchema.parse(await (await send(api,i)).json());
  expect(run).toMatchObject({state:'complete',callCount:6});expect(run.errorCode).toBeUndefined();
  expect(run.candidates).toHaveLength(1);
  expect(run.candidates[0].proposal.candidate.objects).toHaveLength(1);
  expect(run.message).toContain('其余需求尚未完成');
  expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene.objects).toHaveLength(0);
  const replay=agentRunSchema.parse(await (await send(api,i)).json());expect(replay).toEqual(run);expect(fetcher).toHaveBeenCalledTimes(6);
 });
 it('cancellation during model call prevents tool effects and further calls',async()=>{
  const i=await input();const fetcher=vi.fn(async()=>{const run=await f.backend.agent!(owner,'by_request',{projectId:i.projectId,requestId:i.requestId});await f.backend.agent!(owner,'cancel',{projectId:i.projectId,id:run.id});return completion([tool('create_parametric_model',{parameters:{family:'table',width:1,depth:1,height:1}}),tool('submit_candidates',{candidates:[plan()]})]);});
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run.state).toBe('cancelled');expect(run.candidates).toEqual([]);expect(fetcher).toHaveBeenCalledOnce();
 });
 it('rejects duplicated model tool IDs before creating any asset or applying a scene',async()=>{
  const i=await input();
  const before=await f.db.query<{count:number}>('select count(*)::integer as count from scene_private.assets');
  const create=tool('create_parametric_model',{parameters:{family:'table',width:1,depth:1,height:1}});
  const duplicate={...tool('create_parametric_model',{parameters:{family:'table',width:2,depth:1,height:1}}),id:create.id};
  const fetcher=vi.fn(async()=>completion([create,duplicate,tool('submit_candidates',{candidates:[plan()]})]));
  const api=createApi(f.backend,env,fetcher);
  const run=agentRunSchema.parse(await (await send(api,i)).json());
  expect(run).toMatchObject({state:'failed',errorCode:'AGENT_INVALID_MODEL_RESPONSE',candidates:[]});
  expect((await f.db.query<{count:number}>('select count(*)::integer as count from scene_private.assets')).rows[0].count).toBe(before.rows[0].count);
  expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(i.scene);
  await send(api,i);expect(fetcher).toHaveBeenCalledOnce();
 });
 it('rejects an empty tool ID without executing even a valid candidate submission',async()=>{
  const i=await input(),submit={...tool('submit_candidates',{candidates:[plan()]}),id:'   '};
  const fetcher=vi.fn(async()=>completion([submit]));
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run).toMatchObject({state:'failed',errorCode:'AGENT_INVALID_MODEL_RESPONSE',candidates:[]});
  expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(i.scene);
  expect(fetcher).toHaveBeenCalledOnce();
 });
 it('replays a tool across rounds with normalized parameters without creating another asset',async()=>{
  const i=await input(),before=(await f.rpc(owner,'assets.list')).length,id='model/create/1';
  const create=tool('create_parametric_model',{parameters:{family:'table',width:1,depth:1,height:1}},id);
  let receipts:{content:string}[]=[];
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([create]);
   if(fetcher.mock.calls.length===2)return completion([tool('create_parametric_model',{parameters:{height:1,depth:1,width:1,family:'table',color:'#cbb68e',variant:'rectangle',topThickness:0.04,legs:'four',legThickness:0.05}},id)]);
   receipts=JSON.parse(String(init?.body)).messages.filter((m:{role:string;tool_call_id:string})=>m.role==='tool'&&m.tool_call_id===id);
   const resourceId=JSON.parse(receipts[0].content).items[0][0];
   return completion([tool('submit_candidates',{candidates:[{title:'单件桌子',explanation:'待应用',commands:[{op:'add_resource',resourceId,position:{x:3,z:3},rotation:0}]}]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run).toMatchObject({state:'complete',callCount:3});expect(run.candidates[0].proposal.candidate.objects).toHaveLength(1);
  expect((await f.rpc(owner,'assets.list')).length).toBe(before+1);
  expect(receipts).toHaveLength(2);expect(receipts[1].content).toBe(receipts[0].content);
  expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(i.scene);
 });
 it.each(['parameters','tool'])('rejects a reused tool ID with changed %s while retaining its original receipt',async change=>{
  const i=await input(),before=(await f.rpc(owner,'assets.list')).length,id='model/conflict/1';
  const create=tool('create_parametric_model',{parameters:{family:'table',width:1,depth:1,height:1}},id);
  const changed=change==='parameters'?tool('create_parametric_model',{parameters:{family:'table',width:2,depth:1,height:1}},id):tool('get_scene',{},id);
  let receipts:{content:string}[]=[];
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([create]);
   if(fetcher.mock.calls.length===2)return completion([changed]);
   if(fetcher.mock.calls.length===3)return completion([create]);
   receipts=JSON.parse(String(init?.body)).messages.filter((m:{role:string;tool_call_id:string})=>m.role==='tool'&&m.tool_call_id===id);
   return completion([tool('submit_candidates',{candidates:[plan()]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run).toMatchObject({state:'complete',callCount:4});expect((await f.rpc(owner,'assets.list')).length).toBe(before+1);
  expect(receipts).toHaveLength(3);expect(JSON.parse(receipts[1].content)).toMatchObject({code:'AGENT_TOOL_CALL_CONFLICT'});
  expect(receipts[2].content).toBe(receipts[0].content);
 });
 it('lets the model correct schema-invalid arguments under the same tool ID before any execution',async()=>{
  const i=await input(),before=(await f.rpc(owner,'assets.list')).length,id='model/repair/1';
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('create_parametric_model',{parameters:{family:'table',width:0,depth:1,height:1}},id)]);
   if(fetcher.mock.calls.length===2)return completion([tool('create_parametric_model',{parameters:{family:'table',width:1,depth:1,height:1}},id)]);
   const receipts=JSON.parse(String(init?.body)).messages.filter((m:{role:string;tool_call_id:string})=>m.role==='tool'&&m.tool_call_id===id);
   expect(JSON.parse(receipts[0].content).code).toBe('INVALID_TOOL_INPUT');expect(JSON.parse(receipts[1].content).items).toHaveLength(1);
   return completion([tool('submit_candidates',{candidates:[plan()]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run).toMatchObject({state:'complete',callCount:3});expect((await f.rpc(owner,'assets.list')).length).toBe(before+1);
 });
 it('replays a partial submission without writing another checkpoint or consuming the remaining repair',async()=>{
  const i=await input({jevEnabled:true}),id='submission/1',submit=tool('submit_candidates',{candidates:[plan(2),plan(5),{}]},id);
  const agentRpc=vi.fn(f.backend.agent!);let modelCalls=0,receipts:{content:string}[]=[];
  const fetcher=vi.fn(async(url,init)=>{
   if(String(url).includes('systemone'))return new Response(JSON.stringify({answers:{recommended_plan:{type:'choice',choice:'B',probabilities:{A:0.2,B:0.6,C:0.1,NONE:0.1},confidence:0.7}}}));
   if(++modelCalls<=2)return completion([submit]);
   receipts=JSON.parse(String(init?.body)).messages.filter((m:{role:string;tool_call_id:string})=>m.role==='tool'&&m.tool_call_id===id);
   return completion([tool('submit_candidates',{candidates:[plan(2),plan(5),plan(8)]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi({...f.backend,agent:agentRpc},env,fetcher),i)).json());
  expect(run).toMatchObject({state:'complete',callCount:3});expect(run.candidates).toHaveLength(3);expect(run.evaluation?.choice).toBe('B');
  expect(agentRpc.mock.calls.filter(([,action])=>action==='checkpoint')).toHaveLength(2);
  expect(receipts).toHaveLength(2);expect(receipts[1].content).toBe(receipts[0].content);
 });
  it.each(['before-commit','after-commit'])('retains only a checkpoint-safe result when its response fails %s',async failure=>{
   const i=await input(),submit=tool('submit_candidates',{candidates:[plan()]},'submission/unknown');let checkpointCalls=0;
   const agentRpc=vi.fn(async(actor,action,data)=>{
    if(action==='checkpoint'&&++checkpointCalls===1){
     if(failure==='after-commit')await f.backend.agent!(actor,action,data);
    throw new ApiError('DATABASE_ERROR',500);
   }
    return f.backend.agent!(actor,action,data);
   });
   const fetcher=vi.fn(async()=>completion([submit])),api=createApi({...f.backend,agent:agentRpc},env,fetcher);
   const run=agentRunSchema.parse(await (await send(api,i)).json());
   expect(run).toMatchObject({state:failure==='before-commit'?'failed':'complete',errorCode:'DATABASE_ERROR',callCount:1});
   expect(run.candidates).toHaveLength(failure==='before-commit'?0:1);expect(run.progress).toContain('中断');
   expect(checkpointCalls).toBe(1);expect(agentRpc.mock.calls.some(([,action])=>action==='finish')).toBe(false);
   expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(i.scene);
   expect(fetcher).toHaveBeenCalledOnce();
   const recovered=agentRunSchema.parse(await (await byRequest(api,i)).json());
   expect(recovered).toEqual(run);expect(fetcher).toHaveBeenCalledOnce();
   const replay=agentRunSchema.parse(await (await send(api,i)).json());
   expect(replay).toEqual(run);expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each(['before-commit','after-commit'])('does not execute a trailing side-effect tool after a failed checkpoint %s',async failure=>{
   const i=await input(),before=(await f.rpc(owner,'assets.list')).length;
   const submit=tool('submit_candidates',{candidates:[plan()]},'submission/trailing'),create=tool('create_parametric_model',{parameters:{family:'table',width:1,depth:1,height:1}},'model/trailing/1');let checkpointCalls=0;
   const agentRpc=vi.fn(async(actor,action,data)=>{
    if(action==='checkpoint'&&++checkpointCalls===1){
     if(failure==='after-commit')await f.backend.agent!(actor,action,data);
     throw new ApiError('DATABASE_ERROR',500);
    }
    return f.backend.agent!(actor,action,data);
   });
   const fetcher=vi.fn(async()=>completion([submit,create])),api=createApi({...f.backend,agent:agentRpc},env,fetcher);
   const run=agentRunSchema.parse(await (await send(api,i)).json());
   expect(run).toMatchObject({state:failure==='before-commit'?'failed':'complete',errorCode:'DATABASE_ERROR',callCount:1});
   expect(run.candidates).toHaveLength(failure==='before-commit'?0:1);expect(checkpointCalls).toBe(1);
   expect(fetcher).toHaveBeenCalledOnce();expect(agentRpc.mock.calls.some(([,action])=>action==='finish')).toBe(false);
   expect((await f.rpc(owner,'assets.list')).length).toBe(before);
  });
 it('does not repeat a tool whose asset was committed before its response was lost',async()=>{
  const i=await input(),before=(await f.rpc(owner,'assets.list')).length,id='model/unknown/1';
  const sceneRpc=vi.fn(async(actor,action,data)=>{const result=await f.backend.scene(actor,action,data);if(action==='parametric.complete')throw new Error('fixture response lost');return result;});
  const create=tool('create_parametric_model',{parameters:{family:'table',width:1,depth:1,height:1}},id);
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length<=2)return completion([create]);
   const receipts=JSON.parse(String(init?.body)).messages.filter((m:{role:string;tool_call_id:string})=>m.role==='tool'&&m.tool_call_id===id);
   expect(receipts).toHaveLength(2);expect(receipts.every((m:{content:string})=>JSON.parse(m.content).code==='AGENT_TOOL_FAILED')).toBe(true);
   return completion([tool('submit_candidates',{candidates:[plan()]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi({...f.backend,scene:sceneRpc},env,fetcher),i)).json());
  expect(run).toMatchObject({state:'complete',callCount:3});expect(sceneRpc.mock.calls.filter(([,action])=>action==='parametric.complete')).toHaveLength(1);
  expect((await f.rpc(owner,'assets.list')).length).toBe(before+1);
 });
 it.each(['cancel','lease'])('checks %s before serving a previously executed tool receipt',async guard=>{
  const i=await input(),before=(await f.rpc(owner,'assets.list')).length;
  const create=tool('create_parametric_model',{parameters:{family:'table',width:1,depth:1,height:1}},'model/guard/1');
  const fetcher=vi.fn(async()=>{
   if(fetcher.mock.calls.length===2){
    if(guard==='cancel'){const run=await f.backend.agent!(owner,'by_request',{projectId:i.projectId,requestId:i.requestId});await f.backend.agent!(owner,'cancel',{projectId:i.projectId,id:run.id});}
    else await f.rpc(owner,'lease.release',i);
   }
   return completion([create]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run.state).toBe(guard==='cancel'?'cancelled':'failed');if(guard==='lease')expect(run.errorCode).toBe('LEASE_LOST');
  expect(run.candidates).toEqual([]);expect(fetcher).toHaveBeenCalledTimes(2);expect((await f.rpc(owner,'assets.list')).length).toBe(before+1);
 });
 it('cancel after complete fences application, and other users cannot retrieve the run',async()=>{
  const i=await input(),api=createApi(f.backend,env,async()=>completion([tool('submit_candidates',{candidates:[plan()]})]));const run=agentRunSchema.parse(await (await send(api,i)).json());
  await expect(f.backend.agent!(editor,'get',{projectId:i.projectId,id:run.id})).rejects.toThrow('AGENT_RUN_NOT_FOUND');await expect(f.backend.agent!(outsider,'get',{projectId:i.projectId,id:run.id})).rejects.toThrow();
  await f.backend.agent!(owner,'cancel',{projectId:i.projectId,id:run.id});await expect(f.rpc(owner,'proposals.apply',{...i,proposalId:run.candidates[0].proposal.id,baseHash:await sceneHash(i.scene)})).rejects.toThrow('STALE_PROPOSAL');
 });
 it('records the true lease failure without leaving the run active',async()=>{
  const i=await input();const fetcher=vi.fn(async()=>{await f.rpc(owner,'lease.release',i);return completion([tool('submit_candidates',{candidates:[plan()]})]);});
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run).toMatchObject({state:'failed',errorCode:'LEASE_LOST'});
 });
 it('rejects unauthorized selection changes and locked objects',async()=>{
  for(const locked of [false,true]){const a={...chair(),locked},b=chair();const i=await input({scene:{...scene(),objects:[a,b]},selectedIds:[a.id]});const target=locked?a:b;const fetcher=vi.fn(async()=>completion([tool('submit_candidates',{candidates:[{title:'x',explanation:'x',commands:[{op:'remove',id:target.id}]}]})]));const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run.candidates).toEqual([]);expect(run.state).toBe('failed');}
 });
 it('does not count IDs or color as meaningful candidate differences',async()=>{
  const i=await input({jevEnabled:true});const a=plan(),b=plan();b.commands[0].color='#ff0000';const fetcher=vi.fn(async()=>completion([tool('submit_candidates',{candidates:[a,b]})]));const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());expect(run.candidates).toHaveLength(1);expect(run.evaluation?.status).toBe('partial');
 });
 it('returns queued immediately for Edge background execution and supports request-key recovery',async()=>{
  const i=await input();const tasks:Promise<unknown>[]=[];const api=createApi(f.backend,env,async()=>completion([tool('submit_candidates',{candidates:[plan()]})]),task=>tasks.push(task));const run=agentRunSchema.parse(await (await send(api,i)).json());expect(run.state).toBe('queued');await Promise.all(tasks);expect((await f.backend.agent!(owner,'by_request',{projectId:i.projectId,requestId:i.requestId})).state).toBe('complete');
 });
 it('unknown expired run becomes terminal and cannot be restarted',async()=>{
  const i=await input();const r=await f.backend.agent!(owner,'create',{projectId:i.projectId,input:i,fingerprint:await sha256(canonical(i)),baseHash:await sceneHash(i.scene),executionMode:'preview'});await f.db.query("update scene_private.agent_runs set deadline=clock_timestamp()-interval '1 second' where id=$1",[r.id]);expect((await f.backend.agent!(owner,'get',{projectId:i.projectId,id:r.id})).state).toBe('failed');expect(await f.backend.agent!(owner,'start',{projectId:i.projectId,id:r.id})).toEqual({claimed:false});
 });
 it('G1: another project may run concurrently while one is in flight; a second run on the same project still raises AI_BUSY',async()=>{
  const a=await input();
  const ra=await f.backend.agent!(owner,'create',{projectId:a.projectId,input:a,fingerprint:await sha256(canonical(a)),baseHash:await sceneHash(a.scene),executionMode:'preview'});
  expect(ra.state).toBe('queued');
  const b=await input();
  const rb=await f.backend.agent!(owner,'create',{projectId:b.projectId,input:b,fingerprint:await sha256(canonical(b)),baseHash:await sceneHash(b.scene),executionMode:'preview'});
  expect(rb.state).toBe('queued');
  const same={...a,requestId:crypto.randomUUID()};
  await expect(f.backend.agent!(owner,'create',{projectId:a.projectId,input:same,fingerprint:await sha256(canonical(same)),baseHash:await sceneHash(same.scene),executionMode:'preview'})).rejects.toThrow('AI_BUSY');
 });
 it('retirement rejects every new HY3 input before assets or provider calls',async()=>{
  expect(generationCapabilities(env)).toMatchObject({textToModel:false,imageToModel:false,texture:false});
  for(const kind of ['text','image','texture'])await expect(prepareGenerationRequest(f.backend,owner,{requestId:crypto.randomUUID(),prompt:'x',kind},env)).rejects.toMatchObject({code:'HY3_RETIRED',status:410});
 });
 it('groups one asset UUID casing alias once, keeps real names, and separates color, size and different assets',async()=>{
  const assetA='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',assetB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await f.rpc(owner,'assets.register',{id:assetA,name:'真实物料A',source:'upload',format:'glb',byteSize:100,sha256:'a'.repeat(64),storagePath:'asset-a.glb',license:{},metadata:{}});
  await f.rpc(owner,'assets.register',{id:assetB,name:'真实物料B',source:'upload',format:'glb',byteSize:100,sha256:'b'.repeat(64),storagePath:'asset-b.glb',license:{},metadata:{}});
  const baseSize=chair().size;
  const object=(assetId:string,color:string,size=baseSize)=>({...chair(),materialId:'asset' as const,assetId,color,size});
  const alias=object(assetA.toUpperCase(),'#ffffff');
  const draft={...scene(),objects:[object(assetA,'#ffffff'),alias,object(assetA,'#ff0000'),object(assetA,'#ffffff',{...baseSize,width:1}),object(assetB,'#ffffff')]};
  const original=structuredClone(draft),i=await input({scene:draft,instruction:'仅统计当前草稿物料，不修改场景',executionMode:'preview'});
  const cloudBefore=(await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene;
  let bom:{items:{name:string;quantity:number;color:string;size:unknown}[];pricing:string}={items:[],pricing:''};
  const fetcher=vi.fn(async(_url,init)=>{
   if(fetcher.mock.calls.length===1)return completion([tool('get_bom',{})]);
   const receipt=JSON.parse(String(init?.body)).messages.find((message:{role:string})=>message.role==='tool');
   bom=JSON.parse(receipt.content);
   return completion([tool('submit_candidates',{candidates:[{title:'物料统计',explanation:'按草稿统计，价格和库存待核实。',commands:[]}]})]);
  });
  const run=agentRunSchema.parse(await (await send(createApi(f.backend,env,fetcher),i)).json());
  expect(run).toMatchObject({state:'complete',callCount:2,executionMode:'preview'});
  expect(bom.items).toHaveLength(4);
  const aItems=bom.items.filter(item=>item.name==='真实物料A');
  expect(aItems).toHaveLength(3);
  expect(aItems.map(item=>item.quantity).sort((a,b)=>a-b)).toEqual([1,1,2]);
  expect(aItems).toContainEqual(expect.objectContaining({quantity:2,color:'#ffffff',size:baseSize}));
  expect(bom.items).toContainEqual(expect.objectContaining({name:'真实物料B',quantity:1,color:'#ffffff',size:baseSize}));
  expect(run.candidates[0].proposal.base_scene).toEqual(draft);
  expect(draft).toEqual(original);
  expect((await f.rpc(owner,'projects.get',{projectId:i.projectId})).scene).toEqual(cloudBefore);
 });
});
it.each(['不要直接删除桌子','暂时不要直接改','直接说明原因','先给我看一个方案','能否直接添加椅子？','不需要修改任何东西，只说明方案'])('does not auto-apply ambiguous or negative intent: %s',instruction=>{expect(agentExecutionMode(agentRunRequestSchema.parse({requestId:crypto.randomUUID(),sessionId:session,generation:1,expectedRevision:0,localRevision:0,scene:scene(),selectedIds:[],instruction,executionMode:'direct'}))).toBe('preview');});
it.each(['请继续执行，不需要等待我逐项补充参数，直接添加两把椅子','采用默认尺寸，不用再等待我填写桌位，布置圆桌'])('自主权限：不等待缺省参数不等于禁止执行：%s',instruction=>{
  const input={requestId:crypto.randomUUID(),sessionId:session,generation:1,expectedRevision:0,localRevision:0,scene:scene(),selectedIds:[],instruction};
  expect(agentExecutionMode(agentRunRequestSchema.parse({...input,executionMode:'direct'}))).toBe('direct');
  expect(agentExecutionMode(agentRunRequestSchema.parse({...input,executionMode:'preview'}))).toBe('preview');
});
it('honors direct execution for an ordinary imperative and keeps explicit preview',()=>{const base={requestId:crypto.randomUUID(),sessionId:session,generation:1,expectedRevision:0,localRevision:0,scene:scene(),selectedIds:[],instruction:'在入口摆 20 把椅子'};expect(agentExecutionMode(agentRunRequestSchema.parse({...base,executionMode:'direct'}))).toBe('direct');expect(agentExecutionMode(agentRunRequestSchema.parse({...base,executionMode:'preview'}))).toBe('preview');});
it('validates JEV output instead of inventing probabilities',async()=>{
 const candidates=[2,5,8].map((x,i)=>({label:['A','B','C'][i],title:'x',scene:scene(),explanation:'x',warnings:[]}));
 for(const body of [{answers:{recommended_plan:{type:'choice',choice:'A',probabilities:{A:0.9,B:0.9,C:0.9,NONE:0},confidence:0.9}}},{choices:[]}])expect((await evaluateCandidates(candidates,'test',env,5000,async()=>new Response(JSON.stringify(body)))).status).toBe('unavailable');
});
