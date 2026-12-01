// After building apps/portal, run from the repo root. Add --serve for manual QA.
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";

const scenarios=["mixed-draft","mixed-retired","optional","sole-draft","inactive-released","catalogue-race","binding-race","sole-inactive","empty-draft"];
const routes=scenarios.map((name,i)=>({id:i+1,model_id:1,code:name==="empty-draft"?"QA-EMPTY":"QA-PROFILE-MIX",revision:2,edit_version:2,status:"Draft"}));
const model={id:1,code:"QA-MODEL",name:"Fixture",revision:1,status:"Released",routes,bom:[],spec:{}};
const eligible={station_id:15,code:"BENCH-PRC-15",profile_code:"PROFILE-15",profile_status:"Released",binding_active:true,station_active:true,active:true,release_blocker:null};
const rejected=new Set();
const detached=new Set();
const stations=[17,19,21].map(id=>({id,code:"BENCH-"+id,name:"Station "+id}));
const profiles=stations.flatMap(st=>[1,2].map(revision=>({station_id:st.id,id:st.id*10+revision,revision,code:"PROFILE-"+st.id,operation_mode:"MANUAL"})));
const assignments=new Map();

const assets=new URL("../../apps/portal/dist/",import.meta.url);
function steps(id){
  const scenario=scenarios[id-1];
  if(scenario==="empty-draft")return [];
  const station_active=scenario!=="inactive-released"&&scenario!=="sole-inactive";
  const blocked=station_active&&(scenario!=="catalogue-race"||rejected.has(id));
  const profile_status=blocked?(scenario==="mixed-retired"||scenario==="catalogue-race"?"Retired":"Draft"):"Released";
  const attached=!detached.has(id);
  const primary={station_id:9,code:"BENCH-PRC-09",profile_code:"PROFILE-09",profile_status,
    binding_active:attached,station_active,active:attached&&!blocked&&station_active,
    release_blocker:attached&&blocked?"STEP_OPERATION_PROFILE_NOT_RELEASED":null};
  const step={id:11,position:1,flow_control:1,enabled:true,required_for_completion:scenario!=="optional",
    process:"PRC-01",name:"Profile check",step_settings:{},recipe:null,recipe_version_id:null,
    stations:scenario==="sole-draft"||scenario==="sole-inactive"?[primary]:[primary,eligible]};
  if(scenario==="binding-race"){
    step.stations=[eligible,...Array.from(assignments,([station_id,profile])=>({
      ...eligible,station_id,code:"BENCH-"+station_id,operation_profile_id:profile,profile_code:"PROFILE-"+station_id,
    }))];
  }
  return scenario==="optional"?[step,{...step,id:12,position:2,process:"PRC-02",required_for_completion:true,stations:[eligible]}]:[step];
}
const app=createServer(async(req,res)=>{
  const path=new URL(req.url,"http://localhost").pathname;
  function json(value,status=200){res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(value));}
  if(path.endsWith("/session/permissions"))return json(["engineering.release","engineering.edit"]);
  if(path.endsWith("/engineering/station-options")){console.log("GET station-options");return json({stations,profiles});}
  if(path.endsWith("/engineering/meters/1"))return json(model);
  if(path.endsWith("/engineering/routes/edit")&&req.method==="POST"){
    let body="";for await(const part of req)body+=part;
    const {route,action,version,step,station,profile}=JSON.parse(body);
    console.log("POST",route,action,version,station,profile);
    const draft=routes.find(r=>r.id===route);
    if(!draft||draft.status!=="Draft"||version!==draft.edit_version)return json({error:"ROUTE_VERSION_CONFLICT"},409);
    if(route===7&&action==="bind"&&step===11&&profiles.some(p=>p.station_id===station&&p.id===profile)&&!assignments.has(station)){
      assignments.set(station,profile);
    }else if(route===7&&action==="unbind"&&step===11&&assignments.has(station)){
      assignments.delete(station);
    }else if(action==="unbind"&&step===11&&station===9&&!detached.has(route)){
      detached.add(route);
    }else if(action==="release"){
      if(scenarios[route-1]==="catalogue-race")rejected.add(route);
      const current=steps(route);
      if(current.some(s=>s.required_for_completion&&!s.stations.some(b=>b.active)))return json({error:"REQUIRED_STEP_STATION_MISSING"},409);
      if(current.some(s=>s.stations.some(b=>b.release_blocker)))return json({error:"STEP_OPERATION_PROFILE_NOT_RELEASED"},409);
      draft.status="Released";
    }else return json({error:"Unexpected dispatch"},400);
    if(action!=="release")draft.edit_version++;
    return json({id:route});
  }
  const route=path.match(/^\/api\/v1\/engineering\/routes\/(\d+)$/);
  if(route){
    const id=Number(route[1]);
    if(!routes[id-1])return json({error:"Unknown fixture route"},404);
    if(id===7)console.log("GET route",id,routes[id-1].edit_version);
    return json({...routes[id-1],steps:steps(id)});
  }
  if(path.startsWith("/api/"))return json({units:[],registered:0,runs:0,passed:0,failed:0,refused:0,items:[]});
  const asset={"/":"index.html","/portal.js":"portal.js","/portal.css":"portal.css"}[path];
  if(!asset){res.writeHead(404);return res.end();}
  try{
    const bytes=await readFile(new URL(asset,assets));
    res.setHeader("Content-Type",asset.endsWith(".js")?"text/javascript":asset.endsWith(".css")?"text/css":"text/html");
    res.end(bytes);
  }catch{res.writeHead(503);res.end("Build apps/portal first");}
});
await new Promise(resolve=>app.listen(0,"127.0.0.1",resolve));
const origin=`http://127.0.0.1:${app.address().port}`;
const url=name=>origin+"/#product-model/technics?revision=1&plan="+(scenarios.indexOf(name)+1);
if(process.argv.includes("--serve")){
  for(const name of scenarios)console.log(name,url(name));
}else{
  try{
    const {testReleaseDialog,testReleaseFocus}=await import("./route-release-dialog-checks.mjs");
    if(process.argv.includes("--station-focus"))await (await import("./station-retry-focus.mjs")).testStationFocus(origin,url);
    else if(process.argv.includes("--initial-station-focus"))await (await import("./station-retry-focus.mjs")).testStationFocus(origin,url,"binding-race");
    else if(process.argv.includes("--empty-station-focus"))await (await import("./station-retry-focus.mjs")).testStationFocus(origin,url,"empty-draft");
    else if(process.argv.includes("--focus-only"))await testReleaseFocus(origin,url);
    else await testReleaseDialog(origin,url);
  }finally{app.closeAllConnections();app.close();}
}
