import {useState,type FormEvent} from "react";
import {receiptsPath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {LoadStatus, PendingButton, RecordedNotice, type RecordedAction} from "../Feedback";
import {Grid} from "../components/table/Grid";
import {MaterialSelect,useSave,type Stock} from "./RawMaterials";
import {savePlanning,usePlanningData} from "./planning";

type Quality={accepted:number;held:number;rejected:number;sample:number};
type Supplier={code:string;name:string;materials:string[]};
export type Receipt={code:string;supplier:string;po:string;status:"DRAFT"|"QTY_CHECKED"|"COMPLETED";ordered:Record<string,number>;delivered:Record<string,number>;quality:Record<string,Quality>};
export const receiptStatus={DRAFT:"Menunggu cek jumlah",QTY_CHECKED:"Menunggu IQC",COMPLETED:"IQC selesai"} as const;
export function incomingReceiptUrl(code:string) {
  return "#"+receiptsPath+"?"+new URLSearchParams({receipt:code});
}
function NewReceipt({stock,refresh}:{stock:Stock[];refresh:()=>void}){
  const {t,number}=useI18n();
  const save=useSave(),[rows,setRows]=useState([0]);
  const suppliers=usePlanningData<Supplier[]>("raw/suppliers"),[supplier,choose]=useState("");
  const allowed=suppliers.data?.find(v=>v.code===supplier)?.materials||[];
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,fields=new FormData(form);
    void save.run(async()=>{
      const entries=rows.map(id=>[String(fields.get("Material kiriman "+id)),Number(fields.get("count"+id))] as const);
      if(new Set(entries.map(([code])=>code)).size!==entries.length)throw new Error("Gabungkan baris dengan kode material yang sama.");
      await savePlanning("raw/receipts",{code:fields.get("code"),supplier,po:fields.get("po"),ordered:Object.fromEntries(entries)});
      form.reset();choose("");setRows([0]);refresh();
    },"Surat jalan tersimpan.");
  }
  return <details className="panel"><summary>{t("Daftarkan surat jalan")}</summary><form onSubmit={submit}><div className="fields">
    <label>{t("Nomor surat jalan")}<input name="code" required maxLength={64}/></label><label>{t("Pemasok")}<select aria-label={t("Pemasok kiriman")} value={supplier} required onChange={e=>choose(e.target.value)}><option value="">{t("Pilih pemasok")}</option>{suppliers.data?.map(s=><option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
    <label>{t("Nomor PO (opsional)")}<input name="po" maxLength={100}/></label></div>
    {rows.map((id,i)=><fieldset key={id} className="mr-line"><legend>{t("Material {row}",{row:number(i+1)})}</legend><label>{t("Material")}<MaterialSelect name={"Material kiriman "+id} label={t("Material kiriman {row}",{row:number(id)})} items={stock.filter(m=>allowed.includes(m.code))}/></label>
    <label>{t("Jumlah pesanan")}<input name={"count"+id} type="number" step="0.0001" min="0.0001" required/></label>
    {rows.length>1 && <button type="button" className="secondary" onClick={()=>setRows(rows.filter(k=>k!==id))}>{t("Hapus baris {row}",{row:number(i+1)})}</button>}</fieldset>)}
    {suppliers.error && <p className="alert" role="alert">{t(suppliers.error)}</p>}{suppliers.data?.length===0 && <p><a className="text-action" href="#warehouse/raw-material/suppliers">{t("Daftarkan pemasok dan materialnya")}</a></p>}
    {!stock.length && <p><a className="text-action" href="#warehouse/raw-material/stock">{t("Daftarkan material terlebih dahulu")}</a></p>}
    <div className="form-actions"><button type="button" className="secondary" onClick={()=>setRows([...rows,Math.max(...rows)+1])}>{t("Tambah material")}</button>
    <PendingButton className="primary" disabled={!stock.length||!allowed.length} busy={save.busy}>{t("Simpan surat jalan")}</PendingButton></div>{save.feedback}</form></details>;
}
function ReceiptCheck({r,stock,onRecorded}:{r:Receipt;stock:Stock[];onRecorded:(action:RecordedAction)=>void}){
  const {t,locale}=useI18n();
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format;
  const save=useSave(),quantity=r.status==="DRAFT",quality=r.status==="QTY_CHECKED",codes=Object.keys(r.ordered);
  const [recorded,setRecorded]=useState(false);
  const categories=["accepted","held","rejected","sample"] as const;
  const labels={accepted:"Diterima",held:"Hold",rejected:"Reject",sample:"Sampel"};
  const [draft,setDraft]=useState<Record<string,string>>({});
  function value(label:string,code:string) {
    return draft[label+":"+code] ?? (["Hold","Reject","Sampel"].includes(label)?"0":"");
  }
  function amount(label:string,code:string) {
    const key=label+":"+code;
    return <input name={key} aria-label={t(label)+" "+code} type="number" step="0.0001" min="0"
      value={value(label,code)} onChange={e=>setDraft({...draft,[key]:e.target.value})} disabled={save.busy||recorded} required/>;
  }
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(recorded || save.busy)return;
    void save.run(async()=>{
      function read(label:string,code:string) {
        const text=value(label,code), qty=Number(text);
        if(!text.trim() || !Number.isFinite(qty) || qty<0 || Math.abs(qty*10000-Math.round(qty*10000))>0.00001)
          throw new Error(t("Lengkapi jumlah material {code}.",{code}));
        return qty;
      }
      const items=Object.fromEntries(codes.map(c=>[c,quantity?read("Fisik",c):Object.fromEntries(categories.map(k=>[k,read(labels[k],c)]))]));
      await savePlanning("raw/receipts/"+encodeURIComponent(r.code)+(quantity?"/quantity":"/iqc"),items);
      setRecorded(true);
      onRecorded({
        code:r.code,
        message:quantity?"Jumlah fisik {code} tercatat. Periksa hasilnya di antrean IQC.":"IQC {code} tercatat. Buka detail untuk melihat keputusan per material.",
        href:incomingReceiptUrl(r.code),
      });
    });
  }
  return <article className="panel"><div className="panel-heading"><h3>{r.code}</h3><span className={"status "+(r.status==="COMPLETED"?"PASS":"status-warning")}>{t(receiptStatus[r.status])}</span></div><p>{r.supplier}{r.po && " · PO "+r.po}</p>
    <form onSubmit={submit}><Grid headers={["Material","Satuan","Pesanan","Fisik",...(quantity?[]:["Diterima","Hold","Reject","Sampel"])]}>{codes.map(c=><tr key={c}>
      <td>{c}</td><td>{stock.find(m=>m.code===c)?.uom}</td><td>{number(r.ordered[c])}</td><td>{quantity?amount("Fisik",c):number(r.delivered[c])}</td>
      {!quantity && categories.map(k=><td key={k}>{quality?amount(labels[k],c):number(r.quality[c][k])}</td>)}</tr>)}</Grid>
      {r.status!=="COMPLETED" && <div className="form-actions"><PendingButton className="primary" busy={save.busy} disabled={recorded}>{t(quantity?"Simpan jumlah fisik":"Selesaikan IQC")}</PendingButton></div>}{save.feedback}</form></article>;
}
export function Incoming({qualityOnly}:{qualityOnly:boolean}){
  const {t}=useI18n();
  const receipts=usePlanningData<Receipt[]>("raw/receipts"), materials=usePlanningData<Stock[]>("raw/materials");
  const [recorded,setRecorded]=useState<RecordedAction>();
  const selected=new URLSearchParams(window.location.hash.split("?")[1]).get("receipt");
  const rows=receipts.data?.filter(r=>(!selected||r.code===selected) && (!qualityOnly||r.status==="QTY_CHECKED"));
  const error=receipts.error||materials.error;
  const confirmation=selected && recorded?.code!==selected?undefined:recorded;
  return <><nav className="raw-tabs" aria-label={t("Tampilan penerimaan")}>
      <a href={"#"+receiptsPath} aria-current={qualityOnly?undefined:"page"}>{t("Semua kiriman")}</a>
      <a href={"#"+receiptsPath+"?tab=iqc"} aria-current={qualityOnly?"page":undefined}>{t("Antrean IQC")}</a>
    </nav>
    {!selected && !qualityOnly && materials.data && <NewReceipt stock={materials.data} refresh={receipts.refresh}/>}
    <section aria-label={t("Pemeriksaan incoming")}><h2>{t(qualityOnly?"Antrean IQC":"Kiriman masuk")}</h2>
    <RecordedNotice action={confirmation}/>
    {error && <div className="alert connection-alert" role="alert"><span>{t(error)}</span>
      <button type="button" onClick={()=>{if(receipts.error)receipts.refresh();if(materials.error)materials.refresh();}}>{t("Muat ulang data")}</button>
    </div>}
    {!rows && !error && <LoadStatus label="Memuat penerimaan…"/>}
    {rows?.map(r=><ReceiptCheck key={r.code+r.status} r={r} stock={materials.data||[]} onRecorded={action=>{
      setRecorded(selected?{...action,href:undefined}:action);
      receipts.refresh();
    }}/>)}
    {rows?.length===0 && <p className="empty">{t(selected?"Surat jalan tidak ditemukan.":qualityOnly?"Belum ada kiriman yang menunggu IQC.":"Belum ada surat jalan.")}</p>}</section></>;
}
export function Suppliers(){
  const {t}=useI18n();
  const [query,setQuery]=useState("");
  const stock=usePlanningData<Stock[]>("raw/materials"), suppliers=usePlanningData<Supplier[]>("raw/suppliers"),save=useSave();
  const search=query.trim().toLowerCase();
  const rows=suppliers.data?.filter(s=>[s.code,s.name,...s.materials].some(value=>value.toLowerCase().includes(search)));
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,f=new FormData(form);
    void save.run(async()=>{await savePlanning("raw/suppliers",{code:f.get("code"),name:f.get("name"),materials:f.getAll("materials")});form.reset();suppliers.refresh();},"Material pemasok tersimpan.");
  }
  const error=stock.error||suppliers.error;
  return <><details className="panel"><summary>{t("Daftarkan pemasok atau tambah material")}</summary><form onSubmit={submit}><div className="fields">
    <label>{t("Kode pemasok")}<input name="code" required maxLength={64}/></label><label>{t("Nama pemasok")}<input name="name" required maxLength={160}/></label>
    <label>{t("Material yang dipasok")}<select name="materials" multiple required>{stock.data?.map(m=><option value={m.code} key={m.code}>{m.code} · {m.name}</option>)}</select></label></div>
    {stock.data?.length===0 && <a className="text-action" href="#warehouse/raw-material/stock">{t("Daftarkan material")}</a>}
    <div className="form-actions"><PendingButton disabled={!stock.data?.length} busy={save.busy} className="primary">{t("Simpan pemasok")}</PendingButton></div>{save.feedback}</form></details>
    <section className="panel"><div className="panel-heading"><h2>{t("Daftar pemasok")}</h2><label>{t("Cari pemasok atau material")}<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>{error && <p className="alert" role="alert">{t(error)}</p>}
      {rows?.length?<Grid externalSearch headers={["Kode","Nama pemasok","Material"]}>{rows.map(s=><tr key={s.code}><td>{s.code}</td><td>{s.name}</td><td>{s.materials.join(", ")}</td></tr>)}</Grid>:!suppliers.error && (suppliers.data ? <p className="empty" role="status">{t(suppliers.data.length?"Pemasok tidak ditemukan.":"Belum ada pemasok.")}</p> : <LoadStatus label="Memuat pemasok…"/>)}</section></>;
}

