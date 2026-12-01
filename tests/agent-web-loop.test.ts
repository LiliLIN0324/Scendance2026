import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {createApi} from '../supabase/functions/_shared/api.ts';
import {agentRunRequestSchema,agentRunSchema} from '../supabase/functions/_shared/agent-contract.ts';
import {database,owner,scene,session,studio} from './fixtures.ts';

// 与 tests/agent-place-loop.test.ts 同构：验证网页检索真的在**工具循环里**，
// 不是一条前端正则说了算。模型只见来源编号，不见原始外链。
const settings:Record<string,string>={AGENT_CHAT_PROFILE:'minimax',MINIMAX_AGENT_TOOLS_ENABLED:'1',AGENT_CHAT_BASE_URL:'https://api.minimax.cn/v1',AGENT_CHAT_KEY:'fixture',AGENT_CHAT_MODEL:'MiniMax-M3.1-Flash',AGENT_WEB_SEARCH_ENABLED:'1',TAVILY_API_KEY:'fixture-search-only'};
const reply=(id:string,name:string,args:unknown)=>Response.json({base_resp:{status_code:0},choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
const submit=()=>reply('done','submit_candidates',{candidates:[{title:'网页来源',explanation:'网页内容未核验，容量与档期仍需向场地方确认。',commands:[]}]});
describe('web search inside the agent tool loop',()=>{
 let f:Awaited<ReturnType<typeof database>>;
 beforeAll(async()=>{f=await database();},30000);afterAll(async()=>{await f.db.close();});
 async function run(fetcher:typeof fetch,overrides:Record<string,string|undefined>={}){
  const base=scene(),project=await f.rpc(owner,'projects.create',{studioId:studio,name:'网页检索测试',scene:base});
  const lease=await f.rpc(owner,'lease.acquire',{projectId:project.id,sessionId:session});
  const input=agentRunRequestSchema.parse({requestId:crypto.randomUUID(),sessionId:session,generation:lease.generation,expectedRevision:0,localRevision:0,scene:base,selectedIds:[],instruction:'找杭州有草坪的婚宴场地',executionMode:'preview'});
  const response=await createApi(f.backend,key=>Object.hasOwn(overrides,key)?overrides[key]:settings[key],fetcher)(new Request(`https://api.test/projects/${project.id}/agent-runs`,{method:'POST',headers:{authorization:`Bearer ${owner}`,'content-type':'application/json'},body:JSON.stringify(input)}));
  expect(response.status).toBe(202);return agentRunSchema.parse(await response.json());
 }
 it('offers the tool, returns numbered sources, and never leaks raw links or keys to the model',async()=>{
  let modelCalls=0,searchCalls=0,observation:Record<string,unknown>|null=null;
  const fetcher=vi.fn<typeof fetch>().mockImplementation(async(input,init)=>{
   const url=new URL(String(input));
   if(url.hostname==='api.tavily.com'){searchCalls++;return Response.json({results:[{url:'https://venue.example.com/lawn?utm_source=x',title:'湖畔草坪',raw_content:'草坪可容纳 120 人，场地费 2 万元/天'}]});}
   expect(url.hostname).toBe('api.minimax.cn');const body=JSON.parse(String(init?.body));modelCalls++;
   expect(body.tools.map((tool:{function:{name:string}})=>tool.function.name)).toContain('search_web');
   if(modelCalls===1)return reply('web-1','search_web',{query:'杭州 草坪 婚宴 场地'});
   observation=JSON.parse(body.messages.find((message:{role:string})=>message.role==='tool').content);
   return submit();
  });
  const result=await run(fetcher);
  expect(result.state).toBe('complete');expect(modelCalls).toBe(2);expect(searchCalls).toBe(1);
  expect(result.message).toContain('[W1 湖畔草坪](https://venue.example.com/lawn)');
  expect(result.message).toContain('待核对');
  expect(observation).toMatchObject({source:'产品网页检索',providerId:'tavily',status:'ok'});
  expect((observation as unknown as {results:{id:string}[]}).results[0]!.id).toBe('W1');
  const encoded=JSON.stringify(observation);
  expect(encoded).not.toContain('venue.example.com');
  expect(encoded).toContain('[来源链接见资料卡]');
  expect(encoded).not.toContain('fixture-search-only');
  expect(encoded).not.toMatch(/matchPercent|confidence|score/i);
 },30000);
 it('does not advertise the tool and refuses a hallucinated call without configuration',async()=>{
  const fetcher=vi.fn<typeof fetch>().mockImplementation(async(input,init)=>{
   expect(new URL(String(input)).hostname).toBe('api.minimax.cn');
   const body=JSON.parse(String(init?.body));
   expect(body.tools.map((tool:{function:{name:string}})=>tool.function.name)).not.toContain('search_web');
   return reply('bad','search_web',{query:'杭州 草坪'});
  });
  const result=await run(fetcher,{AGENT_WEB_SEARCH_ENABLED:undefined});
  expect(result.state).toBe('failed');expect(fetcher).toHaveBeenCalledOnce();
 },30000);
 it('degrades to unavailable without echoing upstream text',async()=>{
  let modelCalls=0,observation:Record<string,unknown>|null=null;
  const fetcher=vi.fn<typeof fetch>().mockImplementation(async(input,init)=>{
   if(new URL(String(input)).hostname==='api.tavily.com')return new Response('private provider diagnostics',{status:502});
   const body=JSON.parse(String(init?.body));modelCalls++;
   if(modelCalls===1)return reply('web-1','search_web',{query:'杭州 草坪'});
   observation=JSON.parse(body.messages.find((message:{role:string})=>message.role==='tool').content);return submit();
  });
  const result=await run(fetcher);
  expect(result.state).toBe('complete');expect(modelCalls).toBe(2);
  expect(observation).toMatchObject({status:'unavailable'});
  expect(JSON.stringify(observation)).not.toContain('private provider diagnostics');
 },30000);
});
