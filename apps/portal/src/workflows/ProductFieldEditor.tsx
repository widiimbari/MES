import {useId,useLayoutEffect,useRef,useState,type FormEvent} from "react";
import {createPortal} from "react-dom";
import {Icon} from "../Icon";
import {PendingButton} from "../Feedback";
import {useI18n} from "../i18n/Language";
import {useCommand} from "../orders/useEngineeringCommand";
import {choicePickerState,edgeWhitespaceDetail,type ChoiceList,type ProductFamily,type ProductField} from "../components/ProductAttributes";
import {fieldHelp} from "./productFieldHelp";

export const fieldTypes={
  text:{label:"Teks",icon:"textField"},number:{label:"Angka",icon:"numericField"},
  count:{label:"Bilangan bulat",icon:"numericField"},choice:{label:"Daftar pilihan",icon:"listField"},
} as const;
export type AttributeDraft={
  label:string|null;kind:ProductField["kind"];unit:string;required:boolean;options:string[];choice_list_id:string;pending:string;
};
type Props={
  family:ProductFamily;field?:ProductField;choiceLists?:readonly ChoiceList[];drafts:Map<string,AttributeDraft>;onEdit:()=>void;
  catalogError?:string;catalogRefreshing?:boolean;retryCatalog:()=>void;
  onManageLists?:(listId?:string)=>void;editable:boolean;remove?:()=>void;retry:()=>void;saved:(key:string)=>void;
};

export function ProductFieldEditor({family,field,choiceLists=[],catalogError,catalogRefreshing=false,retryCatalog,drafts,onEdit,onManageLists,retry,saved,editable,remove}:Props){
  const {t,number}=useI18n(),id=useId(),command=useCommand();
  const cacheKey=family.code+":"+JSON.stringify(field??null);
  const initial:AttributeDraft={label:null,kind:field?.kind??"text",unit:field?.unit??"",
    required:field?.required??false,options:field?.options??[],choice_list_id:field?.choice_list_id??"",pending:""};
  const [draft,setDraft]=useState(()=>drafts.get(cacheKey)??initial);
  const [optionError,setOptionError]=useState("");
  const [resetVersion,setResetVersion]=useState(0),[failedSave,setFailedSave]=useState(false);
  const firstChoice=useRef<HTMLInputElement>(null);
  const optionInput=useRef<HTMLInputElement>(null);
  const choiceListSelect=useRef<HTMLSelectElement>(null);
  const catalogStatus=useRef<HTMLParagraphElement>(null);
  const editorHeading=useRef<HTMLHeadingElement>(null);
  const retryCatalogFocused=useRef(false);
  const [prevCatalogError,setPrevCatalogError]=useState(catalogError);
  const [catalogRecovered,setCatalogRecovered]=useState(false);
  if(prevCatalogError!==catalogError){
    setPrevCatalogError(catalogError);
    setCatalogRecovered(Boolean(prevCatalogError&&!catalogError));
  }
  const label=draft.label??(field?t(field.label):"");
  const dirty=JSON.stringify(draft)!==JSON.stringify(initial);
  const canUseList=!field?.allowed&&(draft.kind==="text"||draft.kind==="choice");
  const linkedList=canUseList&&draft.choice_list_id?choiceLists.find(item=>item.id===draft.choice_list_id):undefined;
  const previewOptions=canUseList&&draft.choice_list_id?(linkedList?.items??[]):draft.options;
  const previewAsSelect=draft.kind==="choice"||(canUseList&&!!draft.choice_list_id);

  useLayoutEffect(()=>{
    if(!catalogRecovered||!canUseList||!retryCatalogFocused.current)return;
    retryCatalogFocused.current=false;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement)return;
    const target=editable&&choiceListSelect.current&&!choiceListSelect.current.disabled
      ? choiceListSelect.current
      : (catalogStatus.current??editorHeading.current);
    target?.focus();
  },[catalogRecovered,canUseList,editable]);
  function edit(patch:Partial<AttributeDraft>){
    const next={...draft,...patch};
    if(patch.kind&&patch.kind!=="text"&&patch.kind!=="choice")next.choice_list_id="";
    if("options" in patch||"pending" in patch||"kind" in patch||"choice_list_id" in patch)setOptionError("");
    drafts.set(cacheKey,next);setDraft(next);setFailedSave(false);setCatalogRecovered(false);onEdit();
  }
  function reset(){drafts.delete(cacheKey);setDraft(initial);setOptionError("");setFailedSave(false);setCatalogRecovered(false);setResetVersion(n=>n+1);}
  function invalidOptions(message:string){setOptionError(message);(optionInput.current??firstChoice.current)?.focus();}
  function includePending(){
    const items=draft.pending.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(new Set(items).size!==items.length||items.some(item=>draft.options.some(existing=>existing.trim()===item))){invalidOptions("Pilihan tersebut sudah ada.");return;}
    const choices=[...draft.options,...items];
    if(choices.length>100||choices.some(item=>item.length>100)){invalidOptions("Periksa jenis isian dan daftar pilihan atribut.");return;}
    return choices;
  }
  function addOption(){const options=includePending();if(options){edit({options,pending:""});optionInput.current?.focus();}}
  function changeChoiceList(choice_list_id:string){
    if(draft.pending.trim()){
      const options=includePending();
      if(!options)return;
      edit({choice_list_id,options,pending:""});
      return;
    }
    edit({choice_list_id});
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const usesLinkedList=canUseList&&!!draft.choice_list_id;
    const options=draft.kind==="choice" ? (usesLinkedList ? draft.options : includePending()) : [];
    if(!options)return;
    if(draft.kind==="choice"&&!usesLinkedList&&!options.length){invalidOptions("Aktifkan sedikitnya satu pilihan.");return;}
    const listPatch=usesLinkedList?{choice_list_id:draft.choice_list_id}:field?.choice_list_id?{choice_list_id:null}:{};
    try{
      const result=await command.run<{key:string}>("engineering/product-master",{action:"field",code:family.code,version:family.version,
        field:{key:field?.key,label:(draft.label??field?.label??"").trim(),kind:draft.kind,unit:draft.unit.trim(),required:draft.required,options,...listPatch}});
      drafts.delete(cacheKey);saved(result.key);
    }catch{setFailedSave(true);}
  }
  function optionLabel(value:string){
    if(!field?.core)return value;
    if(field?.key==="phases")return t("{value} fase",{value});
    return field.key==="serial_family"&&value==="NON_STS"?"Non-STS":value;
  }
  const catalogFeedback=canUseList&&catalogError&&<div className={editable?"alert":"alert pm-catalog-block"}>
    <span role="alert" id={id+"catalog-error"}>{t("Daftar pilihan")} · {t(catalogError)}</span>{" "}
    <button type="button" aria-busy={catalogRefreshing||undefined} aria-disabled={catalogRefreshing||undefined}
      onFocus={()=>{retryCatalogFocused.current=true;}}
      onBlur={e=>{if(e.currentTarget.isConnected)retryCatalogFocused.current=false;}}
      onClick={()=>{if(!catalogRefreshing)retryCatalog();}}>
      {catalogRefreshing&&<span className="activity-spinner" aria-hidden="true"/>}
      {t("Coba lagi")}
    </button>
  </div>;
  const catalogNotice=canUseList&&<div className={editable?"pm-catalog-live":"pm-catalog-live pm-catalog-block"} role="status" aria-atomic="true">
    {catalogRecovered&&!catalogError&&<p ref={catalogStatus} tabIndex={-1} className="notice pm-catalog-status">{t("Daftar pilihan telah dimuat ulang.")}</p>}
  </div>;
  return <form className="pm-editor form-reveal" onSubmit={submit} aria-labelledby={id+"title"} aria-describedby={id+"purpose"}>
    <header className="pm-editor-head">
      <span className="pm-editor-icon"><Icon name={previewAsSelect?"listField":fieldTypes[draft.kind].icon} size={23}/></span>
      <div><h2 id={id+"title"} ref={editorHeading} tabIndex={-1}>{field?t(field.label):t("Tambah atribut")}</h2>
        {field&&<div className="pm-metadata"><span>{t(fieldTypes[field.kind].label)}</span>{field.unit&&<span>{field.unit}</span>}{linkedList&&<span>{linkedList.name}</span>}</div>}
        <p id={id+"purpose"} className="pm-purpose">{t(fieldHelp(family.code,field,draft.kind))}</p></div>
    </header>
    {!editable&&catalogFeedback}
    {!editable&&catalogNotice}
    <fieldset className="pm-editor-body pm-editable-fields" disabled={!editable}>
      <div className="pm-pair">
        <label className={!field||field.core?"pm-span":undefined} htmlFor={id+"name"}>{t("Nama atribut")}
          <input id={id+"name"} name="label" value={label} required maxLength={100} aria-describedby={id+"label-help"} onChange={e=>edit({label:e.target.value})}/>
          <small id={id+"label-help"}>{t("Label yang akan dilihat Engineer saat mengisi model.")}</small></label>
        {!field&&<label htmlFor={id+"kind"}>{t("Jenis isian")}<select id={id+"kind"} className="themed-picker" value={draft.kind}
          onChange={e=>edit({kind:e.target.value as ProductField["kind"]})}>{Object.entries(fieldTypes).map(([v,kind])=><option key={v} value={v}>{t(kind.label)}</option>)}</select></label>}
        {!field?.core&&<label htmlFor={id+"unit"}>{t("Satuan")}<input id={id+"unit"} name="unit" value={draft.unit} maxLength={30} aria-describedby={id+"unit-help"} onChange={e=>edit({unit:e.target.value})}/>
          <small id={id+"unit-help"}>{t("Contoh satuan adalah V atau A. Kosongkan jika atribut tidak memiliki satuan.")}</small></label>}
        {canUseList&&<div className="pm-span pm-source-picker">
          <label htmlFor={id+"choice-list"}>{t("Sumber daftar pilihan")}
            <select ref={choiceListSelect} id={id+"choice-list"} name="choice_list_id" className="themed-picker" value={draft.choice_list_id}
              aria-describedby={id+"choice-list-help"+(catalogError?" "+id+"catalog-error":"")} onChange={e=>changeChoiceList(e.target.value)}>
              <option value="">{t(draft.kind==="choice"?"Pilihan khusus atribut ini (inline)":"Teks bebas (tanpa daftar)")}</option>
              {choiceLists.map(list=><option key={list.id} value={list.id}>{list.name} ({number(list.items.length)})</option>)}
              {draft.choice_list_id&&!linkedList&&<option value={draft.choice_list_id}>{draft.choice_list_id}</option>}
            </select>
            <small id={id+"choice-list-help"}>{t("Pilih daftar dari Master Data agar kolom ini tampil sebagai pilihan dropdown di Form Model Produk.")}</small>
          </label>
          {editable&&catalogFeedback}
          {editable&&catalogNotice}
          {onManageLists&&<button type="button" className="pm-link" onClick={()=>onManageLists(draft.choice_list_id||undefined)}>{t("Kelola daftar pilihan")}</button>}
        </div>}
      </div>
      {canUseList&&draft.choice_list_id&&linkedList&&<div className="pm-linked-box">
        <div className="pm-linked-head"><strong>{linkedList?.name??draft.choice_list_id}</strong><span>{t("{count} nilai aktif",{count:number(linkedList?.items.length??0)})}</span></div>
        {linkedList?.items.length?<div className="pm-chips">{linkedList.items.map(value=>{const edgeDetail=edgeWhitespaceDetail(value,t,number);return <span className="pm-chip" key={value} data-edge-space={edgeDetail?"true":undefined}><span className="pm-chip-text">{value}</span>{edgeDetail&&<span className="pm-edge-note">{edgeDetail}</span>}</span>;})}</div>:
          <p className="pm-empty">{t("Daftar pilihan ini belum memiliki nilai.")}</p>}
      </div>}
      {draft.kind==="choice"&&!draft.choice_list_id&&<fieldset className="pm-options"><legend>{t("Pilihan aktif")}</legend>
        {field?.allowed?<div className="pm-checks">{field.allowed.map((value,index)=><label key={value} className="pm-choice" data-active={draft.options.includes(value)}>
          <input ref={index===0?firstChoice:undefined} type="checkbox" checked={draft.options.includes(value)} aria-describedby={optionError?id+"error":undefined} onChange={e=>edit({options:e.target.checked?[...draft.options,value]:draft.options.filter(v=>v!==value)})}/>
          <span>{optionLabel(value)}</span></label>)}</div>:
          <><div className="pm-chips">{draft.options.map(value=>{const edgeDetail=edgeWhitespaceDetail(value,t,number);return <span className="pm-chip" key={value} data-edge-space={edgeDetail?"true":undefined}><span className="pm-chip-text">{value}</span>{edgeDetail&&<span className="pm-edge-note">{edgeDetail}</span>}<button type="button"
            aria-label={edgeDetail?t("Keluarkan pilihan {value} ({detail})",{value:value.trim()||value,detail:edgeDetail}):t("Keluarkan pilihan {value}",{value})} onClick={()=>edit({options:draft.options.filter(v=>v!==value)})}><Icon name="close" size={13}/></button></span>;})}</div>
            {/* Keep implicit submission from committing the attribute while the IME confirms a choice. */}
            {createPortal(<form id={id+"-option-entry"} hidden onSubmit={e=>{e.preventDefault();e.stopPropagation();}}/>,document.body)}
            <div className="pm-option-entry"><input form={id+"-option-entry"} aria-label={t("Pilihan baru")} ref={optionInput} placeholder={t("Pilihan baru")} value={draft.pending}
              aria-invalid={Boolean(optionError)||undefined} aria-describedby={optionError?id+"error":undefined}
              onChange={e=>edit({pending:e.target.value})} onKeyDown={e=>{
                if(e.key!=="Enter"||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
                e.preventDefault();
                if(draft.pending.trim())addOption();
              }}/>
              <button type="button" className="secondary" disabled={!draft.pending.trim()} onClick={addOption}><Icon name="plus" size={15}/>{t("Tambah")}</button></div></>}
      </fieldset>}
      <div className="pm-rule"><div><strong>{t("Wajib diisi")}</strong><small>{t("Berlaku saat menyimpan model produk.")}</small></div>
        {field?.fixed_required?<span className="pm-fixed"><Icon name="lock" size={14}/>{t("Selalu wajib")}</span>:
        <label className="pm-toggle"><input type="checkbox" {...{switch:""}} name="required" role="switch" aria-label={t("Wajib diisi")} checked={draft.required} onChange={e=>edit({required:e.target.checked})}/><span aria-hidden="true"/></label>}
      </div>
      <details key={resetVersion} className="pm-preview"><summary><Icon name="preview" size={16}/>{t("Pratinjau di Model Produk")}<Icon name="chevron" size={14}/></summary>
        <div className="pm-preview-content"><span>{label.trim()||t("Nama atribut")}{draft.unit?" ("+draft.unit+")":""}{draft.required?" *":""}</span>
          {previewAsSelect?<select aria-label={t("Pratinjau di Model Produk")} className="themed-picker" defaultValue="">
            <option value="">{t("Pilih…")}</option>{choicePickerState(previewOptions,"",t,number).options.map(option=><option key={option.key} value={option.value}>{option.label===option.key?optionLabel(option.key):option.label}</option>)}</select>:
            <input aria-label={t("Pratinjau di Model Produk")} readOnly value="" type={draft.kind==="text"?"text":"number"}/>}</div>
      </details>
    </fieldset>
    {(optionError||failedSave)&&<p id={id+"error"} role="alert" className="alert pm-error">{t(optionError||command.error)} {failedSave&&<button type="button" onClick={retry}>{t("Muat ulang")}</button>}</p>}
    <footer className="pm-footer">{remove&&<button type="button" className="pm-link pm-archive" onClick={remove}>{t("Arsipkan atribut")}</button>}{dirty&&<button type="button" className="pm-link" disabled={command.busy} onClick={reset}>{t("Batalkan perubahan")}</button>}
      <PendingButton className="primary" busy={command.busy} disabled={!editable||(!!field&&!dirty)}>{t("Simpan atribut")}</PendingButton></footer>
  </form>;
}
