import {useState,type FormEvent} from "react";
import {BarcodeLookup} from "../Trace";
import {traceUrl,unitStatus,type Unit} from "../data";
import {usePlanningData} from "../orders/planning";
import {useI18n} from "../i18n/Language";

function Records({barcode,mode}:{barcode:string;mode:"repair"|"packing"}) {
  const {t}=useI18n();
  const {data:unit,error,refresh}=usePlanningData<Unit>("units/"+encodeURIComponent(barcode));
  const [review,setReview]=useState<{decision:string;reason:string}>();
  function decide(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const reason=String(fields.get("reason")).trim();
    if (reason) setReview({decision:String(fields.get("decision")),reason});
  }
  if(error)return <p role="alert" className="alert">{t(error)}</p>;
  if(!unit)return <p role="status" className="empty">{t("Memeriksa unit…")}</p>;
  return <>
    <dl className="workflow-facts">
      <div><dt>{t("Barcode")}</dt><dd><a href={traceUrl(unit.barcode)} className="text-action">{unit.barcode}</a></dd></div>
      <div><dt>{t("Work order")}</dt><dd>{unit.wo}</dd></div>
      <div><dt>{t("Hasil terakhir")}</dt><dd>{t(unitStatus(unit))}</dd></div>
      {mode==="packing" && <div><dt>{t("Gate simulator")}</dt><dd>{t(unit.simulated_gate?"Terbuka (simulator)":"Tertahan")}</dd></div>}
    </dl>
    {mode==="packing" ? <>
      <p className="workflow-message">{t("Packing produksi menunggu bukti kelulusan rute dan pengecekan versi status unit saat dikemas.")}</p>
      <button type="button" className="secondary" onClick={refresh}>{t("Periksa ulang hasil")}</button>
    </> : unit.outcome==="TEST_NG" ? <>
      <form onSubmit={decide} onChange={()=>setReview(undefined)}>
        <div className="fields"><label>{t("Keputusan QC")}<select name="decision"><option value="Ajukan retest">{t("Ajukan retest")}</option><option value="Tahan unit">{t("Tahan unit")}</option></select></label>
          <label>{t("Temuan dan alasan")}<textarea name="reason" required rows={2} maxLength={500}/></label></div>
        <div className="form-actions"><button className="primary">{t("Tinjau keputusan QC")}</button></div>
      </form>
      {review && <p className="workflow-message" role="status">{t("Pratinjau keputusan QC: {decision} · {reason}. Eksekusi dan persetujuan menunggu API retest.",{decision:t(review.decision),reason:review.reason})}</p>}
    </> : <p className="empty">{t("Usulan retest tersedia untuk unit dengan hasil TEST_NG.")}</p>}
  </>;
}
export function UnitReview({initialBarcode,mode}:{initialBarcode:string;mode:"repair"|"packing"}) {
  const {t}=useI18n();
  const [query,setQuery]=useState({barcode:initialBarcode,revision:0});
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t(mode==="repair"?"Review retest per unit":"Gate kelulusan packing")}</h2><span className="draft-label">{t(mode==="repair"?"Pratinjau persetujuan":"Bukti simulator")}</span></div>
    <BarcodeLookup barcode={initialBarcode} onSearch={barcode=>setQuery({barcode,revision:query.revision+1})}/>
    {query.barcode && <Records key={query.revision} barcode={query.barcode} mode={mode}/>}
  </section>;
}
