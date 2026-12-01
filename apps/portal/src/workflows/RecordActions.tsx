import {useId,useLayoutEffect,useRef,useState,type FormEvent,type RefObject} from "react";
import {Dialog} from "@base-ui/react/dialog";
import {useI18n} from "../i18n/Language";
import {LoadStatus,PendingButton} from "../Feedback";
import {useCommand} from "../orders/useEngineeringCommand";
import type {Row} from "./DatabaseWorkspace";

const registers:Record<string,{domain:string;field:string;index:number;date?:boolean;options?:readonly (readonly [string,string])[]}>={
  bom:{domain:"engineering",field:"Jumlah per meter",index:3},
  routes:{domain:"engineering",field:"Flow Control",index:4,options:[["0","Observasi"],["1","Berurutan"],["2","Masuk langsung"]]},
  models:{domain:"engineering",field:"Nama",index:1},
  processes:{domain:"engineering",field:"Nama",index:1},
  stations:{domain:"engineering",field:"Nama",index:1},
  materials:{domain:"warehouse",field:"Nama",index:1},
  orders:{domain:"planning",field:"Tanggal target selesai",index:4,date:true},
  requests:{domain:"planning",field:"Tanggal produksi",index:2,date:true},
};
export const recordPolicy=(source:string)=>registers[source];
export type RowAction={row:Row;action:"edit"|"delete"};
export function rowActions(source:string,row:Row,can:(key:string)=>boolean){
  const policy=registers[source];
  if(!policy||!row.version)return {edit:false,remove:false};
  if(source==="routes"){
    const control=String(row.cells[4]??"").trim();
    if(!["0","1","2"].includes(control))return {edit:false,remove:false};
  }
  const draft=source==="orders"?row.cells[3]==="Draft":source==="requests"?row.cells[4]==="Requested":true;
  return {edit:draft&&can(policy.domain+".edit"),
    remove:draft&&can(policy.domain+".delete")&&(source!=="models"||row.cells[3]==="Draft")};
}

type FocusTarget=RefObject<HTMLElement|null>|(()=>HTMLElement|null);
type Props={title:string;description:string;record:string;confirm:string;field?:{label:string;value:string;date?:boolean;options?:readonly (readonly [string,string])[]};
  path:string;payload:Record<string,unknown>;blockedReason?:string;loading?:boolean;finalFocus?:FocusTarget;fallbackFocus?:FocusTarget;close:()=>void;saved:()=>void;onError?:(error:unknown)=>void};
function resolveFocus(target?:FocusTarget){
  const el=typeof target==="function"?target():target?.current??null;
  return el&&el.isConnected?el:null;
}
export function RecordDialog({title,description,record,confirm,field,path,payload,blockedReason,loading=false,finalFocus,fallbackFocus,close,saved,onError}:Props){
  const {t}=useI18n(),cmd=useCommand(),id=useId(),popup=useRef<HTMLDivElement>(null),focus=useRef<HTMLButtonElement>(null),fieldInput=useRef<HTMLInputElement|HTMLSelectElement>(null);
  const closingAfterSave=useRef(false),mounted=useRef(false);
  const [fieldInvalid,setFieldInvalid]=useState(false);
  const [optionValue,setOptionValue]=useState(field?.value??"");
  const initialUnsupportedOption=Boolean(field?.options && (field.value??"")!=="" && !field.options.some(([code])=>code===field.value));
  const unsupportedOption=Boolean(field?.options && optionValue!=="" && !field.options.some(([code])=>code===optionValue));
  const effectiveBlocked=blockedReason||(initialUnsupportedOption?"Flow Control di luar 0, 1, atau 2 tidak didukung MES. Data ini bersifat hanya baca.":undefined);
  const unsupportedId=unsupportedOption?id+"-unsupported":undefined;
  const alertText=effectiveBlocked||cmd.error,alertId=alertText?id+"-error":undefined;
  useLayoutEffect(()=>{
    if(!mounted.current){mounted.current=true;return;}
    if(cmd.busy)return;
    const active=document.activeElement;
    if(!popup.current||(active&&popup.current.contains(active)))return;
    if(!effectiveBlocked&&!loading&&fieldInput.current)fieldInput.current.focus();
    else focus.current?.focus();
  },[cmd.busy,effectiveBlocked,loading,cmd.error]);
  function restoreFocus(){
    return resolveFocus(finalFocus)??resolveFocus(fallbackFocus);
  }
  function dismiss(){
    const target=restoreFocus();
    close();
    if(target)requestAnimationFrame(()=>{if(target.isConnected)target.focus();});
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(loading||effectiveBlocked||cmd.busy)return;
    const data=new FormData(event.currentTarget);
    const submitted=String(data.get("value")??"").trim();
    if(field?.options&&!field.options.some(([code])=>code===submitted)){
      setFieldInvalid(true);
      const control=fieldInput.current;
      if(control instanceof HTMLSelectElement){
        control.setCustomValidity(t("Flow Control di luar 0, 1, atau 2 tidak didukung MES. Ubah ke Control 0, 1, atau 2 sebelum menyimpan."));
        control.reportValidity();
        control.focus();
      }
      return;
    }
    try{
      await cmd.run(path,field?{...payload,value:submitted}:payload);
      closingAfterSave.current=true;
      saved();
    }
    catch(error){onError?.(error);}
  }
  return <Dialog.Root open disablePointerDismissal onOpenChange={open=>{if(!open&&!cmd.busy)dismiss();}}>
    <Dialog.Portal><Dialog.Backdrop className="pm-dialog-backdrop"/><Dialog.Popup ref={popup} className="pm-family-dialog" aria-modal="true" initialFocus={field&&!effectiveBlocked?undefined:focus}
      finalFocus={()=>closingAfterSave.current?(resolveFocus(fallbackFocus)??resolveFocus(finalFocus)??false):(restoreFocus()??false)}>
      <form onSubmit={submit} onKeyDown={e=>{if((e.nativeEvent.isComposing||e.keyCode===229)&&e.key==="Enter")e.preventDefault();}}><div className="pm-dialog-head"><div><Dialog.Title>{t(title)} · {record}</Dialog.Title>
        <Dialog.Description>{t(description)}</Dialog.Description></div></div>
        {field&&<div className="pm-family-fields"><div><label htmlFor={id}>{t(field.label)}</label>{field.options
          ?<select ref={fieldInput as RefObject<HTMLSelectElement>} id={id} name="value" className="themed-picker" value={optionValue} required disabled={!!effectiveBlocked||loading} aria-invalid={fieldInvalid||unsupportedOption?"true":"false"} aria-describedby={unsupportedId}
            onInvalid={()=>setFieldInvalid(true)} onChange={e=>{setOptionValue(e.target.value);if(fieldInvalid)setFieldInvalid(false);e.target.setCustomValidity("");}}>
            {unsupportedOption&&<option value={optionValue} disabled>{optionValue} · {t("Tidak didukung MES")}</option>}
            {field.options.map(([code,label])=><option key={code} value={code}>{code} · {t(label)}</option>)}
          </select>
          :<input ref={fieldInput as RefObject<HTMLInputElement>} id={id} name="value" type={field.date?"date":"text"} defaultValue={field.value} maxLength={120} required disabled={!!effectiveBlocked||loading} aria-invalid={fieldInvalid?"true":"false"} onInvalid={()=>setFieldInvalid(true)} onChange={()=>{if(fieldInvalid)setFieldInvalid(false);}}/>}
        </div></div>}
        {unsupportedOption&&!initialUnsupportedOption&&<p id={unsupportedId} role="alert" className="alert pm-dialog-error">{t("Flow Control {code} dari data lama tidak didukung MES. Pilih Control 0, 1, atau 2.",{code:optionValue})}</p>}
        {alertText&&<p id={alertId} role="alert" className="alert pm-dialog-error">{t(alertText)}</p>}
        {!alertText&&loading&&<LoadStatus/>}
        <footer className="pm-footer"><button className="pm-link" type="button" ref={focus} disabled={cmd.busy} aria-describedby={alertId} onClick={dismiss}>{t("Batal")}</button>
          <PendingButton className="primary" busy={cmd.busy} disabled={!!effectiveBlocked||loading}>{t(confirm)}</PendingButton></footer></form>
    </Dialog.Popup></Dialog.Portal></Dialog.Root>;
}
export function RowDialog({source,entry,finalFocus,fallbackFocus,close,saved}:{source:string;entry:RowAction;finalFocus?:FocusTarget;fallbackFocus?:FocusTarget;close:()=>void;saved:()=>void}){
  const {row,action}=entry,policy=registers[source],edit=action==="edit",doc=!!policy.date;
  const title=edit?"Ubah data":doc?"Batalkan dokumen":"Arsipkan data";
  return <RecordDialog title={title} confirm={edit?"Simpan perubahan":title} record={source==="bom"?String(row.cells[2]):source==="routes"?String(row.cells[3]):String(row.cells[0])}
    description={edit?"Perubahan akan dicatat di log aktivitas.":doc?"Dokumen akan dibatalkan. Nomor dan riwayatnya tetap tersimpan.":"Data akan dikeluarkan dari daftar aktif. Riwayatnya tetap tersimpan."}
    field={edit?{label:policy.field,value:String(row.cells[policy.index]??""),date:policy.date,options:policy.options}:undefined}
    path="records/actions" payload={{source,id:row.id,version:row.version,action}} finalFocus={finalFocus} fallbackFocus={fallbackFocus} close={close} saved={saved}/>;
}
