import {useId,useLayoutEffect,useRef,useState,type FormEvent} from "react";
import {createPortal} from "react-dom";
import {useAccess} from "./RecordAccess";
import {RecordDialog} from "./RecordActions";
import {Icon} from "../Icon";
import {LoadStatus,PendingButton} from "../Feedback";
import {useI18n} from "../i18n/Language";
import {usePlanningData} from "../orders/planning";
import {useCommand} from "../orders/useEngineeringCommand";
import {choicePickerState,edgeWhitespaceDetail} from "../components/ProductAttributes";
import {fieldTypes} from "./ProductFieldEditor";
import {workOrderDraftsPath} from "../factoryModules";
import "./productMaster.css";
import "./workOrderDraft.css";

export type WorkOrderAttributeField={
  key:string;
  label:string;
  kind:"text"|"choice"|"number"|"count";
  unit?:string;
  required:boolean;
  options?:string[];
};
export type WorkOrderAttributeCatalog={
  version:number;
  fields:WorkOrderAttributeField[];
};

type AttributeDraft={
  key:string;
  keyTouched:boolean;
  label:string;
  kind:WorkOrderAttributeField["kind"];
  unit:string;
  required:boolean;
  options:string[];
  pending:string;
};

const keyPattern=/^[a-z][a-z0-9_]{0,47}$/;

function suggestAttributeKey(label:string):string{
  const slug=label.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"");
  if(!slug)return "";
  const prefixed=/^[a-z]/.test(slug)?slug:"attr_"+slug;
  return prefixed.slice(0,48);
}

export function WorkOrderAttributesManager(){
  const {t,number}=useI18n(),id=useId(),can=useAccess();
  const catalog=usePlanningData<WorkOrderAttributeCatalog>("planning/work-order-attributes");
  const [selected,setSelected]=useState<string|null>(null);
  const [query,setQuery]=useState("");
  const [mobileOpen,setMobileOpen]=useState(false);
  const [saved,setSaved]=useState("");
  const [remove,setRemove]=useState<WorkOrderAttributeField|null>(null);
  const drafts=useRef(new Map<string,AttributeDraft>());
  const removeTrigger=useRef<HTMLElement|null>(null);
  const noticeRef=useRef<HTMLParagraphElement>(null);
  const catalogHeading=useRef<HTMLHeadingElement>(null);
  const retryFocused=useRef(false);
  const pendingArchiveFocus=useRef(false);

  const source=catalog.data;
  const fields=source?.fields??[];
  const search=query.trim().toLocaleLowerCase();
  const field=selected===""?undefined:fields.find(f=>f.key===selected)??fields[0];
  const matches=fields.filter(f=>[f.key,f.label,t(f.label)].some(v=>v.toLocaleLowerCase().includes(search)));
  const canEdit=can("planning.edit");
  const canDelete=can("planning.delete");

  function selectField(key:string){
    setSelected(key);setMobileOpen(false);setSaved("");
  }

  useLayoutEffect(()=>{
    if(!retryFocused.current||catalog.error||!source)return;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement){
      retryFocused.current=false;return;
    }
    retryFocused.current=false;
    catalogHeading.current?.focus();
  },[catalog.error,source]);

  useLayoutEffect(()=>{
    if(!pendingArchiveFocus.current||!saved)return;
    pendingArchiveFocus.current=false;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement)return;
    (removeTrigger.current?.isConnected?removeTrigger.current:noticeRef.current)?.focus({preventScroll:true});
  },[saved,selected,source?.version]);

  return <div className="product-master">
    <section className="pm-toolbar" aria-labelledby={id+"heading"}>
      <div className="pm-family-switch">
        <strong id={id+"heading"}>{t("Konfigurasi Atribut WO")}</strong>
        {source&&<span className="pm-revision">{t("Revisi")} {number(source.version)}</span>}
        {!canEdit&&<span className="wo-draft-badge">{t("Hanya baca")}</span>}
      </div>
      <div className="pm-toolbar-actions">
        <a className="pm-link" href="#engineering/models/product-master">{t("Master Data Produk")}</a>
        <a className="secondary" href={"#"+workOrderDraftsPath}>{t("Draf WO")}</a>
        <button className="primary" type="button" disabled={!source||!canEdit} onClick={()=>selectField("")}>
          <Icon name="plus" size={15}/>{t("Tambah atribut")}
        </button>
      </div>
    </section>

    <p className="wo-draft-info">
      {t("Atur isian tambahan form draf WO di sini tanpa mengubah source atau skema database. Spesifikasi produk tetap dikelola di Master Data Produk.")}
    </p>

    {remove&&source&&<RecordDialog
      title="Arsipkan atribut"
      confirm="Arsipkan data"
      description="Atribut akan dihapus dari katalog WO baru. Dokumen WO lama tetap memakai definisi versinya sendiri."
      record={t(remove.label)}
      path="planning/work-order-attributes"
      payload={{action:"remove_field",version:source.version,key:remove.key}}
      finalFocus={removeTrigger}
      fallbackFocus={noticeRef}
      close={()=>setRemove(null)}
      saved={()=>{
        pendingArchiveFocus.current=true;
        drafts.current.delete(JSON.stringify(remove));
        const fallback=source.fields.find(f=>f.key!==remove.key)?.key??"";
        selectField(fallback);
        setRemove(null);
        catalog.refresh();
        setSaved("Perubahan tercatat.");
      }}
    />}

    {saved&&<p ref={noticeRef} tabIndex={-1} role="status" className="notice pm-notice"><Icon name="pass" size={17}/>{t(saved)}</p>}

    {catalog.error ? <div className="alert"><span role="alert">{t(catalog.error)}</span>{" "}
      <button type="button" aria-busy={catalog.refreshing||undefined} aria-disabled={catalog.refreshing||undefined}
        onFocus={()=>{retryFocused.current=true;}}
        onBlur={e=>{if(e.currentTarget.isConnected)retryFocused.current=false;}}
        onClick={()=>{if(!catalog.refreshing)catalog.refresh();}}>
        {catalog.refreshing&&<span className="activity-spinner" aria-hidden="true"/>}
        {t("Coba lagi")}
      </button></div> :
      !source ? <LoadStatus label="Memuat katalog atribut WO…"/> :
      <div className="pm-workbench">
        <aside className="pm-catalog" aria-labelledby={id+"catalog"}>
          <header className="pm-catalog-head">
            <h2 id={id+"catalog"} ref={catalogHeading} tabIndex={-1}>{t("Atribut")} <span>{number(fields.length)}</span></h2>
            <button className="pm-add" disabled={!canEdit} type="button" aria-label={t("Tambah atribut")} title={t("Tambah atribut")} onClick={()=>selectField("")}>
              <Icon name="plus" size={17}/>
            </button>
          </header>
          <button className="pm-mobile-picker" type="button" aria-expanded={mobileOpen} aria-controls={id+"browse"} onClick={()=>setMobileOpen(!mobileOpen)}>
            {field?t(field.label):t("Tambah atribut")}<Icon name="chevron" size={15}/>
          </button>
          <div className="pm-browse" data-open={mobileOpen} id={id+"browse"}>
            <label className="pm-search" htmlFor={id+"search"}><Icon name="search" size={15}/><span className="sr-only">{t("Cari atribut")}</span>
              <input id={id+"search"} type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("Cari atribut")}/>
            </label>
            <ul className="pm-list">{matches.map(f=><li key={f.key}>
              <button type="button" aria-current={f.key===field?.key?"true":undefined} onClick={()=>selectField(f.key)}>
                <span className="pm-row-type" aria-hidden="true"><Icon name={fieldTypes[f.kind].icon} size={15}/></span>
                <span>{t(f.label)}</span>
                {f.key===field?.key&&<span className="pm-selected-mark" aria-hidden="true"/>}
              </button>
            </li>)}</ul>
            {!matches.length&&<p className="pm-empty">{t(query?"Atribut tidak ditemukan.":"Belum ada atribut.")}</p>}
          </div>
        </aside>
        <WorkOrderAttributeEditor
          key={source.version+":"+(field?.key??"new")}
          catalog={source}
          field={field}
          drafts={drafts.current}
          editable={canEdit}
          remove={field&&canDelete?()=>{
            removeTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
            setRemove(field);
          }:undefined}
          onEdit={()=>setSaved("")}
          retry={catalog.refresh}
          saved={key=>{
            setQuery("");
            selectField(key);
            setSaved("Atribut WO tersimpan.");
            catalog.refresh();
          }}
        />
      </div>}
  </div>;
}

type EditorProps={
  catalog:WorkOrderAttributeCatalog;
  field?:WorkOrderAttributeField;
  drafts:Map<string,AttributeDraft>;
  editable:boolean;
  remove?:()=>void;
  onEdit:()=>void;
  retry:()=>void;
  saved:(key:string)=>void;
};

function WorkOrderAttributeEditor({catalog,field,drafts,editable,remove,onEdit,retry,saved}:EditorProps){
  const {t,number}=useI18n(),id=useId(),command=useCommand();
  const cacheKey=JSON.stringify(field??null);
  const initial:AttributeDraft={
    key:field?.key??"",
    keyTouched:Boolean(field),
    label:field?.label??"",
    kind:field?.kind??"text",
    unit:field?.unit??"",
    required:field?.required??false,
    options:field?.options??[],
    pending:"",
  };
  const [draft,setDraft]=useState<AttributeDraft>(()=>drafts.get(cacheKey)??initial);
  const [validationError,setValidationError]=useState("");
  const [invalidField,setInvalidField]=useState<"label"|"key"|"options"|"">("");
  const [failedSave,setFailedSave]=useState(false);
  const [resetVersion,setResetVersion]=useState(0);
  const labelInput=useRef<HTMLInputElement>(null);
  const keyInput=useRef<HTMLInputElement>(null);
  const optionInput=useRef<HTMLInputElement>(null);

  const dirty=JSON.stringify(draft)!==JSON.stringify(initial);

  function edit(patch:Partial<AttributeDraft>){
    const next={...draft,...patch};
    if(!field&&"label" in patch&&!next.keyTouched){
      next.key=suggestAttributeKey(next.label);
    }
    if("label" in patch&&invalidField==="label"&&next.label.trim()){setInvalidField("");setValidationError("");}
    if("key" in patch&&invalidField==="key"&&keyPattern.test(next.key.trim())){setInvalidField("");setValidationError("");}
    if(("options" in patch||"pending" in patch||"kind" in patch)&&invalidField==="options"){setInvalidField("");setValidationError("");}
    drafts.set(cacheKey,next);
    setDraft(next);
    setFailedSave(false);
    onEdit();
  }

  function reset(){
    drafts.delete(cacheKey);
    setDraft(initial);
    setValidationError("");
    setInvalidField("");
    setFailedSave(false);
    setResetVersion(n=>n+1);
  }

  function failField(target:"label"|"key"|"options",message:string){
    setInvalidField(target);
    setValidationError(message);
    if(target==="label")labelInput.current?.focus();
    else if(target==="key")keyInput.current?.focus();
    else optionInput.current?.focus();
  }

  function includePending(){
    const items=draft.pending.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(new Set(items).size!==items.length||items.some(item=>draft.options.some(existing=>existing.trim()===item))){
      failField("options","Pilihan tersebut sudah ada.");
      return;
    }
    const choices=[...draft.options.map(item=>item.trim()),...items];
    if(choices.length>100||choices.some(item=>!item||item.length>100)){
      failField("options","Periksa jenis isian dan daftar pilihan atribut.");
      return;
    }
    return choices;
  }

  function addOption(){
    const options=includePending();
    if(options){
      edit({options,pending:""});
      optionInput.current?.focus();
    }
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!editable||command.busy)return;
    const trimmedLabel=draft.label.trim();
    if(!trimmedLabel||trimmedLabel.length>100){
      failField("label","Periksa definisi atau nilai atribut WO.");
      return;
    }
    const normalizedKey=(field?field.key:draft.key).trim();
    if(!keyPattern.test(normalizedKey)){
      failField("key","Gunakan huruf kecil, angka, atau garis bawah.");
      return;
    }
    if(!field&&catalog.fields.some(f=>f.key===normalizedKey)){
      failField("key","Kode atribut sudah digunakan. Pilih atribut tersebut untuk mengubahnya.");
      return;
    }
    const options=draft.kind==="choice"?includePending():[];
    if(!options)return;
    if(draft.kind==="choice"&&!options.length){
      failField("options","Aktifkan sedikitnya satu pilihan.");
      return;
    }
    const unit=draft.unit.trim();
    const payloadField={
      key:normalizedKey,
      label:trimmedLabel,
      kind:draft.kind,
      ...(unit?{unit}:{}),
      required:draft.required,
      ...(draft.kind==="choice"?{options}:{}),
    };
    setValidationError("");
    setInvalidField("");
    try{
      await command.run<WorkOrderAttributeCatalog>("planning/work-order-attributes",{
        action:"field",
        version:catalog.version,
        field:payloadField,
      });
      drafts.delete(cacheKey);
      saved(normalizedKey);
    }catch{
      setFailedSave(true);
    }
  }

  const errorText=validationError||(failedSave?command.error:"");

  return <form className="pm-editor form-reveal" onSubmit={submit} noValidate aria-labelledby={id+"title"} aria-describedby={id+"purpose"}>
    <header className="pm-editor-head">
      <span className="pm-editor-icon"><Icon name={fieldTypes[draft.kind].icon} size={23}/></span>
      <div>
        <h2 id={id+"title"}>{field?t(field.label):t("Tambah atribut")}</h2>
        {field&&<div className="pm-metadata">
          <code>{field.key}</code>
          <span>{t(fieldTypes[field.kind].label)}</span>
          {field.unit&&<span>{field.unit}</span>}
        </div>}
        <p id={id+"purpose"} className="pm-purpose">
          {t("Perubahan katalog meningkatkan versi atribut WO baru. Draf atau WO lama tetap menggunakan definisi versi yang tersimpan pada dokumennya.")}
        </p>
      </div>
    </header>

    <fieldset className="pm-editor-body pm-editable-fields" disabled={!editable}>
      <div className="pm-pair">
        <div className="wo-field">
          <label htmlFor={id+"label"}>{t("Nama atribut")} *</label>
          <input
            ref={labelInput}
            id={id+"label"}
            name="label"
            value={draft.label}
            required
            maxLength={100}
            aria-invalid={invalidField==="label"?"true":"false"}
            aria-describedby={id+"label-help"+(invalidField==="label"?" "+id+"error":"")}
            onChange={e=>edit({label:e.target.value})}
          />
          <small id={id+"label-help"}>{t("Label yang tampil pada form Draf WO.")}</small>
        </div>

        {!field ? <div className="wo-field">
          <label htmlFor={id+"key"}>{t("Kode atribut")} *</label>
          <input
            ref={keyInput}
            id={id+"key"}
            name="key"
            value={draft.key}
            required
            maxLength={48}
            pattern="^[a-z][a-z0-9_]{0,47}$"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={invalidField==="key"?"true":"false"}
            aria-describedby={id+"key-help"+(invalidField==="key"?" "+id+"error":"")}
            onChange={e=>edit({key:e.target.value,keyTouched:true})}
          />
          <small id={id+"key-help"}>{t("Gunakan huruf kecil, angka, atau garis bawah.")}</small>
        </div> : <div className="wo-field">
          <label htmlFor={id+"key-readonly"}>{t("Kode atribut")}</label>
          <input id={id+"key-readonly"} value={field.key} readOnly aria-describedby={id+"key-fixed-help"}/>
          <small id={id+"key-fixed-help"}>{t("Kode atribut tetap agar nilai tersimpan pada dokumen tetap terbaca.")}</small>
        </div>}

        <div className="wo-field">
          <label htmlFor={id+"kind"}>{t("Jenis isian")}</label>
          <select id={id+"kind"} name="kind" className="themed-picker" value={draft.kind}
            onChange={e=>edit({kind:e.target.value as WorkOrderAttributeField["kind"]})}>
            {Object.entries(fieldTypes).map(([v,kind])=><option key={v} value={v}>{t(kind.label)}</option>)}
          </select>
        </div>

        <div className="wo-field">
          <label htmlFor={id+"unit"}>{t("Satuan")}</label>
          <input id={id+"unit"} name="unit" value={draft.unit} maxLength={30} aria-describedby={id+"unit-help"}
            onChange={e=>edit({unit:e.target.value})}/>
          <small id={id+"unit-help"}>{t("Contoh satuan adalah V atau A. Kosongkan jika atribut tidak memiliki satuan.")}</small>
        </div>
      </div>

      {draft.kind==="choice"&&<fieldset className="pm-options">
        <legend>{t("Pilihan aktif")}</legend>
        <div className="pm-chips">
          {draft.options.map(value=>{
            const edgeDetail=edgeWhitespaceDetail(value,t,number);
            return <span className="pm-chip" key={value} data-edge-space={edgeDetail?"true":undefined}>
              <span className="pm-chip-text">{value}</span>
              {edgeDetail&&<span className="pm-edge-note">{edgeDetail}</span>}
              <button type="button"
                aria-label={t("Keluarkan pilihan {value}",{value})}
                onClick={()=>edit({options:draft.options.filter(v=>v!==value)})}>
                <Icon name="close" size={13}/>
              </button>
            </span>;
          })}
        </div>
        {/* Keep implicit submission from committing the attribute while the IME confirms a choice. */}
        {createPortal(<form id={id+"-option-entry"} hidden onSubmit={e=>{e.preventDefault();e.stopPropagation();}}/>,document.body)}
        <div className="pm-option-entry">
          <input
            form={id+"-option-entry"}
            aria-label={t("Pilihan baru")}
            ref={optionInput}
            placeholder={t("Pilihan baru")}
            value={draft.pending}
            aria-invalid={invalidField==="options"?"true":"false"}
            aria-describedby={invalidField==="options"?id+"error":undefined}
            onChange={e=>edit({pending:e.target.value})}
            onKeyDown={e=>{
              if(e.key!=="Enter"||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
              e.preventDefault();
              if(draft.pending.trim())addOption();
            }}
          />
          <button type="button" className="secondary" disabled={!draft.pending.trim()} onClick={addOption}>
            <Icon name="plus" size={15}/>{t("Tambah")}
          </button>
        </div>
      </fieldset>}

      <div className="pm-rule">
        <div>
          <strong>{t("Wajib diisi")}</strong>
          <small>{t("Berlaku saat menyimpan draf WO yang memakai versi katalog ini.")}</small>
        </div>
        <label className="pm-toggle">
          <input type="checkbox" {...{switch:""}} name="required" role="switch" aria-label={t("Wajib diisi")}
            checked={draft.required} onChange={e=>edit({required:e.target.checked})}/>
          <span aria-hidden="true"/>
        </label>
      </div>

      <details key={resetVersion} className="pm-preview">
        <summary><Icon name="preview" size={16}/>{t("Pratinjau di Draf WO")}<Icon name="chevron" size={14}/></summary>
        <div className="pm-preview-content">
          <span>{draft.label.trim()||t("Nama atribut")}{draft.unit?" ("+draft.unit+")":""}{draft.required?" *":""}</span>
          {draft.kind==="choice" ? <select aria-label={t("Pratinjau di Draf WO")} className="themed-picker" defaultValue="">
            <option value="">{t("Pilih…")}</option>
            {choicePickerState(draft.options,"",t,number).options.map(option=><option key={option.key} value={option.value}>{option.label}</option>)}
          </select> :
            <input aria-label={t("Pratinjau di Draf WO")} readOnly value="" type={draft.kind==="text"?"text":"number"}/>}
        </div>
      </details>
    </fieldset>

    {errorText&&<p id={id+"error"} role="alert" className="alert pm-error">
      {t(errorText)}{" "}
      {failedSave&&<button type="button" onClick={retry}>{t("Muat ulang")}</button>}
    </p>}

    <footer className="pm-footer">
      {remove&&<button type="button" className="pm-link pm-archive" onClick={remove}>{t("Arsipkan atribut")}</button>}
      {dirty&&<button type="button" className="pm-link" disabled={command.busy} onClick={reset}>{t("Batalkan perubahan")}</button>}
      <PendingButton type="submit" className="primary" busy={command.busy} disabled={!editable||(!!field&&!dirty)}>
        {t("Simpan atribut")}
      </PendingButton>
    </footer>
  </form>;
}
