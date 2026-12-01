import {useState,type FormEvent} from "react";
import {Grid} from "../components/table/Grid";
import {rawExampleUrl} from "../data";
import {materialReleasePath} from "../factoryModules";
import {useI18n} from "../i18n/Language";
import {countReceipt,dispositions,inspectReceipt,lots,rawMaterialCode,receiptCode,resolveHold,returnRejectedLot,supplierName,
  type Disposition,type RawExampleData} from "./rawExample";

export type RawAction=(change:(previous:RawExampleData)=>RawExampleData,notice:string)=>boolean;

function LotInspection({position,code,physical}:{position:number;code:string;physical:number}) {
  const {t,number}=useI18n();
  const [decision,setDecision]=useState<Disposition>(position===0?"accept":"hold");
  return <fieldset className="mr-line raw-lot-form"><legend>{t("IQC {code} · {qty} pcs",{code,qty:number(physical)})}</legend>
    <label>{t("Hasil IQC {code}",{code})}<select name={"decision-"+code} value={decision} onChange={e=>setDecision(e.target.value as Disposition)}>
      <option value="accept">{t("Terima")}</option><option value="hold">{t("Hold")}</option><option value="reject">{t("Reject")}</option>
    </select></label>
    <label>{t("Lokasi {code}",{code})}<select key={decision} name={"location-"+code} required>
      {decision==="accept"?<><option>RM-A-01</option><option>RM-A-02</option></>:<option>{decision==="hold"?"QC-HOLD":"QC-REJECT"}</option>}
    </select></label>
    <label>{t("Alasan IQC {code}",{code})}<input name={"reason-"+code} required={decision!=="accept" && physical>0} maxLength={160}/></label>
  </fieldset>;
}

export function RawReceiptExample({data,act}:{data:RawExampleData;act:RawAction}) {
  const {t,number}=useI18n();
  const stage=data.inspections?"IQC selesai":data.physical?"Menunggu IQC":"Menunggu cek fisik";
  function count(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    const physical=Object.fromEntries(lots.map(l=>[l.code,Number(values.get("qty-"+l.code))]));
    act(previous=>countReceipt(previous,physical),"Jumlah fisik per lot tercatat.");
  }
  function inspect(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    const entries=lots.map(({code})=>({lot:code,disposition:String(values.get("decision-"+code)) as Disposition,
      location:String(values.get("location-"+code)),reason:String(values.get("reason-"+code)).trim()}));
    act(previous=>inspectReceipt(previous,entries),"IQC selesai. Cek saldo per lot di Stok & BOM.");
  }
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{receiptCode}</h2><span className="draft-label">{t(stage)}</span></div>
    <p className="meta">{supplierName} · PO-DEMO-2401 · {rawMaterialCode} · {t("Satuan pcs")}</p>
    <form onSubmit={count}>
      <Grid headers={["Lot pemasok","Dipesan","Fisik","Selisih fisik − pesanan","Hasil IQC","Lokasi"]}>
        {lots.map(lot=>{
          const physical=data.physical?.[lot.code];
          const result=data.inspections?.find(i=>i.lot===lot.code);
          const after=data.holdDecisions[lot.code];
          const returned=data.supplierReturns.includes(lot.code);
          const label=returned?t("Retur ke pemasok"):after?t(dispositions[after]):result?t(dispositions[result.disposition]):"—";
          const location=returned?t("Kembali ke pemasok"):after==="accept"?"RM-A-02":after==="reject"?"QC-REJECT":result?.location??"—";
          return <tr key={lot.code}><th scope="row">{lot.code}</th><td>{number(lot.ordered)}</td>
            <td>{physical===undefined?<input aria-label={t("Fisik lot {code}",{code:lot.code})} name={"qty-"+lot.code} type="number" min={0} step={1} required defaultValue={lot.ordered}/>:number(physical)}</td>
            <td>{physical===undefined?"—":number(physical-lot.ordered)}</td><td>{physical===0?t("Tidak datang"):label}</td><td>{physical===0?"—":location}</td></tr>;
        })}
      </Grid>
      {!data.physical && <div className="form-actions"><button className="primary">{t("Simpan cek fisik per lot")}</button></div>}
    </form>
    {data.physical && !data.inspections && <form onSubmit={inspect}>
      {lots.map((lot,i)=><LotInspection key={lot.code} code={lot.code} position={i} physical={data.physical?.[lot.code]??0}/>)}
      <div className="form-actions"><button className="primary">{t("Selesaikan IQC per lot")}</button></div>
    </form>}
    {data.inspections?.filter(item=>item.qty>0 && item.disposition!=="accept").map(item=>{
      const disposition=data.holdDecisions[item.lot]??item.disposition;
      const returned=data.supplierReturns.includes(item.lot);
      function resolve(event:FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const values=new FormData(event.currentTarget);
        const reason=String(values.get("reason")).trim();
        if(disposition==="hold"){
          const decision=String(values.get("outcome")) as "accept"|"reject";
          act(previous=>resolveHold(previous,item.lot,decision,reason),"Keputusan Hold tercatat di mutasi.");
        }else act(previous=>returnRejectedLot(previous,item.lot,reason),"Retur ke pemasok tercatat di mutasi.");
      }
      return <details className="workflow-disclosure" key={item.lot}>
        <summary>{t("Tindak lanjut IQC {lot}",{lot:item.lot})}</summary>
        <p className="meta">{t("Alasan pemeriksaan awal · {reason}",{reason:item.reason})}</p>
        {returned?<p>{t("Lot sudah dikembalikan ke pemasok.")}</p>:disposition==="accept"?<p>{t("Lot dilepas dari Hold ke RM-A-02.")}</p>:
          <form onSubmit={resolve}><div className="fields">
            {disposition==="hold" && <label>{t("Keputusan Hold")}<select name="outcome"><option value="accept">{t("Lepas ke stok")}</option><option value="reject">{t("Tolak lot")}</option></select></label>}
            <label>{t("Alasan tindak lanjut")}<input name="reason" maxLength={160} required/></label>
          </div><div className="form-actions"><button className="secondary">{t(disposition==="hold"?"Catat keputusan Hold":"Catat retur ke pemasok")}</button></div></form>}
      </details>;
    })}
    {data.inspections && <div className="form-actions">
      <a className="secondary" href={rawExampleUrl("warehouse/raw-material/stock")}>{t("Lihat saldo per lot")}</a>
      <a className="primary" href={rawExampleUrl(materialReleasePath)}>{t("Lanjut ke Material Release")}</a>
    </div>}
  </section>;
}
