import {useState,type FormEvent} from "react";
import {deliveriesPath,finishedProductsPath,packingListCreatePath,packingListPath,ustQualityPath} from "../factoryModules";
import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import {
  boxCode,confirmJimatek,finishedLocations,finishedPallets,jimatekModel,packedMeters,packingCsv,palletCode,palletSize,
  pickQuantity,placeDemoPallet,planJimatek,readFinishedGoodsDemo,saveFinishedGoodsDemo,stagedPallet,workOrder,
  type PackingDocument,type PackingPlan,
} from "./finishedGoodsDemo";

export const createPackingListUrl="#"+packingListCreatePath;

export function packingDocumentUrl(path:string,code:string) {
  return "#"+path+"?"+new URLSearchParams({pl:code});
}

export function packingWorkOrders(doc:PackingDocument) {
  return [...new Set(doc.picks.map(pick=>workOrder(pick.pallet)))].join(", ");
}

function translateFinishedGoodsError(message:string,t:(text:string,values?:Record<string,string|number>)=>string) {
  const shortage=/^Stok siap alokasi ([\d.,]+) unit\. Kurang ([\d.,]+) unit\.$/.exec(message);
  if(shortage) return t("Stok siap alokasi {available} unit. Kurang {short} unit.",{available:shortage[1],short:shortage[2]});
  return t(message);
}

function PickList({plan}:{plan:PackingPlan}) {
  const {number}=useI18n();
  return <div className="fg-picks"><Grid headers={["Lokasi ambil","Pallet","Work order","Box","Jumlah meter"]}>
    {plan.picks.map(pick=><tr key={pick.pallet}>
      <td>{pick.location}</td><th scope="row">{palletCode(pick.pallet)}</th><td>{workOrder(pick.pallet)}</td>
      <td>{number(pick.boxes.length)}</td><td>{number(pickQuantity(pick))}</td>
    </tr>)}
  </Grid></div>;
}

export function PackingListBuilder() {
  const {t,number}=useI18n();
  const [quantity,setQuantity]=useState("10000");
  const [preview,setPreview]=useState<PackingPlan>();
  const [error,setError]=useState("");
  const pallets=finishedPallets(readFinishedGoodsDemo());
  const available=pallets.reduce((sum,pallet)=>sum+pickQuantity(pallet),0);
  function previewList(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      setPreview(planJimatek(readFinishedGoodsDemo(),Number(quantity)));
      setError("");
    } catch(error) {
      setPreview(undefined);
      setError((error as Error).message);
    }
  }
  function save() {
    if(!preview)return;
    try {
      const {data,doc}=confirmJimatek(readFinishedGoodsDemo(),preview);
      saveFinishedGoodsDemo(data);
      window.location.hash=packingDocumentUrl(packingListPath,doc.code);
    } catch(error) {
      setError((error as Error).message);
    }
  }
  return <section className="panel workflow-panel" aria-labelledby="packing-builder">
    <div className="panel-heading"><h2 id="packing-builder">{t("Buat packing list otomatis")}</h2><span className="draft-label">{t("Data dummy")}</span></div>
    <dl className="workflow-facts">
      <div><dt>{t("Tujuan")}</dt><dd>Jimatek</dd></div>
      <div><dt>{t("Tipe meter contoh")}</dt><dd>{jimatekModel}</dd></div>
      <div><dt>{t("Stok siap alokasi")}</dt><dd>{t("{qty} unit",{qty:number(available)})}</dd></div>
    </dl>
    <form onSubmit={previewList}>
      <div className="fields"><label>{t("Jumlah meter yang diminta")}<input type="number" min={1} step={1} value={quantity} required onChange={event=>{
        setQuantity(event.target.value);
        setPreview(undefined);
        setError("");
      }}/></label></div>
      <p className="meta">{t("Pallet yang lebih dulu diterima dipilih dahulu. Stok contoh diambil per box utuh berisi 20 meter.")}</p>
      <div className="form-actions">
        <button className="primary">{t("Susun packing list")}</button><a className="secondary" href={"#"+packingListPath}>{t("Kembali ke daftar")}</a>
      </div>
    </form>
    {error && <p className="alert" role="alert">{translateFinishedGoodsError(error,t)}</p>}
    {preview && <div className="pp-mr-change">
      <h3>{t("Pratinjau {qty} meter",{qty:number(preview.qty)})}</h3>
      <p className="meta">{t("{pallets} pallet dari {locations} lokasi.",{pallets:number(preview.picks.length),locations:number(new Set(preview.picks.map(pick=>pick.location)).size)})}</p>
      <PickList plan={preview}/>
      <div className="form-actions"><button type="button" className="primary" onClick={save}>{t("Simpan dokumen contoh")}</button></div>
    </div>}
  </section>;
}

export function PackingDocumentView({doc,context}:{doc:PackingDocument;context:"packing"|"quality"|"delivery"}) {
  const {t,number,locale}=useI18n();
  const [pallet,setPallet]=useState(doc.picks[0].pallet);
  const pick=doc.picks.find(item=>item.pallet===pallet)??doc.picks[0];
  function download() {
    const link=document.createElement("a");
    const url=URL.createObjectURL(new Blob(["\uFEFF",packingCsv(doc)],{type:"text/csv;charset=utf-8"}));
    link.href=url;
    link.download=doc.code+".csv";
    try {link.click();}
    finally {window.setTimeout(()=>URL.revokeObjectURL(url),30_000);}
  }
  return <section className="panel workflow-panel">
    <div className="fg-doc-summary">
      <div className="panel-heading">
        <h2>{context==="quality"?t("Referensi UST {code}",{code:doc.code}):context==="delivery"?t("Kesiapan kirim {code}",{code:doc.code}):doc.code}</h2>
        <span className="draft-label">{t("Data dummy")}</span>
      </div>
      <dl className="workflow-facts">
        <div><dt>{t("Tujuan")}</dt><dd>Jimatek</dd></div><div><dt>{t("Model")}</dt><dd>{jimatekModel}</dd></div>
        <div><dt>{t("Jumlah unit")}</dt><dd>{t("{qty} meter",{qty:number(doc.qty)})}</dd></div>
        <div><dt>{t("Pallet")}</dt><dd>{number(doc.picks.length)}</dd></div>
        <div><dt>{t("Dibuat")}</dt><dd>{new Date(doc.createdAt).toLocaleDateString(locale)}</dd></div>
      </dl>
      <PickList plan={doc}/>
    </div>
    {context==="quality"?<p className="meta">{t("Gunakan daftar serial dalam dokumen ini sebagai sumber pemilihan sampel UST.")}</p>:
      context==="delivery"?<p className="meta">{t("Seluruh box pada dokumen contoh sudah dialokasikan. Cocokkan kembali isi dan lokasi saat pengambilan barang.")}</p>:null}
    <details className="workflow-disclosure">
      <summary>{t("Rincian box dan serial")}</summary>
      <div className="fields"><label>{t("Pallet untuk rincian box")}<select value={pick.pallet} onChange={event=>setPallet(Number(event.target.value))}>
        {doc.picks.map(item=><option value={item.pallet} key={item.pallet}>{palletCode(item.pallet)} · {item.location}</option>)}
      </select></label></div>
      <Grid headers={["Box","Qty","Serial pertama","Serial terakhir"]}>
        {pick.boxes.map(box=>{
          const units=packedMeters(pick.pallet,box);
          return <tr key={box}><th scope="row">{boxCode(pick.pallet,box)}</th><td>{number(units.length)}</td><td>{units[0].serial}</td><td>{units[units.length-1].serial}</td></tr>;
        })}
      </Grid>
    </details>
    <div className="form-actions">
      <button type="button" className="primary" onClick={download}>{t("Unduh CSV per serial")}</button>
      <button type="button" className="secondary" onClick={()=>window.print()}>{t("Cetak ringkasan")}</button>
      {context==="packing"?<>
        <a className="secondary" href={packingDocumentUrl(ustQualityPath,doc.code)}>{t("Buka referensi UST")}</a>
        <a className="secondary" href={packingDocumentUrl(deliveriesPath,doc.code)}>{t("Tinjau kesiapan kirim")}</a>
      </>:<a className="secondary" href={packingDocumentUrl(packingListPath,doc.code)}>{t("Kembali ke {code}",{code:doc.code})}</a>}
    </div>
  </section>;
}

export function FinishedGoodsPlacement() {
  const {t,number}=useI18n();
  const [data,setData]=useState(readFinishedGoodsDemo);
  const [bin,setBin]=useState("");
  const [query,setQuery]=useState("");
  const [feedback,setFeedback]=useState<{text:string;error?:boolean;hold?:boolean;location?:string}>();
  const pallets=finishedPallets(data);
  const filters=query.trim().toLowerCase();
  const rows=pallets.filter(row=>(row.pallet+" "+row.location+" "+row.wo).toLowerCase().includes(filters));
  function receive(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    const pallet=String(values.get("pallet"));
    const count=Number(values.get("count"));
    try {
      const next=placeDemoPallet(readFinishedGoodsDemo(),pallet,count,bin);
      saveFinishedGoodsDemo(next);
      setData(next);
      const placed=next.placement!;
      setFeedback({text:"",hold:placed.hold,location:placed.location});
    } catch(error) {
      setFeedback({text:(error as Error).message,error:true});
    }
  }
  return <section className="panel workflow-panel" id="penempatan" aria-labelledby="finished-location">
    <div className="panel-heading"><h2 id="finished-location">{t("Penempatan barang jadi")}</h2><span className="draft-label">{t("Data dummy")}</span></div>
    {!data.placement && <form onSubmit={receive}>
      <p className="meta">{t("{pallet} ada di staging dengan {size} meter menurut daftar kemasan. Cocokkan jumlah fisik sebelum memilih lokasi simpan.",{pallet:stagedPallet,size:number(palletSize)})}</p>
      <div className="fields">
        <label>{t("Scan atau ketik pallet")}<input name="pallet" defaultValue={stagedPallet} required/></label>
        <label>{t("Jumlah fisik")}<input name="count" type="number" min={0} step={1} defaultValue={palletSize} required/></label>
        <label>{t("Lokasi simpan")}<select value={bin} onChange={event=>setBin(event.target.value)} required>
          <option value="">{t("Pilih lokasi")}</option>{finishedLocations.map(location=><option key={location}>{location}</option>)}
        </select></label>
      </div>
      <div className="form-actions"><button className="primary">{t("Simpan penempatan")}</button></div>
    </form>}
    {feedback && <p className={feedback.error?"alert":"notice"} role={feedback.error?"alert":"status"}>
      {feedback.error ? translateFinishedGoodsError(feedback.text,t) : feedback.hold
        ? t("Selisih jumlah fisik. {pallet} dicatat Hold di {location}.",{pallet:stagedPallet,location:feedback.location??""})
        : t("{pallet} ditempatkan di {location} dan tersedia untuk alokasi.",{pallet:stagedPallet,location:feedback.location??""})}
    </p>}
    <div className="form-actions">
      <label>{t("Cari pallet, WO, atau lokasi")}<input type="search" value={query} onChange={event=>setQuery(event.target.value)}/></label>
      <a className="secondary" href={createPackingListUrl}>{t("Buat packing list otomatis")}</a>
      <a className="text-action" href={"#"+finishedProductsPath}>{t("Lihat alur barang jadi")}</a>
    </div>
    {rows.length?<Grid externalSearch headers={["Pallet","Work order","Lokasi","Fisik diterima","Dialokasikan","Tersedia","Status"]}>
      {rows.map(row=><tr key={row.id}>
        <th scope="row">{row.pallet}</th><td>{row.wo}</td><td>{row.location}</td><td>{row.placed?number(row.received):"—"}</td>
        <td>{number(row.allocated)}</td><td>{number(pickQuantity(row))}</td>
        <td>{t(row.hold?"Hold":!row.placed?"Menunggu penempatan":row.boxes.length?"Tersedia":"Dialokasikan")}</td>
      </tr>)}
    </Grid>:<p className="empty">{t("Pallet atau lokasi tidak ditemukan.")}</p>}
  </section>;
}

export const finishedPlacementUrl="#"+finishedProductsPath+"?penempatan=1";
