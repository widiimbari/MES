import {useState,type FormEvent} from "react";
import {releaseUrl} from "../data";
import {productionOverviewPath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {MaterialChange,type MaterialProposal} from "./MaterialChange";
import {WorkOrderReleaseStatus} from "./WorkOrderReleaseStatus";
import type {Profile} from "../parameters/profiles";
import {Grid} from "../components/table/Grid";
import type {Bom} from "./RawMaterials";
import {dailyPath,isMaterialReady,meterBomUrl,meterSpecUrl,mrLabels,orderStages,profileName,readSchedule,usePlanningData,
  type MaterialRelease,type OrderPlan,type OrderProgress,type OrderStage,type PlannedOrder,type ScheduleReference} from "./planning";

function materialStatus(mr:MaterialRelease) {
  if (isMaterialReady(mr)) return "Material lengkap";
  if (mr.status==="RECEIVED") return "Jumlah material kurang";
  return mrLabels[mr.status];
}

export function OrderReadiness({order,plan,progress,route,recipes,configurationKnown,releases,mrError,refresh,example}:{
  order:PlannedOrder;plan?:OrderPlan;progress?:OrderProgress;example?:{bom:Bom;stage:OrderStage;
    schedule:(mr:MaterialRelease)=>ScheduleReference;apply:(mr:MaterialRelease,proposal:MaterialProposal)=>void};route?:Profile;recipes:Profile[];configurationKnown:boolean;
  releases?:MaterialRelease[];mrError?:string;refresh?:()=>void;
}) {
  const {t,number}=useI18n();
  const {data:bomData,error:bomError,refresh:refreshBom}=usePlanningData<Bom>(example?null:"raw/bom/"+encodeURIComponent(order.meter.code));
  const bom=example?.bom??bomData;
  const [release,setRelease]=useState<Profile>();
  const [statusRead,setStatusRead]=useState(0);
  const [selectedMr,setSelectedMr]=useState("");
  const selected=releases?.find(mr=>mr.code===selectedMr);
  const terminal=example?.stage==="Ditutup" || example?.stage==="Dibatalkan";
  const draft=recipes.find(p=>p.id===release?.id && p.revision===release.revision);
  const mrTarget=releases?.filter(mr=>mr.status!=="CANCELLED").reduce((total,mr)=>total+mr.target,0);
  const readyTarget=releases?.filter(isMaterialReady).reduce((total,mr)=>total+mr.target,0);
  const pending=progress && progress.started-progress.passed-progress.failed;
  const ruteLink="#set-parameter/alur?"+new URLSearchParams({model:order.meter.model,wo:order.wo});
  const mrLink="#"+dailyPath+"?"+new URLSearchParams({wo:order.wo});
  const configOk=Boolean(route && recipes.length && order.meter.ratings && bom?.lines.length);
  const status=terminal?example?.stage:!configurationKnown || !releases || !bom ? "Kesiapan belum terverifikasi" :
    !configOk ? "Lengkapi konfigurasi" : !readyTarget ? "Menunggu material" :
      readyTarget===mrTarget ? "Material lengkap untuk MR terdaftar" : "Sebagian MR siap";
  const checkLink=(label:string,href:string)=>example?<b>{t(label)}</b>:<a className="text-action" href={href}>{t(label)}</a>;
  function review(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id=new FormData(event.currentTarget).get("recipe");
    setRelease(recipes.find(p=>p.id+"@"+p.revision===id));
  }

  return <>
    <div className="workflow-layout pp-summary">
      <section className="panel workflow-panel">
        <div className="panel-heading"><h2>{t("Kesiapan WO")}</h2><span className="draft-label">{status?t(status):""}</span></div>
        {example?<><ol className="pp-stages" aria-label={t("Tahap WO")}>{orderStages.map(stage=>
          <li key={stage} aria-current={stage===example.stage?"step":undefined}>{t(stage)}</li>)}</ol>
          <p className="meta">{t("Tahap WO ini mengikuti skenario contoh.")}</p></>:<WorkOrderReleaseStatus key={statusRead} wo={order.wo} showStages/>}
        <ul className="workflow-steps">
          <li>{checkLink("Spesifikasi meter",meterSpecUrl(order.meter.code))}<span>{order.meter.ratings?order.meter.code:t("Rating belum tercatat")}</span></li>
          <li>{checkLink("Revisi rute WO",ruteLink)}<span>{route?t(route.name)+" · R"+route.revision:t(configurationKnown?"Belum diikat":"Belum terverifikasi")}</span></li>
          <li>{checkLink("Resep untuk model","#set-parameter/resep?"+new URLSearchParams({model:order.meter.model}))}<span>{recipes.length===1?t("1 pilihan draf"):recipes.length?t("{count} pilihan draf",{count:number(recipes.length)}):t(configurationKnown?"Belum tersedia":"Belum terverifikasi")}</span></li>
          <li>{checkLink("BOM aktif",meterBomUrl(order.meter.code))}<span>{bomError?t("Tidak dapat dimuat"):!bom?t("Memuat…"):bom.lines.length?"R"+bom.revision:t("Belum tersedia")}</span></li>
          <li>{checkLink("Serah terima material",releaseUrl(order.wo))}<span>{readyTarget===undefined?t("Belum terverifikasi"):t("{count} meter terpenuhi",{count:number(readyTarget)})}</span></li>
        </ul>
        {bomError && <p role="alert" className="alert">{t(bomError)}</p>}
        <details className="workflow-disclosure"><summary>{t("Tinjau paket rilis")}</summary>
          <p className="meta">{t("Rilis produksi akan mengikat model, revisi rute, resep, dan aturan serial yang digunakan WO.")}</p>
          {configOk?<form onSubmit={review} onChange={()=>setRelease(undefined)}>
            <label>{t("Versi resep untuk rilis")}<select required name="recipe"><option value="">{t("Pilih revisi resep")}</option>
              {recipes.map(p=><option key={p.id+"@"+p.revision} value={p.id+"@"+p.revision}>{t(p.name)} · R{p.revision}</option>)}</select></label>
            <div className="form-actions"><button className="secondary">{t("Periksa paket")}</button></div>
          </form>:<p className="workflow-message">{t("Lengkapi rating, ikat rute, siapkan resep model, dan periksa BOM sebelum meninjau paket.")}</p>}
          {draft && route && <dl className="workflow-facts" aria-label={t("Pratinjau paket rilis")}>
            <div><dt>{t("Tipe meter")}</dt><dd>{order.meter.code}</dd></div><div><dt>{t("Rute")}</dt><dd>{t(route.name)} · R{route.revision}</dd></div>
            <div><dt>{t("Resep")}</dt><dd>{t(draft.name)} · R{draft.revision}</dd></div><div><dt>{t("Profil serial")}</dt><dd>{t(profileName(order.meter.profile))} · {t("aturan produksi menunggu API")}</dd></div>
          </dl>}
        </details>
      </section>

      <section className="panel workflow-panel">
        <div className="panel-heading"><h2>{t("Progres WO")}</h2>{!example && <button className="secondary" type="button" onClick={()=>{refresh?.();refreshBom();setStatusRead(v=>v+1);}}>{t("Perbarui data WO")}</button>}</div>
        <dl className="workflow-facts">
          <div><dt>{t("Target total")}</dt><dd>{t("{qty} meter",{qty:number(order.quantity)})}</dd></div>
          {plan && <><div><dt>{t("Tanggal target selesai")}</dt><dd>{plan.expectedDate}{!example && " · "+t("Lokal")}</dd></div><div><dt>{t("Mode WO")}</dt><dd>{t(plan.mode)}{!example && " · "+t("Lokal")}</dd></div></>}
          <div><dt>{t("Target sudah diajukan lewat MR")}</dt><dd>{mrTarget===undefined?"—":t("{qty} meter",{qty:number(mrTarget)})}</dd></div>
          <div><dt>{t("Sisa target untuk MR")}</dt><dd>{mrTarget===undefined?"—":t("{qty} meter",{qty:number(Math.max(0,order.quantity-mrTarget))})}</dd></div>
          <div><dt>{t("Target dengan material lengkap")}</dt><dd>{readyTarget===undefined?"—":t("{qty} meter",{qty:number(readyTarget)})}</dd></div>
        </dl>
        <h3>{t(example?"Output aktual lini · Contoh":"Hasil uji unit terbaru")}</h3>
        {!example && <p className="meta">{t("Cakupan hingga 100 unit terbaru lintas WO.")}</p>}
        {progress?<dl className="workflow-facts">
          <div><dt>{t("Unit tercakup")}</dt><dd>{number(progress.allocated)}</dd></div>
          <div><dt>{t("Selesai uji")}</dt><dd>{number(progress.passed+progress.failed)}</dd></div>
          <div><dt>{t("PASS / NG")}</dt><dd>{number(progress.passed)} / {number(progress.failed)}</dd></div>
          <div><dt>{t("Sedang diuji")}</dt><dd>{number(pending??0)}</dd></div>
        </dl>:<p className="empty">{t("Rekap hasil per WO belum tersedia.")}</p>}
        {!example && <a href={"#"+productionOverviewPath} className="text-action">{t("Production Output")}</a>}
        {example && <progress className="pp-progress" aria-label={t("Progres output terhadap target")} value={progress?.passed??0} max={order.quantity}/>}
      </section>
    </div>
    <section className="panel workflow-panel">
      <div className="panel-heading"><h2>{t("Rencana harian WO")}</h2>{!example && <a className="secondary" href={mrLink}>{t("Buat MR harian")}</a>}</div>
      {mrError?<p role="alert" className="alert">{t(mrError)}</p>:!releases?<p role="status" className="empty">{t("Memuat rencana harian…")}</p>:
       releases.length===0?<p className="empty">{t("Belum ada MR harian untuk WO ini.")}</p>:
       <Grid headers={["Tanggal produksi","MR","Lini / Shift","Target (meter)","BOM","Kesiapan material","Aksi"]}>
         {[...releases].sort((a,b)=>a.date.localeCompare(b.date)||a.code.localeCompare(b.code)).map(mr=>{
           const schedule=example?example.schedule(mr):readSchedule(order.wo,mr.code);
           const reference=schedule&&[schedule.line,schedule.shift,schedule.reference].filter(Boolean).join(" · ");
           return <tr key={mr.code}><td>{mr.date}</td><td>{example?mr.code:<a className="text-action" href={releaseUrl(order.wo)+"&"+new URLSearchParams({mr:mr.code})}>{mr.code}</a>}</td>
             <td>{reference?<>{reference}<br/><small>{t(example?"Data dummy":"Catatan lokal")}</small></>:"—"}</td><td>{number(mr.target)}</td>
             <td>{mr.revision?"R"+mr.revision:"—"}</td><td>{t(materialStatus(mr))}</td>
             <td><button type="button" className="text-action" aria-label={t("Tinjau perubahan {code}",{code:mr.code})} aria-expanded={selectedMr===mr.code}
               onClick={()=>setSelectedMr(current=>current===mr.code?"":mr.code)}>{t("Perubahan MR")}</button></td></tr>;
         })}
       </Grid>}
      {selected && <MaterialChange key={selected.code} mr={selected} schedule={example?example.schedule(selected):readSchedule(order.wo,selected.code)}
        readOnly={terminal} isExample={Boolean(example)} onApply={example?proposal=>example.apply(selected,proposal):undefined}/>}
    </section>
  </>;
}
