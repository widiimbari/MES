import {useRef,useState,type FormEvent} from "react";
import {ngPath,repairReviewPath,repairStationPath} from "../factoryModules";
import {ngExampleUrl} from "../data";
import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import {isOpen,makeNgExamples,moveNgCase,ngCaseDefectText,ngEventNoteText,statusLabels,type CaseAction,type NgCase} from "./ngCaseFlow";

const storageKey="mes.ng-example.v1";
const queueUrl=ngExampleUrl(ngPath);
export function readNgExamples():NgCase[] {
  try {
    const saved=JSON.parse(sessionStorage.getItem(storageKey)??"null");
    if(Array.isArray(saved) && saved.length>=2 && saved.every(item=>item && typeof item.barcode==="string" &&
      Object.hasOwn(statusLabels,item.status) && Array.isArray(item.events) && item.events.length>0))return saved;
  } catch { /* A new example remains available. */ }
  return makeNgExamples();
}
export function addPqcCase(barcode:string,wo:string,station:string,defect:string) {
  const cases=readNgExamples();
  if(cases.some(item=>item.barcode===barcode))return false;
  const item:NgCase={barcode,wo,station,defect,status:"hold",events:[{actor:"Quality",label:"Temuan proses",note:defect,time:new Date().toISOString()}]};
  sessionStorage.setItem(storageKey,JSON.stringify([item,...cases]));
  return true;
}
function owner(sample:NgCase) {
  if(sample.status==="review" || !isOpen(sample))return "Quality";
  return sample.status==="retest"?"Test Station":"Repair Station";
}

function Queue({cases,detailPath=repairReviewPath}:{cases:NgCase[];detailPath?:string}) {
  const {t,locale,number}=useI18n();
  const [query,setQuery]=useState(""),[scope,setScope]=useState("open");
  const search=query.toLowerCase().trim();
  const rows=cases.filter(item=>(scope==="all" || isOpen(item)===(scope==="open")) &&
    [item.barcode,item.wo,item.station,item.defect,ngCaseDefectText(item,t),owner(item)].some(value=>value.toLowerCase().includes(search)));
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t(detailPath===repairStationPath?"Antrean perbaikan":"Antrean kasus Quality")}</h2>
      <a className="text-action" href={"#"+(detailPath===repairStationPath?repairReviewPath:repairStationPath)}>{t(detailPath===repairStationPath?"Verifikasi perbaikan":"Repair Station")}</a>
      <span className="draft-label">{t("Data contoh")}</span></div>
    <div className="fields">
      <label>{t("Cari barcode, WO, atau station")}<input type="search" value={query} onChange={event=>setQuery(event.target.value)}/></label>
      <label>{t("Status kasus")}<select value={scope} onChange={event=>setScope(event.target.value)}>
        <option value="open">{t("Terbuka")}</option><option value="closed">{t("Ditutup")}</option><option value="all">{t("Semua kasus")}</option>
      </select></label>
    </div>
    <p className="meta" role="status">{t("{qty} dari {total} data",{qty:number(rows.length),total:number(cases.length)})}</p>
    {rows.length?<Grid headers={["Barcode","WO","Station dan temuan","Tanggal temuan","Penanggung jawab","Status"]}>
      {rows.map(item=><tr key={item.barcode}>
        <th scope="row"><a className="text-action" href={ngExampleUrl(detailPath,item.barcode)}>{item.barcode}</a></th>
        <td>{item.wo}</td><td>{item.station}<br/><small>{ngCaseDefectText(item,t)}</small></td>
        <td>{new Date(item.events[0].time).toLocaleDateString(locale)}</td><td>{t(owner(item))}</td><td>{t(statusLabels[item.status])}</td>
      </tr>)}
    </Grid>:<p className="empty">{t("Tidak ada kasus yang cocok.")}</p>}
  </section>;
}

type Apply=(action:CaseAction,note:string,noteKey?:string)=>boolean;
function RepairActions({sample,apply}:{sample:NgCase;apply:Apply}) {
  const {t}=useI18n();
  if(sample.status==="hold")return <div className="form-actions">
    <button className="primary" type="button" onClick={()=>apply("start","Unit diterima dari antrean Hold.","Unit diterima dari antrean Hold.")}>{t("Mulai perbaikan contoh")}</button>
  </div>;
  if(sample.status==="repair")return <form onSubmit={event=>{
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    apply("handover",String(fields.get("action")));
  }}>
    <label>{t("Temuan dan tindakan perbaikan")}<textarea name="action" required rows={3} maxLength={500}/></label>
    <div className="form-actions"><button className="primary">{t("Ajukan verifikasi Quality")}</button></div>
  </form>;
  return <div className="form-actions">
    <a className="primary" href={ngExampleUrl(repairReviewPath,sample.barcode)}>{t("Buka verifikasi Quality contoh")}</a>
  </div>;
}

function ReviewActions({sample,apply}:{sample:NgCase;apply:Apply}) {
  const {t}=useI18n();
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    apply(String(fields.get("action")) as CaseAction,String(fields.get("reason")));
  }
  if(sample.status==="hold" || sample.status==="repair")return <div className="form-actions">
    <a className="primary" href={ngExampleUrl(repairStationPath,sample.barcode)}>{t("Buka Repair Station contoh")}</a>
  </div>;
  if(sample.status==="review")return <form key={sample.status} onSubmit={submit}>
    <div className="fields">
      <label>{t("Keputusan Quality")}<select name="action"><option value="approve">{t("Izinkan retest")}</option><option value="hold">{t("Tetap Hold")}</option><option value="reject">{t("Tolak unit")}</option></select></label>
      <label>{t("Alasan keputusan")}<textarea name="reason" required rows={2} maxLength={500}/></label>
    </div>
    <div className="form-actions"><button className="primary">{t("Catat keputusan Quality")}</button></div>
  </form>;
  if(sample.status==="retest")return <form key={sample.status} onSubmit={submit}>
    <h3>{t("Simulasi hasil Test Station")}</h3>
    <div className="fields">
      <label>{t("Hasil retest")}<select name="action"><option value="pass">PASS</option><option value="fail">NG</option></select></label>
      <label>{t("Bukti atau catatan retest")}<textarea name="reason" required rows={2} maxLength={500}/></label>
    </div>
    <div className="form-actions"><button className="primary">{t("Catat hasil retest contoh")}</button></div>
  </form>;
  return <p className="workflow-message">{t(sample.status==="released"?"Unit contoh lulus retest dan bisa kembali ke rute.":"Kasus ditutup dengan keputusan Tolak.")}</p>;
}

function CaseDetails({sample,repair,apply}:{sample:NgCase;repair:boolean;apply:Apply}) {
  const {t,locale}=useI18n();
  return <>
    <section className="panel workflow-panel">
      <div className="panel-heading"><h2>{sample.barcode}</h2><span className="draft-label">{t(statusLabels[sample.status])}</span></div>
      <p className="meta">{sample.wo} · {sample.station} · {ngCaseDefectText(sample,t)}</p>
      <dl className="workflow-facts">
        <div><dt>{t("Penanggung jawab")}</dt><dd>{t(owner(sample))}</dd></div>
        <div><dt>{t("Percobaan pertama (FPY)")}</dt><dd>NG</dd></div>
        <div><dt>{t("Keputusan akhir")}</dt><dd>{t(isOpen(sample)?"Belum ditutup":statusLabels[sample.status])}</dd></div>
      </dl>
      {repair?<RepairActions sample={sample} apply={apply}/>:<ReviewActions sample={sample} apply={apply}/>}
      <div className="form-actions"><a className="secondary" href={queueUrl}>{t("Kembali ke antrean contoh")}</a></div>
    </section>
    <section className="panel workflow-panel">
      <h2>{t("Riwayat kasus")}</h2>
      <Grid headers={["Waktu","Bagian","Kejadian","Catatan"]}>
        {sample.events.map((item,index)=><tr key={index}>
          <td>{new Date(item.time).toLocaleString(locale)}</td><td>{t(item.actor)}</td>
          <th scope="row">{t(item.label)}</th><td>{ngEventNoteText(item,t)}</td>
        </tr>)}
      </Grid>
    </section>
  </>;
}

export function NgExample({screen,barcode,embedded=false}:{screen:string;barcode:string;embedded?:boolean}) {
  const {t}=useI18n();
  const [cases,setCases]=useState(readNgExamples);
  const current=useRef(cases);
  const [feedback,setFeedback]=useState<{screen:string;barcode:string;text:string;error?:boolean}>();
  const sample=barcode?cases.find(item=>item.barcode===barcode):cases.find(isOpen)??cases[0];
  function apply(action:CaseAction,note:string,noteKey?:string) {
    const active=current.current.find(item=>item.barcode===sample?.barcode);
    if(!active)return false;
    try {
      const revised=moveNgCase(active,action,note,noteKey);
      const next=current.current.map(item=>item.barcode===active.barcode?revised:item);
      current.current=next;
      setCases(next);
      let text=t("Status contoh diperbarui.")+" "+t(statusLabels[revised.status])+".";
      try {sessionStorage.setItem(storageKey,JSON.stringify(next));}
      catch {text+=" "+t("Riwayat tersedia selama contoh ini terbuka.");}
      setFeedback({screen,barcode:active.barcode,text});
      return true;
    } catch(error) {
      setFeedback({screen,barcode:active.barcode,text:(error as Error).message,error:true});
      return false;
    }
  }
  const message=feedback?.screen===screen && feedback.barcode===sample?.barcode?feedback:undefined;
  return <>
    {!embedded && <section className="panel raw-demo-banner">
      <div className="panel-heading"><h2>{t("Contoh alur NG & Perbaikan")}</h2><span className="draft-label">{t("Data dummy")}</span></div>
      <p className="meta">{t("Telusuri satu unit dari NG awal, Hold, Repair, keputusan Quality, hingga retest.")}</p>
      <a className="text-action" href={"#"+screen}>{t("Keluar dari contoh")}</a>
    </section>}
    {message && <p className={message.error?"alert":"notice"} role={message.error?"alert":"status"}>{message.text}</p>}
    {screen===ngPath || (embedded&&!barcode)?<Queue cases={cases} detailPath={screen===repairStationPath?repairStationPath:repairReviewPath}/>:sample?<CaseDetails key={screen+sample.barcode} sample={sample} repair={screen===repairStationPath} apply={apply}/>:
      <section className="panel"><p className="alert" role="alert">{t("Barcode contoh tidak ditemukan.")}</p><a href={queueUrl}>{t("Kembali ke antrean contoh")}</a></section>}
  </>;
}
