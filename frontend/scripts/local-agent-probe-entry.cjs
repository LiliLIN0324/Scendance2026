// Isolated browser harness bundle for the Agent panel, shared by the probe and its CI guard.
// Single source of truth: if product code imports a new export from `../contexts` or
// `./creative-studio`, esbuild fails here (and `tests/agent-probe-bundle.test.ts` turns red)
// instead of crashing later inside a real browser.
const path = require('node:path');

const probeRoot = path.resolve(__dirname, '..');

const probeEntry = `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {BackendSession,getBackendConfig} from './lib/backend-session';
import {LayoutAgentProvider,AgentPanel} from './components/room-organizer/panels/agent-panel';
import {layoutStore} from './components/room-organizer/hooks/use-layout-store';
import {createActivitySessionTracker} from './components/room-organizer/lib/activity-session-epoch';
import {setAgentSupervision} from './components/room-organizer/lib/agent-supervision-store';
import {createStudioAgentFixture} from './components/room-organizer/panels/__testfixtures__/studio-agent-fixture';
import {makeFloor,makeLayout,makeViewSettings} from './components/room-organizer/lib/__testfixtures__/fixtures';
async function boot(){const layout=makeLayout({id:'fixture-activity',width:12,height:9,backendVenue:{shape:'rectangle',width:12,depth:9,height:3,entrances:[]},floors:[makeFloor({id:'floor-a',items:[]})]});
 window.probe={initial:structuredClone(layout),applied:null,preview:null,modelCalls:0,modelEvidence:[]};
 const controller=new BackendSession(getBackendConfig({url:'http://127.0.0.1:54329',anonKey:'sb_publishable_local_integration_only'}));
 await controller.signIn('owner@scendance.test','local-integration-only');
 const extract=controller.briefExtract.bind(controller);controller.briefExtract=async(...args)=>{window.probe.modelCalls++;const result=await extract(...args);window.probe.modelEvidence.push(result.extraction?.activityNeeds??[]);return result;};
 // 严格档才给「确认布置」：关键节点/自动档对非破坏类写入直接落盘，探针就看不到预览与确认两态。
 setAgentSupervision('strict');
 window.studioStub=createStudioAgentFixture(controller,{brief:{event:null,guests:null,description:'',mustHave:'',allowIdeas:false,venueConditions:'',style:'',palette:'',atmosphere:''}});
 layoutStore.setState({layout,activeFloorIndex:0});
 const tracker=createActivitySessionTracker(layoutStore);tracker.start();const sessionToken=tracker.capture();window.invalidate=()=>{layoutStore.setState({layout:{...layout,id:'fixture-other'}});layoutStore.setState({layout});};
 const callbacks={workbenchMode:'layout',onOpenMaterials(){},onSelectMode(){},onOpenReview(){},onOpenDelivery(){},onFit(){}};
 function App(){const [current,setCurrent]=useState(layout);window.editorStub={layout:current,activeFloor:current.floors[0],activeFloorIndex:0,actions:{applyLayout:setCurrent,addItems(){},setFloorPlan(){}},history:{commitNow(){}},view:makeViewSettings(),setView(){},collidingIds:new Set()};
 return React.createElement(LayoutAgentProvider,{sessionScope:'activity:fixture-activity',isSessionCurrent:()=>tracker.isCurrent(sessionToken),callbacks,onPreview:p=>{window.probe.preview=p;},onApply:(next,options)=>{if(!tracker.isCurrent(sessionToken)||JSON.stringify(layoutStore.getState().layout)!==JSON.stringify(options.expectedBase))throw Error('场景已变化');window.probe.applied=next;layoutStore.setState({layout:next});setCurrent(next);}},React.createElement(AgentPanel));}
 createRoot(document.getElementById('app')).render(React.createElement(App));window.probe.ready=true;}boot().catch(error=>{window.probeError=String(error);console.error(error);});`;

async function buildProbeBundle() {
  const esbuild = require('esbuild');
  return esbuild.build({
    stdin: { contents: probeEntry, resolveDir: probeRoot, sourcefile: 'local-agent-probe.tsx', loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    alias: { '@': probeRoot }, loader: { '.css': 'empty' },
    define: { 'process.env': '{"NODE_ENV":"test","NEXT_PUBLIC_AGENT_ENABLED":"1"}' },
    plugins: [{ name: 'isolated-editor-adapters', setup(build) {
      build.onResolve({ filter: /^\.\.\/contexts$/ }, () => ({ path: 'editor-context', namespace: 'probe' }));
      build.onResolve({ filter: /^\.\/creative-studio$/ }, args => args.importer.endsWith('agent-panel.tsx') ? { path: 'studio-context', namespace: 'probe' } : null);
      // Only the module-level exports the panel imports; the returned object shape is
      // guaranteed by the shared typed fixture, so this list is the only manual part.
      build.onLoad({ filter: /.*/, namespace: 'probe' }, args => ({ contents: args.path === 'editor-context'
        ? 'export const useRoomEditor=()=>window.editorStub;export const useRoomEditorOptional=()=>window.editorStub;export const useSelection=()=>({});export const useSelectionOptional=()=>(null);'
        : `export const useStudioAgent=()=>window.studioStub;export const useLocalProjectBackup=()=>null;export const isUnchangedProposal=proposal=>proposal.base_scene!==undefined&&proposal.candidate!==undefined&&JSON.stringify(proposal.base_scene)===JSON.stringify(proposal.candidate);`,
        loader: 'js' }));
    } }],
  });
}

module.exports = { probeRoot, probeEntry, buildProbeBundle };
