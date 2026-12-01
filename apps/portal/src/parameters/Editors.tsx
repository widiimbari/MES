import {useId} from "react";
import {useI18n} from "../i18n/Language";
import { backupPorts, benchInfo, families, pointFields, ports, timings, type Field, type Values } from "./catalog";
import { newPoint, type Profile, type Row } from "./profiles";

type Update = (key: string,value: string) => void;
export function Fields({fields,values,update}: {fields: Field[]; values: Values; update: Update}) {
  const {t}=useI18n();
  const id=useId();
  return <div className="param-fields">{fields.map(f => <label key={f.key} htmlFor={id+"-"+f.key}>
    {t(f.label)}
    {f.options ? <select id={id+"-"+f.key} name={f.key} className="themed-picker" data-field={f.key} value={values[f.key] || ""} required={f.required}
      onChange={e => update(f.key,e.target.value)}>
      <option value="">{t("Pilih…")}</option>{f.options.map(o => <option key={o} value={o}>{t(o)}</option>)}
    </select> : <input id={id+"-"+f.key} name={f.key} data-field={f.key} type={f.type || "text"} value={values[f.key] || ""} min={f.min}
      max={f.max} step={f.step} maxLength={f.type ? undefined : 120} required={f.required} onChange={e => update(f.key,e.target.value)}/>}
  </label>)}</div>;
}

export function BenchEditor({profile,update}: {profile:Profile;update:Update}) {
  const {t}=useI18n();
  return <><section className="panel"><h2>{t("Bench dan operasi")}</h2>
    <Fields fields={benchInfo} values={profile.values} update={update}/></section>
    {profile.values.mode==="Dipicu PLC" && <section className="panel form-reveal"><h2>{t("Trigger PLC")}</h2>
      <Fields fields={[{key:"controller",label:"Identitas controller"},{key:"handshake",label:"Referensi profil handshake"}]} values={profile.values} update={update}/></section>}
    <section className="panel"><h2>{t("Komunikasi")}</h2><Fields fields={ports} values={profile.values} update={update}/>
      <label className="param-check"><input type="checkbox" checked={profile.values.backup === "yes"}
        onChange={e => update("backup",e.target.checked ? "yes" : "")}/>{t("Gunakan meter cadangan")}</label>
      {profile.values.backup === "yes" && <div className="form-reveal"><Fields fields={backupPorts} values={profile.values} update={update}/></div>}
    </section>
    <section className="panel"><h2>{t("Waktu bench")}</h2><Fields fields={timings} values={profile.values} update={update}/></section></>;
}

type EditorProps = {profile:Profile; selected:string; select:(id:string)=>void; replace:(rows:Row[])=>void};
export function RecipeEditor({profile, selected, select, replace}: EditorProps) {
  const {t,number}=useI18n();
  const rows=profile.rows;
  const pos=rows.findIndex(r => r.id===selected);
  const row=rows[pos];
  function update(key:string,value:string) {
    // A type change discards fields belonging only to the previous evaluator.
    const values = key === "family" ? {code:row.values.code || "",family:value} : {...row.values,[key]:value};
    replace(rows.map(r => r.id===row.id ? {...r,values} : r));
  }
  function move(delta:number) {
    const next=[...rows];
    [next[pos],next[pos+delta]]=[next[pos+delta],next[pos]];
    replace(next);
  }
  return <section className="panel"><div className="panel-heading"><h2>{t("Urutan item uji")}</h2>
    <button className="secondary" type="button" data-field="add" onClick={() => {const r=newPoint(); replace([...rows,r]); select(r.id);}}>{t("Tambah item")}</button></div>
    <div className="param-split">
      <div className="param-list" aria-label={t("Daftar item uji")}>{rows.map((r,i) =>
        <button type="button" key={r.id} aria-pressed={r.id===selected} onClick={() => select(r.id)}>
          <b>{number(i+1)}</b><span>{r.values.code || t("Item baru")}<small>{t(r.values.family)}</small></span>
        </button>)}{!rows.length && <p className="empty">{t("Belum ada item uji.")}</p>}</div>
      {row && <div className="param-detail form-reveal" key={row.id}><h3>{t("Item {row}",{row:number(pos+1)})}</h3>
        <Fields fields={[{key:"code",label:"Kode item",required:true},{key:"family",label:"Jenis uji",options:families,required:true}]} values={row.values} update={update}/>
        <div key={row.values.family} className="form-reveal"><Fields fields={pointFields(row.values.family)} values={row.values} update={update}/></div>
        {row.values.family === "FCT" && row.values.measure && <p className="meta">{t("Satuan batas {unit}.",{unit:row.values.measure.endsWith("V") ? "V" : "A"})}</p>}
        {row.values.family === "ModelTest · 22 kanal" && <fieldset className="phase-wires"><legend>{t("Kabel fase")}</legend>
          {["A","B","C","N"].map(wire=><label className="param-check" key={wire}><input type="checkbox" checked={row.values["wire"+wire]==="yes"}
            onChange={e=>update("wire"+wire,e.target.checked ? "yes" : "")}/>{wire}</label>)}
          <p className="meta">{t("Kanal 1–20 mengukur tegangan (V). Kanal 21–22 mengukur arus (µA).")}</p></fieldset>}
        <div className="param-tools"><button type="button" className="secondary" disabled={pos===0} onClick={() => move(-1)}>{t("Naik")}</button>
          <button type="button" className="secondary" disabled={pos===rows.length-1} onClick={() => move(1)}>{t("Turun")}</button>
          <button type="button" className="secondary" onClick={() => {const next=rows.filter(r=>r.id!==row.id);replace(next);select(next[Math.min(pos,next.length-1)]?.id || "");}}>{t("Keluarkan item")}</button></div>
      </div>}
    </div>
  </section>;
}

