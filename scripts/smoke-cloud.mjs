import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';

// This writes an evidence project/asset, but never calls an AI or generation endpoint.
if(!process.argv.includes('--write') || !process.argv.includes('--remote')) {
  console.error('Usage: node --env-file=.env.smoke.local scripts/smoke-cloud.mjs --write --remote');
  process.exit(1);
}
const check=(condition,label)=>{if(!condition)throw new Error(`QA: ${label}`);};
const edge=existsSync('.env.edge.local')?parseEnv(readFileSync('.env.edge.local','utf8')):{};
const required=name=>{check(!!process.env[name],`missing ${name}`);return process.env[name];};
let projectId,temporaryUserId,admin,ownerToken,editorToken,studioId;
const temporaryUsers=[];
const leases=[],shares=[],checks=[],cleanupIssues=[];
let request,failure;
try {
  const url=required('SUPABASE_URL').replace(/\/$/,'');
  check(new URL(url).protocol==='https:','remote Supabase URL must use HTTPS');
  const publishable=required('SUPABASE_PUBLISHABLE_KEY');
  const origin=(edge.ALLOWED_ORIGINS??process.env.ALLOWED_ORIGINS??edge.PUBLIC_APP_URL??process.env.PUBLIC_APP_URL??'').split(',')[0].trim();
  check(!!origin && new URL(origin).origin===origin,'configure a valid allowed origin');
  const options={auth:{persistSession:false,autoRefreshToken:false}};
  admin=createClient(url,required('SUPABASE_SERVICE_ROLE_KEY'),options);
  const owner=createClient(url,publishable,options),editor=createClient(url,publishable,options);
  async function login(client,email,password) {
    const {data,error}=await client.auth.signInWithPassword({email,password});
    check(!error && !!data.session && !!data.user,'Auth password login');
    return {token:data.session.access_token,userId:data.user.id};
  }
  // 路线①：service_role 自建一对一次性账号与独立临时工作室，不使用既有日常账号密码。
  // 前置：Confirm email 需临时关闭（开启时 admin 建号首登不发 session），跑完开回。
  studioId=randomUUID();
  const ownerEmail=`scene-qa-owner-${randomUUID()}@example.com`;
  const editorEmail=`scene-qa-editor-${randomUUID()}@example.com`;
  const ownerPassword=`Aa9!${randomBytes(24).toString('base64url')}`;
  const editorPassword=`Aa9!${randomBytes(24).toString('base64url')}`;
  const createdOwner=await admin.auth.admin.createUser({email:ownerEmail,password:ownerPassword,email_confirm:true});
  check(!createdOwner.error && !!createdOwner.data.user,'temporary owner creation');
  temporaryUsers.push({id:createdOwner.data.user.id,email:ownerEmail});
  const createdEditor=await admin.auth.admin.createUser({email:editorEmail,password:editorPassword,email_confirm:true});
  check(!createdEditor.error && !!createdEditor.data.user,'temporary editor creation');
  temporaryUsers.push({id:createdEditor.data.user.id,email:editorEmail});
  const provision=await admin.rpc('provision_demo_studio',{p_studio:studioId,p_name:`云端验收临时工作室 ${new Date().toISOString()}`,p_owner:createdOwner.data.user.id,p_editor:createdEditor.data.user.id});
  check(!provision.error && !!provision.data,'temporary studio provisioning');
  const ownerAuth=await login(owner,ownerEmail,ownerPassword);
  const editorAuth=await login(editor,editorEmail,editorPassword);
  ownerToken=ownerAuth.token;editorToken=editorAuth.token;
  check(ownerAuth.userId!==editorAuth.userId,'two distinct Auth accounts');checks.push('一次性临时双账号登录');
  request=async(path,{method='GET',body,token=ownerToken,requestOrigin=origin,contentType='application/json'}={})=>{
    const headers={Origin:requestOrigin};
    if(token)headers.Authorization=`Bearer ${token}`;
    if(body!==undefined)headers['Content-Type']=contentType;
    const response=await fetch(`${url}/functions/v1/scene-api${path}`,{
      method,headers,body:body===undefined?undefined:contentType==='application/json'?JSON.stringify(body):body,
      redirect:'error',signal:AbortSignal.timeout(30_000),
    });
    let data;try {data=await response.json();} catch {throw new Error('QA: API did not return JSON');}
    return {status:response.status,data};
  };
  check((await request('/health',{token:null})).status===200,'health');
  check((await request('/projects',{token:null})).status===401,'anonymous project request');
  check((await request('/projects',{requestOrigin:'https://forbidden-qa.invalid'})).status===403,'CORS rejection');
  for(const token of [ownerToken,editorToken]) {
    const result=await request('/studios',{token});
    check(result.status===200 && result.data.some(s=>s.id===studioId),'demo studio membership');
  }
  checks.push('健康、匿名鉴权、CORS、成员关系');
  const scene={schemaVersion:1,venue:{shape:'rectangle',width:12,depth:10,height:3,entrances:[]},objects:[],camera:'overview',lighting:'neutral'};
  const created=await request('/projects',{method:'POST',body:{studioId,name:`云端验收 ${new Date().toISOString()}`,scene}});
  check(created.status===201 && !!created.data.id,'project creation');projectId=created.data.id;
  const path=`/projects/${projectId}`;
  const outsiderEmail=`scene-qa-outsider-${randomUUID()}@example.com`,outsiderPassword=`Aa9!${randomBytes(24).toString('base64url')}`;
  const outsider=await admin.auth.admin.createUser({email:outsiderEmail,password:outsiderPassword,email_confirm:true});
  check(!outsider.error && !!outsider.data.user,'temporary non-member creation');temporaryUserId=outsider.data.user.id;
  temporaryUsers.push({id:temporaryUserId,email:outsiderEmail});
  const outsiderAuth=await login(createClient(url,publishable,options),outsiderEmail,outsiderPassword);
  check((await request(path,{token:outsiderAuth.token})).status===404,'non-member project isolation');checks.push('真实非成员账号隔离');
  const sessionIds=[randomUUID(),randomUUID()];
  const raced=await Promise.all(sessionIds.map(sessionId=>request(`${path}/lease/acquire`,{method:'POST',body:{sessionId}})));
  check(raced.filter(r=>r.status===200).length===1,'one lease winner across independent HTTP requests');
  const winner=raced.findIndex(r=>r.status===200),loser=raced[1-winner];
  check([409,429].includes(loser.status) && loser.data.error?.code==='LEASE_BUSY','second session rejected');
  const lease={sessionId:sessionIds[winner],generation:raced[winner].data.generation};
  leases.push({token:ownerToken,body:lease});
  const busy=await request(`${path}/lease/acquire`,{method:'POST',token:editorToken,body:{sessionId:randomUUID()}});
  check([409,429].includes(busy.status) && busy.data.error?.code==='LEASE_BUSY','second member rejected');
  check((await request(`${path}/lease/renew`,{method:'POST',body:lease})).status===200,'lease renewal');checks.push('双会话并发租约、第二成员冲突、续期');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aA9sAAAAASUVORK5CYII=','base64');
  const upload=await request('/assets/floorplan',{method:'POST',body:png,contentType:'image/png'});
  check(upload.status===201 && !!upload.data.id,'private floorplan upload');
  const asset=upload.data;
  const signed=await request(`/assets/${asset.id}/url`,{method:'POST'});
  check(signed.status===200 && typeof signed.data.url==='string','asset URL authorization');
  const download=await fetch(signed.data.url,{redirect:'error',signal:AbortSignal.timeout(30_000)});
  check(download.ok && Buffer.from(await download.arrayBuffer()).equals(png),'real signed storage download bytes');
  const privatePath=`${ownerAuth.userId}/${asset.id}/${asset.sha256}.${asset.format}`;
  const unsigned=await fetch(`${url}/storage/v1/object/scene-assets/${privatePath}`,{headers:{apikey:publishable},redirect:'error',signal:AbortSignal.timeout(30_000)});
  check([400,401,403,404].includes(unsigned.status),'private storage must reject unsigned anonymous download');await unsigned.body?.cancel();
  check((await request(`/assets/${asset.id}/url`,{method:'POST',token:editorToken})).status===404,'unreferenced personal asset isolation');
  checks.push('私有 Storage 上传、真实签名字节下载、匿名拒绝');
  scene.venue.floorplanAssetId=asset.id;
  // 现行 original-scene 复核守卫：普通保存只接受已核验投影场景，物件 notes 必须为空；
  // 带非空备注的场景只能经 /original-scene/reviews 复核 apply 入库，普通保存路径构造不出。
  scene.objects=[{id:randomUUID(),materialId:'chair',position:{x:3,z:3},rotation:0,size:{width:0.5,depth:0.5,height:0.85},color:'#ffffff',locked:false,notes:''}];
  const saveBody={...lease,expectedRevision:0,scene};
  // 干净场景过前置守卫后，由成员/可见性隔离对非成员回 404 PROJECT_NOT_FOUND。
  check((await request(`${path}/scene`,{method:'PUT',body:saveBody,token:outsiderAuth.token})).status===404,'non-member cannot save');
  const saved=await request(`${path}/scene`,{method:'PUT',body:saveBody});
  check(saved.status===200 && saved.data.revision===1,'scene save');
  check((await request(`${path}/scene`,{method:'PUT',body:saveBody})).status===409,'old revision conflict');
  check((await request(`/assets/${asset.id}/url`,{method:'POST',token:editorToken})).status===200,'referenced project asset access');
  const reopened=await request(path,{token:editorToken});
  check(reopened.status===200 && reopened.data.scene.venue.floorplanAssetId===asset.id && reopened.data.materials[0]?.quantity===1,'cloud reopen and materials');checks.push('保存重开、旧版本拒绝、物料汇总、资产引用授权');
  const published=await request(`${path}/publish`,{method:'POST',body:{expectedRevision:1}});
  check(published.status===201 && !!published.data.shareId && !!published.data.token,'publication');shares.push(published.data.shareId);
  const shareBody={token:published.data.token};
  const shared=await request('/share/read',{method:'POST',token:null,body:shareBody});
  check(shared.status===200 && shared.data.scene.objects.length===1,'anonymous publication read');
  // 私密物件备注不进普通保存；发布快照的私密备注隐藏由 tests/api.test.ts 的发布读用例覆盖。
  check(!shared.data.scene.venue.floorplanAssetId && shared.data.assets.length===0,'floorplan reference and private assets omitted from publication');
  const draft={...scene,objects:[]};
  check((await request(`${path}/scene`,{method:'PUT',body:{...lease,expectedRevision:1,scene:draft}})).status===200,'later draft save');
  const immutable=await request('/share/read',{method:'POST',token:null,body:shareBody});
  check(immutable.status===200 && immutable.data.revision===1 && immutable.data.scene.objects.length===1,'published snapshot remains immutable');checks.push('匿名发布、发布版本与草稿隔离');
  check((await request(`${path}/lease/release`,{method:'POST',body:lease})).status===200,'owner lease release');leases.length=0;
  const editorSession=randomUUID();
  const acquired=await request(`${path}/lease/acquire`,{method:'POST',token:editorToken,body:{sessionId:editorSession}});
  check(acquired.status===200 && acquired.data.revision===2 && acquired.data.scene.objects.length===0,'handoff loads newest scene');
  const editorLease={sessionId:editorSession,generation:acquired.data.generation};leases.push({token:editorToken,body:editorLease});
  check((await request(`${path}/scene`,{method:'PUT',body:{...lease,expectedRevision:2,scene}})).status===409,'previous owner lease cannot save');
  const editorSaved=await request(`${path}/scene`,{method:'PUT',token:editorToken,body:{...editorLease,expectedRevision:2,scene}});
  check(editorSaved.status===200 && editorSaved.data.revision===3,'editor saves after handoff');checks.push('双账号交接与旧租约写入拒绝');
  check((await request(`${path}/shares/${published.data.shareId}`,{method:'DELETE'})).status===200,'share revocation');
  check((await request('/share/read',{method:'POST',token:null,body:shareBody})).status===404,'new reads rejected after revocation');checks.push('撤销后匿名新访问拒绝');
} catch(error) {
  failure=error instanceof Error && error.message.startsWith('QA: ')?error.message:'云端验收失败；已隐藏底层响应与凭据。';
} finally {
  for(const shareId of shares) {
    try {check((await request(`/projects/${projectId}/shares/${shareId}`,{method:'DELETE'})).status===200,'cleanup share');} catch {cleanupIssues.push('分享撤销失败');}
  }
  for(const lease of leases) {
    try {const result=await request(`/projects/${projectId}/lease/release`,{method:'POST',token:lease.token,body:lease.body});check(result.status===200 || result.status===409,'cleanup lease');} catch {cleanupIssues.push('租约释放失败（最长90秒后过期）');}
  }
  for(const u of temporaryUsers) {
    try {const result=await admin.auth.admin.deleteUser(u.id);check(!result.error,`cleanup temporary user ${u.email}`);}
    catch {cleanupIssues.push(`临时账号残留待管理员清库：${u.email} (${u.id})`);}
  }
  // 临时工作室下的项目/发布行受外键与不可变发布 trigger 约束，脚本层无法物理强删；
  // 标识随输出回传，由管理员事后在库内统一清理，不在此冒充已清。
}
console.log(JSON.stringify({passed:!failure,ok:!failure && !cleanupIssues.length,projectId,temporaryStudioId:studioId,temporaryUsers:temporaryUsers.map(u=>({email:u.email,id:u.id})),checks,error:failure,cleanupIssues,evidence:'passed 表示业务断言链全部通过；ok 仅在断言通过且无残留时为真。验收项目与资产保留；临时工作室/账号/项目若受外键或不可变发布残留，按 temporaryStudioId 与 temporaryUsers 标识由管理员事后清库；未调用付费模型。'},null,2));
if(failure || cleanupIssues.length)process.exitCode=1;
