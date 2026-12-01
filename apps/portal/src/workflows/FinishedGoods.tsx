import {useState,type FormEvent} from "react";
import {useI18n} from "../i18n/Language";
import {deliveriesPath,packingListPath,ustQualityPath} from "../factoryModules";
import {Grid} from "../components/table/Grid";
import {createPackingListUrl,PackingDocumentView,PackingListBuilder,packingWorkOrders} from "./FinishedGoodsAllocation";
import {boxCode,packedMeters,palletCode,readFinishedGoodsDemo,type PackingDocument} from "./finishedGoodsDemo";
import {readOqcRecords,readUstRecords} from "./qualitySample";
import {OperationsRegister,useTabRecords,type RegisterRow} from "./OperationsRegister";
import {WorkspacePanel} from "./WorkspacePanel";

type Inspection = "Lulus" | "Menunggu" | "Tidak lulus";
type PackingList = {
  code:string; wo:string; pallet:string; box:string; location:string; units:{serial:string; barcode:string}[];
  oqc:Inspection; ustDocument?:string;
};
export const packingLists:PackingList[]=[
  {code:"PL-DEMO-01",wo:"WO-FG-DEMO-01",pallet:"PLT-DEMO-01",box:"BOX-DEMO-01",location:"FG-A-01",oqc:"Lulus",
    units:[{serial:"SN-DEMO-0101",barcode:"BC-DEMO-0101"},{serial:"SN-DEMO-0102",barcode:"BC-DEMO-0102"}]},
  {code:"PL-DEMO-02",wo:"WO-FG-DEMO-02",pallet:"PLT-DEMO-02",box:"BOX-DEMO-02",location:"FG-HOLD-01",oqc:"Menunggu",
    units:[{serial:"SN-DEMO-0201",barcode:"BC-DEMO-0201"}]},
  {code:"PL-DEMO-03",wo:"WO-FG-DEMO-03",pallet:"PLT-DEMO-03",box:"BOX-DEMO-03",location:"FG-HOLD-01",oqc:"Tidak lulus",ustDocument:"UST-DEMO-03",
    units:[{serial:"SN-DEMO-0301",barcode:"BC-DEMO-0301"}]},
];

export function readPackingLists(){
  const inspections=readOqcRecords();
  const ust=readUstRecords();
  return packingLists.map(list=>{
    const result=inspections.find(row=>row.packing===list.code);
    const oqc:Inspection=result?(result.failed?"Tidak lulus":"Lulus"):list.oqc;
    return {...list,oqc,ustDocument:ust.find(row=>row.packing===list.code)?.id??list.ustDocument};
  });
}

function blockers(list:PackingList) {
  const reasons=[];
  if(list.oqc!=="Lulus")reasons.push(list.oqc==="Menunggu"?"OQC belum selesai.":"OQC tidak lulus. Quality perlu menindaklanjuti hasil inspeksi.");
  if(!list.location)reasons.push("Pallet belum diterima di gudang barang jadi.");
  if(list.location.startsWith("FG-HOLD") && list.oqc==="Lulus")reasons.push("Pallet masih di lokasi Hold.");
  return reasons;
}
function packingLink(path:string,code?:string) {
  return "#"+path+(code?"?"+new URLSearchParams({pl:code}):"");
}

function ReleaseStatus({list}:{list:PackingList}) {
  const {t}=useI18n();
  const ready=!blockers(list).length;
  return <span className={"status "+(ready?"PASS":"")}>{t(ready?"Siap kirim":"Tertahan")}</span>;
}

function PackingFacts({list}:{list:PackingList}) {
  const {t}=useI18n();
  return <dl className="workflow-facts">
    <div><dt>{t("Work order")}</dt><dd>{list.wo}</dd></div>
    <div><dt>{t("Pallet")}</dt><dd>{list.pallet}</dd></div>
    <div><dt>{t("Box")}</dt><dd>{list.box}</dd></div>
    <div><dt>{t("Lokasi gudang")}</dt><dd>{list.location||t("Belum diterima")}</dd></div>
    <div><dt>{t("OQC")}</dt><dd>{t(list.oqc)}</dd></div>
    <div><dt>{t("Dokumen UST")}</dt><dd>{list.ustDocument??t("Belum tersedia")}</dd></div>
  </dl>;
}

function PackingUnits({list}:{list:PackingList}) {
  return <Grid headers={["Serial meter","Barcode meter","Box"]}>
    {list.units.map(unit=><tr key={unit.serial}><th scope="row">{unit.serial}</th><td>{unit.barcode}</td><td>{list.box}</td></tr>)}
  </Grid>;
}

function matchPackingDocument(doc:PackingDocument,search:string) {
  const includes=(value:string)=>value.toLowerCase().includes(search);
  return [doc.code,"Jimatek",packingWorkOrders(doc)].some(includes) || doc.picks.some(pick=>
    [palletCode(pick.pallet),pick.location].some(includes) || pick.boxes.some(box=>
      includes(boxCode(pick.pallet,box)) || packedMeters(pick.pallet,box).some(meter=>[meter.serial,meter.barcode].some(includes))));
}

export function PackingListWorkspace({code,create}:{code:string;create:boolean}) {
  const {t,number}=useI18n();
  const ust=readUstRecords();
  const [query,setQuery]=useState(""),[status,setStatus]=useState("");
  if(create)return <PackingListBuilder/>;
  const search=query.trim().toLowerCase();
  const docs=readFinishedGoodsDemo().documents;
  const generated=docs.find(item=>item.code===code);
  const allocated=status==="held"?[]:docs.filter(item=>!search || matchPackingDocument(item,search));
  const lists=readPackingLists();
  const rows=lists.filter(list=>
    (!status || (status==="ready")===(blockers(list).length===0)) &&
    [list.code,list.wo,list.pallet,list.box,list.ustDocument??"",...list.units.flatMap(unit=>[unit.serial,unit.barcode])]
      .some(value=>value.toLowerCase().includes(search)));
  const selected=lists.find(list=>list.code===code);
  return <>
    {generated && <PackingDocumentView key={generated.code} doc={generated} context="packing"/>}
    <section className="panel workflow-panel">
      <div className="panel-heading"><h2>{t("Daftar packing list")}</h2><div className="wo-actions">
        <span className="draft-label">{t("Data dummy")}</span><a className="primary" href={createPackingListUrl}>{t("Buat packing list otomatis")}</a>
      </div></div>
      <p className="meta">{t("Pilih packing list untuk melihat isi box, membuka referensi UST, atau meninjau kesiapan kirim.")}</p>
      <div className="fields">
        <label>{t("Cari packing list, WO, pallet, atau serial")}<input type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <label>{t("Status kirim")}<select value={status} onChange={e=>setStatus(e.target.value)}>
          <option value="">{t("Semua status")}</option><option value="ready">{t("Siap kirim")}</option><option value="held">{t("Tertahan")}</option>
        </select></label>
      </div>
      {rows.length || allocated.length?<Grid externalSearch headers={["Packing list","Work order","Pallet","Unit","OQC","Dokumen UST","Kesiapan kirim"]}>
        {allocated.map(doc=><tr key={doc.code}>
          <th scope="row"><a className="text-action" href={packingLink(packingListPath,doc.code)} aria-current={code===doc.code?"true":undefined}>{doc.code}</a></th>
          <td>{packingWorkOrders(doc)}</td><td>{number(doc.picks.length)}</td><td>{number(doc.qty)}</td><td>{t("Lulus")}</td><td>{ust.find(row=>row.packing===doc.code)?.id??t("Belum tersedia")}</td>
          <td><span className="status PASS">{t("Dialokasikan")}</span></td>
        </tr>)}
        {rows.map(list=><tr key={list.code}>
          <th scope="row"><a className="text-action" href={packingLink(packingListPath,list.code)} aria-current={code===list.code?"true":undefined}>{list.code}</a></th>
          <td>{list.wo}</td><td>{list.pallet}</td><td>{number(list.units.length)}</td><td>{t(list.oqc)}</td>
          <td>{list.ustDocument??t("Belum tersedia")}</td><td data-table-value={t(blockers(list).length?"Tertahan":"Siap kirim")}><ReleaseStatus list={list}/></td>
        </tr>)}
      </Grid>:<p className="empty" role="status">{t("Tidak ada packing list yang cocok.")}</p>}
    </section>
    {selected?<section className="panel workflow-panel">
      <div className="panel-heading"><h2>{selected.code}</h2><ReleaseStatus list={selected}/></div>
      <PackingFacts list={selected}/>
      <PackingUnits list={selected}/>
      <div className="form-actions">
        <a className="primary" href={packingLink(deliveriesPath,selected.code)}>{t("Tinjau kesiapan kirim")}</a>
        <a className="secondary" href={packingLink(ustQualityPath,selected.code)}>{t("Buka referensi UST")}</a>
      </div>
    </section>:code && !generated && <p className="alert" role="alert">{t("Packing list contoh {code} tidak ditemukan.",{code})}</p>}
  </>;
}

export function PackingReferenceForUst({code}:{code:string}) {
  const {t}=useI18n();
  if(!code)return null;
  const doc=readFinishedGoodsDemo().documents.find(item=>item.code===code);
  if(doc)return <PackingDocumentView key={doc.code} doc={doc} context="quality"/>;
  const list=readPackingLists().find(item=>item.code===code);
  if(!list)return <p className="alert" role="alert">{t("Packing list contoh {code} tidak ditemukan.",{code})}</p>;
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t("Referensi UST {code}",{code:list.code})}</h2><span className="draft-label">{t("Data dummy")}</span></div>
    <p className="meta">{list.wo} · {list.pallet}. {t("Daftar ini menjadi sumber serial saat Quality memilih sampel untuk UST.")}</p>
    <PackingUnits list={list}/>
    <div className="form-actions"><a className="secondary" href={packingLink(packingListPath,list.code)}>{t("Kembali ke {code}",{code:list.code})}</a></div>
  </section>;
}

export function FinishedGoodsDelivery({code}:{code:string}) {
  const {t,number}=useI18n();
  const [notes,setNotes]=useTabRecords<{id:string;packing:string;recipient:string;vehicle:string}>("dispatch",[]);
  const documents=readFinishedGoodsDemo().documents;
  const lists=readPackingLists();
  const doc=documents.find(item=>item.code===code);
  if(doc)return <PackingDocumentView key={doc.code} doc={doc} context="delivery"/>;
  const list=lists.find(item=>item.code===code);
  const note=notes.find(item=>item.packing===code);
  const reasons=list?blockers(list):[];
  function record(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!list || blockers(list).length || note)return;
    const fields=new FormData(event.currentTarget);
    const recipient=String(fields.get("recipient")).trim(),vehicle=String(fields.get("vehicle")).trim();
    if(recipient && vehicle)setNotes([...notes,{id:"DO-DEMO-"+String(notes.length+1).padStart(3,"0"),packing:list.code,recipient,vehicle}]);
  }
  const queue:RegisterRow[]=[
    ...lists.map(item=>{
      const slip=notes.find(row=>row.packing===item.code);
      const hold=blockers(item).length>0;
      return {id:item.code,cells:[item.wo,item.units.length,item.location,slip?.id??"—"],
        status:slip?"Surat jalan disiapkan":hold?"Tertahan":"Siap kirim",tone:hold?"status-warning":"PASS",href:packingLink(deliveriesPath,item.code)} satisfies RegisterRow;
    }),
    ...documents.map(item=>({id:item.code,cells:[packingWorkOrders(item),item.qty,"—","—"],status:"Dialokasikan",href:packingLink(deliveriesPath,item.code)})),
  ];
  return <div className="operations-page">
    {code && !list && <p className="alert" role="alert">{t("Packing list contoh {code} tidak ditemukan.",{code})}</p>}
    <OperationsRegister title="Antrean pengiriman" identity="Packing list" columns={["Work order","Unit","Lokasi gudang","Surat jalan"]}
      rows={queue} selectedId={code} actions={<a className="text-action" href={packingLink(packingListPath)}>{t("Buka daftar packing list")}</a>}/>
    {list && <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t("Kesiapan kirim {code}",{code:list.code})}</h2><span className="draft-label">{t("Data dummy")}</span></div>
    <PackingFacts list={list}/>
    <ReleaseStatus list={list}/>
    {reasons.length?<ul className="fg-blockers">{reasons.map(reason=><li key={reason}>{t(reason)}</li>)}</ul>:
      <p className="workflow-message">{t("{qty} unit siap untuk surat jalan contoh.",{qty:number(list.units.length)})}</p>}
    <div className="form-actions"><a className="secondary" href={packingLink(packingListPath,list.code)}>{t("Kembali ke {code}",{code:list.code})}</a></div>
    </section>}
    {list && !reasons.length && <WorkspacePanel title="Surat jalan contoh" source="Data contoh">
      {note?<p className="notice" role="status">{note.id} · {note.recipient} · {note.vehicle}</p>:<form className="operations-form" onSubmit={record}>
        <div className="fields">
          <label>{t("Penerima")}<input name="recipient" required maxLength={120} pattern={".*\\S.*"}/></label>
          <label>{t("Nomor kendaraan")}<input name="vehicle" required maxLength={24} pattern={".*\\S.*"}/></label>
        </div>
        <div className="form-actions"><button className="primary">{t("Siapkan surat jalan contoh")}</button></div>
      </form>}
    </WorkspacePanel>}
  </div>;
}
