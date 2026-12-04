import { beforeAll,afterAll,beforeEach,describe,it,expect,vi } from 'vitest';
import { database,owner,scene,chair,session } from './fixtures.ts';
import { chatRequest,chatUsageProvider,generateProposal,hunyuan } from '../supabase/functions/_shared/providers.ts';
import { normalizeCustomProviderBaseUrl } from '../supabase/functions/_shared/custom-provider.ts';
import { processGeneration } from '../supabase/functions/_shared/worker.ts';
import { packGltf } from '../supabase/functions/_shared/models.ts';
import { tetrahedron } from './model-fixture.ts';
import type { Env,Fetcher } from '../supabase/functions/_shared/http.ts';
const env:Env=key=>({HUNYUAN_API_MODE:'legacy',HUNYUAN_API_KEY:'test-key',DEEPSEEK_API_KEY:'test-key',TOKENDANCE_API_KEY:'test-key',HUNYUAN_TERMS_URL:'https://example.test/terms',HUNYUAN_TERMS_REVIEWED_AT:'2026-10-02'}[key]);
const response=(body:unknown)=>new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});

describe('real provider request formats with controlled responses',()=>{
  it('keeps legacy proposal generation on its existing provider when the brief selector is enabled',async()=>{
    const config:Record<string,string>={TOKENDANCE_API_KEY:'old-fixture-secret',BAILIAN_PRODUCT_ENABLED:'1',BAILIAN_PRODUCT_BASE_URL:'https://dashscope.aliyuncs.com/compatible-mode/v1',BAILIAN_PRODUCT_KEY:'product-fixture-secret',BAILIAN_PRODUCT_MODEL:'qwen-example'};
    const input={projectId:crypto.randomUUID(),requestId:crypto.randomUUID(),sessionId:session,generation:1,expectedRevision:0,localRevision:0,scene:scene(),instruction:'Move',mode:'modify' as const,selectedIds:[]};
    const fetcher=vi.fn<Fetcher>(async(url,init)=>{
      expect(String(url)).toBe('https://tokendance.space/gateway/v1/chat/completions');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer old-fixture-secret');
      expect(JSON.parse(String(init?.body))).toMatchObject({model:'deepseek-v4.1-flash',thinking:{type:'disabled'},response_format:{type:'json_object'},max_tokens:4096});
      return response({choices:[{finish_reason:'stop',message:{content:JSON.stringify({explanation:'No changes',commands:[]})}}],usage:{total_tokens:10}});
    });
    const result=await generateProposal(input,key=>config[key],async()=>{},fetcher);expect(result.commands).toEqual([]);expect(fetcher).toHaveBeenCalledOnce();
    delete config.BAILIAN_PRODUCT_KEY;fetcher.mockClear();
    await generateProposal(input,key=>config[key],async()=>{},fetcher);expect(fetcher).toHaveBeenCalledOnce();
  });
  it('does not silently use MiniMax for agent tools or fall back when its configuration is incomplete',()=>{
    const config:Record<string,string>={AGENT_CHAT_PROFILE:'minimax',AGENT_CHAT_BASE_URL:'https://api.minimax.cn/v1',AGENT_CHAT_KEY:'fixture',AGENT_CHAT_MODEL:'MiniMax-M3.1-Flash',TOKENDANCE_API_KEY:'other-key'};
    expect(()=>chatRequest(key=>config[key],{messages:[],tools:[]})).toThrow('MODEL_PROVIDER_UNSUPPORTED_WORKFLOW');
    expect(()=>chatRequest(key=>config[key],{messages:[],tools:[]},{purpose:'brief'})).toThrow('MODEL_PROVIDER_UNSUPPORTED_WORKFLOW');
    delete config.AGENT_CHAT_KEY;
    expect(()=>chatRequest(key=>config[key],{messages:[]},{purpose:'brief'})).toThrow('MODEL_PROVIDER_INCOMPLETE');
  });
  it('6.5 brief never falls back to the legacy gateway or DeepSeek official, while agent keeps that chain',()=>{
    const legacy:Record<string,string>={TOKENDANCE_API_KEY:'gateway-secret',DEEPSEEK_API_KEY:'ds-secret'};
    expect(()=>chatRequest(key=>legacy[key],{messages:[]},{purpose:'brief'})).toThrow('MODEL_PROVIDER_INCOMPLETE');
    const agent=chatRequest(key=>legacy[key],{messages:[]},{purpose:'agent'});
    expect(agent.url).toBe('https://tokendance.space/gateway/v1/chat/completions');
  });
  it('6.5 a brief request explicitly pinned to a legacy slot may still reach that upstream',()=>{
    const gateway:Record<string,string>={TOKENDANCE_API_KEY:'gateway-secret'};
    const pinnedGateway=chatRequest(key=>gateway[key],{messages:[]},{purpose:'brief',legacySlot:true});
    expect(pinnedGateway.url).toBe('https://tokendance.space/gateway/v1/chat/completions');
    const official:Record<string,string>={DEEPSEEK_API_KEY:'ds-secret'};
    const pinnedOfficial=chatRequest(key=>official[key],{messages:[]},{purpose:'brief',legacySlot:true});
    expect(pinnedOfficial.url).toBe('https://api.deepseek.com/chat/completions');
  });
  it('shallow-thinking default for the MiniMax agent loop while keeping the brief provider default',()=>{
    const baseConfig:Record<string,string>={AGENT_CHAT_PROFILE:'minimax',AGENT_CHAT_BASE_URL:'https://api.minimax.cn/v1',AGENT_CHAT_KEY:'fixture',AGENT_CHAT_MODEL:'MiniMax-M3.1-Flash',MINIMAX_AGENT_TOOLS_ENABLED:'1'};
    const agentBody=JSON.parse(String(chatRequest(key=>baseConfig[key],{messages:[]},{purpose:'agent'}).init.body));
    expect(agentBody).toMatchObject({reasoning_split:true,reasoning_effort:'low'});
    const briefBody=JSON.parse(String(chatRequest(key=>baseConfig[key],{messages:[]},{purpose:'brief'}).init.body));
    expect(briefBody).not.toHaveProperty('reasoning_effort');
    const overridden=JSON.parse(String(chatRequest(key=>({...baseConfig,AGENT_CHAT_REASONING_EFFORT:'high'})[key],{messages:[]},{purpose:'agent'}).init.body));
    expect(overridden.reasoning_effort).toBe('high');
  });
  it('uses documented Hunyuan header, 3.0 LowPoly and async JobId',async()=>{
    const fetcher=vi.fn(async(_url:unknown,init?:RequestInit)=>{expect(init?.headers).toMatchObject({Authorization:'test-key'});expect(JSON.parse(init?.body as string)).toMatchObject({Model:'3.0',GenerateType:'LowPoly'});return response({Response:{JobId:'job-1'}});}) as unknown as Fetcher;
    expect((await hunyuan(env,fetcher).submit('Prop')).JobId).toBe('job-1');
  });
  it('defaults to TokenHub with Bearer auth and the documented LowPoly fields',async()=>{
    const fetcher=vi.fn(async(url:unknown,init?:RequestInit)=>{
      expect(url).toBe('https://tokenhub.tencentmaas.com/v1/api/3d/submit');
      expect(init?.headers).toMatchObject({Authorization:'Bearer test-key'});
      expect(JSON.parse(init?.body as string)).toEqual({model:'hy-3d-3.0',prompt:'Prop',generate_type:'LowPoly',polygon_type:'triangle'});
      return response({id:'tokenhub-1',request_id:'request-1',object:'3d_job',status:'queued'});
    });
    expect(await hunyuan(key=>key==='HUNYUAN_API_MODE'?undefined:env(key),fetcher).submit('Prop')).toEqual({JobId:'tokenhub-1',RequestId:'request-1'});
  });
  it.each([['queued','WAIT'],['in_progress','RUN'],['failed','FAIL'],['completed','DONE']])('maps TokenHub %s without inventing credit usage',async(status,normalized)=>{
    const fetcher=vi.fn(async(url:unknown,init?:RequestInit)=>{
      expect(url).toBe('https://tokenhub.tencentmaas.com/v1/api/3d/query');
      expect(JSON.parse(init?.body as string)).toEqual({model:'hy-3d-3.0',id:'tokenhub-1'});
      return response({status,request_id:'query-1',data:status==='completed'?[{type:'glb',url:'https://a.myqcloud.com/prop.glb',preview_image_url:'https://a.myqcloud.com/prop.png'}]:[]});
    });
    const result=await hunyuan(key=>key==='HUNYUAN_API_MODE'?'tokenhub':env(key),fetcher).query('tokenhub-1');
    expect(result.Status).toBe(normalized);expect(result.RequestId).toBe('query-1');expect(result.ResultCreditConsumed).toBeUndefined();
    if(status==='completed') expect(result.ResultFile3Ds?.[0]).toMatchObject({Type:'glb',Url:'https://a.myqcloud.com/prop.glb'});
  });
  it('never falls back to a second paid endpoint after an incompatible TokenHub response',async()=>{
    const fetcher=vi.fn(async()=>response({JobId:'legacy-shape'}));
    await expect(hunyuan(key=>key==='HUNYUAN_API_MODE'?'tokenhub':env(key),fetcher).submit('Prop')).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('rejects an unknown provider mode before making a request',()=>{
    const fetcher=vi.fn();
    expect(()=>hunyuan(key=>key==='HUNYUAN_API_MODE'?'typo':env(key),fetcher)).toThrow('SERVICE_NOT_CONFIGURED');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('never dispatches a provider call when the daily reservation fails',async()=>{
    const input={projectId:crypto.randomUUID(),requestId:crypto.randomUUID(),sessionId:session,generation:1,expectedRevision:0,localRevision:0,scene:scene(),instruction:'Move',mode:'modify' as const,selectedIds:[]};
    const fetcher=vi.fn(async()=>response({}));
    const deny=async()=>{throw new Error('DAILY_BUDGET_EXCEEDED');};
    await expect(generateProposal(input,env,deny,fetcher)).rejects.toThrow('DAILY_BUDGET_EXCEEDED');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('reserves again before repair and bounds input before reserving',async()=>{
    const input={projectId:crypto.randomUUID(),requestId:crypto.randomUUID(),sessionId:session,generation:1,expectedRevision:0,localRevision:0,scene:scene(),instruction:'Move',mode:'modify' as const,selectedIds:[]};
    const fetcher=vi.fn(async()=>response({choices:[{finish_reason:'stop',message:{content:'invalid'}}]}));
    const reserve=vi.fn(async(attempt:number)=>{if(attempt===1)throw new Error('DAILY_BUDGET_EXCEEDED');});
    await expect(generateProposal(input,env,reserve,fetcher)).rejects.toThrow('DAILY_BUDGET_EXCEEDED');
    expect(fetcher).toHaveBeenCalledTimes(1);expect(reserve.mock.calls).toEqual([[0],[1]]);
    const noReserve=vi.fn(async()=>{});
    await expect(generateProposal({...input,instruction:'中'.repeat(30_000)},env,noReserve,fetcher)).rejects.toThrow('AI_INPUT_TOO_LARGE');
    expect(noReserve).not.toHaveBeenCalled();expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('makes at most one AI repair request and validates repaired operations',async()=>{
    const bodies:Record<string,unknown>[]=[];
    const fetcher=vi.fn(async(_url:unknown,init?:RequestInit)=>{
      bodies.push(JSON.parse(init?.body as string));
      return response({choices:[{finish_reason:'stop',message:{content:bodies.length===1?'invalid JSON':JSON.stringify({explanation:'No changes',commands:[]})}}],usage:{total_tokens:10}});
    }) as unknown as Fetcher;
    const input={projectId:crypto.randomUUID(),requestId:crypto.randomUUID(),sessionId:session,generation:1,expectedRevision:0,localRevision:0,scene:scene(),instruction:'Move',mode:'modify' as const,selectedIds:[]};
    const proposal=await generateProposal(input,env,async()=>{},fetcher);expect(proposal.usage).toHaveLength(2);expect(bodies[0]).toMatchObject({model:'deepseek-v4.1-flash',response_format:{type:'json_object'}});
    const bad=vi.fn(async()=>response({choices:[{finish_reason:'stop',message:{content:'{}'}}]}));
    await expect(generateProposal(input,env,async()=>{},bad)).rejects.toThrow('AI_INVALID_PROPOSAL');expect(bad).toHaveBeenCalledTimes(2);
  });
});
describe('provider proposal selection boundaries',()=>{
  function input() {
    const selected={...chair(),position:{x:3,z:3}},other={...chair(),position:{x:8,z:8}};
    return {selected,other,request:{projectId:crypto.randomUUID(),requestId:crypto.randomUUID(),sessionId:session,generation:1,
      expectedRevision:0,localRevision:0,scene:{...scene(),objects:[selected,other]},instruction:'只移动选中物件',mode:'modify' as const,selectedIds:[selected.id]}};
  }
  const completion=(id:string,x:number)=>response({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
    explanation:'固定响应：移动指定物件',commands:[{op:'move',id,position:{x,z:8}}],
  })}}],usage:{total_tokens:10}});
  it('rejects repeated unselected commands after the existing single repair attempt',async()=>{
    const {selected,other,request}=input(),original=structuredClone(request.scene);
    const bodies:{messages:{role:string;content:string}[]}[]=[],reserve=vi.fn(async()=>{});
    const fetcher=vi.fn(async(_url:unknown,init?:RequestInit)=>{bodies.push(JSON.parse(init?.body as string));return completion(other.id,9);});
    await expect(generateProposal(request,env,reserve,fetcher)).rejects.toMatchObject({
      code:'AI_INVALID_PROPOSAL',status:422,details:{validation:{code:'INVALID_SELECTION'}},
    });
    expect(fetcher).toHaveBeenCalledTimes(2);expect(reserve.mock.calls).toEqual([[0],[1]]);
    expect(JSON.parse(bodies[0].messages[1].content).selectedIds).toEqual([selected.id]);
    expect(JSON.parse(bodies[1].messages.at(-1)!.content).repair).toMatchObject({code:'INVALID_SELECTION'});
    expect(request.scene).toEqual(original);
  });
  it('repairs an unselected command into a selected move without adding a retry',async()=>{
    const {selected,other,request}=input(),original=structuredClone(request.scene);
    const bodies:{messages:{role:string;content:string}[]}[]=[],reserve=vi.fn(async()=>{});
    const fetcher=vi.fn(async(_url:unknown,init?:RequestInit)=>{
      bodies.push(JSON.parse(init?.body as string));return bodies.length===1?completion(other.id,9):completion(selected.id,4);
    });
    const result=await generateProposal(request,env,reserve,fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);expect(reserve.mock.calls).toEqual([[0],[1]]);expect(result.usage).toHaveLength(2);
    expect(JSON.parse(bodies[1].messages.at(-1)!.content).repair).toMatchObject({code:'INVALID_SELECTION'});
    expect(result.scene.objects[0]).toEqual({...selected,position:{x:4,z:8}});
    expect(result.scene.objects[1]).toEqual(other);expect(request.scene).toEqual(original);
  });
});

describe('worker recovery against PostgreSQL queue',()=>{
  let f:Awaited<ReturnType<typeof database>>;
  beforeAll(async()=>{f=await database();},30000);afterAll(async()=>{await f?.db.close();});
  beforeEach(async()=>{await f.db.exec('delete from scene_private.generation_jobs;delete from scene_private.requests;update scene_private.budgets set committed_cents=0;');});
  async function create(providerMode='legacy'){return f.jobs(owner,'jobs.create',{providerMode,requestId:crypto.randomUUID(),fingerprint:'prop',prompt:'Prop',reserveCents:100});}
  it('submission timeout becomes unknown and never causes an automatic second submit',async()=>{
    const j=await create(),network=vi.fn(async()=>{throw new Error('timeout');});
    await processGeneration(f.backend,env,network);expect((await f.jobs(owner,'jobs.get',{id:j.id})).state).toBe('submit_unknown');
    await processGeneration(f.backend,env,network);expect(network).toHaveBeenCalledTimes(1);
  });
  it.each(['legacy','tokenhub'])('archives an actual valid %s GLB and only then marks ready',async mode=>{
    const j=await create(mode),fixture=tetrahedron(),bytes=packGltf(fixture.json,fixture.resources);
    const network=vi.fn(async(url:unknown)=>{
      if(String(url).endsWith('/submit')) return response(mode==='legacy'?{JobId:'generated-1'}:{id:'generated-1'});
      if(String(url).endsWith('/query')) return response(mode==='legacy'?{Status:'DONE',ResultFile3Ds:[{Type:'GLB',Url:'https://assets.myqcloud.com/prop.glb'}],ResultCreditConsumed:20}:{status:'completed',data:[{type:'glb',url:'https://assets.myqcloud.com/prop.glb'}]});
      return new Response(new Uint8Array(bytes));
    });
    const upload=vi.fn(f.backend.upload);f.backend.upload=upload;
    const providerEnv:Env=key=>key==='HUNYUAN_API_MODE'?mode:env(key);
    await processGeneration(f.backend,providerEnv,network);
    await f.db.query('update scene_private.generation_jobs set next_poll_at=now() where id=$1',[j.id]);
    await processGeneration(f.backend,providerEnv,network);
    const task=await f.jobs(owner,'jobs.get',{id:j.id});expect(task.state).toBe('ready');expect(task.asset_id).toBe(j.id);expect(upload).toHaveBeenCalledTimes(1);
    expect((await f.rpc(owner,'assets.get',{assetId:j.id})).metadata.triangles).toBe(4);
  });
  it('persists the archived preview and short name on the registered asset',async()=>{
    const prompt='户外折叠椅 1：铝合金折叠框架，藏青色厚棉布坐垫靠背，座高 45 厘米';
    const j=await f.jobs(owner,'jobs.create',{providerMode:'tokenhub',requestId:crypto.randomUUID(),fingerprint:'preview',prompt,reserveCents:100});
    const fixture=tetrahedron(),bytes=packGltf(fixture.json,fixture.resources),preview=new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0]);
    const network=vi.fn(async(url:unknown)=>{
      if(String(url).endsWith('/submit')) return response({id:'generated-preview'});
      if(String(url).endsWith('/query')) return response({status:'completed',data:[{type:'glb',url:'https://assets.myqcloud.com/prop.glb',preview_image_url:'https://assets.myqcloud.com/prop.png'}]});
      if(String(url)==='https://assets.myqcloud.com/prop.glb') return new Response(new Uint8Array(bytes));
      if(String(url)==='https://assets.myqcloud.com/prop.png') return new Response(new Uint8Array(preview));
      throw new Error('unexpected '+String(url));
    });
    const upload=vi.fn(f.backend.upload);f.backend.upload=upload;
    const providerEnv:Env=key=>key==='HUNYUAN_API_MODE'?'tokenhub':env(key);
    await processGeneration(f.backend,providerEnv,network);
    await f.db.query('update scene_private.generation_jobs set next_poll_at=now() where id=$1',[j.id]);
    await processGeneration(f.backend,providerEnv,network);
    const task=await f.jobs(owner,'jobs.get',{id:j.id});expect(task.state).toBe('ready');
    const asset=await f.rpc(owner,'assets.get',{assetId:j.id});
    expect(asset.name).toBe('户外折叠椅');
    expect(task.prompt).toBe(prompt);
    expect(asset.metadata.previewPath).toBe(`${owner}/${j.id}/preview.png`);
    expect(upload).toHaveBeenCalledWith(`${owner}/${j.id}/preview.png`,expect.any(Uint8Array),'image/png');
  });
  it('rejects malformed provider output without registering a substitute asset',async()=>{
    const j=await create();const network=async(url:unknown)=>String(url).endsWith('/submit')?response({JobId:'bad-model'}):String(url).endsWith('/query')?response({Status:'DONE',ResultFile3Ds:[{Type:'GLB',Url:'https://a.myqcloud.com/bad.glb'}]}):new Response(new Uint8Array(100));
    await processGeneration(f.backend,env,network);await f.db.query('update scene_private.generation_jobs set next_poll_at=now() where id=$1',[j.id]);await processGeneration(f.backend,env,network);
    const result=await f.jobs(owner,'jobs.get',{id:j.id});expect(result.state).toBe('rejected');expect(result.asset_id).toBeNull();
  });
});

/**
 * 上游地址护栏。原先钉的是 `providers.ts` 的 `openaiNextModel` / `resolveOpenAINextBase`
 * （OPENAI_NEXT_* 单一槽 + host 白名单）；远端 603f4106 把这条传输重构成用户级自定义
 * provider，两个函数连同 OPENAI_NEXT_* 一起删除，行为落到 `normalizeCustomProviderBaseUrl`。
 * 这里按新接口重钉同一组护栏，并补上 `tests/custom-provider.test.ts` 只用 `toThrow()`
 * 覆盖不到的部分：错误码与状态码、查询串/片段、不可解析地址、空白裁剪、本机 http 开关的两面。
 */
describe('custom provider base URL guard rails',()=>{
  const envFrom=(values:Record<string,string|undefined>):Env=>key=>values[key];
  const invalid=expect.objectContaining({ code:'CUSTOM_PROVIDER_URL_INVALID', status:422 });

  it('裁掉尾斜杠与粘贴进来的完整 /chat/completions，并先去掉首尾空白',()=>{
    const env=envFrom({});
    expect(normalizeCustomProviderBaseUrl('https://api.example.com/v1',env)).toBe('https://api.example.com/v1');
    expect(normalizeCustomProviderBaseUrl('https://api.example.com/v1/',env)).toBe('https://api.example.com/v1');
    expect(normalizeCustomProviderBaseUrl('https://api.example.com/v1//',env)).toBe('https://api.example.com/v1');
    expect(normalizeCustomProviderBaseUrl('https://api.example.com/v1/chat/completions',env)).toBe('https://api.example.com/v1');
    expect(normalizeCustomProviderBaseUrl('https://api.example.com/v1/chat/completions/',env)).toBe('https://api.example.com/v1');
    expect(normalizeCustomProviderBaseUrl('  https://api.example.com/v1  ',env)).toBe('https://api.example.com/v1');
  });

  it('裸 origin 不带路径时原样返回，不留尾斜杠',()=>{
    expect(normalizeCustomProviderBaseUrl('https://api.example.com',envFrom({}))).toBe('https://api.example.com');
    expect(normalizeCustomProviderBaseUrl('https://api.example.com/',envFrom({}))).toBe('https://api.example.com');
  });

  it.each([
    ['http 协议', 'http://api.example.com/v1'],
    ['带账号密码', 'https://user:pass@api.example.com/v1'],
    ['带查询串', 'https://api.example.com/v1?q=1'],
    ['带片段', 'https://api.example.com/v1#h'],
    ['不可解析', 'not a url'],
    ['相对地址', '/v1'],
  ])('拒绝 %s 的上游地址',(_label,raw)=>{
    expect(()=>normalizeCustomProviderBaseUrl(raw,envFrom({}))).toThrow(invalid);
  });

  it.each([
    ['回环 IPv4', 'https://127.0.0.1/v1'],
    ['localhost', 'https://localhost/v1'],
    ['localhost 子域', 'https://api.localhost/v1'],
    ['.local', 'https://printer.local/v1'],
    ['.internal', 'https://db.internal/v1'],
    ['十进制 IPv4', 'https://2130706433/v1'],
    ['10/8 私网', 'https://10.1.2.3/v1'],
    ['169.254 链路本地', 'https://169.254.169.254/v1'],
    ['192.168 私网', 'https://192.168.1.1/v1'],
    ['172.16/12 私网', 'https://172.20.0.1/v1'],
    ['IPv6 回环', 'https://[::1]/v1'],
    ['IPv4 映射回环', 'https://[::ffff:7f00:1]/v1'],
  ])('拒绝指向内网的 %s，避免服务端被当成内网代理',(_label,raw)=>{
    expect(()=>normalizeCustomProviderBaseUrl(raw,envFrom({}))).toThrow(invalid);
  });

  it('本机 http 只在 CUSTOM_PROVIDER_ALLOW_HTTP=1 时放行，且不放大到非本机 host',()=>{
    const on=envFrom({ CUSTOM_PROVIDER_ALLOW_HTTP:'1' });
    expect(normalizeCustomProviderBaseUrl('http://localhost:11434/v1',on)).toBe('http://localhost:11434/v1');
    expect(normalizeCustomProviderBaseUrl('http://127.0.0.1:11434/v1',on)).toBe('http://127.0.0.1:11434/v1');
    expect(normalizeCustomProviderBaseUrl('http://[::1]:11434/v1',on)).toBe('http://[::1]:11434/v1');
    // 开关只对本机生效：非本机 host 的 http 仍然要拒。
    expect(()=>normalizeCustomProviderBaseUrl('http://api.example.com/v1',on)).toThrow(invalid);
    // 开关必须是精确的 '1'，其它真值不放行。
    for (const value of [undefined,'0','true','yes']) {
      expect(()=>normalizeCustomProviderBaseUrl('http://localhost:11434/v1',envFrom({ CUSTOM_PROVIDER_ALLOW_HTTP:value }))).toThrow(invalid);
    }
  });
});
