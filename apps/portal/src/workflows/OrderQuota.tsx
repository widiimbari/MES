import {useState,type FormEvent} from "react";
import {useI18n} from "../i18n/Language";
import type {MaterialRelease,OrderPlan} from "../orders/planning";

const actions = {supplement:"Supplement",target:"Perubahan target",void:"Pembatalan unit belum dipakai"} as const;
type Action=keyof typeof actions;
type Draft={action:Action;quantity:number;reason:string;time:string};

function readHistory(wo:string):Draft[] {
  try {
    const saved:unknown=JSON.parse(localStorage.getItem("mes.wo.proposals."+wo)??"[]");
    if(Array.isArray(saved)) return saved.filter(d=>d && Object.hasOwn(actions,d.action) &&
      typeof d.quantity==="number" && typeof d.reason==="string" && typeof d.time==="string");
  } catch { /* The form remains available for the current session. */ }
  return [];
}

export function OrderQuota({wo,quantity,started,allocated,releases,plan}:{
  wo:string;quantity:number;plan?:OrderPlan;started?:number;allocated?:number;releases?:MaterialRelease[];
}) {
  const {t,number,locale}=useI18n();
  const [action,setAction]=useState<Action>("supplement");
  const [history,setHistory]=useState(()=>readHistory(wo));
  const [draft,setDraft]=useState<Draft>();
  const [error,setError]=useState("");
  const [saved,setSaved]=useState("");
  const mrTarget=releases?.filter(mr=>mr.status!=="CANCELLED").reduce((total,mr)=>total+mr.target,0);
  const unused=allocated!==undefined && started!==undefined?allocated-started:undefined;
  function review(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const amount=Number(fields.get("extra"));
    const reason=String(fields.get("reason")).trim();
    if (!reason) {setError(t("Isi alasan perubahan."));return;}
    if (action==="target" && (mrTarget===undefined || amount<Math.max(started??0,mrTarget) || amount===quantity)) {
      setError(t("Target baru harus berbeda dan minimal sebesar target MR yang sudah diajukan serta jumlah unit yang sudah mulai diuji."));
      return;
    }
    if (action==="void" && (allocated===undefined || amount>(unused??allocated))) {
      setError(t("Jumlah yang diusulkan melebihi batas unit yang diketahui, atau jumlah tersebut belum dapat diverifikasi."));
      return;
    }
    setError("");setDraft({action,quantity:amount,reason,time:""});
  }
  function saveDraft() {
    if(!draft)return;
    const item={...draft,time:new Date().toISOString()};
    let next=[item,...history];
    try {
      next=[item,...readHistory(wo)];
      localStorage.setItem("mes.wo.proposals."+wo,JSON.stringify(next));
      setSaved(t("Usulan tercatat di browser ini."));
    } catch {setSaved(t("Penyimpanan browser tidak tersedia. Usulan dapat ditinjau sampai halaman ditutup."));}
    setHistory(next);setDraft(undefined);
  }
  const amountLabel=action==="supplement"?"Tambahan kuota (unit)":action==="target"?"Target baru (meter)":"Jumlah unit yang diusulkan batal";
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t("Kuota dan perubahan WO")}</h2><span className="draft-label">{t("Usulan lokal")}</span></div>
    <dl className="workflow-facts">
      <div><dt>{t("Kuota material")}</dt><dd>{plan?t("{qty} · Catatan lokal",{qty:number(plan.materialQty)}):t("Menunggu kontrak server")}</dd></div>
      <div><dt>{t("Unit belum mulai diuji")}</dt><dd>{unused===undefined?"—":number(unused)}</dd></div>
    </dl>
    <details className="workflow-disclosure"><summary>{t("Siapkan Supplement atau perubahan WO")}</summary>
      <form onSubmit={review} onChange={()=>{setDraft(undefined);setError("");setSaved("");}}>
        <div className="fields">
          <label>{t("Jenis perubahan")}<select value={action} onChange={e=>setAction(e.target.value as Action)}>{Object.entries(actions).map(([key,label])=><option value={key} key={key}>{t(label)}</option>)}</select></label>
          <label key={action}>{t(amountLabel)}<input name="extra" type="number" min={1} max={50000} step={1} required/></label>
          <label>{t(action!=="supplement"?"Alasan penambahan atau perubahan":"Alasan penambahan")}<textarea name="reason" required maxLength={500} rows={2}/></label>
        </div>
        <div className="form-actions"><button className="secondary">{t(action==="supplement"?"Tinjau Supplement":"Tinjau usulan perubahan")}</button></div>
      </form>
      {error && <p className="alert" role="alert">{error}</p>}
      {draft && <div className="workflow-message">
        <p role="status">{draft.action==="supplement"
          ? t("Usulan +{qty} unit. Target produksi tetap {target} meter.",{qty:number(draft.quantity),target:number(quantity)})
          : t(actions[draft.action])+" · "+number(draft.quantity)+". "+t(draft.action==="void"
            ? "Daftar barcode yang layak dibatalkan akan diperiksa saat persetujuan. Nomor batal tetap tercatat dan tidak dapat digunakan ulang."
            : "Alokasi unit akan diperiksa saat usulan disetujui.")}</p>
        <p>{t("Alasan: {reason}",{reason:draft.reason})}</p>
        <div className="form-actions"><button type="button" className="secondary" onClick={saveDraft}>{t("Simpan usulan lokal")}</button></div>
      </div>}
      {saved && <p className="workflow-message" role="status">{saved}</p>}
      <p className="meta">{t("Persetujuan, perubahan kuota dan pembatalan nomor menunggu API produksi.")}</p>
    </details>
    <details className="workflow-disclosure"><summary>{t("Riwayat usulan lokal ({count})",{count:number(history.length)})}</summary>
      {history.length?<ol className="pp-history">{history.map((item,i)=><li key={item.time+"-"+i}>
        <strong>{t(actions[item.action])} · {number(item.quantity)}</strong>
        <p>{item.reason}</p><time dateTime={item.time}>{new Date(item.time).toLocaleString(locale)}</time>
      </li>)}</ol>:<p className="empty">{t("Belum ada usulan tercatat di browser ini.")}</p>}
    </details>
  </section>;
}
