import {useState} from "react";
import type {Profile} from "../parameters/profiles";
import {useI18n} from "../i18n/Language";
import {OrderQuota} from "../workflows/OrderQuota";
import {OrderReadiness} from "./OrderReadiness";
import {OrderClosure} from "./OrderClosure";
import {CreateOrder} from "./PlanningForms";
import {Grid} from "../components/table/Grid";
import {requirement,type Bom} from "./RawMaterials";
import {orderStages,type CreateOrderValues,type MaterialRelease,type OrderStage,type ScheduleReference} from "./planning";
import type {MaterialProposal} from "./MaterialChange";

const meter={code:"DEMO-STS",model:"Meter prabayar contoh",phases:1,profile:"STS" as const,specification:"Data dummy",
  ratings:{standard:"SPLN D3.009-1:2020",wiring:"1P2W",voltage_ln_v:230,base_current_a:5,max_current_a:60}};
export const initialPlanningExample:CreateOrderValues={wo:"WO-DEMO-50000",meter_type:meter.code,quantity:50_000,expectedDate:"2026-11-28",mode:"Standard",materialQty:50_000};
const bom:Bom={meter_type:meter.code,revision:2,lines:["PCB","CASE"].map(code=>({code,per_meter:1,scrap_pct:0,consumable:false}))};
const profile={owner:meter.model,values:{},rows:[],savedAt:"",revision:2};
const route:Profile={...profile,id:"demo-route",section:"alur",name:"Autoline contoh"};
const recipe:Profile={...profile,id:"demo-recipe",section:"resep",name:"Uji fungsional contoh",revision:3};
const defaultSchedule:ScheduleReference={line:"Autoline 1",shift:"Shift 1",reference:""};
type Revised={mr:MaterialRelease;schedule:ScheduleReference};

export function PlanningExample() {
  const {t,number}=useI18n();
  const [plan,setPlan]=useState(initialPlanningExample);
  const [stage,setStage]=useState<OrderStage>("Disiapkan");
  const [scenario,setScenario]=useState(0);
  const [overrides,setOverrides]=useState<Record<string,Revised>>({});
  const [formOpen,setFormOpen]=useState(false);
  const [allocationNotice,setAllocationNotice]=useState("");
  const order={wo:plan.wo,meter,quantity:plan.quantity};
  const finished=stage==="Selesai" || stage==="Ditutup";
  const active=stage==="Berjalan";
  const cancelled=stage==="Dibatalkan";
  const slots=Math.min(5,order.quantity);
  const records=finished?slots:active?Math.min(2,slots):1;
  const daily=Math.ceil(order.quantity/slots);
  const sampleReleases=Array.from({length:records},(_,i):MaterialRelease=>{
    const target=Math.floor(order.quantity/slots)+(i<order.quantity%slots?1:0);
    const complete=finished || ((active || stage==="Dirilis") && i===0);
    const short=active && i===1;
    const pcb=short?Math.floor(target*0.8):target;
    const quantities:Record<string,number>=complete || short?{PCB:pcb,CASE:target}:{};
    return {wo:order.wo,meter_type:meter.code,code:"MR-DEMO-"+(i+1),date:"2026-11-"+(24+i),target,revision:bom.revision,
      status:cancelled?"CANCELLED":complete || short?"RECEIVED":"APPROVED",
      lines:bom.lines.map(l=>({code:l.code,uom:"pcs",qty:requirement(l,target)})),issued:quantities,received:quantities};
  });
  const releases=sampleReleases.map(mr=>overrides[mr.code]?.mr??mr);
  const progress={allocated:order.quantity,started:finished?order.quantity:active?Math.floor(order.quantity*.125):0,
    passed:finished?order.quantity:active?Math.floor(order.quantity*.1206):0,failed:active?Math.floor(order.quantity*.0024):0};
  function start(next:OrderStage) {
    setStage(next);setOverrides({});setScenario(n=>n+1);
  }
  function applyMr(mr:MaterialRelease,proposal:MaterialProposal) {
    const cancel=proposal.action==="cancel";
    const lines=cancel?mr.lines:bom.lines.map(line=>({code:line.code,uom:"pcs",qty:requirement(line,proposal.target)}));
    const amended:MaterialRelease={...mr,date:proposal.date,target:proposal.target,lines,status:cancel?"CANCELLED":"REQUESTED"};
    setOverrides(current=>({...current,[mr.code]:{mr:amended,schedule:proposal.schedule}}));
  }
  function close(next:"Ditutup"|"Dibatalkan") {
    if(next==="Dibatalkan")setOverrides(current=>Object.fromEntries(releases.map(mr=>[mr.code,{
      mr:{...mr,status:"CANCELLED"},schedule:current[mr.code]?.schedule??defaultSchedule,
    }])));
    setStage(next);
  }
  return <>
    <section className="panel workflow-panel">
      <div className="panel-heading"><h2>{order.wo}</h2><span className="draft-label">{t("Data dummy")}</span></div>
      <p className="meta">{t("{model} · Target {qty} meter. Pilih tahap untuk memulai skenario contoh baru.",{model:t(order.meter.model),qty:number(order.quantity)})}</p>
      {allocationNotice && <p className="notice" role="status">{allocationNotice}</p>}
      <div className="fields"><label>{t("Tahap contoh")}<select value={stage} onChange={e=>start(e.target.value as OrderStage)}>
        {orderStages.map(label=><option key={label} value={label}>{t(label)}</option>)}</select></label></div>
      <div className="form-actions"><button type="button" className="secondary" onClick={()=>setFormOpen(show=>!show)} aria-expanded={formOpen}>{t("Simulasikan Buat WO")}</button></div>
    </section>
    {formOpen && <CreateOrder initialType={meter.code} example={{types:[meter],initial:plan,onCreated:next=>{
      setPlan(next);start("Disiapkan");setFormOpen(false);
      setAllocationNotice(t("WO contoh dibuat. {qty} pasang barcode dan serial direservasi dalam simulasi.",{qty:number(next.quantity)}));
    }}}/>}
    <OrderReadiness key={"readiness-"+scenario} order={order} plan={plan} progress={progress} example={{bom,stage,
      schedule:mr=>overrides[mr.code]?.schedule??defaultSchedule,apply:applyMr}}
      route={stage==="Disiapkan" || cancelled?undefined:route} recipes={[recipe]} configurationKnown releases={releases}/>
    <section className="panel workflow-panel">
      <h2>{t("Contoh pemeriksaan stok")}</h2>
      <p className="meta">{t("Contoh ketersediaan untuk rencana {qty} meter · BOM R2 · pcs.",{qty:number(daily)})}</p>
      <Grid headers={["Material","Dibutuhkan","Stok tersedia","Kekurangan"]}>
        <tr><td>PCB</td><td>{number(daily)}</td><td>{number(stage==="Disiapkan"?Math.floor(daily*.82):daily)}</td>
          <td>{stage==="Disiapkan"?t("Kurang {qty}",{qty:number(daily-Math.floor(daily*.82))}):t("Cukup")}</td></tr>
        <tr><td>CASE</td><td>{number(daily)}</td><td>{number(Math.ceil(daily*1.2))}</td><td>{t("Cukup")}</td></tr>
      </Grid>
    </section>
    <OrderClosure key={"closure-"+scenario} wo={order.wo} allocated={progress.allocated} releases={releases}
      example={{stage,started:progress.started,apply:close}}/>
    <OrderQuota key={"quota-"+order.wo} wo={"contoh/"+order.wo} plan={plan} quantity={order.quantity} started={progress.started} allocated={progress.allocated} releases={releases}/>
  </>;
}
