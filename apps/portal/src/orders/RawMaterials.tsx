import {Grid} from "../components/table/Grid";
import {useRef, useState, type FormEvent} from "react";
import {LoadStatus, PendingButton} from "../Feedback";
import {useI18n} from "../i18n/Language";
import {meterBomUrl, meterSpecUrl, savePlanning, usePlanningData, type MeterType} from "./planning";

export type Stock = {code:string; name:string; uom:string; available:number; on_hand:number; held:number; rejected:number; reserved:number; production:number};
export type Component = {code:string; per_meter:number; scrap_pct:number; consumable:boolean};
export type Bom = {meter_type:string; revision:number; lines:Component[]};
export const number=(n:number)=>n.toLocaleString("id-ID",{maximumFractionDigits:4});
export function requirement(line:Component,target:number) {
  const per=Math.round(line.per_meter*10000), scrap=Math.round(line.scrap_pct*100);
  return Number((BigInt(per)*BigInt(target)*(10000n+BigInt(scrap))+9999n)/10000n)/10000;
}
export function useSave() {
  const {t}=useI18n();
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const pending=useRef(false);
  async function run(action:()=>Promise<void>,message=""){
    if(pending.current) return;
    pending.current=true;
    setError("");setNotice("");setBusy(true);
    try {await action();setNotice(message);}catch(e){setError((e as Error).message);}finally{pending.current=false;setBusy(false);}
  }
  const feedback=<>{error && <p className="alert" role="alert">{t(error)}</p>}{notice && <p className="notice" role="status">{t(notice)}</p>}</>;
  return {busy,run,feedback};
}
export function MaterialSelect({items,name,value,onChange,label}:{items:Stock[];name:string;value?:string;onChange?:(v:string)=>void;label?:string}){
  const {t}=useI18n();
  return <select name={name} aria-label={label??t(name)} required value={value} onChange={onChange?e=>onChange(e.target.value):undefined}>
    <option value="">{t("Pilih material")}</option>{items.map(m=><option key={m.code} value={m.code}>{m.code} · {m.name} ({m.uom})</option>)}</select>;
}
function MaterialMaster({stock,refresh}:{stock:Stock[];refresh:()=>void}){
  const {t,locale}=useI18n();
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format;
  const [query,setQuery]=useState(""); const save=useSave();
  const rows=stock.filter(m=>(m.code+" "+m.name).toLowerCase().includes(query.toLowerCase()));
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=e.currentTarget;
    void save.run(async()=>{await savePlanning("raw/materials",Object.fromEntries(new FormData(f)));f.reset();refresh();},"Material tersimpan.");}
  return <><details className="panel"><summary>{t("Tambah material")}</summary><form onSubmit={submit}><div className="fields">
    <label>{t("Kode material")}<input name="code" required maxLength={64}/></label><label>{t("Nama material")}<input name="name" required maxLength={160}/></label>
    <label>{t("Satuan material")}<input name="uom" required maxLength={24} placeholder={t("Contoh: pcs")}/></label></div>
    <div className="form-actions"><PendingButton className="primary" busy={save.busy}>{t("Simpan material")}</PendingButton></div>{save.feedback}</form></details>
    <section className="panel"><div className="panel-heading"><h2>{t("Saldo raw material")}</h2><label className="filter"><input type="search" aria-label={t("Cari material lokal")} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("Cari kode atau nama")}/></label></div>
    {rows.length?<Grid externalSearch headers={["Kode","Material","Satuan","On-hand gudang","Dicadangkan","Tersedia","Hold","Reject","Diterima produksi"]}>{rows.map(m=><tr key={m.code}>
      <td>{m.code}</td><td>{m.name}</td><td>{m.uom}</td>{[m.on_hand,m.reserved,m.available,m.held,m.rejected,m.production].map((v,i)=><td key={i}>{number(v)}</td>)}</tr>)}</Grid>:<p className="empty" role="status">{t(query?"Material tidak ditemukan.":"Daftarkan material untuk memulai penerimaan atau menyusun BOM.")}</p>}</section></>;
}
function BomEditor({bom,stock,refresh}:{bom:Bom;stock:Stock[];refresh:()=>void}){
  const {t,number}=useI18n();
  const empty=()=>({code:"",per_meter:1,scrap_pct:0,consumable:false});
  const [lines,change]=useState<Component[]>(bom.lines.length?bom.lines:[empty()]);
  const save=useSave();
  function set(i:number,fields:Partial<Component>){change(lines.map((l,k)=>k===i?{...l,...fields}:l));}
  function submit(e:FormEvent){e.preventDefault();void save.run(async()=>{await savePlanning("raw/bom/"+encodeURIComponent(bom.meter_type),{revision:bom.revision,lines});refresh();},"BOM tersimpan.");}
  return <form onSubmit={submit}><div className="panel-heading"><h3>{t("Komponen untuk satu meter")}</h3><span>{bom.revision?t("Revisi aktif {revision}",{revision:number(bom.revision)}):t("Belum ada BOM")}</span></div>
    {lines.map((l,i)=><fieldset className="mr-line" key={i}><legend>{t("Komponen {row}",{row:number(i+1)})}</legend><label>{t("Material")}<MaterialSelect name={"Kode komponen "+(i+1)} label={t("Kode komponen {row}",{row:number(i+1)})} items={stock} value={l.code} onChange={v=>set(i,{code:v})}/></label>
    <label>{t("Jumlah per meter")}<input aria-label={t("Jumlah per meter {row}",{row:number(i+1)})} type="number" min="0.0001" step="0.0001" value={l.per_meter||""} onChange={e=>set(i,{per_meter:Number(e.target.value)})} required/></label>
    <label>{t("Scrap (%)")}<input type="number" min="0" max="999.99" step="0.01" value={l.scrap_pct} onChange={e=>set(i,{scrap_pct:Number(e.target.value)})}/></label>
    <label>{t("Jenis komponen")}<select value={l.consumable?"consumable":"part"} onChange={e=>set(i,{consumable:e.target.value==="consumable"})}><option value="part">{t("Bagian meter")}</option><option value="consumable">{t("Bahan habis pakai")}</option></select></label>
    {lines.length>1 && <button type="button" className="secondary" onClick={()=>change(lines.filter((_,j)=>j!==i))}>{t("Hapus baris {row}",{row:number(i+1)})}</button>}</fieldset>)}
    <div className="form-actions"><button type="button" className="secondary" onClick={()=>change([...lines,empty()])}>{t("Tambah komponen")}</button><PendingButton disabled={!stock.length} busy={save.busy} className="primary">{t("Simpan revisi BOM")}</PendingButton></div>{save.feedback}</form>;
}
function BomForType({code,stock}:{code:string;stock:Stock[]}){
  const {t}=useI18n();
  const result=usePlanningData<Bom>("raw/bom/"+encodeURIComponent(code));
  if(result.error)return <p role="alert" className="alert">{t(result.error)}</p>;
  return result.data?<BomEditor key={code+":"+result.data.revision} bom={result.data} stock={stock} refresh={result.refresh}/>:<LoadStatus label="Memuat BOM…"/>;
}
export function StockWorkspace(){
  const {t}=useI18n();
  const stock=usePlanningData<Stock[]>("raw/materials"), types=usePlanningData<MeterType[]>("meter-types");
  const params=new URLSearchParams(window.location.hash.split("?")[1]);const code=params.get("type")||"", isBom=params.get("tab")==="bom";
  return <><nav className="raw-tabs" aria-label={t("Stok dan BOM")}><a aria-current={!isBom?"page":undefined} href="#warehouse/raw-material/stock">{t("Stok bahan baku")}</a>
    <a aria-current={isBom?"page":undefined} href="#warehouse/raw-material/stock?tab=bom">{t("BOM per tipe meter")}</a></nav>
    {stock.error && <p className="alert" role="alert">{t(stock.error)}</p>}
    {!stock.data && !stock.error && <LoadStatus label="Memuat stok…"/>}
    {isBom?<section className="panel"><div className="panel-heading"><h2>{t("BOM per tipe meter")}</h2><a className="text-action" href={meterSpecUrl(code)}>{code?t("Lihat spesifikasi {model}",{model:code}):t("Master tipe meter")}</a></div>
    <label>{t("Tipe meter")}<select aria-label={t("Tipe meter BOM")} value={code} onChange={e=>{window.location.hash=meterBomUrl(e.target.value);}}><option value="">{t("Pilih tipe dari Engineering")}</option>
    {types.data?.map(type=><option key={type.code} value={type.code}>{type.code} · {type.model}</option>)}</select></label>{types.error && <p className="alert" role="alert">{t(types.error)}</p>}
    {code && stock.data && <BomForType key={code} code={code} stock={stock.data}/>}</section>:stock.data && <MaterialMaster stock={stock.data} refresh={stock.refresh}/>}</>;
}
type Movement={document:string;kind:string;code:string;uom:string;created:number;on_hand:number;held:number;rejected:number;reserved:number;production:number};
const movementLabel:Record<string,string>={INCOMING_IQC:"Incoming IQC",MR_ISSUE:"Pengeluaran MR",MR_RECEIVE:"Terima produksi"};
export function Transactions(){
  const {t,locale}=useI18n();
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:4}).format;
  const {data,error}=usePlanningData<Movement[]>("raw/movements");
  const [query,setQuery]=useState(""),[kind,setKind]=useState(""),[date,setDate]=useState("");
  const search=query.trim().toLowerCase();
  const kinds=[...new Set(data?.map(row=>row.kind))];
  const rows=data?.filter(row=>
    (!kind || row.kind===kind) && (!date || new Date(row.created).toLocaleDateString("sv-SE")===date) &&
    (row.document+" "+row.code).toLowerCase().includes(search));
  return <section className="panel"><h2>{t("Mutasi material")}</h2>{error && <p className="alert" role="alert">{t(error)}</p>}
    <div className="fields">
      <label>{t("Dokumen atau material")}<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <label>{t("Jenis mutasi")}<select value={kind} onChange={e=>setKind(e.target.value)}><option value="">{t("Semua jenis")}</option>
        {kinds.map(value=><option key={value} value={value}>{t(movementLabel[value]??value)}</option>)}</select></label>
      <label>{t("Tanggal mutasi")}<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    </div>
    {rows?.length?<Grid externalSearch headers={["Waktu","Dokumen","Transaksi","Material","Satuan","Δ gudang","Δ dicadangkan","Δ produksi","Δ hold","Δ reject"]}>{rows.map(r=><tr key={JSON.stringify([r.document,r.kind,r.code,r.created])}>
    <td>{new Date(r.created).toLocaleString(locale)}</td><td>{r.document}</td><td>{t(movementLabel[r.kind]??r.kind)}</td>
    <td>{r.code}</td><td>{r.uom}</td>{[r.on_hand,r.reserved,r.production,r.held,r.rejected].map((n,i)=><td key={i}>{number(n)}</td>)}</tr>)}</Grid>:
    !error && (data ? <p className="empty" role="status">{t(data.length?"Tidak ada mutasi yang cocok.":"Belum ada mutasi material.")}</p> : <LoadStatus label="Memuat mutasi…"/>)}</section>;
}

