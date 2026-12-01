import {useState,type FormEvent} from "react";
import {useI18n} from "../i18n/Language";
import {
  autoLinePath,lineLossPath,materialReleasePath,productionReceiptPath,productionStartPath,productionStockPath,
} from "../factoryModules";
import {materialRouteUrl} from "../data";
import {WorkOrderReleaseStatus} from "../orders/WorkOrderReleaseStatus";
import {isMaterialReady,materialReleasesPath,mrLabels,usePlanningData,type MaterialRelease} from "../orders/planning";

export function ProductionFlow() {
  const {t}=useI18n();
  return <details className="panel incoming-flow">
    <summary>{t("Alur kerja Production")}</summary>
    <ol>
      <li><h3>{t("Terima material")}</h3><p>{t("Cocokkan jumlah fisik per MR. Tinjau selisih bersama Warehouse sebelum menutup serah terima.")}</p>
        <a className="text-action" href={"#"+productionReceiptPath}>{t("Buka penerimaan MR")}</a></li>
      <li><h3>{t("Siapkan pelaksanaan")}</h3><p>{t("Tinjau rilis WO, rute, dan kebutuhan bahan untuk lini serta shift. Verifikasi barcode unit sebelum masuk station.")}</p>
        <a className="text-action" href={"#"+productionStartPath}>{t("Periksa kesiapan lini")}</a></li>
      <li><h3>{t("Jalankan rute")}</h3><p>{t("Ikuti proses manual dan AutoLine. Laser Validation memeriksa serial, Test mencatat hasil, dan Repair menangani unit NG.")}</p>
        <a className="text-action" href={"#"+autoLinePath}>{t("Buka rute station")}</a></li>
    </ol>
    <p className="incoming-balance"><strong>{t("Material setelah diterima.")}</strong>{" "}{t("Periksa sisa lini. Catat loss, kerusakan, atau scrap pada WO dan MR asal sebelum mengajukan pengganti.")}{" "}
      <a className="text-action" href={"#"+lineLossPath}>{t("Tinjau kejadian material")}</a></p>
  </details>;
}

export function ProductionStart({wo,mr,barcode}:{wo:string;mr:string;barcode:string}) {
  const {t}=useI18n();
  const {data,error}=usePlanningData<MaterialRelease[]>(wo?materialReleasesPath(wo):null);
  const release=data?.find(row=>row.code===mr);
  const material=release?isMaterialReady(release)?"Material lengkap":release.status==="RECEIVED"?"Jumlah material kurang":mrLabels[release.status]:
    error?"Data MR tidak dapat dimuat":data && mr?"MR tidak ditemukan":wo && mr?"Memuat status MR…":"Pilih MR dari halaman penerimaan";
  const receive=materialRouteUrl(productionReceiptPath,{wo,mr,barcode});
  const identity=materialRouteUrl("work-order/baru",{wo,barcode});
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t("Kesiapan pelaksanaan")}</h2><span className="draft-label">{t("Tinjauan UI")}</span></div>
    {(wo||mr) && <p className="meta">{[wo,mr].filter(Boolean).join(" · ")}</p>}
    <ul className="workflow-steps">
      <li><strong>{t("Serah terima material")}</strong><a className="text-action" href={receive}>{t(material)}</a></li>
      <li><WorkOrderReleaseStatus wo={wo}/></li>
      <li><strong>{t("Barcode dan serial")}</strong><a className="text-action" href={identity}>{t("Verifikasi unit")}</a></li>
    </ul>
    <p className="meta">{t("Mulai pelaksanaan setelah WO dirilis, kebutuhan material untuk sesi terpenuhi, dan station aktif sudah ditetapkan.")}</p>
    {release?.status==="VARIANCE" && <p className="workflow-message">
      {t("Selesaikan selisih serah terima bersama Warehouse.")}{" "}
      <a className="text-action" href={materialRouteUrl(materialReleasePath,{wo,mr,barcode})}>{t("Tinjau MR di Warehouse")}</a>
    </p>}
    {error && <p className="alert" role="alert">{t(error)}</p>}
    <div className="form-actions">
      <a className="secondary" href={receive}>{t("Kembali ke Terima Material")}</a>
      <a className="primary" href={"#"+autoLinePath}>{t("Coba simulasi AutoLine")}</a>
    </div>
  </section>;
}

const cases=[
  {name:"Hilang",note:"Cek fisik ulang dan catat hasil investigasi sebelum penyesuaian stok."},
  {name:"Rusak / NG",note:"Pisahkan barang fisik dan minta keputusan Quality. Kaitkan ke unit atau station jika relevan."},
  {name:"Scrap",note:"Catat scrap aktual dan bukti disposisi setelah persetujuan."},
];
const demo={wo:"WO-DEMO-LINI-01",mr:"MR-DEMO-LINI-01",material:"PCB-METER-01",lot:"PCB-2401",remaining:8};

export function ProductionMaterialLoss() {
  const {t,number}=useI18n();
  const [review,setReview]=useState<{kind:string;qty:number;reason:string;replacement:boolean}>();
  const [error,setError]=useState("");
  function preview(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const qty=Number(fields.get("qty")),reason=String(fields.get("reason")).trim();
    if(!Number.isSafeInteger(qty) || qty<1 || qty>demo.remaining || !reason){
      setError(t("Isi alasan dan jumlah antara 1 dan {max} pcs.",{max:number(demo.remaining)}));
      return;
    }
    setError("");
    setReview({kind:String(fields.get("kind")),qty,reason,replacement:fields.has("replacement")});
  }
  const matchedNote=review?cases.find(item=>item.name===review.kind)?.note:undefined;
  return <>
    <section className="panel workflow-panel">
      <h2>{t("Pilih jalur penanganan")}</h2>
      <ul className="workflow-steps">
        <li><strong>{t("Selisih saat serah terima")}</strong><a className="text-action" href={"#"+productionReceiptPath}>{t("Cocokkan pada MR penerimaan")}</a></li>
        <li><strong>{t("Hilang, rusak, atau scrap setelah terima")}</strong><span>{t("Laporkan terhadap stok lini dan lot asal")}</span></li>
        <li><strong>{t("Sisa fisik masih layak")}</strong><a className="text-action" href="#warehouse/raw-material/replacements">{t("Proses retur ke Warehouse")}</a></li>
      </ul>
    </section>
    <section className="panel workflow-panel">
      <div className="panel-heading"><h2>{t("Contoh laporan kejadian material")}</h2><span className="draft-label">{t("Data dummy")}</span></div>
      <p className="meta">{demo.wo} · {demo.mr} · {demo.material} · Lot {demo.lot}</p>
      <p className="meta">{t("Diterima 100 pcs · Terpakai 92 pcs · Sisa lini 8 pcs.")}</p>
      <form onSubmit={preview} onChange={()=>{setReview(undefined);setError("");}}>
        <div className="fields">
          <label>{t("Jenis kejadian")}<select name="kind">{cases.map(item=><option key={item.name} value={item.name}>{t(item.name)}</option>)}</select></label>
          <label>{t("Jumlah terdampak (pcs)")}<input name="qty" type="number" required min={1} max={demo.remaining} step={1}/></label>
          <label>{t("Alasan dan bukti")}<textarea name="reason" rows={2} maxLength={500} required/></label>
        </div>
        <label className="production-checkbox"><input name="replacement" type="checkbox"/> {t("Perlu material pengganti")}</label>
        <div className="form-actions"><button type="submit" className="primary">{t("Tinjau laporan")}</button></div>
      </form>
      {error && <p className="alert" role="alert">{error}</p>}
      {review && <div className="workflow-message" role="status">
        <strong>{t(review.kind)} · {number(review.qty)} pcs · Lot {demo.lot}</strong>
        <p>{t("Alasan · {reason}",{reason:review.reason})}</p>
        {matchedNote && <p>{t(matchedNote)}</p>}
        <p>{review.replacement?t("Usulan pengganti {qty} pcs mengikuti hasil review dan MR asal.",{qty:number(review.qty)}):t("Kejadian ditinjau tanpa usulan pengganti.")}{" "}{t("Pratinjau saldo lini {qty} pcs.",{qty:number(demo.remaining)})}</p>
      </div>}
      <div className="form-actions"><a className="secondary" href={"#"+productionStockPath}>{t("Lihat stok lini")}</a></div>
    </section>
  </>;
}
