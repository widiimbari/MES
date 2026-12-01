import { useState } from "react";
import { orderUrl, traceUrl, unitStatus, type Unit } from "./data";
import { Icon } from "./Icon";
import {useI18n} from "./i18n/Language";
import {Grid} from "./components/table/Grid";

const headers=["Barcode unit","Work order","Model meter","Nomor seri","Status"];

export function Status({ unit }: { unit: Unit }) {
  const {t}=useI18n();
  return <span className={"status " + unit.outcome}><i aria-hidden="true" />{t(unitStatus(unit))}</span>;
}

export function UnitList({ units, compact = false, ng = false, loading = false }: { units?: Unit[]; compact?: boolean; ng?:boolean; loading?:boolean }) {
  const {t}=useI18n();
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLowerCase();
  const rows = compact ? units?.slice(0, 5) : units?.filter(u =>
    [u.barcode, u.wo, u.serial, u.model].some(s => s.toLowerCase().includes(query)));
  return <section className="panel table-panel">
    <div className="panel-heading">
      <h2>{t(compact ? "Unit terakhir" : ng ? "Daftar unit NG" : "Daftar unit")}</h2>
      {compact ? <a className="text-link" href="#work-order">{t("Lihat semua")} <Icon name="arrow" size={15}/></a>
        : <span className="meta">{t("Hingga 100 unit terakhir")}</span>}
    </div>
    {!compact && <label className="filter"><Icon name="search" size={16}/>
      <span className="sr-only">{t("Filter daftar unit")}</span>
      <input type="search" placeholder={t("Cari barcode, WO, serial, atau model")} value={filter} onChange={e => setFilter(e.target.value)} />
    </label>}
    {loading && !units ? <Grid headers={headers} loading/> : rows?.length ? <Grid caption="Daftar unit produksi" externalSearch={!compact} headers={headers}>{rows.map(u => <tr key={u.barcode}>
        <td><a className="unit-link" href={traceUrl(u.barcode)}>{u.barcode}</a></td><td><a className="text-action" href={orderUrl(u.wo,u.barcode)}>{u.wo}</a></td>
        <td>{u.model}</td><td className="tabular">{u.serial}</td><td data-table-value={t(unitStatus(u))}><Status unit={u}/></td>
      </tr>)}
    </Grid> : <p className="empty">{t(!units ? "Data unit belum tersedia." : query ? "Tidak ada unit yang cocok dengan pencarian ini." : ng ? "Tidak ada unit TEST_NG pada 100 unit terakhir." : "Belum ada unit. Buat WO di Planning untuk mengalokasikan barcode.")}</p>}
  </section>;
}

