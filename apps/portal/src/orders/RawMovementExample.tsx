import {useState,type FormEvent} from "react";
import {rawExampleUrl} from "../data";
import {materialReleasePath,receiptsPath} from "../factoryModules";
import {Grid} from "../components/table/Grid";
import {approveRelease,balance,dispositions,finishReturn,issueLot,lots,mrTarget,orderCode,rawMaterialCode,receiptCode,receiveLot,
  releaseCode,releaseRemainder,releaseSummary,reservedShipment,stockBin,submitReturn,type Disposition,type Movement,type RawExampleData,type ReturnRecord,type Shipment} from "./rawExample";
import type {RawAction} from "./RawReceiptExample";
import {useI18n} from "../i18n/Language";

const stockPath="warehouse/raw-material/stock";
const returnsPath="warehouse/raw-material/replacements";
const movementsPath="warehouse/raw-material/movements";

function formatReason(
  item:Pick<Movement,"reason"|"systemReason">|Pick<ReturnRecord,"reason"|"systemReason">,
  t:(text:string,values?:Record<string,string|number>)=>string,
) {
  if(item.systemReason && typeof item.systemReason==="object") {
    const {key,values}=item.systemReason;
    if(key==="Sisa dari lini produksi") return t(key);
    if((key==="Disiapkan untuk {wo}" || key==="Diterima untuk {wo}") && values && typeof values.wo==="string") {
      return t(key,values);
    }
  }
  return item.reason || "—";
}

function ShipmentHandover({shipment,act}:{shipment:Shipment;act:RawAction}) {
  const {t,number}=useI18n();
  const remaining=reservedShipment(shipment);
  function receive(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const qty=Number(new FormData(event.currentTarget).get("quantity"));
    act(previous=>receiveLot(previous,shipment.id,qty),
      qty<remaining?"Penerimaan sebagian tercatat. Sisa tetap dicadangkan pada lot asal.":"Jumlah diterima tercatat.");
  }
  function release(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason=String(new FormData(event.currentTarget).get("reason")).trim();
    act(previous=>releaseRemainder(previous,shipment.id,reason),"Sisa cadangan kembali tersedia di lokasi semula.");
  }
  return <div className="pp-mr-change">
    <h3>{t("Serah terima kiriman {id} · {lot}",{id:shipment.id,lot:shipment.lot})}</h3>
    <p className="meta">{t("Sisa pengeluaran {qty} pcs masih dicadangkan pada lot ini.",{qty:number(remaining)})}</p>
    <form onSubmit={receive}><div className="fields">
      <label>{t("Jumlah terima kiriman {id}",{id:shipment.id})}<input name="quantity" type="number" min={1} step={1} required/></label>
    </div><div className="form-actions"><button className="primary">{t("Catat penerimaan produksi")}</button></div></form>
    {shipment.received>0 && <details className="workflow-disclosure"><summary>{t("Kembalikan sisa ke gudang")}</summary>
      <form onSubmit={release}><label>{t("Alasan pengembalian sisa")}<input name="reason" required maxLength={160}/></label>
        <div className="form-actions"><button className="secondary">{t("Selesaikan pengembalian sisa")}</button></div>
      </form>
    </details>}
  </div>;
}

export function RawReleaseExample({data,act}:{data:RawExampleData;act:RawAction}) {
  const {t,number}=useI18n();
  const summary=releaseSummary(data);
  const candidates=lots.filter(l=>balance(data,l.code).available>0);
  const available=candidates.reduce((n,l)=>n+balance(data,l.code).available,0);
  const status=!data.approved?"Menunggu persetujuan gudang":summary.outstanding===0?"Material lengkap":
    summary.reserved && summary.netReceived?"Selisih serah terima":summary.reserved?"Menunggu serah terima":summary.issued?"Kurang material":"Siap untuk pengeluaran";
  function issue(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    const values=new FormData(form);
    if(act(previous=>issueLot(previous,String(values.get("lot")),Number(values.get("quantity"))),"Pengeluaran tercatat. Jumlah keluar dicadangkan sampai diterima produksi."))form.reset();
  }
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{releaseCode}</h2><span className="draft-label">{t(status)}</span></div>
    <p className="meta">{orderCode} · {rawMaterialCode} · BOM R2 · {t("Satuan pcs")}</p>
    <Grid headers={["Diminta","Stok tersedia","Keluar total","Diterima total","Retur produksi","Sisa dicadangkan","Kebutuhan tersisa"]}>
      <tr>{[mrTarget,available,summary.issued,summary.received,summary.returned,summary.reserved,summary.outstanding].map((n,i)=><td key={i}>{number(n)}</td>)}</tr>
    </Grid>
    <div className="form-actions">
      <a className="secondary" href={rawExampleUrl(stockPath,{tab:"bom",revision:"2"})}>{t("Lihat BOM yang dipakai")}</a>
      <a className="secondary" href={rawExampleUrl(movementsPath,{doc:releaseCode})}>{t("Mutasi untuk {code}",{code:releaseCode})}</a>
      {summary.received>0 && <a className="secondary" href={rawExampleUrl(returnsPath)}>{t("Retur dan penggantian")}</a>}
    </div>
    {!data.approved && <div className="form-actions"><button className="primary" onClick={()=>{
      act(approveRelease,"MR disetujui. Cek lot sebelum mencatat pengeluaran.");
    }}>{t("Setujui MR contoh")}</button></div>}
    {data.approved && summary.toIssue>0 && (candidates.length?<form onSubmit={issue} className="pp-mr-change">
      <h3>{t(summary.issued?"Pengeluaran lanjutan":"Pengeluaran gudang")}</h3>
      <div className="fields">
        <label>{t("Lot tersedia untuk MR")}<select name="lot" required><option value="">{t("Pilih lot")}</option>
          {candidates.map(l=><option key={l.code} value={l.code}>{l.code} · {stockBin(data,l.code)} · {number(balance(data,l.code).available)} pcs</option>)}
        </select></label>
        <label>{t("Jumlah keluar (pcs)")}<input name="quantity" type="number" min={1} max={summary.toIssue} step={1} defaultValue={summary.toIssue} required/></label>
      </div><div className="form-actions"><button className="primary">{t("Catat pengeluaran per lot")}</button></div>
    </form>:<p className="workflow-message">{t("Belum ada lot yang tersedia.")}{" "}<a className="text-action" href={rawExampleUrl(receiptsPath)}>{t("Buka Incoming & IQC")}</a></p>)}
    {data.shipments.length>0 && <>
      <h3 className="raw-section-title">{t("Rincian per kiriman")}</h3>
      <Grid headers={["Kiriman","Lot","Lokasi asal","Keluar","Diterima","Kembali ke gudang","Sisa dicadangkan"]}>
        {data.shipments.map(s=><tr key={s.id}><td>{s.id}</td><th scope="row">{s.lot}</th><td>{stockBin(data,s.lot)}</td>
          <td>{number(s.issued)}</td><td>{number(s.received)}</td><td>{number(s.released)}</td><td>{number(reservedShipment(s))}</td></tr>)}
      </Grid>
      {data.shipments.filter(s=>reservedShipment(s)>0).map(s=><ShipmentHandover key={s.id+":"+s.received} shipment={s} act={act}/>)}
    </>}
  </section>;
}

function ReturnReview({item,act}:{item:ReturnRecord;act:RawAction}) {
  const {t,number}=useI18n();
  function finish(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const disposition=String(new FormData(event.currentTarget).get("disposition")) as Disposition;
    act(previous=>finishReturn(previous,item.code,disposition),"Retur diperiksa. Riwayat stok dan kebutuhan MR diperbarui.");
  }
  return <form className="pp-mr-change" onSubmit={finish}>
    <h3>{t("Pemeriksaan {code}",{code:item.code})}</h3>
    <p className="meta">{item.lot} · {number(item.qty)} pcs · {t(item.condition)} · {formatReason(item,t)}</p>
    <div className="fields"><label>{t("Keputusan {code}",{code:item.code})}<select name="disposition">
      {item.condition==="Layak" && <option value="accept">{t("Kembali ke stok tersedia")}</option>}
      <option value="hold">{t("Masuk Hold")}</option><option value="reject">{t("Masuk Reject")}</option>
    </select></label></div>
    <div className="form-actions"><button className="secondary">{t("Selesaikan pemeriksaan {code}",{code:item.code})}</button></div>
  </form>;
}
export function RawReturnsExample({data,act}:{data:RawExampleData;act:RawAction}) {
  const {t,number}=useI18n();
  const canReturn=lots.filter(l=>balance(data,l.code).production>
    data.returns.filter(r=>r.lot===l.code && !r.disposition).reduce((n,r)=>n+r.qty,0));
  const summary=releaseSummary(data);
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    const f=new FormData(form);
    const entry={lot:String(f.get("lot")),qty:Number(f.get("quantity")),
      condition:String(f.get("condition")) as ReturnRecord["condition"],reason:String(f.get("reason")).trim()};
    if(act(previous=>submitReturn(previous,entry),"Retur dicatat. Lakukan pemeriksaan sebelum saldo berpindah."))form.reset();
  }
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t("Retur dari produksi")}</h2><a className="text-action" href={rawExampleUrl(materialReleasePath)}>{t("MR asal {code}",{code:releaseCode})}</a></div>
    <p className="meta">{orderCode} · {rawMaterialCode} · {t("Penggantian mengikuti kebutuhan tersisa pada MR asal.")}</p>
    {canReturn.length>0?<form onSubmit={submit}><div className="fields">
      <label>{t("Lot untuk retur")}<select name="lot" required><option value="">{t("Pilih lot yang sudah diterima")}</option>
        {canReturn.map(l=><option value={l.code} key={l.code}>{l.code}</option>)}</select></label>
      <label>{t("Jumlah retur (pcs)")}<input name="quantity" type="number" min={1} step={1} required/></label>
      <label>{t("Kondisi barang")}<select name="condition">{["Layak","Rusak","Perlu pemeriksaan"].map(condition=><option key={condition} value={condition}>{t(condition)}</option>)}</select></label>
      <label>{t("Alasan retur")}<input name="reason" maxLength={160} required/></label>
    </div><div className="form-actions"><button className="primary">{t("Ajukan retur contoh")}</button></div></form>:
      <p className="empty">{t("Belum ada jumlah yang bisa diretur. Buka MR untuk mencatat penerimaan produksi.")}</p>}
    <h3 className="raw-section-title">{t("Riwayat retur")}</h3>
    {data.returns.length>0 ?
      <Grid headers={["Nomor retur","MR asal","Lot","Jumlah","Kondisi","Status","Alasan"]}>
        {data.returns.map(item=><tr key={item.code}>
          <td>{item.disposition?<a href={rawExampleUrl(movementsPath,{doc:item.code})} className="text-action">{item.code}</a>:item.code}</td>
          <td><a href={rawExampleUrl(materialReleasePath)} className="text-action">{releaseCode}</a></td><td>{item.lot}</td>
          <td>{number(item.qty)} pcs</td><td>{t(item.condition)}</td><td>{t(item.disposition?dispositions[item.disposition]:"Menunggu pemeriksaan")}</td><td>{formatReason(item,t)}</td></tr>)}
      </Grid>:<p className="empty">{t("Belum ada retur.")}</p>}
    {data.returns.filter(item=>!item.disposition).map(item=><ReturnReview key={item.code} item={item} act={act}/>)}
    {summary.returned>0 && summary.outstanding>0 && <p className="workflow-message">{t("Kebutuhan tersisa {qty} pcs setelah retur.",{qty:number(summary.outstanding)})}{" "}
      <a className="text-action" href={rawExampleUrl(materialReleasePath)}>{t("Proses penggantian di MR asal")}</a></p>}
  </section>;
}

export function RawLedgerExample({data,documentFilter,lotFilter}:{data:RawExampleData;documentFilter:string;lotFilter:string}) {
  const {t,number,locale}=useI18n();
  const [query,setQuery]=useState(documentFilter || lotFilter),[type,setType]=useState(""),[date,setDate]=useState("");
  const search=query.trim().toLowerCase();
  const rows=data.movements.filter(m=>
    (!type || type===m.kind) && (!date || localDate(m.time)===date) &&
    (!search || [m.document,m.lot,m.location,rawMaterialCode].some(value=>value.toLowerCase().includes(search))));
  const fields=["onHand","reserved","production","held","rejected"] as const;
  const kindList=[...new Set(data.movements.map(m=>m.kind))];
  function localDate(time:string) { return new Date(time).toLocaleDateString("sv-SE"); }
  function documentLink(document:string) {
    return rawExampleUrl(document===receiptCode?receiptsPath:document===releaseCode?materialReleasePath:returnsPath);
  }
  return <section className="panel workflow-panel">
    <h2>{t("Riwayat mutasi per lot")}</h2>
    <div className="fields">
      <label>{t("Cari dokumen, material, atau lot")}<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <label>{t("Jenis mutasi")}<select value={type} onChange={e=>setType(e.target.value)}><option value="">{t("Semua mutasi")}</option>
        {kindList.map(kind=><option key={kind} value={kind}>{t(kind)}</option>)}</select></label>
      <label>{t("Tanggal mutasi")}<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    </div>
    <p className="meta">{t("{count} mutasi ditemukan",{count:number(rows.length)})}</p>
    {rows.length?<Grid headers={["Waktu","Dokumen asal","Mutasi","Material","Lot","Lokasi","Δ Gudang","Δ Cadangan","Δ Produksi","Δ Hold","Δ Reject","Alasan"]}>
      {[...rows].reverse().map(m=><tr key={m.id}>
        <td>{new Date(m.time).toLocaleString(locale)}</td><td><a href={documentLink(m.document)} className="text-action">{m.document}</a></td>
        <td>{t(m.kind)}</td><td>{rawMaterialCode}</td><td>{m.lot}</td><td>{m.location}</td>
        {fields.map(field=><td key={field}>{number(m.delta[field]??0)}</td>)}<td>{formatReason(m,t)}</td>
      </tr>)}
    </Grid>:<p className="empty">{t(data.movements.length?"Tidak ada mutasi yang cocok.":"Mutasi muncul sesudah IQC atau pengeluaran pertama.")}</p>}
  </section>;
}
