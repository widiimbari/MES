import {useEffect,useId,useLayoutEffect,useRef,useState,type FormEvent,type RefObject} from "react";
import {useAccess,useAccessState} from "./RecordAccess";
import {RecordDialog} from "./RecordActions";
import {Records,type Row} from "./DatabaseWorkspace";
import {Icon} from "../Icon";
import {LoadStatus,PendingButton} from "../Feedback";
import {statusLabel,useI18n} from "../i18n/Language";
import {orderModelLabel,usePlanningData} from "../orders/planning";
import {useCommand} from "../orders/useEngineeringCommand";
import {choicePickerState} from "../components/ProductAttributes";
import {CommandError,orderUrl,planningWoUrl} from "../data";
import {workOrderAttributesPath} from "../factoryModules";
import type {WorkOrderAttributeCatalog,WorkOrderAttributeField} from "./WorkOrderAttributesManager";
import {WorkOrderReplacementsPanel} from "./WorkOrderReplacementsPanel";
import {OrderClosure} from "../orders/OrderClosure";
import "./productMaster.css";
import "./workOrderDraft.css";

export type WorkOrderDetail={
  id:string;
  order_no:string;
  order_name:string|null;
  order_date:string|null;
  expected_date:string|null;
  notes:string|null;
  status:string;
  version:number;
  attribute_version:number|null;
  attribute_definitions:WorkOrderAttributeField[];
  attributes:Record<string,unknown>;
  model_revision_id:number|null;
  route_version_id:number|null;
  identity_series:string|null;
  model:{code:string;name:string|null}|null;
  route:{code:string;revision:number|null}|null;
  customer:{id:number;code:string|null;name:string|null}|null;
  planned_qty:number|null;
  material_qty:number|null;
  allocation:{
    count:number;
    barcode_start:string|null;
    barcode_end:string|null;
    serial_start:string|null;
    serial_end:string|null;
  };
};
type WorkOrderListResponse={items:WorkOrderDetail[];total:number};
type WoUnitUsageStatus="unconfirmed"|"needs_verification"|"blocked";
type WoUnitReplacementRef={
  id:string;
  status:string;
  source_unit_id:string;
  source_barcode:string;
  source_serial:string|null;
  new_unit_id:string|null;
  new_barcode:string|null;
  new_serial:string|null;
};
type WoUnitUsageRow={
  unit_id:string;
  barcode:string;
  serial:string|null;
  unit_status:string;
  usage_status:WoUnitUsageStatus|string;
  usage_basis:string;
  replacements?:WoUnitReplacementRef[];
};
type WoUnitsResponse={items:WoUnitUsageRow[];page:number;page_size:number;total:number};

function usageStatusMeta(status:string):{label:string;tone:"unconfirmed"|"verify"|"blocked"}{
  if(status==="unconfirmed")return {label:"Belum dikonfirmasi di station",tone:"unconfirmed"};
  if(status==="blocked")return {label:"Diblokir",tone:"blocked"};
  return {label:"Perlu verifikasi",tone:"verify"};
}

function usageBasisText(basis:string,unitStatus:string,t:(key:string,params?:Record<string,string|number>)=>string):string{
  switch(basis){
    case "planning_allocation":return t("Alokasi Planning (Registered/BoundSerial); belum ada konfirmasi station.");
    case "incomplete_history":return t("Data pengikatan belum lengkap atau riwayat ambigu.");
    case "production_history":return t("Terdapat riwayat produksi, run, cek barcode, atau reservasi offline.");
    case "rework_cycle":return t("Unit menjalani siklus rework (pasangan awal tetap terlacak satu kali).");
    case "wo_inactive":return t("WO dibatalkan, ditutup, atau selesai.");
    case "unit_disposition":return t("Disposisi unit ({status}): bukan nomor bebas.",{status:unitStatus||"—"});
    case "serial_void":return t("Reservasi serial dibatalkan.");
    case "open_defect":return t("Terdapat cacat terbuka, dalam perbaikan, atau menunggu verifikasi.");
    default:return basis||"—";
  }
}

function todayIso(){
  const d=new Date();
  const y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,"0"),day=String(d.getDate()).padStart(2,"0");
  return `${y}-${m}-${day}`;
}

function setDraftUrl(id:string){
  const hash=planningWoUrl(id);
  if(window.location.hash!==hash)window.history.replaceState(null,"",hash);
}

function collectAttributeValues(fields:readonly WorkOrderAttributeField[],form:FormData):Record<string,string|number>{
  const values:Record<string,string|number>={};
  for(const field of fields){
    const raw=String(form.get("attr."+field.key)??"");
    if(field.kind==="choice"){
      if(raw!=="")values[field.key]=raw;
    }else if(field.kind==="text"){
      const trimmed=raw.trim();
      if(trimmed)values[field.key]=trimmed;
    }else{
      const trimmed=raw.trim();
      if(trimmed)values[field.key]=Number(trimmed);
    }
  }
  return values;
}

export function WorkOrderDraftWorkspace({initialId="",initialRequestId=""}:{initialId?:string;initialRequestId?:string}){
  const {t,number}=useI18n(),id=useId(),can=useAccess();
  const list=usePlanningData<WorkOrderListResponse>("planning/work-orders");
  const catalog=usePlanningData<WorkOrderAttributeCatalog>("planning/work-order-attributes");
  const [selectedId,setSelectedId]=useState(initialId);
  const [filter,setFilter]=useState<"all"|"draft"|"allocated">("all");
  const [query,setQuery]=useState("");
  const [mobileOpen,setMobileOpen]=useState(false);
  const [notice,setNotice]=useState("");
  const detail=usePlanningData<WorkOrderDetail>(selectedId?"planning/work-orders/"+encodeURIComponent(selectedId):null);
  const heading=useRef<HTMLHeadingElement>(null),retry=useRef<HTMLButtonElement>(null);
  const focusAfterRead=useRef("");
  function refreshDetail(){
    focusAfterRead.current=selectedId;
    detail.refresh();list.refresh();
  }
  useLayoutEffect(()=>{
    if(!selectedId||focusAfterRead.current!==selectedId||detail.refreshing)return;
    focusAfterRead.current="";
    (detail.error?retry.current:heading.current)?.focus();
  },[selectedId,detail.refreshing,detail.data,detail.error]);

  const items=list.data?.items??[];
  const search=query.trim().toLocaleLowerCase();
  const filtered=items.filter(item=>{
    const allocated=item.model_revision_id!==null||item.allocation.count>0;
    if(filter==="draft"&&(allocated||item.status!=="Draft"))return false;
    if(filter==="allocated"&&!allocated)return false;
    if(!search)return true;
    return [item.order_no,item.order_name??"",item.model?.code??""].some(v=>v.toLocaleLowerCase().includes(search));
  });

  function openDraft(nextId:string){
    focusAfterRead.current="";
    setSelectedId(nextId);
    setDraftUrl(nextId);
    setMobileOpen(false);
    setNotice("");
  }

  return <div className="product-master">
    <section className="pm-toolbar" aria-labelledby={id+"heading"}>
      <div className="pm-family-switch">
        <strong id={id+"heading"}>{t("Draf WO")}</strong>
        {catalog.data&&<span className="pm-revision">{t("Katalog atribut")} v{number(catalog.data.version)}</span>}
        <div className="pm-view-switch" role="group" aria-label={t("Filter draf WO")}>
          <button type="button" aria-pressed={filter==="all"} onClick={()=>setFilter("all")}>{t("Semua")}</button>
          <button type="button" aria-pressed={filter==="draft"} onClick={()=>setFilter("draft")}>{t("Draf")}</button>
          <button type="button" aria-pressed={filter==="allocated"} onClick={()=>setFilter("allocated")}>{t("Teralokasi")}</button>
        </div>
      </div>
      <div className="pm-toolbar-actions">
        <a className="pm-link" href={"#"+workOrderAttributesPath}>{t("Konfigurasi Atribut WO")}</a>
        <button className="primary" type="button" disabled={!can("planning.create")} onClick={()=>openDraft("")}>
          <Icon name="plus" size={15}/>{t("Draf WO baru")}
        </button>
      </div>
    </section>

    {notice&&<p role="status" className="notice pm-notice"><Icon name="pass" size={17}/>{notice}</p>}

    <div className="pm-workbench">
      <aside className="pm-catalog" aria-labelledby={id+"list"}>
        <header className="pm-catalog-head">
          <h2 id={id+"list"}>{t("Daftar WO")} <span>{number(filtered.length)}</span></h2>
          <button className="pm-add" type="button" disabled={!can("planning.create")} aria-label={t("Draf WO baru")} title={t("Draf WO baru")} onClick={()=>openDraft("")}>
            <Icon name="plus" size={17}/>
          </button>
        </header>
        <button className="pm-mobile-picker" type="button" aria-expanded={mobileOpen} aria-controls={id+"browse"} onClick={()=>setMobileOpen(!mobileOpen)}>
          {selectedId?(detail.data?.order_no??selectedId):t("Draf WO baru")}<Icon name="chevron" size={15}/>
        </button>
        <div className="pm-browse" data-open={mobileOpen} id={id+"browse"}>
          <label className="pm-search" htmlFor={id+"search"}><Icon name="search" size={15}/><span className="sr-only">{t("Cari draf atau nomor WO")}</span>
            <input id={id+"search"} type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("Cari draf atau nomor WO")}/>
          </label>
          {list.error ? <div className="alert"><span role="alert">{t(list.error)}</span>{" "}
            <button type="button" onClick={list.refresh}>{t("Coba lagi")}</button></div> :
            !list.data ? <LoadStatus label="Memuat daftar WO…"/> :
            <ul className="pm-list">{filtered.map(item=>{
              const allocated=item.model_revision_id!==null||item.allocation.count>0;
              return <li key={item.id}>
                <button type="button" aria-current={item.id===selectedId?"true":undefined} onClick={()=>openDraft(item.id)}>
                  <div className="wo-draft-row-main">
                    <span>{item.order_no}</span>
                    {item.order_name&&<span className="wo-draft-row-name">{item.order_name}</span>}
                    <span className="wo-draft-row-meta">
                      <span className="wo-draft-badge">{t(statusLabel(item.status))}</span>
                      {allocated&&<span className="wo-draft-badge">{t("Teralokasi")}</span>}
                      {item.attribute_version!=null
                        ?<span className="wo-draft-badge" data-tone="pinned">v{number(item.attribute_version)}</span>
                        :<span className="wo-draft-badge" data-tone="legacy">{t("Lama")}</span>}
                    </span>
                  </div>
                  {item.id===selectedId&&<span className="pm-selected-mark" aria-hidden="true"/>}
                </button>
              </li>;
            })}</ul>}
          {list.data&&!filtered.length&&<p className="pm-empty">{t("Belum ada data tersimpan.")}</p>}
        </div>
      </aside>

      {selectedId ? (
        detail.error ? <div className="pm-editor"><div className="pm-editor-body"><div className="alert"><span role="alert">{t(detail.error)}</span>{" "}
          <button type="button" ref={retry} onClick={refreshDetail}>{t("Coba lagi")}</button></div></div></div> :
        !detail.data ? <div className="pm-editor"><div className="pm-editor-body"><LoadStatus label="Memuat detail WO…"/></div></div> :
        <ExistingDraftEditor
          key={detail.data.id+":"+detail.data.version+":"+String(detail.data.attribute_version)}
            detail={detail.data} heading={heading}
            initialRequestId={detail.data.id===initialId?initialRequestId:""}
           refreshing={detail.refreshing}
          activeCatalog={catalog.data}
           refreshDetail={refreshDetail}
          onSaved={message=>{setNotice(message);detail.refresh();list.refresh();}}
        />
      ) : (
        catalog.error ? <div className="pm-editor"><div className="pm-editor-body"><div className="alert"><span role="alert">{t(catalog.error)}</span>{" "}
          <button type="button" onClick={catalog.refresh}>{t("Coba lagi")}</button></div></div></div> :
        !catalog.data ? <div className="pm-editor"><div className="pm-editor-body"><LoadStatus label="Memuat katalog atribut WO…"/></div></div> :
        <NewDraftEditor
          key={"new:"+catalog.data.version}
          catalog={catalog.data}
          refreshCatalog={catalog.refresh}
          onCreated={created=>{
            setNotice(t("Draf WO tersimpan.")+" "+created.order_no);
            setSelectedId(created.id);
            setDraftUrl(created.id);
            list.refresh();
          }}
        />
      )}
    </div>
  </div>;
}

function AttributeFieldInputs({fields,values,disabled,invalidFields,errorId,prefix}:{
  fields:readonly WorkOrderAttributeField[];
  values:Record<string,unknown>;
  disabled:boolean;
  invalidFields:readonly string[];
  errorId:string;
  prefix:string;
}){
  const {t,number}=useI18n();
  return <div className="wo-draft-fields">
    {fields.map(field=>{
      const name="attr."+field.key;
      const controlId=prefix+"-"+field.key;
      const helpId=controlId+"-help";
      const rawValue=values[field.key];
      const defaultValue=rawValue==null?"":String(rawValue);
      const invalid=invalidFields.includes(name);
      const picker=field.kind==="choice"?choicePickerState(field.options??[],defaultValue,t,number):null;
      const legacyValue=picker?.legacyValue??"";
      const describedBy=[legacyValue?helpId:"",invalid?errorId:""].filter(Boolean).join(" ")||undefined;
      return <div className="wo-field" key={field.key}>
        <label htmlFor={controlId}>{t(field.label)}{field.unit?" ("+field.unit+")":""}{field.required?" *":""}</label>
        {picker ? <select
          id={controlId}
          name={name}
          className="themed-picker"
          defaultValue={defaultValue}
          required={field.required}
          disabled={disabled}
          aria-invalid={invalid?"true":"false"}
          aria-describedby={describedBy}
        >
          <option value="">{t("Pilih…")}</option>
          {legacyValue&&<option value={legacyValue}>{picker.legacyLabel}</option>}
          {picker.options.map(option=><option key={option.key} value={option.value}>{option.label}</option>)}
        </select> : field.kind==="text" ? <input
          id={controlId}
          name={name}
          type="text"
          defaultValue={defaultValue}
          maxLength={250}
          required={field.required}
          disabled={disabled}
          aria-invalid={invalid?"true":"false"}
          aria-describedby={describedBy}
        /> : <input
          id={controlId}
          name={name}
          type="number"
          defaultValue={defaultValue}
          min={field.kind==="count"?0:undefined}
          step={field.kind==="count"?"1":"any"}
          required={field.required}
          disabled={disabled}
          aria-invalid={invalid?"true":"false"}
          aria-describedby={describedBy}
        />}
        {legacyValue&&<small id={helpId}>{t("Nilai lama tetap dipertahankan hingga Anda memilih nilai baru dari daftar.")}</small>}
      </div>;
    })}
  </div>;
}

function useValidationState(){
  const [invalidFields,setInvalidFields]=useState<string[]>([]);
  const [clientError,setClientError]=useState("");
  const [serverFailed,setServerFailed]=useState(false);

  function handleChange(event:FormEvent<HTMLFormElement>){
    const target=event.target;
    if(!(target instanceof HTMLInputElement||target instanceof HTMLSelectElement||target instanceof HTMLTextAreaElement))return;
    if(serverFailed){
      setServerFailed(false);
    }
    if(target.name&&invalidFields.includes(target.name)){
      const valid=target.name==="order_name"?target.value.trim().length>0&&target.checkValidity():target.checkValidity();
      if(valid){
        const next=invalidFields.filter(name=>name!==target.name);
        setInvalidFields(next);
        if(!next.length)setClientError("");
      }
    }
  }

  function validateForm(form:HTMLFormElement){
    const controls=Array.from(form.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>("input,select,textarea"));
    const failing:Array<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>=[];
    for(const control of controls){
      if(control.disabled||!control.name)continue;
      const blankRequiredText=control.name==="order_name"&&!control.value.trim();
      if(blankRequiredText||!control.checkValidity()){
        failing.push(control);
      }
    }
    if(failing.length){
      setInvalidFields(failing.map(c=>c.name));
      setClientError("Periksa isian yang ditandai.");
      setServerFailed(false);
      failing[0].focus();
      return false;
    }
    setInvalidFields([]);
    setClientError("");
    return true;
  }

  return {invalidFields,clientError,serverFailed,setServerFailed,handleChange,validateForm};
}

function NewDraftEditor({catalog,refreshCatalog,onCreated}:{
  catalog:WorkOrderAttributeCatalog;
  refreshCatalog:()=>void;
  onCreated:(created:{id:string;order_no:string})=>void;
}){
  const {t,number}=useI18n(),id=useId(),can=useAccess(),command=useCommand();
  const validation=useValidationState();
  const canCreate=can("planning.create");
  const errorId=id+"-error";

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!canCreate||command.busy)return;
    const form=event.currentTarget;
    if(!validation.validateForm(form))return;
    const data=new FormData(form);
    const orderNo=String(data.get("order_no")??"").trim();
    const orderName=String(data.get("order_name")??"").trim();
    const orderDate=String(data.get("order_date")??"").trim();
    const expectedDate=String(data.get("expected_date")??"").trim();
    const notes=String(data.get("notes")??"");
    const attributes=collectAttributeValues(catalog.fields,data);
    try{
      const result=await command.run<{id:string;order_no:string}>("planning/work-order-drafts",{
        order_no:orderNo,
        order_name:orderName,
        order_date:orderDate,
        expected_date:expectedDate||null,
        notes:notes.trim()?notes:null,
        attribute_version:catalog.version,
        attributes,
      },"POST");
      onCreated(result);
    }catch{
      validation.setServerFailed(true);
    }
  }

  const errorText=validation.clientError||(validation.serverFailed?command.error:"");

  return <form className="pm-editor form-reveal" onSubmit={submit} onChange={validation.handleChange} noValidate aria-labelledby={id+"title"}>
    <header className="pm-editor-head">
      <span className="pm-editor-icon"><Icon name="orders" size={22}/></span>
      <div>
        <h2 id={id+"title"}>{t("Draf WO baru")}</h2>
        <div className="pm-metadata">
          <span>{t("Katalog atribut")} v{number(catalog.version)}</span>
          {!canCreate&&<span>{t("Hanya baca")}</span>}
        </div>
        <p className="pm-purpose">{t("Susun header dan atribut WO sesuai acuan PIMS sebelum memilih model, rute, dan alokasi serial.")}</p>
      </div>
    </header>

    <fieldset className="pm-editor-body pm-editable-fields wo-draft-section" disabled={!canCreate||command.busy}>
      <fieldset className="form-section">
        <legend>{t("Informasi draf WO")}</legend>
        <div className="wo-draft-fields">
          <div className="wo-field">
            <label htmlFor={id+"-order_no"}>{t("Nomor WO")}</label>
            <input id={id+"-order_no"} name="order_no" type="text" maxLength={64} autoCorrect="off" autoCapitalize="none" spellCheck={false}
              aria-invalid={validation.invalidFields.includes("order_no")?"true":"false"}
              aria-describedby={id+"-order_no-help"}/>
            <small id={id+"-order_no-help"}>{t("Kosongkan untuk kode otomatis, atau masukkan kode internal yang sudah terdaftar di perusahaan.")}</small>
          </div>
          <div className="wo-field">
            <label htmlFor={id+"-order_name"}>{t("Nama WO")} *</label>
            <input id={id+"-order_name"} name="order_name" type="text" required maxLength={60}
              aria-invalid={validation.invalidFields.includes("order_name")?"true":"false"}
              aria-describedby={validation.invalidFields.includes("order_name")?errorId:undefined}/>
          </div>
          <div className="wo-field">
            <label htmlFor={id+"-order_date"}>{t("Tanggal order")} *</label>
            <input id={id+"-order_date"} name="order_date" type="date" required defaultValue={todayIso()}
              aria-invalid={validation.invalidFields.includes("order_date")?"true":"false"}
              aria-describedby={validation.invalidFields.includes("order_date")?errorId:undefined}/>
          </div>
          <div className="wo-field">
            <label htmlFor={id+"-expected_date"}>{t("Tanggal target selesai")}</label>
            <input id={id+"-expected_date"} name="expected_date" type="date"
              aria-invalid={validation.invalidFields.includes("expected_date")?"true":"false"}
              aria-describedby={validation.invalidFields.includes("expected_date")?errorId:undefined}/>
          </div>
          <div className="wo-field pm-span">
            <label htmlFor={id+"-notes"}>{t("Catatan")}</label>
            <textarea id={id+"-notes"} name="notes" maxLength={4000}
              aria-invalid={validation.invalidFields.includes("notes")?"true":"false"}
              aria-describedby={validation.invalidFields.includes("notes")?errorId:undefined}/>
          </div>
        </div>
      </fieldset>

      <fieldset className="form-section">
        <legend>{t("Atribut WO")} · v{number(catalog.version)}</legend>
        {catalog.fields.length ? <AttributeFieldInputs
          fields={catalog.fields}
          values={{}}
          disabled={!canCreate||command.busy}
          invalidFields={validation.invalidFields}
          errorId={errorId}
          prefix={id+"-attr"}
        /> : <p className="pm-empty">{t("Belum ada atribut.")}</p>}
      </fieldset>
    </fieldset>

    {errorText&&<p id={errorId} role="alert" className="alert pm-error">
      {t(errorText)}{" "}
      {validation.serverFailed&&<button type="button" onClick={refreshCatalog}>{t("Muat ulang")}</button>}
    </p>}

    <footer className="pm-footer">
      <PendingButton type="submit" className="primary" busy={command.busy} disabled={!canCreate}>
        {t("Simpan draf WO")}
      </PendingButton>
    </footer>
  </form>;
}

function ExistingDraftEditor({detail,heading,initialRequestId="",activeCatalog,refreshing,refreshDetail,onSaved}:{
  detail:WorkOrderDetail;
  heading:RefObject<HTMLHeadingElement|null>;
  initialRequestId?:string;
  refreshing:boolean;
  activeCatalog?:WorkOrderAttributeCatalog;
  refreshDetail:()=>void;
  onSaved:(message:string)=>void;
}){
  const {t,number}=useI18n(),id=useId(),can=useAccess(),command=useCommand();
  const validation=useValidationState();
  const [unitsRefreshTick,setUnitsRefreshTick]=useState(0);
  const [selectedReplacement,setSelectedReplacement]=useState<{id:string;seq:number}>(()=>(
    initialRequestId?{id:initialRequestId,seq:1}:{id:"",seq:0}
  ));
  const lastReplacementTriggerRef=useRef<HTMLButtonElement|null>(null);
  const allocated=detail.model_revision_id!==null||detail.allocation.count>0;
  const editableDraft=detail.status==="Draft"&&!allocated;
  const canEdit=editableDraft&&can("planning.edit");
  const hasSnapshot=detail.attribute_version!==null;
  const fields=hasSnapshot?detail.attribute_definitions:[];
  const legacyEntries=!hasSnapshot?Object.entries(detail.attributes??{}):[];
  const errorId=id+"-error";

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!canEdit||command.busy)return;
    const form=event.currentTarget;
    if(!validation.validateForm(form))return;
    const data=new FormData(form);
    const orderName=String(data.get("order_name")??"").trim();
    const orderDate=String(data.get("order_date")??"").trim();
    const expectedDate=String(data.get("expected_date")??"").trim();
    const notes=String(data.get("notes")??"");
    const payload:Record<string,unknown>={
      version:detail.version,
      order_name:orderName,
      order_date:orderDate,
      expected_date:expectedDate||null,
      notes:notes.trim()?notes:null,
    };
    if(hasSnapshot){
      payload.attribute_version=detail.attribute_version;
      payload.attributes=collectAttributeValues(fields,data);
    }
    try{
      await command.run("planning/work-order-drafts/"+encodeURIComponent(detail.id),payload,"PUT");
      onSaved(t("Perubahan tercatat.")+" "+detail.order_no);
    }catch{
      validation.setServerFailed(true);
    }
  }

  const errorText=validation.clientError||(validation.serverFailed?command.error:"");

  return <div className="pm-editor form-reveal">
    <form onSubmit={submit} onChange={validation.handleChange} noValidate aria-labelledby={id+"title"}>
      <header className="pm-editor-head">
        <span className="pm-editor-icon"><Icon name="orders" size={22}/></span>
        <div>
          <h2 ref={heading} tabIndex={-1} id={id+"title"}>{detail.order_no}</h2>
          <div className="pm-metadata">
            <span>{t("Status WO")}: <strong>{t(statusLabel(detail.status))}</strong></span>
            {allocated&&<span>{t("Teralokasi")}</span>}
            <span>{t("Revisi")} {number(detail.version)}</span>
            {hasSnapshot
              ?<span>{t("Definisi atribut")} v{number(detail.attribute_version!)}</span>
              :<span>{t("Definisi lama")}</span>}
            {detail.customer&&<span>{[detail.customer.code,detail.customer.name].filter(Boolean).join(" · ")}</span>}
            {!canEdit&&<span>{t("Hanya baca")}</span>}
          </div>
          {hasSnapshot&&activeCatalog&&activeCatalog.version!==detail.attribute_version&&
            <p className="pm-purpose">{t("Dokumen ini mempertahankan definisi atribut v{docVersion} (katalog aktif v{catalogVersion}).",{docVersion:number(detail.attribute_version!),catalogVersion:number(activeCatalog.version)})}</p>}
          {!hasSnapshot&&<p className="pm-purpose">{t("Dokumen lama tanpa snapshot katalog atribut.")}</p>}
        </div>
      </header>

      <fieldset className="pm-editor-body pm-editable-fields wo-draft-section" disabled={!canEdit||command.busy}>
        <fieldset className="form-section">
          <legend>{t("Informasi draf WO")}</legend>
          <div className="wo-draft-fields">
            <div className="wo-field">
              <label htmlFor={id+"-order_no"}>{t("Nomor WO")}</label>
              <input id={id+"-order_no"} value={detail.order_no} readOnly/>
            </div>
            <div className="wo-field">
              <label htmlFor={id+"-order_name"}>{t("Nama WO")} *</label>
              <input id={id+"-order_name"} name="order_name" type="text" required maxLength={60} defaultValue={detail.order_name??""}
                aria-invalid={validation.invalidFields.includes("order_name")?"true":"false"}
                aria-describedby={validation.invalidFields.includes("order_name")?errorId:undefined}/>
            </div>
            <div className="wo-field">
              <label htmlFor={id+"-order_date"}>{t("Tanggal order")} *</label>
              <input id={id+"-order_date"} name="order_date" type="date" required defaultValue={detail.order_date??""}
                aria-invalid={validation.invalidFields.includes("order_date")?"true":"false"}
                aria-describedby={validation.invalidFields.includes("order_date")?errorId:undefined}/>
            </div>
            <div className="wo-field">
              <label htmlFor={id+"-expected_date"}>{t("Tanggal target selesai")}</label>
              <input id={id+"-expected_date"} name="expected_date" type="date" defaultValue={detail.expected_date??""}
                aria-invalid={validation.invalidFields.includes("expected_date")?"true":"false"}
                aria-describedby={validation.invalidFields.includes("expected_date")?errorId:undefined}/>
            </div>
            <div className="wo-field pm-span">
              <label htmlFor={id+"-notes"}>{t("Catatan")}</label>
              <textarea id={id+"-notes"} name="notes" maxLength={4000} defaultValue={detail.notes??""}
                aria-invalid={validation.invalidFields.includes("notes")?"true":"false"}
                aria-describedby={validation.invalidFields.includes("notes")?errorId:undefined}/>
            </div>
          </div>
        </fieldset>

        <fieldset className="form-section">
          <legend>{hasSnapshot?`${t("Atribut WO")} · v${number(detail.attribute_version!)}`:t("Atribut WO")}</legend>
          {hasSnapshot ? (
            fields.length ? <AttributeFieldInputs
              fields={fields}
              values={detail.attributes??{}}
              disabled={!canEdit||command.busy}
              invalidFields={validation.invalidFields}
              errorId={errorId}
              prefix={id+"-attr"}
            /> : <p className="pm-empty">{t("Belum ada atribut.")}</p>
          ) : (
            legacyEntries.length ? <dl className="wo-draft-legacy-dl">
              {legacyEntries.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v==null?"—":String(v)}</dd></div>)}
            </dl> : <p className="pm-empty">{t("Dokumen lama tanpa snapshot katalog atribut.")}</p>
          )}
        </fieldset>
      </fieldset>

      {errorText&&<p id={errorId} role="alert" className="alert pm-error">
        {t(errorText)}{" "}
        {validation.serverFailed&&<button type="button" onClick={refreshDetail}>{t("Muat ulang")}</button>}
      </p>}

      {editableDraft&&<footer className="pm-footer">
        <PendingButton type="submit" className="primary" busy={command.busy} disabled={!canEdit}>
          {t("Simpan perubahan")}
        </PendingButton>
      </footer>}
    </form>

    {allocated ? <section className="wo-draft-allocate" aria-labelledby={id+"alloc-summary"}>
      <h3 id={id+"alloc-summary"}>{t("Alokasi barcode dan serial")}</h3>
      <dl className="wo-draft-legacy-dl">
        <div><dt>{t("Model meter")}</dt><dd>{detail.model?[detail.model.code,detail.model.name].filter(Boolean).join(" · "):"—"}{detail.model_revision_id!=null&&<> · {t("ID revisi model")}: {number(detail.model_revision_id)}</>}</dd></div>
        <div><dt>{t("Rute")}</dt><dd>{detail.route?`${detail.route.code}${detail.route.revision!=null?" · "+t("Revisi")+" "+number(detail.route.revision):""}`:"—"}{detail.route_version_id!=null&&<> · {t("ID versi rute")}: {number(detail.route_version_id)}</>}</dd></div>
        <div><dt>{t("Seri identitas")}</dt><dd>{detail.identity_series??"—"}</dd></div>
        <div><dt>{t("Target")}</dt><dd>{detail.planned_qty!=null?number(detail.planned_qty):"—"}</dd></div>
        <div><dt>{t("Unit teralokasi")}</dt><dd>{number(detail.allocation.count)}</dd></div>
        {detail.allocation.barcode_start&&<div><dt>{t("Rentang barcode")}</dt><dd>{detail.allocation.barcode_start} – {detail.allocation.barcode_end}</dd></div>}
        {detail.allocation.serial_start&&<div><dt>{t("Rentang serial")}</dt><dd>{detail.allocation.serial_start} – {detail.allocation.serial_end}</dd></div>}
      </dl>
      <div className="wo-draft-links">
        <a className="text-action" href={orderUrl(detail.order_no,undefined,detail.id)}>{t("Rute per WO")}</a>
        {detail.model_revision_id!=null&&<a className="text-action" href={"#engineering/models/meter-types?"+new URLSearchParams({revision:String(detail.model_revision_id)})}>{t("Buka revisi model")}</a>}
        {detail.model_revision_id!=null&&detail.route_version_id!=null&&<a className="text-action" href={"#product-model/technics?"+new URLSearchParams({revision:String(detail.model_revision_id),plan:String(detail.route_version_id)})}>{t("Buka versi rute")}</a>}
      </div>
    </section> : editableDraft&&<DraftAllocateSection detail={detail} onAllocated={message=>onSaved(message)}/>}
    {allocated&&<WorkOrderUnitsPanel key={detail.id} woId={detail.id} orderNo={detail.order_no} refreshTick={unitsRefreshTick} onSelectReplacement={(repId,trigger)=>{lastReplacementTriggerRef.current=trigger??null;setSelectedReplacement(prev=>({id:repId,seq:prev.seq+1}));}}/>}
    {allocated&&<WorkOrderReplacementsPanel key={"rep:"+detail.id} woId={detail.id} orderNo={detail.order_no} woStatus={detail.status} externalSelectedId={selectedReplacement.id} externalSelectSeq={selectedReplacement.seq} onClearExternalSelection={()=>{setSelectedReplacement(prev=>prev.id?{id:"",seq:prev.seq}:prev);const trigger=lastReplacementTriggerRef.current;lastReplacementTriggerRef.current=null;if(trigger&&trigger.isConnected)window.requestAnimationFrame(()=>trigger.focus());}} onChanged={()=>{setUnitsRefreshTick(n=>n+1);refreshDetail();}}/>}
    {detail.status==="Draft"&&<ReleaseWorkOrder detail={detail} heading={heading} refreshing={refreshing} refresh={refreshDetail}/>}
    <OrderClosure key={"close:"+detail.id} woId={detail.id} wo={detail.order_no} woStatus={detail.status} allocated={detail.allocation.count} onChanged={()=>{setUnitsRefreshTick(n=>n+1);refreshDetail();}}/>
  </div>;
}

function WorkOrderUnitsPanel({woId,orderNo,refreshTick=0,onSelectReplacement}:{woId:string;orderNo:string;refreshTick?:number;onSelectReplacement?:(replacementId:string,trigger?:HTMLButtonElement|null)=>void}){
  const {t,number}=useI18n(),id=useId();
  const [searchInput,setSearchInput]=useState("");
  const [appliedSearch,setAppliedSearch]=useState("");
  const [usageStatus,setUsageStatus]=useState<""|WoUnitUsageStatus>("");
  const [page,setPage]=useState(1);
  const [pageSize,setPageSize]=useState(25);

  useEffect(()=>{
    const trimmed=searchInput.trim();
    if(trimmed===appliedSearch)return;
    const timer=window.setTimeout(()=>{
      setAppliedSearch(trimmed);
      setPage(1);
    },180);
    return ()=>window.clearTimeout(timer);
  },[searchInput,appliedSearch]);

  const params=new URLSearchParams({page:String(page),page_size:String(pageSize)});
  if(appliedSearch)params.set("q",appliedSearch);
  if(usageStatus)params.set("usage_status",usageStatus);
  const units=usePlanningData<WoUnitsResponse>(`planning/work-orders/${encodeURIComponent(woId)}/units?${params.toString()}`);
  const lastRefreshTick=useRef(refreshTick);
  useEffect(()=>{
    if(refreshTick!==lastRefreshTick.current){
      lastRefreshTick.current=refreshTick;
      units.refresh();
    }
  },[refreshTick,units.refresh]);

  function submitSearch(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const trimmed=searchInput.trim();
    if(trimmed!==appliedSearch){
      setAppliedSearch(trimmed);
      setPage(1);
    }else{
      units.refresh();
    }
  }

  function resetFilters(){
    setSearchInput("");
    setAppliedSearch("");
    setUsageStatus("");
    setPage(1);
  }

  const rows=units.data?.items??[];
  const total=units.data?.total??0;
  const activePage=units.data?.page??page;
  const activeSize=units.data?.page_size??pageSize;
  const totalPages=Math.max(1,Math.ceil(total/Math.max(1,activeSize)));
  const startRow=rows.length>0?(activePage-1)*activeSize+1:0;
  const endRow=rows.length>0?startRow+rows.length-1:0;
  const hasFilters=Boolean(appliedSearch||usageStatus);

  return <section className="wo-draft-allocate wo-units-panel" aria-labelledby={id+"-title"}>
    <div className="wo-units-head">
      <h3 id={id+"-title"}>{t("Penelusuran barcode dan serial WO")}</h3>
      <span className="wo-draft-badge">{t("Hanya baca")}</span>
    </div>
    <p className="wo-draft-info">{t("Daftar hanya-baca ini menampilkan status administratif dari alokasi Planning dan riwayat unit pada seluruh WO. Belum ada pencatatan station yang mengesahkan pairing fisik barcode dan serial; tidak ada nomor yang dinyatakan bebas atau terkonfirmasi pairing fisik, serta tidak ada aksi rebind atau pindah serial.")}</p>

    <form className="wo-units-filters" onSubmit={submitSearch} role="search" aria-label={t("Cari barcode atau serial pada WO {wo}",{wo:orderNo})}>
      <div className="wo-field wo-units-search-field">
        <label htmlFor={id+"-q"}>{t("Cari barcode atau serial")}</label>
        <input id={id+"-q"} type="search" value={searchInput} autoComplete="off" spellCheck={false}
          placeholder={t("Sebagian barcode atau serial (seluruh WO)")}
          onChange={e=>setSearchInput(e.target.value)}/>
      </div>
      <div className="wo-field">
        <label htmlFor={id+"-status"}>{t("Filter status pemakaian")}</label>
        <select id={id+"-status"} className="themed-picker" value={usageStatus}
          onChange={e=>{setUsageStatus(e.target.value as ""|WoUnitUsageStatus);setPage(1);}}>
          <option value="">{t("Semua status")}</option>
          <option value="unconfirmed">{t("Belum dikonfirmasi di station")}</option>
          <option value="needs_verification">{t("Perlu verifikasi")}</option>
          <option value="blocked">{t("Diblokir")}</option>
        </select>
      </div>
      <div className="wo-field wo-units-size-field">
        <label htmlFor={id+"-size"}>{t("Baris per halaman")}</label>
        <select id={id+"-size"} className="themed-picker" value={String(pageSize)}
          onChange={e=>{setPageSize(Number(e.target.value));setPage(1);}}>
          <option value="5">{number(5)}</option>
          <option value="10">{number(10)}</option>
          <option value="25">{number(25)}</option>
          <option value="50">{number(50)}</option>
          <option value="100">{number(100)}</option>
        </select>
      </div>
      <div className="wo-units-filter-actions">
        <button type="submit" className="secondary" disabled={units.refreshing}>{t("Cari")}</button>
        {hasFilters&&<button type="button" className="secondary" disabled={units.refreshing} onClick={resetFilters}>{t("Reset filter")}</button>}
      </div>
    </form>

    {units.error ? (
      <p className="alert" role="alert">
        {t(units.error)}{" "}
        <button type="button" className="secondary" disabled={units.refreshing} onClick={units.refresh}>{t("Coba lagi")}</button>
      </p>
    ) : !units.data ? (
      <LoadStatus label="Memuat daftar barcode dan serial…"/>
    ) : (
      <>
        <p className="meta wo-units-summary" role="status" aria-live="polite">
          {rows.length>0
            ? t("Menampilkan {from}–{to} dari {total} unit (halaman {page} dari {pages}).",{
                from:number(startRow),to:number(endRow),total:number(total),page:number(activePage),pages:number(totalPages),
              })
            : t("Menampilkan 0 dari {total} unit.",{total:number(total)})}
        </p>
        {rows.length===0 ? (
          <p className="pm-empty" role="status">
            {hasFilters
              ? t("Tidak ada barcode atau serial yang cocok dengan pencarian atau filter pada WO ini.")
              : t("Belum ada unit teralokasi pada WO ini.")}
          </p>
        ) : (
          <div className="wo-units-scroll" tabIndex={0} role="region" aria-labelledby={id+"-caption"}>
            <table className="wo-units-table">
              <caption id={id+"-caption"} className="sr-only">{t("Daftar barcode dan serial WO {wo}",{wo:orderNo})}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("Barcode")}</th>
                  <th scope="col">{t("Serial")}</th>
                  <th scope="col">{t("Status pemakaian")}</th>
                  <th scope="col">{t("Dasar / alasan")}</th>
                  <th scope="col">{t("Status unit")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row=>{
                  const meta=usageStatusMeta(row.usage_status);
                  return <tr key={row.unit_id} data-unit-id={row.unit_id} data-usage-status={row.usage_status}>
                    <th scope="row"><code>{row.barcode}</code></th>
                    <td>{row.serial!=null&&row.serial!==""?<code>{row.serial}</code>:<span className="meta">{t("Tidak ada serial")}</span>}</td>
                    <td><span className="wo-unit-status" data-tone={meta.tone}>{t(meta.label)}</span></td>
                    <td>
                      <div>{usageBasisText(row.usage_basis,row.unit_status,t)}</div>
                      {row.replacements&&row.replacements.length>0&&<div className="wo-unit-replacements">
                        {row.replacements.map(rep=><div key={rep.id} className="wo-unit-replacement-link">
                          {rep.source_unit_id===row.unit_id&&rep.new_barcode
                            ?<>{t("Digantikan oleh")}: <code>{rep.new_barcode}</code>{rep.new_serial?<> / <code>{rep.new_serial}</code></>:""}</>
                            :rep.new_unit_id===row.unit_id
                              ?<>{t("Menggantikan")}: <code>{rep.source_barcode}</code>{rep.source_serial?<> / <code>{rep.source_serial}</code></>:""}</>
                              :<>{t("Penggantian")} ({t(rep.status==="Approved"?"Disetujui":rep.status==="Rejected"?"Ditolak":"Menunggu keputusan")})</>}
                          {onSelectReplacement&&<>{" · "}<button type="button" className="text-action" onClick={e=>onSelectReplacement(rep.id,e.currentTarget)}>{t("Lihat detail penggantian")}</button></>}
                        </div>)}
                      </div>}
                    </td>
                    <td>{t(statusLabel(row.unit_status))}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        )}
        <nav className="wo-units-pagination" aria-label={t("Paginasi daftar barcode dan serial")}>
          <button type="button" className="secondary" disabled={units.refreshing||activePage<=1} onClick={()=>setPage(p=>Math.max(1,p-1))}>{t("Sebelumnya")}</button>
          <span className="meta">{t("Halaman {page} dari {pages}",{page:number(activePage),pages:number(totalPages)})}</span>
          <button type="button" className="secondary" disabled={units.refreshing||activePage>=totalPages} onClick={()=>setPage(p=>Math.min(totalPages,p+1))}>{t("Berikutnya")}</button>
        </nav>
      </>
    )}
  </section>;
}

function ReleaseWorkOrder({detail,heading,refreshing,refresh}:{detail:WorkOrderDetail;heading:RefObject<HTMLHeadingElement|null>;refreshing:boolean;refresh:()=>void}){
  const {t}=useI18n(),access=useAccessState(),id=useId();
  const trigger=useRef<HTMLButtonElement>(null);
  const reload=useRef<HTMLButtonElement>(null);
  const [confirm,setConfirm]=useState(false),[sent,setSent]=useState(false),[conflict,setConflict]=useState("");
  useLayoutEffect(()=>{if(conflict)reload.current?.focus();},[conflict]);
  const complete=detail.model_revision_id!=null&&detail.route_version_id!=null&&detail.planned_qty!=null&&detail.planned_qty>0&&
    detail.allocation.count===detail.planned_qty&&Boolean(detail.allocation.barcode_start&&detail.allocation.serial_start);
  const reason=!access.ready||access.refreshing?"Izin sesi belum dapat dipastikan.":!access.codes.includes("planning.release")?"Anda tidak memiliki izin untuk merilis WO.":
    !complete?"Lengkapi alokasi barcode dan serial untuk seluruh target WO.":"";
  return <section className="wo-draft-allocate" aria-labelledby={id+"title"}>
    <h3 id={id+"title"}>{t("Rilis WO")}</h3>
    <p id={id+"hint"} className="meta">{t(reason||"Rilis tidak mengeluarkan material. Periksa material setiap sesi sebelum mulai produksi.")}</p>
    {conflict&&<p className="alert" role="alert"><span id={id+"conflict"}>{t(conflict)}</span>{" "}
      <button ref={reload} aria-describedby={id+"conflict"} type="button" onClick={()=>{setConflict("");refresh();access.retry();}}>{t("Muat ulang")}</button></p>}
    {sent&&<p role="status">{t("Memuat detail WO…")}</p>}
    <div className="wo-draft-links"><button ref={trigger} type="button" className="primary" aria-describedby={id+"hint"}
      disabled={!!reason||!!conflict||refreshing||sent} onClick={()=>setConfirm(true)}>{t("Rilis WO")}</button></div>
    {confirm&&<RecordDialog title="Rilis WO" confirm="Konfirmasi rilis" record={detail.order_no}
      description="Rilis WO ini untuk produksi? Material tetap diminta dan diterima per sesi."
      path={"planning/work-orders/"+encodeURIComponent(detail.id)+"/release"} payload={{version:detail.version}}
      blockedReason={reason} loading={refreshing} finalFocus={()=>reload.current??trigger.current} fallbackFocus={heading}
      close={()=>setConfirm(false)} saved={()=>{setConfirm(false);setSent(true);refresh();}}
      onError={error=>{if(error instanceof CommandError&&[403,404,409].includes(error.status)){setConfirm(false);setConflict(error.message);}}}/>} 
  </section>;
}

function DraftAllocateSection({detail,onAllocated}:{detail:WorkOrderDetail;onAllocated:(message:string)=>void}){
  const {t,language}=useI18n(),id=useId(),can=useAccess(),command=useCommand();
  const [selected,setSelected]=useState<Row>();
  const validation=useValidationState();
  const canAllocate=can("planning.create");
  const errorId=id+"-alloc-error";

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selected||!canAllocate||command.busy)return;
    const form=event.currentTarget;
    if(!validation.validateForm(form))return;
    const data=new FormData(form);
    const quantity=Number(data.get("quantity"));
    const materialQtyRaw=String(data.get("material_qty")??"").trim();
    const expectedDate=String(data.get("expected_date")??"").trim();
    try{
      await command.run("planning/work-orders/"+encodeURIComponent(detail.id)+"/allocate",{
        order_id:detail.id,
        version:detail.version,
        model_revision_id:Number(selected.cells[3]),
        route_version_id:Number(selected.cells[4]),
        identity_series:String(selected.cells[2]),
        quantity,
        material_qty:materialQtyRaw?Number(materialQtyRaw):null,
        production_type:String(data.get("mode")??"Standard"),
        expected_date:expectedDate||detail.expected_date||null,
      },"POST");
      onAllocated(t("Alokasi WO tercatat.")+" "+detail.order_no);
    }catch{
      validation.setServerFailed(true);
    }
  }

  const errorText=validation.clientError||(validation.serverFailed?command.error:"");

  return <section className="wo-draft-allocate">
    <details className="form-disclosure">
      <summary>{t("Alokasikan barcode dan serial")}<Icon name="chevron" size={14}/></summary>
      <div className="wo-draft-allocate-form">
        <Records name="order-options" chooseDisabled={command.busy} choose={row=>setSelected(row)}/>
        <form onSubmit={submit} onChange={validation.handleChange} noValidate>
          <fieldset className="form-section" disabled={!canAllocate||command.busy}>
            <legend>{t("Model, rute, dan seri identitas")}</legend>
            <p>{selected
              ?[orderModelLabel(String(selected.cells[0]??""),selected.cells[8],selected.cells[9],language),selected.cells[1],selected.cells[2]].join(" · ")
              :t("Pilih konfigurasi model pada tabel.")}</p>
            <div className="wo-draft-fields">
              <div className="wo-field">
                <label htmlFor={id+"-qty"}>{t("Target")} *</label>
                <input id={id+"-qty"} name="quantity" type="number" min="1" max="50000" step="1" required
                  aria-invalid={validation.invalidFields.includes("quantity")?"true":"false"}
                  aria-describedby={validation.invalidFields.includes("quantity")?errorId:undefined}/>
              </div>
              <div className="wo-field">
                <label htmlFor={id+"-mode"}>{t("Mode WO")}</label>
                <select id={id+"-mode"} name="mode" className="themed-picker">
                  <option value="Standard">Standard</option>
                  <option value="FixedQuantity">FixedQuantity</option>
                </select>
              </div>
              <div className="wo-field">
                <label htmlFor={id+"-mat"}>{t("Kuota material awal (barcode komponen)")}</label>
                <input id={id+"-mat"} name="material_qty" type="number" min="1" step="1"
                  aria-invalid={validation.invalidFields.includes("material_qty")?"true":"false"}
                  aria-describedby={validation.invalidFields.includes("material_qty")?errorId:undefined}/>
              </div>
              <div className="wo-field">
                <label htmlFor={id+"-exp"}>{t("Tanggal target selesai")}</label>
                <input id={id+"-exp"} name="expected_date" type="date" defaultValue={detail.expected_date??""}/>
              </div>
            </div>
          </fieldset>
          {errorText&&<p id={errorId} role="alert" className="alert pm-error">{t(errorText)}</p>}
          <div className="pm-footer">
            <PendingButton type="submit" className="primary" busy={command.busy} disabled={!selected||!canAllocate}>
              {t("Alokasikan barcode dan serial")}
            </PendingButton>
          </div>
        </form>
      </div>
    </details>
  </section>;
}
