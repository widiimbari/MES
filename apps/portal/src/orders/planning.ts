import {useEffect, useState} from "react";
import {CommandError, request} from "../data";

import type {MeterRatings} from "./meterRatings";

export type MeterType = {code:string; model:string; english_name?:string|null; category_code?:string|null; pcb?:string|null; phases:number; profile:"STS"|"NON_STS"; specification:string; ratings:MeterRatings | null};

export function orderModelLabel(code:string, localName:unknown, englishName:unknown, language:string) {
  const name=language==="en" && typeof englishName==="string" && englishName.trim() ? englishName : localName;
  return typeof name==="string" && name.trim() && name!==code ? code+" · "+name : code;
}
export type PlannedOrder = {wo:string; meter:MeterType; quantity:number};
export type OrderProgress = {allocated:number;started:number;passed:number;failed:number};
export type OrderDetail = {order:PlannedOrder; total:number; units:{barcode:string; serial:string}[]};
export type MaterialLine = {code:string;uom:string;qty:number};
export const orderStages=["Disiapkan","Dirilis","Berjalan","Selesai","Ditutup","Dibatalkan"] as const;
export type OrderStage=typeof orderStages[number];
export type CreateOrderValues={wo:string;meter_type:string;quantity:number;expectedDate:string;mode:"Standard"|"FixedQuantity";materialQty:number};
export type OrderPlan=Pick<CreateOrderValues,"expectedDate"|"mode"|"materialQty">;

export const mrLabels = {
  REQUESTED:"Diminta PPIC",APPROVED:"Disetujui gudang",ISSUED:"Menunggu serah terima",
  RECEIVED:"Diterima sesuai",VARIANCE:"Diterima dengan selisih",CANCELLED:"Dibatalkan",
};
export type MaterialRelease = {
  code:string; meter_type:string; revision:number; wo:string; date:string; target:number;
  status:keyof typeof mrLabels; lines:MaterialLine[];
  issued:Record<string,number>; received:Record<string,number>;
};

export function isMaterialReady(mr:MaterialRelease) {
  return mr.status==="RECEIVED" && mr.lines.length>0 &&
    mr.lines.every(line=>(mr.received[line.code]??0)>=line.qty);
}

export function readOrderPlan(wo:string):OrderPlan | undefined {
  try {
    const item=JSON.parse(localStorage.getItem("mes.wo.plan."+wo)??"null");
    if(item && typeof item.expectedDate==="string" && (item.mode==="Standard" || item.mode==="FixedQuantity") &&
      Number.isSafeInteger(item.materialQty)) return item;
  } catch { /* Local planning fields may be unavailable. */ }
  return undefined;
}

export function saveOrderPlan(wo:string,plan:OrderPlan) {
  try { localStorage.setItem("mes.wo.plan."+wo,JSON.stringify(plan));return true; }
  catch { return false; }
}

export function materialReleasesPath(wo:string) {
  return "material-releases"+(wo?"?"+new URLSearchParams({wo}):"");
}

export type ScheduleReference = {line:string;shift:string;reference:string};
function scheduleKey(wo:string,mr:string) {
  return "mes.mr.schedule."+new URLSearchParams({wo,mr});
}
export function readSchedule(wo:string,mr:string):ScheduleReference | undefined {
  try {
    const item=JSON.parse(localStorage.getItem(scheduleKey(wo,mr))??"null");
    if(item && typeof item.line==="string" && typeof item.shift==="string" && typeof item.reference==="string") return item;
  } catch { /* Local schedule references may be unavailable in this browser. */ }
  return undefined;
}
export function saveSchedule(wo:string,mr:string,item:ScheduleReference) {
  if (!item.line && !item.shift && !item.reference) return true;
  try {
    localStorage.setItem(scheduleKey(wo,mr),JSON.stringify(item));
    return true;
  } catch {return false;}
}

export const meterPath="engineering/models/meter-types";
export const newMeterUrl="#"+meterPath+"?new=1";
export const meterSpecUrl=(code:string)=>"#"+meterPath+"?"+new URLSearchParams({type:code});
export const meterRouteEditorUrl=(model:string)=>"#set-parameter/alur?"+new URLSearchParams({model});
export const meterBomUrl=(code:string)=>"#warehouse/raw-material/stock?"+new URLSearchParams({tab:"bom",type:code});
export const createOrderPath="planning/work-orders/create";
export const dailyPath="planning/work-orders/daily-mr";
export const profileName=(profile:MeterType["profile"])=>profile==="STS" ? "STS" : "Non-STS";
export function usePlanningData<T>(endpoint:string | null) {
  const [record,setRecord]=useState<{endpoint:string; version:number; data?:T; error?:string; errorStatus?:number; errorCode?:string}>();
  const [version,refresh]=useState(0);
  useEffect(()=>{
    if(endpoint===null)return;
    const controller=new AbortController();
    request<T>(endpoint,{signal:controller.signal})
      .then(data=>{if (!controller.signal.aborted) setRecord({endpoint,version,data});})
      .catch(error=>{if (!controller.signal.aborted) setRecord({
        endpoint,
        version,
        error:error.message,
        errorStatus:error instanceof CommandError ? error.status : undefined,
        errorCode:error instanceof CommandError ? error.code : undefined,
      });});
    return ()=>controller.abort();
  },[endpoint,version]);
  const current=record?.endpoint===endpoint ? record : undefined;
  return {
    data:current?.data,
    error:current?.error,
    errorStatus:current?.errorStatus,
    errorCode:current?.errorCode,
    refreshing:endpoint!==null&&current?.version!==version,
    refresh:()=>refresh(v=>v+1),
  };
}
export function savePlanning<T=unknown>(endpoint:string, body:unknown) {
  return request<T>(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
}

