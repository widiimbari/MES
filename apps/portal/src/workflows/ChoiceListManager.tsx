import {useId,useLayoutEffect,useRef,useState,type FormEvent} from "react";
import {Dialog} from "@base-ui/react/dialog";
import {Icon} from "../Icon";
import {LoadStatus,PendingButton} from "../Feedback";
import {useI18n} from "../i18n/Language";
import {useCommand} from "../orders/useEngineeringCommand";
import {useAccess} from "./RecordAccess";
import {RecordDialog} from "./RecordActions";
import {CommandError} from "../data";
import {edgeWhitespaceDetail,type ChoiceList} from "../components/ProductAttributes";

type ListTarget=Pick<ChoiceList,"id"|"name"|"version">;
type ListAction={kind:"create"}|{kind:"rename";target:ListTarget}|{kind:"archive";target:ListTarget;blockedReason?:string};
const reviewMessage="Daftar berubah. Tinjau revisi dan nilai sebelum mengirim ulang.";
const reselectMessage="Daftar telah berubah atau tidak lagi tersedia. Tutup dialog dan pilih ulang daftar.";
function versionConflict(error:unknown){
  return error instanceof CommandError && error.status===409 && error.code==="PRODUCT_MASTER_CHANGED";
}
function listNotFound(error:unknown){
  return error instanceof CommandError && error.status===404 && error.code==="CHOICE_LIST_NOT_FOUND";
}
type ListDraft={value?:string;error?:string;staleVersion?:number;notice?:string};
type Props={
  lists?:ChoiceList[];error:string;refreshing?:boolean;initialId?:string|null;
  refresh:()=>void;onNotice:(msg:string)=>void;
};

export function ChoiceListManager({lists,error,refreshing=false,initialId,refresh,onNotice}:Props){
  const {t,number}=useI18n(),id=useId(),can=useAccess(),cmd=useCommand();
  const [selectedId,setSelectedId]=useState<string|null>(initialId??null);
  const [query,setQuery]=useState(""),[mobileOpen,setMobileOpen]=useState(false);
  const [action,setAction]=useState<ListAction|null>(null);
  const [drafts,setDrafts]=useState<Record<string,ListDraft>>({});
  const [busyListId,setBusyListId]=useState<string|null>(null);
  const trigger=useRef<HTMLButtonElement>(null),retryButton=useRef<HTMLButtonElement>(null),itemInput=useRef<HTMLInputElement>(null);
  const retryFocused=useRef(false),catalogHeading=useRef<HTMLHeadingElement>(null),currentHeading=useRef<HTMLHeadingElement>(null);
  const pendingArchiveFocus=useRef<{afterLists?:ChoiceList[];archivedId:string}|null>(null);
  const pendingItemFocus=useRef<string|null>(null);
  const current=lists?.find(item=>item.id===selectedId)??lists?.[0];
  const currentDraft:ListDraft=current&&Object.hasOwn(drafts,current.id)?drafts[current.id]:{};
  const awaitingCurrentRevision=!!current&&currentDraft.staleVersion!==undefined&&current.version<=currentDraft.staleVersion;
  const target=action&&action.kind!=="create"?action.target:undefined;
  const liveTarget=target?lists?.find(item=>item.id===target.id):undefined;
  const archiveChanged=action?.kind==="archive"&&!refreshing&&
    (!!error||!!lists&&(!liveTarget||liveTarget.version!==action.target.version||liveTarget.name!==action.target.name));
  useLayoutEffect(()=>{
    if(archiveChanged)setAction(open=>open?.kind==="archive"&&!open.blockedReason?{...open,blockedReason:reselectMessage}:open);
  },[archiveChanged]);

  useLayoutEffect(()=>{
    if(error||!lists)return;
    if(retryFocused.current){
      retryFocused.current=false;
      const active=document.activeElement;
      if(!active||active===document.body||active===document.documentElement){
        (currentHeading.current??catalogHeading.current)?.focus();
      }
    }
    const archived=pendingArchiveFocus.current;
    if(archived&&lists!==archived.afterLists&&!lists.some(l=>l.id===archived.archivedId)){
      pendingArchiveFocus.current=null;
      const active=document.activeElement;
      if(!active||active===document.body||active===document.documentElement){
        (currentHeading.current??catalogHeading.current)?.focus({preventScroll:true});
      }
    }
    const itemListId=pendingItemFocus.current;
    if(itemListId&&!cmd.busy&&current?.id===itemListId&&!awaitingCurrentRevision){
      pendingItemFocus.current=null;
      const active=document.activeElement;
      if(!active||active===document.body||active===document.documentElement){
        itemInput.current?.focus({preventScroll:true});
      }
    }
  },[error,lists,cmd.busy,current?.id,awaitingCurrentRevision]);

  function fallbackFocus(){return currentHeading.current??catalogHeading.current??retryButton.current;}
  function returnFocus(){
    return trigger.current?.isConnected&&(!target||current?.id===target.id)?trigger.current:fallbackFocus();
  }
  const editable=can("engineering.edit");
  const dialog=action?.kind==="archive"?<RecordDialog title="Arsipkan daftar pilihan" confirm="Arsipkan data"
    description="Daftar pilihan akan dikeluarkan dari daftar aktif. Nilai yang sudah tersimpan pada model lama tetap dipertahankan."
    record={action.target.name+" ("+action.target.id+" · "+t("Revisi")+" "+number(action.target.version)+")"}
    path="engineering/choice-lists" payload={{action:"archive",id:action.target.id,version:action.target.version}}
    blockedReason={!can("engineering.delete")?"Akses untuk tindakan ini belum tersedia.":action.blockedReason??(archiveChanged?reselectMessage:undefined)}
    loading={refreshing||!lists}
    finalFocus={returnFocus} fallbackFocus={fallbackFocus} close={()=>setAction(null)}
    onError={failure=>{
      const inUse=failure instanceof CommandError&&failure.status===409&&failure.code==="CHOICE_LIST_IN_USE";
      if(!inUse&&!versionConflict(failure)&&!listNotFound(failure))return;
      const blockedReason=inUse?failure.message:reselectMessage;
      setAction(open=>open?.kind==="archive"&&open.target===action.target?{...open,blockedReason}:open);
      if(!inUse)refresh();
    }}
    saved={()=>{pendingArchiveFocus.current={afterLists:lists,archivedId:action.target.id};setAction(null);setSelectedId(lists?.find(l=>l.id!==action.target.id)?.id??null);refresh();onNotice("Perubahan tercatat.");}}/>
    :action?<ListDialog action={action} liveTarget={liveTarget} catalogError={error} refreshing={refreshing}
      permitted={action.kind==="create"?can("engineering.create"):editable} finalFocus={returnFocus}
      refresh={refresh} cancel={()=>setAction(null)} saved={nextId=>{setAction(null);setSelectedId(nextId);refresh();onNotice("Daftar pilihan tersimpan.");}}/>:null;

  if(error)return <>{dialog}<div className="alert"><span role="alert">{t(error)}</span>{" "}
    <button type="button" ref={retryButton} aria-busy={refreshing||undefined} aria-disabled={refreshing||undefined}
      onFocus={()=>{retryFocused.current=true;}}
      onBlur={e=>{if(e.currentTarget.isConnected)retryFocused.current=false;}}
      onClick={()=>{if(!refreshing)refresh();}}>
      {refreshing&&<span className="activity-spinner" aria-hidden="true"/>}
      {t("Coba lagi")}
    </button></div></>;
  if(!lists)return <>{dialog}<LoadStatus label="Memuat spesifikasi…"/></>;

  const search=query.trim().toLocaleLowerCase();
  const matches=lists.filter(item=>[item.id,item.name,...item.items].some(v=>v.toLocaleLowerCase().includes(search)));
  const draft=currentDraft;
  const pending=draft.value??"";
  const awaitingRevision=awaitingCurrentRevision;
  function openListAction(kind:"rename"|"archive",button:HTMLButtonElement,list:ChoiceList){
    const {id,name,version}=list;
    trigger.current=button;setAction({kind,target:{id,name,version}});onNotice("");
  }
  function updateDraft(listId:string,changes:ListDraft){
    setDrafts(previous=>({...previous,[listId]:{...previous[listId],...changes}}));
  }
  function mutationFailed(listId:string,version:number,error:unknown){
    if(versionConflict(error)){
      updateDraft(listId,{error:reviewMessage,staleVersion:version,notice:""});
      refresh();
    }else updateDraft(listId,{error:(error as Error).message,notice:""});
  }

  async function addItem(e:FormEvent){
    e.preventDefault();
    if(!current||!editable||cmd.busy||awaitingRevision)return;
    const list=current;
    const listId=list.id;
    const value=pending.trim();
    if(!value||value.length>100||list.items.some(item=>item.trim()===value)){
      updateDraft(listId,{error:!value?"Masukkan nilai pilihan.":value.length>100?"Periksa nama dan nilai daftar pilihan.":"Nilai tersebut sudah ada di daftar pilihan.",notice:""});
      itemInput.current?.focus();return;
    }
    pendingItemFocus.current=listId;
    setBusyListId(listId);
    updateDraft(listId,{error:"",notice:""});
    try{
      await cmd.run("engineering/choice-lists",{action:"add_item",id:list.id,version:list.version,value});
      updateDraft(listId,{value:"",error:"",staleVersion:undefined,notice:"Nilai ditambahkan ke daftar pilihan."});refresh();
    }catch(error){mutationFailed(listId,list.version,error);}
    finally{setBusyListId(null);}
  }

  async function removeItem(value:string){
    if(!current||!editable||cmd.busy||awaitingRevision)return;
    const list=current;
    const listId=list.id;
    pendingItemFocus.current=listId;
    setBusyListId(listId);
    updateDraft(listId,{error:"",notice:""});
    try{
      await cmd.run("engineering/choice-lists",{action:"remove_item",id:list.id,version:list.version,value});
      updateDraft(listId,{error:"",staleVersion:undefined,notice:"Nilai dikeluarkan dari daftar pilihan."});refresh();
    }catch(error){mutationFailed(listId,list.version,error);}
    finally{setBusyListId(null);}
  }

  return <>
    {dialog}
    <div className="pm-workbench">
      <aside className="pm-catalog" aria-labelledby={id+"lists"}>
        <header className="pm-catalog-head"><h2 id={id+"lists"} ref={catalogHeading} tabIndex={-1}>{t("Daftar pilihan")} <span>{number(lists.length)}</span></h2>
          <button className="pm-add" disabled={!can("engineering.create")} type="button" aria-haspopup="dialog"
            aria-label={t("Tambah daftar pilihan")} title={t("Tambah daftar pilihan")}
            onClick={e=>{trigger.current=e.currentTarget;setAction({kind:"create"});onNotice("");}}><Icon name="plus" size={17}/></button>
        </header>
        <button className="pm-mobile-picker" type="button" aria-expanded={mobileOpen} aria-controls={id+"list-browse"} onClick={()=>setMobileOpen(!mobileOpen)}>
          {current?current.name:t("Daftar pilihan")}<Icon name="chevron" size={15}/></button>
        <div className="pm-browse" data-open={mobileOpen} id={id+"list-browse"}>
          <label className="pm-search"><Icon name="search" size={15}/><span className="sr-only">{t("Cari daftar pilihan")}</span>
            <input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("Cari daftar pilihan")}/></label>
          <ul className="pm-list">{matches.map(item=><li key={item.id}><button type="button" aria-current={item.id===current?.id?"true":undefined}
            onClick={()=>{pendingItemFocus.current=null;setSelectedId(item.id);setMobileOpen(false);onNotice("");}}>
            <span className="pm-row-type" aria-hidden="true"><Icon name="listField" size={15}/></span>
            <span>{item.name}</span><small className="pm-list-count">{number(item.items.length)}</small>
            {item.id===current?.id&&<span className="pm-selected-mark" aria-hidden="true"/>}
          </button></li>)}</ul>
          {!matches.length&&<p className="pm-empty">{t(query?"Daftar pilihan tidak ditemukan.":"Belum ada daftar pilihan.")}</p>}
        </div>
      </aside>
      {current?<section className="pm-editor form-reveal" aria-labelledby={id+"current-title"}>
        <header className="pm-editor-head">
          <span className="pm-editor-icon"><Icon name="listField" size={23}/></span>
          <div><h2 id={id+"current-title"} ref={currentHeading} tabIndex={-1}>{current.name}</h2>
            <div className="pm-metadata"><code>{current.id}</code><span>{t("Revisi")} {number(current.version)}</span><span>{t("{count} nilai aktif",{count:number(current.items.length)})}</span></div>
            <p className="pm-purpose">{t("Nilai disimpan persis sesuai isian, termasuk nol di depan. Perubahan daftar tidak mengubah model atau revisi yang sudah tersimpan.")}</p>
          </div>
        </header>
        <div className="pm-editor-body">
          <div className="pm-toolbar-actions">
            {editable&&<button type="button" className="secondary" aria-haspopup="dialog" onClick={e=>openListAction("rename",e.currentTarget,current)}>{t("Ubah nama daftar")}</button>}
            {can("engineering.delete")&&<button type="button" className="pm-link pm-archive" aria-haspopup="dialog" onClick={e=>openListAction("archive",e.currentTarget,current)}>{t("Arsipkan daftar pilihan")}</button>}
          </div>
          <fieldset className="pm-options" disabled={!editable||busyListId===current.id||awaitingRevision}>
            <legend>{t("Nilai dalam daftar")}</legend>
            {current.items.length?<div className="pm-chips">{current.items.map(value=>{const edgeDetail=edgeWhitespaceDetail(value,t,number);return <span className="pm-chip" key={value} data-edge-space={edgeDetail?"true":undefined}><span className="pm-chip-text">{value}</span>{edgeDetail&&<span className="pm-edge-note">{edgeDetail}</span>}
              {editable&&<button type="button" aria-label={edgeDetail?t("Keluarkan nilai {value} ({detail})",{value:value.trim()||value,detail:edgeDetail}):t("Keluarkan nilai {value}",{value})} disabled={cmd.busy} onClick={()=>void removeItem(value)}><Icon name="close" size={13}/></button>}
            </span>;})}</div>:<p className="pm-empty">{t("Daftar pilihan ini belum memiliki nilai.")}</p>}
          </fieldset>
          {editable&&<form className="pm-option-entry" onSubmit={addItem}>
            <label className="sr-only" htmlFor={id+"new-item"}>{t("Nilai baru")}</label>
            <input id={id+"new-item"} ref={itemInput} value={pending} maxLength={100} placeholder={t("Nilai baru (termasuk nol di depan)")}
              readOnly={busyListId===current.id} aria-invalid={draft.error?"true":undefined} aria-describedby={draft.error?id+"item-error":undefined}
              onChange={e=>updateDraft(current.id,{value:e.target.value,error:"",notice:"",...(awaitingRevision?{}:{staleVersion:undefined})})}/>
            <PendingButton type="submit" className="primary" busy={cmd.busy&&busyListId===current.id} disabled={!pending.trim()||awaitingRevision||cmd.busy}><Icon name="plus" size={15}/>{t("Tambah nilai")}</PendingButton>
          </form>}
          {!editable&&<p className="meta">{t("Hanya baca")}</p>}
          {draft.error&&<p id={id+"item-error"} role="alert" className="alert">{t(draft.error)}</p>}
          {draft.notice&&<p role="status" className="notice">{t(draft.notice)}</p>}
        </div>
      </section>:<section className="pm-editor">
        <div className="pm-editor-body">
          <p className="pm-empty">{t("Belum ada daftar pilihan.")}</p>
          {can("engineering.create")&&<div><button type="button" className="primary" aria-haspopup="dialog" onClick={e=>{trigger.current=e.currentTarget;setAction({kind:"create"});}}><Icon name="plus" size={15}/>{t("Tambah daftar pilihan")}</button></div>}
        </div>
      </section>}
    </div>
  </>;
}

type ListDialogProps={
  action:Exclude<ListAction,{kind:"archive"}>;liveTarget?:ChoiceList;catalogError:string;refreshing:boolean;permitted:boolean;
  finalFocus:()=>HTMLElement|null;cancel:()=>void;saved:(id:string)=>void;refresh:()=>void;
};
function ListDialog({action,liveTarget,catalogError,refreshing,permitted,finalFocus,cancel,saved,refresh}:ListDialogProps){
  const {t,number}=useI18n(),id=useId(),cmd=useCommand(),create=action.kind==="create";
  const target=action.kind==="rename"?action.target:undefined;
  const popup=useRef<HTMLDivElement>(null),nameInput=useRef<HTMLInputElement>(null),itemsInput=useRef<HTMLTextAreaElement>(null);
  const retryButton=useRef<HTMLButtonElement>(null),cancelButton=useRef<HTMLButtonElement>(null),mounted=useRef(false);
  const [localError,setLocalError]=useState(""),[invalidField,setInvalidField]=useState<"name"|"items"|null>(null);
  const [rejected,setRejected]=useState<number|"missing">();
  const awaitingRevision=!!target&&!!liveTarget&&(liveTarget.version<target.version||typeof rejected==="number"&&liveTarget.version<=rejected);
  let catalogIssue="";
  if(rejected==="missing")catalogIssue=reselectMessage;
  else if(target&&!refreshing){
    if(catalogError)catalogIssue=catalogError;
    else if(!liveTarget)catalogIssue=reselectMessage;
    else if(awaitingRevision)catalogIssue="Revisi terbaru belum tersedia. Muat ulang daftar sebelum menyimpan.";
  }
  const blocked=!permitted||!!target&&(refreshing||!!catalogIssue);
  const showRevision=target&&liveTarget&&!blocked&&liveTarget.version>target.version;
  const showRetry=!!target&&rejected!=="missing"&&(!!catalogError||awaitingRevision);
  const dialogError=!permitted?"Akses untuk tindakan ini belum tersedia.":catalogIssue||localError||(rejected===undefined?cmd.error:"");
  const nameDescribedBy=invalidField==="name"&&localError?id+"dialog-error":showRevision?id+"dialog-revision":undefined;
  useLayoutEffect(()=>{
    if(!mounted.current){mounted.current=true;return;}
    if(cmd.busy)return;
    const active=document.activeElement;
    if(!popup.current||(active&&popup.current.contains(active)))return;
    if(showRetry&&retryButton.current)retryButton.current.focus();
    else if(!blocked&&nameInput.current)nameInput.current.focus();
    else cancelButton.current?.focus();
  },[cmd.busy,blocked,refreshing,showRetry,showRevision,catalogIssue,dialogError]);
  function clearFieldError(field:"name"|"items"){if(invalidField===field){setLocalError("");setInvalidField(null);}}
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(blocked||cmd.busy)return;
    const data=new FormData(e.currentTarget);
    const name=String(data.get("name")??"").trim();
    if(!name){setLocalError("Periksa nama dan nilai daftar pilihan.");setInvalidField("name");nameInput.current?.focus();return;}
    const rawText=create?String(data.get("items")??""):"";
    const rawItems=create?rawText.split(/\r?\n/).map(s=>s.trim()).filter(Boolean):undefined;
    if(rawText&&rawItems?.length===0){setLocalError("Masukkan nilai pilihan.");setInvalidField("items");itemsInput.current?.focus();return;}
    if(rawItems&&new Set(rawItems).size!==rawItems.length){setLocalError("Nilai tersebut sudah ada di daftar pilihan.");setInvalidField("items");itemsInput.current?.focus();return;}
    if(rawItems&&rawItems.some(v=>v.length>100)){setLocalError("Periksa nama dan nilai daftar pilihan.");setInvalidField("items");itemsInput.current?.focus();return;}
    let payload;
    if(target){
      if(!liveTarget)return;
      payload={action:"rename",id:target.id,version:liveTarget.version,name};
    }else{
      payload={action:"create",name,items:rawItems??[]};
    }
    setLocalError("");setInvalidField(null);setRejected(undefined);
    try{
      const result=await cmd.run<{id:string}>("engineering/choice-lists",payload);
      saved(result.id);
    }catch(error){
      if(target&&liveTarget&&(versionConflict(error)||listNotFound(error))){
        setRejected(listNotFound(error)?"missing":liveTarget.version);
        refresh();
      }
    }
  }
  return <Dialog.Root open disablePointerDismissal onOpenChange={open=>{if(!open&&!cmd.busy)cancel();}}>
    <Dialog.Portal><Dialog.Backdrop className="pm-dialog-backdrop"/>
      <Dialog.Popup ref={popup} className="pm-family-dialog" initialFocus={nameInput} finalFocus={()=>finalFocus()??false}>
        <form onSubmit={submit}>
          <div className="pm-dialog-head"><span className="pm-editor-icon"><Icon name="listField" size={22}/></span><div>
            <Dialog.Title>{t(create?"Tambah daftar pilihan":"Ubah nama daftar")}</Dialog.Title>
            <Dialog.Description>{t(create?"Buat daftar nilai pilihan yang dapat dikaitkan ke kolom Form Model Produk.":"Perbarui nama daftar pilihan. ID daftar dan nilai tersimpan tetap stabil.")}</Dialog.Description>
          </div></div>
          <div className="pm-family-fields">
            <div><label htmlFor={id+"name"}>{t("Nama daftar")}</label>
              <input ref={nameInput} id={id+"name"} name="name" required maxLength={100} defaultValue={target?.name??""}
                aria-invalid={invalidField==="name"?"true":"false"} aria-describedby={nameDescribedBy}
                onInvalid={()=>setInvalidField("name")} onChange={()=>clearFieldError("name")}/></div>
            {create&&<div className="pm-span"><label htmlFor={id+"items"}>{t("Nilai awal (satu per baris, opsional)")}</label>
              <textarea ref={itemsInput} id={id+"items"} name="items" rows={4} placeholder={t("Contoh: satu nilai per baris, nol di depan tetap dipertahankan")}
                aria-invalid={invalidField==="items"?"true":undefined} aria-describedby={invalidField==="items"&&localError?id+"dialog-error":undefined}
                onChange={()=>clearFieldError("items")}/></div>}
          </div>
          {dialogError&&<p id={id+"dialog-error"} className="alert pm-dialog-error" role="alert">{t(dialogError)}</p>}
          {target&&refreshing&&<LoadStatus/>}
          {showRevision&&<p id={id+"dialog-revision"} className="notice" role="status">{t("Nama di server pada revisi {version} adalah {name}. Tinjau sebelum menyimpan nama draf.",{name:liveTarget.name,version:number(liveTarget.version)})}</p>}
          <footer className="pm-footer"><button ref={cancelButton} type="button" className="pm-link" disabled={cmd.busy} aria-describedby={blocked&&dialogError?id+"dialog-error":undefined} onClick={cancel}>{t("Batal")}</button>
            {showRetry&&<button ref={retryButton} type="button" className="pm-link" aria-busy={refreshing||undefined} aria-disabled={refreshing||cmd.busy||undefined} aria-describedby={dialogError?id+"dialog-error":undefined}
              onClick={()=>{if(!refreshing&&!cmd.busy)refresh();}}>{t("Coba lagi")}</button>}
            <PendingButton className="primary" busy={cmd.busy} disabled={blocked}>{t("Simpan daftar")}</PendingButton></footer>
        </form>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
