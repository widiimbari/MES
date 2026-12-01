import { benchInfo, families, pointFields, timings, type Field, type Section, type Values } from "./catalog.ts";

import { validatePlanCommands } from "./commandSequence.ts";
import { childFields, flowOrder, isSupportedControl, ordered, procedureCode,validatePlanFields,type PlanField,type Procedure } from "./technics.ts";

export type Row = Procedure;
export type Profile = {
  id: string; section: Section; revision: number; name: string; owner: string;
  values: Values; rows: Row[]; savedAt: string;
};
export function newPoint(): Row {
  return { id: crypto.randomUUID(), values: { family: families[0] } };
}
export function newProfile(section: Section): Profile {
  return { id: crypto.randomUUID(), section, revision: 0, name:"", owner:"", values:{}, savedAt:"",
    rows: section === "resep" ? [newPoint()] : [] };
}
export function startEditing(section: Section): Profile {
  try {
    const item = JSON.parse(sessionStorage.getItem("mes.parameters.edit." + section) || "null");
    if (item?.section === section && typeof item.id === "string" && Array.isArray(item.rows)) return item;
  } catch { /* The saved revisions can still be opened when session storage is unavailable. */ }
  return newProfile(section);
}

type Issue = {message: string; key: string; row?: string;planField?:PlanField};
function checkFields(fields: Field[], values: Values): Issue | undefined {
  for (const field of fields) {
    const value = values[field.key]?.trim() || "";
    if (!value && field.required) return {key:field.key, message:"Isi " + field.label.toLowerCase() + "."};
    if (!value) continue;
    if (field.type === "number" && (!Number.isFinite(Number(value)) ||
        (field.min !== undefined && Number(value) < field.min) || (field.max !== undefined && Number(value) > field.max) ||
        (field.step === "1" && !Number.isInteger(Number(value))))) {
      return {key:field.key, message:"Periksa nilai " + field.label.toLowerCase() + "."};
    }
    if (field.options && !field.options.includes(value)) return {key:field.key, message:"Pilih " + field.label.toLowerCase() + " yang tersedia."};
  }
}
export function validate(p: Profile,original?:Profile): Issue | undefined {
  if (!p.name.trim()) return {key:"name",message:"Isi nama profil."};
  if (!p.owner.trim()) return {key:"owner",message:p.section === "station" ? "Isi identitas station." : "Isi model meter."};
  if (p.section === "station") return checkFields([...benchInfo,...timings],p.values);
  if (p.section === "alur") {
    if (!p.rows.length) return {key:"addProcedure", message:"Tambahkan setidaknya satu prosedur."};
    const roots=ordered(p.rows.filter(r=>!r.values.parent));
    const sequence=roots.flatMap(r=>[r,...ordered(p.rows.filter(c=>c.values.parent===r.id))]);
    if(sequence.length!==p.rows.length) return {key:"addProcedure",message:"Periksa hubungan prosedur dan subproses."};
    const unsupportedControlRow=sequence.find(r=>r.values.control && !isSupportedControl(r.values.control));
    if(unsupportedControlRow) return {key:"control",row:unsupportedControlRow.id,message:"Flow Control di luar 0, 1, atau 2 tidak didukung MES. Ubah ke Control 0, 1, atau 2 sebelum menyimpan."};
    if (!p.rows.some(r => isSupportedControl(r.values.control))) return {key:"control",row:p.rows[0].id,message:"Tentukan kontrol untuk setidaknya satu proses."};
    for (const [index,row] of sequence.entries()) {
      const v=row.values;
      if(!procedureCode(row).trim() || !(v.tfName ?? (row.id.startsWith("PRC-") ? row.id : "")).trim())
        return {key:procedureCode(row).trim() ? "tfName":"tfCode",row:row.id,message:"Isi nama proses dan kode TF."};
      if(!flowOrder(row) || !Number.isSafeInteger(Number(flowOrder(row))) || Number(flowOrder(row))<0)
        return {key:"order",row:row.id,message:"Urutan proses harus berupa bilangan bulat nol atau lebih."};
      if(v.control && !isSupportedControl(v.control)) return {key:"control",row:row.id,message:"Flow Control di luar 0, 1, atau 2 tidak didukung MES. Ubah ke Control 0, 1, atau 2 sebelum menyimpan."};
      const issue=checkFields([{key:"price",label:"Working procedure price",type:"number",min:0},...childFields],v);
      if(issue) return {...issue,row:row.id};
      if (v.control === "0" && v.required === "yes") return {key:"required",row:row.id,message:"Control 0 hanya untuk observasi."};
      if (v.returnTo && !sequence.slice(0,index).some(r=>r.id===v.returnTo)) return {key:"returnTo",row:row.id,message:"Pilih tujuan kembali dari proses sebelumnya."};
      if(row.functionPlan) {
        const base=original?.id===p.id&&original.revision===p.revision?original.rows.find(r=>r.id===row.id)?.functionPlan:undefined;
        const issue=validatePlanFields(row.functionPlan,base);
        if(issue)return {row:row.id,key:"functionPlan",message:issue.message,planField:issue.focus};
        if(!protocolCode(row.functionPlan.protocol)) return {row:row.id,key:"protocol",message:"Pilih Command Type dari katalog protokol.",planField:{tab:"detail",field:"protocol"}};
        const empty=row.functionPlan.commands.findIndex(line=>!Object.values(line.values??{}).some(value=>typeof value==="string"&&value.trim()));
        if(empty>=0)return {row:row.id,key:"functionPlan",message:"Hapus atau lengkapi baris kosong pada Function Plan sebelum menyimpan.",planField:{tab:"commands",index:empty,field:"Command ID"}};
        const cmdIssue=validatePlanCommands(row.functionPlan.commands);
        if(cmdIssue) return {row:row.id,key:"functionPlan",message:cmdIssue.message,planField:{tab:"commands",index:cmdIssue.index,field:cmdIssue.field}};
      }
    }
    return;
  }
  if (!p.rows.length) return {key:"add",message:"Tambahkan setidaknya satu item uji."};
  const codes = new Set<string>();
  for (const [index,row] of p.rows.entries()) {
    const v = row.values;
    const code = v.code?.trim().toUpperCase();
    let issue: Issue | undefined;
    if (!code || codes.has(code)) issue = {key:"code",message:code ? "Kode item harus unik dalam resep." : "Isi kode item uji."};
    else if (!families.includes(v.family)) issue = {key:"family",message:"Pilih jenis uji."};
    else issue = checkFields(pointFields(v.family),v);
    if (!issue && v.family !== families[0] && Number(v.min) > Number(v.max)) issue = {key:"max",message:"Batas atas harus sama dengan atau lebih besar dari batas bawah."};
    if (issue) return {...issue, row:row.id, message:"Item " + (index + 1) + " · " + issue.message};
    if (code) codes.add(code);
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open("hexing-mes-parameter-drafts",1);
    req.onupgradeneeded = () => req.result.createObjectStore("revisions",{keyPath:["id","revision"]});
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}
export async function readRevisions(): Promise<Profile[]> {
  const db = await openDatabase();
  try {
    return await new Promise<Profile[]>((resolve,reject) => {
      const req = db.transaction("revisions").objectStore("revisions").getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
}
export async function saveRevision(profile: Profile): Promise<Profile> {
  const values={...profile.values};
  if (profile.section === "station") {
    if (values.mode !== "Dipicu PLC") { delete values.controller; delete values.handshake; }
    if (values.backup !== "yes") for (const n of [1,2,3,4]) delete values["backup"+n];
  }
  const saved = {...profile, values, name:profile.name.trim(),owner:profile.owner.trim(),revision:profile.revision+1,savedAt:new Date().toISOString()};
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve,reject) => {
      const tx = db.transaction("revisions","readwrite");
      tx.objectStore("revisions").add(saved);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error?.name === "ConstraintError"
        ? new Error("Ada revisi yang lebih baru. Buka revisi terbaru sebelum menyimpan kembali.")
        : new Error("Draf belum tersimpan. Periksa ruang penyimpanan browser."));
    });
    return saved;
  } finally { db.close(); }
}
export function latestProfiles(revisions: Profile[], section: Section) {
  const latest = new Map<string,Profile>();
  for (const p of revisions) if (p.section === section && (latest.get(p.id)?.revision ?? 0) < p.revision) latest.set(p.id,p);
  return [...latest.values()].sort((a,b) => b.savedAt.localeCompare(a.savedAt));
}

import { protocolCode } from "./protocolCatalog.ts";
