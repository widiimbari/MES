import {useState} from "react";
import {rawExampleUrl} from "../data";
import {materialReleasePath,receiptsPath} from "../factoryModules";
import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import {balance,lots,rawMaterialCode,receiptCode,releaseCode,stockBin,supplierName,type RawExampleData} from "./rawExample";

const stockPath="warehouse/raw-material/stock";
const ledgerPath="warehouse/raw-material/movements";

export function RawStockExample({data,bom,revision}:{data:RawExampleData;bom:boolean;revision:string}) {
  const {t,number}=useI18n();
  const version=revision==="1"?"1":"2";
  const [query,setQuery]=useState("");
  const search=query.toLowerCase().trim();
  const rows=lots.filter(l=>!search || [l.code,rawMaterialCode,stockBin(data,l.code),"PCB Meter"].some(v=>v.toLowerCase().includes(search)));
  return <>
    <nav className="raw-tabs" aria-label={t("Stok dan BOM contoh")}>
      <a href={rawExampleUrl(stockPath)} aria-current={bom?undefined:"page"}>{t("Stok per lot")}</a>
      <a href={rawExampleUrl(stockPath,{tab:"bom",revision:"2"})} aria-current={bom?"page":undefined}>{t("Riwayat BOM")}</a>
    </nav>
    {bom?<section className="panel workflow-panel">
      <div className="panel-heading"><h2>{t("BOM meter prabayar contoh")}</h2><span className="draft-label">{t(version==="2"?"Revisi aktif R2":"Riwayat R1")}</span></div>
      <div className="fields"><label>{t("Revisi BOM contoh")}<select value={version} onChange={e=>{
        window.location.hash=rawExampleUrl(stockPath,{tab:"bom",revision:e.target.value});
      }}><option value="2">{t("R2 · Berlaku 24 November 2026")}</option><option value="1">{t("R1 · Berlaku 1 November 2026")}</option></select></label></div>
      <Grid headers={["Kode material","Komponen","Satuan","Jumlah per meter","Scrap (%)","Berlaku mulai"]}>
        <tr><td>{rawMaterialCode}</td><td>PCB Meter</td><td>pcs</td><td>1</td><td>{version==="2"?0:2}</td><td>{version==="2"?"2026-11-24":"2026-11-01"}</td></tr>
      </Grid>
      <p className="workflow-message">{t("Snapshot {code} menggunakan BOM R2, dengan kebutuhan 10 pcs PCB untuk 10 meter.",{code:releaseCode})}</p>
      <a className="secondary" href={rawExampleUrl(materialReleasePath)}>{t("Kembali ke {code}",{code:releaseCode})}</a>
    </section>:<section className="panel workflow-panel">
      <div className="panel-heading"><h2>{t("Saldo bahan per lot dan lokasi")}</h2><label>{t("Cari material atau lot")}<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>
      {!data.inspections?<p className="empty">{t("Saldo masuk setelah IQC selesai.")}{" "}<a className="text-action" href={rawExampleUrl(receiptsPath)}>{t("Buka {code}",{code:receiptCode})}</a></p>:
        rows.length?<Grid headers={["Material","Lot","Lokasi stok","On-hand","Dicadangkan","Tersedia","Hold · QC-HOLD","Reject · QC-REJECT","Di produksi"]}>
          {rows.map(l=>{
            const qty=balance(data,l.code);
            return <tr key={l.code}><td>{rawMaterialCode}</td><th scope="row"><a className="text-action" href={rawExampleUrl(ledgerPath,{lot:l.code})}>{l.code}</a></th>
              <td>{qty.onHand>0?stockBin(data,l.code):qty.held>0?"QC-HOLD":qty.rejected>0?"QC-REJECT":"—"}</td>
              <td>{number(qty.onHand)}</td><td>{number(qty.reserved)}</td><td>{number(qty.available)}</td>
              <td>{number(qty.held)}</td><td>{number(qty.rejected)}</td><td>{number(qty.production)}</td></tr>;
          })}
        </Grid>:<p className="empty">{t("Material atau lot tidak ditemukan.")}</p>}
    </section>}
  </>;
}

const suppliers=[
  {code:"SUP-DEMO-01",name:supplierName,material:rawMaterialCode,part:"P-NUS-PCB-01",state:"Disetujui",reference:"QA-DEMO-01"},
  {code:"SUP-DEMO-02",name:"PT Sirkuit Contoh",material:rawMaterialCode,part:"P-SIR-102",state:"Ditahan",reference:"Evaluasi label lot belum selesai"},
];

export function RawSupplierExample() {
  const {t}=useI18n();
  const [status,setStatus]=useState(""),[query,setQuery]=useState("");
  const rows=suppliers.filter(s=>(!status||s.state===status) &&
    [s.code,s.name,s.material,s.part].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="panel workflow-panel">
    <h2>{t("Status pemasok per material")}</h2>
    <div className="fields">
      <label>{t("Cari pemasok atau material")}<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <label>{t("Status pemasok")}<select value={status} onChange={e=>setStatus(e.target.value)}>
        <option value="">{t("Semua status")}</option><option value="Disetujui">{t("Disetujui")}</option><option value="Ditahan">{t("Ditahan")}</option>
      </select></label>
    </div>
    {rows.length?<Grid headers={["Pemasok","Material","Part number pemasok","Kualifikasi","Referensi"]}>
      {rows.map(s=><tr key={s.code}><td>{s.code} · {s.name}</td><td>{s.material}</td><td>{s.part}</td><td>{t(s.state)}</td><td>{s.reference==="Evaluasi label lot belum selesai"?t(s.reference):s.reference}</td></tr>)}
    </Grid>:<p className="empty">{t("Pemasok tidak ditemukan.")}</p>}
    <div className="form-actions"><a className="secondary" href={rawExampleUrl(receiptsPath)}>{t("Lihat surat jalan {code}",{code:receiptCode})}</a></div>
  </section>;
}
