import {useI18n} from "./i18n/Language";
import { useEffect, useMemo, useState } from "react";
import { OrderIdentities } from "./orders/PlanningForms";
import {Grid} from "./components/table/Grid";
import {LoadStatus, PendingButton} from "./Feedback";
import { newMeterUrl, usePlanningData, type PlannedOrder } from "./orders/planning";
import { orderUrl, releaseUrl, request, traceUrl, type Unit } from "./data";
import { latestProfiles, newProfile, readRevisions, type Profile } from "./parameters/profiles";
import { linkedPlan, procedureCode, procedureName, referencePlan } from "./parameters/technics";
import { TechnicsEditor } from "./parameters/TechnicsEditor";
import { bindOrder, readBindings, type OrderBinding } from "./orders/orderBindings";

export const sampleOrderUrl="#work-order/technics?contoh=1";
type View="orders"|"order"|"process"|"function"|"models"|"modelRoute";
type Props={openFunction:boolean;view:View; wo:string; barcode:string; example:boolean; routeId:string; revision:string; step:string; units?:Unit[]};
const planKey=(p:Profile)=>p.id+"@"+p.revision;
function modelRoute(p:Profile,step="",wo="",barcode="",openFunction=false) {
  return "#product-model/technics?"+new URLSearchParams({plan:p.id,revision:String(p.revision),step,wo,barcode,tab:openFunction?"function":""});
}

export function ProcessWorkspace({view,wo,barcode,example,routeId,revision,step,units,openFunction}:Props) {
  const {t}=useI18n();
  const [library,setLibrary]=useState<{profiles:Profile[];bindings:OrderBinding[]}>();
  const [error,setError]=useState("");
  const [version,refresh]=useState(0);
  const [query,setQuery]=useState("");
  const [choice,setChoice]=useState("");
  const [busy,setBusy]=useState(false);
  const [selected,select]=useState(step);
  const [functionOpen,setFunctionOpen]=useState(openFunction);
  const [trace,setTrace]=useState<Unit>();
  const reference=useMemo(()=>({...referencePlan(newProfile("alur")),id:"reference-HXE12CP",revision:0}),[]);
  const matches=(...items:string[])=>items.some(s=>s.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(()=>{
    let active=true;
    Promise.all([readRevisions(),readBindings()]).then(([profiles,bindings])=>{
      if(active) setLibrary({profiles,bindings});
    }).catch(()=>{if(active)setError("Data konfigurasi lokal belum dapat dibaca.");});
    return ()=>{active=false;};
  },[version]);
  useEffect(()=>{
    if(!wo || !barcode) return;
    const abort=new AbortController();
    request<Unit>("units/"+encodeURIComponent(barcode),{signal:abort.signal}).then(unit=>{
      if(!abort.signal.aborted && unit.wo===wo)setTrace(unit);
    }).catch(()=>{});
    return ()=>abort.abort();
  },[wo,barcode]);
  const libraryProfiles=library?.profiles || [];
  const bindings=library?.bindings || [];
  const latest=latestProfiles(libraryProfiles,"alur");
  const planned=usePlanningData<PlannedOrder[]>("work-orders");
  const orders=new Map<string,{model:string;barcode:string}>();
  for(const order of planned.data || []) orders.set(order.wo,{model:order.meter.model,barcode:""});
  for(const b of bindings) orders.set(b.wo,{model:b.model,barcode:""});
  for(const u of units || []) if(!orders.get(u.wo)?.barcode) orders.set(u.wo,{model:u.model,barcode:u.barcode});
  if(trace) orders.set(trace.wo,{model:trace.model,barcode:trace.barcode});
  const unit=orders.get(wo);
  const contextBarcode=trace?.barcode || units?.find(u=>u.wo===wo && u.barcode===barcode)?.barcode || unit?.barcode || "";
  const binding=bindings.find(b=>b.wo===wo);
  const isSample=example && (view==="order" || view==="modelRoute");
  const activePlan=isSample ? reference : view==="modelRoute"
    ? libraryProfiles.find(p=>p.section==="alur" && p.id===routeId && String(p.revision)===revision)
    : binding && libraryProfiles.find(p=>p.section==="alur" && p.id===binding.planId && p.revision===binding.revision && p.owner.toLowerCase()===binding.model.toLowerCase());
  const detailQuery=new URLSearchParams();
  if(selected) detailQuery.set("step",selected);
  if(functionOpen) detailQuery.set("tab","function");
  const sourceHref=isSample ? "#product-model/technics?contoh=1&from=order&"+detailQuery : activePlan && modelRoute(activePlan,selected,wo,contextBarcode,functionOpen);
  const origin=new URLSearchParams(location.hash.split("?")[1]).get("from");
  const originLink=origin==="process" ? ["Katalog proses","#system/process"] : origin==="function" ? ["Katalog fungsi uji","#system/function"] : ["Daftar model","#product-model"];
  const returnHref=(isSample?sampleOrderUrl:orderUrl(wo,contextBarcode))+"&"+detailQuery;
  function navigateStep(id:string,showFunction:boolean) {
    setFunctionOpen(showFunction);
    const url=new URL(location.href);
    const [screen,query]=url.hash.split("?");
    const params=new URLSearchParams(query);
    if(id) params.set("step",id);else params.delete("step");
    if(showFunction) params.set("tab","function");else params.delete("tab");
    url.hash=screen+"?"+params;
    history.replaceState(null,"",url);
  }
  const search=(label:string)=><label className="filter"><span className="sr-only">{t(label)}</span><input type="search" value={query} placeholder={t(label)} onChange={e=>setQuery(e.target.value)}/></label>;
  async function freeze() {
    const p=libraryProfiles.find(p=>p.section==="alur" && planKey(p)===choice);
    if(!p || !unit || p.owner.trim().toLowerCase()!==unit.model.trim().toLowerCase() || busy) return;
    setBusy(true);setError("");
    try {await bindOrder({wo,model:unit.model,planId:p.id,revision:p.revision});}
    catch(e){setError(e instanceof Error?e.message:"Ikatan WO belum tersimpan.");}
    finally{refresh(v=>v+1);setBusy(false);}
  }
  const message=error && <div role="alert" className="alert"><span>{t(error)}</span> <button type="button" className="secondary" onClick={()=>{setError("");refresh(v=>v+1);}}>{t("Muat ulang")}</button></div>;
  const recipes=libraryProfiles.filter(p=>p.section==="resep" && p.owner.trim().toLowerCase()===unit?.model.trim().toLowerCase())
    .sort((a,b)=>a.name.localeCompare(b.name)||b.revision-a.revision);
  const identities=view==="order" && !isSample && planned.data?.some(o=>o.wo===wo) &&
    <OrderIdentities key={wo} wo={wo} route={activePlan} recipes={recipes} configurationKnown={Boolean(library)} recentUnits={units}/>;

  if(view==="orders" || (view==="order" && !wo && !isSample)) {
    const visible=[...orders].filter(([code,u])=>matches(code,u.model));
    const routesOnly=view==="order";
    return <section className="panel"><div className="panel-heading"><h2>{t(view==="orders"?"Daftar work order":"Pilih work order")}</h2>
      <div className="wo-actions"><a className="secondary" href="#planning/work-orders/contoh">{t("Contoh alur Planning")}</a><a className="text-link" href={sampleOrderUrl}>{t("Lihat contoh rute WO")}</a></div></div>{search("Cari WO atau model meter")}
      <p className="meta">{t(routesOnly?"Pilih WO untuk melihat atau mengikat revisi rutenya.":"WO terencana, registrasi dari 100 unit terakhir, dan ikatan rute di browser ini.")}</p>
      {message}
      {planned.error && <p className="alert" role="alert">{t(planned.error)}</p>}
      {visible.length>0 ? <Grid technical externalSearch headers={["Work order","Model meter","Rute WO",...(routesOnly?[]:["Material Release"])]}>{visible.map(([code,u])=>{
        const b=bindings.find(b=>b.wo===code);
        const p=b && libraryProfiles.find(p=>p.id===b.planId && p.revision===b.revision);
        return <tr key={code}><td><a className="text-action" href={orderUrl(code,u.barcode)}>{code}</a></td><td>{u.model}</td><td>{p?p.name+" · R"+p.revision:t(library?"Belum diikat":error?"Rute lokal tidak tersedia":"Memuat rute…")}</td>{!routesOnly && <td><a className="text-action" aria-label={t("Material Release untuk {wo}",{wo:code})} href={releaseUrl(code,u.barcode)}>{t("Buka MR")}</a></td>}</tr>;
      })}</Grid> : !planned.error && (planned.data
        ? <p className="empty" role="status">{t(query?"WO tidak ditemukan.":"Belum ada WO di daftar ini.")}</p>
        : <Grid headers={["Work order","Model meter","Rute WO",...(routesOnly?[]:["Material Release"])]} loading/>)}
    </section>;
  }
  if(!library) return <>{identities}{message || <LoadStatus label="Memuat konfigurasi rute lokal…"/>}</>;

  if(view==="process" || view==="function" || view==="models") {
    const catalogue=[...latest,reference];
    const entries=catalogue.flatMap(p=>{
      if(view==="models")return [{p,step:"",name:p.owner,code:p.values.group || "—",parent:""}];
      return p.rows.flatMap(r=>{
        const fn=r.functionPlan || linkedPlan(r.functionRef,libraryProfiles);
        if(view==="function" && !fn && !r.values.software)return [];
        return [{p,step:r.id,name:view==="function" ? fn?.name || r.values.software : procedureName(r),
          code:view==="function" ? r.values.software || "—" : procedureCode(r),parent:view==="function" ? procedureName(r) : procedureName(p.rows.find(x=>x.id===r.values.parent) || r)}];
      });
    }).filter(r=>matches(r.p.owner,r.p.name,r.name,r.code,r.parent));
    return <section className="panel"><div className="panel-heading"><h2>{t(view==="models"?"Model dan technical process plan":view==="function"?"Fungsi pada rute model":"Definisi proses pada rute model")}</h2>
      <div className="wo-actions">{view==="models" && <a href={newMeterUrl} className="primary">{t("Tambah model meter")}</a>}<a className="text-link" href="#set-parameter/alur">{t("Atur rute model")}</a></div></div>{search("Cari model, plan atau kode")}
      <Grid technical externalSearch headers={[view==="models"?"Model meter":view==="process"?"Proses":"Function Plan / software",view==="models"?"Kelompok":view==="process"?"TF Code":"Function software",...(view==="models"?[]:["Model meter"]),"Technical process plan","Revisi"]}>
        {entries.map(({p,step,name,code})=><tr key={p.id+"/"+step}><td><a className="text-action" href={(p===reference?"#product-model/technics?"+new URLSearchParams({contoh:"1",step,tab:view==="function"?"function":""}):modelRoute(p,step,"","",view==="function"))+"&from="+view}>{name}</a></td>
          <td>{code}</td>{view!=="models" && <td>{p.owner}</td>}<td>{p.name}</td><td>{p===reference?t("Contoh PIMS"):"R"+p.revision}</td></tr>)}
      </Grid>{!entries.length && <p className="empty">{t("Tidak ada entri yang cocok.")}</p>}</section>;
  }

  if(view==="modelRoute" || activePlan) return <>{message}
    <section className="panel order-context"><div className="panel-heading"><h2>{view==="modelRoute"?activePlan?.name || t("Revisi model"):isSample?"WO-CONTOH-HXE12CP":wo}</h2>
      <span className="draft-label">{t(isSample?"Contoh simulasi":view==="order"?"Ikatan lokal":"Revisi tersimpan")}</span></div>
      {activePlan ? <>{isSample && view==="order" && <p className="meta">{t("WO contoh memakai template model HXE12CP untuk menelusuri rute dan parameter.")}</p>}<dl className="details"><div><dt>{t("Model meter")}</dt><dd>{activePlan.owner}</dd></div><div><dt>{t("Technical process plan")}</dt><dd>{activePlan.name}</dd></div>
        <div><dt>{t("Revisi")}</dt><dd>{isSample?t("Contoh PIMS"):"R"+activePlan.revision}</dd></div></dl>
        <div className="param-tools">{view==="order" && !isSample && <a className="text-action" href={releaseUrl(wo,contextBarcode)}>{t("Material Release untuk WO ini")}</a>}{view==="order" && sourceHref && <a className="text-action" href={sourceHref}>{t("Lihat revisi rute model")}</a>}
          {view==="modelRoute" && (wo || origin==="order") && <a className="text-action" href={returnHref}>{t("Kembali ke rute WO")}</a>}
          {view==="order" && contextBarcode && <a className="text-action" href={traceUrl(contextBarcode)}>{t("Telusuri barcode {code}",{code:contextBarcode})}</a>}
          <a className="text-action" href={view==="order"?"#work-order":originLink[1]}>{t(view==="order"?"Daftar WO":originLink[0])}</a></div></>:
        <p className="empty">{t("Revisi ini tidak tersedia di browser ini.")} <a className="text-action" href="#product-model">{t("Daftar model")}</a></p>}</section>
    {identities}{activePlan && <TechnicsEditor profile={activePlan} selected={selected} select={select} revisions={libraryProfiles} initialFunction={openFunction} onNavigate={navigateStep} readOnly/>}
    </>;
  const options=libraryProfiles.filter(p=>p.section==="alur" && p.owner.trim().toLowerCase()===unit?.model.trim().toLowerCase()).sort((a,b)=>a.name.localeCompare(b.name)||b.revision-a.revision);
  return <><section className="panel"><div className="panel-heading"><h2>{wo}</h2><div className="wo-actions">{unit && <a className="text-action" href={releaseUrl(wo,contextBarcode)}>{t("Material Release untuk WO ini")}</a>}<a className="text-action" href="#work-order">{t("Daftar WO")}</a></div></div>{message}
    {!unit ? planned.error ? <p className="alert" role="alert">{t(planned.error)}</p> : planned.data
      ? <p className="empty" role="status">{t("WO belum ditemukan di daftar lokal. Gunakan Trace unit untuk membuka WO dari barcode terdaftar.")}</p>
      : <LoadStatus label="Memuat WO simulator…"/>
    : <><dl className="details"><div><dt>{t("Model meter")}</dt><dd>{unit.model}</dd></div><div><dt>{t("Rute WO")}</dt><dd>{t(binding?"Revisi tidak tersedia":"Belum diikat")}</dd></div></dl>
      {!binding && <><p className="meta">{t("Pilih revisi untuk WO ini. Perubahan berikutnya pada model memakai revisi baru.")}</p>
      {options.length>0 && <div className="param-picker"><label>{t("Revisi rute WO")}<select value={choice} onChange={e=>setChoice(e.target.value)}>
        <option value="">{t("Pilih revisi…")}</option>{options.map(p=><option key={planKey(p)} value={planKey(p)}>{p.name} · R{p.revision}</option>)}</select></label>
        <PendingButton type="button" className="primary" disabled={!choice} busy={busy} onClick={freeze}>{t("Ikat revisi di simulator")}</PendingButton></div>}
      {!options.length && <p className="empty">{t("Belum ada revisi rute tersimpan untuk {model}.",{model:unit.model})}</p>}
      <a className="text-action" href={"#set-parameter/alur?"+new URLSearchParams({model:unit.model,wo,barcode:barcode || unit.barcode})}>{t("Atur rute model {model}",{model:unit.model})}</a></>}
    </>}</section>{identities}</>;
}

