import {useRef,useState} from "react";
import {materialReleasePath,receiptsPath} from "../factoryModules";
import {RawReceiptExample,type RawAction} from "./RawReceiptExample";
import {RawLedgerExample,RawReleaseExample,RawReturnsExample} from "./RawMovementExample";
import {RawStockExample,RawSupplierExample} from "./RawInventoryExample";
import {approveRelease,countReceipt,initialRawExample,inspectReceipt,issueLot,lots,receiveLot,submitReturn,type RawExampleData} from "./rawExample";
import {useI18n} from "../i18n/Language";

const storageKey="mes.raw-example.v1";

function translateRawMessage(text:string,t:(message:string,values?:Record<string,string|number>)=>string) {
  const qty=/^Masukkan jumlah (\d+)–(\d+) pcs\.$/.exec(text);
  if(qty) return t("Masukkan jumlah {min}–{max} pcs.",{min:qty[1],max:qty[2]});
  const loc=/^Pilih hasil dan lokasi untuk (.+)\.$/.exec(text);
  if(loc) return t("Pilih hasil dan lokasi untuk {lot}.",{lot:loc[1]});
  const iqc=/^Isi alasan IQC untuk (.+)\.$/.exec(text);
  if(iqc) return t("Isi alasan IQC untuk {lot}.",{lot:iqc[1]});
  return t(text);
}

export function readRawExample():RawExampleData {
  try {
    const saved=JSON.parse(sessionStorage.getItem(storageKey)??"null");
    if(saved && typeof saved.approved==="boolean" && saved.holdDecisions && Array.isArray(saved.supplierReturns) &&
       Array.isArray(saved.movements) && Array.isArray(saved.shipments) && Array.isArray(saved.returns))return saved;
  } catch { /* The demo can start even if session storage is unavailable. */ }
  return initialRawExample;
}

export function WarehouseExample({screen,embedded=false}:{screen:string;embedded?:boolean}) {
  const {t}=useI18n();
  const [data,setData]=useState(()=>{
    const saved=readRawExample();
    if(!embedded||saved!==initialRawExample)return saved;
    const checked=countReceipt(saved,Object.fromEntries(lots.map(lot=>[lot.code,lot.ordered])));
    const accepted=inspectReceipt(checked,lots.map(lot=>({lot:lot.code,disposition:"accept",location:"RM-A-01",reason:""})));
    const dispatched=issueLot(approveRelease(accepted),lots[0].code,10);
    return submitReturn(receiveLot(dispatched,1,10),{lot:lots[0].code,qty:1,condition:"Layak",reason:"Sisa dari lini produksi",systemReason:{key:"Sisa dari lini produksi"}});
  });
  const current=useRef(data);
  const [feedback,setFeedback]=useState<{screen:string;text:string;error?:boolean;transient?:boolean}>();
  const query=new URLSearchParams(window.location.hash.split("?")[1]);

  const act:RawAction=(change,notice)=>{
    let next:RawExampleData;
    try {next=change(current.current);}
    catch(error){setFeedback({screen,text:(error as Error).message,error:true});return false;}
    current.current=next;setData(next);
    try {sessionStorage.setItem(storageKey,JSON.stringify(next));setFeedback({screen,text:notice});}
    catch {setFeedback({screen,text:notice,transient:true});}
    return true;
  };
  const doc=query.get("doc")??"",lot=query.get("lot")??"";
  const content=screen===receiptsPath?<RawReceiptExample data={data} act={act}/>:
    screen===materialReleasePath?<RawReleaseExample data={data} act={act}/>:
    screen==="warehouse/raw-material/stock"?<RawStockExample data={data} bom={query.get("tab")==="bom"} revision={query.get("revision")??""}/>:
    screen==="warehouse/raw-material/replacements"?<RawReturnsExample data={data} act={act}/>:
    screen==="warehouse/raw-material/movements"?<RawLedgerExample key={doc+"|"+lot} data={data} documentFilter={doc} lotFilter={lot}/>:
    <RawSupplierExample/>;
  const message=feedback?.screen===screen?feedback:undefined;
  return <>
    {embedded?<p className="draft-label">{t("Data contoh")}</p>:<section className="panel raw-demo-banner" aria-label={t("Skenario bahan baku")}>
      <div className="panel-heading"><h2>{t("Contoh alur bahan baku")}</h2><span className="draft-label">{t("Data dummy")}</span></div>
      <p className="meta">{t("Dua lot PCB pada satu surat jalan. Coba Hold pada salah satunya, keluarkan 10 pcs dari lot yang lolos, lalu konfirmasi terima 9 pcs. Ikuti sisa 1 pcs di Material Release dan Mutasi Stok.")}</p>
      <a className="text-action" href={"#"+screen}>{t("Keluar dari contoh")}</a>
    </section>}
    {message && <p className={message.error?"alert":"notice"} role={message.error?"alert":"status"}>
      {message.transient
        ? t("{notice} Data contoh tersedia selama halaman ini terbuka.",{notice:translateRawMessage(message.text,t)})
        : translateRawMessage(message.text,t)}
    </p>}
    {content}
  </>;
}
