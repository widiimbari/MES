import {useId,useLayoutEffect,useRef,useState,type FormEvent} from "react";
import {LoadStatus,PendingButton} from "../Feedback";
import {Icon} from "../Icon";
import {useI18n} from "../i18n/Language";
import {usePlanningData} from "../orders/planning";
import {useCommand} from "../orders/useEngineeringCommand";

type Namespace={namespace:string;family:string;profile:string;revision:number};
type Series={code:string;model_revision_id:number;serial_namespace:string;barcode_prefix:string;digits:number;first_base:string;last_base:string};

export function IdentitySeriesForm({modelId,family}:{modelId:number;family?:string}){
  const {t,number}=useI18n(),id=useId(),cmd=useCommand();
  const catalog=usePlanningData<Namespace[]>("engineering/serial-namespaces");
  const choices=catalog.data?.filter(row=>row.family===family)??[];
  const [review,setReview]=useState<Series|null>(null),[saved,setSaved]=useState("");
  const codeInput=useRef<HTMLInputElement>(null);
  const reviewSummary=useRef<HTMLParagraphElement>(null);
  const errorSummary=useRef<HTMLParagraphElement>(null);
  const [error,setError]=useState("");
  const focusCode=useRef(false);
  useLayoutEffect(()=>{
    if(review)reviewSummary.current?.focus();
    else if(focusCode.current){focusCode.current=false;codeInput.current?.focus();}
  },[review]);
  useLayoutEffect(()=>{
    if(error&&document.activeElement===document.body)errorSummary.current?.focus();
  },[error]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    if(review){
      setError("");
      try{
        const result=await cmd.run<{code:string;model_revision_id:number}>("engineering/identity-series",review);
        focusCode.current=true;setSaved(result.code);setReview(null);form.reset();
      }catch(cause){setError((cause as Error).message);}
      return;
    }
    const data=new FormData(form);
    const first=String(data.get("first_base")),last=String(data.get("last_base")),digits=Number(data.get("digits"));
    const invalid=first.length>digits?"first_base":last.length>digits||BigInt(first)>BigInt(last)?"last_base":null;
    if(invalid){
      const input=form.elements.namedItem(invalid) as HTMLInputElement;
      input.setCustomValidity(t("Periksa lebar digit dan urutan batas barcode."));input.reportValidity();return;
    }
    setSaved("");setError("");
    setReview({code:String(data.get("code")),model_revision_id:modelId,serial_namespace:String(data.get("serial_namespace")),
      barcode_prefix:String(data.get("barcode_prefix")),digits,first_base:first,last_base:last});
  }
  return <details className="form-disclosure"><summary><span>{t("Sediakan seri identitas")}</span><Icon name="chevron" size={16}/></summary>
    <div className="eng-disclosure-body">
    {catalog.error?<p className="alert" role="alert">{t(catalog.error)} <button type="button" className="secondary" onClick={catalog.refresh}>{t("Coba lagi")}</button></p>:
      !catalog.data?<LoadStatus label="Memuat namespace serial…"/>:
      !choices.length?<p className="empty" role="status">{t("Tidak ada namespace serial yang tersedia untuk keluarga model ini.")}</p>:
      <form className="eng-series-form" onSubmit={submit} onInput={event=>{
        const form=event.currentTarget;
        for(const name of ["first_base","last_base"])(form.elements.namedItem(name) as HTMLInputElement).setCustomValidity("");
        setSaved("");
      }}>
        <fieldset className="form-section" disabled={!!review||cmd.busy}><legend>{t("Seri identitas")}</legend><div className="fields">
          <label htmlFor={id+"-code"}>{t("Kode seri")}<input ref={codeInput} id={id+"-code"} name="code" required maxLength={80}/></label>
          <label htmlFor={id+"-namespace"}>{t("Namespace serial")}<select id={id+"-namespace"} className="themed-picker" name="serial_namespace" required defaultValue="">
            <option value="">{t("Pilih namespace serial")}</option>{choices.map(n=><option key={n.namespace} value={n.namespace}>{n.namespace} · {n.family} · {n.profile} · {t("Revisi")} {number(n.revision)}</option>)}
          </select></label>
          <label htmlFor={id+"-prefix"}>{t("Prefiks barcode")}<input id={id+"-prefix"} name="barcode_prefix" maxLength={100}/></label>
          <label htmlFor={id+"-digits"}>{t("Jumlah digit barcode")}<input id={id+"-digits"} name="digits" type="number" min={1} max={30} required/></label>
          <label htmlFor={id+"-first"}>{t("Batas awal barcode")}<input id={id+"-first"} name="first_base" inputMode="numeric" pattern="[0-9]{1,30}" required/></label>
          <label htmlFor={id+"-last"}>{t("Batas akhir barcode")}<input id={id+"-last"} name="last_base" inputMode="numeric" pattern="[0-9]{1,30}" required/></label>
        </div></fieldset>
        {review&&<p ref={reviewSummary} tabIndex={-1} role="status" className="notice eng-series-review">{review.code} · {review.serial_namespace} · {review.barcode_prefix+review.first_base.padStart(review.digits,"0")} – {review.barcode_prefix+review.last_base.padStart(review.digits,"0")}</p>}
        {review&&error&&<p ref={errorSummary} tabIndex={-1} className="alert" role="alert">{t(error)}</p>}
        {saved&&<p className="notice" role="status">{t("Seri {code} tersimpan.",{code:saved})}</p>}
        <div className="form-actions">{review&&<button className="secondary" type="button" disabled={cmd.busy} onClick={()=>{focusCode.current=true;setReview(null);setError("");}}>{t("Kembali")}</button>}
          <PendingButton className={review?"primary":"secondary"} type="submit" busy={cmd.busy}>{review?t("Simpan seri identitas"):t("Tinjau seri")}</PendingButton>
        </div>
      </form>}
    </div>
  </details>;
}
