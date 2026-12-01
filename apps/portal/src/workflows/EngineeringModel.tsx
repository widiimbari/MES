import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type Dispatch,type FormEvent,type KeyboardEvent,type ReactNode,type RefObject,type SetStateAction} from "react";
import {Dialog} from "@base-ui/react/dialog";
import {CommandError,commandErrorMessage,request} from "../data";
import {Icon} from "../Icon";
import {useAccess,useAccessState} from "./RecordAccess";
import {RecordDialog} from "./RecordActions";
import {useCommand} from "../orders/useEngineeringCommand";
import {statusLabel,useI18n} from "../i18n/Language";
import {LoadStatus,PendingButton} from "../Feedback";
import {ProductModelForm} from "./ProductModelForm";
import {IdentitySeriesForm} from "./IdentitySeriesForm";
import {SpecificationFields,type EngineeringSpec} from "../components/MeterSpecification";
import type {ProductIdentity} from "../components/ProductIdentityFields";
import {usePlanningData,newMeterUrl,meterPath} from "../orders/planning";
import {engineeringOrderPath} from "../factoryModules";
import {Records} from "./DatabaseWorkspace";
import {routeProcedures} from "./routeProcedures";
import {RecipeCommandList,RecipeExecutionProfileView,RecipeItemMeta} from "./RecipeCommandList";
import {FunctionPlanEditor,type PlanSource} from "../parameters/FunctionPlanEditor";
import {FunctionPlanComparison} from "./FunctionPlanComparison";
import type {FunctionPlan,PlanField} from "../parameters/technics";
import {buildReviewedCopiesPayload,copiedStepsSignature,crossProtocolSourceProtocol,inspectRouteCopiedSteps,isProvenanceMarker,planCrossProtocolWarning,recipeToFunctionPlan,validateOfficialFunctionPlan,type ApiRecipeCommand,type ApiRecipeItem,type RecipeParameters,type RecipeProvenance} from "../parameters/commandSequence";
import {isCopyableMeasurementItem,readHashParam,validateItemOrderDraft,withHashParams} from "../parameters/stationSchemas";
import "./engineering.css";
import "./engineering-model.css";

type Summary={id:number;code:string;revision:number;status:string;model_id:number};
type Bom={material:string;per_meter:number;scrap_pct:number;model_revision_id?:number};
type BomInput={material:string;per_meter:number;scrap_pct:number};
type Model=ProductIdentity&{id:number;code:string;name:string;revision:number;status:string;bom_version?:string;bom_write_pending?:boolean|null;spec:EngineeringSpec;routes:Summary[];bom:Bom[]};
function bomPayload(lines:readonly Bom[]):BomInput[]{
  return lines.map(({material,per_meter,scrap_pct})=>({
    material,
    per_meter:Number(per_meter),
    scrap_pct:Number.isFinite(Number(scrap_pct))?Number(scrap_pct):0,
  }));
}
function useBomQuantityFormat(){
  const {locale}=useI18n();
  return useMemo(()=>new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format,[locale]);
}
function bomConflictKind(error:unknown){
  if(!(error instanceof CommandError)||error.status!==409)return null;
  if(error.code==="BOM_WRITE_BUSY")return "busy";
  return error.code==="BOM_VERSION_CONFLICT"?"stale":null;
}
type Item=ApiRecipeItem;
type StepStation={code:string;active:boolean;binding_active?:boolean;station_active?:boolean;station_id?:number;operation_profile_id?:number;profile_code?:string;profile_status?:string;release_blocker?:string|null};
type StationOption={id:number;code:string;name:string;line?:string};
type ProfileOption={id:number;code:string;revision:number;operation_mode:string;execution_owner?:string;station_id?:number|null};
type StationOptions={stations:StationOption[];profiles:ProfileOption[]};
type StationOptionsQuery={data:StationOptions|undefined;error:string|undefined;refresh:()=>void};
type StationSelection={step:number;station:string;profile:string;open:boolean};
type StepRecipe={id?:number;code:string;revision:number;status?:string;template_kind?:string|null;items:Item[];commands?:ApiRecipeCommand[];parameters?:RecipeParameters;legacy_provenance?:RecipeProvenance};
type Step={id:number;position:number;flow_control:number;required_for_completion:boolean;enabled?:boolean;process:string;name:string;
  step_settings:{procedure?:string;function_software?:string};recipe_version_id:number|null;
  recipe:null|StepRecipe;stations:StepStation[]};
type Route=Summary&{edit_version:number;steps:Step[];model_revision_id:number};
type BindingConflict=StationSelection&{route:Route;options?:StationOptions;submittedVersion:number;kind:"route"|"station"};
const catalog="#"+meterPath;
const flowControls:readonly [number,string][]=[[0,"Observasi"],[1,"Berurutan"],[2,"Masuk langsung"]];
function isSupportedFlowControl(code:number){return code===0||code===1||code===2;}
function stepCrossProtocolWarning(step:Step){
  return planCrossProtocolWarning(step.recipe?.parameters?.function_plan,step.recipe?.parameters?.rule_type);
}
function flowControlLabel(code:number,t:(message:string)=>string){
  const match=flowControls.find(([value])=>value===code);
  return match?code+" · "+t(match[1]):code+" · "+t("Tidak didukung MES");
}
function statusTone(status:string){
  return status==="Released"?"PASS":status==="Draft"?"status-warning":"";
}
function detail(id:number,route?:number,flow=false,step?:number){
  const base=flow?"#product-model/technics":catalog;
  return withHashParams(base,{revision:id,plan:route??null,step:step??null});
}
export const modelRouteHref=(row:{id:string})=>detail(Number(row.id),undefined,true);

function Feedback({error,done}:{error:string;done:boolean}){
  const {t}=useI18n();
  return error?<p role="alert" className="alert">{t(error)}</p>:done?<p className="notice" role="status">{t("Dokumen tersimpan.")}</p>:null;
}
function Panel({title,children,actions,headingRef}:{title:string;children:ReactNode;actions?:ReactNode;headingRef?:RefObject<HTMLHeadingElement|null>}){
  const titleId=useId();
  return <section className="panel" aria-labelledby={titleId}><div className="panel-heading"><h2 id={titleId} ref={headingRef} tabIndex={headingRef?-1:undefined}>{title}</h2>{actions}</div>{children}</section>;
}
export function EngineeringModel({flow=false}:{flow?:boolean}){
  const {t,number}=useI18n(),q=new URLSearchParams(location.hash.split("?")[1]),id=Number(q.get("revision"));
  const type=q.get("type"),can=useAccess(),access=useAccessState();
  const modelPath=id?"engineering/meters/"+id:type?"engineering/meter-types/"+encodeURIComponent(type):null;
  const [lockReviewPath,setLockReviewPath]=useState<string|null>(null);
  const checkingLock=modelPath!==null&&lockReviewPath===modelPath;
  const model=usePlanningData<Model>(checkingLock?modelPath+"?bom_review=true":modelPath);
  function checkWriteLock(){
    if(checkingLock)model.refresh();
    else setLockReviewPath(modelPath);
  }
  const modelKey=id?"id:"+id:type?"type:"+type:"";
  const [retainedModel,setRetainedModel]=useState<{key:string;data:Model}|null>(null);
  if(model.data&&(retainedModel?.key!==modelKey||retainedModel.data!==model.data)){
    setRetainedModel({key:modelKey,data:model.data});
  }
  const [releasedBomModel,setReleasedBomModel]=useState<number|null>(null);
  const pendingBomFocus=useRef(false),bomHeading=useRef<HTMLHeadingElement>(null);
  const loadedModel=model.data??(retainedModel?.key===modelKey?retainedModel.data:undefined);
  const reloadError=model.refreshing?undefined:model.error;
  useLayoutEffect(()=>{
    if(!pendingBomFocus.current||!loadedModel||loadedModel.id!==releasedBomModel||loadedModel.status!=="Released")return;
    pendingBomFocus.current=false;
    bomHeading.current?.focus({preventScroll:true});
  },[loadedModel?.id,loadedModel?.status,releasedBomModel]);
  if(!flow&&(q.has("new")||(loadedModel&&q.has("edit")))){
    if(access.error)return null;
    if(!access.ready)return <LoadStatus label="Memuat spesifikasi…"/>;
    if(q.has("edit")&&loadedModel?.status==="Retired")return <div className="module-workspace"><p className="notice" role="status">{t("Revisi model yang dihentikan tidak dapat diubah.")}</p><a className="secondary" href={detail(loadedModel.id)}>{t("Kembali ke katalog")}</a></div>;
    return can(q.has("new")?"engineering.create":"engineering.edit")?<ProductModelForm model={loadedModel}/>:<p className="notice">{t("Akses untuk tindakan ini belum tersedia.")}</p>;
  }
  if(flow&&!id&&!type)return <div className="module-workspace eng-model-list">
    <p className="eng-model-hint"><Icon name="units"/>{t("Pilih model, lalu tinjau prosedur, urutan proses, dan kontrol tiap langkah.")}</p>
    <Records name="models" rowHref={modelRouteHref}/></div>;
  if(!id&&!type)return <div className="module-workspace">
    <div className="form-actions">{can("engineering.create")&&<a className="primary" href={newMeterUrl}>{t("Tambah model produk")}</a>}</div>
    <Records name="models"/></div>;
  if(model.error&&!loadedModel)return <p role="alert" className="alert">{t(model.error)} <button type="button" onClick={model.refresh}>{t("Coba lagi")}</button></p>;
  if(!loadedModel)return <LoadStatus label="Memuat spesifikasi…"/>;
  const m=loadedModel,selected=Number(q.get("plan"));
  const selectedRoute=selected>0?m.routes.find(v=>v.id===selected&&v.model_id===m.id):undefined;
  const bomHandlesReload=!flow&&m.status==="Draft"&&can("engineering.release");
  const listHref=flow?"#product-model":catalog;
  const modelHref=detail(m.id,undefined,flow);
  const routeHref=selectedRoute?detail(m.id,selectedRoute.id,flow):undefined;
  const woHref="#"+engineeringOrderPath;
  return <div className={flow?"module-workspace eng-model-workbench":"module-workspace eng-model-detail"}><div className="eng-detail-topbar">
    <a className="eng-model-back text-action" href={listHref}><Icon name="arrow" size={16}/><span>{t(flow?"Rute per model":"Model produk")}</span></a>
    <nav className="eng-flow-breadcrumb" aria-label={t("Jejak navigasi Engineering")}><ol>
      <li><a href="#engineering">Engineering</a></li>
      <li><a href={listHref}>{t(flow?"Rute per model":"Model produk")}</a></li>
      <li><a href={modelHref} aria-current={!routeHref?"page":undefined}>{m.code}</a></li>
      {selectedRoute&&routeHref&&<li><a href={routeHref} aria-current="page">{selectedRoute.code} · {t("Revisi")} {number(selectedRoute.revision)}</a></li>}
    </ol></nav>
    <a className="text-action" href={woHref}>{t("Rute per WO")}</a>
  </div>
    {reloadError&&!bomHandlesReload&&<p role="alert" className="alert">{t(reloadError)} <button type="button" className="secondary" onClick={model.refresh}>{t("Coba lagi")}</button></p>}
    <Panel title={m.code+" · "+m.name} actions={<span className={"status "+statusTone(m.status)}><i aria-hidden="true"/>{t(statusLabel(m.status))}</span>}>
      <dl className="eng-model-meta">
        <div><dt>{t("Revisi")}</dt><dd>{number(m.revision)}</dd></div>
        <div><dt>{t("Status")}</dt><dd>{t(statusLabel(m.status))}</dd></div>
        <div><dt>{t(m.spec.phases?"Jumlah fase":"Keluarga produk")}</dt><dd>{m.spec.phases?t("{value} fase",{value:m.spec.phases}):m.spec.product_family||"—"}</dd></div>
        {m.spec.serial_family&&<div><dt>{t("Profil serial")}</dt><dd>{m.spec.serial_family}</dd></div>}
      </dl>
      <div className="eng-detail-sections">
        <details className="form-disclosure eng-spec-disclosure" open={!flow&&!selected}><summary><span>{t("Ringkasan spesifikasi")}</span><Icon name="chevron" size={16}/></summary>
          <div className="eng-disclosure-body">
            <SpecificationFields spec={m.spec} identity={m}/>
            {can("engineering.edit")&&m.status!=="Retired"&&<div className="form-actions eng-section-actions"><a className="secondary" href={withHashParams(detail(m.id),{edit:1})}>{t(m.spec.product_family&&m.spec.product_family!=="ELECTRICITY_METER"?"Ubah spesifikasi produk":"Ubah spesifikasi model")}</a></div>}
          </div>
        </details>
        {!flow&&m.status==="Released"&&can("engineering.create")&&<IdentitySeriesForm key={m.id} modelId={m.id} family={m.spec.serial_family}/>}
      </div>
    </Panel>
    {!flow&&(bomHandlesReload
      ?<BomRelease key={m.id} model={m} refreshing={model.refreshing} loadError={reloadError} refresh={model.refresh} checkWriteLock={checkWriteLock} onReleased={()=>{pendingBomFocus.current=true;setReleasedBomModel(m.id);model.refresh();}}/>
      :<BomSummary bom={m.bom} headingRef={bomHeading} releasedNotice={m.status==="Released"&&releasedBomModel===m.id}/>)}
    <RouteList model={m} flow={flow} selected={selected}/>{selectedRoute?<RouteEditor key={selectedRoute.id} id={selectedRoute.id} flow={flow} modelStatus={m.status} modelId={m.id} modelRoutes={m.routes} refresh={model.refresh}/>:null}
  </div>;
}
function BomSummary({bom,headingRef,releasedNotice}:{bom:Bom[];headingRef?:RefObject<HTMLHeadingElement|null>;releasedNotice?:boolean}){
  const {t,number}=useI18n(),formatQty=useBomQuantityFormat();
  return <Panel title={t("BOM")} headingRef={headingRef} actions={bom.length>0?<span className="eng-count-badge">{t("{count} material",{count:number(bom.length)})}</span>:undefined}>
    {releasedNotice&&<p role="status" className="notice">{t("Model dan BOM telah dirilis.")}</p>}
    {bom.length?<div className="table-scroll eng-bom-table-wrap" tabIndex={0} aria-label={t("BOM")}><table className="eng-bom-table"><caption className="sr-only">{t("BOM")}</caption>
      <thead><tr><th scope="col">{t("Material")}</th><th scope="col">{t("Jumlah per meter")}</th><th scope="col">{t("Scrap (%)")}</th></tr></thead>
      <tbody>{bom.map(l=><tr key={l.material}><th scope="row">{l.material}</th><td>{formatQty(Number(l.per_meter))}</td><td>{number(Number(l.scrap_pct??0))}</td></tr>)}</tbody>
    </table></div>:<p className="empty" role="status">{t("Belum ada BOM tersimpan.")}</p>}
  </Panel>;
}
function BomRelease({model,refreshing,loadError,refresh,checkWriteLock,onReleased}:{model:Model;refreshing:boolean;loadError?:string;refresh:()=>void;checkWriteLock:()=>void;onReleased:()=>void}){
  const {t,number}=useI18n(),formatQty=useBomQuantityFormat(),cmd=useCommand();
  const [lines,setLines]=useState<BomInput[]>(()=>bomPayload(model.bom));
  const [confirmOpen,setConfirmOpen]=useState(false);
  const [reviewVersion,setReviewVersion]=useState<string|undefined>(undefined);
  const [dialogError,setDialogError]=useState("");
  const [conflict,setConflict]=useState<{kind:"busy"|"stale";submittedVersion?:string}|null>(null);
  const trigger=useRef<HTMLButtonElement>(null),cancel=useRef<HTMLButtonElement>(null),result=useRef<HTMLParagraphElement>(null),conflictAlert=useRef<HTMLDivElement>(null);
  const releaseSucceeded=useRef(false),conflictClosed=useRef(false);
  const retriedConflict=useRef(false),retriedInitial=useRef(false);
  const savedMaterials=new Set(model.bom.map(b=>b.material));
  const versionUnavailable=!model.bom_version?.trim()||(conflict?.kind==="stale"&&model.bom_version===conflict.submittedVersion);
  const lockUnverified=model.bom_write_pending===true||(conflict?.kind==="busy"&&model.bom_write_pending!==false);
  const awaitingReload=versionUnavailable||lockUnverified||!!loadError||(!!conflict&&refreshing);
  const staleInDialog=confirmOpen&&reviewVersion!==model.bom_version;

  useEffect(()=>{if(cmd.done)result.current?.focus({preventScroll:true});},[cmd.done]);
  useLayoutEffect(()=>{
    if(awaitingReload)return;
    if(!conflict){
      if(retriedInitial.current){
        retriedInitial.current=false;
        if(document.activeElement===document.body)trigger.current?.focus({preventScroll:true});
      }
      return;
    }
    if(!conflictClosed.current)return;
    conflictClosed.current=false;
    if(!retriedConflict.current||document.activeElement===document.body){
      conflictAlert.current?.focus({preventScroll:true});
    }
    retriedConflict.current=false;
  },[conflict,awaitingReload]);

  async function confirmRelease(e:FormEvent){
    e.preventDefault();
    if(!lines.length||cmd.busy||staleInDialog||awaitingReload||!reviewVersion?.trim())return;
    setDialogError("");
    const token=reviewVersion;
    const body={bom:bomPayload(lines),bom_version:token};
    try{
      await cmd.run("engineering/model-revisions/"+model.id+"/release",body);
      releaseSucceeded.current=true;
      setConflict(null);
      setConfirmOpen(false);
      onReleased();
    }catch(error){
      const kind=bomConflictKind(error);
      if(kind){
        conflictClosed.current=true;
        setConflict({kind,submittedVersion:token});
        setConfirmOpen(false);
        if(kind==="busy")checkWriteLock();else refresh();
      }else{
        setDialogError((error as Error).message);
      }
    }
  }
  return <Panel title={t("BOM")} actions={lines.length>0?<span className="eng-count-badge">{t("{count} material",{count:number(lines.length)})}</span>:undefined}>
    <div className="eng-detail-sections">
      <details className="form-disclosure"><summary><span>{t("Tambah material")}</span><Icon name="chevron" size={16}/></summary><div className="eng-disclosure-body"><Records name="materials" choose={r=>{
        if(!lines.some(l=>l.material===r.id))setLines([...lines,{material:r.id,per_meter:1,scrap_pct:0}]);
      }}/></div></details>
      <form className="eng-bom-form" onSubmit={e=>{
        e.preventDefault();
        if(!lines.length||awaitingReload)return;
        setDialogError("");
        setReviewVersion(model.bom_version);
        setConfirmOpen(true);
      }}>
      {lines.length>0?<fieldset className="form-section eng-bom-fieldset"><legend>{t("Daftar material BOM")}</legend>{lines.map((l,i)=><div className="eng-bom-row" key={l.material}>
        <label>{l.material} · {t("Jumlah per meter")}<input type="number" required min="0.0001" max="99999999" step="0.0001" value={l.per_meter||""} onChange={e=>setLines(lines.map((line,n)=>n===i?{...line,per_meter:Number(e.target.value)}:line))}/></label>
        <label>{t("Scrap (%)")}<input type="number" min="0" max="999.99" step="0.01" value={Number.isFinite(l.scrap_pct)?l.scrap_pct:0} onChange={e=>setLines(lines.map((line,n)=>n===i?{...line,scrap_pct:e.target.value===""?0:Number(e.target.value)}:line))}/></label>
        {!savedMaterials.has(l.material)&&<button type="button" className="secondary" aria-label={t("Hapus material {code}",{code:l.material})} onClick={()=>setLines(lines.filter((_,n)=>n!==i))}>{t("Keluarkan")}</button>}
      </div>)}</fieldset>:<p className="empty" role="status">{t("Belum ada BOM tersimpan.")}</p>}
      {cmd.done&&<p role="status" tabIndex={-1} ref={result} className="notice">{t("Model dan BOM telah dirilis.")}</p>}
      {conflict&&<div ref={conflictAlert} tabIndex={-1} role="alert" className="alert">
        <p>{t(
          conflict.kind==="busy"&&refreshing?"Memeriksa status BOM…":
          refreshing?"BOM atau revisi model berubah. Memuat ulang snapshot terbaru…":
          lockUnverified||(conflict.kind==="busy"&&loadError)?"Status penulisan BOM belum dapat dipastikan. Coba lagi sebelum merilis.":
          loadError?"BOM atau revisi model berubah. Muat ulang snapshot terbaru gagal; coba lagi sebelum merilis.":
          versionUnavailable?"Versi BOM terbaru belum tersedia. Coba lagi sebelum merilis.":
          conflict.kind==="busy"?"BOM siap ditinjau. Periksa nilai sebelum mengonfirmasi rilis.":
          "BOM atau revisi model berubah. Tinjau ulang sebelum merilis."
        )}</p>
        {loadError&&<p>{t(loadError)}</p>}
        {awaitingReload&&<button type="button" className="secondary" aria-disabled={refreshing||undefined} aria-busy={refreshing||undefined}
          onClick={()=>{
            if(refreshing)return;
            retriedConflict.current=true;
            refresh();
          }}>{t("Coba lagi")}</button>}
        {!awaitingReload&&model.bom.length>0&&<p>{t("BOM tersimpan di server saat ini")}: {model.bom.map(b=>b.material+" · "+formatQty(Number(b.per_meter))+" ("+number(Number(b.scrap_pct??0))+"%)").join("; ")}</p>}
      </div>}
      {!conflict&&(loadError||versionUnavailable)&&<p role="alert" className="alert">{t(loadError||"Versi BOM terbaru belum tersedia. Coba lagi sebelum merilis.")} <button type="button" className="secondary" aria-disabled={refreshing||undefined} aria-busy={refreshing||undefined} onClick={()=>{if(refreshing)return;retriedInitial.current=true;refresh();}}>{t("Coba lagi")}</button></p>}
      {dialogError&&!confirmOpen&&!conflict&&<p role="alert" className="alert">{t(dialogError)}</p>}
      <div className="form-actions eng-section-actions"><button type="submit" ref={trigger} className="primary" aria-haspopup="dialog" disabled={!lines.length||cmd.busy||awaitingReload}>{t("Rilis model dan BOM")}</button></div></form>
    </div>
    <Dialog.Root open={confirmOpen} disablePointerDismissal onOpenChange={next=>{if(!next&&!cmd.busy){setConfirmOpen(false);setDialogError("");}}}>
      <Dialog.Portal><Dialog.Backdrop className="pm-dialog-backdrop" style={confirmOpen?undefined:{transition:"none"}}/>
        <Dialog.Popup className="pm-family-dialog eng-release-dialog" style={confirmOpen?undefined:{transition:"none"}} initialFocus={cancel}
          finalFocus={()=>releaseSucceeded.current?false:conflictClosed.current?(conflictAlert.current??trigger.current):(result.current??trigger.current)}>
          <form onSubmit={confirmRelease}>
            <div className="pm-dialog-head"><div><Dialog.Title>{t("Tinjau rilis model & BOM")}</Dialog.Title>
              <Dialog.Description>{t("Revisi model dan BOM akan dikunci setelah dirilis dan tidak dapat diubah langsung.")}</Dialog.Description>
            </div></div>
            <div className="eng-release-body">
              <h3>{model.code} · {model.name} · {t("Revisi")} {number(model.revision)}</h3>
              <h4>{t("Baris BOM yang akan dirilis")}</h4>
              <ul>{lines.map(l=><li key={l.material}>{l.material} · {formatQty(l.per_meter)} ({t("Scrap (%)")}: {number(l.scrap_pct)})</li>)}</ul>
              {staleInDialog&&<p className="alert" role="alert">{t("BOM atau revisi model berubah. Tutup, lalu tinjau ulang sebelum merilis.")}</p>}
              {dialogError&&<p className="alert" role="alert">{t(dialogError)}</p>}
            </div>
            <footer className="pm-footer"><button type="button" className="secondary" ref={cancel} disabled={cmd.busy} onClick={()=>{setConfirmOpen(false);setDialogError("");}}>{t("Batal")}</button>
              <PendingButton type="submit" className="primary" busy={cmd.busy} disabled={!lines.length||staleInDialog||awaitingReload}>{t("Konfirmasi rilis")}</PendingButton></footer>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root></Panel>;
}
function RouteList({model,flow,selected}:{model:Model;flow:boolean;selected:number}){
  const {t,number}=useI18n(),cmd=useCommand();
  const can=useAccess();
  const create=async(base?:number)=>{try{const res=await cmd.run("engineering/routes/draft",{model_id:model.id,base});location.hash=detail(model.id,res.id,flow);
  }catch{}};
  return <Panel title={t("Rute & kontrol")} actions={model.routes.length>0?<span className="eng-count-badge">{t("{count} rute",{count:number(model.routes.length)})}</span>:undefined}>
    {!model.routes.length&&<p className="empty">{t("Model ini belum memiliki rute.")}</p>}
    {model.routes.length>0&&<div className="eng-route-options">{model.routes.map(v=><div className="eng-route-option" key={v.id}>
    {v.model_id===model.id?<a href={detail(model.id,v.id,flow)} className="eng-route-choice" aria-current={v.id===selected?"true":undefined}>
      <span className="eng-route-choice-info"><strong>{v.code}</strong><small>{t("Revisi")} {v.revision} · {t(statusLabel(v.status))}</small></span><Icon name={v.id===selected?"pass":"arrow"} size={18}/>
    </a>:<div className="eng-route-choice eng-route-choice-static"><span className="eng-route-choice-info"><strong>{v.code}</strong><small>{t("Revisi")} {v.revision}</small></span></div>}
    {can("engineering.create")&&v.status==="Released"&&!model.routes.some(other=>other.code===v.code&&other.revision>v.revision)&&<button type="button" className="secondary" disabled={cmd.busy} onClick={()=>create(v.id)}>{t("Buat revisi rute")}</button>}
    </div>)}</div>}
    {can("engineering.create")&&<div className="form-actions eng-section-actions">
      <PendingButton type="button" className="secondary" busy={cmd.busy} onClick={()=>void create()}>{t("Buat draf rute")}</PendingButton>
    </div>}<Feedback {...cmd}/></Panel>;
}
function RouteEditor({id,flow,modelStatus,modelId,modelRoutes,refresh}:{id:number;flow:boolean;modelStatus:string;modelId:number;modelRoutes:Summary[];refresh:()=>void}){
  const {t,number}=useI18n(),query=usePlanningData<Route>("engineering/routes/"+id),cmd=useCommand();
  const inspectorId=useId();
  const can=useAccess();
  const [active,setActive]=useState<number|null>(()=>{const raw=Number(readHashParam("step"));return Number.isSafeInteger(raw)&&raw>0?raw:null;}),[notice,setNotice]=useState("");
  function selectStep(nextId:number|null){
    setActive(nextId);
    const updated=withHashParams(location.hash,{step:nextId});
    try{history.replaceState(null,"",updated);}catch{/* ignore restricted history contexts */}
  }
  const [bindingConflict,setBindingConflict]=useState<BindingConflict|null>(null);
  const [pendingBinding,setPendingBinding]=useState<{routeId:number;submittedVersion:number}|null>(null);
  const [planCommand,setPlanCommand]=useState(false);
  const [savedPlan,setSavedPlan]=useState<{route:Route;routeId:number;step:number;version:number;retryShown?:boolean}|null>(null);
  const [planReviewStep,setPlanReviewStep]=useState<number|null>(null);
  const [draftConflict,setDraftConflict]=useState<{action:string;step?:number;route:Route;submittedVersion:number}|null>(null);
  const [stepEpoch,setStepEpoch]=useState(0);
  const mounted=useRef(true);
  const planReturnFocus=useRef<{element:Element;hash:string}|null>(null);
  const pendingProcess=useRef<string|null>(null);
  const routeHeading=useRef<HTMLHeadingElement>(null),noticeRef=useRef<HTMLParagraphElement>(null);
  const stepButtons=useRef(new Map<number,HTMLButtonElement>());
  const inspector=useRef<HTMLDivElement>(null),optionsRetry=useRef<HTMLButtonElement>(null),conflictRetry=useRef<HTMLButtonElement>(null),draftConflictAlert=useRef<HTMLDivElement>(null);
  // A refreshed step or a successful retry removes its focused control.
  const stationFocus=useRef<{button:HTMLButtonElement;step?:number;station?:string;hash:string}|null>(null);
  const pendingStepFocus=useRef<{removedId:number;targetId:number|null;previousRoute:Route}|null>(null);
  const confirmedPlan=!!savedPlan&&!query.refreshing&&!query.error&&query.data?.id===savedPlan.routeId&&query.data.edit_version>=savedPlan.version;
  const awaitingPlan=!!savedPlan&&!confirmedPlan;
  const showPlanRetry=awaitingPlan&&(!query.refreshing||!!savedPlan.retryShown);
  const route=awaitingPlan?savedPlan.route:(query.data??draftConflict?.route);
  const loadStationOptions=route?.status==="Draft"&&can("engineering.edit");
  const stationOptions=usePlanningData<StationOptions>(loadStationOptions?"engineering/station-options":null);
  const step=route?.steps.find(s=>s.id===active)??route?.steps[0];
  const planReviewing=planReviewStep!==null&&planReviewStep===step?.id;
  const conflictVersionReady=!!bindingConflict&&!!route&&route.id===id&&route!==bindingConflict.route&&!query.refreshing&&!query.error&&
    (bindingConflict.kind==="route"?route.edit_version>bindingConflict.submittedVersion:route.edit_version>=bindingConflict.submittedVersion);
  const conflictOptionsReady=!loadStationOptions||(!!bindingConflict&&!!stationOptions.data&&stationOptions.data!==bindingConflict.options&&!stationOptions.refreshing&&!stationOptions.error);
  const bindingRefreshing=!!bindingConflict&&!(conflictVersionReady&&conflictOptionsReady);
  const conflictReloading=query.refreshing||(loadStationOptions&&stationOptions.refreshing);
  const draftConflictReady=!!draftConflict&&!!route&&route.id===id&&route!==draftConflict.route&&!query.refreshing&&!query.error&&route.edit_version>draftConflict.submittedVersion;
  const draftConflictRefreshing=!!draftConflict&&!draftConflictReady;
  const draftConflictUnavailable=!!draftConflict&&draftConflictReady&&(route!.status!=="Draft"||(draftConflict.step!=null&&!route!.steps.some(s=>s.id===draftConflict.step&&s.enabled!==false)));
  const bindingAwaitingReload=!!pendingBinding&&(
    query.refreshing||!!query.error||query.data?.id!==pendingBinding.routeId||query.data.edit_version<=pendingBinding.submittedVersion);
  useEffect(()=>{
    if(!pendingBinding||query.refreshing||query.error)return;
    if(query.data?.id===pendingBinding.routeId&&query.data.edit_version>pendingBinding.submittedVersion){
      setPendingBinding(null);
      setStepEpoch(v=>v+1);
    }
  },[pendingBinding,query.data,query.error,query.refreshing]);
  useLayoutEffect(()=>{
    if(draftConflictReady)draftConflictAlert.current?.focus({preventScroll:true});
  },[draftConflictReady]);
  const routeLocked=cmd.busy||bindingRefreshing||bindingAwaitingReload||awaitingPlan||planReviewing||draftConflictRefreshing||draftConflictUnavailable;
  useEffect(()=>{
    mounted.current=true;
    function relinquish(event:FocusEvent){
      if(planReturnFocus.current&&event.target!==planReturnFocus.current.element&&event.target!==document.body)
        planReturnFocus.current=null;
      if(stationFocus.current&&event.target!==stationFocus.current.button&&event.target!==optionsRetry.current&&event.target!==conflictRetry.current&&event.target!==document.body)
        stationFocus.current=null;
    }
    document.addEventListener("focusin",relinquish);
    return ()=>{mounted.current=false;document.removeEventListener("focusin",relinquish);};
  },[]);
  useLayoutEffect(()=>{
    const pending=stationFocus.current;
    if(!pending||(pending.station!==undefined&&!bindingConflict))return;
    if(location.hash!==pending.hash||step?.id!==pending.step||!loadStationOptions){
      stationFocus.current=null;
      return;
    }
    const focused=document.activeElement;
    if(focused!==document.body&&focused!==pending.button&&focused!==optionsRetry.current&&focused!==conflictRetry.current)return;
    if(stationOptions.error){
      if(!stationOptions.refreshing)optionsRetry.current?.focus();
    }else if(!stationOptions.refreshing&&stationOptions.data&&!bindingRefreshing){
      stationFocus.current=null;
      const target=pending.station===undefined?null:inspector.current?.querySelector<HTMLButtonElement>(`button[data-unbind-station="${pending.station}"]`);
      const fallback=pending.step===undefined?routeHeading.current:stepButtons.current.get(pending.step);
      (target??inspector.current?.querySelector<HTMLElement>(".eng-station-panel summary")??fallback)?.focus();
    }
  },[bindingConflict,bindingRefreshing,loadStationOptions,stationOptions.data,stationOptions.error,stationOptions.refreshing,step?.id]);
  useEffect(()=>{
    if(!pendingProcess.current||!route)return;
    const added=route.steps.find(s=>s.process===pendingProcess.current);
    if(added){selectStep(added.id);pendingProcess.current=null;}
  },[route]);
  useLayoutEffect(()=>{
    const pending=pendingStepFocus.current;
    if(!pending||!route||route===pending.previousRoute)return;
    if(route.steps.some(s=>s.id===pending.removedId))return;
    pendingStepFocus.current=null;
    const target=(pending.targetId!=null?stepButtons.current.get(pending.targetId):undefined)
      ??(route.steps[0]?stepButtons.current.get(route.steps[0].id):undefined)
      ??noticeRef.current??routeHeading.current;
    target?.focus({preventScroll:true});
  },[route]);
  useLayoutEffect(()=>{
    if(awaitingPlan&&!query.refreshing&&savedPlan&&!savedPlan.retryShown){
      setSavedPlan(current=>current&&!current.retryShown?{...current,retryShown:true}:current);
    }
  },[awaitingPlan,query.refreshing,savedPlan]);
  useLayoutEffect(()=>{
    if(!confirmedPlan||!savedPlan)return;
    const owner=planReturnFocus.current;
    planReturnFocus.current=null;
    if(owner&&owner.hash===location.hash&&savedPlan.step===step?.id&&
      (document.activeElement===document.body||document.activeElement===owner.element))noticeRef.current?.focus();
    setNotice(t("Function Plan tersimpan."));
    setSavedPlan(null);
    setStepEpoch(v=>v+1);
    refresh();
  },[confirmedPlan,savedPlan,step?.id,refresh,t]);
  if(query.error&&!awaitingPlan&&!bindingAwaitingReload&&!bindingConflict&&!draftConflict)return <p className="alert" role="alert">{t(query.error)} <button type="button" onClick={query.refresh}>{t("Coba lagi")}</button></p>;
  if(!route){
    if(query.error&&(bindingConflict||pendingBinding||draftConflict))return <p className="alert" role="alert">{t(query.error)}{" "}<button type="button" className="secondary" aria-disabled={query.refreshing||undefined} aria-busy={query.refreshing||undefined} onClick={()=>{if(!query.refreshing)query.refresh();}}>{t("Coba lagi")}</button></p>;
    return <LoadStatus label="Memuat spesifikasi…"/>;
  }
  const draft=route.status==="Draft";
  const procedures=routeProcedures(route.steps);
  const optionsReadError=stationOptions.error;
  async function edit(action:string,values:Record<string,unknown>={},selection?:StationSelection,propagate=false){
    if(bindingRefreshing||bindingAwaitingReload||awaitingPlan||planReviewing||draftConflictRefreshing||draftConflictUnavailable)return false;
    if(values.step!=null){
      const targetStep=route!.steps.find(s=>s.id===Number(values.step));
      if(targetStep&&!isSupportedFlowControl(targetStep.flow_control))return false;
    }
    if(action==="configure"&&values.control!=null&&!isSupportedFlowControl(Number(values.control)))return false;
    if(action==="release"&&route!.steps.some(s=>s.enabled!==false&&(!isSupportedFlowControl(s.flow_control)||!!stepCrossProtocolWarning(s))))return false;
    const submittedVersion=route!.edit_version;
    const button=document.activeElement;
    stationFocus.current=selection&&action==="unbind"&&button instanceof HTMLButtonElement&&button.dataset.unbindStation===String(values.station)
      ?{button,step:selection.step,station:String(values.station),hash:location.hash}:null;
    setPlanCommand(false);
    setBindingConflict(null);
    setDraftConflict(null);
    setNotice("");
    try{
      await cmd.run("engineering/routes/edit",{route:id,action,...values,version:submittedVersion});
      stationFocus.current=null;
      setPendingBinding({routeId:id,submittedVersion});
      query.refresh();refresh();
      return true;
    }
    catch(error){
      if(error instanceof CommandError&&error.status===409){
        if(selection){
          const catalogueOnly=error.code==="STATION_NOT_ACTIVE"||error.code==="STATION_PROFILE_INCOMPATIBLE";
          setPendingBinding(null);
          setDraftConflict(null);
          setBindingConflict({...selection,route:route!,options:stationOptions.data,submittedVersion,kind:catalogueOnly?"station":"route"});
          query.refresh();
          if(loadStationOptions)stationOptions.refresh();
        }else{
          stationFocus.current=null;
          setPendingBinding(null);
          setBindingConflict(null);
          setDraftConflict({action,step:values.step!=null?Number(values.step):undefined,route:route!,submittedVersion});
          query.refresh();
        }
      }else stationFocus.current=null;
      if(propagate)throw error;
      return false;
    }
  }
  async function saveFunctionPlan(stepId:number,plan:FunctionPlan,version:number){
    if(bindingRefreshing||bindingAwaitingReload||awaitingPlan||!route)return;
    const targetStep=route.steps.find(s=>s.id===stepId);
    if(targetStep&&!isSupportedFlowControl(targetStep.flow_control))return;
    const origin=document.activeElement;
    planReturnFocus.current=origin?.closest(".eng-fp-editor")?{element:origin,hash:location.hash}:null;
    setPlanCommand(true);
    setBindingConflict(null);
    setNotice("");
    try{
      const receipt=await cmd.run<{id?:number;step?:number;edit_version?:number}>("engineering/routes/edit",{route:id,version,action:"function_plan",step:stepId,plan});
      if(!mounted.current)return;
      const routeId=typeof receipt.id==="number"?receipt.id:id;
      const savedStep=typeof receipt.step==="number"?receipt.step:stepId;
      const targetVersion=typeof receipt.edit_version==="number"?Math.max(version+1,receipt.edit_version):version+1;
      setSavedPlan({route,routeId,step:savedStep,version:targetVersion});
    }catch(error){
      if(mounted.current)planReturnFocus.current=null;
      throw error;
    }
    if(mounted.current)query.refresh();
  }
  const writable=draft&&can("engineering.edit");
  const activeStepMeta=[step?.step_settings.function_software,step?.recipe?.template_kind].filter(Boolean).join(" · ");
  return <Panel title={route.code+" · "+t("Revisi")+" "+route.revision} headingRef={routeHeading} actions={<span className={"status "+statusTone(route.status)}><i aria-hidden="true"/>{t(statusLabel(route.status))}</span>}>
    {draft&&can("engineering.edit")&&<details className="form-disclosure eng-route-add"><summary><span>{t("Tambah langkah proses")}</span><Icon name="chevron" size={16}/></summary><div className="eng-disclosure-body">
      <p className="eng-concept-note">{t("Langkah pada rute (route_steps): tiap langkah memiliki urutan, Flow Control (0–2), dan revisi resep sendiri. Daftar tes dapat disusun, disalin, diurutkan, dan disimpan sebelum station fisik diikat.")}</p>
      <Records name="processes" chooseDisabled={routeLocked} choose={r=>{
      const code=String(r.cells[0]);
      const existing=route.steps.find(s=>s.process===code);
      if(existing){selectStep(existing.id);setNotice(t("Proses {code} sudah ada di rute ini.",{code}));return;}
      pendingProcess.current=code;void edit("add",{process:r.id});
    }}/></div></details>}
    {!step&&<p className="empty">{t("Rute ini belum memiliki langkah proses.")}</p>}
    <div className="engineering-route">
      <nav aria-label={t("Urutan proses")}>{procedures.map(entries=>
        <details key={entries[0].id} open className="form-disclosure"><summary><span>{entries[0].step_settings.procedure||t("Urutan proses")}</span><Icon name="chevron" size={16}/></summary>
          <ol>{entries.map(entry=>{
            const activeStationCount=entry.stations.filter(s=>s.active).length;
            const planLabel=entry.recipe?.parameters?.function_plan?.name||entry.recipe?.code||t("Belum ada plan");
            const metaParts=[
              entry.step_settings.function_software,
              entry.recipe?.template_kind,
              activeStationCount>0?t("{count} station fisik",{count:number(activeStationCount)}):t("Belum ada station fisik"),
              planLabel,
            ].filter(Boolean);
            return <li key={entry.id}><button type="button" disabled={planReviewing&&entry.id!==step?.id} ref={el=>{if(el)stepButtons.current.set(entry.id,el);else stepButtons.current.delete(entry.id);}} aria-pressed={entry.id===step?.id} aria-controls={inspectorId}
              onClick={()=>{setNotice("");setDraftConflict(null);selectStep(entry.id);}}><span className="eng-step-position">{entry.position}.</span>{" "}<span className="eng-step-btn-body"><span>{entry.name}</span><small className="eng-step-btn-meta">{metaParts.join(" · ")}</small></span></button></li>;
          })}</ol>
        </details>)}</nav>
      {step&&<div ref={inspector} id={inspectorId} className="eng-step-inspector">
        <div className="eng-inspector-heading" aria-live="polite" aria-atomic="true">
          <span>{t("Langkah {current} dari {total}",{current:route.steps.indexOf(step)+1,total:route.steps.length})}{activeStepMeta&&` · ${activeStepMeta}`}</span>
          <h3>{step.process} · {step.name}</h3>
        </div>
        {flow&&!writable?<ReadOnlyStep key={step.id} step={step}/>:<StepEditor key={step.id+"/"+stepEpoch} routeId={id} routeCode={route.code} routeRevision={route.revision} step={step} steps={route.steps} modelRoutes={modelRoutes} editVersion={route.edit_version} editable={writable} busy={cmd.busy||bindingRefreshing||bindingAwaitingReload||awaitingPlan||draftConflictRefreshing||draftConflictUnavailable} recovered={bindingConflict?.step===step.id?bindingConflict:null} edit={edit} onSavePlan={saveFunctionPlan} onPlanReview={setPlanReviewStep} flow={flow} stationOptions={stationOptions} onRemoved={()=>{
          const ordered=procedures.flat();
          const idx=ordered.findIndex(s=>s.id===step.id);
          const nearest=ordered[idx+1]??ordered[idx-1]??null;
          pendingStepFocus.current={removedId:step.id,targetId:nearest?.id??null,previousRoute:route};
          selectStep(nearest?.id??null);
          setNotice(t("Langkah proses dikeluarkan dari draf rute."));
          query.refresh();refresh();
        }}/>}
      </div>}
    </div>
    {(confirmedPlan||notice)&&<p ref={noticeRef} tabIndex={-1} className="notice" role="status">{confirmedPlan?t("Function Plan tersimpan."):notice}</p>}
    {awaitingPlan&&<div className={query.refreshing?"notice":"alert"}>
      <span id={inspectorId+"-plan-sync"} role={query.refreshing?undefined:"alert"}>{t(query.refreshing?"Memuat versi rute terbaru…":query.error??"Versi terbaru belum tersedia. Muat ulang untuk meninjau perubahan.")}</span>
      {showPlanRetry&&<>{" "}<button type="button" className="secondary" aria-describedby={inspectorId+"-plan-sync"} aria-disabled={query.refreshing||undefined} aria-busy={query.refreshing||undefined} onClick={event=>{
        if(query.refreshing)return;
        if(document.activeElement===event.currentTarget)planReturnFocus.current={element:event.currentTarget,hash:location.hash};
        query.refresh();
      }}>{t("Coba lagi")}</button></>}
    </div>}
    {optionsReadError&&<p className={stationOptions.refreshing?"notice":"alert"} role={stationOptions.refreshing?"status":"alert"}>
      {stationOptions.refreshing?<span>{t("Memuat ulang rute dan pilihan station…")}</span>:<>{t("Station")} · {t(optionsReadError)}</>}{" "}
      <button type="button" ref={optionsRetry} className="secondary" aria-disabled={stationOptions.refreshing}
        onClick={event=>{
          if(stationOptions.refreshing)return;
          if(!bindingConflict&&document.activeElement===event.currentTarget)
            stationFocus.current={button:event.currentTarget,step:step?.id,hash:location.hash};
          stationOptions.refresh();
          if(bindingConflict&&!conflictVersionReady&&!query.refreshing)query.refresh();
        }}>{t("Coba lagi")}</button>
    </p>}
    {bindingAwaitingReload&&<p className={query.refreshing?"notice":"alert"} role={query.refreshing?"status":"alert"}>
      <span id={inspectorId+"-await-sync"}>{t(query.refreshing?"Memuat versi rute terbaru…":query.error??"Versi terbaru belum tersedia. Muat ulang untuk meninjau perubahan.")}</span>{" "}
      <button type="button" className="secondary" aria-describedby={inspectorId+"-await-sync"} aria-disabled={query.refreshing||undefined} aria-busy={query.refreshing||undefined}
        onClick={()=>{if(!query.refreshing)query.refresh();}}>{t("Coba lagi")}</button>
    </p>}
    {bindingConflict&&!optionsReadError&&<p className={bindingRefreshing&&!conflictReloading?"alert":"notice"} role={bindingRefreshing&&!conflictReloading?"alert":"status"}>
      <span id={inspectorId+"-binding-sync"}>{t(bindingRefreshing?(conflictReloading?"Memuat ulang rute dan pilihan station…":query.error??"Versi terbaru belum tersedia. Muat ulang untuk meninjau perubahan."):"Tinjau langkah dan pilihan station terbaru sebelum mengirim ulang.")}</span>{" "}
      {bindingRefreshing&&<button type="button" ref={conflictRetry} className="secondary" aria-describedby={inspectorId+"-binding-sync"} aria-disabled={conflictReloading||undefined} aria-busy={conflictReloading||undefined}
        onClick={()=>{
          if(conflictReloading)return;
          if(!conflictVersionReady)query.refresh();
          if(loadStationOptions)stationOptions.refresh();
        }}>{t("Coba lagi")}</button>}
    </p>}
    {draftConflict&&<div ref={draftConflictAlert} tabIndex={-1} className={draftConflictRefreshing&&query.refreshing?"notice":"alert"} role={draftConflictRefreshing&&query.refreshing?"status":"alert"}>
      {draftConflictRefreshing
        ?<>
          <span id={inspectorId+"-draft-sync"}>{t(query.refreshing?"Memuat versi rute terbaru…":query.error??"Versi terbaru belum tersedia. Muat ulang untuk meninjau perubahan.")}</span>{" "}
          {!query.refreshing&&<button type="button" className="secondary" aria-describedby={inspectorId+"-draft-sync"} onClick={()=>query.refresh()}>{t("Coba lagi")}</button>}
        </>
        :draftConflictUnavailable
          ?<p>{t("Langkah ini sudah diarsipkan atau rutenya telah dirilis.")}</p>
          :<>
            <p>{t("Rute berubah ke versi {version}. Draf Anda tetap dipertahankan; tinjau perubahan lalu klik Simpan secara eksplisit untuk menyimpan ke versi terbaru.",{version:number(route.edit_version)})}</p>
            <div className="form-actions"><button type="button" className="secondary" onClick={()=>{setDraftConflict(null);setStepEpoch(v=>v+1);}}>{t("Gunakan versi server")}</button></div>
          </>}
    </div>}
    {!bindingConflict&&!planCommand&&!draftConflict&&<Feedback {...cmd}/>}
    <RouteRelease route={route} modelStatus={modelStatus} modelId={modelId} editing={routeLocked}
      onUnbind={(stepId,stationId,version)=>edit("unbind",{step:stepId,station:stationId,version},{step:stepId,station:String(stationId),profile:"",open:false},true)}
      onConflict={(submittedVersion,error)=>{
        const sameVersionBlocker=error instanceof CommandError&&(
          error.code==="STEP_OPERATION_PROFILE_NOT_RELEASED"||
          error.code==="REQUIRED_STEP_STATION_MISSING"||
          error.code==="CROSS_PROTOCOL_FUNCTION_PLAN_REVIEW_REQUIRED"||
          error.code==="FUNCTION_PLAN_COPY_SOURCE_UNVERIFIED"||
          error.code==="FUNCTION_PLAN_COPY_ROWS_UNVERIFIED"||
          error.code==="FUNCTION_PLAN_COPY_REVIEW_MISMATCH"
        );
        if(error instanceof CommandError&&error.status===409&&!sameVersionBlocker){
          setPendingBinding(null);
          setBindingConflict({step:step?.id??-1,station:"",profile:"",open:false,route,options:stationOptions.data,submittedVersion,kind:"route"});
        }
        query.refresh();
        if(loadStationOptions)stationOptions.refresh();
      }}
      onReleased={()=>{query.refresh();refresh();}}/></Panel>;
}
function RouteRelease({route,modelStatus,modelId,editing,onUnbind,onConflict,onReleased}:{route:Route;modelStatus:string;modelId:number;editing:boolean;onUnbind:(stepId:number,stationId:number,version:number)=>Promise<boolean>;onConflict:(submittedVersion:number,error:unknown)=>void;onReleased:()=>void}){
  const {t,number}=useI18n(),can=useAccess(),cmd=useCommand(),copyConfirmId=useId();
  const trigger=useRef<HTMLButtonElement>(null),cancel=useRef<HTMLButtonElement>(null),result=useRef<HTMLParagraphElement>(null);
  const popup=useRef<HTMLDivElement>(null),staleAlert=useRef<HTMLParagraphElement>(null),failureAlert=useRef<HTMLParagraphElement>(null);
  const profileAlert=useRef<HTMLDivElement>(null),unboundAlert=useRef<HTMLDivElement>(null);
  // Lock the exact route detail snapshot reviewed by the operator so Confirm never silently submits a newer revision.
  const [reviewSnapshot,setReviewSnapshot]=useState<Route|null>(null);
  const [copyConfirmed,setCopyConfirmed]=useState(false);
  const [failure,setFailure]=useState<Error|null>(null);
  const [rejectedVersion,setRejectedVersion]=useState<number|null>(null);
  const [needsReview,setNeedsReview]=useState(false);
  const permitted=route.status==="Draft"&&can("engineering.release");
  const reviewedRoute=reviewSnapshot??route;
  const reviewVersion=reviewSnapshot?.edit_version??null;
  const steps=reviewedRoute.steps.filter(step=>step.enabled!==false);
  const liveSteps=route.steps.filter(step=>step.enabled!==false);
  const mandatory=liveSteps.filter(step=>step.required_for_completion);
  const unbound=mandatory.filter(step=>!step.stations.some(station=>station.active));
  const profileBlockers=liveSteps.flatMap(step=>step.stations
    .filter(station=>station.binding_active!==false&&!!station.release_blocker)
    .map(station=>({step,station})));
  const invalidControl=steps.filter(step=>step.flow_control===0&&step.required_for_completion);
  const unsupportedControl=steps.filter(step=>!isSupportedFlowControl(step.flow_control));
  const copiedSteps=useMemo(()=>inspectRouteCopiedSteps(steps),[steps]);
  const crossProtocolCopies=copiedSteps.filter(item=>item.status==="cross_protocol");
  const unverifiedCopies=copiedSteps.filter(item=>item.status!=="eligible"&&item.status!=="cross_protocol");
  const eligibleCopies=copiedSteps.filter(item=>item.status==="eligible");
  const requiresCopyConfirmation=eligibleCopies.length>0&&crossProtocolCopies.length===0&&unverifiedCopies.length===0;
  const stale=reviewSnapshot!==null&&(
    reviewSnapshot.id!==route.id||
    reviewSnapshot.edit_version!==route.edit_version||
    route.status!=="Draft"||
    copiedStepsSignature(reviewSnapshot.steps)!==copiedStepsSignature(route.steps)
  );
  const failureExplained=failure instanceof CommandError&&(
    (failure.code==="STEP_OPERATION_PROFILE_NOT_RELEASED"&&profileBlockers.length>0)||
    (failure.code==="REQUIRED_STEP_STATION_MISSING"&&unbound.length>0)||
    (failure.code==="ROUTE_VERSION_CONFLICT"&&stale)
  );
  const modelNotReleased=modelStatus!=="Released";
  const missingRecipes=steps.filter(step=>step.recipe_version_id!=null&&!step.recipe);
  const recipes=new Map(steps.flatMap(step=>step.recipe&&step.recipe_version_id!=null?[[step.recipe_version_id,step.recipe] as const]:[]));
  const versionRejected=rejectedVersion!==null&&rejectedVersion===reviewedRoute.edit_version;
  const blocked=editing||cmd.busy||cmd.done||!permitted||modelNotReleased||missingRecipes.length>0||!mandatory.length||invalidControl.length>0||unsupportedControl.length>0||crossProtocolCopies.length>0||unverifiedCopies.length>0||(requiresCopyConfirmation&&!copyConfirmed)||unbound.length>0||profileBlockers.length>0||stale||needsReview||versionRejected||!!failure;
  const open=reviewSnapshot!==null&&permitted;
  useLayoutEffect(()=>{
    if(!open||cmd.busy||!blocked)return;
    if(!failure&&!versionRejected&&!needsReview&&!stale)return;
    const active=document.activeElement;
    const lost=!active||active===document.body||!popup.current?.contains(active)||active.hasAttribute("data-base-ui-focus-guard");
    if(!lost)return;
    (staleAlert.current??profileAlert.current??unboundAlert.current??failureAlert.current??cancel.current)?.focus({preventScroll:true});
  },[open,cmd.busy,blocked,stale,failure,failureExplained,profileBlockers.length,unbound.length,versionRejected,needsReview]);
  function closeReview(){
    setReviewSnapshot(null);setCopyConfirmed(false);setFailure(null);setRejectedVersion(null);setNeedsReview(false);
  }
  function wrapDialogTab(event:KeyboardEvent<HTMLDivElement>){
    if(event.key!=="Tab"||event.altKey||event.ctrlKey||event.metaKey)return;
    const dialog=event.currentTarget;
    const tabbables=Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])'
    )).filter(el=>{
      if(el.tabIndex<0||el.hasAttribute("inert")||el.hasAttribute("data-base-ui-focus-guard"))return false;
      const style=getComputedStyle(el);
      if(style.display==="none"||style.visibility==="hidden")return false;
      return el.getClientRects().length>0;
    });
    if(!tabbables.length){event.preventDefault();return;}
    const first=tabbables[0],last=tabbables[tabbables.length-1];
    const active=document.activeElement as HTMLElement|null;
    if(event.shiftKey){
      if(!active||active===first||!dialog.contains(active)){event.preventDefault();last.focus();}
    }else if(!active||active===last||!dialog.contains(active)){
      event.preventDefault();first.focus();
    }
  }
  async function submit(event:FormEvent){
    event.preventDefault();
    if(!open||blocked||!reviewSnapshot)return;
    const submittedVersion=reviewSnapshot.edit_version;
    const reviewedCopies=buildReviewedCopiesPayload(eligibleCopies);
    if(copiedSteps.length>0&&!reviewedCopies)return;
    setFailure(null);
    try{
      const body:Record<string,unknown>={route:reviewSnapshot.id,version:submittedVersion,action:"release"};
      if(reviewedCopies)body.reviewed_copies=reviewedCopies;
      await cmd.run("engineering/routes/edit",body);
      closeReview();onReleased();
    }catch(error){
      setCopyConfirmed(false);
      setRejectedVersion(submittedVersion);
      setNeedsReview(true);
      setFailure(error instanceof Error?error:new Error("Layanan belum dapat memenuhi permintaan."));
      onConflict(submittedVersion,error);
    }
  }
  if(!permitted&&!cmd.done)return null;
  return <Dialog.Root open={open} disablePointerDismissal onOpenChange={next=>{if(!next&&!cmd.busy)closeReview();}}>
    {cmd.done?<p role="status" tabIndex={-1} ref={result} className="notice">{t("Revisi rute telah dirilis.")}</p>:
    <button type="button" ref={trigger} className="primary" disabled={editing} aria-haspopup="dialog" onClick={()=>{setFailure(null);setRejectedVersion(null);setNeedsReview(false);setCopyConfirmed(false);setReviewSnapshot(route);}}>{t("Rilis revisi rute")}</button>}
    <Dialog.Portal><Dialog.Backdrop className="pm-dialog-backdrop"/>
      <Dialog.Popup ref={popup} className="pm-family-dialog eng-release-dialog" aria-modal="true" onKeyDown={wrapDialogTab} initialFocus={cancel} finalFocus={()=>result.current??trigger.current}>
        <form onSubmit={submit}>
          <div className="pm-dialog-head"><div><Dialog.Title>{t("Tinjau rilis rute")}</Dialog.Title>
            <Dialog.Description>{t("Periksa revisi rute dan resep sebelum mengonfirmasi rilis.")}</Dialog.Description>
          </div></div>
          <div className="eng-release-body"><h3>{reviewedRoute.code} · {t("Revisi")} {number(reviewedRoute.revision)}</h3>
            {recipes.size>0&&<><h4>{t("Resep terikat")}</h4><ul>{Array.from(recipes,([id,recipe])=><li key={id}>{recipe.code} · {t("Revisi")} {number(recipe.revision)}{recipe.status?" · "+t(statusLabel(recipe.status)):""}</li>)}</ul>
              <p>{t("Resep terikat yang masih draf akan ikut dirilis.")}</p></>}
            {!recipes.size&&<p>{t("Tidak ada resep terikat pada rute ini.")}</p>}
            {missingRecipes.length>0&&<div className="alert" role="alert"><p>{t("Detail revisi resep pada langkah berikut tidak dapat dimuat lengkap. Rilis rute diblokir sampai detail revisi tersedia penuh.")}</p>
              <ul>{missingRecipes.map(step=><li key={step.id}>{number(step.position)}. {step.process} · {step.name} (#{number(step.recipe_version_id??0)})</li>)}</ul>
            </div>}
            {modelNotReleased&&<div className="alert"><p>{t("Revisi model belum dirilis. Rilis model dan BOM terlebih dahulu sebelum merilis rute.")}</p>
              <a className="text-action" href={detail(modelId)}>{t("Buka detail model")}</a></div>}
            {!mandatory.length&&<p className="alert">{t("Rute perlu satu langkah wajib.")}</p>}
            {invalidControl.length>0&&<div className="alert"><p>{t("Langkah observasi (Flow Control 0) tidak dapat ditandai wajib untuk selesai.")}</p>
              <ul>{invalidControl.map(step=><li key={step.id}>{number(step.position)}. {step.process} · {step.name}</li>)}</ul>
            </div>}
            {unsupportedControl.length>0&&<div className="alert" role="alert"><p>{t("Flow Control di luar 0, 1, atau 2 tidak didukung MES. Ubah langkah berikut ke Control 0, 1, atau 2 sebelum rilis.")}</p>
              <ul>{unsupportedControl.map(step=><li key={step.id}>{number(step.position)}. {step.process} · {step.name} ({flowControlLabel(step.flow_control,t)})</li>)}</ul>
            </div>}
            {crossProtocolCopies.length>0&&<div className="alert" role="alert"><p>{t("Salinan Function Plan lintas protokol berstatus tinjauan draf dan memblokir rilis rute. MES tidak mengklaim kompatibilitas protokol; selesaikan atau ganti plan pada langkah berikut sebelum rilis.")}</p>
              <ul>{crossProtocolCopies.map(item=><li key={item.stepId}>{number(item.position)}. {item.process} · {item.stepName} ({item.sourceProtocol} → {item.targetProtocol})</li>)}</ul>
            </div>}
            {unverifiedCopies.length>0&&<div className="alert" role="alert"><p>{t("Salinan Function Plan tidak dapat disahkan untuk rilis")}</p>
              <ul>{unverifiedCopies.map(item=><li key={item.stepId}>
                {number(item.position)}. {item.process} · {item.stepName}:{" "}
                {t(item.status==="chained_copy"
                  ?"Salinan bertingkat belum disahkan untuk rilis rute."
                  :item.status==="row_provenance_mismatch"
                    ?"Rujukan atau isi baris salinan tidak cocok dengan provenance sumber."
                    :item.status==="incomplete_details"
                      ?"Detail revisi resep salinan tidak dapat dimuat lengkap. Rilis diblokir."
                      :"Asal atau revisi sumber salinan tidak lengkap atau tidak pasti.")}
                {item.status==="incomplete_details"&&item.detailIssues.length>0&&<> ({item.detailIssues.join("; ")})</>}
              </li>)}</ul>
            </div>}
            {eligibleCopies.length>0&&<section className="eng-release-copy-review" aria-labelledby={copyConfirmId+"-title"}>
              <h4 id={copyConfirmId+"-title"}>{t("Tinjauan salinan Function Plan seprotokol (wajib dikonfirmasi)")}</h4>
              <p className="meta" id={copyConfirmId+"-hint"}>{t("Periksa sumber, protokol, revisi resep, serta urutan perintah, titik, dan frame di bawah. Konfirmasi rilis mengikat persis langkah dan revisi resep yang ditinjau.")}</p>
              {eligibleCopies.map(item=>{
                const cmdCaptionId=`${copyConfirmId}-cmd-${item.stepId}`;
                return <div key={item.stepId} className="eng-release-copy-card" data-copy-step={item.stepId}>
                  <p><strong>{number(item.position)}. {item.process} · {item.stepName}</strong></p>
                  <dl className="eng-release-copy-meta">
                    <div><dt>{t("Sumber salinan")}</dt><dd>{item.sourceLabel}</dd></div>
                    <div><dt>{t("Protokol salinan")}</dt><dd><code>{item.sourceProtocol}</code> → <code>{item.targetProtocol}</code></dd></div>
                    <div><dt>{t("Revisi resep tujuan")}</dt><dd>{item.recipeCode} · {t("Revisi")} {number(item.recipeRevision??0)} (#{number(item.recipeId??0)})</dd></div>
                  </dl>
                  <div className="eng-release-copy-lists">
                    <p><strong>{t("Daftar perintah ({count})",{count:number(item.commands.length)})}</strong></p>
                    {item.commands.length>0&&<p className="meta">{t("Seluruh field perintah tersimpan pada revisi terpin ditampilkan di bawah; nilai Wait Time mentah tidak mengasumsikan satuan.")}</p>}
                    {item.commands.length>0?<div className="eng-release-copy-scroll" tabIndex={0} role="region" aria-labelledby={cmdCaptionId}>
                      <table className="eng-release-copy-table">
                        <caption id={cmdCaptionId} className="sr-only">{t("Daftar perintah {code} · Revisi {revision}",{code:item.recipeCode||"—",revision:number(item.recipeRevision??0)})}</caption>
                        <thead><tr>
                          <th scope="col">{t("Urutan MES")}</th>
                          <th scope="col">{t("ID baris asal")}</th>
                          <th scope="col">{t("CMDGROUP")}</th>
                          <th scope="col">{t("Execution Order")}</th>
                          <th scope="col">{t("Command ID")}</th>
                          <th scope="col">{t("Command title")}</th>
                          <th scope="col">{t("Execution Way")}</th>
                          <th scope="col">{t("Data Length")}</th>
                          <th scope="col">{t("Write Data")}</th>
                          <th scope="col">{t("Wait Time (mentah, satuan belum diverifikasi)")}</th>
                          <th scope="col">{t("Register")}</th>
                          <th scope="col">{t("Parameter lain")}</th>
                        </tr></thead>
                        <tbody>{item.commands.map((c,idx)=>{
                          const registerParts=[
                            c.registerId?`ID=${c.registerId}`:"",
                            c.registerLength?`Length=${c.registerLength}`:"",
                            c.register?`Register=${c.register}`:"",
                          ].filter(Boolean);
                          const otherParts=[
                            c.serialNumber?`${t("Serial number")}=${c.serialNumber}`:"",
                            c.controlId?`${t("Control ID")}=${c.controlId}`:"",
                            c.remark?`${t("Remark")}=${c.remark}`:"",
                            c.sourceItemId?`source_item_id=${c.sourceItemId}`:"",
                            c.mesId!==null?`${t("ID MES")}=#${c.mesId}`:"",
                            c.testItemId!==null?`${t("Item uji terikat")}=#${c.testItemId}`:"",
                            c.portRole?`port_role=${c.portRole}`:"",
                            c.timeoutMs!==null&&c.timeoutMs>0?`timeout_ms=${c.timeoutMs} ms`:"",
                            c.retryCount!==null&&c.retryCount>0?`retry_count=${c.retryCount}`:"",
                            c.delayMs!==null&&c.delayMs>0?`delay_ms=${c.delayMs} ms`:"",
                            ...c.extraParams.map(([k,v])=>`${k}=${v}`),
                          ].filter(Boolean);
                          return <tr key={`${c.rowId}-${c.position}-${idx}`}>
                            <th scope="row">{number(c.position)}</th>
                            <td><code>{c.sourceId||c.rowId||"—"}</code></td>
                            <td>{c.commandGroup!==null?c.commandGroup:"—"}</td>
                            <td>{c.sourceOrder!==null?c.sourceOrder:"—"}</td>
                            <td><code>{c.commandCode||"—"}</code></td>
                            <td className="eng-release-copy-wrap">{c.commandTitle||"—"}</td>
                            <td>{c.executionWay||"—"}</td>
                            <td>{c.dataLength!==null?c.dataLength:"—"}</td>
                            <td>{c.writeData!==""?<code>{c.writeData}</code>:"—"}</td>
                            <td>{c.waitTimeRaw!==""?<code>{c.waitTimeUnit==="ms"?`${c.waitTimeRaw} ms`:c.waitTimeRaw}</code>:"—"}</td>
                            <td className="eng-release-copy-wrap">{registerParts.length>0?registerParts.join(" · "):"—"}</td>
                            <td className="eng-release-copy-wrap">{otherParts.length>0?otherParts.join(" · "):"—"}</td>
                          </tr>;
                        })}</tbody>
                      </table>
                    </div>:<p className="meta">{t("Tidak ada baris perintah.")}</p>}
                    <p><strong>{t("Daftar titik ({count})",{count:number(item.points.length)})}</strong></p>
                    {item.points.length>0?<ol className="eng-release-copy-items">{item.points.map((pt,idx)=><li key={`${pt.id}-${idx}`}>
                      <code>{pt.id}</code>{Object.entries(pt.values??{}).filter(([,v])=>v!=="").map(([k,v])=>` · ${k}=${v}`).join("")}
                    </li>)}</ol>:<p className="meta">{t("Tidak ada baris titik.")}</p>}
                    <p><strong>{t("Daftar frame ({count})",{count:number(item.frames.length)})}</strong></p>
                    {item.frames.length>0?<ol className="eng-release-copy-items">{item.frames.map((fr,idx)=><li key={`${fr.id}-${idx}`}>
                      <code>{fr.id}</code>{Object.entries(fr.values??{}).filter(([,v])=>v!=="").map(([k,v])=>` · ${k}=${v}`).join("")}
                    </li>)}</ol>:<p className="meta">{t("Tidak ada baris frame.")}</p>}
                  </div>
                </div>;
              })}
              {requiresCopyConfirmation&&<label className="eng-release-copy-confirm" htmlFor={copyConfirmId}>
                <input id={copyConfirmId} type="checkbox" checked={copyConfirmed}
                  disabled={editing||cmd.busy||stale||needsReview||versionRejected}
                  aria-describedby={copyConfirmId+"-hint"}
                  onChange={e=>setCopyConfirmed(e.target.checked)}/>
                <span>{t("Saya telah meninjau sumber, protokol, revisi resep, serta isi dan urutan daftar perintah, titik, dan frame pada seluruh salinan di atas dan menyetujui rilis rute ini.")}</span>
              </label>}
            </section>}
            {unbound.length>0&&<div ref={unboundAlert} tabIndex={-1} className="alert" role="alert"><p>{t("Lengkapi station aktif pada langkah wajib berikut sebelum rilis.")}</p>
              <ul>{unbound.map(step=><li key={step.id}>{number(step.position)}. {step.process} · {step.name}
                {step.stations.filter(station=>station.binding_active&&station.station_active===false).map(station=>
                  <div key={station.station_id??station.code}>{t("Station {station} nonaktif · profil {profile}",{
                    station:station.code,profile:station.profile_code??String(station.operation_profile_id??"—"),
                  })}{station.profile_status&&" ("+t(statusLabel(station.profile_status))+")"}</div>
                )}
              </li>)}</ul>
            </div>}
            {profileBlockers.length>0&&<div ref={profileAlert} tabIndex={-1} className="alert" role="alert"><p>{t("Profil operasi station pada langkah rute belum dirilis.")}</p>
              <ul>{profileBlockers.map(({step,station})=><li key={step.id+"/"+station.code}>
                <div>{t("Langkah {step} · station {station} · profil {profile} ({status})",{
                  step:number(step.position)+". "+step.process,station:station.code,
                  profile:station.profile_code??String(station.operation_profile_id??"—"),status:t(statusLabel(station.profile_status??"—")),
                })}</div>
                <small>{t("Alasan")}: {t(station.release_blocker?commandErrorMessage(station.release_blocker):"—")}</small>{can("engineering.edit")&&station.station_id!=null&&isSupportedFlowControl(step.flow_control)&&<button type="button" className="secondary"
                  disabled={editing||cmd.busy||stale||needsReview||versionRejected} aria-label={t("Lepas station {code}",{code:station.code})}
                  onClick={async()=>{
                    if(!isSupportedFlowControl(step.flow_control)||reviewVersion===null||stale||needsReview||versionRejected)return;
                    const submittedVersion=reviewVersion;
                    setFailure(null);
                    try{if(await onUnbind(step.id,station.station_id!,submittedVersion))closeReview();}
                    catch(error){
                      setRejectedVersion(submittedVersion);
                      setNeedsReview(true);
                      setFailure(error instanceof Error?error:new Error("Layanan belum dapat memenuhi permintaan."));
                    }
                  }}>{t("Lepas station")}</button>}
              </li>)}</ul>
            </div>}
            {stale&&<p ref={staleAlert} tabIndex={-1} className="alert" role="alert">{t("Draf berubah. Tutup, lalu tinjau revisi terbaru.")}</p>}
            {failure&&!failureExplained&&<p ref={failureAlert} tabIndex={-1} className="alert" role="alert">{t(failure.message)}</p>}
          </div>
          <footer className="pm-footer"><button type="button" className="secondary" ref={cancel} autoFocus disabled={cmd.busy} onClick={closeReview}>{t("Batal")}</button>
            <PendingButton type="submit" className="primary" busy={cmd.busy} disabled={blocked}>{t("Konfirmasi rilis")}</PendingButton></footer>
        </form>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
type Edit=(action:string,values?:Record<string,unknown>,selection?:StationSelection)=>Promise<boolean>;
function ReadOnlyStep({step}:{step:Step}){
  const {t,number}=useI18n();
  const [inspectPlan,setInspectPlan]=useState(false);
  const activeStations=step.stations.filter(s=>s.active).map(s=>s.code);
  const criteriaItems=(step.recipe?.items??[]).filter(item=>!isProvenanceMarker(item));
  const sourceCommands=step.recipe?.legacy_provenance?.source_command_count??step.recipe?.commands?.length??0;
  const sourceItems=step.recipe?.legacy_provenance?.source_item_count??criteriaItems.length;
  const commandOnly=Boolean(step.recipe&&(step.recipe.legacy_provenance?.source_structure==="command_only"||(criteriaItems.length===0&&sourceCommands>0)));
  const hasPlan=Boolean(step.recipe&&(step.recipe.parameters?.function_plan||(step.recipe.commands&&step.recipe.commands.length>0)));
  const unsupportedControl=!isSupportedFlowControl(step.flow_control);
  const crossProtocolCopy=stepCrossProtocolWarning(step);
  const fields=[
    [t("Prosedur"),step.step_settings.procedure],[t("Flow Control"),flowControlLabel(step.flow_control,t)],
    [t("Wajib untuk selesai"),t(step.required_for_completion?"Ya":"Tidak")],
    [t("Station"),activeStations.join(", ")],
    [t("Function Software"),step.step_settings.function_software],
    [t("Function Plan"),step.recipe&&step.recipe.code+" · "+t("Revisi")+" "+number(step.recipe.revision)],
  ];
  return <div className="eng-read-step">
    <dl className="eng-step-facts">{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{label===t("Flow Control")&&unsupportedControl?<span className="status status-warning">{value}</span>:(value||"—")}</dd></div>)}</dl>
    {unsupportedControl&&<p className="alert" role="alert">{t("Flow Control {code} dari data lama tidak didukung MES. Hanya Control 0, 1, dan 2 yang didukung.",{code:String(step.flow_control)})}</p>}
    {crossProtocolCopy&&<p className="alert" role="alert">{t("Salinan lintas protokol ({source} → {target}) berstatus tinjauan draf — kompatibilitas protokol tidak diklaim dan rilis rute diblokir.",{source:crossProtocolSourceProtocol(crossProtocolCopy,step.recipe?.parameters?.function_plan?.protocol||step.recipe?.parameters?.rule_type)||"—",target:step.recipe?.parameters?.function_plan?.protocol||step.recipe?.parameters?.rule_type||crossProtocolCopy.target_protocol||"—"})}</p>}
    {step.recipe?.parameters?.execution_profile&&<RecipeExecutionProfileView profile={step.recipe.parameters.execution_profile}/>}
    {step.required_for_completion&&!activeStations.length&&<p className="alert">{t("Langkah wajib ini belum memiliki station aktif. Rute tidak dapat dirilis sebelum station aktif terhubung.")}</p>}
    {commandOnly&&<p className="eng-fp-summary">{criteriaItems.length===0?t("{commands} perintah · {items} item sumber · Plan khusus perintah (tanpa kriteria uji PASS MES).",{commands:number(sourceCommands),items:number(sourceItems)}):t("{commands} perintah · {items} item sumber · Plan khusus perintah (PASS dinilai dari {criteria} item uji MES).",{commands:number(sourceCommands),items:number(sourceItems),criteria:number(criteriaItems.length)})}</p>}
    {hasPlan&&<div className="form-actions"><button type="button" className="secondary" aria-expanded={inspectPlan} onClick={()=>setInspectPlan(v=>!v)}>{t(inspectPlan?"Tutup detail Function Plan":"Lihat detail Function Plan")}</button></div>}
    {hasPlan&&inspectPlan&&<div className="eng-fp-editor"><FunctionPlanEditor plan={recipeToFunctionPlan(step.recipe,step.name)} readOnly sources={[]} update={()=>{}} back={()=>setInspectPlan(false)} backLabel="Tutup detail Function Plan"/></div>}
    {criteriaItems.map(item=><details className="form-disclosure eng-test-item" key={item.id}>
      <summary>{item.code} · {item.label}<Icon name="chevron" size={16}/></summary>
      <RecipeItemMeta item={item} items={step.recipe?.items??[]}/>
      {item.points.length?item.points.map(point=><div key={point.id}>
        <h4>{point.point_code} · {point.unit}</h4>
        {Object.keys(point.conditions).length>0&&<p>{Object.entries(point.conditions).map(([k,v])=>k+" "+String(v)).join(" · ")}</p>}
        <dl className="eng-step-facts"><div><dt>{t("Batas bawah")}</dt><dd>{point.lower_limit??"—"}</dd></div>
          <div><dt>{t("Batas atas")}</dt><dd>{point.upper_limit??"—"}</dd></div>
          <div><dt>{t("Jumlah sampel")}</dt><dd>{number(point.sample_count)}</dd></div></dl>
      </div>):<><h4>{t("Nilai harapan (JSON)")}</h4><pre>{JSON.stringify(item.expected,null,2)}</pre></>}
    </details>)}
    {step.recipe?.commands&&step.recipe.commands.length>0&&<RecipeCommandList commands={step.recipe.commands} items={step.recipe.items}/>}
  </div>;
}
function planSource(step:Step,route:{id:number;code:string;revision:number;edit_version:number},prefix:string):PlanSource[] {
  if(!step.recipe||(!step.recipe.parameters?.function_plan&&!step.recipe.commands?.length))return [];
  const plan=recipeToFunctionPlan(step.recipe,step.name);
  return [{key:JSON.stringify([route.id,route.edit_version,step.id,step.recipe_version_id]),plan,
    label:prefix+step.process+" · "+(plan.name||step.recipe.code)+(plan.protocol?" ("+plan.protocol+")":""),
    meta:{routeId:route.id,routeCode:route.code,routeRevision:route.revision,recipeId:step.recipe_version_id??step.recipe.id,recipeCode:step.recipe.code,recipeRevision:step.recipe.revision}}];
}

type RouteSourceCatalog={routes:Summary[];results:Map<number,PlanSource[]|null>;loading:boolean};
function useRouteSources(open:boolean,routeId:number,modelRoutes:Summary[]){
  const routes=useMemo(()=>{
    const current=modelRoutes.find(r=>r.id===routeId);
    return open&&current?modelRoutes.filter(r=>r.id!==routeId&&r.model_id===current.model_id):[];
  },[open,routeId,modelRoutes]);
  const [catalog,setCatalog]=useState<RouteSourceCatalog>();
  const [retryFrom,setRetryFrom]=useState<RouteSourceCatalog>();
  useEffect(()=>{
    if(!routes.length)return;
    const controller=new AbortController();
    const results=new Map<number,PlanSource[]|null>();
    if(retryFrom?.routes===routes)for(const [id,sources] of retryFrom.results)if(sources)results.set(id,sources);
    const pending=routes.filter(r=>!results.has(r.id));
    async function load(){
      setCatalog({routes,results:new Map(results),loading:true});
      for(let start=0;start<pending.length;start+=4){
        await Promise.all(pending.slice(start,start+4).map(async summary=>{
          try{
            const route=await request<Route>("engineering/routes/"+summary.id,{signal:controller.signal});
            if(route.id!==summary.id||route.revision!==summary.revision||route.model_revision_id!==summary.model_id){results.set(summary.id,null);return;}
            results.set(summary.id,route.steps.flatMap(s=>planSource(s,route,route.code+" · R"+route.revision+" / ")));
          }catch{results.set(summary.id,null);}
        }));
        if(controller.signal.aborted)return;
        setCatalog({routes,results:new Map(results),loading:start+4<pending.length});
      }
    }
    void load();
    return ()=>controller.abort();
  },[routes,retryFrom]);
  const current=catalog?.routes===routes?catalog:undefined;
  return {total:routes.length,loading:routes.length>0&&(!current||current.loading),checked:current?.results.size??0,
    sources:routes.flatMap(r=>current?.results.get(r.id)??[]),
    failed:routes.filter(r=>current?.results.get(r.id)===null),
    retry:()=>{if(current&&!current.loading)setRetryFrom(current);}};
}

function preventImeEnter(event:KeyboardEvent<HTMLFormElement>){
  if((event.nativeEvent.isComposing||event.keyCode===229)&&event.key==="Enter")event.preventDefault();
}

function StepEditor({routeId,routeCode,routeRevision,step,steps,modelRoutes,editVersion,editable,busy,recovered,edit,onSavePlan,onPlanReview,flow,stationOptions,onRemoved}:{routeId:number;routeCode:string;routeRevision:number;step:Step;steps:Step[];modelRoutes:Summary[];editVersion:number;editable:boolean;busy:boolean;recovered:StationSelection|null;edit:Edit;onSavePlan:(stepId:number,plan:FunctionPlan,version:number)=>Promise<void>;onPlanReview:Dispatch<SetStateAction<number|null>>;flow:boolean;stationOptions:StationOptionsQuery;onRemoved:()=>void}){
  const {t,number}=useI18n(),can=useAccess(),controlHintId=useId(),bindId=useId();
  const legacyUnsupportedStep=!isSupportedFlowControl(step.flow_control);
  const stepEditable=editable&&!legacyUnsupportedStep;
  const [recipe,setRecipe]=useState<{id:number;label:string}|null>(step.recipe?{id:step.recipe_version_id!,label:step.recipe.code+" · "+step.recipe.revision}:null);
  const [control,setControl]=useState(step.flow_control);
  const [required,setRequired]=useState(step.flow_control===0?false:step.required_for_completion);
  const [confirmRemove,setConfirmRemove]=useState(false);
  const [planOpen,setPlanOpen]=useState(false);
  const [planDraft,setPlanDraft]=useState<FunctionPlan>(()=>recipeToFunctionPlan(step.recipe,step.name));
  const [planBase,setPlanBase]=useState(()=>({plan:planDraft,stored:step.recipe?.parameters?.function_plan,version:editVersion}));
  const [planConflict,setPlanConflict]=useState(false);
  const reviewingPlan=stepEditable&&planOpen&&planConflict;
  const otherLocked=busy||reviewingPlan;
  useEffect(()=>{
    onPlanReview(current=>reviewingPlan?step.id:current===step.id?null:current);
    return ()=>onPlanReview(current=>current===step.id?null:current);
  },[reviewingPlan,step.id,onPlanReview]);
  // A route-level refresh remounts the step editor. Read the competing version
  // separately until the operator has reviewed it and saved the local draft.
  const latestPlanRoute=usePlanningData<Route>(planConflict&&stepEditable?"engineering/routes/"+routeId:null);
  const freshRoute=latestPlanRoute.data?.id===routeId&&!latestPlanRoute.refreshing?latestPlanRoute.data:undefined;
  const latestStep=freshRoute?.steps.find(s=>s.id===step.id&&s.enabled!==false);
  const unavailable=!!freshRoute&&(freshRoute.status!=="Draft"||!latestStep);
  const latestPlan=useMemo(()=>{
    if(!freshRoute||!latestStep||unavailable||!(freshRoute.edit_version>planBase.version))return null;
    const plan=recipeToFunctionPlan(latestStep.recipe,latestStep.name);
    if(!latestStep.recipe)plan.id=planBase.plan.id;
    return {version:freshRoute.edit_version,plan,stored:latestStep.recipe?.parameters?.function_plan};
  },[freshRoute,latestStep,unavailable,planBase]);
  const conflictRef=useRef<HTMLDivElement>(null),planSaveRef=useRef<HTMLButtonElement>(null),conflictRetryRef=useRef<HTMLButtonElement>(null);
  const retryFocus=useRef<string|null>(null);
  useLayoutEffect(()=>{if(planConflict&&planOpen)conflictRef.current?.focus({preventScroll:true});},[planConflict,planOpen]);
  useLayoutEffect(()=>{
    if(retryFocus.current!==location.hash)return;
    const focused=document.activeElement;
    if(latestPlanRoute.refreshing){
      if(focused===document.body)conflictRetryRef.current?.focus({preventScroll:true});
      return;
    }
    if(latestPlan||unavailable){
      if(focused===document.body||focused===conflictRetryRef.current)
        conflictRef.current?.focus({preventScroll:true});
      retryFocus.current=null;
      return;
    }
    if(focused===document.body)conflictRetryRef.current?.focus({preventScroll:true});
  },[latestPlan,unavailable,latestPlanRoute.error,latestPlanRoute.refreshing]);
  const [planError,setPlanError]=useState("");
  const [planFocus,setPlanFocus]=useState<PlanField>();
  const remoteSources=useRouteSources(planOpen&&stepEditable,routeId,modelRoutes);
  const [selectedStation,setSelectedStation]=useState(recovered?.station??""),[selectedProfile,setSelectedProfile]=useState(recovered?.profile??"");
  const removeTrigger=useRef<HTMLButtonElement>(null);
  const bindingDetails=useRef<HTMLDetailsElement>(null);
  const eligibleStations=step.stations.filter(s=>s.active);
  const activeStations=eligibleStations.map(s=>s.code);
  const attachedBindings=step.stations.filter(s=>s.binding_active??s.active);
  const availableStations=(stationOptions.data?.stations??[]).filter(st=>!attachedBindings.some(b=>b.station_id===st.id||b.code===st.code));
  const stationChoice=availableStations.some(st=>String(st.id)===selectedStation)?selectedStation:selectedStation&&recovered?"":availableStations[0]?String(availableStations[0].id):"";
  const compatibleProfiles=stationChoice?(stationOptions.data?.profiles??[]).filter(p=>String(p.station_id)===stationChoice):[];
  const profileChoice=compatibleProfiles.some(p=>String(p.id)===selectedProfile)?selectedProfile:selectedProfile&&recovered?"":compatibleProfiles[0]?String(compatibleProfiles[0].id):"";
  const recipeChanged=stepEditable&&(recipe?.id??null)!==(step.recipe_version_id??null);
  const criteriaItems=(step.recipe?.items??[]).filter(item=>!isProvenanceMarker(item));
  const sourceCommands=step.recipe?.legacy_provenance?.source_command_count??step.recipe?.commands?.length??0;
  const sourceItems=step.recipe?.legacy_provenance?.source_item_count??criteriaItems.length;
  const commandOnly=Boolean(step.recipe&&(step.recipe.legacy_provenance?.source_structure==="command_only"||(criteriaItems.length===0&&sourceCommands>0)));
  const hasPlan=Boolean(step.recipe&&(step.recipe.parameters?.function_plan||(step.recipe.commands&&step.recipe.commands.length>0)));
  const crossProtocolCopy=stepCrossProtocolWarning(step);
  const siblings=useMemo(()=>steps.filter(s=>s.id!==step.id).flatMap(s=>planSource(s,{id:routeId,code:routeCode,revision:routeRevision,edit_version:editVersion},"")),[steps,step.id,routeId,routeCode,routeRevision,editVersion]);
  function togglePlanEditor(){
    if(!planOpen){
      setPlanError("");
      setPlanFocus(undefined);
    }
    setPlanOpen(v=>!v);
  }
  async function submitFunctionPlan(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!stepEditable||busy||planConflict)return;
    const check=validateOfficialFunctionPlan(planDraft,planBase.stored);
    if(!check.ok){
      setPlanError(check.message);
      setPlanFocus(check.focus);
      return;
    }
    setPlanError("");
    try{await onSavePlan(step.id,check.plan,planBase.version);}
    catch(err){
      if(err instanceof CommandError&&err.code==="ROUTE_VERSION_CONFLICT"){
        setPlanConflict(true);
        latestPlanRoute.refresh();
      }else setPlanError((err as Error).message);
    }
  }
  function reviewPlan(useServer:boolean){
    if(!stepEditable||!latestPlan)return;
    setPlanBase(latestPlan);
    if(useServer)setPlanDraft(latestPlan.plan);
    setPlanConflict(false);
    requestAnimationFrame(()=>planSaveRef.current?.focus());
  }
  function profileLabel(binding:StepStation){
    const found=stationOptions.data?.profiles.find(p=>p.id===binding.operation_profile_id);
    if(found)return found.code+" · "+t("Revisi")+" "+number(found.revision);
    return binding.profile_code;
  }
  function bindStation(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!stepEditable||otherLocked||!stationChoice||!profileChoice)return;
    setSelectedStation(stationChoice);setSelectedProfile(profileChoice);
    void edit("bind",{step:step.id,station:Number(stationChoice),profile:Number(profileChoice)},stationSelection());
  }
  function stationSelection():StationSelection{
    return {step:step.id,station:stationChoice,profile:profileChoice,open:!!bindingDetails.current?.open};
  }
  const unsupportedControl=!isSupportedFlowControl(control);
  const controlErrorId=controlHintId+"-unsupported";
  function configure(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!stepEditable||otherLocked)return;
    const f=new FormData(e.currentTarget);
    if(unsupportedControl){
      const controlSelect=e.currentTarget.elements.namedItem("control") as HTMLSelectElement|null;
      controlSelect?.setCustomValidity(t("Flow Control di luar 0, 1, atau 2 tidak didukung MES. Ubah ke Control 0, 1, atau 2 sebelum menyimpan."));
      controlSelect?.reportValidity();
      controlSelect?.focus();
      return;
    }
    const posInput=e.currentTarget.elements.namedItem("position") as HTMLInputElement;
    const pos=Number(f.get("position"));
    if(steps.some(other=>other.id!==step.id&&other.enabled!==false&&other.position===pos)){
      posInput.setCustomValidity(t("Urutan langkah {pos} sudah dipakai oleh langkah lain.",{pos}));
      posInput.reportValidity();
      return;
    }
    void edit("configure",{step:step.id,position:pos,procedure:f.get("procedure"),software:f.get("software"),
    control,required:control===0?false:required,recipe:recipe?.id});
  }
  return <div className="meter-editor-fields eng-step-stack"><form onSubmit={configure} onKeyDown={preventImeEnter}><fieldset className="form-section eng-step-section" disabled={!stepEditable||otherLocked}><legend>{t("Pengaturan langkah")}</legend>
    <div className="fields"><label htmlFor={controlHintId+"-procedure"}>{t("Prosedur")}<input id={controlHintId+"-procedure"} name="procedure" defaultValue={step.step_settings.procedure} maxLength={100}/></label>
    <label htmlFor={controlHintId+"-position"}>{t("Urutan")}<input id={controlHintId+"-position"} type="number" name="position" required min={1} max={32767} defaultValue={step.position} onChange={e=>e.target.setCustomValidity("")}/></label>
    <label htmlFor={controlHintId+"-control"}>{t("Flow Control")}<select id={controlHintId+"-control"} name="control" className="themed-picker" value={control} aria-invalid={unsupportedControl||undefined} aria-describedby={unsupportedControl?controlErrorId:undefined} onChange={e=>{e.target.setCustomValidity("");const next=Number(e.target.value);setControl(next);if(next===0)setRequired(false);}}>
      {unsupportedControl&&<option value={control} disabled>{flowControlLabel(control,t)}</option>}
      {flowControls.map(([c,label])=><option key={c} value={c}>{c} · {t(label)}</option>)}
    </select></label>
    <label htmlFor={controlHintId+"-software"}>{t("Function Software")}<input id={controlHintId+"-software"} name="software" maxLength={160} defaultValue={step.step_settings.function_software}/></label>
    <label className="eng-check-field" htmlFor={controlHintId+"-required"}><input id={controlHintId+"-required"} type="checkbox" name="required" checked={control===0||unsupportedControl?false:required} disabled={control===0||unsupportedControl} aria-describedby={control===0?controlHintId:unsupportedControl?controlErrorId:undefined} onChange={e=>setRequired(e.target.checked)}/><span>{t("Wajib untuk selesai")}</span></label></div>
    {legacyUnsupportedStep?<p id={controlErrorId} role="alert" className="alert">{t("Flow Control {code} dari data lama tidak didukung MES. Langkah ini bersifat hanya baca.",{code:String(step.flow_control)})}</p>
      :unsupportedControl&&<p id={controlErrorId} role="alert" className="alert">{t("Flow Control {code} dari data lama tidak didukung MES. Pilih Control 0, 1, atau 2.",{code:String(control)})}</p>}
    {control===0&&<p id={controlHintId} className="meta eng-control-hint">{t("Langkah observasi tidak dapat diwajibkan.")}</p>}
    {stepEditable&&<div className="form-actions eng-section-actions">
      <button type="button" className="secondary" disabled={!recipe} onClick={()=>setRecipe(null)}>{t("Lepas resep")}</button>
      <button type="submit" className="primary">{t("Simpan langkah")}</button>
      {can("engineering.delete")&&<button type="button" ref={removeTrigger} className="secondary" aria-haspopup="dialog" onClick={()=>setConfirmRemove(true)}>{t("Keluarkan langkah")}</button>}
    </div>}
    </fieldset></form>
    {stepEditable&&confirmRemove&&<RecordDialog title="Keluarkan langkah" confirm="Keluarkan langkah" record={step.process+" · "+step.name}
      description="Langkah proses akan dikeluarkan dari draf rute ini. Anda dapat menambahkannya kembali selama rute masih draf."
      path="records/actions" payload={{source:"routes",id:String(step.id),version:String(editVersion),action:"delete"}}
      finalFocus={removeTrigger} close={()=>setConfirmRemove(false)} saved={()=>{setConfirmRemove(false);onRemoved();}}/>}
    <section className="eng-step-card">
      <div className="eng-step-card-head">
        <h4>{t("Function Plan")}</h4>
        <span className="meta">{recipe?.label??t("Belum diikat")}</span>
      </div>
      {crossProtocolCopy&&<p className="alert" role="alert">{t("Salinan lintas protokol ({source} → {target}) berstatus tinjauan draf — kompatibilitas protokol tidak diklaim dan rilis rute diblokir.",{source:crossProtocolSourceProtocol(crossProtocolCopy,step.recipe?.parameters?.function_plan?.protocol||step.recipe?.parameters?.rule_type)||"—",target:step.recipe?.parameters?.function_plan?.protocol||step.recipe?.parameters?.rule_type||crossProtocolCopy.target_protocol||"—"})}</p>}
      {recipeChanged&&<p className="notice" role="status">{t("Pilihan Function Plan belum disimpan. Klik Simpan langkah untuk menerapkan.")}</p>}
      {(stepEditable||hasPlan)&&<div className="form-actions">
        {stepEditable&&<button type="button" className="secondary" disabled={busy} aria-expanded={planOpen} onClick={togglePlanEditor}>{t(planOpen?"Tutup editor Function Plan":step.recipe?"Ubah Function Plan":"Buat Function Plan")}</button>}
        {!stepEditable&&hasPlan&&<button type="button" className="secondary" aria-expanded={planOpen} onClick={togglePlanEditor}>{t(planOpen?"Tutup detail Function Plan":"Lihat detail Function Plan")}</button>}
      </div>}
      {planOpen&&<div className="eng-fp-editor">
      <form aria-label={t("Function Plan")} onSubmit={submitFunctionPlan} onKeyDown={preventImeEnter} noValidate>
        <FunctionPlanEditor plan={planDraft} readOnly={!stepEditable||busy} sources={stepEditable?[...siblings,...remoteSources.sources]:[]} planFocus={planFocus} errorId={controlHintId+"-plan-error"}
          sourceStatus={<>{remoteSources.total>0&&<p className="meta" role="status">{t(remoteSources.loading?"Memeriksa rute sumber salinan ({done}/{total})…":"Rute sumber salinan diperiksa ({done}/{total}).",{done:number(remoteSources.checked),total:number(remoteSources.total)})}</p>}
            {!remoteSources.loading&&!remoteSources.failed.length&&!remoteSources.sources.length&&!siblings.length&&<p className="meta">{t("Belum ada Function Plan yang dapat disalin dari rute model ini.")}</p>}
            {remoteSources.failed.length>0&&<div className="alert"><span role="alert">{t("Gagal memuat rute sumber {routes}.",{routes:remoteSources.failed.map(r=>r.code+" · R"+r.revision).join(", ")})}</span>{" "}
              <button type="button" disabled={remoteSources.loading} onClick={remoteSources.retry}>{t("Coba lagi memuat rute sumber")}</button></div>}</>}
          update={next=>{if(!stepEditable||busy)return;setPlanDraft(next);setPlanError("");setPlanFocus(undefined);}}
          back={()=>{if(!stepEditable||!busy)setPlanOpen(false);}} backDisabled={stepEditable&&busy} backLabel={stepEditable?"Tutup editor Function Plan":"Tutup detail Function Plan"}/>
        {planError&&<p id={controlHintId+"-plan-error"} role="alert" className="alert">{t(planError)}</p>}
        {stepEditable&&planConflict&&<div ref={conflictRef} tabIndex={-1} role="alert" className="alert">
          <p>{t("Rute berubah sejak draf ini dibuka. Perubahan Anda masih ada di editor.")}</p>
          {unavailable?<p>{t("Langkah ini sudah diarsipkan atau rutenya telah dirilis.")}</p>:latestPlan?<>
            <FunctionPlanComparison base={planBase.plan} local={planDraft} server={latestPlan.plan}/>
            <p>{t("Pilih isi yang akan ditinjau. Simpan Function Plan akan menulis seluruh isi pilihan Anda.")}</p>
            <div className="form-actions"><button type="button" className="secondary" onClick={()=>reviewPlan(false)}>{t("Gunakan draf saya")}</button>
              <button type="button" className="secondary" onClick={()=>reviewPlan(true)}>{t("Gunakan versi server")}</button></div>
          </>:<>
            <p id={controlHintId+"-conflict-sync"}>{t(latestPlanRoute.refreshing?"Memuat versi rute terbaru…":latestPlanRoute.error??"Versi terbaru belum tersedia. Muat ulang untuk meninjau perubahan.")}</p>
            {!unavailable&&<button ref={conflictRetryRef} type="button" className="secondary"
                aria-describedby={controlHintId+"-conflict-sync"}
                aria-disabled={latestPlanRoute.refreshing||undefined}
                aria-busy={latestPlanRoute.refreshing||undefined}
                onFocus={()=>{retryFocus.current=location.hash;}} onBlur={event=>{
                  if(event.relatedTarget&&event.relatedTarget!==document.body)retryFocus.current=null;
                }}
                onClick={()=>{if(!latestPlanRoute.refreshing)latestPlanRoute.refresh();}}>{t("Coba lagi")}</button>}
          </>}
        </div>}
        {stepEditable&&<div className="form-actions"><button ref={planSaveRef} type="submit" className="primary" disabled={planConflict} aria-disabled={busy||undefined} aria-busy={busy||undefined}>{t(busy?"Menyimpan…":"Simpan Function Plan")}</button></div>}
      </form>
      </div>}
      {stepEditable&&<details className="form-disclosure"><summary><span>{t("Pilih Function Plan")}</span><Icon name="chevron" size={16}/></summary><div className="eng-disclosure-body"><Records name="release-recipes" chooseDisabled={otherLocked} choose={r=>setRecipe({id:Number(r.id),label:r.cells[0]+" · "+r.cells[1]})}/></div></details>}
    </section>
    <section className="eng-step-card eng-station-panel">
      <div className="eng-step-card-head">
        <h4>{t("Station")}</h4>
        <span className="meta">{activeStations.length?activeStations.join(", "):"—"}</span>
      </div>
      <p className="eng-concept-note">{t("Ikatan station fisik (mes.stations): pilih station fisik aktif dan profil operasi rilis untuk menjalankan langkah ini. Beberapa station alternatif pada langkah yang sama menjalankan daftar yang sama; untuk dua daftar berbeda gunakan dua langkah berbeda.")}</p>
      {attachedBindings.length>0&&<ul className="eng-station-list" role="list">{attachedBindings.map(binding=>{
        const prof=profileLabel(binding);
        return <li key={binding.station_id??binding.code} className={!binding.active?"eng-station-stale":undefined}>
          <span><strong>{binding.code}</strong>{prof&&<small> · {prof}</small>}{!binding.active&&<small className="eng-station-badge"> · {t("Tidak layak rilis")}</small>}</span>
          {stepEditable&&binding.station_id!=null&&<button type="button" className="secondary" disabled={otherLocked} data-unbind-station={binding.station_id} aria-label={t("Lepas station {code}",{code:binding.code})} onClick={()=>void edit("unbind",{step:step.id,station:binding.station_id},stationSelection())}>{t("Lepas station")}</button>}
        </li>;
      })}</ul>}
      {!unsupportedControl&&control!==0&&required&&!activeStations.length&&<p className="alert">{t("Langkah wajib ini belum memiliki station aktif. Rute tidak dapat dirilis sebelum station aktif terhubung.")}</p>}
      {stepEditable&&<details className="form-disclosure" ref={bindingDetails} open={recovered?.open||undefined}><summary><span>{t("Hubungkan station")}</span><Icon name="chevron" size={16}/></summary><div className="eng-disclosure-body">
        {stationOptions.error?null:
          !stationOptions.data?<LoadStatus label="Memuat spesifikasi…"/>:
          <form className="eng-station-bind" onSubmit={bindStation} onKeyDown={preventImeEnter}>
            <div className="fields">
              <label htmlFor={bindId+"-station"}>{t("Station aktif")}
                <select id={bindId+"-station"} name="station" required className="themed-picker" value={stationChoice} disabled={otherLocked||!availableStations.length} onChange={e=>{setSelectedStation(e.target.value);setSelectedProfile("");}}>
                  {!stationChoice&&availableStations.length>0&&<option value="">{t("Pilih station")}</option>}
                  {!availableStations.length&&<option value="">{t("Tidak ada station tersedia")}</option>}
                  {availableStations.map(st=><option key={st.id} value={st.id}>{st.code} · {st.name}{st.line?" ("+st.line+")":""}</option>)}
                </select>
              </label>
              <label htmlFor={bindId+"-profile"}>{t("Profil operasi rilis")}
                <select id={bindId+"-profile"} name="profile" required className="themed-picker" value={profileChoice} disabled={otherLocked||!compatibleProfiles.length} onChange={e=>setSelectedProfile(e.target.value)}>
                  {!profileChoice&&compatibleProfiles.length>0&&<option value="">{t("Pilih profil operasi")}</option>}
                  {!compatibleProfiles.length&&<option value="">{t("Belum ada profil operasi rilis")}</option>}
                  {compatibleProfiles.map(p=><option key={p.id} value={p.id}>{p.code} · {t("Revisi")} {number(p.revision)} · {p.operation_mode}</option>)}
                </select>
              </label>
            </div>
            {!availableStations.length&&<p className="meta">{t("Semua station aktif sudah terhubung pada langkah ini.")}</p>}
            {availableStations.length>0&&!compatibleProfiles.length&&<p className="meta">{t("Belum ada profil operasi berstatus Dirilis untuk station ini.")}</p>}
            <button type="submit" className="secondary" disabled={otherLocked||!stationChoice||!profileChoice}>{t("Simpan ikatan station")}</button>
          </form>}
      </div></details>}
    </section>
    {step.recipe?.parameters?.execution_profile&&<RecipeExecutionProfileView profile={step.recipe.parameters.execution_profile}/>}
    {commandOnly&&<p className="eng-fp-summary">{criteriaItems.length===0?t("{commands} perintah · {items} item sumber · Plan khusus perintah (tanpa kriteria uji PASS MES).",{commands:number(sourceCommands),items:number(sourceItems)}):t("{commands} perintah · {items} item sumber · Plan khusus perintah (PASS dinilai dari {criteria} item uji MES).",{commands:number(sourceCommands),items:number(sourceItems),criteria:number(criteriaItems.length)})}</p>}
    {step.recipe&&criteriaItems.length>0&&<EvaluatorItemsSection step={step} criteriaItems={criteriaItems} editable={stepEditable} locked={otherLocked} edit={edit}/>}
    {step.recipe?.commands&&step.recipe.commands.length>0&&<RecipeCommandList commands={step.recipe.commands} items={step.recipe.items}/>}
  </div>;
}

function EvaluatorItemsSection({step,criteriaItems,editable,locked,edit}:{step:Step;criteriaItems:ApiRecipeItem[];editable:boolean;locked:boolean;edit:Edit}){
  const {t,number}=useI18n(),sectionId=useId();
  const recipe=step.recipe!;
  const allItems=recipe.items??[];
  const markerCodes=allItems.filter(item=>isProvenanceMarker(item)).map(item=>item.code);
  const initialCodes=criteriaItems.map(item=>item.code);
  const [draftCodes,setDraftCodes]=useState<string[]>(initialCodes);
  const [orderStatus,setOrderStatus]=useState("");
  const [orderError,setOrderError]=useState("");
  const copyableItems=useMemo(()=>criteriaItems.filter(item=>isCopyableMeasurementItem(item,recipe.commands)),[criteriaItems,recipe.commands]);
  const [copySource,setCopySource]=useState(()=>copyableItems[0]?.code??"");
  const [copyCode,setCopyCode]=useState("");
  const [copyLabel,setCopyLabel]=useState("");
  const [copyError,setCopyError]=useState<{field:"source"|"code"|"label";message:string}|null>(null);

  const itemByCode=new Map(criteriaItems.map(item=>[item.code,item]));
  const orderedItems=draftCodes.map(code=>itemByCode.get(code)).filter((item):item is ApiRecipeItem=>Boolean(item));
  const displayItems=orderedItems.length===criteriaItems.length?orderedItems:criteriaItems;
  const fullOrderedCodes=[...displayItems.map(item=>item.code),...markerCodes];
  const orderChanged=displayItems.some((item,idx)=>item.code!==criteriaItems[idx]?.code);
  const orderCheck=validateItemOrderDraft(fullOrderedCodes,allItems,recipe.commands);

  function moveItem(index:number,delta:-1|1){
    const target=index+delta;
    if(index<0||index>=displayItems.length||target<0||target>=displayItems.length)return;
    const next=displayItems.map(item=>item.code);
    const movedCode=next[index];
    [next[index],next[target]]=[next[target],next[index]];
    setDraftCodes(next);
    setOrderError("");
    setOrderStatus(t("Item uji {code} dipindahkan ke posisi {pos} dari {total}. Klik Simpan urutan item uji untuk menyimpan.",{code:movedCode,pos:number(target+1),total:number(next.length)}));
  }

  async function saveOrder(){
    if(!editable||locked||!orderChanged||step.recipe_version_id==null)return;
    if(!orderCheck.ok){
      setOrderError(orderCheck.messageKey);
      return;
    }
    setOrderError("");
    await edit("order_items",{step:step.id,recipe_version_id:step.recipe_version_id,item_codes:fullOrderedCodes});
  }

  async function submitCopy(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!editable||locked||step.recipe_version_id==null)return;
    const source=copyableItems.some(i=>i.code===copySource)?copySource:(copyableItems[0]?.code??"");
    const code=copyCode.trim();
    const label=copyLabel.trim();
    if(!source){
      setCopyError({field:"source",message:"Salin hanya tersedia untuk item pengukuran independen (tanpa induk dan tanpa perintah tertaut)."});
      return;
    }
    if(!code||code.length>128){
      setCopyError({field:"code",message:"Isi kode item baru (1–128 karakter)."});
      document.getElementById(sectionId+"-copy-code")?.focus();
      return;
    }
    if(allItems.some(i=>i.code===code)){
      setCopyError({field:"code",message:"Kode item baru sudah dipakai pada resep ini."});
      document.getElementById(sectionId+"-copy-code")?.focus();
      return;
    }
    if(!label||label.length>200){
      setCopyError({field:"label",message:"Isi label item baru (1–200 karakter)."});
      document.getElementById(sectionId+"-copy-label")?.focus();
      return;
    }
    setCopyError(null);
    const ok=await edit("copy_test_item",{step:step.id,recipe_version_id:step.recipe_version_id,source_code:source,code,label});
    if(ok){setCopyCode("");setCopyLabel("");}
  }

  const copyErrId=copyError?sectionId+"-copy-error":undefined;
  return <section className="eng-step-card eng-evaluator-section" aria-labelledby={sectionId+"-title"}>
    <div className="eng-step-card-head">
      <h4 id={sectionId+"-title"}>{t("Item uji evaluator resep")}</h4>
      <span className="meta">
        {recipe.code} · {t("Revisi")} {number(recipe.revision)}
        {step.recipe_version_id!=null&&` · ${t("ID revisi resep: #{id}",{id:number(step.recipe_version_id)})}`}
        {recipe.template_kind&&` · ${recipe.template_kind}`}
      </span>
    </div>
    <p className="eng-concept-note">{t("Item uji evaluator tersimpan terpisah dari tab Row Parameter List (plan.points) pada Function Plan. Dapat disalin, diurutkan, dan disimpan sebelum station fisik diikat.")}</p>
    <p role="status" className="sr-only">{orderStatus}</p>
    {editable&&step.recipe_version_id!=null&&criteriaItems.length>1&&<div className="eng-item-order-bar">
      {!orderCheck.ok&&<p className="alert" role="alert">{t(orderCheck.messageKey)}</p>}
      {orderError&&orderCheck.ok&&<p className="alert" role="alert">{t(orderError)}</p>}
      {orderChanged&&<div className="form-actions">
        <button type="button" className="primary" disabled={locked||!orderCheck.ok} onClick={()=>void saveOrder()}>{t("Simpan urutan item uji")}</button>
        <button type="button" className="secondary" disabled={locked} onClick={()=>{setDraftCodes(criteriaItems.map(i=>i.code));setOrderError("");setOrderStatus("");}}>{t("Batal ubah urutan")}</button>
      </div>}
    </div>}
    {displayItems.map((item,idx)=><CriteriaItemFieldset key={item.id} item={item} items={allItems} stepId={step.id} editable={editable} locked={locked} edit={edit}
      reorderControls={editable&&step.recipe_version_id!=null&&displayItems.length>1?<span className="eng-item-move-group">
        <button type="button" className="secondary" disabled={locked||idx===0} aria-label={t("Naikkan item uji {code}",{code:item.code})} onClick={()=>moveItem(idx,-1)}>{t("Naik")}</button>
        <button type="button" className="secondary" disabled={locked||idx===displayItems.length-1} aria-label={t("Turunkan item uji {code}",{code:item.code})} onClick={()=>moveItem(idx,1)}>{t("Turun")}</button>
      </span>:undefined}/>)}
    {editable&&step.recipe_version_id!=null&&(copyableItems.length>0
      ?<details className="form-disclosure eng-item-copy"><summary><span>{t("Salin item pengukuran")}</span><Icon name="chevron" size={16}/></summary><div className="eng-disclosure-body">
        <form className="eng-item-copy-form" onSubmit={submitCopy} onKeyDown={preventImeEnter} noValidate>
          <div className="fields">
            <label htmlFor={sectionId+"-copy-source"}>{t("Item sumber")}
              <select id={sectionId+"-copy-source"} className="themed-picker" disabled={locked} value={copyableItems.some(i=>i.code===copySource)?copySource:(copyableItems[0]?.code??"")} onChange={e=>{setCopySource(e.target.value);if(copyError?.field==="source")setCopyError(null);}}>
                {copyableItems.map(item=><option key={item.id} value={item.code}>{item.code} · {item.label}</option>)}
              </select>
            </label>
            <label htmlFor={sectionId+"-copy-code"}>{t("Kode item baru")}
              <input id={sectionId+"-copy-code"} maxLength={128} disabled={locked} value={copyCode}
                aria-invalid={copyError?.field==="code"||undefined} aria-describedby={copyError?.field==="code"?copyErrId:undefined}
                onChange={e=>{setCopyCode(e.target.value);if(copyError?.field==="code")setCopyError(null);}}/>
            </label>
            <label htmlFor={sectionId+"-copy-label"}>{t("Label item baru")}
              <input id={sectionId+"-copy-label"} maxLength={200} disabled={locked} value={copyLabel}
                aria-invalid={copyError?.field==="label"||undefined} aria-describedby={copyError?.field==="label"?copyErrId:undefined}
                onChange={e=>{setCopyLabel(e.target.value);if(copyError?.field==="label")setCopyError(null);}}/>
            </label>
          </div>
          {copyError&&<p id={copyErrId} role="alert" className="alert">{t(copyError.message)}</p>}
          <div className="form-actions"><button type="submit" className="secondary" disabled={locked}>{t("Simpan salinan item")}</button></div>
        </form>
      </div></details>
      :<p className="meta">{t("Salin hanya tersedia untuk item pengukuran independen (tanpa induk dan tanpa perintah tertaut).")}</p>)}
  </section>;
}

function CriteriaItemFieldset({item,items,stepId,editable,locked,edit,reorderControls}:{item:ApiRecipeItem;items:ApiRecipeItem[];stepId:number;editable:boolean;locked:boolean;edit:Edit;reorderControls?:ReactNode}){
  return <fieldset className="form-section" disabled={!editable||locked}><legend>{item.code} · {item.label}</legend>
    {reorderControls&&<div className="eng-item-fieldset-tools">{reorderControls}</div>}
    <RecipeItemMeta item={item} items={items}/>
    {item.points.length
      ?item.points.map(point=><MeasurementPointForm key={point.id} stepId={stepId} itemCode={item.code} point={point} editable={editable} locked={locked} edit={edit}/>)
      :<ExpectedJsonForm stepId={stepId} item={item} editable={editable} locked={locked} edit={edit}/>}
  </fieldset>;
}

function MeasurementPointForm({stepId,itemCode,point,editable,locked,edit}:{stepId:number;itemCode:string;point:ApiRecipeItem["points"][number];editable:boolean;locked:boolean;edit:Edit}){
  const {t}=useI18n(),id=useId();
  const [error,setError]=useState<{field:"high"|"samples";message:string}|null>(null);
  const errorId=error?id+"-error":undefined;
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!editable||locked)return;
    const f=new FormData(e.currentTarget);
    const lowRaw=String(f.get("low")??"").trim(),highRaw=String(f.get("high")??"").trim();
    const highInput=e.currentTarget.elements.namedItem("high") as HTMLInputElement|null;
    const samplesInput=e.currentTarget.elements.namedItem("samples") as HTMLInputElement|null;
    if(lowRaw!==""&&highRaw!==""&&Number(lowRaw)>Number(highRaw)){
      setError({field:"high",message:"Batas atas harus lebih besar atau sama dengan batas bawah."});
      highInput?.focus();
      return;
    }
    const samplesRaw=String(f.get("samples")??"").trim();
    const samples=Number(samplesRaw);
    if(!samplesRaw||!Number.isInteger(samples)||samples<1||samples>32767){
      setError({field:"samples",message:"Jumlah sampel harus bilangan bulat antara 1 dan 32767."});
      samplesInput?.focus();
      return;
    }
    setError(null);
    void edit("point",{step:stepId,item:itemCode,point:point.point_code,lower:lowRaw||null,upper:highRaw||null,samples});
  }
  return <form onSubmit={submit} onKeyDown={preventImeEnter} noValidate>
    <p>{point.point_code} · {point.unit} · {Object.entries(point.conditions).map(([k,v])=>k+" "+v).join(" · ")}</p>
    <div className="fields">
      <label htmlFor={id+"-low"}>{t("Batas bawah")}<input id={id+"-low"} type="number" step="any" name="low" defaultValue={point.lower_limit??""} onChange={()=>{if(error?.field==="high")setError(null);}}/></label>
      <label htmlFor={id+"-high"}>{t("Batas atas")}<input id={id+"-high"} type="number" step="any" name="high" defaultValue={point.upper_limit??""} aria-invalid={error?.field==="high"||undefined} aria-describedby={error?.field==="high"?errorId:undefined} onChange={()=>{if(error?.field==="high")setError(null);}}/></label>
      <label htmlFor={id+"-samples"}>{t("Jumlah sampel")}<input id={id+"-samples"} type="number" required min={1} max={32767} step={1} name="samples" defaultValue={point.sample_count} aria-invalid={error?.field==="samples"||undefined} aria-describedby={error?.field==="samples"?errorId:undefined} onChange={()=>{if(error?.field==="samples")setError(null);}}/></label>
    </div>
    {error&&<p id={errorId} role="alert" className="alert">{t(error.message)}</p>}
    {editable&&<button type="submit" className="secondary">{t("Simpan titik uji")}</button>}
  </form>;
}

function ExpectedJsonForm({stepId,item,editable,locked,edit}:{stepId:number;item:ApiRecipeItem;editable:boolean;locked:boolean;edit:Edit}){
  const {t}=useI18n(),id=useId();
  const [error,setError]=useState("");
  const errorId=error?id+"-error":undefined;
  const hintId=id+"-provenance";
  const preservedKeys=(["source_id","source_item_id"] as const).filter(key=>
    Object.hasOwn(item.expected,key)&&item.expected[key]!=null&&String(item.expected[key]).trim()!==""
  );
  const describedBy=[errorId,preservedKeys.length?hintId:undefined].filter(Boolean).join(" ")||undefined;
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!editable||locked)return;
    const input=e.currentTarget.elements.namedItem("expected") as HTMLTextAreaElement|null;
    try{
      const value=JSON.parse(input?.value??"");
      if(!value||Array.isArray(value)||typeof value!=="object")throw new Error();
      const preserved:Record<string,unknown>={...value};
      for(const key of preservedKeys)preserved[key]=item.expected[key];
      setError("");
      void edit("expected",{step:stepId,item:item.code,expected:preserved});
    }catch{
      setError("Masukkan objek JSON yang valid.");
      input?.focus();
    }
  }
  return <form onSubmit={submit} onKeyDown={preventImeEnter} noValidate>
    <label htmlFor={id+"-expected"}>{t("Nilai harapan (JSON)")}<textarea id={id+"-expected"} name="expected" defaultValue={JSON.stringify(item.expected,null,2)} aria-invalid={!!error||undefined} aria-describedby={describedBy} onChange={()=>{if(error)setError("");}}/></label>
    {preservedKeys.length>0&&<small id={hintId} className="meta">{t("Kunci provenance ({keys}) tetap dipertahankan saat menyimpan.",{keys:preservedKeys.join(", ")})}</small>}
    {error&&<p id={errorId} role="alert" className="alert">{t(error)}</p>}
    {editable&&<button type="submit" className="secondary">{t("Simpan nilai harapan")}</button>}
  </form>;
}
