import {useI18n} from "../i18n/Language";
import {MeterSpecification} from "../components/MeterSpecification";

type MaterialLot = {lot:string; material:string; qty:number; incoming:string; iqc:string; result:string};
type StationResult = {run:string; station:string; item:string; outcome:string; cycle:number; actual: {
  error_pct?:number; scanned_serial?:string; communication?:boolean; visual_ok?:boolean;
}};
type Repair = {status:string; repair:string | null; failed_run:string; verification_run:string | null};

export type DatabaseTrace = {
  barcode:string; serial:string; stage:string; wo:string; mr:string | null; issue_id:string | null; receipt_id:string | null;
  lots:MaterialLot[] | null; station_history:StationResult[] | null; defects:Repair[] | null;
  packing_no:string | null; box:string | null; pallet:string | null; oqc_no:string | null; oqc_result:string | null;
  ust_ref:string | null; fg_receipt:string | null; putaway_location:string | null; current_fg_location:string | null;
  delivery_no:string | null; destination:string | null; customer:string | null; dispatched_at:string | null;
  pod_no:string | null; received_at:string | null;
};

export function DeliveryTrace({trace}: {trace:DatabaseTrace}) {
  const {t,number,locale}=useI18n();
  const timestamp=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"});
  const labels:Record<string,string>={Delivered:"Diterima di tujuan", Dispatched:"Dalam perjalanan ke pelanggan",
    InStock:"Tersimpan di gudang barang jadi",Created:"Unit terdaftar"};
  const fields=(items:[string,string | null][]) => <dl className="details">{items.map(([label,value])=>
    <div key={label}><dt>{t(label)}</dt><dd>{value ?? "—"}</dd></div>)}</dl>;
  return <>
    <section className="panel">
      <div className="panel-heading"><h2>{trace.barcode}</h2><strong>{t(labels[trace.stage] ?? trace.stage)}</strong></div>
      <p className="meta">{t("Data penelusuran dari PostgreSQL")}</p>
      {fields([["Nomor seri",trace.serial],["Work order",trace.wo],["MR Harian",trace.mr],["ID pengeluaran material",trace.issue_id],
        ["ID penerimaan produksi",trace.receipt_id]])}
    </section>
    <MeterSpecification lookup="barcode" value={trace.barcode}/>
    <section className="panel"><h2>{t("Asal material dan inspeksi")}</h2>
      {trace.lots?.length ? <ul>{trace.lots.map(lot=><li key={lot.lot}>
        <strong>{lot.material} · {lot.lot}</strong> · {number(lot.qty)} · {lot.incoming} · {lot.iqc} ({t(lot.result)})
      </li>)}</ul> : <p className="meta">{t("Belum ada pemakaian material untuk unit ini.")}</p>}
    </section>
    <section className="panel"><h2>{t("Riwayat pengujian unit")}</h2>
      {trace.station_history?.length ? <ol>{trace.station_history.map(run=><li key={run.run+run.item}>
        <strong>{run.station}</strong> · {run.item} · {t("Siklus uji {n}",{n:number(run.cycle)})} · {t(run.outcome)}
        {run.actual?.error_pct != null && " · "+number(run.actual.error_pct)+" %"}
        {run.actual?.scanned_serial && " · "+run.actual.scanned_serial}
      </li>)}</ol> : <p className="meta">{t("Belum ada hasil station untuk unit ini.")}</p>}
      {trace.defects?.map(defect=><p key={defect.failed_run} className="meta">{t("Tindakan perbaikan")} · {defect.repair ?? "—"} · {t(defect.status)}</p>)}
    </section>
    <section className="panel"><h2>{t("Barang jadi dan pengiriman")}</h2>
      {fields([["Packing list",trace.packing_no],["Box / pallet",[trace.box,trace.pallet].filter(Boolean).join(" / ") || null],
        ["OQC",[trace.oqc_no,trace.oqc_result && t(trace.oqc_result)].filter(Boolean).join(" · ") || null],["UST",trace.ust_ref],
        ["Penerimaan barang jadi",trace.fg_receipt],["Lokasi saat diterima",trace.putaway_location],
        ["Lokasi stok saat ini",trace.current_fg_location],["Surat jalan",trace.delivery_no],["Tujuan pengiriman",trace.destination],
        ["Pelanggan penerima",trace.customer],["Waktu diberangkatkan",trace.dispatched_at && timestamp.format(new Date(trace.dispatched_at))],
        ["Bukti terima pelanggan",trace.pod_no],["Waktu diterima pelanggan",trace.received_at && timestamp.format(new Date(trace.received_at))]])}
    </section>
  </>;
}
