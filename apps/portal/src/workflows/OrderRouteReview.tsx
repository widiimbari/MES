import {useId,useLayoutEffect,useRef,useState,type Dispatch,type KeyboardEvent,type PointerEvent,type SetStateAction} from "react";
import {LoadStatus} from "../Feedback";
import {Icon} from "../Icon";
import {engineeringOrderPath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {usePlanningData} from "../orders/planning";
import {MeterSpecification} from "../components/MeterSpecification";
import {Records,type Row} from "./DatabaseWorkspace";
import {WorkspacePanel,WorkspaceTable} from "./WorkspacePanel";
import {RecipeCommandList,RecipeExecutionProfileView,RecipeItemMeta} from "./RecipeCommandList";
import {FunctionPlanEditor} from "../parameters/FunctionPlanEditor";
import {isProvenanceMarker,readableRecipeCommands,recipeToFunctionPlan,storedFunctionPlan,type ApiRecipeCommand,type ApiRecipeItem,type RecipeParameters,type RecipeProvenance} from "../parameters/commandSequence";
import {resolveStepCapabilities,runInertStationSimulation,type InertSimulationReport} from "../parameters/stationSchemas";
import {WoPowerCheckEditor,type PowerCheckDraft,type PowerCheckDraftProps} from "./WoPowerCheckEditor";
import "./engineering-order-route.css";

type RouteSummary={id:number;code:string;revision:number;status:string;model_id:number};
type Model={id:number;code:string;name:string;revision:number;routes:RouteSummary[]};
type RecipeItem=ApiRecipeItem;
type Step={
  id:number;position:number;process:string;name:string;flow_control:number;
  required_for_completion:boolean;step_settings:{procedure?:string;function_software?:string};
  stations:{code:string;active:boolean}[];recipe:{id?:number;code:string;revision:number;template_kind?:string|null;items?:RecipeItem[];commands?:ApiRecipeCommand[];parameters?:RecipeParameters;legacy_provenance?:RecipeProvenance}|null;
};
const flowControlNames:Readonly<Record<number,string>>={0:"Observasi",1:"Berurutan",2:"Masuk langsung"};
type RouteDetail={id:number;code:string;revision:number;model_revision_id:number;steps:Step[]};
type WorkOrderDetail={
  id:string;order_no:string;status:string;
  model_revision_id:number|null;route_version_id:number|null;
  model?:{code?:string|null;name?:string|null}|null;
  route?:{code?:string|null;revision?:number|null}|null;
};
type Page={items:Row[]};
type PowerCheckDraftStore=Map<string,PowerCheckDraft>;

export function OrderRouteReview({screen,wo,orderId=""}:{screen:string;wo:string;orderId?:string}) {
  const {t}=useI18n();
  const [powerCheckDrafts,setPowerCheckDrafts]=useState<PowerCheckDraftStore>(()=>new Map());
  const list="#"+screen;
  const engineering=screen===engineeringOrderPath;
  const rootClass=engineering?"module-workspace eng-order-route":"module-workspace";
  if(!wo)return <div className={rootClass}>
    {engineering
      ?<p className="eng-order-hint"><Icon name="orders" size={18}/><span>{t("Pilih WO untuk memeriksa rute produksi yang tersimpan.")}</span></p>
      :<p>{t("Pilih WO untuk memeriksa rute produksi yang tersimpan.")}</p>}
    <Records name="orders" rowHref={row=>list+"?"+new URLSearchParams(row.id?{wo:String(row.cells[0]),id:row.id}:{wo:String(row.cells[0])})}/>
  </div>;
  return <div className={rootClass}>
    {engineering
      ?<a className="text-action eng-order-back" href={list}><Icon name="arrow" size={16}/>{t("Kembali ke daftar WO")}</a>
      :<a className="text-action" href={list}>{t("Kembali ke daftar WO")}</a>}
    <SavedRoute wo={wo} orderId={orderId} engineering={engineering}
      powerCheckDrafts={powerCheckDrafts} setPowerCheckDrafts={setPowerCheckDrafts}/>
  </div>;
}

function SavedRoute({wo,orderId,engineering,powerCheckDrafts,setPowerCheckDrafts}:{
  wo:string;orderId:string;engineering:boolean;
  powerCheckDrafts:PowerCheckDraftStore;
  setPowerCheckDrafts:Dispatch<SetStateAction<PowerCheckDraftStore>>;
}) {
  const {t,number}=useI18n();
  const compareId=useId();
  const compareHintId=useId();
  const search=new URLSearchParams({wo,page_size:"1"});
  const initialDetail=usePlanningData<WorkOrderDetail>(orderId?"planning/work-orders/"+encodeURIComponent(orderId):null);
  const initialDetailHasOrder=Boolean(initialDetail.data&&typeof initialDetail.data.order_no==="string");
  const initialDetailFailed=Boolean(orderId&&(initialDetail.error||(initialDetail.data&&!initialDetailHasOrder)));
  const order=usePlanningData<Page>(!orderId||initialDetailFailed?"registers/orders?"+search:null);
  const discoveredOrderId=!orderId?order.data?.items[0]?.id||"":"";
  const discoveredDetail=usePlanningData<WorkOrderDetail>(discoveredOrderId?"planning/work-orders/"+encodeURIComponent(discoveredOrderId):null);
  const woDetail=orderId?initialDetail:discoveredDetail;
  const resolvedOrderId=orderId||discoveredOrderId;
  const draftWoId=woDetail.data?.id||resolvedOrderId;
  const powerCheckDraft:PowerCheckDraftProps={
    draft:powerCheckDrafts.get(draftWoId),
    updateDraft:update=>setPowerCheckDrafts(current=>{
      const previous=current.get(draftWoId);
      const next=update(previous);
      if(next===previous)return current;
      const updated=new Map(current);
      if(next)updated.set(draftWoId,next);
      else updated.delete(draftWoId);
      return updated;
    }),
  };
  const hasPinnedDetail=Boolean(woDetail.data&&typeof woDetail.data.order_no==="string");
  const detailUnavailable=Boolean(resolvedOrderId&&(woDetail.error||(woDetail.data&&!hasPinnedDetail)));
  const needsRegisterFallback=detailUnavailable||(!resolvedOrderId&&Boolean(order.data?.items.length));
  const canonicalWo=hasPinnedDetail?woDetail.data!.order_no:wo;
  const woMismatch=Boolean(orderId&&hasPinnedDetail&&wo&&woDetail.data!.order_no!==wo);
  const canonicalSearch=new URLSearchParams({wo:canonicalWo,page_size:"1"});
  const binding=usePlanningData<Page>(needsRegisterFallback?"registers/wo-routes?"+canonicalSearch:null);
  const pinnedModelId=hasPinnedDetail?woDetail.data!.model_revision_id:null;
  const pinnedRouteId=hasPinnedDetail?woDetail.data!.route_version_id:null;
  const unallocated=hasPinnedDetail&&pinnedRouteId==null;
  const modelRevision=hasPinnedDetail?(pinnedModelId??undefined):(order.data?.items[0]?.model_revision??undefined);
  const model=usePlanningData<Model>(modelRevision?"engineering/meters/"+modelRevision:null);
  const routeCell=binding.data?.items[0]?.cells;
  const versions=model.data?.routes.filter(route=>route.model_id===modelRevision)??[];
  const bound=hasPinnedDetail
    ?(pinnedRouteId!=null
      ?(versions.find(route=>route.id===pinnedRouteId)??{
        id:pinnedRouteId,
        code:woDetail.data?.route?.code??"",
        revision:woDetail.data?.route?.revision??0,
        status:"Released",
        model_id:pinnedModelId??0,
      })
      :undefined)
    :versions.find(route=>route.code===routeCell?.[1]&&route.revision===routeCell?.[5]);
  const [compare,setCompare]=useState("");
  const candidates=versions.filter(route=>route.id!==bound?.id&&route.status==="Released");
  const candidate=candidates.find(route=>String(route.id)===compare);
  const failed=[(!orderId||initialDetailFailed)?order:undefined,needsRegisterFallback?binding:undefined,model].find(query=>query?.error);
  if(failed)return <p className="alert" role="alert">{t(failed.error!)} <button className="secondary" onClick={failed.refresh}>{t("Coba lagi")}</button></p>;
  const waitingForDetail=Boolean(resolvedOrderId&&!woDetail.data&&!woDetail.error);
  if(((!orderId||initialDetailFailed)&&!order.data&&!hasPinnedDetail)||waitingForDetail||(needsRegisterFallback&&!binding.data)||(modelRevision&&!model.data))return <LoadStatus/>;
  if(!hasPinnedDetail&&!order.data?.items.length)return <p className="empty" role="status">{t("WO tidak ditemukan.")} {wo}</p>;
  const source=bound&&(pinnedModelId??model.data?.id)?"#product-model/technics?"+new URLSearchParams({revision:String(pinnedModelId??model.data?.id),plan:String(bound.id)}):undefined;
  const modelBaseText=model.data
    ?model.data.code+" · "+model.data.name+" · "+t("Revisi")+" "+model.data.revision
    :woDetail.data?.model
      ?[woDetail.data.model.code,woDetail.data.model.name].filter(Boolean).join(" · ")
      :order.data?.items[0]?.cells[1]?String(order.data.items[0].cells[1]):"—";
  const modelText=pinnedModelId!=null?`${modelBaseText} (${t("ID revisi model")}: ${number(pinnedModelId)})`:modelBaseText;
  const savedRouteBase=hasPinnedDetail
    ?(pinnedRouteId!=null
      ?(bound?.code?`${bound.code} · ${t("Revisi")} ${number(bound.revision)}`:"#"+number(pinnedRouteId))
      :"—")
    :(routeCell?String(routeCell[1])+" · "+t("Revisi")+" "+routeCell[5]:"—");
  const savedRouteText=pinnedRouteId!=null?`${savedRouteBase} (${t("ID versi rute")}: ${number(pinnedRouteId)})`:savedRouteBase;
  const hasSavedRoute=hasPinnedDetail?pinnedRouteId!=null:Boolean(routeCell);

  const summaryPanel=<WorkspacePanel title={canonicalWo} actions={source&&<a className="text-action" href={source}>{t("Buka rute sumber model")}</a>}>
    <dl className={engineering?"details eng-order-facts":"details"}>
      <div><dt>{t("Model produk")}</dt><dd>{modelText}</dd></div>
      <div><dt>{t("Rute tersimpan pada WO")}</dt><dd>{engineering&&hasSavedRoute
        ?<span className="eng-order-saved-pill"><Icon name="lock" size={14}/><span>{savedRouteText}</span></span>
        :savedRouteText}</dd></div>
    </dl>
  </WorkspacePanel>;

  return <>
    {engineering?<div className="eng-order-summary">{summaryPanel}</div>:summaryPanel}
    {woMismatch&&<p className="alert" role="alert">{t("Nomor WO pada URL ({urlWo}) berbeda dari detail ID WO ({canonicalWo}); seluruh panel memakai identitas WO kanonis dari ID.",{urlWo:wo,canonicalWo})}</p>}
    {needsRegisterFallback&&<p className="notice" role="status">{t("Identitas pin WO (route_version_id / model_revision_id) belum tersedia dari detail WO; menampilkan fallback register wo-routes.")}</p>}
    {unallocated?<p className="empty" role="status">{t("WO ini belum memiliki alokasi revisi model dan rute.")}</p>
      :bound?<><RouteSteps key={`${resolvedOrderId}:${bound.id}`} route={bound} engineering={engineering} woId={resolvedOrderId} woOrderNo={canonicalWo} woStatus={woDetail.data?.status} powerCheckDraft={powerCheckDraft}/>
      {engineering?<div className="eng-order-compare-bar" data-comparing={candidate?"true":undefined}>
        <WorkspacePanel title="Bandingkan rute model">
          {candidates.length?<div className="eng-order-compare-body">
            <div className="eng-order-compare-field">
              <label htmlFor={compareId}>{t("Rute pembanding dari revisi model ini")}</label>
              <select id={compareId} className="themed-picker" value={compare} aria-describedby={compareHintId} onChange={e=>setCompare(e.target.value)}>
                <option value="">{t("Pilih rute pembanding")}</option>
                {candidates.map(r=><option key={r.id} value={r.id}>{r.code} · {t("Revisi")} {r.revision}</option>)}
              </select>
            </div>
            <p id={compareHintId} className="eng-order-compare-note">
              <Icon name="preview" size={16}/>
              <span>{t("Perbandingan ini hanya untuk peninjauan. WO tetap memakai rute tersimpan.")}</span>
            </p>
          </div>:<p className="eng-order-empty">{t("Belum ada rute rilis lain pada revisi model ini.")}</p>}
        </WorkspacePanel>
      </div>:<WorkspacePanel title="Bandingkan rute model">
        {candidates.length?<><label>{t("Rute pembanding dari revisi model ini")}
          <select value={compare} onChange={e=>setCompare(e.target.value)}>
            <option value="">{t("Pilih rute pembanding")}</option>
            {candidates.map(r=><option key={r.id} value={r.id}>{r.code} · {t("Revisi")} {r.revision}</option>)}
          </select></label>
          <p className="meta">{t("Perbandingan ini hanya untuk peninjauan. WO tetap memakai rute tersimpan.")}</p>
        </>:<p>{t("Belum ada rute rilis lain pada revisi model ini.")}</p>}
      </WorkspacePanel>}
      {candidate&&<RouteSteps key={candidate.id} route={candidate} comparison engineering={engineering}/>}
    </>:<Records name="wo-routes" key={"wo-routes/"+canonicalWo} wo={canonicalWo}/>}
    {!unallocated&&<details className="form-disclosure">
      <summary>{engineering?<><span>{t("Ringkasan spesifikasi")}</span><Icon name="chevron" size={16}/></>:t("Ringkasan spesifikasi")}</summary>
      <MeterSpecification lookup={pinnedModelId!=null?"revision":"work_order"} value={pinnedModelId!=null?String(pinnedModelId):canonicalWo}/>
    </details>}
    <details className="form-disclosure">
      <summary>{engineering?<><span>{t("Daftar unit")}</span><Icon name="chevron" size={16}/></>:t("Daftar unit")}</summary>
      <Records name="units" key={"units/"+canonicalWo} wo={canonicalWo}/>
    </details>
  </>;
}

function SavedFunctionPlan({recipe,stepName}:{recipe:NonNullable<Step["recipe"]>;stepName:string}) {
  const {t,number}=useI18n();
  const titleId=useId();
  const descId=useId();
  const dialogRef=useRef<HTMLDialogElement>(null);
  const closeRef=useRef<HTMLButtonElement>(null);
  const pressedOutside=useRef(false);
  const [open,setOpen]=useState(false);
  useLayoutEffect(()=>{
    const dialog=dialogRef.current;
    if(!dialog)return;
    if(open){
      if(!dialog.open)dialog.showModal();
      if(!dialog.contains(document.activeElement))closeRef.current?.focus({preventScroll:true});
    }else if(dialog.open){
      dialog.close();
    }
  },[open]);
  const plan=storedFunctionPlan(recipe.parameters);
  const fallbackCommands=readableRecipeCommands(recipe.commands);
  if(!plan&&!(fallbackCommands&&fallbackCommands.length))return null;
  const name=plan?.name;
  function isOutside(event:PointerEvent<HTMLDialogElement>){
    const rect=event.currentTarget.getBoundingClientRect();
    return event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom;
  }
  function wrapDialogTab(event:KeyboardEvent<HTMLDialogElement>){
    if(event.key!=="Tab"||event.altKey||event.ctrlKey||event.metaKey)return;
    const dialog=event.currentTarget;
    const tabbables=Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])'
    )).filter(el=>{
      if(el.tabIndex<0||el.hasAttribute("inert"))return false;
      const hiddenDetails=el.closest("details:not([open])");
      if(hiddenDetails&&el.closest("summary")?.parentElement!==hiddenDetails)return false;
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
  const dismissProps={closedby:"any"} as Record<string,string>;
  function openDialog(){
    const dialog=dialogRef.current;
    if(dialog&&!dialog.open){
      dialog.showModal();
      if(open&&!dialog.contains(document.activeElement))closeRef.current?.focus({preventScroll:true});
    }
    setOpen(true);
  }
  return <>
    {name&&name!==recipe.code&&<strong className="eng-order-plan-name">{name}</strong>}
    <button type="button" className="text-action" aria-haspopup="dialog" onClick={openDialog}>{t("Lihat detail Function Plan")}</button>
    <dialog ref={dialogRef} className="pm-family-dialog eng-order-plan-dialog"
      aria-labelledby={titleId} aria-describedby={descId} {...dismissProps}
      onKeyDown={wrapDialogTab}
      onCancel={()=>setOpen(false)}
      onClose={event=>{
        event.currentTarget.returnValue="";
        if(!event.currentTarget.open)setOpen(false);
      }}
      onPointerDown={event=>{if(!("closedBy" in HTMLDialogElement.prototype))pressedOutside.current=isOutside(event);}}
      onPointerUp={event=>{
        if(!("closedBy" in HTMLDialogElement.prototype)&&pressedOutside.current&&isOutside(event))event.currentTarget.close();
        pressedOutside.current=false;
      }}>
      <h2 id={titleId}>{t("Function Plan")} · {stepName}</h2>
      <p id={descId}>{recipe.code} · {t("Revisi")} {number(recipe.revision)}</p>
      {open&&<FunctionPlanEditor readOnly plan={recipeToFunctionPlan(recipe,stepName)} sources={[]}
        update={()=>{}} back={()=>dialogRef.current?.close()} backLabel="Tutup detail Function Plan"
        backRef={closeRef} backAutoFocus/>}
    </dialog>
  </>;
}

function InertStepSimulator({step}:{step:Step}) {
  const {t,number}=useI18n();
  const [report,setReport]=useState<InertSimulationReport|null>(null);
  const capabilities=resolveStepCapabilities({process:step.process,name:step.name,stepSoftware:step.step_settings.function_software,recipe:step.recipe});
  function runSimulation(){
    setReport(runInertStationSimulation(step));
  }
  return <details className="eng-order-recipe-details eng-order-sim-details">
    <summary>{t("Pratinjau urutan lokal (tanpa evaluator & tanpa perangkat)")}</summary>
    <div className="eng-order-sim-body">
      <div className="eng-order-sim-head">
        <span className="eng-order-sim-schema">{t("Konfigurasi langkah: {schema}",{schema:t(capabilities.descriptor.badgeKey)})} · {t("Plugin: {plugin}",{plugin:capabilities.pluginRaw||"—"})}</span>
        <button type="button" className="secondary" onClick={runSimulation}>{t(report?"Jalankan ulang pratinjau urutan":"Jalankan pratinjau urutan")}</button>
      </div>
      <p className="eng-cmd-note">{t("Pratinjau urutan baca-saja tanpa evaluator: tidak menghasilkan status PASS, tidak mengirim POST/PUT, tidak menulis database, dan tidak terhubung ke perangkat fisik.")}</p>
      <p className="eng-cmd-note">{t("Perintah resep: {commands} · Baris perintah Function Plan: {planCommands} · {planPoints} titik Function Plan · {frames} frame · {evaluators} item evaluator MES ({evalPoints} titik evaluator).",{
        commands:capabilities.storedCommandCount===null?"—":number(capabilities.storedCommandCount),
        planCommands:capabilities.planCommandCount===null?"—":number(capabilities.planCommandCount),
        planPoints:number(capabilities.planPointCount),
        evalPoints:number(capabilities.evaluatorPointCount),
        frames:number(capabilities.frameCount),
        evaluators:number(capabilities.evaluatorItemCount),
      })}</p>
      {report&&(!report.ok
        ?<div className="alert eng-sim-alert" role="alert">
          <p><strong>{t("Pratinjau ditolak (fail-closed) — 0 perintah dijalankan.")}</strong></p>
          <p>{t("Alasan penolakan ({code}): {reason}",{code:report.status,reason:t(report.reasonKey,report.reasonParams?{...report.reasonParams,...(typeof report.reasonParams.detail==="string"?{detail:t(report.reasonParams.detail)}:{})}:undefined)})}</p>
        </div>
        :<div className="notice eng-sim-notice" role="status">
          <p><strong>{t(report.reasonKey,report.reasonParams)}</strong></p>
          <p>{t("Mode: Pratinjau urutan (tanpa evaluator) · Adapter pratinjau: {adapter} · Protokol: {protocol} · {count} perintah dipratinjau.",{adapter:report.adapter,protocol:report.protocol||"—",count:number(report.events.length)})}</p>
        </div>)}
      {report&&report.events.length>0&&<div className="eng-cmd-scroll" role="group" tabIndex={0} aria-label={t("Jejak pratinjau urutan lokal")}>
        <table className="eng-cmd-table">
          <caption className="sr-only">{t("Jejak pratinjau urutan lokal")}</caption>
          <thead><tr>
            <th scope="col">{t("Urutan MES")}</th>
            <th scope="col">{t("ID baris asal")}</th>
            <th scope="col">{t("Command ID")}</th>
            <th scope="col">{t("Execution Way")}</th>
            <th scope="col">{t("Write Data")}</th>
            <th scope="col">{t("Status pratinjau")}</th>
          </tr></thead>
          <tbody>{report.events.map((ev,idx)=><tr key={`${ev.rowId}-${idx}`}>
            <th scope="row">{number(ev.stepPosition)}</th>
            <td><code>{ev.rowId}</code></td>
            <td><code>{ev.commandCode}</code></td>
            <td>{ev.executionWay}</td>
            <td>{ev.writeData?<code>{ev.writeData}</code>:"—"}</td>
            <td><strong>{t("Pratinjau urutan")}</strong></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </div>
  </details>;
}

function RouteSteps({route,comparison=false,engineering=false,woId="",woOrderNo="",woStatus,powerCheckDraft}:{
  route:RouteSummary;comparison?:boolean;engineering?:boolean;woId?:string;woOrderNo?:string;
  woStatus?:string;powerCheckDraft?:PowerCheckDraftProps;
}) {
  const {t,number}=useI18n();
  const {data,error,refresh}=usePlanningData<RouteDetail>("engineering/routes/"+route.id);
  const routeCode=data?.code||route.code||"#"+route.id;
  const routeRev=data?.revision??route.revision;
  const title=t(comparison?"Rute pembanding":"Urutan proses")+" · "+routeCode+" · "+t("Revisi")+" "+routeRev;
  const matches=data?.id===route.id&&(route.model_id===0||data.model_revision_id===route.model_id)&&(!route.code||data.code===route.code)&&(route.revision===0||data.revision===route.revision);
  const panel=<WorkspacePanel title={title} source={engineering?(comparison?"Rute pembanding":"Rute tersimpan pada WO"):undefined}>
    {error?<p className="alert" role="alert">{t(error)} <button className="secondary" onClick={refresh}>{t("Coba lagi")}</button></p>:
      data&&!matches?<p className="alert" role="alert">{t("Rute sumber berbeda dari revisi yang dipilih.")}</p>:
      <WorkspaceTable caption={title} headers={["Urutan","Kode proses","Flow Control","Station","Function Plan"]} rows={data?.steps}
        empty="Belum ada data tersimpan." externalSearch render={step=>{
          const capabilities=resolveStepCapabilities({process:step.process,name:step.name,stepSoftware:step.step_settings.function_software,recipe:step.recipe});
          const powerCheckEditor=!comparison&&woId&&powerCheckDraft&&capabilities.woPowerCheckEligible&&Object.hasOwn(flowControlNames,step.flow_control)
            ?<WoPowerCheckEditor key={step.id} {...powerCheckDraft} woId={woId} woOrderNo={woOrderNo} woStatus={woStatus} stepId={step.id} stepProcess={step.process} stepName={step.name}/>
            :null;
          return <tr key={step.id}>
          <th scope="row">{engineering?<span className="eng-order-step-pos">{step.position}</span>:step.position}</th>
          <td>{engineering
            ?<><span className="eng-order-step-head"><strong className="eng-order-proc-code">{step.process}</strong><span>{step.name}</span></span>
              {step.step_settings.procedure&&<div className="eng-order-step-meta">{step.step_settings.procedure}</div>}
              {step.step_settings.function_software&&<div className="eng-order-step-meta">{step.step_settings.function_software}</div>}
              <div className="eng-order-step-meta eng-order-config-badge">{t(capabilities.descriptor.badgeKey)}</div></>
            :<><strong>{step.process}</strong> · {step.name}
              {step.step_settings.procedure&&<div>{step.step_settings.procedure}</div>}
              {step.step_settings.function_software&&<div>{step.step_settings.function_software}</div>}
              <div className="eng-order-step-meta eng-order-config-badge">{t(capabilities.descriptor.badgeKey)}</div></>}</td>
          <td>{(() => {
            const supported=Object.hasOwn(flowControlNames,step.flow_control);
            const label=supported?`${step.flow_control} · ${t(flowControlNames[step.flow_control])}`:`${step.flow_control} · ${t("Tidak didukung MES")}`;
            return engineering
              ?<>{supported?<span className="eng-order-control-code">{label}</span>:<span className="status status-warning">{label}</span>}
                {step.required_for_completion&&<div className="eng-order-required">{t("Wajib untuk selesai")}</div>}</>
              :<>{supported?label:<span className="status status-warning">{label}</span>}{step.required_for_completion&&<div>{t("Wajib untuk selesai")}</div>}</>;
          })()}</td>
          <td>{step.stations.filter(station=>station.active).map(station=>station.code).join(", ")||"—"}</td>
          <td>{step.recipe?(()=>{
            const criteriaItems=(step.recipe.items??[]).filter(item=>!isProvenanceMarker(item));
            const commands=readableRecipeCommands(step.recipe.commands);
            const invalidCommands=step.recipe.commands!==undefined&&!commands;
            const commandCount=commands?.length??step.recipe.legacy_provenance?.source_command_count??0;
            const sourceItems=step.recipe.legacy_provenance?.source_item_count??criteriaItems.length;
            const commandOnly=!invalidCommands&&(step.recipe.legacy_provenance?.source_structure==="command_only"||(criteriaItems.length===0&&commandCount>0));
            return <>
              <div>{step.recipe.code} · {t("Revisi")} {number(step.recipe.revision)}{step.recipe.id!=null?` (#${number(step.recipe.id)})`:""}{step.recipe.template_kind?` · ${step.recipe.template_kind}`:""}</div>
              <SavedFunctionPlan recipe={step.recipe} stepName={step.name}/>
              {step.recipe.parameters?.execution_profile&&<RecipeExecutionProfileView profile={step.recipe.parameters.execution_profile} compact/>}
              {criteriaItems.length>0&&<details className="eng-order-recipe-details">
                <summary>{t("{count} item uji",{count:number(criteriaItems.length)})}</summary>
                <ul className="eng-order-recipe-list">{criteriaItems.map(item=><li key={item.id}>
                  <strong>{item.code}</strong> · {item.label}
                  <RecipeItemMeta item={item} items={step.recipe?.items??[]} compact/>
                  {item.points.length>0?<ul>{item.points.map(point=><li key={point.id}>
                    {point.point_code}: {point.lower_limit??"—"} .. {point.upper_limit??"—"} {point.unit} ({t("{count} sampel",{count:number(point.sample_count)})})
                  </li>)}</ul>:Object.keys(item.expected).length>0&&<div className="eng-order-step-meta">{Object.entries(item.expected).map(([k,v])=>k+": "+String(v)).join(" · ")}</div>}
                </li>)}</ul>
              </details>}
              {commandOnly&&<div className="eng-order-step-meta">{criteriaItems.length===0?t("{commands} perintah · {items} item sumber · Plan khusus perintah (tanpa kriteria uji PASS MES).",{commands:number(commandCount),items:number(sourceItems)}):t("{commands} perintah · {items} item sumber · Plan khusus perintah (PASS dinilai dari {criteria} item uji MES).",{commands:number(commandCount),items:number(sourceItems),criteria:number(criteriaItems.length)})}</div>}
              {invalidCommands&&<p className="alert">{t("Format daftar perintah resep tidak valid. Urutan tidak dapat dipratinjau.")}</p>}
              {commands&&commands.length>0&&<RecipeCommandList commands={commands} items={step.recipe.items} compact/>}
              {powerCheckEditor}
              <InertStepSimulator step={step}/>
            </>;
          })():(powerCheckEditor||step.flow_control===2||!Object.hasOwn(flowControlNames,step.flow_control)
            ?<><div>—</div>{powerCheckEditor}<InertStepSimulator step={step}/></>
            :"—")}</td>
        </tr>;}}/>}
  </WorkspacePanel>;
  if(!engineering)return panel;
  return <div className={"eng-route-card "+(comparison?"eng-route-compare":"eng-route-saved")}>{panel}</div>;
}
