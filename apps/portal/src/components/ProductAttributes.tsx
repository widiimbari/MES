import {useId} from "react";
import {useI18n} from "../i18n/Language";

export type ChoiceList={
  id:string;name:string;version:number;items:string[];
};
export type ProductField={
  key:string;label:string;kind:"text"|"choice"|"number"|"count";unit?:string;
  required?:boolean;options?:string[];choice_list_id?:string|null;allowed?:string[];core?:boolean;fixed_required?:boolean;
};
export type FamilySummary={code:string;name:string};
export type ProductFamily=FamilySummary&{version:number;fields:ProductField[]};
export const meterFamily="ELECTRICITY_METER";

type Translator=(key:string,values?:Record<string,string|number>)=>string;
function describeWhitespaceRuns(raw:string,t:Translator,formatNumber:(value:number)=>string):string{
  const chars=Array.from(raw),parts:string[]=[];
  for(let i=0;i<chars.length;){
    const ch=chars[i];
    let count=1;
    while(i+count<chars.length&&chars[i+count]===ch)count++;
    i+=count;
    const n=formatNumber(count);
    if(ch===" ")parts.push(count===1?t("1 spasi"):t("{count} spasi",{count:n}));
    else if(ch==="\t")parts.push(count===1?t("1 tab"):t("{count} tab",{count:n}));
    else if(ch==="\n")parts.push(count===1?t("1 baris baru"):t("{count} baris baru",{count:n}));
    else if(ch==="\r")parts.push(count===1?t("1 carriage return"):t("{count} carriage return",{count:n}));
    else if(ch==="\u00A0")parts.push(count===1?t("1 spasi tak terputus"):t("{count} spasi tak terputus",{count:n}));
    else{
      const code="U+"+ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4,"0");
      parts.push(t("{count} whitespace ({code})",{count:n,code}));
    }
  }
  return parts.join(", ");
}
export function edgeWhitespaceDetail(value:string,t:Translator,formatNumber:(value:number)=>string):string{
  const trimmed=value.trim();
  if(trimmed===value)return "";
  if(!trimmed)return describeWhitespaceRuns(value,t,formatNumber);
  const lead=value.slice(0,value.length-value.trimStart().length);
  const trail=value.slice(value.trimEnd().length);
  if(lead&&trail)return t("awal: {lead}; akhir: {trail}",{lead:describeWhitespaceRuns(lead,t,formatNumber),trail:describeWhitespaceRuns(trail,t,formatNumber)});
  if(lead)return t("awal: {detail}",{detail:describeWhitespaceRuns(lead,t,formatNumber)});
  return t("akhir: {detail}",{detail:describeWhitespaceRuns(trail,t,formatNumber)});
}
export function canonicalChoiceOptions(options:readonly string[]):string[]{
  const seen=new Set<string>(),result:string[]=[];
  for(const option of options){
    const key=option.trim();
    if(key&&!seen.has(key)){seen.add(key);result.push(key);}
  }
  return result;
}
function describeInternalWhitespace(value:string,t:Translator,formatNumber:(value:number)=>string):string{
  const gaps=value.match(/\s+/g);
  return gaps?gaps.map(gap=>describeWhitespaceRuns(gap,t,formatNumber)).join(" / "):"";
}
function normalizeAccessibleText(label:string):string{
  return label.trim().replace(/\s+/g," ");
}
function legacyOptionLabel(value:string,t:Translator,formatNumber:(value:number)=>string,collides:boolean):string{
  const trimmed=value.trim();
  const edge=edgeWhitespaceDetail(value,t,formatNumber);
  const internal=collides?describeInternalWhitespace(trimmed,t,formatNumber):"";
  const detail=[internal,edge].filter(Boolean).join("; ");
  const collapsed=trimmed.replace(/\s+/g," ");
  const base=trimmed?(detail?t("{value} ({detail})",{value:collapsed,detail}):trimmed):(edge||value);
  return `${base} · ${t("Nilai tersimpan")}`;
}
export function choicePickerState(rawOptions:readonly string[],sourceValue:string,t?:Translator,formatNumber?:(value:number)=>string){
  const canonical=canonicalChoiceOptions(rawOptions);
  const sourceKey=sourceValue.trim();
  const activeMatch=Boolean(sourceKey&&canonical.includes(sourceKey));
  const legacyValue=sourceValue&&!activeMatch?sourceValue:"";
  const collapsedCounts=new Map<string,number>();
  for(const key of canonical){
    const collapsed=key.replace(/\s+/g," ");
    collapsedCounts.set(collapsed,(collapsedCounts.get(collapsed)??0)+1);
  }
  const legacyCollapsed=legacyValue.trim().replace(/\s+/g," ");
  if(legacyCollapsed)collapsedCounts.set(legacyCollapsed,(collapsedCounts.get(legacyCollapsed)??0)+1);
  type PickerEntry={key:string;value:string;collapsed:string;detail:string;label:string;synthetic:boolean;legacy?:boolean};
  const entries:PickerEntry[]=canonical.map(key=>{
    const collapsed=key.replace(/\s+/g," ");
    const collides=(collapsedCounts.get(collapsed)??0)>1;
    const detail=collides&&t&&formatNumber?describeInternalWhitespace(key,t,formatNumber):"";
    const synthetic=Boolean(detail&&t);
    const label=synthetic&&t?t("{value} ({detail})",{value:collapsed,detail}):key;
    return {key,value:activeMatch&&key===sourceKey?sourceValue:key,collapsed,detail,label,synthetic};
  });
  const legacyCollides=Boolean(legacyCollapsed&&(collapsedCounts.get(legacyCollapsed)??0)>1);
  const legacyEntry:PickerEntry|null=legacyValue?{
    key:legacyValue,
    value:legacyValue,
    collapsed:legacyCollapsed,
    detail:legacyCollides&&t&&formatNumber?describeInternalWhitespace(legacyValue.trim(),t,formatNumber):"",
    label:t&&formatNumber?legacyOptionLabel(legacyValue,t,formatNumber,legacyCollides):legacyValue,
    synthetic:true,
    legacy:true,
  }:null;
  const allEntries=legacyEntry?[legacyEntry,...entries]:entries;
  // The empty option also participates in the native select's list of accessible names.
  const promptLabel=normalizeAccessibleText(t?t("Pilih…"):"Pilih…");
  const labelCounts=new Map<string,number>([[promptLabel,1]]);
  for(const entry of allEntries){
    const norm=normalizeAccessibleText(entry.label);
    labelCounts.set(norm,(labelCounts.get(norm)??0)+1);
  }
  if(Array.from(labelCounts.values()).some(count=>count>1)){
    const used=new Set([promptLabel]),resolved=new Set<PickerEntry>(),literalCounts=new Map<string,number>();
    for(const entry of allEntries){
      if(!entry.synthetic){
        const norm=normalizeAccessibleText(entry.label);
        literalCounts.set(norm,(literalCounts.get(norm)??0)+1);
      }
    }
    for(const entry of allEntries){
      const norm=normalizeAccessibleText(entry.label);
      if(norm===promptLabel)continue;
      if((labelCounts.get(norm)??0)===1||(!entry.synthetic&&(literalCounts.get(norm)??0)===1)){
        used.add(norm);
        resolved.add(entry);
      }
    }
    for(const entry of allEntries){
      if(resolved.has(entry))continue;
      let candidate=entry.label;
      const alt=entry.synthetic&&!entry.legacy&&entry.detail&&t
        ?t("{value} · {detail}",{value:entry.collapsed,detail:entry.detail})
        :entry.label;
      if(!used.has(normalizeAccessibleText(alt)))candidate=alt;
      if(used.has(normalizeAccessibleText(candidate))){
        for(let index=2;;index++){
          const next=t&&formatNumber?t("{label} #{index}",{label:alt,index:formatNumber(index)}):`${alt} #${index}`;
          if(!used.has(normalizeAccessibleText(next))){candidate=next;break;}
        }
      }
      entry.label=candidate;
      used.add(normalizeAccessibleText(candidate));
      resolved.add(entry);
    }
  }
  const options=entries.map(({key,value,label})=>({key,value,label}));
  const legacyLabel=legacyEntry?.label??"";
  return {options,legacyValue,legacyLabel,empty:!options.length&&!legacyValue};
}
export function resolveFieldOptions(field:ProductField,choiceLists:readonly ChoiceList[]=[]):{dropdown:boolean;options:string[];missingList:boolean} {
  if(field.choice_list_id){
    const list=choiceLists.find(item=>item.id===field.choice_list_id);
    return {dropdown:true,options:list?.items??[],missingList:!list};
  }
  if(field.kind==="choice")return {dropdown:true,options:field.options??[],missingList:false};
  return {dropdown:false,options:[],missingList:false};
}

export function ProductAttributes({fields,values={},choiceLists=[]}:{fields:ProductField[];values?:Record<string,unknown>;choiceLists?:readonly ChoiceList[]}) {
  const {t,number}=useI18n(),id=useId();
  if(!fields.length)return null;
  return <fieldset className="form-section form-reveal"><legend>{t("Atribut produk")}</legend><div className="fields">
    {fields.map(field=>{
      const name="attr."+field.key;
      const value=values[field.key];
      const selected=value==null?"":String(value);
      const resolved=resolveFieldOptions(field,choiceLists);
      const picker=resolved.dropdown?choicePickerState(resolved.options,selected,t,number):null;
      const legacyValue=picker?.legacyValue??"";
      const emptyOptions=picker?.empty??false;
      const helpId=controlId(id,field.key);
      const control={id:id+field.key,name,required:field.required,defaultValue:selected};
      return <label key={field.key} htmlFor={control.id}>{t(field.label)}{field.unit?" ("+field.unit+")":""}{field.required?" *":""}
        {picker?<select className="themed-picker" {...control} disabled={emptyOptions} aria-describedby={emptyOptions||legacyValue?helpId:undefined}><option value="">{t("Pilih…")}</option>
          {legacyValue&&<option value={legacyValue}>{picker.legacyLabel}</option>}
          {picker.options.map(option=><option key={option.key} value={option.value}>{option.label}</option>)}</select>:
          field.kind==="text"?<input {...control} maxLength={250}/>:
          <input {...control} type="number" min={field.kind==="count"?0:undefined} step={field.kind==="count"?"1":"any"}/>}
        {emptyOptions&&<small id={helpId} className="meta">{t(field.choice_list_id?"Daftar pilihan ini belum memiliki nilai.":"Engineering belum mengisi pilihan untuk atribut ini.")}</small>}
        {legacyValue&&<small id={helpId} className="meta">{t("Nilai lama tetap dipertahankan hingga Anda memilih nilai baru dari daftar.")}</small>}
      </label>;
    })}
  </div></fieldset>;
}
function controlId(prefix:string,key:string){return prefix+key+"-help";}
export function attributeValues(fields:ProductField[],form:FormData) {
  const result:Record<string,string|number>={};
  for(const field of fields){
    const raw=String(form.get("attr."+field.key)??"");
    const isChoice=Boolean(field.choice_list_id||field.kind==="choice");
    const value=raw.trim();
    if(isChoice){
      if(raw!=="")result[field.key]=raw;
    }else if(value){
      result[field.key]=field.kind==="number"||field.kind==="count"?Number(value):value;
    }
  }
  return result;
}
