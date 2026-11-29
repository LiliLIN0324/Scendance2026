import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { database,owner,editor,outsider,studio } from './fixtures.ts';
import { createApi } from '../supabase/functions/_shared/api.ts';

describe('member avatar',()=>{
  let f:Awaited<ReturnType<typeof database>>,api:ReturnType<typeof createApi>;
  beforeAll(async()=>{f=await database();api=createApi(f.backend,key=>key==='ALLOWED_ORIGINS'?'https://app.example':undefined);},30000);
  afterAll(async()=>{await f?.db.close();});
  function req(path:string,method='GET',body?:unknown,actor:string|null=owner) {
    return api(new Request(`https://backend.example/functions/v1/scene-api${path}`,{method,
      headers:{...(actor?{Authorization:`Bearer ${actor}`}:{'X-No-Auth':'true'}),'Content-Type':'application/json',Origin:'https://app.example'},
      body:body===undefined?undefined:JSON.stringify(body)}));
  }
  const list=(actor=owner)=>req(`/studios/${studio}/members`,'GET',undefined,actor).then(async response=>await response.json() as {userId:string;avatar:string|null}[]);

  it('stores the avatar on the member row and serves it to everyone in the team',async()=>{
    const written=await req(`/studios/${studio}/members/${owner}`,'PATCH',{avatar:'03'});
    expect(written.status).toBe(200);
    expect(await written.json()).toEqual({userId:owner,avatar:'03'});
    expect((await list()).find(member=>member.userId===owner)?.avatar).toBe('03');
    // 同事读的是同一列：换头像的人不是旁观者自己。
    expect((await list(editor)).find(member=>member.userId===owner)?.avatar).toBe('03');
  });

  it('lets an editor set their own avatar and nobody else\'s',async()=>{
    expect((await req(`/studios/${studio}/members/${editor}`,'PATCH',{avatar:'05'},editor)).status).toBe(200);
    expect((await list()).find(member=>member.userId===editor)?.avatar).toBe('05');
    expect((await req(`/studios/${studio}/members/${owner}`,'PATCH',{avatar:'07'},editor)).status).toBe(403);
    expect((await req(`/studios/${studio}/members/${editor}`,'PATCH',{avatar:'07'},owner)).status).toBe(403);
    expect((await list()).find(member=>member.userId===owner)?.avatar).toBe('03');
  });

  it('clears back to the default and rejects shapes the column would refuse',async()=>{
    expect(await (await req(`/studios/${studio}/members/${owner}`,'PATCH',{avatar:null})).json()).toEqual({userId:owner,avatar:null});
    expect((await list()).find(member=>member.userId===owner)?.avatar).toBeNull();
    expect((await req(`/studios/${studio}/members/${owner}`,'PATCH',{avatar:'../etc/passwd'})).status).toBe(400);
    expect((await req(`/studios/${studio}/members/${owner}`,'PATCH',{avatar:'x'.repeat(40)})).status).toBe(400);
    expect((await req(`/studios/${studio}/members/${owner}`,'PATCH',{avatar:'03',displayName:'改名'})).status).toBe(400);
    expect((await req(`/studios/${studio}/members/not-a-uuid`,'PATCH',{avatar:'03'})).status).toBe(400);
    // 越过 HTTP 直接进 RPC 也要挡住：列上的 check 是最后一道。
    await expect(f.rpc(owner,'studios.members.avatar',{studioId:studio,userId:owner,avatar:'BAD ID'})).rejects.toThrow('INVALID_AVATAR');
  });

  it('keeps the write behind membership and login',async()=>{
    expect((await req(`/studios/${studio}/members/${outsider}`,'PATCH',{avatar:'01'},outsider)).status).toBe(404);
    expect((await req(`/studios/${studio}/members/${owner}`,'PATCH',{avatar:'01'},null)).status).toBe(401);
  });
});
