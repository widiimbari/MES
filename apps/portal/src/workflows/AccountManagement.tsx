import {useState,type FormEvent} from "react";
import {useI18n} from "../i18n/Language";
import {Grid} from "../components/table/Grid";
import {employees,readAdministration,roleGrants,rolesByPlatform,saveAccounts,type Account,type Platform,type Role} from "./administration";

const sites=["Site A","Site B"];
const stations=["Site A / Lini 01 / Test Bench 01","Site A / Lini 01 / Repair Bench 01","Site B / Lini 02 / Test Bench 01"];
const help:Record<Platform,string>={
  Web:"Buat akun dari daftar karyawan HRIS atau tambahkan akun manual. Pilih peran MES dan site sebelum menyimpan.",
  Desktop:"Tetapkan operator ke station. PC bisa dipakai bergantian dan setiap sesi kerja membawa identitas operator yang sedang bertugas.",
  Android:"Beri akses aplikasi mobile kepada karyawan sesuai tugas dan site. Akses mobile diberikan secara terpisah.",
};

export function AccountManagement({platform,path,selectedId,selectedScope}:{platform:Platform;path:string;selectedId:string;selectedScope:string}) {
  const {t}=useI18n();
  const [accounts,setAccounts]=useState(()=>readAdministration().accounts);
  const [mode,setMode]=useState<"HRIS"|"Manual">();
  const [employeeId,setEmployeeId]=useState("");
  const [editing,setEditing]=useState<Account>();
  const [feedback,setFeedback]=useState<{text:string;reference?:string;error?:boolean}>();
  const employee=employees.find(item=>item.id===employeeId);
  const available=accounts.filter(account=>account.platform===platform);
  const rows=available.filter(account=>!selectedId || (account.id===selectedId && (!selectedScope || account.scope===selectedScope)));

  function openForm(source:"HRIS"|"Manual",account?:Account) {
    setMode(source);
    setEditing(account);
    setEmployeeId(account?.source==="HRIS"?account.id:"");
    setFeedback(undefined);
  }
  function commit(next:Account[],action:string,account:Account) {
    try {
      setAccounts(saveAccounts(next,action,account).accounts);
      setMode(undefined);
      setEditing(undefined);
      setFeedback({text:action,reference:account.id});
      if(selectedId===account.id && selectedScope && selectedScope!==account.scope) {
        window.location.hash=path+"?"+new URLSearchParams({account:account.id,scope:account.scope});
      }
    } catch {
      setFeedback({text:"Sesi browser gagal menyimpan perubahan. Coba lagi.",error:true});
    }
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!mode)return;
    const form=new FormData(event.currentTarget);
    const role=String(form.get("role")) as Role;
    const scope=String(form.get("scope"));
    const id=editing?.id ?? (mode==="Manual"?String(form.get("username")).trim().toLowerCase():employee?.id??"");
    const name=editing?.name ?? (mode==="Manual"?String(form.get("name")).trim():employee?.name??"");
    if(!id || !name || (mode==="HRIS" && !employee?.active)) {
      setFeedback({text:"Pilih karyawan HRIS aktif atau lengkapi nama dan username.",error:true});
      return;
    }
    const duplicate=available.some(account=>account!==editing && account.id.toLowerCase()===id.toLowerCase() && (platform==="Web" || account.scope===scope));
    if(duplicate) {
      setFeedback({text:"Identitas ini sudah terdaftar untuk akses tersebut. Gunakan data yang ada.",error:true});
      return;
    }
    const account:Account={id,name,source:mode,platform,role,scope,active:editing?.active??true};
    const next=editing?accounts.map(item=>item===editing?account:item):[...accounts,account];
    const action=editing?"Ubah peran atau cakupan":platform!=="Web"?"Tambah penugasan":mode==="HRIS"?"Tautkan akun HRIS":"Buat akun manual";
    commit(next,action,account);
  }
  function toggle(account:Account) {
    const updated={...account,active:!account.active};
    commit(accounts.map(item=>item===account?updated:item),updated.active?"Aktifkan akses":"Nonaktifkan akses",updated);
  }

  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{platform==="Desktop"?t("Penugasan operator"):t("Daftar akses {app}",{app:t(platform)})}</h2><span className="draft-label">{t("Simulasi UI")}</span></div>
    <p className="meta">{t(help[platform])}</p>
    {selectedId && <a className="text-action" href={"#"+path}>{t("Lihat semua akses")}</a>}
    {!selectedId && <div className="form-actions">
      <button type="button" className="primary" aria-expanded={!editing && mode==="HRIS"} onClick={()=>openForm("HRIS")}>{t(platform==="Web"?"Ambil dari HRIS":platform==="Desktop"?"Tambah operator":"Beri akses Android")}</button>
      {platform==="Web" && <button type="button" className="secondary" aria-expanded={!editing && mode==="Manual"} onClick={()=>openForm("Manual")}>{t("Buat akun manual")}</button>}
    </div>}
    {mode && <form key={editing?editing.id+"/"+editing.scope:mode} className="admin-form" onSubmit={submit}>
      <h3>{editing?t("Ubah akses {name}",{name:editing.name}):t(mode==="Manual"?"Akun web manual":platform==="Web"?"Pilih karyawan HRIS":"Pilih karyawan dan cakupan")}</h3>
      <div className="fields">
        {editing?<p className="meta">{editing.id} · {editing.source}</p>:mode==="HRIS"?<label>{t("Karyawan HRIS")}<select required value={employeeId} onChange={event=>setEmployeeId(event.target.value)}>
          <option value="">{t("Pilih karyawan")}</option>{employees.map(item=><option key={item.id} value={item.id} disabled={!item.active}>{item.id} · {item.name} · {t(item.department)}{item.active?"":" ("+t("Nonaktif").toLowerCase()+")"}</option>)}
        </select></label>:<>
          <label>{t("Nama tampilan")}<input required name="name" maxLength={80}/></label>
          <label>{t("Username")}<input required name="username" autoComplete="off" pattern="[A-Za-z0-9_.\-]{3,48}" maxLength={48} title={t("3–48 huruf, angka, garis bawah, titik, atau tanda hubung.")}/></label>
        </>}
        <label>{t("Peran")}<select required name="role" defaultValue={editing?.role??""}><option value="">{t("Pilih peran")}</option>{rolesByPlatform[platform].map(role=><option key={role} value={role}>{t(role)}</option>)}</select></label>
        <label>{t(platform==="Desktop"?"Station":"Cakupan site")}<select required name="scope" defaultValue={editing?.scope??""}><option value="">{t("Pilih cakupan")}</option>{(platform==="Desktop"?stations:sites).map(scope=><option key={scope} value={scope}>{t(scope)}</option>)}</select></label>
      </div>
      <div className="form-actions"><button className="primary">{t("Simpan akses contoh")}</button><button type="button" className="secondary" onClick={()=>{setMode(undefined);setEditing(undefined);setFeedback(undefined);}}>{t("Batal")}</button></div>
    </form>}
    {feedback && <p className={feedback.error?"alert":"workflow-message"} role={feedback.error?"alert":"status"}>{t(feedback.text)}{feedback.reference&&" · "+feedback.reference}</p>}
    {rows.length>0 ? <Grid headers={["Nama dan identitas","Sumber","Peran","Cakupan","Status","Tindakan"]}>{rows.map(account=>
      <tr key={account.id+"/"+account.scope}>
        <th scope="row">{account.name}<div className="meta">{account.id}</div></th>
        <td>{t(account.source)}</td><td>{t(account.role)}</td><td>{t(account.scope)}</td>
        <td>{t(account.active?"Aktif":"Nonaktif")}</td>
        <td><div className="wo-actions">
          <button type="button" className="text-action" aria-label={t("Ubah akses {name}",{name:account.name})} onClick={()=>openForm(account.source,account)}>{t("Ubah akses")}</button>
          <button type="button" className="text-action" aria-label={t("{action} {name}",{action:t(account.active?"Nonaktifkan":"Aktifkan"),name:account.name})} onClick={()=>toggle(account)}>{t(account.active?"Nonaktifkan":"Aktifkan")}</button>
        </div></td>
      </tr>)}</Grid>:<p className="empty">{t(selectedId?"Akun tidak ditemukan pada aplikasi ini.":"Belum ada akses pada aplikasi ini.")}</p>}
  </section>;
}

export function PermissionMatrix() {
  const {locale,t}=useI18n();
  const [role,setRole]=useState<Role>("PPIC");
  const apps=Object.entries(rolesByPlatform).filter(([,roles])=>roles.includes(role)).map(([platform])=>platform);
  return <section className="panel workflow-panel">
    <div className="panel-heading"><h2>{t("Hak akses menurut peran")}</h2><span className="draft-label">{t("Usulan awal")}</span></div>
    <p className="meta">{t("Peran menentukan tindakan yang tersedia. Cakupan penugasan membatasi site, lini, atau station yang boleh diakses.")}</p>
    <div className="fields"><label>{t("Peran")}<select value={role} onChange={event=>setRole(event.target.value as Role)}>{Object.keys(roleGrants).map(item=><option key={item} value={item}>{t(item)}</option>)}</select></label></div>
    <p className="meta">{t("Aplikasi yang mendukung peran ini: {apps}.",{apps:new Intl.ListFormat(locale).format(apps.map(app=>t(app)))})}</p>
    <Grid headers={["Modul","Izin contoh"]}>{Object.entries(roleGrants[role]).map(([module,grants])=><tr key={module}><th scope="row">{t(module)}</th><td>{new Intl.ListFormat(locale).format(grants.map((grant:string)=>t(grant)))}</td></tr>)}</Grid>
  </section>;
}
