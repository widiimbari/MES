import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import { useId, useLayoutEffect, useState } from "react";
import { Fields } from "./Editors";
import { FunctionPlanEditor } from "./FunctionPlanEditor";
import { processes } from "./catalog";
import { latestProfiles, type Profile, type Row } from "./profiles";
import { childFields, controlLabels, describeControl, flowOrder, isSupportedControl, linkedPlan, makeFunctionPlan, ordered, procedureCode, procedureName, type FunctionPlan, type FunctionRef,type PlanField } from "./technics";

export function TechnicsEditor({profile,selected,select,replace,revisions,readOnly=false,initialFunction=false,onNavigate,planFocus,errorId}:{
  profile:Profile; selected:string; select:(id:string)=>void; replace?:(rows:Row[])=>void; revisions:Profile[]; readOnly?:boolean; initialFunction?:boolean; onNavigate?:(id:string,plan:boolean)=>void;
  planFocus?:PlanField&{row:string};errorId?:string;
}) {
  const {t,number}=useI18n();
  const fieldId=useId();
  const [search,setSearch]=useState("");
  const [openedFor,setOpenedFor]=useState(initialFunction ? selected : "");
  useLayoutEffect(()=>{
    if(planFocus) setOpenedFor(planFocus.row);
  },[planFocus]);
  const rows=profile.rows;
  const row=rows.find(r=>r.id===selected);
  const resolve=(step:Row)=>step.functionPlan || linkedPlan(step.functionRef,revisions);
  const plan=row && resolve(row);
  const parent=rows.find(r=>r.id===row?.values.parent);
  const roots=ordered(rows.filter(r=>!r.values.parent));
  const children=(id:string)=>ordered(rows.filter(r=>r.values.parent===id));
  const sequence=roots.flatMap(r=>[r,...children(r.id)]);
  const v=row?.values || {};
  const unsupportedControl=Boolean(v.control && !isSupportedControl(v.control));
  const rowReadOnly=readOnly || unsupportedControl;
  const controlWarnId=fieldId+"-control-unsupported";
  const returnStep=rows.find(r=>r.id===v.returnTo);
  const query=search.trim().toLowerCase();
  const matches=(r:Row)=>[procedureCode(r),procedureName(r),resolve(r)?.name].some(s=>s?.toLowerCase().includes(query));
  function choose(id:string,plan=false) {select(id);setOpenedFor(plan ? id : "");onNavigate?.(id,plan);}
  function setRow(next:Row) {replace?.(rows.map(r=>r.id===next.id ? next : r));}
  function update(key:string,value:string) {
    if(!row || rowReadOnly) return;
    const values={...row.values,[key]:value};
    if(key==="control" && (value==="0" || !value)) values.required=value==="0" ? "no" : "";
    setRow({...row,values});
  }
  function add(parentId="") {
    const parentRow=parentId ? rows.find(r=>r.id===parentId) : undefined;
    if(readOnly || (parentRow?.values.control && !isSupportedControl(parentRow.values.control))) return;
    const last = parentId ? children(parentId) : roots;
    const start = parentId ? Number(flowOrder(parentRow!)) : 0;
    const order=Math.max(start,...last.map(r=>Number(flowOrder(r)) || 0))+10;
    const next={id:crypto.randomUUID(),values:{parent:parentId,order:String(order)}};
    replace?.([...rows,next]);setSearch("");choose(next.id);
  }
  function openPlan() {
    if(!row) return;
    if(!plan) {
      if(rowReadOnly) return;
      setRow({...row,functionPlan:makeFunctionPlan(procedureName(row)+" function plan")});
    }
    choose(row.id,true);
  }
  function binding(kind:"station"|"resep",key:string) {
    const choices=latestProfiles(revisions,kind).filter(p=>kind==="station" || p.owner.trim().toLowerCase()===profile.owner.trim().toLowerCase());
    const pinned=revisions.find(p=>p.id+"@"+p.revision===v[key]);
    if(pinned && !choices.some(p=>p.id===pinned.id && p.revision===pinned.revision)) choices.unshift(pinned);
    return <label>{t(kind==="station"?"Profil station":"Resep model")}<select data-field={key} value={v[key]||""} onChange={e=>update(key,e.target.value)}>
      <option value="">{t("Belum diikat")}</option>{choices.map(p=><option key={p.id+"@"+p.revision} value={p.id+"@"+p.revision}>{p.name} · {p.owner} · R{p.revision}</option>)}</select></label>;
  }
  const sources=new Map<string,{label:string;plan:FunctionPlan;meta?:{routeCode:string;routeRevision:number}}>();
  for(const p of [profile,...latestProfiles(revisions,"alur")]) {
    if(p.owner.trim().toLowerCase()!==profile.owner.trim().toLowerCase()) continue;
    for(const r of p.rows) if(r.functionPlan && r.functionPlan.id!==row?.functionPlan?.id && !sources.has(r.functionPlan.id))
      sources.set(r.functionPlan.id,{label:p.name+" / "+procedureName(r)+" / "+r.functionPlan.name,plan:r.functionPlan,meta:{routeCode:p.name,routeRevision:p.revision}});
  }
  const choices=latestProfiles(revisions,"alur")
    .filter(p=>p.owner.trim().toLowerCase()===profile.owner.trim().toLowerCase())
    .flatMap(p=>p.rows.filter(r=>r.functionPlan && !(p.id===profile.id && r.id===row?.id)).map(r=>({
      ref:{routeId:p.id,revision:p.revision,rowId:r.id},label:p.name+" / "+r.functionPlan!.name+" · R"+p.revision,
    })));
  const token=(ref:FunctionRef)=>ref.routeId+"@"+ref.revision+"/"+ref.rowId;
  if(row?.functionRef && plan && !choices.some(c=>token(c.ref)===token(row.functionRef!))) {
    choices.unshift({ref:row.functionRef,label:plan.name+" · R"+row.functionRef.revision});
  }
  function procedureTable(list:Row[],caption:string) {
    return <Grid technical visibleCaption caption={caption} headers={["TF Code","TF Name","Flow Control","Order","Function software","Function plan name"]}>{list.map(r=><tr key={r.id}><td>{procedureCode(r) || "—"}</td>
        <td><button type="button" className="text-action" onClick={()=>choose(r.id)}>{procedureName(r)}</button></td>
        <td>{!r.values.control ? "—" : isSupportedControl(r.values.control) ? r.values.control : <span className="status status-warning">{r.values.control} · {t("Tidak didukung MES")}</span>}</td><td>{flowOrder(r)}</td><td>{r.values.software || "—"}</td>
        <td>{resolve(r) ? <button type="button" className="text-action" onClick={()=>choose(r.id,true)}>{resolve(r)?.name}</button> : "—"}</td>
      </tr>)}</Grid>;
  }
  function node(r:Row,depth:number) {
    const controlTag=!r.values.control ? "" : isSupportedControl(r.values.control) ? " · C"+r.values.control : " · C"+r.values.control+" ("+t("Tidak didukung MES")+")";
    return <div key={r.id} className={"tech-node depth-"+depth}><button type="button" aria-pressed={selected===r.id && openedFor!==r.id}
      onClick={()=>choose(r.id)}><span>{procedureName(r)}<small>{procedureCode(r) || t("Kode belum diisi")} · {t("Urutan {order}",{order:flowOrder(r) || "—"})}{controlTag}</small></span></button>
      {resolve(r) && <button type="button" className="function-node" aria-pressed={openedFor===r.id && selected===r.id}
        onClick={()=>choose(r.id,true)}><span>{resolve(r)?.name || "Function Plan"}<small>{t("Function Plan")}</small></span></button>}</div>;
  }
  return <section className="panel technics"><div className="panel-heading"><h2>{t(readOnly ? "Rute work order" : "Struktur proses")}</h2><span className="meta">{t("{procedures} prosedur · {subprocesses} subproses",{procedures:number(roots.length),subprocesses:number(rows.length-roots.length)})}</span></div>
    <div className="param-split"><div><label>{t("Cari proses")}<input type="search" placeholder={t("Nama atau kode TF")} value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <div className="param-list process-list" aria-label={t("Pohon proses")}>{roots.map(r=>{
        const all=children(r.id);
        const visible=matches(r) ? all : all.filter(matches);
        if(!matches(r) && !visible.length) return null;
        return <div key={r.id}>{node(r,0)}{visible.map(c=>node(c,1))}</div>;
      })}</div>
      {query && !rows.some(matches) && <p className="meta">{t("Proses tidak ditemukan.")}</p>}
      {!readOnly && <div className="param-tools"><button data-field="addProcedure" className="secondary" type="button" onClick={()=>add()}>{t("Tambah prosedur")}</button>
        {!rows.length && <button type="button" className="secondary" onClick={()=>{
          replace?.(processes.map(([id])=>({id,values:{}})));choose(processes[0][0]);
        }}>{t("Gunakan 27 proses lini MES")}</button>}</div>}
    </div><div className="param-detail form-reveal" key={row?.id ?? "overview"}>
      {!row ? (roots.length ? procedureTable(roots,t("Prosedur dalam process plan")) : <p className="tech-empty">{t("Tambahkan prosedur atau gunakan alur 27 proses dari diagram lini MES.")}</p>) : <>
        <button type="button" className="text-action" onClick={()=>choose("")}>{t("Semua prosedur")}</button>
        <p className="tech-path">{[profile.owner,profile.name,parent && procedureName(parent),procedureName(row)].filter(Boolean).join(" / ")}</p>
        {plan && openedFor===row.id ? <>{!rowReadOnly && row.functionRef && <div className="param-tools"><span className="meta">{t("Terikat ke revisi {revision}",{revision:row.functionRef.revision})}</span>
          <button type="button" className="secondary" onClick={()=>setRow({...row,functionRef:undefined,functionPlan:{...structuredClone(plan),id:crypto.randomUUID()}})}>{t("Salin untuk diedit")}</button></div>}
          <FunctionPlanEditor key={plan.id} plan={plan} readOnly={rowReadOnly || !!row.functionRef} sources={rowReadOnly ? [] : [...sources.values()]}
          planFocus={planFocus?.row===row.id ? planFocus : undefined} errorId={errorId}
          update={functionPlan=>{if(!rowReadOnly)setRow({...row,functionPlan});}} back={()=>choose(row.id)}/></> : rowReadOnly ? <>
          <h3>{procedureName(row)}</h3>
          {children(row.id).length>0 && procedureTable(children(row.id),t("Subproses · {name}",{name:procedureName(row)}))}
          <dl className="details">{Object.entries({
            "TF Code":procedureCode(row), "Flow Control":v.control ? describeControl(v.control,t) : "",
            "Urutan":flowOrder(row),"Function software":v.software, "Tujuan kembali":returnStep ? procedureName(returnStep) : "",
            "Wajib untuk selesai":v.required==="yes"?t("Ya"):v.required==="no"?t("Tidak"):"",
          }).map(([label,value])=><div key={label}><dt>{t(label)}</dt><dd>{label==="Flow Control" && unsupportedControl ? <span className="status status-warning">{value}</span> : (value || "—")}</dd></div>)}</dl>
          {unsupportedControl && <p id={controlWarnId} className="alert" role="alert">{t("Flow Control {code} dari data lama tidak didukung MES. Langkah ini bersifat hanya baca.",{code:v.control})}</p>}
          {parent && <details className="tech-details"><summary>{t("Meter dan komunikasi")}</summary><dl className="details">
            {childFields.map(f=><div key={f.key}><dt>{t(f.label)}</dt><dd>{v[f.key] || "—"}</dd></div>)}
            {[["rs485","RS485"],["optical","Optical communication"],["far","Optical (far)"]].map(([key,label])=><div key={key}><dt>{label}</dt><dd>{v[key]==="yes"?t("Ya"):v[key]==="no"?t("Tidak"):"—"}{v[key+"Serial"] && " · "+v[key+"Serial"]}</dd></div>)}
          </dl></details>}
          {plan ? <button type="button" className="secondary" onClick={()=>choose(row.id,true)}>{t("Buka Function Plan")}</button> : <p className="meta">{t(row.functionRef ? "Revisi Function Plan belum tersedia di browser ini." : "Proses ini tidak memiliki Function Plan.")}</p>}
        </> : <>
          <div className="panel-heading"><h3>{procedureName(row)}</h3>{!parent && <button type="button" className="secondary" onClick={()=>add(row.id)}>{t("Tambah subproses")}</button>}</div>
          {children(row.id).length>0 && procedureTable(children(row.id),t("Subproses · {name}",{name:procedureName(row)}))}
          <div className="param-fields"><label htmlFor={fieldId+"-control"}>{t("Flow Control")}<select id={fieldId+"-control"} data-field="control" value={v.control||""} aria-invalid={unsupportedControl||undefined} aria-describedby={unsupportedControl?controlWarnId:undefined} onChange={e=>update("control",e.target.value)}>
            <option value="">{t("Belum ditetapkan")}</option>
            {unsupportedControl && <option value={v.control} disabled>{describeControl(v.control,t)}</option>}
            {Object.entries(controlLabels).map(([code,label])=><option value={code} key={code}>{code} · {t(label)}</option>)}</select></label>
            <label htmlFor={fieldId+"-order"}>{t("Working procedure order")}<input id={fieldId+"-order"} type="number" min="0" step="1" data-field="order" value={flowOrder(row)} onChange={e=>update("order",e.target.value)}/></label></div>
          {unsupportedControl && <p id={controlWarnId} className="alert" role="alert">{t("Flow Control {code} dari data lama tidak didukung MES. Pilih Control 0, 1, atau 2.",{code:v.control})}</p>}
          <Fields fields={[{key:"tfName",label:"Process Name"},{key:"tfCode",label:"TF Code"},{key:"price",label:"Working procedure price",type:"number",min:0,step:"any"},
            {key:"paid",label:"Whether counts price",options:["Ya","Tidak"]}]} values={{...v,tfName:v.tfName ?? (procedureName(row)==="Proses baru"?"":procedureName(row)),tfCode:procedureCode(row)}} update={update}/>
          <div className="tech-function"><h4>{t("Function Plan")}</h4>
            <Fields fields={[{key:"software",label:"Function software"}]} values={v} update={update}/>
            {choices.length>0 && <label className="link-plan">{t("Ikat Function Plan tersimpan")}<select value={row.functionRef ? token(row.functionRef) : ""} onChange={e=>{
              const next=choices.find(c=>token(c.ref)===e.target.value);
              if(row.functionPlan && !window.confirm(t("Ganti Function Plan pada draf ini dengan revisi yang dipilih?"))) return;
              setRow({...row,functionPlan:undefined,functionRef:next?.ref});
            }}><option value="">{t(row.functionPlan ? "Plan milik proses ini" : "Tanpa ikatan")}</option>{choices.map(c=><option key={token(c.ref)} value={token(c.ref)}>{c.label}</option>)}</select></label>}
            <button type="button" className="secondary" data-field="functionPlan" onClick={openPlan}>{t(plan ? "Buka Function Plan" : "Tambah Function Plan")}</button></div>
          {parent && <details className="tech-details"><summary>{t("Meter dan komunikasi")}</summary>
            <Fields fields={childFields} values={v} update={update}/>
            {[["rs485","RS485"],["optical","Optical communication"],["far","Optical (far)"]].map(([key,label])=><div key={key} className="comm-row">
              <label className="param-check"><input type="checkbox" checked={v[key]==="yes"} onChange={e=>update(key,e.target.checked?"yes":"no")}/>{label}</label>
              <label>Serial · {label}<input value={v[key+"Serial"]||""} placeholder="1200,E,7,1" onChange={e=>update(key+"Serial",e.target.value)}/></label></div>)}</details>}
          <details className="tech-details"><summary>{t("Aturan tambahan MES & ikatan station")}</summary><div className="param-fields">
            <label>{t("Wajib untuk selesai")}<select data-field="required" value={v.required||""} disabled={!isSupportedControl(v.control) || v.control==="0"} onChange={e=>update("required",e.target.value)}>
              <option value="">{t("Belum ditetapkan")}</option><option value="yes">{t("Ya")}</option><option value="no">{t("Tidak")}</option></select></label>
            <label>{t("Tujuan kembali")}<select data-field="returnTo" value={v.returnTo||""} onChange={e=>update("returnTo",e.target.value)}><option value="">{t("Tanpa tujuan kembali")}</option>
              {sequence.slice(0,sequence.findIndex(r=>r.id===row.id)).map(r=><option key={r.id} value={r.id}>{procedureCode(r)} · {procedureName(r)}</option>)}</select></label>
            {binding("station","stationRef")}{binding("resep","recipeRef")}</div></details>
        </>}
      </>}
    </div></div>
  </section>;
}

