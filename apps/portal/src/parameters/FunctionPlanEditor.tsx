import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import { useId, useLayoutEffect, useMemo, useRef, useState,type ReactNode,type RefObject } from "react";
import { copyFunctionPlanToDraft, crossProtocolSourceProtocol, executionWays, planCrossProtocolWarning, sortPlanCommands, updatePlanProtocol, type PlanCopySourceMeta } from "./commandSequence";
import { findPlanProjectByCode, matchPlanProject, planProjectEntries, planProjectOptions } from "./planProjectCatalog";
import { protocolCatalog, protocolCode, protocolLabel } from "./protocolCatalog";
import {
  canMoveCommandRow,
  moveCommandRow,
  moveListRow,
  validateCommandRowInline,
  validateFrameRowInline,
  validatePointRowInline,
  type RowValidationSummary,
} from "./stationSchemas";
import { frameLimits,grids,planText,pointOptions,type FunctionPlan,type GridKey,type PlanCopyProvenance,type PlanField } from "./technics";
import "./parameters.css";

const numericCommandFields = new Set(["CMDGROUP","GROUPINDEX","Execution Order","Data Length","Wait Time","Register Length"]);
// MES issues v4 UUIDs for draft rows. Imported PIMS rows retain their source identifiers.
const generatedRowId=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function formatCopySource(prov: PlanCopyProvenance): string {
  const parts: string[] = [];
  if (prov.source_route_code) {
    parts.push(prov.source_route_revision != null ? `${prov.source_route_code} · R${prov.source_route_revision}` : prov.source_route_code);
  }
  if (prov.source_recipe_code) {
    parts.push(prov.source_recipe_revision != null ? `${prov.source_recipe_code} · R${prov.source_recipe_revision}` : prov.source_recipe_code);
  }
  if (prov.source_plan_name) parts.push(prov.source_plan_name);
  else if (prov.source_label && !parts.length) parts.push(prov.source_label);
  else if (prov.source_plan_id && !parts.length) parts.push(prov.source_plan_id);
  const proto = prov.source_protocol ? ` (${prov.source_protocol})` : "";
  return (parts.join(" / ") || prov.source_label || prov.source_plan_id || "—") + proto;
}

type Tab = "detail" | GridKey;
export type PlanSource={key?:string;label:string;plan:FunctionPlan;meta?:PlanCopySourceMeta};
const tabs: Tab[] = ["detail","commands","points","frames"];
export function FunctionPlanEditor({plan,update,back,sources,sourceStatus,readOnly,planFocus,errorId,backLabel,backDisabled,backRef,backAutoFocus}: {
  readOnly:boolean; plan:FunctionPlan; update:(p:FunctionPlan)=>void; back:()=>void; sources:PlanSource[];sourceStatus?:ReactNode;
  planFocus?:PlanField; errorId?:string; backLabel?:string; backDisabled?:boolean; backRef?:RefObject<HTMLButtonElement|null>; backAutoFocus?:boolean;
}) {
  const {t,number,language}=useI18n();
  const projectOptions=useMemo(()=>planProjectOptions(language),[language]);
  const projectEntries=useMemo(()=>planProjectEntries(language),[language]);
  const fieldId=useId();
  const [tab,setTab]=useState<Tab>("detail");
  const [selectedIdx,setSelectedIdx]=useState<number|null>(null);
  const [origin,setOrigin]=useState("");
  const [previewOpen,setPreviewOpen]=useState(false);
  const [reorderStatus,setReorderStatus]=useState("");
  const selectedSource=sources.find(s=>(s.key??s.plan.id)===origin);
  const focused=useRef<PlanField>(undefined);
  const addRowRef=useRef<HTMLButtonElement>(null);
  const rowButtonRefs=useRef<Map<number,HTMLButtonElement>>(new Map());
  const moveUpRef=useRef<HTMLButtonElement>(null);
  const moveDownRef=useRef<HTMLButtonElement>(null);
  const pendingRemoveFocus=useRef<{tab:Tab;nextIdx:number;prevLen:number}|null>(null);
  const pendingMoveFocus=useRef<{tab:Tab;delta:-1|1;targetRowIdx:number;prevPlan:FunctionPlan}|null>(null);
  useLayoutEffect(()=>{
    if(!planFocus || focused.current===planFocus) return;
    const nextIndex=planFocus.index??null;
    if(tab!==planFocus.tab||selectedIdx!==nextIndex) {
      setTab(planFocus.tab);setSelectedIdx(nextIndex);
      return;
    }
    document.getElementById(fieldId+"-"+planFocus.field.replace(/\W+/g,"_"))?.focus();
    focused.current=planFocus;
  },[planFocus,tab,selectedIdx,fieldId]);
  const grid = tab==="detail" ? undefined : grids[tab];
  const rows = tab==="detail" ? [] : plan[tab];
  const rowValidations = useMemo<RowValidationSummary[]>(()=>{
    if (tab==="commands") return rows.map((r,i)=>validateCommandRowInline(r,rows,i,plan.protocol));
    if (tab==="points") return rows.map((r,i)=>validatePointRowInline(r,rows,i));
    if (tab==="frames") return rows.map((r,i)=>validateFrameRowInline(r,rows,i));
    return [];
  },[tab,rows,plan.protocol]);
  const selectedValidation = selectedIdx!==null ? rowValidations[selectedIdx] : undefined;
  const row = selectedIdx!==null ? rows[selectedIdx] : undefined;
  function fieldInlineIssue(field:string){
    const blocking=selectedValidation?.blocking.find(issue=>issue.field===field);
    const advisory=selectedValidation?.advisories.find(issue=>issue.field===field);
    return {blocking,advisory};
  }
  function hasEnteredContent(field:string){
    if(!row)return false;
    if(field==="source_row_id")return true;
    const raw=tab==="commands"?commandValue(row.values,field):row.values[field];
    return typeof raw==="string"&&raw.trim()!=="";
  }
  function inputProps(field:string){
    const focusInvalid=planFocus?.tab===tab&&planFocus.field===field&&(planFocus.index??null)===selectedIdx;
    const {blocking,advisory}=fieldInlineIssue(field);
    const showInlineInvalid=Boolean(blocking)&&(focusInvalid||hasEnteredContent(field)||field==="Error Upper");
    const fieldHintId=fieldId+"-"+field.replace(/\W+/g,"_")+"-inline";
    const describedBy=focusInvalid
      ? errorId
      : (showInlineInvalid||advisory) ? fieldHintId : undefined;
    return {
      id:fieldId+"-"+field.replace(/\W+/g,"_"),
      "aria-invalid":readOnly?undefined:(focusInvalid||showInlineInvalid),
      "aria-describedby":describedBy,
      inlineHintId:fieldHintId,
      inlineBlocking:blocking,
      inlineAdvisory:advisory,
    };
  }
  useLayoutEffect(()=>{
    const pending=pendingRemoveFocus.current;
    if(!pending||pending.tab!==tab||rows.length>=pending.prevLen)return;
    pendingRemoveFocus.current=null;
    const target=(pending.nextIdx>=0?rowButtonRefs.current.get(pending.nextIdx):undefined)??addRowRef.current;
    target?.focus({preventScroll:true});
  },[rows.length,tab]);
  useLayoutEffect(()=>{
    const pending=pendingMoveFocus.current;
    if(!pending)return;
    if(pending.tab!==tab||readOnly){pendingMoveFocus.current=null;return;}
    if(plan===pending.prevPlan)return;
    pendingMoveFocus.current=null;
    const originBtn=pending.delta===-1?moveUpRef.current:moveDownRef.current;
    const oppositeBtn=pending.delta===-1?moveDownRef.current:moveUpRef.current;
    const target=
      (originBtn&&!originBtn.disabled?originBtn:null)??
      (oppositeBtn&&!oppositeBtn.disabled?oppositeBtn:null)??
      rowButtonRefs.current.get(pending.targetRowIdx);
    if(target&&document.activeElement!==target)target.focus({preventScroll:true});
  },[plan,tab,selectedIdx,readOnly]);
  const orderedCommands = tab==="commands" ? sortPlanCommands(rows) : [];
  const rowIdCounts = useMemo(()=>{
    const counts=new Map<string,number>();
    for(const r of rows){const key=r.id||"";counts.set(key,(counts.get(key)??0)+1);}
    return counts;
  },[rows]);
  const rowSourceId = row ? (tab==="commands" && Object.hasOwn(row.values,"ID") ? row.values.ID : row.id) : "";
  const correctingRowId=planFocus?.field==="source_row_id"&&planFocus.tab===tab&&planFocus.index===selectedIdx;
  const title=(key:Tab)=>key==="detail" ? "Plan Detail" : grids[key].title;
  function changeTab(key:Tab) {pendingMoveFocus.current=null;setTab(key);setSelectedIdx(null);setPreviewOpen(false);setReorderStatus("");}
  function reorderCommand(orderedIdx:number,delta:-1|1){
    if(readOnly)return;
    const moved=moveCommandRow(rows,orderedIdx,delta);
    if(!moved.changed)return;
    pendingMoveFocus.current={tab,delta,targetRowIdx:moved.movedOriginalIndex,prevPlan:plan};
    update({...plan,commands:moved.lines});
    setReorderStatus(t("Baris dipindahkan ke urutan {pos} dari {total}. Klik Simpan Function Plan agar perubahan urutan tersimpan.",{pos:number(moved.newPosition),total:number(rows.length)}));
  }
  function reorderOther(index:number,delta:-1|1){
    if(readOnly||tab==="detail"||tab==="commands")return;
    const moved=moveListRow(rows,index,delta);
    if(!moved.changed)return;
    const nextSelected=selectedIdx===index?moved.newIndex:selectedIdx===moved.newIndex?index:selectedIdx;
    pendingMoveFocus.current={tab,delta,targetRowIdx:nextSelected??moved.newIndex,prevPlan:plan};
    update({...plan,[tab]:moved.lines});
    if(selectedIdx===index)setSelectedIdx(moved.newIndex);
    else if(selectedIdx===moved.newIndex)setSelectedIdx(index);
    setReorderStatus(t("Baris dipindahkan ke urutan {pos} dari {total}. Klik Simpan Function Plan agar perubahan urutan tersimpan.",{pos:number(moved.newIndex+1),total:number(rows.length)}));
  }
  function cellValue(raw:string | undefined, field?:string) {
    if (raw===undefined || raw==="") return "—";
    const options = tab==="points" && field ? pointOptions[field] : undefined;
    return options && (raw==="0" || raw==="1") ? `${raw} · ${t(options[Number(raw)])}` : raw;
  }
  function commandValue(values:Record<string,string>, field:string) {
    return field === "Execution Order" ? (values.GROUPINDEX || values[field]) : values[field];
  }
  function controlAttrs(p:ReturnType<typeof inputProps>){
    return {id:p.id,"aria-invalid":p["aria-invalid"],"aria-describedby":p["aria-describedby"]};
  }
  const invalidRowCount=rowValidations.filter(v=>!v.valid).length;
  return <div className="fun-editor">
    <div className="panel-heading"><h3>{plan.name || t("Function Plan baru")}</h3><button ref={backRef} autoFocus={backAutoFocus} className="secondary" type="button" disabled={backDisabled} onClick={back}>{t(backLabel ?? "Kembali ke proses")}</button></div>
    <p role="status" className="sr-only">{reorderStatus}</p>
    <details className="tech-details fp-schema-guide">
      <summary>{t("Acuan struktur arsip PIMS (bukan penentu skema dari label proses)")}</summary>
      <p className="fp-preview-note">{t("Dalam arsip PIMS, plugin dan daftar yang dibaca ditentukan oleh konfigurasi/FUNID langkah, bukan dari kode atau label proses. Parameter List, Row Parameter List (plan.points), dan Model Test disimpan pada Function Plan, terpisah dari item uji evaluator MES maupun konfigurasi Power Check per WO.")}</p>
      <ul className="fp-schema-list">
        <li>{t("FCT (arsip HXE118-KP vs HXE310): HXE118-KP memakai FunctionTest + IEC dengan 25 perintah pada PRO_FUNPLANMX (BatchCommu), sedangkan HXE310 FCT 130010 memakai ModelTestSetting (ModelTestV1). Satu proses FCT dapat memiliki konfigurasi berbeda.")}</li>
        <li>{t("Error Check (arsip HXE310 400010 / Err cek): memakai powerchecksoftware dengan daftar per WO pada PP_POWER_CHECK_ITEM (urut RUNINDEX), terpisah dari PRO_FUNPLANMX dan dari item evaluator resep master.")}</li>
        <li>{t("Calibration (arsip HXE310 vs template HXE300CTPT): HXE310 240040 menampilkan FunctionTest, sedangkan template lain HXE300CTPT memakai BenchTest (calCommonTest · FUNID 14) dengan PRO_FUNPLANITEM + PRO_FUNPLANMX. Detail layar BenchTest dan kalibrasi fisik tetap terbuka.")}</li>
      </ul>
    </details>
    <div className="plan-tabs" role="group" aria-label={t("Bagian Function Plan")}>{tabs.map(key=><button key={key} type="button"
      aria-pressed={tab===key} onClick={()=>changeTab(key)}>{t(title(key))}</button>)}</div>
    {tab==="detail" && <><div className="param-fields">
      <label htmlFor={inputProps("name").id}>{t("Function plan name")}<input {...controlAttrs(inputProps("name"))} readOnly={readOnly} data-field="funName" required maxLength={200} value={plan.name} onChange={e=>update({...plan,name:e.target.value})}/></label>
      <label htmlFor={inputProps("english").id}>{t("Function plan name (English)")}<input {...controlAttrs(inputProps("english"))} readOnly={readOnly} required maxLength={200} value={planText(plan.english)} onChange={e=>update({...plan,english:e.target.value})}/></label>
      <label htmlFor={inputProps("protocol").id}>{t("Command Type")}<select {...controlAttrs(inputProps("protocol"))} required disabled={readOnly} value={protocolCode(plan.protocol) ?? plan.protocol} onChange={e=>update(updatePlanProtocol(plan,e.target.value))}>
        <option value="">—</option>
        {plan.protocol && !protocolCode(plan.protocol) && <option disabled value={plan.protocol}>{plan.protocol}</option>}
        {protocolCatalog.map(p=><option key={p.code} value={p.code}>{p.code} · {protocolLabel(p,language)}</option>)}
      </select></label>
    </div>{(() => {
      const provenance = plan.copy_provenance ?? planCrossProtocolWarning(plan);
      if (!provenance) return null;
      const activeCross = planCrossProtocolWarning(plan);
      const targetProto = protocolCode(plan.protocol) ?? (plan.protocol.trim() || provenance.target_protocol || "—");
      const sourceProto = crossProtocolSourceProtocol(activeCross ?? provenance, plan.protocol) || "—";
      return <div className="fp-copy-meta fp-copy-provenance">
        <p className="fp-preview-note"><strong>{t("Tinjauan draf salinan")}</strong> · {t("Sumber salinan: {source}. Tidak ada sinkronisasi otomatis dengan sumber.",{source:formatCopySource(provenance)})}</p>
        {activeCross && <p className="fp-copy-warning" role="alert">{t("Peringatan lintas protokol ({source} → {target}): salinan ini hanya untuk tinjauan draf dan tidak mengklaim kompatibilitas protokol. Rilis rute diblokir selama ketidakcocokan protokol belum diselesaikan.",{
          source:sourceProto,
          target:targetProto,
        })}</p>}
      </div>;
    })()}{!readOnly&&sourceStatus}{!readOnly && sources.length>0 && <div className="param-picker"><label htmlFor={fieldId+"-copy-source"}>{t("Salin isi Function Plan")}<select id={fieldId+"-copy-source"} value={selectedSource?origin:""} onChange={e=>setOrigin(e.target.value)}>
      <option value="">{t("Pilih plan asal")}</option>{sources.map(s=><option key={s.key??s.plan.id} value={s.key??s.plan.id}>{s.label}</option>)}</select></label>
      <button type="button" className="secondary" disabled={!selectedSource} onClick={()=>{
        if(readOnly)return;
        const source=selectedSource?.plan;
        if(!source || !window.confirm(t("Ganti parameter draf ini dengan salinan dari plan yang dipilih?"))) return;
        update(copyFunctionPlanToDraft(plan,source,{...selectedSource.meta,label:selectedSource.label}));setOrigin("");
      }}>{t("Salin ke draf")}</button></div>}
    {!readOnly && selectedSource && (() => {
      const directSourceProto = protocolCode(selectedSource.plan.protocol) ?? selectedSource.plan.protocol.trim();
      const upstreamCross = planCrossProtocolWarning(selectedSource.plan);
      const targetProto = protocolCode(plan.protocol) ?? plan.protocol.trim();
      const inheritedProto = upstreamCross ? (crossProtocolSourceProtocol(upstreamCross, selectedSource.plan.protocol) || directSourceProto) : directSourceProto;
      const sourceProto = (inheritedProto && (!targetProto || inheritedProto !== targetProto)) ? inheritedProto : directSourceProto;
      const mismatch = Boolean(
        (sourceProto && targetProto && sourceProto !== targetProto) ||
        (directSourceProto && targetProto && directSourceProto !== targetProto) ||
        (upstreamCross?.cross_protocol && (!targetProto || inheritedProto !== targetProto)),
      );
      return <div className="fp-copy-meta">
        <p className="meta">{t("Sumber salinan memuat {commands} perintah, {points} titik uji, dan {frames} frame. Menyalin hanya memperbarui draf lokal sampai Simpan diklik; nama dan Command Type tujuan tetap dipertahankan.",{
          commands:number(selectedSource.plan.commands.length),
          points:number(selectedSource.plan.points.length),
          frames:number(selectedSource.plan.frames.length),
        })}</p>
        {mismatch && <p className="fp-copy-warning" role="status">{t("Peringatan lintas protokol: plan asal memakai {source} sedangkan tujuan memakai {target}. Salinan hanya untuk tinjauan draf, tidak mengklaim kompatibilitas protokol, dan memblokir rilis rute sampai ditinjau.",{
          source:sourceProto || "—",
          target:targetProto || "—",
        })}</p>}
      </div>;
    })()}</>}
    {tab!=="detail" && grid && <><div className="panel-heading grid-heading"><span>{t("Jumlah baris: {qty}",{qty:number(rows.length)})}{rows.length>0&&!readOnly&&<>{" · "}<span className="fp-row-badge" data-invalid={invalidRowCount>0?"true":undefined}>{invalidRowCount>0?t("{count} perlu diperbaiki",{count:number(invalidRowCount)}):t("Valid")}</span></>}</span>
      {!readOnly && <button ref={addRowRef} type="button" className="secondary" onClick={()=>{
        if(readOnly)return;
        const entry={id:crypto.randomUUID(),values:{}};
        update({...plan,[tab]:[...rows,entry]});setSelectedIdx(rows.length);
      }}>{t("Tambah {item}",{item:t(grid.singular)})}</button>}</div>
      {tab==="commands" && rows.length>0 && <p className="meta">{t("Urutan mengikuti posisi numerik MES (nomor asal PIMS termasuk 0, ID berulang, dan nol di depan dipertahankan; satuan Wait Time mentah tidak diasumsikan).")}</p>}
      {rows.length>0 ? <Grid technical caption={grid.title} headers={[
        ...(tab==="commands"?["Urutan MES","ID baris asal"]:[]),"Baris",...(tab==="frames"?["ID","Funplan ID"]:[]),...grid.fields.map(f=>f.label)
      ]}>
        {tab==="commands"
          ? orderedCommands.map(({line:r,originalIndex,position,sourceId})=>{
              const valid=rowValidations[originalIndex]?.valid??true;
              return <tr key={`cmd-${originalIndex}`}>
                <th scope="row">{number(position)}</th>
                <td><code>{sourceId || "—"}</code></td>
                <td><span className="fp-row-cell">
                  <button ref={el=>{if(el)rowButtonRefs.current.set(originalIndex,el);else rowButtonRefs.current.delete(originalIndex);}} type="button" className="text-action" aria-pressed={originalIndex===selectedIdx} onClick={()=>setSelectedIdx(originalIndex)}>{t(readOnly ? "Lihat {row}" : "Ubah {row}",{row:number(position)})}</button>
                  {!readOnly && !valid && <span className="fp-row-badge" data-invalid="true" title={t("Status validasi baris")}>!</span>}
                </span></td>
                {grid.fields.map(f=>{const value=commandValue(r.values,f.key);return <td key={f.key}>{f.key==="Write Data"&&value?<code>{value}</code>:cellValue(value)}</td>})}
              </tr>;
            })
          : rows.map((r,i)=>{
              const valid=rowValidations[i]?.valid??true;
              const stableKey=r.id&&rowIdCounts.get(r.id)===1?`${tab}-id-${r.id}`:`${tab}-${i}`;
              return <tr key={stableKey}><td><span className="fp-row-cell">
                <button ref={el=>{if(el)rowButtonRefs.current.set(i,el);else rowButtonRefs.current.delete(i);}} type="button" className="text-action" aria-pressed={i===selectedIdx} onClick={()=>setSelectedIdx(i)}>{t(readOnly ? "Lihat {row}" : "Ubah {row}",{row:number(i+1)})}</button>
                {!readOnly && !valid && <span className="fp-row-badge" data-invalid="true" title={t("Status validasi baris")}>!</span>}
              </span></td>
                {tab==="frames" && <><td>{r.id}</td><td>{plan.id}</td></>}{grid.fields.map(f=><td key={f.key}>{cellValue(r.values[f.key], f.key)}</td>)}</tr>;
            })}
      </Grid>
        : <p className="tech-empty">{t("Belum ada {item} di Function Plan ini.",{item:t(grid.singular)})}</p>}
      {row && selectedIdx!==null && <>
        {!readOnly && selectedValidation && <p className="fp-row-status" data-invalid={selectedValidation.valid?undefined:"true"} role="status">
          {selectedValidation.valid
            ? t("Baris ini valid untuk disimpan.")
            : t("Validasi baris: {detail}",{detail:selectedValidation.blocking.map(issue=>t(issue.messageKey,issue.params)).join(" ")})}
        </p>}
        <div className="param-fields">
        {(!generatedRowId.test(rowSourceId)||correctingRowId)&&(()=>{
          const control=inputProps("source_row_id");
          return <div className="fp-input-field"><label htmlFor={fieldId+"-source_row_id"}>{t("ID baris asal")}
            <input {...controlAttrs(control)} readOnly={readOnly} autoComplete="off" spellCheck={false} value={rowSourceId}
              onChange={e=>update({...plan,[tab]:rows.map((r,i)=>{
                if(i!==selectedIdx)return r;
                if(tab==="commands"){
                  return {...r,values:{...r.values,ID:e.target.value}};
                }
                const values=Object.hasOwn(r.values,"ID")?{...r.values,ID:e.target.value}:r.values;
                return {...r,id:e.target.value,values};
              })})}/>
          </label>{!readOnly&&control.inlineBlocking&&<small id={control.inlineHintId} className="fp-field-error">{t(control.inlineBlocking.messageKey,control.inlineBlocking.params)}</small>}</div>;
        })()}
        {grid.fields.map(f=>{
        const control=inputProps(f.key);
        const options=tab==="points"?pointOptions[f.key]:undefined;
        const limit=tab==="frames"?frameLimits[f.key]:undefined;
        const currentValue=tab==="commands" ? commandValue(row.values,f.key) ?? "" : row.values[f.key] ?? "";
        const setField=(val:string)=>update({...plan,[tab]:rows.map((r,i)=>{
          if(i!==selectedIdx)return r;
          const values={...r.values,[f.key]:val};
          if(tab==="commands"&&f.key==="Execution Order"&&Object.hasOwn(r.values,"GROUPINDEX"))values.GROUPINDEX=val;
          return {...r,values};
        })});
        if(options){
          return <div key={f.key} className="form-select"><label htmlFor={control.id}>{t(f.label)}</label>
            <select {...controlAttrs(control)} className="themed-picker" required disabled={readOnly} value={currentValue} onChange={e=>setField(e.target.value)}>
              <option value="">{t("Pilih…")}</option>
              {currentValue&&currentValue!=="0"&&currentValue!=="1"&&<option disabled value={currentValue}>{currentValue}</option>}
              {options.map((label,code)=><option key={code} value={String(code)}>{code} · {t(label)}</option>)}
            </select>
            {!readOnly&&control.inlineBlocking&&<small id={control.inlineHintId} className="fp-field-error">{t(control.inlineBlocking.messageKey,control.inlineBlocking.params)}</small>}
          </div>;
        }
        if(tab==="commands" && f.key==="Execution Way") {
          const custom=currentValue && !(executionWays as readonly string[]).includes(currentValue);
          return <div key={f.key} className="form-select">
            <label htmlFor={control.id}>{t(f.label)}</label>
            <select {...controlAttrs(control)} className="themed-picker" disabled={readOnly} value={currentValue} onChange={e=>setField(e.target.value)}>
              <option value="">{t("Pilih…")}</option>
              {executionWays.map(mode=><option key={mode} value={mode}>{mode}</option>)}
              {custom && <option value={currentValue}>{currentValue}</option>}
            </select>
            {!readOnly&&control.inlineBlocking&&<small id={control.inlineHintId} className="fp-field-error">{t(control.inlineBlocking.messageKey,control.inlineBlocking.params)}</small>}
          </div>;
        }
        if(tab==="points" && f.key==="Project Name") {
          const listId=control.id+"-catalog-3800";
          const selectId=control.id+"-catalog-3800-select";
          const hintId=control.id+"-catalog-hint";
          const match=matchPlanProject(currentValue);
          const describedBy=[control["aria-describedby"],match.kind!=="empty"?hintId:undefined].filter(Boolean).join(" ")||undefined;
          const hint=match.kind==="unique"?t("Katalog 3800: {codes}",{codes:match.codes.join(", ")})
            :match.kind==="ambiguous"?t("Katalog 3800: {codes} (label duplikat; teks sumber dipertahankan).",{codes:match.codes.join(", ")})
            :match.kind==="custom"?t("Di luar katalog 3800; teks sumber dipertahankan."):"";
          const selectedCode=match.kind==="unique"?match.codes[0]:"";
          return <div key={f.key} className="fp-project-field"><label htmlFor={control.id}>{t(f.label)}
            <input {...controlAttrs(control)} aria-describedby={describedBy} list={readOnly?undefined:listId} readOnly={readOnly} autoComplete="off" value={currentValue} onChange={e=>setField(e.target.value)}/>
          </label>{!readOnly&&<datalist id={listId}>{projectOptions.map(opt=><option key={opt.value} value={opt.value} label={opt.codes.join(", ")}/>)}</datalist>}
          {!readOnly&&<div className="form-select fp-project-picker"><label htmlFor={selectId}>{t("Katalog 3800 ({count} kode)",{count:number(projectEntries.length)})}</label>
            <select id={selectId} className="themed-picker" aria-describedby={match.kind!=="empty"?hintId:undefined} value={selectedCode} onChange={e=>{
              const picked=findPlanProjectByCode(e.target.value);
              if(picked)setField(picked.local || picked.english || picked.code);
            }}>
              <option value="">{t("Pilih kode katalog 3800")}</option>
              {projectEntries.map(entry=><option key={entry.code} value={entry.code}>{entry.optionLabel}</option>)}
            </select></div>}
          {hint&&<small id={hintId} className="meta">{hint}</small>}</div>;
        }
        return <div key={f.key} className="fp-input-field"><label htmlFor={control.id}>{t(f.label)}
          <input {...controlAttrs(control)} readOnly={readOnly} required={!!limit} maxLength={limit} value={currentValue}
            inputMode={tab==="commands" && numericCommandFields.has(f.key) ? "numeric" : undefined}
            autoComplete={tab==="commands" && f.key==="Write Data" ? "off" : undefined}
            spellCheck={tab==="commands" && f.key==="Write Data" ? false : undefined}
            onChange={e=>setField(e.target.value)}/>
        </label>{!readOnly&&control.inlineBlocking&&<small id={control.inlineHintId} className="fp-field-error">{t(control.inlineBlocking.messageKey,control.inlineBlocking.params)}</small>}{!readOnly&&!control.inlineBlocking&&control.inlineAdvisory&&<small id={control.inlineHintId} className="fp-field-advisory">{t(control.inlineAdvisory.messageKey,control.inlineAdvisory.params)}</small>}</div>;
      })}</div>{!readOnly && <div className="param-tools">
        {rows.length>1 && (() => {
          const posIdx=tab==="commands"?orderedCommands.findIndex(entry=>entry.originalIndex===selectedIdx):selectedIdx;
          const posNum=posIdx+1;
          const upCheck=tab==="commands"?canMoveCommandRow(rows,posIdx,-1):{allowed:posIdx>0,reason:posIdx>0?null:"boundary"};
          const downCheck=tab==="commands"?canMoveCommandRow(rows,posIdx,1):{allowed:posIdx>=0&&posIdx<rows.length-1,reason:posIdx>=0&&posIdx<rows.length-1?null:"boundary"};
          const crossGroupBlocked=tab==="commands"&&(upCheck.reason==="cross_group"||downCheck.reason==="cross_group");
          return <>
            <span className="fp-move-group">
              <button ref={moveUpRef} type="button" className="secondary" disabled={!upCheck.allowed} aria-label={t("Naikkan baris {row}",{row:number(posNum)})}
                onClick={()=>tab==="commands"?reorderCommand(posIdx,-1):reorderOther(selectedIdx,-1)}>{t("Naik")}</button>
              <button ref={moveDownRef} type="button" className="secondary" disabled={!downCheck.allowed} aria-label={t("Turunkan baris {row}",{row:number(posNum)})}
                onClick={()=>tab==="commands"?reorderCommand(posIdx,1):reorderOther(selectedIdx,1)}>{t("Turun")}</button>
            </span>
            {crossGroupBlocked&&<small className="meta">{t("Ubah CMDGROUP secara eksplisit untuk memindah baris antar grup.")}</small>}
            {(upCheck.reason==="explicit_order"||downCheck.reason==="explicit_order")&&<small className="meta">{t("Isi nomor urut yang berbeda agar perintah bisa dipindahkan satu posisi.")}</small>}
          </>;
        })()}
        <button type="button" className="secondary" onClick={()=>{
          if(readOnly)return;
          pendingRemoveFocus.current={tab,nextIdx:Math.min(selectedIdx,rows.length-2),prevLen:rows.length};
          update({...plan,[tab]:rows.filter((_,i)=>i!==selectedIdx)});setSelectedIdx(null);
        }}>{t("Keluarkan baris dari draf")}</button>
      </div>}</>}
      {tab==="commands" && (() => {
        const resolvedProtoCode = protocolCode(plan.protocol);
        const resolvedProtoEntry = resolvedProtoCode ? protocolCatalog.find(p => p.code === resolvedProtoCode) : undefined;
        const protocolDisplay = resolvedProtoEntry
          ? `${resolvedProtoEntry.code} · ${protocolLabel(resolvedProtoEntry, language)}`
          : (plan.protocol.trim() || "—");
        return <details className="tech-details fp-preview-panel" open={previewOpen} onToggle={e=>setPreviewOpen(e.currentTarget.open)}>
          <summary>{t("Pratinjau Parameter List (Data MES)")}</summary>
          {previewOpen && <><p className="fp-preview-note">{t("Command Type: {protocol} · {count} perintah terurut. Parser 22 label CMDID server PIMS (FunPlanMxParse) berstatus UNSUPPORTED: backend MES belum menyediakan endpoint parse HTTP. Pratinjau ini baca-saja dari data MES tersimpan tanpa mengubah nilai mentah atau mengirim POST.",{
            protocol:protocolDisplay,
            count:number(orderedCommands.length),
          })}</p>
          {orderedCommands.length>0
            ? <div className="tech-scroll" role="group" tabIndex={0} aria-label={t("Pratinjau Parameter List (Data MES)")}>
                <table className="tech-grid fp-preview-table">
                  <caption className="sr-only">{t("Pratinjau Parameter List (Data MES)")}</caption>
                  <thead><tr>
                    <th scope="col">{t("Urutan MES")}</th>
                    <th scope="col">{t("ID baris asal")}</th>
                    <th scope="col">{t("CMDGROUP")}</th>
                    <th scope="col">{t("Execution Order")}</th>
                    <th scope="col">{t("Command ID")}</th>
                    <th scope="col">{t("Execution Way")}</th>
                    <th scope="col">{t("Data Length")}</th>
                    <th scope="col">{t("Write Data")}</th>
                    <th scope="col">{t("Wait Time (mentah, satuan belum diverifikasi)")}</th>
                    <th scope="col">{t("Register")}</th>
                    <th scope="col">{t("Control ID")}</th>
                    <th scope="col">{t("Remark")}</th>
                  </tr></thead>
                  <tbody>{orderedCommands.map(({line:r,originalIndex,position,sourceId})=>{
                    const lenRaw=r.values["Data Length"]??"";
                    const writeRaw=r.values["Write Data"]??"";
                    const expectedLen=/^\d+$/.test(lenRaw.trim())?Number(lenRaw.trim()):null;
                    const lenMismatch=expectedLen!==null&&writeRaw!==""&&writeRaw.length!==expectedLen;
                    const regParts=[r.values["Register ID"],r.values["Register Length"],r.values["Register"]].filter(Boolean);
                    return <tr key={`preview-${originalIndex}`}>
                      <th scope="row">{number(position)}</th>
                      <td><code>{sourceId||"—"}</code></td>
                      <td>{cellValue(r.values.CMDGROUP)}</td>
                      <td>{cellValue(commandValue(r.values,"Execution Order"))}</td>
                      <td>{cellValue(r.values["Command ID"])}</td>
                      <td>{cellValue(r.values["Execution Way"])}</td>
                      <td>{lenMismatch
                        ? <span className="fp-len-mismatch">{t("{raw} ({actual} karakter mentah)",{raw:lenRaw,actual:number(writeRaw.length)})}</span>
                        : cellValue(lenRaw)}</td>
                      <td>{writeRaw?<code>{writeRaw}</code>:"—"}</td>
                      <td>{r.values["Wait Time"]?<code>{r.values["Wait Time"]}</code>:"—"}</td>
                      <td>{regParts.length>0?regParts.join(" / "):"—"}</td>
                      <td>{cellValue(r.values["Control ID"])}</td>
                      <td>{cellValue(r.values.Remark)}</td>
                    </tr>;
                  })}</tbody>
                </table>
              </div>
            : <p className="tech-empty">{t("Belum ada perintah untuk dipratinjau.")}</p>}</>}
        </details>;
      })()}
    </>}
  </div>;
}
