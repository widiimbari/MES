import {useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode} from "react";
import {useI18n} from "../i18n/Language";
import {Icon} from "../Icon";
import {LoadStatus, PendingButton} from "../Feedback";
import {FormSelect} from "../FormSelect";
import {ProductAttributes,attributeValues,canonicalChoiceOptions,choicePickerState,resolveFieldOptions,type ChoiceList,type ProductFamily} from "../components/ProductAttributes";
import {Grid} from "../components/table/Grid";
import {MODEL_NAME_MAX_UTF16,ModelTextInput} from "../components/ProductIdentityFields";
import {groups, singlePhaseSts, applies, display, payload, type SpecDraft, type SpecField} from "./meterRatings";
import {createOrderPath, newMeterUrl, meterBomUrl, meterPath, meterRouteEditorUrl, meterSpecUrl, profileName, savePlanning, usePlanningData, type MeterType} from "./planning";

const catalog="#"+meterPath;
const invalidSplnReference="SPLN D3.009-1:2020 hanya berlaku untuk meter prabayar STS satu fase dengan sambungan langsung";

function electricalSummary({ratings:r}:MeterType,{t}:ReturnType<typeof useI18n>) {
  if (!r) return t("Rating listrik belum tercatat");
  const voltage=[r.voltage_ln_v,r.voltage_ll_v].filter(v=>v!=null).join("/");
  return voltage+" V · "+r.base_current_a+"("+r.max_current_a+") A · "+r.frequency_hz+" Hz · "+t("Kelas {value}",{value:r.active_class??"—"});
}

export function MeterSpec({meter}:{meter:MeterType}) {
  const i18n=useI18n(),{t}=i18n;
  return <dl className="details"><div><dt>{t("Model meter")}</dt><dd>{meter.model}</dd></div>
    <div><dt>{t("Spesifikasi tipe {type}",{type:meter.code})}</dt><dd>{t("{value} fase",{value:meter.phases})} · {profileName(meter.profile)}{meter.specification && " · "+meter.specification}</dd></div>
    <div><dt>{t("Rating pelat nama")}</dt><dd>{electricalSummary(meter,i18n)}</dd></div>
    {meter.ratings?.sgc && <div><dt>{t("Supply Group Code")}</dt><dd>{meter.ratings.sgc}</dd></div>}</dl>;
}

type ModelFormProps={
  onSaved?:(code:string)=>void;
  initial?:MeterType;
  persist?:(meter:MeterType,extra:Record<string,string|number>)=>Promise<void>;
  family?:ProductFamily;
  choiceLists?:readonly ChoiceList[];
  identityFields?:ReactNode;
  requiredIdentity?:string[];
  backHref?:string;
};
export function ModelForm({onSaved,initial,persist,family,choiceLists=[],identityFields,requiredIdentity=[],backHref=catalog}:ModelFormProps) {
  const {t,number}=useI18n();
  const id=useId();
  const [model,setModel]=useState(initial?.model??"");
  const [simulatorCode]=useState(()=>persist?"":"MDL_"+crypto.randomUUID().replaceAll("-","").toUpperCase());
  const definition=(key:string)=>family?.fields.find(field=>field.key===key);
  const enabled=(key:string,value:string)=>!family||!!definition(key)?.options?.includes(value);
  const [phase,setPhase]=useState(initial&&enabled("phases",String(initial.phases))?String(initial.phases):"");
  const [profile,setProfile]=useState<MeterType["profile"]|"">(initial&&enabled("serial_family",initial.profile)?initial.profile:"");
  const [draft,setDraft]=useState<SpecDraft>(()=>Object.fromEntries(Object.entries(initial?.ratings??{}).filter(([k,v])=>{
    if(v==null)return false;
    const def=definition(k);
    return !def?.allowed||enabled(k,String(v));
  }).map(([k,v])=>[k,String(v)])));
  // Only clear fields filled by the template during this edit.
  const templateFields=useRef(new Set<keyof SpecDraft>());
  const standardRef=useRef<HTMLInputElement>(null);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const pending=useRef(false);
  const extraFields=family?.fields.filter(field=>!field.core)??[];
  const requiredExtra=extraFields.filter(field=>field.required);
  const exactKeys=new Set(family?.fields.filter(f=>resolveFieldOptions(f,choiceLists).dropdown).map(f=>f.key)??[]);
  const [extraComplete,setExtraComplete]=useState(()=>requiredExtra.filter(field=>{
    const value=(initial?.ratings as Record<string,unknown>|undefined)?.[field.key];
    const isChoice=Boolean(field.choice_list_id||field.kind==="choice");
    return value!=null&&(isChoice?String(value)!=="":String(value).trim()!=="");
  }).length);
  const visibleGroups=groups.filter(group=>group.fields[0].key!=="sgc" || profile==="STS").map(group=>({...group,
    fields:(group.fields as readonly SpecField[]).map(field=>{
      const master=definition(field.key);
      return master?{...field,label:master.label,required:master.required,choices:field.choices?.filter(([id])=>master.options?.includes(id))}:field;
    })}));
  const requiredRatings=visibleGroups.flatMap<SpecField>(group=>group.fields).filter(field=>field.required && applies(field,draft.wiring,profile));
  const completed=extraComplete+[model,phase,profile,...requiredIdentity].filter(value=>value.trim()).length+requiredRatings.filter(field=>{const value=draft[field.key]??"";return exactKeys.has(field.key)?value!=="":value.trim()!=="";}).length;
  const total=3+requiredRatings.length+requiredExtra.length+requiredIdentity.length;
  function referenceError(nextPhase:string,nextProfile:MeterType["profile"]|"",nextDraft:SpecDraft){
    const reference=nextDraft.standard?.replace(/\s/g,"").toLocaleLowerCase();
    return reference==="splnd3.009-1:2020" && (nextPhase!=="1" || nextProfile!=="STS" || nextDraft.connection!=="DIRECT")
      ? invalidSplnReference : "";
  }
  useLayoutEffect(()=>{
    if(error===invalidSplnReference)standardRef.current?.focus();
  },[error]);
  function changeScope(nextPhase:string,nextProfile:MeterType["profile"]|"") {
    const next={...draft};
    if(nextPhase!=="1"||nextProfile!=="STS"){
      for(const key of templateFields.current)delete next[key];
      templateFields.current.clear();
    }
    if (phase!==nextPhase) {
      next.wiring=nextPhase==="1"&&enabled("wiring","1P2W")?"1P2W":"";
      delete next.voltage_ln_v;delete next.voltage_ll_v;
    }
    setDraft(next);
    setPhase(nextPhase);setProfile(nextProfile);
    const nextError=referenceError(nextPhase,nextProfile,next);
    if(nextError)setError(nextError); else if(error===invalidSplnReference)setError("");
  }
  function changeField(key:keyof SpecDraft,value:string) {
    templateFields.current.delete(key);
    const next={...draft,[key]:value};
    if (key==="wiring" && value!=="3P4W" && value!=="1P2W") delete next.voltage_ln_v;
    if (key==="wiring" && value!=="3P4W" && value!=="3P3W") delete next.voltage_ll_v;
    const nextError=referenceError(phase,profile,next);
    if(nextError)setError(nextError); else if(error===invalidSplnReference)setError("");
    setDraft(next);
  }
  function fillFromTemplate(){
    const next={...draft};
    for(const key of Object.keys(singlePhaseSts) as (keyof SpecDraft)[]) {
      const value=singlePhaseSts[key];
      const def=definition(key);
      const resolved=def?resolveFieldOptions(def,choiceLists):null;
      const allowedChoice=!resolved?.dropdown||(!!value&&canonicalChoiceOptions(resolved.options).includes(value));
      if (!next[key]&&value&&(!def?.allowed||enabled(key,value))&&allowedChoice) {
        next[key]=value;
        templateFields.current.add(key);
      }
    }
    setDraft(next);
    if(error===invalidSplnReference)setError("");
  }
  function input(field:SpecField) {
    if (!applies(field,draft.wiring,profile)) return null;
    const value=draft[field.key]||"";
    const invalidReference=field.key==="standard"&&error===invalidSplnReference;
    const shared={id:id+"-"+field.key,name:field.key,required:field.required,value,onChange:(e:{target:{value:string}})=>changeField(field.key,e.target.value)};
    const master=definition(field.key);
    const dynamic=!field.choices&&master?resolveFieldOptions(master,choiceLists):null;
    if (dynamic?.dropdown) {
      const savedRaw=initial?.ratings?.[field.key];
      const sourceValue=savedRaw==null?"":String(savedRaw);
      const picker=choicePickerState(dynamic.options,sourceValue,t,number);
      const {legacyValue,empty:emptyOptions}=picker;
      const helpId=shared.id+"-help";
      return <label key={field.key} htmlFor={shared.id}>
        <span>{t(field.label)}{field.unit && " ("+field.unit+")"}{field.required && <span aria-hidden="true"> *</span>}</span>
        <select className="themed-picker" {...shared} disabled={emptyOptions} aria-describedby={emptyOptions||legacyValue?helpId:undefined}>
          <option value="">{t("Pilih…")}</option>
          {legacyValue&&<option value={legacyValue}>{picker.legacyLabel}</option>}
          {picker.options.map(option=><option key={option.key} value={option.value}>{option.label}</option>)}
        </select>
        {emptyOptions&&<small id={helpId} className="meta">{t(master?.choice_list_id?"Daftar pilihan ini belum memiliki nilai.":"Engineering belum mengisi pilihan untuk atribut ini.")}</small>}
        {legacyValue&&<small id={helpId} className="meta">{t("Nilai lama tetap dipertahankan hingga Anda memilih nilai baru dari daftar.")}</small>}
      </label>;
    }
    return <label key={field.key} htmlFor={shared.id} className={field.key.startsWith("voltage_l")?"form-reveal":undefined}>
      <span>{t(field.label)}{field.unit && " ("+field.unit+")"}{field.required && <span aria-hidden="true"> *</span>}</span>
      {field.choices ? <select className="themed-picker" {...shared}><option value="">{t("Pilih…")}</option>{field.choices
        .filter(([id])=>field.key!=="wiring" || id.startsWith(phase || "-"))
        .map(([id,name])=><option key={id} value={id}>{t(name)}</option>)}</select>
        : field.kind ? <input {...shared} type="number" min={field.key==="max_current_a" && draft.base_current_a ? draft.base_current_a : "0"} max={field.key==="starting_current_a" ? draft.base_current_a || undefined : field.kind==="count" ? 65535 : undefined} step={field.kind==="count"?"1":"any"}/>
        : <input {...shared} ref={field.key==="standard"?standardRef:undefined} maxLength={field.key==="pln_code"?55:field.key==="extra_code_prefix"?50:field.key==="sgc"?6:160} inputMode={field.key==="sgc"?"numeric":undefined}
            pattern={field.key==="sgc"?"[0-9]{6}":undefined} title={field.key==="sgc"?t("Enam digit, termasuk nol di depan"):undefined}
            aria-invalid={invalidReference||undefined} aria-describedby={invalidReference?id+"-invalid-reference":undefined}/>}</label>;
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(pending.current)return;
    const fields=new FormData(event.currentTarget);
    const currentError=referenceError(phase,profile,draft);
    if(currentError) {
      setError(currentError);
      standardRef.current?.focus();
      return;
    }
    const code=initial?.code??simulatorCode;
    pending.current=true;setError("");setBusy(true);
    try {
      if(!profile)return;
      const meter={code,model:persist?model:model.trim(),profile,phases:Number(phase),specification:String(fields.get("specification")??""),ratings:payload(draft,profile,exactKeys)};
      if(persist)await persist(meter,attributeValues(extraFields,fields));
      else{
        const saved=await savePlanning<{code:string}>("meter-types",meter);
        onSaved?.(saved.code);
      }
    } catch (err) {setError((err as Error).message);}
    finally {pending.current=false;setBusy(false);}
  }
  return <section className="panel meter-form"><div className="panel-heading"><h2 id={id+"-title"}>{t(initial?"Ubah spesifikasi model":"Tambah model meter")}</h2><a className="secondary" href={backHref}>{t(initial?"Batal":"Kembali ke katalog")}</a></div>
    <p className="meta">{t("* Wajib diisi. Gunakan rating pada pelat nama atau lembar data model.")}</p>
    <form className="meter-editor" aria-labelledby={id+"-title"} onSubmit={submit}
      onChange={event=>{if(requiredExtra.length)setExtraComplete(Object.keys(attributeValues(requiredExtra,new FormData(event.currentTarget))).length);}}>
      <div className="meter-editor-fields">
        <fieldset className="form-section"><legend>{t("Identitas model")}</legend><div className="fields">
          {persist?<ModelTextInput id={id+"-model"} name="model" label="Nama model (lokal)" value={model} onChange={setModel} max={MODEL_NAME_MAX_UTF16} required source={initial?.model}/>
            :<label htmlFor={id+"-model"}><span>{t("Nama model")} <span aria-hidden="true">*</span></span><input id={id+"-model"} name="model" value={model} onChange={event=>setModel(event.target.value)} required maxLength={80}/></label>}
          {identityFields}
          <FormSelect name="phases" label={t(definition("phases")?.label??"Jumlah fase")} placeholder={t("Pilih fase")} value={phase}
            items={(definition("phases")?.options??["1","3"]).map(value=>({value,label:t("{value} fase",{value})}))}
            onChange={next=>changeScope(next,profile)}/>
          <FormSelect<MeterType["profile"]> name="profile" label={t(definition("serial_family")?.label??"Profil serial")} placeholder={t("Pilih profil")} value={profile}
            items={(definition("serial_family")?.options??["STS","NON_STS"]).map(value=>({value:value as MeterType["profile"],label:profileName(value as MeterType["profile"])}))}
            onChange={next=>changeScope(phase,next)}/>
        </div></fieldset>
        {visibleGroups.map(group=>{
          const firstField=group.fields[0].key;
          if(firstField==="sensors")return <details className="form-disclosure" key={group.label}>
            <summary>{t(group.label)}<Icon name="chevron" size={18}/></summary>
            <div className="fields form-reveal">{group.fields.map(input)}</div>
          </details>;
          return <fieldset className={firstField==="sgc"?"form-section form-reveal":"form-section"} key={group.label}>
            <legend>{t(group.label)}</legend>
            {firstField==="standard" && phase==="1" && profile==="STS" && (!draft.standard || draft.standard===singlePhaseSts.standard) && <div className="meter-template form-reveal"><button type="button" className="secondary" onClick={fillFromTemplate}>{t("Isi dari SPLN D3.009-1:2020")}</button><p className="meta">{t("Meter prabayar STS satu fase. Mengisi kolom kosong dari Tabel 2. Konstanta pulsa mengikuti pelat nama produk.")}</p></div>}
            <div className="fields">{group.fields.map(input)}</div>
          </fieldset>;
        })}
        <ProductAttributes fields={extraFields} values={initial?.ratings??{}} choiceLists={choiceLists}/>
        <label className="meter-note" htmlFor={id+"-specification"}>{t("Spesifikasi tambahan")}<input id={id+"-specification"} name="specification" defaultValue={initial?.specification} maxLength={250}/></label>
      </div>
      <aside className="meter-review" aria-labelledby={id+"-summary"}>
        <h3 id={id+"-summary"}>{t("Ringkasan spesifikasi")}</h3>
        {model && <p className="meter-review-model">{model}</p>}
        <p id={id+"-progress"} className="meta">{t("{done} dari {total} kolom wajib terisi",{done:number(completed),total:number(total)})}</p>
        <progress value={completed} max={total} aria-labelledby={id+"-progress"}/>
        {(phase || profile || draft.wiring) && <dl className="meter-review-spec">
          {phase && <div><dt>{t("Jumlah fase")}</dt><dd>{number(Number(phase))}</dd></div>}
          {profile && <div><dt>{t("Profil serial")}</dt><dd>{profileName(profile)}</dd></div>}
          {draft.wiring && <div><dt>{t("Pengawatan")}</dt><dd>{draft.wiring}</dd></div>}
        </dl>}
        {error && <p id={error===invalidSplnReference?id+"-invalid-reference":undefined} role="alert" className="alert">{t(error)}</p>}
        <PendingButton type="submit" className="primary" busy={busy}>{t("Simpan model")}</PendingButton>
      </aside>
    </form></section>;
}

export function MeterCatalog() {
  const i18n=useI18n();
  const {t}=i18n;
  const {data,error,refresh}=usePlanningData<MeterType[]>("meter-types");
  const [saved,setSaved]=useState("");
  const query=new URLSearchParams(window.location.hash.split("?")[1]);
  const code=query.get("type");
  if (query.get("new")==="1") return <ModelForm onSaved={code=>{setSaved(code);refresh();window.location.hash=meterSpecUrl(code);}}/>;
  if (code) {
    const meter=data?.find(t=>t.code===code);
    return <section className="panel"><div className="panel-heading"><h2>{t("Spesifikasi {model}",{model:code})}</h2><a href={catalog} className="text-action">{t("Semua tipe meter")}</a></div>
      {error && <p className="alert" role="alert">{t(error)}</p>}
      {meter ? <>{saved===code && <p className="notice" role="status">{t("Model {code} tersimpan.",{code})}</p>}
        <MeterSpec meter={meter}/>
        {meter.ratings && groups.filter(g=>g.fields[0].key!=="sgc" || meter.profile==="STS").map(g=><section className="meter-group" key={g.label}><h3>{t(g.label)}</h3>
          <dl className="details">{g.fields.filter(f=>applies(f,String(meter.ratings?.wiring),meter.profile)).map(f=>{
            const value=meter.ratings?.[f.key];return <div key={f.key}><dt>{t(f.label)}</dt><dd>{value==null || value===""?"—":display(f,value)}</dd></div>;
          })}</dl></section>)}
        <div className="form-actions">
          <a className="primary" href={meterRouteEditorUrl(meter.model)}>{t("Atur rute model ini")}</a>
          <a className="secondary" href={meterBomUrl(code)}>{t("BOM untuk {code}",{code})}</a>
          <a className="secondary" href={"#"+createOrderPath+"?"+new URLSearchParams({type:code})}>{t("Buat WO untuk model ini")}</a>
        </div></>
        : !error && (data ? <p className="empty" role="status">{t("Tipe meter tidak ditemukan.")}</p> : <LoadStatus label="Memuat spesifikasi…"/>)}</section>;
  }
  return <section className="panel"><div className="panel-heading"><h2>{t("Model terdaftar")}</h2><a href={newMeterUrl} className="primary">{t("Tambah model meter")}</a></div>
    {error && <p className="alert" role="alert">{t(error)}</p>}
    {(!data && !error) || data?.length ? <Grid headers={["Kode tipe","Nama model","Fase / profil","Rating pelat nama"]} caption="Model terdaftar" loading={!data}>{data?.map(meter=><tr key={meter.code}>
      <td><a className="text-action" href={meterSpecUrl(meter.code)}>{meter.code}</a></td><td>{meter.model}</td><td>{t("{value} fase",{value:meter.phases})} · {profileName(meter.profile)}</td><td>{electricalSummary(meter,i18n)}</td>
    </tr>)}</Grid>:!error && <p className="empty" role="status">{t("Belum ada model terdaftar.")}</p>}</section>;
}
