import {useId, useRef, useState, type FormEvent} from "react";
import {LoadStatus, PendingButton} from "../Feedback";
import {useI18n} from "../i18n/Language";
import {orderUrl, type Unit} from "../data";
import {materialReleasesPath,meterSpecUrl,meterPath,orderModelLabel,readOrderPlan,saveOrderPlan,savePlanning,usePlanningData,type CreateOrderValues,type MaterialRelease,type MeterType,type OrderDetail} from "./planning";
import {OrderClosure} from "./OrderClosure";
import {OrderReadiness} from "./OrderReadiness";
import type {Profile} from "../parameters/profiles";

import {OrderQuota} from "../workflows/OrderQuota";
import {MeterSpec} from "./MeterCatalog";
import {OrderUnitsTable} from "./OrderUnitsTable";

export function CreateOrder({initialType,example}:{initialType:string;example?:{
  types:MeterType[];initial:CreateOrderValues;onCreated:(values:CreateOrderValues)=>void;
}}) {
  const {t,number,language}=useI18n();
  const initial=example?.initial;
  const {data,error}=usePlanningData<MeterType[]>(example?null:"meter-types");
  const types=example?.types??data;
  const formId=useId();
  const [type,setType]=useState(initialType);
  const [meterInvalid,setMeterInvalid]=useState(false);
  const [target,setTarget]=useState(String(initial?.quantity??""));
  const [mode,setMode]=useState<CreateOrderValues["mode"]>(initial?.mode??"Standard");
  const [quota,setQuota]=useState<string|undefined>(initial?String(initial.materialQty):undefined);
  const [busy,setBusy]=useState(false),[failure,setFailure]=useState(""),[notice,setNotice]=useState("");
  const pending=useRef(false);
  const [created,setCreated]=useState("");
  const meter=types?.find(t=>t.code===type);
  const minimum=Math.max(1,Number(target)+(mode==="FixedQuantity"?1:0));
  const quotaValue=quota??(target?String(minimum):"");
  const quotaHint=formId+"-quota-hint";
  const meterError=formId+"-meter-error";

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(pending.current)return;
    const fields=new FormData(event.currentTarget);
    const wo=example?.initial.wo??String(fields.get("wo")??"").trim();
    const quantity=Number(target),materialQty=Number(quotaValue);
    if(!wo || !meter || !Number.isSafeInteger(quantity) || quantity<1 || quantity>50000 || !Number.isSafeInteger(materialQty) || materialQty<minimum) {
      setFailure("Periksa nomor, tipe meter dan kuota material awal.");
      return;
    }
    const expectedDate=String(fields.get("expected_date")??"");
    if(!expectedDate){setFailure("Isi tanggal target selesai.");return;}
    const plan={expectedDate,mode,materialQty};
    if(example) {example.onCreated({wo,quantity,meter_type:type,...plan});return;}
    pending.current=true;
    setBusy(true);setFailure("");setNotice("");
    try {
      await savePlanning("work-orders",{wo,quantity,meter_type:type});
      if(saveOrderPlan(wo,plan))window.location.hash=orderUrl(wo);
      else {setNotice("WO tersimpan. Penyimpanan browser tidak dapat menyimpan tanggal, mode, dan kuota.");setCreated(wo);}
    } catch(err) {setFailure((err as Error).message);}
    finally {pending.current=false;setBusy(false);}
  }

  return <section className="panel workflow-panel"><div className="panel-heading"><h2>{t("Identitas dan target produksi")}</h2>
    {example?<span className="draft-label">{t("Data dummy")}</span>:<a className="text-action" href={"#"+meterPath}>{t("Kelola tipe meter")}</a>}</div>
    <form className="meter-editor order-editor" onSubmit={submit} onChange={()=>{setFailure("");setNotice("");}}>
      <div className="meter-editor-fields">
        <fieldset className="form-section">
          <legend>{t("Identitas WO")}</legend>
          <div className="fields">
            {!example&&<label htmlFor={formId+"-wo"}>{t("Nomor WO")}<input id={formId+"-wo"} name="wo" required maxLength={64} pattern="[A-Za-z0-9._\-]+"/></label>}
            <div>
              <label htmlFor={formId+"-meter"}>{t("Tipe meter")}
                <select id={formId+"-meter"} name="meter_type" value={type} required
                  aria-invalid={meterInvalid} aria-describedby={meterInvalid?meterError:undefined}
                  onInvalid={()=>setMeterInvalid(true)} onChange={event=>{setType(event.target.value);setMeterInvalid(false);}}>
                  <option value="">{t("Pilih tipe meter")}</option>
                  {types?.map(item=><option value={item.code} key={item.code}>{orderModelLabel(item.code,item.model,item.english_name,language)}</option>)}
                </select>
              </label>
              {meterInvalid && <p className="field-error" id={meterError}>{t("Pilih tipe meter sebelum membuat WO.")}</p>}
            </div>
          </div>
          {type && types && !meter && <p role="alert" className="field-error">{t("Tipe {type} tidak ditemukan. Pilih tipe meter yang terdaftar.",{type})}</p>}
          {types?.length===0 && <p className="meta meter-note">{t("Daftarkan tipe meter sebelum membuat WO.")}</p>}
          {!types && !error && <LoadStatus label="Memuat model…"/>}
        </fieldset>
        <fieldset className="form-section">
          <legend>{t("Jadwal dan volume produksi")}</legend>
          <div className="fields">
            <label htmlFor={formId+"-date"}>{t("Tanggal target selesai")}<input id={formId+"-date"} name="expected_date" type="date" defaultValue={initial?.expectedDate} required/></label>
            <label htmlFor={formId+"-mode"}>{t("Mode WO")}<select id={formId+"-mode"} name="production_type" value={mode} onChange={e=>{setMode(e.target.value as CreateOrderValues["mode"]);setQuota(undefined);}}><option value="Standard">Standard</option><option value="FixedQuantity">FixedQuantity</option></select></label>
            <label htmlFor={formId+"-target"}>{t("Target WO (meter)")}<input id={formId+"-target"} name="quantity" value={target} onChange={e=>setTarget(e.target.value)} type="number" min="1" max="50000" step="1" required/></label>
            <div>
              <label htmlFor={formId+"-quota"}>{t("Kuota material awal (barcode komponen)")}<input id={formId+"-quota"} name="material_qty" aria-describedby={quotaHint} type="number" min={minimum} step="1" value={quotaValue} onChange={e=>setQuota(e.target.value)} required/></label>
              <p className="meta order-quota-hint" id={quotaHint}>{t(mode==="FixedQuantity"?"FixedQuantity memerlukan kuota material lebih besar dari target meter jadi.":"Standard memerlukan kuota material minimal sebesar target meter jadi.")}</p>
            </div>
          </div>
        </fieldset>
      </div>
      <section className="meter-review" aria-labelledby={formId+"-review"}>
        <h3 id={formId+"-review"}>{t("Periksa sebelum membuat WO")}</h3>
        {meter?<MeterSpec meter={meter}/>:<p className="meta">{t("Pilih tipe meter untuk melihat spesifikasinya.")}</p>}
        <dl className="meter-review-spec">
          <div><dt>{t("Target WO (meter)")}</dt><dd>{target?number(Number(target)):"—"}</dd></div>
          <div><dt>{t("Kuota awal")}</dt><dd>{quotaValue?number(Number(quotaValue)):"—"}</dd></div>
        </dl>
        <p className="meta">{t(example?"Form contoh menyimulasikan reservasi barcode dan serial.":"Simulator mengalokasikan barcode dan serial saat WO disimpan. Tanggal, mode, dan kuota dicatat di browser ini.")}</p>
        {(error||failure) && <p role="alert" className="alert">{t(error||failure)}</p>}
        {notice && <p className="notice" role="status">{t(notice)} <a className="text-action" href={orderUrl(created)}>{t("Lihat detail")}</a></p>}
        <PendingButton type="submit" disabled={!types?.length} busy={busy} pendingLabel="Mengalokasikan nomor…" className="primary">{t(example?"Buat WO contoh":"Buat WO dan alokasikan nomor")}</PendingButton>
      </section>
    </form>
  </section>;
}

export function OrderIdentities({wo,route,recipes,configurationKnown,recentUnits}:{wo:string;route?:Profile;recipes:Profile[];configurationKnown:boolean;recentUnits?:Unit[]}) {
  const {t,number}=useI18n();
  const {data,error,refresh}=usePlanningData<OrderDetail>("work-orders/"+encodeURIComponent(wo)+"?page_size=1");
  const mr=usePlanningData<MaterialRelease[]>(materialReleasesPath(wo));
  if (!data) return error ? <p className="alert" role="alert">{t(error)}</p> : <LoadStatus label="Memuat identitas unit…"/>;
  const {order}=data;
  const orderPlan=readOrderPlan(wo);
  const seen=recentUnits?.filter(unit=>unit.wo===wo);
  const progress=seen && {allocated:seen.length,started:seen.filter(u=>u.run_id).length,
    passed:seen.filter(u=>u.outcome==="PASS").length,failed:seen.filter(u=>u.outcome==="TEST_NG").length};
  return <>
    <OrderReadiness order={order} plan={orderPlan} progress={progress} route={route} recipes={recipes} configurationKnown={configurationKnown}
      releases={mr.data} mrError={mr.error} refresh={()=>{refresh();mr.refresh();}}/>
    <OrderQuota wo={wo} plan={orderPlan} quantity={order.quantity} allocated={order.quantity} releases={mr.data}/>
    <OrderClosure wo={wo} allocated={order.quantity} releases={mr.data}/>
    <section className="panel"><div className="panel-heading"><h2>{t("Alokasi identitas unit")}</h2></div>
    <MeterSpec meter={order.meter}/><a className="text-action" href={meterSpecUrl(order.meter.code)}>{t("Spesifikasi {model}",{model:order.meter.code})}</a><p>{t("{qty} unit dialokasikan · Nomor simulasi",{qty:number(order.quantity)})}</p>
    <OrderUnitsTable key={wo} wo={wo}/></section></>;
}

