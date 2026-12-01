import {useMemo} from "react";
import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import {sortPlanCommands} from "../parameters/commandSequence";
import {grids,type FunctionPlan} from "../parameters/technics";

type Difference = {
  section: string;
  rowId?: string;
  sourceId?: string;
  field: string;
  values: unknown[];
  position?: boolean;
};

function differences(base: FunctionPlan, local: FunctionPlan, server: FunctionPlan): Difference[] {
  const changes: Difference[] = [];
  const versions = [base, local, server];
  function compare(change: Difference) {
    if (change.values.some(value => JSON.stringify(value)!==JSON.stringify(change.values[0]))) changes.push(change);
  }

  const metadata = {id: "ID", name: "Function plan name", english: "Function plan name (English)", protocol: "Command Type"} as const;
  for (const key of ["id", "name", "english", "protocol"] as const) {
    compare({section: "Plan Detail", field: metadata[key], values: versions.map(plan => plan[key])});
  }
  for (const grid of ["commands", "points", "frames"] as const) {
    const section = grids[grid].title;
    const indexes = versions.map(plan => {
      if (grid === "commands") {
        return new Map(
          sortPlanCommands(plan.commands).map(entry => [entry.rowId, {
            position: String(entry.position),
            sourceId: entry.sourceId,
            fields: entry.line.values,
          }]),
        );
      }
      return new Map(
        plan[grid].map((row, index) => [row.id, {position: String(index + 1), sourceId: row.id, fields: row.values}]),
      );
    });
    const ids = new Set(indexes.flatMap(index => [...index.keys()]));
    for (const rowId of ids) {
      const rows = indexes.map(index => index.get(rowId));
      const sourceId = rows[1]?.sourceId || rows[2]?.sourceId || rows[0]?.sourceId || rowId;
      compare({section, rowId, sourceId, field: "Urutan", position: true, values: rows.map(row => row?.position)});
      const fields = new Set(rows.flatMap(row => Object.keys(row?.fields ?? {})));
      for (const field of fields) {
        compare({section, rowId, sourceId, field, values: rows.map(row => row && Object.hasOwn(row.fields, field) ? row.fields[field] : undefined)});
      }
    }
  }
  return changes;
}

export function FunctionPlanComparison({base, local, server}: {
  base: FunctionPlan; local: FunctionPlan; server: FunctionPlan;
}) {
  const {t} = useI18n();
  const changes = useMemo(() => differences(base, local, server), [base, local, server]);
  if (!changes.length) return <p>{t("Function Plan sama pada ketiga versi. Perubahan terjadi di bagian lain pada rute.")}</p>;
  return <Grid technical visibleCaption caption="Perbedaan Function Plan"
    headers={["Baris", "Versi awal", "Draf saya", "Versi server"]}>
    {changes.map(({section, rowId, sourceId, field, values, position}) =>
      <tr key={JSON.stringify([section, rowId, position, field])}>
        <th scope="row">{t(section)}{rowId !== undefined && <> · {t("ID baris asal")} <code>{sourceId || rowId}</code>{sourceId && sourceId !== rowId && <> (<code>{rowId}</code>)</>}</>} · {t(field)}</th>
        {values.map((value, column) => <td key={column}>
          {value === undefined ? <i>{t("Tidak ada nilai")}</i> : value === "" ? <i>{t("String kosong")}</i> :
            <code style={{whiteSpace: "pre-wrap"}}>{typeof value==="string"?value:t("Nilai JSON {value}",{value:JSON.stringify(value)})}</code>}
        </td>)}
      </tr>)}
  </Grid>;
}
