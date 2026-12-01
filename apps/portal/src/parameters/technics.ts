import { processes, type Field, type Values } from "./catalog.ts";
import type { Profile } from "./profiles.ts";

export type PlanCopyProvenance = {
  source_plan_id?: string;
  source_plan_name?: string;
  source_label?: string;
  origin_plan_id?: string;
  origin_label?: string;
  source_route_id?: number;
  source_route_code?: string;
  source_route_revision?: number;
  source_recipe_id?: number;
  source_recipe_code?: string;
  source_recipe_revision?: number;
  source_protocol?: string;
  direct_source_protocol?: string;
  target_protocol?: string;
  cross_protocol?: boolean;
  cross_protocol_warning?: string;
  review_status?: "draft_review";
};
export type PlanLine = {
  id: string;
  values: Values;
  source_item_id?: string;
  source_ref?: PlanCopyProvenance;
};
export type FunctionPlan = {
  id: string;
  name: string;
  english?: unknown; // Pre-0026 plans can omit this field or contain a non-text value.
  protocol: string;
  commands: PlanLine[];
  points: PlanLine[];
  frames: PlanLine[];
  copy_provenance?: PlanCopyProvenance;
};
export type FunctionRef = { routeId:string; revision:number; rowId:string };
export type Procedure = PlanLine & { functionPlan?: FunctionPlan; functionRef?: FunctionRef };
export function linkedPlan(ref:FunctionRef | undefined,revisions:Profile[]) {
  if(!ref) return undefined;
  return revisions.find(p=>p.id===ref.routeId && p.revision===ref.revision)?.rows.find(r=>r.id===ref.rowId)?.functionPlan;
}
export const referenceModel = "HXE12CP";
export const referenceName = "HXE12-1 Technical process plan";
export const controlLabels: Record<string,string> = {
  "0":"Uncontrol", "1":"Control", "2":"Control (type2)",
};
export const legacyControlLabels: Record<string,string> = {
  "3":"Control (Qty)", "4":"Control (Inspection)",
};
export function isSupportedControl(value: string | number | undefined | null): boolean {
  return value !== undefined && value !== null && Object.hasOwn(controlLabels, String(value));
}
export function describeControl(value: string | number | undefined | null, t: (message: string) => string): string {
  if (value === undefined || value === null || value === "") return t("Belum ditetapkan");
  const key = String(value);
  if (Object.hasOwn(controlLabels, key)) return `${key} · ${t(controlLabels[key])}`;
  const legacy = Object.hasOwn(legacyControlLabels, key) ? `${t(legacyControlLabels[key])} · ` : "";
  return `${key} · ${legacy}${t("Tidak didukung MES")}`;
}
const lineNames = new Map(processes);
export const procedureName = (r: Procedure) => r.values.tfName || lineNames.get(r.id) || "Proses baru";
export const procedureCode = (r: Procedure) => r.values.tfCode || (lineNames.has(r.id) ? r.id : "");
export function flowOrder(r: Procedure) {
  if (r.values.order !== undefined) return r.values.order;
  const index = processes.findIndex(([id])=>id===r.id);
  return index < 0 ? "" : String((index+1)*10);
}
export function ordered(rows: Procedure[]) {
  return [...rows].sort((a,b)=>Number(flowOrder(a) || Infinity)-Number(flowOrder(b) || Infinity));
}
export function makeFunctionPlan(name = ""): FunctionPlan {
  return {id:crypto.randomUUID(),name,english:"",protocol:"",commands:[],points:[],frames:[]};
}
export function referencePlan(base: Profile): Profile {
  const rows: Procedure[] = [
    ["403240","99","OtherProcess","100"], ["403241","13","ManualWelding","400"],
    ["403242","24","Assembly","500"], ["403243","40","Inspection","600"], ["403244","52","Packing","700"],
  ].map(([id,tfCode,tfName,order])=>({id,values:{tfCode,tfName,order,control:"0"}}));
  const plan = makeFunctionPlan("HXE12-1 Inspection function plan");
  plan.protocol = "IEC";
  rows.push({id:"403254",values:{tfCode:"400010",tfName:"Err cek",order:"610",control:"1",parent:"403243",software:"powerchecksoftware"},functionPlan:plan});
  return {...base,owner:referenceModel,name:referenceName,values:{group:"SinglePhase(Oversea)",source:"HXE12CP"},rows};
}
const textFields = (labels: string[]): Field[] => labels.map(label=>({key:label,label}));
export const grids = {
  commands:{title:"Parameter List",singular:"perintah",fields:textFields(["Serial number","Command ID","Command title","Execution Way","Data Length","Write Data","CMDGROUP","Execution Order","Wait Time","Register ID","Register Length","Register","Control ID","Remark"])},
  points:{title:"Row Parameter List",singular:"titik uji",fields:textFields(["Action Name","Project Name","Power Factor","Load","Phase Sequence","Voltage Options","Voltage","Current Direction","Current Entries","Current Value","Pulse Constant","Frequency","Error Range","Message Information","Group Index","IsWork","Round Count","Error Upper","Error Lower","Phase Name","Dealing Mode"])},
  frames:{title:"Model Test",singular:"frame",fields:textFields(["Sequence number","Frame","Data"])},
};
export type GridKey = keyof typeof grids;
export type PlanField = {tab:"detail"|GridKey;field:string;index?:number};
export type PlanFieldIssue = {message:string;focus:PlanField};
export const pointOptions:Partial<Record<string,readonly [string,string]>>={
  "Phase Sequence":["Terbalik","Positif"], IsWork:["Daya reaktif","Daya aktif"],
};
export const frameLimits:Partial<Record<string,number>>={"Sequence number":30,Frame:120,Data:120};
export function planText(value:unknown){
  return typeof value==="string"?value:JSON.stringify(value)??"";
}
export function validatePlanFields(plan:FunctionPlan,original?:FunctionPlan):PlanFieldIssue|undefined{
  const base=original?.id===plan.id?original:undefined;
  const validText=(value:unknown,limit:number)=>typeof value==="string"&&!!value.trim()&&value.length<=limit;
  for(const key of ["name","english"] as const){
    const value=plan[key];
    if(base&&JSON.stringify(value)===JSON.stringify(base[key]))continue;
    if(!validText(value,200))return {focus:{tab:"detail",field:key},message:key==="name"?"Isi nama Function Plan (maksimal 200 unit UTF-16).":"Isi nama Inggris Function Plan (maksimal 200 unit UTF-16)."};
  }
  for(const tab of ["points","frames"] as const){
    const previous=new Map(base?.[tab].map(line=>[line.id,line.values]));
    const ids=new Set<string>();
    const fields=Object.keys(tab==="points"?pointOptions:frameLimits);
    for(const [index,line] of plan[tab].entries()){
      if(!line.id.trim()||line.id.trim().length>128||ids.has(line.id))return {focus:{tab,index,field:"source_row_id"},message:"ID baris asal wajib diisi dan unik pada tiap daftar."};
      ids.add(line.id);
      const old=previous.get(line.id);
      for(const field of fields){
        const value=line.values[field];
        if(old&&value===old[field])continue;
        const focus={tab,field,index};
        if(tab==="points"){
          if(value!=="0"&&value!=="1")return {focus,message:"Pilih kode 0 atau 1 untuk isian ini."};
        }else if(!validText(value,frameLimits[field]!)){
          return {focus,message:field==="Sequence number"?"Isi nomor urut frame (maksimal 30 unit UTF-16).":"Isi teks frame atau data (maksimal 120 unit UTF-16)."};
        }
      }
    }
  }
}
const toggle = (key:string,label:string): Field => ({key,label,options:["Ya","Tidak"]});
export const childFields: Field[] = [
  {key:"barcodeLength",label:"Meter NO. length (barcode)",type:"number",min:0,step:"1"},
  {key:"meterLength",label:"Meter NO. length (meter)",type:"number",min:0,step:"1"},
  toggle("writeMeter","Write meter NO."),toggle("lowCurrent","Low current"),
  toggle("weekend","Time with weekend"),toggle("restart","Communication restart (when fail)"),
  {key:"lineType",label:"Line type"},{key:"meterType",label:"ModelAndMeter (type)"},
  {key:"pcbNum",label:"PCB Num"},{key:"terminalAddress",label:"TerminalAddress"},{key:"boroughCode",label:"BoroughCode"},
  toggle("autoRead","Auto read"),toggle("autoWrite","Auto write"),
];

