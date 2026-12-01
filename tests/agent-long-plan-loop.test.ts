import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApi } from '../supabase/functions/_shared/api.ts';
import { agentRunRequestSchema, agentRunSchema } from '../supabase/functions/_shared/agent-contract.ts';
import { createStarterOutdoorPlan } from '../supabase/functions/_shared/plan-candidate.ts';
import { AGENT_PLAN_OBSERVATION_NOTICE } from '../supabase/functions/_shared/site-plan.ts';
import { database, owner, scene, session, studio } from './fixtures.ts';

let fixture: Awaited<ReturnType<typeof database>>;
beforeAll(async () => { fixture = await database(); }, 30000);
afterAll(async () => { await fixture.db.close(); });
const config:Record<string,string>={AGENT_CHAT_PROFILE:'minimax',MINIMAX_AGENT_TOOLS_ENABLED:'1',AGENT_CHAT_BASE_URL:'https://api.minimax.cn/v1',AGENT_CHAT_KEY:'fixture',AGENT_CHAT_MODEL:'MiniMax-M3.1-Flash'};
const tool=(id:string,name:string,args:unknown)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const reply=(calls:ReturnType<typeof tool>[])=>Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:'继续根据已完成的落位构建本版草案。',tool_calls:calls}}]});

it.each([false,true])('24 次连续施工累计完整差集；拟议观测迁移=%s', async reviewedDraft => {
  if(reviewedDraft)await fixture.db.exec(readFileSync(new URL('../docs/contracts/2026-12-01-agent-observation-whitelist-review.sql',import.meta.url),'utf8'));
  const observed:unknown[]=[];
  const backend={...fixture.backend,agentEvents:async (...args:Parameters<NonNullable<typeof fixture.backend.agentEvents>>)=>{if(args[1]==='append')observed.push(args[2]?.event);return fixture.backend.agentEvents!(...args);}};
  const base=scene(), project=await fixture.rpc(owner,'projects.create',{studioId:studio,name:'24步施工验收',scene:base});
  const lease=await fixture.rpc(owner,'lease.acquire',{projectId:project.id,sessionId:session});
  const plan={...createStarterOutdoorPlan(),boundary:[{x:0,y:0},{x:40,y:0},{x:40,y:30},{x:0,y:30}]};
  const input=agentRunRequestSchema.parse({requestId:crypto.randomUUID(),sessionId:session,generation:lease.generation,expectedRevision:0,localRevision:0,scene:base,selectedIds:[],instruction:'在已给出的场地内连续放置24个摊位，先只预览',context:{planObservation:{plan,notice:AGENT_PLAN_OBSERVATION_NOTICE}}});
  let rounds=0; let lastReceipt:unknown;
  const fetcher:typeof fetch=async (_url,init)=>{
    rounds++;
    if(rounds<=3)return reply(Array.from({length:8},(_,index)=>{
      const step=(rounds-1)*8+index;
      return tool(`place-${step}`,'prepare_plan_facilities',{facilities:[{templateId:'booth-2x2',name:`摊位${step+1}`,position:{x:4+(step%6)*5,y:4+Math.floor(step/6)*5}}]});
    }));
    const messages=JSON.parse(String(init?.body)).messages;
    const receipts=messages.filter((message:{role:string})=>message.role==='tool').map((message:{content:string})=>JSON.parse(message.content));
    lastReceipt=receipts.at(-1);
    expect(receipts).toHaveLength(24);
    expect(receipts.at(-1).counts.facilities).toBe(24);
    return reply([tool('submit','submit_plan_candidates',{candidates:[{preparedId:receipts.at(-1).preparedId,title:'24个摊位',explanation:'24步工具回执生成的同一版，尚未应用。'}]})]);
  };
  const response=await createApi(backend,key=>config[key],fetcher)(new Request(`https://api.test/projects/${project.id}/agent-runs`,{method:'POST',headers:{authorization:`Bearer ${owner}`,'content-type':'application/json'},body:JSON.stringify(input)}));
  expect(response.status).toBe(202);
  const run=agentRunSchema.parse(await response.json());
  expect(run.state,JSON.stringify({state:run.state,errorCode:run.errorCode,message:run.message,rounds,lastReceipt})).toBe('complete');
  expect(rounds).toBe(4);
  expect(run.planCandidates?.[0]?.plan.facilities).toHaveLength(24);
  expect(run.planCandidates?.[0]?.added.facilityIds).toHaveLength(24);
  expect(observed.filter((event:any)=>event.tool==='prepare_plan_facilities'&&event.stage==='finished')).toHaveLength(24);
  if(reviewedDraft){
    const events:any[]=[];
    let after=0;
    while(true){const page=await fixture.backend.agentEvents!(owner,'list',{projectId:project.id,id:run.id,after});if(!page.events.length)break;events.push(...page.events);after=page.nextCursor;}
    expect(events.filter(event=>event.tool==='prepare_plan_facilities'&&event.stage==='finished')).toHaveLength(24);
  }
  expect((await fixture.rpc(owner,'projects.get',{projectId:project.id})).scene).toEqual(base);
},30000);

it('达到六轮上限时保留真实部分草稿，并明确剩余未完成', async () => {
  const base=scene(),project=await fixture.rpc(owner,'projects.create',{studioId:studio,name:'执行上限回执',scene:base});
  const lease=await fixture.rpc(owner,'lease.acquire',{projectId:project.id,sessionId:session});
  const plan={...createStarterOutdoorPlan(),boundary:[{x:0,y:0},{x:40,y:0},{x:40,y:30},{x:0,y:30}]};
  const input=agentRunRequestSchema.parse({requestId:crypto.randomUUID(),sessionId:session,generation:lease.generation,expectedRevision:0,localRevision:0,scene:base,selectedIds:[],instruction:'先预览20个摊位',context:{planObservation:{plan,notice:AGENT_PLAN_OBSERVATION_NOTICE}}});
  let rounds=0;
  const fetcher:typeof fetch=async()=>{rounds++;return reply([tool(`part-${rounds}`,'prepare_plan_facilities',{facilities:[{templateId:'booth-2x2',position:{x:rounds*4,y:5}}]})]);};
  const response=await createApi(fixture.backend,key=>config[key],fetcher)(new Request(`https://api.test/projects/${project.id}/agent-runs`,{method:'POST',headers:{authorization:`Bearer ${owner}`,'content-type':'application/json'},body:JSON.stringify(input)}));
  const run=agentRunSchema.parse(await response.json());
  expect(run.state,JSON.stringify(run)).toBe('complete');
  expect(rounds).toBe(6);
  expect(run.planCandidates?.[0]?.plan.facilities).toHaveLength(5);
  expect(run.planCandidates?.[0]?.added.facilityIds).toHaveLength(5);
  expect(run.message).toContain('其余需求尚未完成');
  expect((await fixture.rpc(owner,'projects.get',{projectId:project.id})).scene).toEqual(base);
},30000);
it('运行中改道丢弃旧户外草稿与句柄，从原始快照重新施工', async () => {
  const base=scene(),project=await fixture.rpc(owner,'projects.create',{studioId:studio,name:'户外草稿改道隔离',scene:base});
  const lease=await fixture.rpc(owner,'lease.acquire',{projectId:project.id,sessionId:session});
  const plan={...createStarterOutdoorPlan(),boundary:[{x:0,y:0},{x:40,y:0},{x:40,y:30},{x:0,y:30}]};
  const input=agentRunRequestSchema.parse({requestId:crypto.randomUUID(),sessionId:session,generation:lease.generation,expectedRevision:0,localRevision:0,scene:base,selectedIds:[],instruction:'先预览摊位',context:{planObservation:{plan,notice:AGENT_PLAN_OBSERVATION_NOTICE}}});
  let rounds=0;
  const fetcher:typeof fetch=async(_url,init)=>{
    rounds++;
    if(rounds===1)return reply([tool('old-place','prepare_plan_facilities',{facilities:[{templateId:'booth-2x2',name:'旧摊位',position:{x:5,y:5}}]})]);
    if(rounds===2){
      const running=await fixture.backend.agent!(owner,'by_request',{projectId:project.id,requestId:input.requestId});
      await fixture.backend.agent!(owner,'note',{projectId:project.id,id:running.id,note:'重新起稿，只安排一个新摊位，不用先前的预览'});
      return reply([tool('discarded-read','get_outdoor_plan',{})]);
    }
    if(rounds===3)return reply([tool('fresh-read','get_outdoor_plan',{})]);
    const receipts=JSON.parse(String(init?.body)).messages.filter((message:{role:string})=>message.role==='tool').map((message:{content:string})=>JSON.parse(message.content));
    if(rounds===4){
      expect(receipts.at(-1).counts.facilities).toBe(0);
      return reply([tool('new-place','prepare_plan_facilities',{facilities:[{templateId:'booth-2x2',name:'新摊位',position:{x:10,y:10}}]})]);
    }
    return reply([tool('new-submit','submit_plan_candidates',{candidates:[{preparedId:receipts.at(-1).preparedId,title:'新摊位',explanation:'只包含改道后的施工结果。'}]})]);
  };
  const response=await createApi(fixture.backend,key=>config[key],fetcher)(new Request(`https://api.test/projects/${project.id}/agent-runs`,{method:'POST',headers:{authorization:`Bearer ${owner}`,'content-type':'application/json'},body:JSON.stringify(input)}));
  const run=agentRunSchema.parse(await response.json());
  expect(run.state,JSON.stringify(run)).toBe('complete');
  expect(run.planCandidates?.[0]?.plan.facilities.map(facility=>facility.name)).toEqual(['新摊位']);
  expect(run.planCandidates?.[0]?.added.facilityIds).toHaveLength(1);
},30000);
