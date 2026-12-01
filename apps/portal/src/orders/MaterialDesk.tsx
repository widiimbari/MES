import {useLayoutEffect, useRef, useState, type FormEvent} from "react";
import {useI18n} from "../i18n/Language";
import {LoadStatus, PendingButton, RecordedNotice, type RecordedAction} from "../Feedback";
import {Grid} from "../components/table/Grid";
import {requirement,useSave,type Bom,type Stock} from "./RawMaterials";
import {dailyPath,materialReleasesPath,meterBomUrl,meterSpecUrl,mrLabels,savePlanning,saveSchedule,usePlanningData,
  type MaterialRelease,type PlannedOrder} from "./planning";
import {materialRouteUrl,orderUrl,releaseUrl} from "../data";
import {productionReceiptPath,productionStartPath} from "../factoryModules";

type Mode="planning"|"warehouse"|"production";

function RequestMaterials({wo,onSave,releases}:{wo:string;onSave:()=>void;releases?:MaterialRelease[]}) {
  const {t}=useI18n();
  const {data:orders,error}=usePlanningData<PlannedOrder[]>("work-orders");
  const [selected,setSelected]=useState(wo);
  const order=orders?.find(o=>o.wo===selected);
  const otherReleases=usePlanningData<MaterialRelease[]>(selected && wo && selected!==wo?materialReleasesPath(selected):null);
  return <section className="panel form-panel"><h2>{t("Permintaan produksi harian")}</h2><label>{t("Work order")}<select aria-label={t("Work order untuk MR")} required value={selected} onChange={e=>setSelected(e.target.value)}><option value="">{t("Pilih WO")}</option>{orders?.map(o=><option key={o.wo}>{o.wo}</option>)}</select></label>
    {error && <p className="alert" role="alert">{t(error)}</p>}{order && <BomRequest key={order.wo} order={order} onSave={()=>{onSave();if(wo && selected!==wo)otherReleases.refresh();}} releases={wo && selected!==wo?otherReleases.data:releases}/>}</section>;
}
function BomRequest({order,onSave,releases}:{order:PlannedOrder;onSave:()=>void;releases?:MaterialRelease[]}){
  const {t,locale}=useI18n();
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format;
  const bom=usePlanningData<Bom>("raw/bom/"+encodeURIComponent(order.meter.code));
  const stock=usePlanningData<Stock[]>("raw/materials"),save=useSave();
  const error=bom.error||stock.error;
  const [target,setTarget]=useState(""),[saved,setSaved]=useState(false);
  const [scheduleNotice,setScheduleNotice]=useState("");
  const n=Number(target);
  const allocatedTarget=releases?.filter(mr=>mr.wo===order.wo).reduce((total,mr)=>total+mr.target,0);
  const remaining=allocatedTarget===undefined?undefined:Math.max(0,order.quantity-allocatedTarget);
  const validTarget=remaining!==undefined && Number.isSafeInteger(n) && n>0 && n<=remaining;
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,f=new FormData(form);
    if(!validTarget || !bom.data?.lines.length)return;
    const code=String(f.get("mr"));
    const schedule={line:String(f.get("line")).trim(),shift:String(f.get("shift")).trim(),reference:String(f.get("reference")).trim()};
    void save.run(async()=>{
      await savePlanning("material-releases",{code,wo:order.wo,production_date:f.get("date"),target:n,bom_revision:bom.data?.revision});
      const savedLocal=saveSchedule(order.wo,code,schedule);
      setScheduleNotice(savedLocal?"":"MR tersimpan. Catatan jadwal tidak bisa disimpan di browser ini.");
      form.reset();setTarget("");setSaved(true);onSave();
    },"MR siap diproses gudang.");
  }
  return <form onSubmit={submit}><div className="form-actions"><a href={meterSpecUrl(order.meter.code)} className="text-action">{t("Spesifikasi {model}",{model:order.meter.code})}</a><a href={meterBomUrl(order.meter.code)} className="text-action">{t("Buka BOM tipe meter")}</a></div>
    <div className="fields"><label>{t("Nomor MR")}<input name="mr" required maxLength={64}/></label><label>{t("Tanggal produksi")}<input name="date" type="date" required/></label>
    <label>{t("Target harian (meter)")}<input name="target" value={target} onChange={e=>setTarget(e.target.value)} type="number" min="1" max={remaining} required/></label></div>
    <p className="meta">{remaining===undefined?t("Sisa target untuk MR belum terverifikasi."):t("Sisa target untuk MR {qty} meter.",{qty:number(remaining)})}</p>
    <details className="workflow-disclosure"><summary>{t("Tambahkan referensi jadwal")}</summary>
      <p className="meta">{t("Catatan lini dan shift disimpan di browser ini untuk referensi Planning.")}</p>
      <div className="fields"><label>{t("Lini")}<input name="line" maxLength={60}/></label>
      <label>{t("Shift")}<input name="shift" maxLength={60}/></label>
      <label>{t("Referensi jadwal")}<input name="reference" maxLength={100}/></label></div>
    </details>
    <h3>{t("Kebutuhan raw material")} {bom.data?.revision ? "· BOM R"+bom.data.revision:""}</h3>
    {bom.data?.lines.length?<Grid headers={["Material","Satuan","Per meter","Scrap (%)","Jumlah diminta","Stok tersedia","Kekurangan"]}>{bom.data.lines.map(l=>{
      const available=stock.data?.find(m=>m.code===l.code);
      const needed=validTarget?requirement(l,n):undefined;
      const shortage=needed!==undefined && available?Math.max(0,Math.round((needed-available.available)*10000)/10000):undefined;
      return <tr key={l.code}><td>{l.code}</td><td>{available?.uom??"—"}</td><td>{number(l.per_meter)}</td><td>{number(l.scrap_pct)}</td>
        <td>{needed===undefined?"—":number(needed)}</td><td>{available?number(available.available):"—"}</td>
        <td>{shortage===undefined?"—":shortage>0?<strong>{t("Kurang {qty}",{qty:number(shortage)})}</strong>:t("Cukup")}</td></tr>;
    })}</Grid>:
      !bom.error && (bom.data ? <p className="empty" role="status">{t("Belum ada BOM aktif untuk tipe meter ini.")}</p> : <LoadStatus label="Memuat BOM…"/>)}
    {error && <p className="alert" role="alert">{t(error)}</p>}{save.feedback}
    {scheduleNotice && <p role="alert" className="alert">{t(scheduleNotice)}</p>}
    {saved && <a className="text-action" href={releaseUrl(order.wo)}>{t("Buka pengeluaran gudang")}</a>}
    <div className="form-actions"><PendingButton className="primary" busy={save.busy} disabled={!validTarget||!bom.data?.lines.length}>{t("Ajukan MR")}</PendingButton></div></form>;
}

function ReleaseDocument({mr,mode,onRecorded,barcode}:{mr:MaterialRelease;mode:Mode;onRecorded:(action:RecordedAction)=>void;barcode:string}) {
  const {t,locale}=useI18n();
  const format=new Intl.NumberFormat(locale,{maximumFractionDigits:10});
  const fmt=(qty:number|undefined)=>qty===undefined?"—":format.format(qty);
  const issue=mode==="warehouse" && mr.status==="APPROVED", receive=mode==="production" && mr.status==="ISSUED";
  const [failure,setFailure]=useState("");
  const [saving,setSaving]=useState<"approve"|"counts"|"variance">();
  const [recorded,setRecorded]=useState(false);
  const pending=useRef(false);
  const [draft,setDraft]=useState<Record<string,string>>({});
  const [review,setReview]=useState<Record<string,number>>();
  const reviewHeading=useRef<HTMLHeadingElement>(null);
  const [resolution,setResolution]=useState<{action:string;reason:string}>();
  const resolutionOptions=["Cek fisik ulang","Kembalikan sisa ke gudang","Ajukan koreksi stok"];
  const excess=review && mr.lines.some(l=>review[l.code]>(mr.issued[l.code]??0));
  const locked=Boolean(saving)||recorded;
  useLayoutEffect(()=>{
    if(review)reviewHeading.current?.focus();
  },[review]);

  async function post(action:"approve"|"counts"|"variance",counts:Record<string,number>={}) {
    if(pending.current || recorded)return;
    pending.current=true;
    setSaving(action);setFailure("");
    const endpoint=action==="approve"?"approve":issue?"issue":"receive";
    try {
      await savePlanning("material-releases/"+encodeURIComponent(mr.code)+"/"+endpoint,counts);
      setRecorded(true);setReview(undefined);
      const message=action==="approve"?"MR {code} disetujui gudang."
        : issue?"Pengeluaran MR {code} tercatat."
        : action==="variance"?"Penerimaan MR {code} tercatat dengan selisih. Gudang perlu meninjaunya.":"Penerimaan MR {code} tercatat.";
      onRecorded({code:mr.code,message});
    }
    catch(err){setFailure((err as Error).message);}finally{pending.current=false;setSaving(undefined);}
  }
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(pending.current || recorded)return;
    const missing=mr.lines.find(({code})=>!draft[code]?.trim() || !Number.isFinite(Number(draft[code])) || Number(draft[code])<0);
    if(missing){setFailure(t("Lengkapi jumlah material {code}.",{code:missing.code}));return;}
    const counts=Object.fromEntries(mr.lines.map(l=>[l.code,Number(draft[l.code])]));
    if (receive && mr.lines.some(l=>counts[l.code]!==mr.issued[l.code])) {
      setFailure("");setReview(counts);
      return;
    }
    await post("counts",counts);
  }
  const statusTone=mr.status==="RECEIVED"?"PASS":mr.status==="VARIANCE"?"status-warning":"";
  return <article className="panel workflow-panel"><div className="panel-heading"><h3>{mr.code}</h3><span className={"status "+statusTone}>{t(mrLabels[mr.status])}</span></div>
    <p><a className="text-action" href={orderUrl(mr.wo)}>{mr.wo}</a> · {mr.date} · {t("Target {qty} meter",{qty:fmt(mr.target)})} · <a className="text-action" href={meterSpecUrl(mr.meter_type)}>{mr.meter_type}</a>{mr.revision>0 && " · BOM R"+mr.revision}</p>
    <form onSubmit={submit} onChange={()=>setReview(undefined)}><Grid headers={["Material","Satuan","Diminta","Keluar gudang","Diterima produksi","Selisih terima − keluar"]}>
    {mr.lines.map(l=><tr key={l.code}><th scope="row">{l.code}</th><td>{l.uom}</td><td>{fmt(l.qty)}</td>
      <td>{issue?<input aria-label={t("Jumlah dikeluarkan {code}",{code:l.code})} name={"qty-"+l.code} value={draft[l.code]??""} onChange={e=>setDraft({...draft,[l.code]:e.target.value})} type="number" disabled={locked} required min="0" step="any"/>:fmt(mr.issued[l.code])}</td>
      <td>{receive?<input aria-label={t("Jumlah diterima {code}",{code:l.code})} name={"qty-"+l.code} value={draft[l.code]??""} onChange={e=>setDraft({...draft,[l.code]:e.target.value})} type="number" disabled={locked} required min="0" step="any"/>:fmt(mr.received[l.code])}</td>
      <td>{mr.received[l.code]===undefined?"—":fmt(mr.received[l.code]-mr.issued[l.code])}</td></tr>)}</Grid>
    {mode==="warehouse" && mr.status==="REQUESTED" && <PendingButton type="button" className="secondary" busy={saving==="approve"} disabled={locked} onClick={()=>void post("approve")}>{t("Setujui MR")}</PendingButton>}
    {failure && <p className="alert" role="alert">{t(failure)}</p>}{(issue||receive) && <div className="form-actions"><PendingButton className="primary" busy={saving==="counts"} disabled={locked}>{t(issue?"Catat pengeluaran":"Konfirmasi jumlah diterima")}</PendingButton></div>}</form>
    {review && <section className="workflow-message mr-variance-review" aria-label={t("Tinjau selisih jumlah")}>
      <h4 ref={reviewHeading} tabIndex={-1}>{t(excess?"Jumlah terima melebihi pengeluaran":"Penerimaan sebagian")}</h4>
      <ul>{mr.lines.filter(l=>review[l.code]!==mr.issued[l.code]).map(l=><li key={l.code}>{t("{code} · Keluar {issued} · Terima {received} {uom}",{code:l.code,issued:fmt(mr.issued[l.code]),received:fmt(review[l.code]),uom:l.uom})}</li>)}</ul>
      <p>{t(excess?"Penerimaan ditahan. Cek ulang jumlah fisik dan cocokkan dokumen pengeluaran dengan gudang.":"Hanya jumlah yang diterima yang berpindah ke produksi. Selisih tetap dicadangkan sampai ditinjau gudang.")}</p>
      {!excess && <div className="form-actions"><PendingButton type="button" busy={saving==="variance"} disabled={locked} className="secondary" onClick={()=>void post("variance",review)}>{t("Catat jumlah yang diterima")}</PendingButton></div>}
    </section>}
    {mode==="production" && (mr.status==="RECEIVED" || mr.status==="VARIANCE") && <div className="form-actions">
      <a className="secondary" href={materialRouteUrl(productionStartPath,{wo:mr.wo,mr:mr.code,barcode})}>{t("Tinjau kesiapan produksi")}</a>
    </div>}
    {mode==="warehouse" && mr.status==="VARIANCE" && <details className="workflow-disclosure"><summary>{t("Tinjau penyelesaian selisih")}</summary>
      <form onChange={()=>setResolution(undefined)} onSubmit={event=>{
        event.preventDefault();
        const fields=new FormData(event.currentTarget);
        const reason=String(fields.get("reason")).trim();
        if(reason)setResolution({action:String(fields.get("resolution")),reason});
      }}><div className="fields">
        <label>{t("Usulan tindak lanjut")}<select name="resolution">{resolutionOptions.map(option=><option key={option} value={option}>{t(option)}</option>)}</select></label>
        <label>{t("Alasan dan referensi")}<textarea name="reason" rows={2} maxLength={500} required/></label>
      </div><div className="form-actions"><button className="secondary">{t("Tinjau usulan")}</button></div></form>
      {resolution && <p role="status" className="workflow-message">{t("Pratinjau penyelesaian: {action} · {reason}. Pembukuan menunggu persetujuan melalui API.",{action:t(resolution.action),reason:resolution.reason})}</p>}
    </details>}
  </article>;
}

export function MaterialDesk({mode,wo,selectedMr="",barcode=""}:{mode:Mode;wo:string;selectedMr?:string;barcode?:string}) {
  const {t}=useI18n();
  const {data,error,refresh}=usePlanningData<MaterialRelease[]>(materialReleasesPath(wo));
  const [recorded,setRecorded]=useState<RecordedAction>();
  const records=selectedMr?data?.filter(mr=>mr.code===selectedMr):data;
  return <>{mode==="planning" && <RequestMaterials wo={wo} onSave={refresh} releases={data}/>}
    <section aria-label={t("MR simulator lokal")}><h2>{t("MR Harian")} {wo && "· "+wo}</h2>
      <p className="meta">{t("Pengeluaran mencadangkan material. Konfirmasi jumlah fisik oleh produksi memindahkan saldo dari gudang ke produksi.")}</p>
      {selectedMr && <a href={mode==="warehouse"?releaseUrl(wo,barcode):materialRouteUrl(mode==="production"?productionReceiptPath:dailyPath,{wo,barcode})} className="text-action">{t("Lihat semua MR untuk WO")}</a>}
      <RecordedNotice action={recorded}/>
      {error?<div className="alert connection-alert" role="alert"><span>{t(error)}</span>
        <button type="button" onClick={refresh}>{t("Muat ulang data")}</button>
      </div>:!records?<LoadStatus label="Memuat MR…"/>:!records.length?<p className="empty">{t(selectedMr?"MR tidak ditemukan untuk WO ini.":"Belum ada permintaan material harian.")}</p>:
      records.map(mr=><ReleaseDocument key={mr.code+mr.status} mr={mr} mode={mode} barcode={barcode} onRecorded={action=>{
        setRecorded(action);refresh();
      }}/>)}</section></>;
}

