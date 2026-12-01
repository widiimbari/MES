import {useState} from "react";
import {Grid, defaultTableQuery} from "../components/table/Grid";
import {traceUrl} from "../data";
import {useI18n} from "../i18n/Language";
import {usePlanningData, type OrderDetail} from "./planning";

export function OrderUnitsTable({wo}:{wo:string}) {
  const {t}=useI18n();
  const [query,change]=useState(defaultTableQuery);
  const params=new URLSearchParams({page:String(query.page),page_size:String(query.size),q:query.search,
    column:query.column===0?"barcode":"serial",value:query.value});
  const {data,error}=usePlanningData<OrderDetail>("work-orders/"+encodeURIComponent(wo)+"?"+params);
  return <>
    <Grid headers={["Barcode unit","Serial meter"]} caption="Alokasi identitas unit" loading={!data&&!error}
      remote={{query,change,total:data?.total??0}}>
      {data?.units.map(unit=><tr key={unit.barcode}><td><a className="text-action" href={traceUrl(unit.barcode)}>{unit.barcode}</a></td><td>{unit.serial}</td></tr>)}
    </Grid>
    {error && <p className="alert" role="alert">{t(error)}</p>}
  </>;
}
