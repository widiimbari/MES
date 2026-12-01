import {useId,useLayoutEffect,useRef,useState,type FormEvent,type RefObject} from "react";
import {Dialog} from "@base-ui/react/dialog";
import {useAccess} from "./RecordAccess";
import {RecordDialog} from "./RecordActions";
import {Icon} from "../Icon";
import {LoadStatus,PendingButton} from "../Feedback";
import {useI18n} from "../i18n/Language";
import {usePlanningData} from "../orders/planning";
import {useCommand} from "../orders/useEngineeringCommand";
import {meterFamily,type ChoiceList,type FamilySummary,type ProductFamily} from "../components/ProductAttributes";
import {ProductFieldEditor,fieldTypes,type AttributeDraft} from "./ProductFieldEditor";
import {ProductMasterGuide} from "./ProductMasterGuide";
import {ChoiceListManager} from "./ChoiceListManager";
import "./productMaster.css";

type FamilyAction="create"|"rename";

export function ProductMaster(){
  const {t,number}=useI18n(),id=useId(),can=useAccess();
  const [view,setView]=useState<"attributes"|"lists">("attributes");
  const [focusListId,setFocusListId]=useState<string|null>(null);
  const [remove,setRemove]=useState<"family"|"field"|null>(null);
  const families=usePlanningData<FamilySummary[]>("engineering/product-families");
  const choiceLists=usePlanningData<ChoiceList[]>("engineering/choice-lists");
  const [code,setCode]=useState(meterFamily),[action,setAction]=useState<FamilyAction|null>(null);
  const [guideOpen,setGuideOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null),removeTrigger=useRef<HTMLElement|null>(null),guideButton=useRef<HTMLButtonElement>(null),noticeRef=useRef<HTMLParagraphElement>(null);
  const pendingArchiveFocus=useRef(false);
  const catalogHeading=useRef<HTMLHeadingElement>(null),familyRetryFocused=useRef(false);
  const family=usePlanningData<ProductFamily>("engineering/product-families/"+encodeURIComponent(code));
  const [selected,setSelected]=useState<string|null>(null),[query,setQuery]=useState("");
  const [mobileOpen,setMobileOpen]=useState(false),[saved,setSaved]=useState("");
  const drafts=useRef(new Map<string,AttributeDraft>());
  const source=family.data,fields=source?.fields??[];
  const search=query.trim().toLocaleLowerCase();
  const field=selected===""?undefined:fields.find(f=>f.key===selected)??fields[0];
  const matches=fields.filter(f=>[f.key,f.label,t(f.label)].some(v=>v.toLocaleLowerCase().includes(search)));
  function openFamily(next:string){
    setCode(next);setSelected(null);setQuery("");setAction(null);setMobileOpen(false);setSaved("");
  }
  function selectField(key:string){
    setSelected(key);setMobileOpen(false);setSaved("");
  }
  function openLists(listId?:string){
    setFocusListId(listId??null);setView("lists");setSaved("");
  }
  const familyRefreshing=families.refreshing||family.refreshing;
  useLayoutEffect(()=>{
    if(!familyRetryFocused.current||families.error||family.error)return;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement){
      familyRetryFocused.current=false;return;
    }
    if(!source)return;
    familyRetryFocused.current=false;
    catalogHeading.current?.focus();
  },[families.error,family.error,source]);
  useLayoutEffect(()=>{
    if(!pendingArchiveFocus.current||!saved)return;
    pendingArchiveFocus.current=false;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement)return;
    (removeTrigger.current?.isConnected?removeTrigger.current:noticeRef.current)?.focus({preventScroll:true});
  },[saved,code,selected,source?.version]);
  function retry(){family.refresh();families.refresh();choiceLists.refresh();}
  return <div className="product-master">
    <section className="pm-toolbar" aria-labelledby={id+"family"}>
      <div className="pm-family-switch">
        <div className="pm-view-switch" role="group" aria-label={t("Tampilan Master Data")}>
          <button type="button" aria-pressed={view==="attributes"} onClick={()=>{setView("attributes");setSaved("");}}>{t("Atribut keluarga")}</button>
          <button type="button" aria-pressed={view==="lists"} onClick={()=>{setView("lists");setSaved("");}}>{t("Daftar pilihan")}{choiceLists.data?` (${number(choiceLists.data.length)})`:""}</button>
        </div>
        {view==="attributes"&&<><label id={id+"family"} htmlFor={id+"select"}>{t("Keluarga produk")}</label>
        <div className="pm-family-control"><Icon name="units" size={17}/>
          <select id={id+"select"} value={code} disabled={!families.data?.length}
            onChange={event=>openFamily(event.target.value)}>
            {families.data?.map(item=><option key={item.code} value={item.code}>{item.name}</option>)}
          </select><Icon name="chevron" size={15}/>
        </div>
        {source&&<span className="pm-revision">{t("Revisi")} {number(source.version)}</span>}</>}
        {view==="lists"&&<span id={id+"family"} className="sr-only">{t("Daftar pilihan")}</span>}
      </div>
      <div className="pm-toolbar-actions">
        <button ref={guideButton} className="pm-link pm-guide-trigger" type="button" aria-expanded={guideOpen} aria-controls={id+"guide"} onClick={()=>setGuideOpen(!guideOpen)}>
          <Icon name="guide" size={16}/>{t("Panduan")}</button>
        {view==="attributes"&&<>
          <button className="pm-link" type="button" aria-haspopup="dialog" disabled={!source||!can("engineering.edit")} onClick={event=>{trigger.current=event.currentTarget;setAction("rename");setSaved("");}}>{t("Ubah nama keluarga")}</button>
          {source&&can("engineering.delete")&&!["ELECTRICITY_METER","DCU"].includes(code)&&<button className="pm-link" type="button" onClick={event=>{removeTrigger.current=event.currentTarget;setRemove("family");}}>{t("Arsipkan keluarga")}</button>}
          <button className="secondary" disabled={!can("engineering.create")} type="button" aria-haspopup="dialog" onClick={event=>{trigger.current=event.currentTarget;setAction("create");setSaved("");}}><Icon name="plus" size={15}/>{t("Tambah keluarga")}</button>
        </>}
      </div>
    </section>
    <section id={id+"guide"} hidden={!guideOpen} aria-label={t("Panduan Master Data Produk")}>
      {guideOpen&&<ProductMasterGuide close={()=>{setGuideOpen(false);guideButton.current?.focus();}}/>}
    </section>
    {remove&&source&&<RecordDialog title={remove==="family"?"Arsipkan keluarga":"Arsipkan atribut"} confirm="Arsipkan data" description="Data akan dikeluarkan dari daftar aktif. Riwayatnya tetap tersimpan." record={remove==="family"?source.name:t(field?.label??"")} path="engineering/product-master" payload={{action:remove==="family"?"archive":"remove_field",code,version:source.version,key:field?.key}} finalFocus={removeTrigger} fallbackFocus={noticeRef} close={()=>setRemove(null)} saved={()=>{pendingArchiveFocus.current=true;if(remove==="family")openFamily(meterFamily);else{if(field)drafts.current.delete(code+":"+JSON.stringify(field));selectField(source.fields.find(f=>f.key!==field?.key)?.key??"");}setRemove(null);retry();setSaved("Perubahan tercatat.");}}/>}
    {action&&<FamilyEditor key={action+code} action={action} family={source} trigger={trigger} cancel={()=>setAction(null)}
      saved={next=>{openFamily(next);families.refresh();family.refresh();setSaved("Keluarga produk tersimpan.");}}/>}
    {saved&&<p ref={noticeRef} tabIndex={-1} role="status" className="notice pm-notice"><Icon name="pass" size={17}/>{t(saved)}</p>}
    {view==="lists"?<ChoiceListManager key={focusListId??"all"} lists={choiceLists.data} error={choiceLists.error??""} refreshing={choiceLists.refreshing} initialId={focusListId} refresh={choiceLists.refresh} onNotice={setSaved}/>:
      families.error||family.error?<div className="alert"><span role="alert">{t(families.error||family.error||"")}</span>{" "}
        <button type="button" aria-busy={familyRefreshing||undefined} aria-disabled={familyRefreshing||undefined}
          onFocus={()=>{familyRetryFocused.current=true;}}
          onBlur={e=>{if(e.currentTarget.isConnected)familyRetryFocused.current=false;}}
          onClick={()=>{if(!familyRefreshing)retry();}}>
          {familyRefreshing&&<span className="activity-spinner" aria-hidden="true"/>}
          {t("Coba lagi")}
        </button></div>:
      !source?<LoadStatus label="Memuat spesifikasi…"/>:
      <div className="pm-workbench">
        <aside className="pm-catalog" aria-labelledby={id+"catalog"}>
          <header className="pm-catalog-head"><h2 id={id+"catalog"} ref={catalogHeading} tabIndex={-1}>{t("Atribut")} <span>{number(fields.length)}</span></h2>
            <button className="pm-add" disabled={!can("engineering.edit")} type="button" aria-label={t("Tambah atribut")} title={t("Tambah atribut")} onClick={()=>selectField("")}><Icon name="plus" size={17}/></button>
          </header>
          <button className="pm-mobile-picker" type="button" aria-expanded={mobileOpen} aria-controls={id+"browse"} onClick={()=>setMobileOpen(!mobileOpen)}>
            {field?t(field.label):t("Atribut")}<Icon name="chevron" size={15}/></button>
          <div className="pm-browse" data-open={mobileOpen} id={id+"browse"}>
            <label className="pm-search"><Icon name="search" size={15}/><span className="sr-only">{t("Cari atribut")}</span>
              <input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("Cari atribut")}/></label>
            <ul className="pm-list">{matches.map(f=><li key={f.key}><button type="button" aria-current={f.key===field?.key?"true":undefined}
              onClick={()=>selectField(f.key)}><span className="pm-row-type" aria-hidden="true"><Icon name={f.choice_list_id?"listField":fieldTypes[f.kind].icon} size={15}/></span>
              <span>{t(f.label)}</span>{f.key===field?.key&&<span className="pm-selected-mark" aria-hidden="true"/>}</button></li>)}</ul>
            {!matches.length&&<p className="pm-empty">{t(query?"Atribut tidak ditemukan.":"Belum ada atribut.")}</p>}
          </div>
        </aside>
        <ProductFieldEditor key={code+":"+source.version+":"+(field?.key??"")} family={source} field={field} choiceLists={choiceLists.data??[]} drafts={drafts.current}
          catalogError={choiceLists.error} catalogRefreshing={choiceLists.refreshing} retryCatalog={choiceLists.refresh}
          editable={can("engineering.edit")} onManageLists={openLists}
          remove={field&&!field.core&&can("engineering.delete")?()=>{removeTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setRemove("field");}:undefined}
          onEdit={()=>setSaved("")} retry={retry}
          saved={key=>{setQuery("");selectField(key);setSaved("Atribut tersimpan.");family.refresh();}}/>
      </div>}
  </div>;
}

function FamilyEditor({action,family,trigger,cancel,saved}:{action:FamilyAction;family?:ProductFamily;trigger:RefObject<HTMLButtonElement|null>;cancel:()=>void;saved:(code:string)=>void}){
  const {t}=useI18n(),id=useId(),command=useCommand(),create=action==="create";
  const nameInput=useRef<HTMLInputElement>(null);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const data=new FormData(event.currentTarget);
    try{
      const result=await command.run<{code:string}>("engineering/product-master",{action,name:String(data.get("name")).trim(),
        ...(create?{}:{code:family!.code,version:family!.version})});
      saved(result.code);
    }catch{/* useCommand shows the error without closing the editor */}
  }
  return <Dialog.Root open disablePointerDismissal onOpenChange={open=>{if(!open&&!command.busy)cancel();}}>
    <Dialog.Portal><Dialog.Backdrop className="pm-dialog-backdrop"/>
      <Dialog.Popup className="pm-family-dialog" initialFocus={nameInput} finalFocus={trigger}>
        <form onSubmit={submit}>
          <div className="pm-dialog-head"><span className="pm-editor-icon"><Icon name="units" size={22}/></span><div>
            <Dialog.Title>{t(create?"Tambah keluarga":"Ubah nama keluarga")}</Dialog.Title>
            <Dialog.Description>{t(create?"Kelompokkan model yang memakai isian spesifikasi yang sama.":"Perbarui nama yang muncul saat Engineering memilih keluarga produk.")}</Dialog.Description>
          </div></div>
          <div className="pm-family-fields">
            <div><label htmlFor={id+"name"}>{t("Nama keluarga")}</label>
              <input ref={nameInput} id={id+"name"} name="name" required maxLength={100} defaultValue={create?"":family?.name} aria-describedby={id+"name-hint"}/>
              <small id={id+"name-hint"}>{t("Nama yang tampil di Model Produk, misalnya DCU.")}</small></div>
          </div>
          {command.error&&<p className="alert pm-dialog-error" role="alert">{t(command.error)}</p>}
          <footer className="pm-footer"><button type="button" className="pm-link" disabled={command.busy} onClick={cancel}>{t("Batal")}</button>
            <PendingButton className="primary" busy={command.busy}>{t("Simpan keluarga")}</PendingButton></footer>
        </form>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
