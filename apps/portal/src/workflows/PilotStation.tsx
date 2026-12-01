import {useState,type FormEvent} from "react";
import {useI18n} from "../i18n/Language";
import {usePlanningData,type MeterType} from "../orders/planning";

const scenarios = {
  ready:["Scan diterima","Uji fisik selesai","Hasil tersimpan lokal","ACK server diterima"],
  refused:["Scan ditolak","Perangkat tetap diam","Alasan masuk log admission"],
  offline:["Scan diterima","Uji fisik selesai","Hasil tersimpan lokal","Menunggu koneksi untuk sinkronisasi"],
  conflict:["Hasil tersimpan lokal","Server menolak versi berbeda","Tahan untuk review supervisor"],
  fault:["Uji dihentikan","FAULT_ERROR · Periksa komunikasi alat","Tahan untuk review teknisi"],
  aborted:["Uji dibatalkan","ABORTED · Simpan proses dan alasan batal"],
} as const;

export function PilotStation() {
  const {t}=useI18n();
  const {data:models,error}=usePlanningData<MeterType[]>("meter-types");
  const [mode,setMode]=useState("manual");
  const [result,setResult]=useState<{station:string;model:string;item:string;expected:string;scenario:keyof typeof scenarios}>();
  function simulate(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    setResult({station:String(fields.get("station")).trim(),model:String(fields.get("model")),item:String(fields.get("item")),expected:String(fields.get("expected")),scenario:String(fields.get("scenario")) as keyof typeof scenarios});
  }
  return <div className="workflow-layout">
    <section className="panel workflow-panel">
      <div className="panel-heading"><h2>{t("Kesiapan bench pilot")}</h2><span className="draft-label">{t("Simulasi UI")}</span></div>
      <p className="meta">{t("Siapkan satu model dan satu station untuk menguji alur dari pemindaian hingga hasil diterima.")}</p>
      <form onSubmit={simulate} onChange={()=>setResult(undefined)}><div className="fields">
        <label>{t("Model pilot")}<select name="model" required><option value="">{t("Pilih model meter")}</option>{models?.map(m=><option key={m.code} value={m.code}>{m.code} · {m.model}</option>)}</select></label>
        <label>{t("Identitas station")}<input name="station" required maxLength={80}/></label>
        <label>{t("Revisi HW / FW")}<input name="revision" required maxLength={80}/></label>
        <label>{t("Perangkat dan koneksi")}<input name="device" required maxLength={120} placeholder={t("Contoh Scanner via USB")}/></label>
        <label>{t("WO dan barcode contoh")}<input name="sample" required maxLength={120}/></label>
        <label>{t("Item uji")}<input name="item" required maxLength={100} placeholder={t("Contoh STATUS_READY")}/></label>
        <label>{t("Nilai harapan")}<input name="expected" required maxLength={100} placeholder={t("Contoh ON")}/></label>
        <label>{t("Mode station")}<select value={mode} onChange={e=>setMode(e.target.value)}><option value="manual">{t("Manual")}</option><option value="plc">{t("Dipicu PLC")}</option></select></label>
        {mode==="plc" && <><label>{t("Controller dan protokol")}<input required maxLength={100}/></label>
          <label>{t("Identitas boot / cycle / slot")}<input required maxLength={100}/></label>
          <label>{t("Tag Start / Busy / Done / ACK")}<input required maxLength={160}/></label></>}
        <label>{t("Skenario")}<select name="scenario"><option value="ready">{t("Berhasil sinkron")}</option><option value="refused">{t("Scan ditolak")}</option><option value="offline">{t("Jaringan putus")}</option><option value="conflict">{t("Konflik data")}</option><option value="fault">{t("Gangguan alat")}</option><option value="aborted">{t("Dibatalkan")}</option></select></label>
      </div>{error && <p role="alert" className="alert">{t(error)}</p>}
      {models?.length===0 && <p className="empty"><a href="#engineering/models/meter-types?new=1" className="text-action">{t("Daftarkan model pilot di Engineering")}</a></p>}
      <div className="form-actions"><button className="primary" disabled={!models?.length}>{t("Jalankan simulasi station")}</button></div></form>
    </section>
    <section className="panel workflow-panel"><h2>{t("Urutan kejadian station")}</h2>
      {result?<><p className="workflow-message" role="status">{result.station} · {result.model}</p>
        <p className="meta">{result.item} · {t("Harapan {value}",{value:result.expected})}</p>
        <ol className="workflow-steps">{scenarios[result.scenario].map((step,i)=><li key={step}><b>{t(step)}</b><span>{t("Langkah {n}",{n:i+1})}</span></li>)}</ol></>:
        <p className="empty">{t("Pilih skenario untuk melihat keputusan dan status sinkronisasi.")}</p>}
    </section>
  </div>;
}
