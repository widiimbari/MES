import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import { useEffect, useState } from "react";
import { newProfile, type Profile } from "./profiles";
import { referenceModel, referenceName, referencePlan } from "./technics";

export function TechnicsCatalog({profiles,current,open,disabled,initialModel}:{
  initialModel?:string;profiles:Profile[];current:Profile;open:(p:Profile)=>void;disabled:boolean;
}) {
  const {t}=useI18n();
  const [model,setModel]=useState(initialModel || current.owner || referenceModel);
  useEffect(()=>setModel(initialModel || current.owner || referenceModel),[current.id,current.owner,initialModel]);
  const models=new Map([[referenceModel,"SinglePhase(Oversea)"]]);
  for(const profile of profiles) if(profile.owner) models.set(profile.owner,profile.values.group || "Model lokal");
  if(current.owner) models.set(current.owner,current.values.group || models.get(current.owner) || "Model lokal");
  if(initialModel && !models.has(initialModel))models.set(initialModel,"Model lokal");
  const groups=[...new Set(models.values())].sort();
  const plans=profiles.filter(p=>p.owner===model);
  function create(useModel:boolean) {
    const p=newProfile("alur");
    open({...p,owner:useModel?model:"",values:useModel?{group:models.get(model)||""}:{}});
  }
  return <fieldset disabled={disabled} className="technics-catalog">
    <div className="param-picker"><label>{t("Product Model")}<select value={model} onChange={e=>setModel(e.target.value)}>
      {groups.map(g=><optgroup label={t(g)} key={g}>{[...models].filter(([,group])=>group===g).map(([m])=><option key={m} value={m}>{m}</option>)}</optgroup>)}</select></label>
      <button type="button" className="secondary" onClick={()=>create(true)}>{t("Tambah process plan")}</button>
      <button type="button" className="secondary" onClick={()=>create(false)}>{t("Model baru")}</button></div>
    <Grid technical visibleCaption caption={t("Technical process plan")+" · "+model} headers={["Process Name","Process Name English","Versi"]}>{plans.map(p=><tr key={p.id}><td><button type="button" className="text-action" onClick={()=>open(p)}>{p.name}</button></td><td>{p.values.english || "—"}</td><td>R{p.revision}</td></tr>)}
        {model===referenceModel && <tr><td><button type="button" className="text-action" onClick={()=>open(referencePlan(newProfile("alur")))}>{referenceName}</button></td>
          <td>—</td><td>{t("Contoh PIMS")}</td></tr>}</Grid>
      {model!==referenceModel && !plans.length && <p className="meta">{t("Belum ada process plan tersimpan untuk model ini.")}</p>}
  </fieldset>;
}

