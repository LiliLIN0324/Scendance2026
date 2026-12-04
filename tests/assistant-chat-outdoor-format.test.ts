import {describe,expect,it,vi} from 'vitest';
import {createConversationApi} from '../supabase/functions/_shared/conversation-api.ts';
import type {Backend} from '../supabase/functions/_shared/backend.ts';

// Synthetic fixtures, NOT recordings of the 2026-12-04 production incident.
const turn={action:'zones',reply:'请核对观众区用途。',facts:{zones:[{name:'观众区',purpose:'audience',environment:'outdoor',evidence:'观众区标为室外，用于观演'}]}};
const env=(key:string)=>({CONVERSATION_API_ENABLED:'1',TOKENDANCE_API_KEY:'fixture-only'} as Record<string,string>)[key];
const backend={user:vi.fn(async()=> 'fixture-user')} as unknown as Backend;
const envelope=(content:string)=>({choices:[{finish_reason:'stop',message:{content}}]});
const sse=(content:string)=>new Response(`data: ${JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})}\n\ndata: [DONE]\n\n`,{headers:{'Content-Type':'text/event-stream'}});

describe.each([false,true])('Tokendance outdoor format, stream=%s (offline)',stream=>{
 async function run(make:()=>Response){
  const fetcher=vi.fn<typeof fetch>().mockImplementation(async()=>make());
  const response=await createConversationApi(backend,env,fetcher)(new Request(`https://local.test/conversation-api/assistant/chat${stream?'/stream':''}`,{method:'POST',headers:{Authorization:'Bearer fixture','Content-Type':'application/json'},body:JSON.stringify({message:'把观众区标为室外，用于观演，只改这个分区',history:[],provider:'tokendance',responseMode:'outdoor_v1',includeThought:true})}));
  const wire=await response.text();
  const result=stream?JSON.parse(wire.match(/event: done\ndata: ([^\n]+)/)![1]!):JSON.parse(wire);
  expect(fetcher).toHaveBeenCalledOnce();
  return result;
 }
 const contentResponse=(content:string)=>stream?sse(content):Response.json(envelope(content));
 it.each(['plain','fenced'])('accepts a strict valid turn: %s',async style=>{
  const json=JSON.stringify(turn);
  const result=await run(()=>contentResponse(style==='plain'?json:'```json\n'+json+'\n```'));
  expect(result.status).toBe('ok');expect(JSON.parse(result.answer)).toMatchObject(turn);
 });
 it.each([
  ['body_json','not JSON'],
  ['outdoor_schema',JSON.stringify({...turn,facts:{zones:[{...turn.facts.zones[0],environment:'outside'}]}})],
  ['outdoor_schema',JSON.stringify({...turn,untrusted:'PRIVATE_MARKER'})],
 ])('distinguishes %s and returns no actionable result',async(stage,content)=>{
  const warning=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try{
   expect(await run(()=>contentResponse(content))).toEqual({status:'invalid_output',answer:null});
   expect(warning).toHaveBeenCalledExactlyOnceWith('assistant_chat_failure',{slot:'tokendance',reason:'invalid_shape',stage});
   expect(JSON.stringify(warning.mock.calls)).not.toContain('PRIVATE_MARKER');
  }finally{warning.mockRestore();}
 });
 it('classifies response framing separately from model body format',async()=>{
  const warning=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try{
   const result=await run(()=>stream?new Response('data: {broken\n\n',{headers:{'Content-Type':'text/event-stream'}}):Response.json({choices:'PRIVATE_MARKER'}));
   expect(result).toEqual({status:'provider_error',answer:null});
   expect(warning).toHaveBeenCalledExactlyOnceWith('assistant_chat_failure',{slot:'tokendance',reason:stream?'invalid_json':'invalid_shape',stage:stream?'stream_event':'response_envelope'});
  }finally{warning.mockRestore();}
 });
});
