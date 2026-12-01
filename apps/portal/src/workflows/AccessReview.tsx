import {useState,type FormEvent} from "react";
import {useI18n} from "../i18n/Language";

const roles = {
  ppic:{label:"PPIC",actions:["Buat WO","Ajukan MR"]},
  warehouse:{label:"Gudang",actions:["Setujui MR","Catat pengeluaran"]},
  production:{label:"Operator produksi",actions:["Konfirmasi penerimaan","Mulai uji pada station"]},
  qc:{label:"QC",actions:["Putuskan retest","Verifikasi bukti packing"]},
  engineering:{label:"Engineering",actions:["Rilis konfigurasi"]},
} as const;
type Role=keyof typeof roles;
const actions=Object.values(roles).flatMap(role=>[...role.actions]);

export function AccessReview() {
  const {t}=useI18n();
  const [result,setResult]=useState<{code:string;role:string;action:string;scope:string}>();
  function simulate(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const role=roles[String(form.get("role")) as Role];
    const action=String(form.get("action"));
    const scope=String(form.get("scope"));
    const code=form.get("session")!=="active" ? "401 · Sesi tidak aktif" :
      scope==="assigned" && role.actions.some(allowed=>allowed===action) ? "200 · Aksi diizinkan" : "403 · Akses ditolak";
    setResult({code,role:role.label,action,scope:scope==="assigned"?"Dalam cakupan":"Di luar cakupan"});
  }
  return <div className="workflow-layout">
    <section className="panel workflow-panel">
      <div className="panel-heading"><h2>{t("Uji hak akses")}</h2><span className="draft-label">{t("Simulasi UI")}</span></div>
      <p className="meta">{t("Peragakan keadaan sesi dan cakupan site, lini, atau station sebelum IAM terhubung.")}</p>
      <form onSubmit={simulate} onChange={()=>setResult(undefined)}><div className="fields">
        <label>{t("Peran")}<select name="role">{Object.entries(roles).map(([value,role])=><option value={value} key={value}>{t(role.label)}</option>)}</select></label>
        <label>{t("Aksi")}<select name="action">{actions.map(action=><option key={action} value={action}>{t(action)}</option>)}</select></label>
        <label>{t("Sesi")}<select name="session"><option value="active">{t("Aktif")}</option><option value="expired">{t("Kedaluwarsa")}</option><option value="signed_out">{t("Belum masuk")}</option><option value="disabled">{t("Akun dinonaktifkan")}</option></select></label>
        <label>{t("Cakupan")}<select name="scope"><option value="assigned">{t("Site / lini / station yang ditugaskan")}</option><option value="outside">{t("Di luar penugasan")}</option></select></label>
      </div><div className="form-actions"><button className="primary">{t("Jalankan simulasi akses")}</button></div></form>
    </section>
    <section className="panel workflow-panel"><h2>{t("Hasil dan jejak audit")}</h2>
      {result ? <><p className="workflow-message" role="status">{t(result.code)}</p><dl className="workflow-facts">
        <div><dt>{t("Aktor contoh")}</dt><dd>{t(result.role)}</dd></div><div><dt>{t("Aksi")}</dt><dd>{t(result.action)}</dd></div>
        <div><dt>{t("Scope")}</dt><dd>{t(result.scope)}</dd></div><div><dt>{t("Sumber")}</dt><dd>{t("Simulasi UI")}</dd></div>
      </dl></> : <p className="empty">{t("Jalankan simulasi untuk melihat keputusan dan data audit.")}</p>}
    </section>
  </div>;
}
