import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {createApi} from '../supabase/functions/_shared/api.ts';
import {agentRunRequestSchema,agentRunSchema} from '../supabase/functions/_shared/agent-contract.ts';
import {sceneSchema} from '../supabase/functions/_shared/domain.ts';
import {destructiveCandidateApproval} from '../supabase/functions/_shared/agent-runner.ts';
import {chair,database,owner,scene,session,studio} from './fixtures.ts';

const settings:Record<string,string>={AGENT_CHAT_PROFILE:'minimax',MINIMAX_AGENT_TOOLS_ENABLED:'1',AGENT_CHAT_BASE_URL:'https://api.minimax.cn/v1',AGENT_CHAT_KEY:'fixture',AGENT_CHAT_MODEL:'MiniMax-M3.1-Flash'};
const reply=(id:string,name:string,args:unknown)=>Response.json({base_resp:{status_code:0},choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});

describe('destructive candidates ask before writing',()=>{
  const withChair=()=>sceneSchema.parse({...scene(),objects:[chair()]});

  it('counts a removed object and keeps additions out',()=>{
    const base=withChair();
    expect(destructiveCandidateApproval(base,{...base,objects:[]})).toMatchObject({stepId:'candidate-apply',affectedCount:1});
    expect(destructiveCandidateApproval(base,{...base,objects:[...base.objects,{...chair(),id:crypto.randomUUID()}]})).toBeNull();
    const moved=structuredClone(base);moved.objects[0]!.position={x:5,z:2};
    expect(destructiveCandidateApproval(base,moved)).toBeNull();
  });

  it('counts an asset swap on the same id',()=>{
    const base=withChair();
    const swapped=structuredClone(base);swapped.objects[0]!.assetId='asset:2c3f0a1e-0000-4000-8000-000000000001';
    expect(destructiveCandidateApproval(base,swapped)).toMatchObject({affectedCount:1});
    expect(destructiveCandidateApproval(base,swapped)?.why).toContain('先确认');
  });

  it('ignores an empty base',()=>{
    expect(destructiveCandidateApproval(scene(),scene())).toBeNull();
  });

  describe('inside the run loop',()=>{
    let f:Awaited<ReturnType<typeof database>>;
    beforeAll(async()=>{f=await database();},30000);afterAll(async()=>{await f.db.close();});

    async function run(base:ReturnType<typeof withChair>,fetcher:typeof fetch,input:{executionMode:'preview'|'direct';approval?:{stepId:string;decision:'approve'|'skip'|'cancel'};instruction?:string}){
      const project=await f.rpc(owner,'projects.create',{studioId:studio,name:'审批测试',scene:base});
      const lease=await f.rpc(owner,'lease.acquire',{projectId:project.id,sessionId:session});
      const request=agentRunRequestSchema.parse({requestId:crypto.randomUUID(),sessionId:session,generation:lease.generation,expectedRevision:0,localRevision:0,scene:base,selectedIds:[],
        instruction:input.instruction??'把中间那把椅子移走',executionMode:input.executionMode,...(input.approval?{approval:input.approval}:{})});
      const response=await createApi(f.backend,key=>settings[key],fetcher)(new Request(`https://api.test/projects/${project.id}/agent-runs`,{method:'POST',headers:{authorization:`Bearer ${owner}`,'content-type':'application/json'},body:JSON.stringify(request)}));
      expect(response.status).toBe(202);return {result:agentRunSchema.parse(await response.json()),base};
    }
    const removing=(base:{objects:{id:string}[]})=>{
      let calls=0;
      return vi.fn<typeof fetch>().mockImplementation(async(input,init)=>{
        expect(new URL(String(input)).hostname).toBe('api.minimax.cn');
        const body=JSON.parse(String(init?.body));calls+=1;
        expect(body.tools.map((tool:{function:{name:string}})=>tool.function.name)).toContain('submit_candidates');
        return reply(`call-${calls}`,'submit_candidates',{candidates:[{title:'移走一把椅子',explanation:'按你的要求移除该椅子，其余不动。',commands:[{op:'remove',id:base.objects[0]!.id}]}]});
      });
    };

    it('direct mode says it will confirm before writing',async()=>{
      const base=withChair();
      const {result}=await run(base,removing(base),{executionMode:'direct'});
      expect(result.state).toBe('complete');
      expect(result.candidates).toHaveLength(1);
      expect(result.message??'').toContain('先确认再写入');
    },30000);

    it('preview mode does not claim an approval step',async()=>{
      const base=withChair();
      const {result}=await run(base,removing(base),{executionMode:'preview'});
      expect(result.state).toBe('complete');
      expect(result.message??'').not.toContain('先确认再写入');
    },30000);

    it('an approved step stops asking',async()=>{
      const base=withChair();
      const {result}=await run(base,removing(base),{executionMode:'direct',approval:{stepId:'candidate-apply',decision:'approve'}});
      expect(result.state).toBe('complete');
      expect(result.message??'').not.toContain('先确认再写入');
    },30000);

    it('cancel finishes without calling the model or writing',async()=>{
      const base=withChair(),fetcher=vi.fn<typeof fetch>();
      const {result}=await run(base,fetcher,{executionMode:'direct',approval:{stepId:'candidate-apply',decision:'cancel'}});
      expect(fetcher).not.toHaveBeenCalled();
      expect(result.state).toBe('complete');
      expect(result.candidates).toEqual([]);
      expect(result.message??'').toContain('取消');
    },30000);
  });
});
