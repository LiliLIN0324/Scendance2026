import { describe, expect, it } from 'vitest';
import { sitePlanDataSchema } from '../../../../supabase/functions/_shared/site-plan';
import { validateWorkflowPlan } from './outdoor-agent-planning';
import { outdoorCorridorStrips, outdoorRingsOverlap } from './outdoor-event-logic';
import { planRingsOverlap } from './site-plan-editing';
import { facilityFootprintRing, facilityPlacementIssues } from './site-plan-facilities';
import { applyModelPlaceSteps, proposeWeddingLayout } from './wedding-layout';
import { buildDesignSummary } from './outdoor-design-summary';
import { weddingDesignRequest } from './wedding-request';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

const rect=(w:number,s:number,e:number,n:number)=>[{x:w,y:s},{x:e,y:s},{x:e,y:n},{x:w,y:n}];
const venue=(size=70):SitePlanData=>({schemaVersion:1,boundary:rect(0,0,size,size),zones:[],facilities:[],routes:[],nodes:[],workers:[]});
const brief={event:'户外婚礼',guests:60,zones:[],items:[],people:[]};
const draft=(plan:SitePlanData,extra:Partial<Parameters<typeof proposeWeddingLayout>[0]>={})=>proposeWeddingLayout({plan,brief,library:[],signal:new AbortController().signal,...extra});

describe('场景驱动的婚礼空间规划',()=>{
  it('60人默认6桌10席，仪式焦点、中央通道和桌椅组团通过生产确认门',async()=>{
    const base=venue(),report=await draft(base);
    expect(report.plan.zones).toHaveLength(6);
    expect(new Set(report.plan.zones.map(z=>z.name)).size).toBe(6);
    expect(report.quantities.find(q=>q.role==='宴席圆桌')).toMatchObject({requested:6,placed:6});
    expect(report.checks).toMatchObject({collisions:0,boundary:0,obstacles:0,corridors:0,ceremonySeats:60,banquetSeats:60,access:'pending',safety:'unverified'});
    const arch=report.plan.facilities.find(f=>f.name==='仪式背景 1')!;
    const chairs=report.plan.facilities.filter(f=>f.name.startsWith('观礼椅'));
    expect(chairs.every(chair=>Math.abs(chair.position.x-arch.position.x)>1.75)).toBe(true);
    for(const chair of chairs){
      const angle=chair.rotationDeg*Math.PI/180,dx=arch.position.x-chair.position.x,dy=arch.position.y-chair.position.y;
      expect((-Math.sin(angle)*dx+Math.cos(angle)*dy)/Math.hypot(dx,dy)).toBeCloseTo(1);
    }
    for(let n=1;n<=6;n++)expect(report.plan.facilities.filter(f=>f.name.startsWith(`宴席 ${n} 桌 `))).toHaveLength(10);
    expect(()=>sitePlanDataSchema.parse(report.plan)).not.toThrow();
    expect(()=>validateWorkflowPlan(base,report.plan)).not.toThrow();
    expect(base.facilities).toHaveLength(0);
  });

  it('保留既有仪式区时，中央通道尾段也避开真实障碍，不直穿障碍补线', async () => {
    const plan = venue();
    plan.zones = [{ id: crypto.randomUUID(), name: '仪式观礼区', semantic: 'audience',
      purpose: 'audience', environment: 'outdoor', polygon: rect(12, 40, 58, 66), notes: '' }];
    const obstacle = rect(33, 48, 37, 54);
    const report = await draft(plan, { hardBlocks: [obstacle] });
    const route = report.plan.routes.find((item) => item.name === '婚礼·宾客主通道');
    expect(route).toBeDefined();
    expect(outdoorCorridorStrips(route!.points, route!.widthM!).some((strip) =>
      outdoorRingsOverlap(strip, obstacle),
    )).toBe(false);
    const summary = buildDesignSummary(report);
    expect(summary.reasons.join(' ')).toContain('宾客主通道绕开中轴障碍');
    expect(summary.preview?.routeObstacles).toContainEqual(obstacle);
    expect(summary.preview?.routes.find((item) => item.id === route!.id)?.points).toEqual(route!.points);
  });

  it('附图入口在北侧：接驳点取北沿中点、主通道随之起算，且不登记成真实门',async()=>{
    const base=venue(70),report=await draft(base,{imageEntrance:'north'});
    expect(report.site.entrance).toMatchObject({confirmed:false,source:'image'});
    expect(report.site.entrance.name).toContain('附图入口（北侧');
    expect(report.site.entrance.position.x).toBeCloseTo(35,0);
    expect(report.site.entrance.position.y).toBeCloseTo(70,0);
    expect(report.notes.some(note=>note.includes('按附图定为北侧（未核对）'))).toBe(true);
    expect(report.reachability.entranceToCeremonyM).toBeGreaterThan(0);
    // 只把方向当假设：不新增节点、不冒充已核验出入口。
    expect(report.plan.nodes).toHaveLength(0);
    // 与默认南侧假设的走线不同：入口在南时接驳点贴南沿。
    const south=await draft(base);
    expect(south.site.entrance.position.y).toBeLessThan(5);
    expect(south.notes.some(note=>note.includes('入场侧暂按南侧起稿'))).toBe(true);
  });

  it('地图上唯一的来宾入口改变主通道的起点，但不会登记成真实门',async()=>{
    const base=venue(70);
    const position={x:22,y:69};
    const report=await draft(base,{mappedEntrances:[{id:'osm:node/1',name:'北门',position}]});
    expect(report.site.entrance).toMatchObject({confirmed:false,source:'map',position});
    expect(report.plan.routes.find(route=>route.name.includes('主通道'))?.points[0]).toEqual(position);
    expect(report.plan.nodes).toEqual(base.nodes);
    expect(report.plan.annotations?.find(note=>note.name==='婚礼起稿假设')?.text).toContain('北门');
    expect(report.notes.join('')).toContain('待现场核对');
  });

  it('多个地图入口不猜主门，已确认的画布入口优先',async()=>{
    const base=venue(70);
    const mappedEntrances=[
      {id:'osm:node/1',name:'北门',position:{x:20,y:69}},
      {id:'osm:node/2',name:'西门',position:{x:1,y:30}},
    ];
    const ambiguous=await draft(base,{mappedEntrances});
    expect(ambiguous.site.entrance.source).toBe('assumption');
    expect(ambiguous.notes.join('')).toContain('2 处地图入口');
    const node={id:crypto.randomUUID(),kind:'entry' as const,name:'确认南门',position:{x:35,y:1},verification:'user-confirmed' as const,notes:''};
    const confirmed=await draft({...base,nodes:[node]},{mappedEntrances});
    expect(confirmed.site.entrance).toMatchObject({confirmed:true,source:'node',name:'确认南门'});
  });

  it('凹形斜边场地：分区矩形全部落进红线，不在应用阶段被「分区越出」拦死',async()=>{
    // 斜边 (100,60)→(64,100)（斜率 0.9，与 0.5m 网格错位）：可布置域按行中心线采样、
    // 格块按格心收录并沿格边拼装，斜边处合并矩形角点戳出红线——修复前必现
    // 「分区越出已确认活动边界」整轮拦死；修复后每块连续区域先钳回红线内。
    const jagged=[{x:0,y:0},{x:100,y:0},{x:100,y:60},{x:64,y:100},{x:0,y:100}];
    const plan:SitePlanData={schemaVersion:1,boundary:jagged,zones:[],facilities:[],routes:[],nodes:[],workers:[]};
    const report=await draft(plan);
    expect(report.plan.zones.length).toBeGreaterThan(0);
    for(const zone of report.plan.zones)expect(facilityPlacementIssues(zone.polygon,jagged),'分区 '+zone.name).toHaveLength(0);
    expect(()=>validateWorkflowPlan(plan,report.plan)).not.toThrow();
  });

  it('道路走廊从可布置域里扣掉：分区不压车行道',async()=>{
    // 2026-12-01 用户指令「道路需要第一时间进入场地」：原先婚礼布局只扣建筑与水域，
    // 横穿场地的车行道算空地，六个分区直接叠在路上。
    const base=venue(70);
    const plain=await draft(base);
    const road=[[{x:0,y:34},{x:70,y:34}]];
    const report=await draft(base,{corridorLines:road});
    expect(report.site.placeableAreaM2).toBeLessThan(plain.site.placeableAreaM2);
    expect(report.plan.zones.length).toBeGreaterThan(0);
    for(const strip of outdoorCorridorStrips(road[0]!,3))
      for(const zone of report.plan.zones)
        expect(planRingsOverlap(zone.polygon,strip),'分区 '+zone.name).toBe(false);
    expect(()=>validateWorkflowPlan(base,report.plan)).not.toThrow();
  });

  it('模型放置步骤：界内步落位、越界步被拒如实上报、界内冲突步被拒',async()=>{
    // docs/49 F1：placeSteps 逐条过安全门（红线/占地冲突），被拒不改画布、如实上报。
    const plan:SitePlanData={schemaVersion:1,boundary:rect(0,0,70,70),zones:[{id:crypto.randomUUID(),name:'仪式观礼区',purpose:'performance',semantic:'stage',environment:'outdoor',polygon:rect(5,5,60,60),notes:''}],facilities:[],routes:[],nodes:[],workers:[]};
    const steps=[
      { note:'花拱门放仪式区中心偏北', role:'arch' as const, zone:'仪式观礼区', position:{x:30,y:20}, evidence:'用户要求仪式为主' },
      { note:'越界的签到台', role:'welcome-table' as const, position:{x:200,y:200}, evidence:'压测' },
      { note:'与拱门重叠的合影背景', role:'photo' as const, zone:'仪式观礼区', position:{x:30,y:20}, evidence:'压测' },
    ];
    const result=applyModelPlaceSteps({ plan, steps, library: [] });
    expect(result.applied).toHaveLength(1);
    expect(result.rejected).toHaveLength(2);
    expect(result.rejected[0]!.reason).toContain('越出');
    expect(result.rejected[1]!.reason).toContain('冲突');
    const placed=result.plan.facilities.at(-1)!;
    expect(facilityPlacementIssues(facilityFootprintRing(placed),plan.boundary)).toHaveLength(0);
    expect(placed.notes).toContain('模型放置步骤');
    expect(()=>validateWorkflowPlan(plan,result.plan)).not.toThrow();
  });

  it('已有分区横跨地图道路：保留分区，但所有新增物料避开车道',async()=>{
    const plan=venue();
    plan.zones=[{id:crypto.randomUUID(),name:'仪式观礼区',purpose:'audience',semantic:'audience',environment:'outdoor',polygon:rect(5,5,65,65),notes:''}];
    const initial=await draft(plan);
    const y=initial.plan.facilities.find(facility=>facility.name.startsWith('观礼椅'))!.position.y;
    const road=[{x:0,y},{x:70,y}];
    const report=await draft(plan,{corridorLines:[road],corridorWidthM:6});
    expect(report.plan.zones[0]).toEqual(plan.zones[0]);
    expect(report.checks.ceremonySeats).toBeGreaterThan(0);
    expect(report.checks.ceremonySeats).toBeLessThan(initial.checks.ceremonySeats);
    expect(report.checks.obstacles).toBe(0);
    for(const facility of report.plan.facilities)
      expect(outdoorCorridorStrips(road,6).some(strip=>outdoorRingsOverlap(facilityFootprintRing(facility),strip)),facility.name).toBe(false);
  });

  it('模型补摆必须避开已知场地障碍和通道，且整个占地要在指定分区内',()=>{
    const plan=venue();
    plan.zones=[{id:crypto.randomUUID(),name:'仪式观礼区',purpose:'performance',semantic:'stage',environment:'outdoor',polygon:rect(5,5,60,60),notes:''}];
    plan.buildings=[{id:'building:1',points:rect(8,8,12,12)}];
    plan.routes=[{id:crypto.randomUUID(),name:'宾客通道',kind:'pedestrian',widthM:3,oneWay:false,points:[{x:35,y:5},{x:35,y:55}],notes:''}];
    const before=structuredClone(plan);
    const coordinates=[
      ['建筑',10,10], ['障碍',20,20], ['场地道路',45,22], ['通道',35,45],
      ['分区',60,56], ['空地',49,49],
    ] as const;
    const result=applyModelPlaceSteps({
      plan,library:[],hardBlocks:[rect(18,18,22,22)],
      corridorLines:[[{x:0,y:20},{x:70,y:20}]],corridorWidthM:6,
      steps:coordinates.map(([note,x,y])=>({note,role:'arch',zone:'仪式观礼区',position:{x,y},evidence:'测试场地'})),
    });
    expect(result.rejected.map(({note})=>note)).toEqual(['建筑','障碍','场地道路','通道','分区']);
    expect(result.rejected.every(({note,reason})=>reason.includes(note))).toBe(true);
    expect(result.plan.facilities.map(({position})=>position)).toEqual([{x:49,y:49}]);
    expect(plan).toEqual(before);
  });

  it('拥挤旧分区重排会尝试替代组织，完整保留原方案',async()=>{
    const plan=venue();plan.zones=[{id:crypto.randomUUID(),name:'仪式区',purpose:'audience',semantic:'audience',environment:'outdoor',polygon:rect(1,1,3,3),notes:''}];
    plan.facilities=[{id:crypto.randomUUID(),templateId:'old-chair',name:'旧观礼椅',zoneId:plan.zones[0].id,position:{x:2,y:2},rotationDeg:0,size:{width:0.5,depth:0.55},notes:''}];
    const original=structuredClone(plan),report=await draft(plan,{optimize:true});
    expect(plan).toEqual(original);expect(report.originalPlan).toEqual(original);
    expect(report.plan.facilities.some(f=>f.id===original.facilities[0].id)).toBe(false);
    expect(report.checks.ceremonySeats).toBe(60);expect(report.checks.banquetSeats).toBe(60);
    expect(()=>validateWorkflowPlan(plan,report.plan)).not.toThrow();
    expect(report.notes.join(' ')).toContain('自动比较 2 版');
    // 差异信息四个维度都要能核对：旧分区与旧椅子被换掉、新分区与通道新增，不就地改对象。
    expect(report.diff.zones.removed).toBeGreaterThanOrEqual(1);
    expect(report.diff.zones.added).toBeGreaterThanOrEqual(1);
    expect(report.diff.facilities.removed).toBeGreaterThanOrEqual(1);
    expect(report.diff.facilities.added).toBeGreaterThanOrEqual(1);
    expect(report.diff.routes.added).toBeGreaterThanOrEqual(1);
    expect(report.diff.facilities.changed+report.diff.zones.changed+report.diff.routes.changed).toBe(0);
    expect(report.diff.unchanged).toBe(false);
  });

  it('面积不足如实报告差额，不缩小物件或降低人数、不伪造入口',async()=>{
    const report=await draft(venue(16));
    expect(report.checks.target).toBe(60);expect(report.checks.banquetSeats).toBeLessThan(60);
    expect(report.plan.nodes).toEqual([]);
    expect(report.notes.join(' ')).toContain('差');expect(report.notes.join(' ')).toContain('待核对');
    expect(report.checks.collisions+report.checks.boundary+report.checks.obstacles+report.checks.corridors).toBe(0);
  });

  it('避开已知建筑/水域及全宽通道，匹配真实尺寸，拒绝把长桌冒充圆桌',async()=>{
    const block=rect(5,40,15,53),base=venue();
    const report=await draft(base,{hardBlocks:[block],library:[{id:'long-table',name:'长餐桌',source:'personal',width:2,depth:0.8,height:0.8,available:true,modelSlug:'long-table'}]});
    expect(report.plan.facilities.some(f=>f.sourceAssetId==='long-table'&&f.name.startsWith('宴席圆桌'))).toBe(false);
    for(const facility of report.plan.facilities){
      const ring=facilityFootprintRing(facility);
      expect(outdoorRingsOverlap(ring,block)).toBe(false);
      expect(report.plan.routes.some(r=>outdoorCorridorStrips(r.points,r.widthM??3).some(strip=>outdoorRingsOverlap(strip,ring)))).toBe(false);
    }
    expect(()=>validateWorkflowPlan(base,report.plan)).not.toThrow();
  });

  it('两版候选各带各的布局、数量与差异：比较时不能拿推荐版当另一版',async()=>{
    const report=await draft(venue());
    expect(report.candidates).toHaveLength(2);
    const [first,second]=report.candidates;
    // 每版有自己的 plan（不是同一份引用）与自己的数量 / 动线自检 / 差异。
    expect(first.plan).not.toBe(second.plan);
    expect(first.quantities).toBeDefined();
    expect(first.reachability).toBeDefined();
    expect(first.diff).toBeDefined();
    // 差异是「这一版对原始方案」的差异：原方案没有物件，所以新增数等于这一版自己的物件数。
    expect(first.diff.facilities.added).toBe(first.plan.facilities.length);
    expect(second.diff.facilities.added).toBe(second.plan.facilities.length);
    // 取舍文案里的数必须来自这一版自己的指标。
    expect(first.tradeoffs.join(' ')).toContain(`仪式区 ${first.metrics.ceremonyZoneM2} ㎡`);
    expect(second.tradeoffs.join(' ')).toContain(`仪式区 ${second.metrics.ceremonyZoneM2} ㎡`);
    // 推荐版就是 report.plan 本身。
    const recommended=report.candidates.find(candidate=>candidate.id===report.recommendedId)!;
    expect(recommended.plan).toBe(report.plan);
  });

  it('缺人数使用标记的60人假设；取消请求中止候选生成',async()=>{
    const report=await draft(venue(),{brief:{event:'户外婚礼',zones:[],items:[],people:[]}});
    expect(report.checks.target).toBe(60);expect(report.notes.join(' ')).toContain('人数未给定');
    const controller=new AbortController();controller.abort();
    await expect(draft(venue(),{signal:controller.signal})).rejects.toThrow();
  });
});

it('明确婚礼规划请求走本地设计能力；问句和否定不会触发写入',()=>{
  expect(weddingDesignRequest('请重新布置60人户外婚礼，不需要等待参数',undefined,venue())).toMatchObject({action:'design-event',facts:{guests:{value:60}}});
  expect(weddingDesignRequest('这里做60人婚礼，先出一版',undefined,venue())).toMatchObject({action:'design-event',facts:{guests:{value:60}}});
  expect(weddingDesignRequest('不知道仪式区怎么规划？','婚礼',venue())).toBeNull();
  expect(weddingDesignRequest('不要重新规划婚礼','婚礼',venue())).toBeNull();
});

describe('场地组织与候选取舍',()=>{
  const concave=():SitePlanData=>({schemaVersion:1,
    boundary:[{x:0,y:0},{x:40,y:0},{x:40,y:20},{x:20,y:20},{x:20,y:40},{x:0,y:40}],
    zones:[],facilities:[],routes:[],nodes:[],workers:[]});

  it('凹形场地：分区落在两臂而非外接矩形，桌椅不进入凹口且满员',async()=>{
    const notch=rect(20,20,40,40),report=await draft(concave());
    expect(report.site.usableRects).toBeGreaterThanOrEqual(2);
    expect(report.plan.zones).toHaveLength(6);
    for(const zone of report.plan.zones){
      // 凹口在边界之外：分区贴凹口边可以，进入凹口不行（贴边不算重叠）。
      expect(planRingsOverlap(zone.polygon,notch)).toBe(false);
      expect(facilityPlacementIssues(zone.polygon,report.plan.boundary)).toHaveLength(0);
    }
    for(let i=0;i<report.plan.zones.length;i++)for(let j=i+1;j<report.plan.zones.length;j++)
      expect(planRingsOverlap(report.plan.zones[i]!.polygon,report.plan.zones[j]!.polygon)).toBe(false);
    for(const facility of report.plan.facilities){
      expect(planRingsOverlap(facilityFootprintRing(facility),notch)).toBe(false);
      expect(facilityPlacementIssues(facilityFootprintRing(facility),report.plan.boundary)).toHaveLength(0);
    }
    expect(report.site.entrance.confirmed).toBe(false);
    // 多块连续区域时宴席留在入口侧、仪式放到最远处，宾客不用穿过背景去吃饭。
    const centerY=(ring:typeof report.plan.zones[number]['polygon'])=>ring.reduce((sum,point)=>sum+point.y,0)/ring.length;
    expect(centerY(report.plan.zones.find(zone=>zone.name==='宴席区')!.polygon))
      .toBeLessThan(centerY(report.plan.zones.find(zone=>zone.name==='仪式观礼区')!.polygon));
    expect(report.quantities.find(item=>item.role==='仪式背景')!.placed).toBe(1);
    expect(report.checks).toMatchObject({status:'ready',hardConflicts:0,ceremonySeats:60,banquetSeats:60});
    expect(()=>validateWorkflowPlan(concave(),report.plan)).not.toThrow();
  });

  it('含建筑场地：分区、桌椅与通道都不进入建筑足迹，可用面积如实扣减',async()=>{
    const building=rect(25,25,45,45),base=venue();
    base.buildings=[{id:'b1',name:'既有建筑',points:building}];
    const report=await draft(base);
    expect(report.site.placeableAreaM2).toBeLessThan(4800);
    for(const zone of report.plan.zones)expect(planRingsOverlap(zone.polygon,building)).toBe(false);
    for(const facility of report.plan.facilities)expect(outdoorRingsOverlap(facilityFootprintRing(facility),building)).toBe(false);
    for(const route of report.plan.routes)
      expect(outdoorCorridorStrips(route.points,route.widthM??3).some(strip=>outdoorRingsOverlap(strip,building))).toBe(false);
    expect(report.checks).toMatchObject({status:'ready',obstacles:0,boundary:0,collisions:0,corridors:0});
    expect(report.checks.ceremonySeats).toBe(60);
    // 建筑背后那一块仍要能沿中轴进人：主通道不能从坐席里斜着穿过去。
    const main=report.plan.routes.find(route=>route.name==='婚礼·宾客主通道')!;
    const last=main.points.at(-1)!,before=main.points.at(-2)!;
    expect(Math.abs(last.x-before.x)).toBeLessThan(0.3);
    expect(()=>sitePlanDataSchema.parse(report.plan)).not.toThrow();
  });

  it('狭小场地：按完整桌椅组落位，容量不足写差额而不是缩小目标',async()=>{
    const report=await draft(venue(22));
    const tables=report.plan.facilities.filter(f=>f.allocationKey?.includes(':banquet-table:'));
    const chairs=report.plan.facilities.filter(f=>f.allocationKey?.includes(':banquet-chair:'));
    expect(tables.length).toBeGreaterThan(0);
    // 每张桌都带座椅，且座椅都归属某张已落位的桌；不存在落单桌椅。
    const tableNos=new Set(tables.map(t=>Number(t.allocationKey!.split(':').at(-1))));
    for(const chair of chairs)expect(tableNos.has(Number(chair.allocationKey!.split(':').at(-2)))).toBe(true);
    expect(chairs.length).toBe(tables.length*10);
    expect(report.candidates.find(candidate=>candidate.id===report.recommendedId)!.metrics.tableGroupIntegrity).toBe(1);
    expect(report.notes.join(' ')).toContain('差');
    expect(report.checks.target).toBe(60);
    // 小场地里的迎宾与后勤同样要能落地：不为了画通道把整个迎宾带吃掉。
    const placedOf=(role:string)=>report.quantities.find(item=>item.role===role)?.placed??0;
    expect(placedOf('签到桌')).toBe(1);
    expect(placedOf('迎宾指示牌')).toBe(2);
    expect(placedOf('后勤备物桌')).toBe(2);

    // 更小的场地一桌也放不下：报 0 桌、整组率 0，人数目标仍是 60，不能把「没摆桌」写成合格。
    const smaller=await draft(venue(16));
    expect(smaller.plan.facilities.filter(f=>f.allocationKey?.includes(':banquet-table:'))).toHaveLength(0);
    expect(smaller.candidates.find(candidate=>candidate.id===smaller.recommendedId)!.metrics.tableGroupIntegrity).toBe(0);
    expect(smaller.checks.target).toBe(60);
    expect(smaller.notes.join(' ')).toContain('差');
  });

  it('阻断带把场地切成两半：没接上通道的分区如实列出，不假装连通也不删分区',async()=>{
    const base=venue();
    // 全宽阻断带：南北两块只能靠一条不存在的路过去，主通道无法生成。
    const report=await draft(base,{hardBlocks:[rect(0,30,70,34)]});
    expect(report.plan.zones.some(zone=>zone.name==='仪式观礼区')).toBe(true);
    expect(report.reachability.connected).toBe(false);
    expect(report.reachability.zonesWithoutRoute).toContain('仪式观礼区');
    expect(report.reachability.entranceToCeremonyM).toBeNull();
    const recommended = report.candidates.find(candidate => candidate.id === report.recommendedId)!;
    expect(recommended.metrics.entryWalkM).toBeNull();
    expect(recommended.tradeoffs.join(' ')).toContain('未生成入场路线');
    expect(recommended.tradeoffs.join(' ')).not.toContain('入口步行 0 m');
    expect(report.notes.join(' ')).toContain('没有任何通道贴边');
    expect(report.notes.join(' ')).toContain('现场可达性仍未核对');
    expect(report.checks.access).toBe('pending');
    expect(report.checks.safety).toBe('unverified');
    expect(report.diff.unchanged).toBe(false);
  });

  it.each([
    { name: '北侧', anchor: { x: 35, y: 69 }, coordinate: 'y' as const, sign: -1,
      road: [{ x: 0, y: 35 }, { x: 70, y: 35 }] },
    { name: '东侧', anchor: { x: 69, y: 35 }, coordinate: 'x' as const, sign: -1,
      road: [{ x: 35, y: 0 }, { x: 35, y: 70 }] },
  ])('两块可用地的 $name 入口：宴席靠入口，仪式留在纵深', async ({ anchor, coordinate, road, sign }) => {
    const report = await draft(venue(), { corridorLines: [road], mappedEntrances: [{ id: 'test:entry', name: '地图入口', position: anchor }] });
    expect(report.site.usableRects).toBeGreaterThan(1);
    const position = (label: string) => {
      const polygon = report.plan.zones.find(zone => zone.name === label)!.polygon;
      return sign * polygon.reduce((total, point) => total + point[coordinate], 0) / polygon.length;
    };
    expect(position('宴席区')).toBeLessThan(position('仪式观礼区'));
  });

  it('已知草坪和铺装能改变婚礼选址；不是仅显示地图标签', async () => {
    const base = venue(100);
    const roads = [25, 50, 75].map(y => [{ x: 0, y }, { x: 100, y }]);
    const plain = await draft(base, { corridorLines: roads });
    const informed = await draft(base, { corridorLines: roads, ground: [
      { name: '中央草坪', kind: 'lawn', ring: rect(0, 50, 100, 75) },
      { name: '入口侧铺装', kind: 'paved', ring: rect(0, 25, 100, 50) },
    ] });
    const zone = (report: Awaited<ReturnType<typeof draft>>, name: string) => report.plan.zones.find(item => item.name === name)!;
    expect(zone(informed, '仪式观礼区').polygon.every(point => point.y > 50 && point.y < 75)).toBe(true);
    expect(zone(informed, '宴席区').polygon.every(point => point.y > 25 && point.y < 50)).toBe(true);
    expect(zone(plain, '仪式观礼区').polygon).not.toEqual(zone(informed, '仪式观礼区').polygon);
    expect(informed.notes.join(' ')).toContain('中央草坪');
    expect(informed.notes.join(' ')).toContain('入口侧铺装');
    expect(informed.checks.hardConflicts).toBe(0);
    const tooSmall = await draft(base, { corridorLines: roads, ground: [
      { name: '小块草坪', kind: 'lawn', ring: rect(0, 50, 2, 52) },
      { name: '入口侧铺装', kind: 'paved', ring: rect(0, 25, 100, 50) },
    ] });
    expect(zone(tooSmall, '仪式观礼区').polygon).toEqual(zone(plain, '仪式观礼区').polygon);
  });

  it('入口关系：已核验北门决定纵深方向，未核验节点不被当成已知入口',async()=>{
    const base=venue();
    const node={id:crypto.randomUUID(),kind:'entry' as const,name:'北门',position:{x:35,y:69},verification:'user-confirmed' as const,notes:''};
    base.nodes=[node];
    const report=await draft(base);
    expect(report.site.entrance).toMatchObject({confirmed:true,source:'node',name:'北门'});
    expect(report.site.approachDirection).toBe('south');
    const ceremony=report.plan.zones.find(zone=>zone.name==='仪式观礼区')!;
    const banquet=report.plan.zones.find(zone=>zone.name==='宴席区')!;
    const centerY=(ring:typeof ceremony.polygon)=>ring.reduce((sum,point)=>sum+point.y,0)/ring.length;
    expect(centerY(ceremony.polygon)).toBeLessThan(centerY(banquet.polygon));
    const main=report.plan.routes.find(route=>route.name==='婚礼·宾客主通道')!;
    expect(main.startNodeId).toBe(node.id);

    const unverified=venue();
    const {verification:_ignored,...plain}=node;
    void _ignored;
    unverified.nodes=[{...plain,id:crypto.randomUUID()}];
    const fallback=await draft(unverified);
    expect(fallback.site.entrance.confirmed).toBe(false);
    expect(fallback.notes.join(' ')).toContain('未核验');
    expect(fallback.plan.nodes).toEqual(unverified.nodes);
  });

  it('景观依据：有方向时焦点与观礼朝向跟随，无依据时不写成观景理由',async()=>{
    const base=venue();
    const report=await draft(base,{landscape:{direction:'east',evidence:'user-confirmed'}});
    expect(report.site.landscape).toMatchObject({applied:true,direction:'east',evidence:'user-confirmed'});
    expect(report.site.focusDirection).toBe('east');
    const arch=report.plan.facilities.find(f=>f.name==='仪式背景 1')!;
    const chairs=report.plan.facilities.filter(f=>f.name.startsWith('观礼椅'));
    expect(chairs.length).toBe(60);
    expect(chairs.every(chair=>chair.position.x<arch.position.x)).toBe(true);
    for(const chair of chairs){
      const angle=chair.rotationDeg*Math.PI/180,dx=arch.position.x-chair.position.x,dy=arch.position.y-chair.position.y;
      expect((-Math.sin(angle)*dx+Math.cos(angle)*dy)/Math.hypot(dx,dy)).toBeCloseTo(1);
    }
    expect(report.recommendation.reasons.join(' ')).toContain('景观依据');
    // 景观与入口不同轴时，主通道先沿入口轴再横切进中轴：两段都是直走廊，不把宴席斜着劈开。
    const main=report.plan.routes.find(route=>route.name==='婚礼·宾客主通道')!;
    expect(main.points.length).toBeGreaterThanOrEqual(3);
    expect(Math.abs(main.points[1]!.x-main.points[0]!.x)).toBeLessThan(0.3);
    expect(Math.abs(main.points.at(-1)!.y-main.points.at(-2)!.y)).toBeLessThan(0.3);

    // 斜向景观只取与入口轴垂直的分量，并把「未做 45° 斜排」写进依据。
    const diagonal=await draft(base,{landscape:{direction:'northeast',evidence:'user-confirmed'}});
    expect(diagonal.site.landscape).toMatchObject({applied:true,direction:'east'});
    expect(diagonal.site.focusDirection).toBe('east');
    expect(diagonal.site.landscape.note).toContain('东北');
    expect(diagonal.site.landscape.note).toContain('45°');

    const unknown=await draft(base);
    expect(unknown.site.landscape.applied).toBe(false);
    expect(unknown.site.landscape.requested).toBe(false);
    expect(unknown.site.focusDirection).toBe(unknown.site.approachDirection);
    expect(unknown.recommendation.reasons.join(' ')).toContain('没有依据');

    const opposite=await draft(base,{landscape:{direction:'south',evidence:'user-confirmed'}});
    expect(opposite.site.landscape).toMatchObject({applied:false,requested:true,direction:null});
    expect(opposite.site.landscape.note).toContain('相反');
    // 给了方向却没采用，不能写成「没有依据」：理由要说清楚是冲突，并要求确认优先关系。
    expect(opposite.recommendation.reasons.join(' ')).toContain('相反');
    expect(opposite.recommendation.reasons.join(' ')).toContain('优先关系');
    expect(opposite.recommendation.reasons.join(' ')).not.toContain('没有依据');
  });

  it('两版候选给出可核对的面积取舍，推荐结果与实际采用方案一致',async()=>{
    const report=await draft(venue());
    expect(report.candidates).toHaveLength(2);
    const [a,b]=report.candidates;
    expect(a.id).not.toBe(b.id);
    expect(a.metrics.ceremonyZoneM2).not.toBe(b.metrics.ceremonyZoneM2);
    expect(a.metrics.ceremonyZoneM2+b.metrics.banquetZoneM2).toBeGreaterThan(0);
    expect(report.recommendedId).toBe(report.recommendation.candidateId);
    const adopted=report.candidates.find(candidate=>candidate.id===report.recommendedId)!;
    expect(adopted.plan).toEqual(report.plan);
    expect(report.recommendation.reasons.length).toBeGreaterThanOrEqual(3);
    expect(report.recommendation.reasons.join(' ')).toContain('硬冲突 0 处');
    expect(report.recommendation.reasons.join(' ')).toMatch(/仪式区 \d+ ㎡ 对 \d+ ㎡/);
    // 草案内部连通性只证明这版自己把通道接上了，不能冒充现场可达与安全。
    expect(report.reachability.connected).toBe(true);
    expect(report.reachability.zonesWithoutRoute).toHaveLength(0);
    expect(report.reachability.entranceToCeremonyM).toBeGreaterThan(10);
    expect(report.checks.access).toBe('pending');
    expect(report.checks.safety).toBe('unverified');
    expect(report.notes.join(' ')).toContain('草案内部动线自检');
    expect(report.notes.join(' ')).toContain('不等于现场出入口可通行');
    expect(report.diff.facilities.added).toBe(report.plan.facilities.length);
    expect(report.diff.unchanged).toBe(false);
  });

  it('两版平手时按调用方指定的首选采用，比较视图才能真的拿到两版不同平面',async()=>{
    const ceremony=await draft(venue(),{strategy:'ceremony-first'});
    const banquet=await draft(venue(),{strategy:'banquet-first'});
    expect(ceremony.recommendedId).toBe('ceremony-first');
    expect(banquet.recommendedId).toBe('banquet-first');
    expect(ceremony.plan).not.toEqual(banquet.plan);
    const picked=banquet.candidates.find(candidate=>candidate.id==='banquet-first')!;
    expect(picked.plan).toEqual(banquet.plan);
    expect(picked.metrics.ceremonyZoneM2)
      .toBeLessThan(ceremony.candidates.find(candidate=>candidate.id==='ceremony-first')!.metrics.ceremonyZoneM2);
  });

  it('既有硬冲突先报告并标为待调整，不被容量或推荐分抵消',async()=>{
    const base=venue();
    base.facilities=[
      {id:crypto.randomUUID(),templateId:'old-a',name:'旧物件 A',position:{x:10,y:59},rotationDeg:0,size:{width:2,depth:2},notes:''},
      {id:crypto.randomUUID(),templateId:'old-b',name:'旧物件 B',position:{x:10.4,y:59},rotationDeg:0,size:{width:2,depth:2},notes:''},
    ];
    const report=await draft(base);
    expect(report.checks.collisions).toBeGreaterThan(0);
    expect(report.checks.status).toBe('needs-adjustment');
    expect(report.checks.hardConflicts).toBe(report.checks.collisions);
    expect(report.plan.facilities.filter(f=>f.templateId.startsWith('old-')).length).toBe(2);
    expect(report.notes.join(' ')).toContain('存在硬冲突');
    expect(report.notes.join(' ')).toContain('不能直接采用');
  });

  it('锁定件所在分区整块保留，重排只动其余婚礼分区',async()=>{
    const plan=venue();
    const zone={id:crypto.randomUUID(),name:'仪式区',purpose:'audience' as const,semantic:'audience' as const,environment:'outdoor' as const,polygon:rect(2,50,30,68),notes:''};
    const locked={id:crypto.randomUUID(),templateId:'locked-arch',name:'锁定背景',zoneId:zone.id,position:{x:16,y:66},rotationDeg:0,size:{width:4,depth:1},notes:'用户锁定'};
    plan.zones=[zone];plan.facilities=[locked];
    const report=await draft(plan,{optimize:true,lockedFacilityIds:[locked.id]});
    const kept=report.plan.facilities.find(f=>f.id===locked.id)!;
    expect(kept).toMatchObject({position:{x:16,y:66},rotationDeg:0,zoneId:zone.id,size:{width:4,depth:1}});
    expect(report.plan.zones.some(z=>z.id===zone.id)).toBe(true);
    expect(report.plan.zones.filter(z=>z.name==='仪式观礼区')).toHaveLength(0);
    expect(report.diff.facilities.kept).toBeGreaterThanOrEqual(1);
    expect(report.notes.join(' ')).toContain('没有移动');
  });
});
