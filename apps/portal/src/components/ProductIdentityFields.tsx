import {useEffect,useId,useRef,useState} from "react";
import {useI18n} from "../i18n/Language";

export type ProductIdentity={english_name?:string|null;category_code?:string|null;pcb?:string|null};
export type ProductIdentityDraft={english_name:string;category_code:string;pcb:string};
export type ProductCategory={code:string;name:string};
export const MODEL_NAME_MAX_UTF16=500;
export const PCB_MAX_UTF16=200;

export function modelTextError(
  value:string,
  {max,required,source}:{max:number;required:boolean;source?:string|null},
):string{
  if(source!==undefined&&value===(source??""))return "";
  if(value==="")return required?"Lengkapi kolom wajib ini.":"";
  if(!value.trim())return "Isi nilai yang tidak hanya berisi spasi.";
  if(value.length>max)return max===PCB_MAX_UTF16?"Maksimum 200 unit UTF-16.":"Maksimum 500 unit UTF-16.";
  return "";
}

export function ModelTextInput({id,name,label,value,onChange,max,required,source}:{
  id:string;name:string;label:string;value:string;onChange:(value:string)=>void;
  max:number;required:boolean;source?:string|null;
}){
  const {t}=useI18n();
  const ref=useRef<HTMLInputElement>(null);
  const [interacted,setInteracted]=useState(false);
  const [showError,setShowError]=useState(false);
  const errorKey=modelTextError(value,{max,required,source});
  const message=errorKey?t(errorKey):"";
  const customMessage=required&&value===""?"":message;
  useEffect(()=>{ref.current?.setCustomValidity(customMessage);},[customMessage]);
  const invalid=showError&&Boolean(message);
  const errorId=id+"-error";
  return <div><label htmlFor={id}>
    <span>{t(label)} {required&&<span aria-hidden="true">*</span>}</span>
    <input ref={ref} id={id} name={name} value={value} required={required}
      aria-invalid={invalid?"true":"false"}
      aria-describedby={invalid?errorId:undefined}
      onChange={e=>{
        const next=e.target.value;
        setInteracted(true);
        const nextErr=modelTextError(next,{max,required,source});
        e.currentTarget.setCustomValidity(required&&next===""?"":nextErr?t(nextErr):"");
        if(!nextErr)setShowError(false);
        onChange(next);
      }}
      onBlur={e=>{
        const toSubmit=e.relatedTarget instanceof HTMLButtonElement&&e.relatedTarget.type==="submit";
        if(interacted&&errorKey&&!toSubmit)setShowError(true);
      }}
      onInvalid={()=>{setInteracted(true);setShowError(true);}}/>
  </label>{invalid&&<small id={errorId} className="alert">{message}</small>}</div>;
}

type Props={
  source?:ProductIdentity;
  draft:ProductIdentityDraft;
  change:(draft:ProductIdentityDraft)=>void;
  categories?:ProductCategory[];
  error?:string;
  retry:()=>void;
  refreshing:boolean;
};

export function ProductIdentityFields({source,draft,change,categories,error,retry,refreshing}:Props){
  const {t}=useI18n(),id=useId();
  const options=Array.isArray(categories)?categories:[];
  const oldCategory=source?.category_code;
  const categoryRequired=!source||!!oldCategory;
  const pcbRequired=!source||!!source.pcb;
  return <>
    <ModelTextInput id={id+"english"} name="english_name" label="Nama model (bahasa Inggris)" value={draft.english_name}
      onChange={english_name=>change({...draft,english_name})} max={MODEL_NAME_MAX_UTF16} required={!source}
      source={source?source.english_name??null:undefined}/>
    <div><label htmlFor={id+"category"}><span>{t("Kategori produk (arsip 2100)")} {categoryRequired&&<span aria-hidden="true">*</span>}</span>
      <select id={id+"category"} name="category_code" className="themed-picker" value={draft.category_code}
        required={categoryRequired} onChange={e=>change({...draft,category_code:e.target.value})}
        aria-describedby={error||!options.length?id+"category-status":undefined}>
        <option value="">{t("Pilih…")}</option>
        {oldCategory&&!options.some(option=>option.code===oldCategory)&&<option value={oldCategory}>{oldCategory}</option>}
        {options.map(option=><option key={option.code} value={option.code}>{option.code} · {option.name}</option>)}
      </select></label>
      {error?<div className="alert"><span id={id+"category-status"} role="alert">{t(error)}</span>{" "}<button type="button"
        aria-disabled={refreshing||undefined} aria-busy={refreshing||undefined} onClick={()=>{if(!refreshing)retry();}}>{t("Coba lagi")}</button></div>:
        !options.length&&<small className="meta" role={refreshing?undefined:"status"} id={id+"category-status"}>{t(refreshing?"Memuat kategori produk…":"Belum ada kategori produk aktif.")}</small>}
    </div>
    <ModelTextInput id={id+"pcb"} name="pcb" label="PCB" value={draft.pcb}
      onChange={pcb=>change({...draft,pcb})} max={PCB_MAX_UTF16} required={pcbRequired}
      source={source?source.pcb??null:undefined}/>
  </>;
}
