import {useState,type FormEvent} from "react";
import {useI18n} from "../i18n/Language";
import {mrLabels,type MaterialRelease,type ScheduleReference} from "./planning";

const actions={reschedule:"Jadwal ulang",reduce:"Kurangi target",cancel:"Batalkan MR"} as const;
type Action=keyof typeof actions;
export type MaterialProposal={action:Action;date:string;target:number;reason:string;schedule:ScheduleReference};
type Log={action:Action;reason:string;date:string;target:number;when:string;result:string};

function readLog(mr:MaterialRelease):Log[] {
  try {
    const value:unknown=JSON.parse(localStorage.getItem("mes.mr.changes."+new URLSearchParams({wo:mr.wo,mr:mr.code}))??"[]");
    if(Array.isArray(value))return value.filter(item=>item && Object.hasOwn(actions,item.action) &&
      typeof item.reason==="string" && typeof item.when==="string" && typeof item.result==="string");
  } catch { /* The review can proceed without browser storage. */ }
  return [];
}

export function MaterialChange({mr,schedule,readOnly=false,onApply,isExample=false}:{
  mr:MaterialRelease;schedule?:ScheduleReference;readOnly?:boolean;onApply?:(proposal:MaterialProposal)=>void;isExample?:boolean;
}) {
  const {t,number}=useI18n();
  const [action,setAction]=useState<Action>("reschedule");
  const [proposal,setProposal]=useState<MaterialProposal>();
  const [feedback,setFeedback]=useState("");
  const [history,setHistory]=useState<Log[]>(()=>isExample?[]:readLog(mr));
  const locked=["ISSUED","RECEIVED","VARIANCE"].includes(mr.status) || Object.values(mr.issued).some(qty=>qty>0);
  const terminal=mr.status==="CANCELLED" || readOnly;

  function review(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(terminal)return;
    const form=new FormData(event.currentTarget);
    const reason=String(form.get("reason")).trim();
    if(!reason){setFeedback(t("Isi alasan perubahan MR."));return;}
    const date=action==="reschedule"?String(form.get("date")):mr.date;
    const target=action==="reduce"?Number(form.get("target")):mr.target;
    const nextSchedule=action==="reschedule"
      ? {line:String(form.get("line")).trim(),shift:String(form.get("shift")).trim(),reference:schedule?.reference??""}
      : schedule??{line:"",shift:"",reference:""};
    if(action==="reschedule" && date===mr.date && nextSchedule.line===(schedule?.line??"") && nextSchedule.shift===(schedule?.shift??"")) {
      setFeedback(t("Ubah tanggal, lini, atau shift sebelum meninjau jadwal ulang."));
      return;
    }
    if(action==="reduce" && (!Number.isSafeInteger(target) || target<1 || target>=mr.target)) {
      setFeedback(t("Target baru harus lebih kecil dari target MR saat ini."));
      return;
    }
    setProposal({action,date,target,reason,schedule:nextSchedule});setFeedback("");
  }

  function record() {
    if(!proposal || terminal)return;
    const result=locked?"Menunggu rekonsiliasi gudang":onApply
      ? (proposal.action==="cancel"?"MR contoh dibatalkan":"MR contoh diajukan ulang"):"Usulan perubahan untuk ditinjau";
    const item={...proposal,result,when:new Date().toISOString()};
    if(isExample){
      setHistory(old=>[item,...old]);setFeedback(t(result)+".");
      if(!locked)onApply?.(proposal);
    } else {
      const next=[item,...readLog(mr)];
      try {
        localStorage.setItem("mes.mr.changes."+new URLSearchParams({wo:mr.wo,mr:mr.code}),JSON.stringify(next));
        setFeedback(t("{result}. Tersimpan di browser ini.",{result:t(result)}));
      } catch {setFeedback(t("{result}. Tersedia selama halaman ini terbuka.",{result:t(result)}));}
      setHistory(next);
    }
    setProposal(undefined);
  }

  return <div className="pp-mr-change">
    <h3>{t("Perubahan {code}",{code:mr.code})}</h3>
    <dl className="workflow-facts">
      <div><dt>{t("Status MR")}</dt><dd>{t(mrLabels[mr.status])}</dd></div>
      <div><dt>{t("Target saat ini")}</dt><dd>{t("{qty} meter",{qty:number(mr.target)})}</dd></div>
      <div><dt>{t("Jadwal saat ini")}</dt><dd>{[mr.date,schedule?.line,schedule?.shift].filter(Boolean).join(" · ")}</dd></div>
    </dl>
    {terminal?<p className="meta">{t("MR ini hanya dapat ditinjau.")}</p>:<>
      {locked && <p className="workflow-message">{t("Material sudah dikeluarkan. Perubahan dicatat untuk rekonsiliasi gudang, dengan jumlah fisik dan dokumen asal tetap dapat ditelusuri.")}</p>}
      <form onSubmit={review} onChange={()=>{setProposal(undefined);setFeedback("");}}><div className="fields">
        <label>{t("Tindakan MR")}<select value={action} onChange={event=>setAction(event.target.value as Action)}>
          {Object.entries(actions).map(([id,label])=><option key={id} value={id}>{t(label)}</option>)}</select></label>
        {action==="reschedule" && <><label>{t("Tanggal produksi baru")}<input name="date" type="date" required defaultValue={mr.date}/></label>
          <label>{t("Lini baru")}<input name="line" maxLength={60} defaultValue={schedule?.line}/></label>
          <label>{t("Shift baru")}<input name="shift" maxLength={60} defaultValue={schedule?.shift}/></label></>}
        {action==="reduce" && <label>{t("Target baru MR (meter)")}<input name="target" type="number" min={1} max={mr.target-1} step={1} required/></label>}
        <label>{t("Alasan perubahan MR")}<textarea name="reason" maxLength={500} required rows={2}/></label>
      </div><div className="form-actions"><button className="secondary">{t("Tinjau perubahan MR")}</button></div></form>
      {proposal && <div className="workflow-message" aria-label={t("Pratinjau perubahan MR")}>
        <p role="status">{t(actions[proposal.action])} · {proposal.date} · {t("{qty} meter",{qty:number(proposal.target)})}.</p>
        <p>{t(locked?"Perlu rekonsiliasi fisik sebelum perubahan dapat disahkan.":proposal.action==="cancel"?"Pembatalan akan melepas target MR dari rencana aktif.":"Perubahan sebelum pengeluaran mengajukan ulang MR.")}</p>
        <p>{t("Alasan: {reason}",{reason:proposal.reason})}</p>
        <button type="button" className="secondary" onClick={record}>{t(isExample && !locked?"Terapkan pada MR contoh":"Simpan usulan perubahan MR")}</button>
      </div>}
    </>}
    {feedback && <p role="status" className="workflow-message">{feedback}</p>}
    {history.length>0 && <details className="workflow-disclosure"><summary>{t("Riwayat perubahan MR ({count})",{count:number(history.length)})}</summary><ol className="pp-history">
      {history.map((item,i)=><li key={item.when+"-"+i}><b>{t(actions[item.action])} · {t(item.result)}</b>
        <p>{item.date} · {t("{qty} meter",{qty:number(item.target)})} · {item.reason}</p></li>)}
    </ol></details>}
  </div>;
}
