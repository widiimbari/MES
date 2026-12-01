import {useState} from "react";
import {Grid} from "../components/table/Grid";
import {useI18n} from "../i18n/Language";
import {TargetChart} from "./TargetChart";
import {WorkspaceMetrics,WorkspacePanel} from "./WorkspacePanel";

const areas=["Assembly","WS","SMT"] as const;
const records=[
  {date:"2026-11-23",area:"Assembly",shift:"1",line:"Lini 01",wo:"WO-ASSY-DEMO-01",target:5000,output:4860,openNg:24},
  {date:"2026-11-23",area:"Assembly",shift:"2",line:"Lini 01",wo:"WO-ASSY-DEMO-01",target:5000,output:4710,openNg:31},
  {date:"2026-11-23",area:"Assembly",shift:"1",line:"Lini 02",wo:"WO-ASSY-DEMO-02",target:2400,output:2400,openNg:8},
  {date:"2026-11-23",area:"WS",shift:"1",line:"WS 01",wo:"WO-WS-DEMO-01",target:3000,output:2880,openNg:12},
  {date:"2026-11-23",area:"WS",shift:"2",line:"WS 01",wo:"WO-WS-DEMO-01",target:3000,output:3040,openNg:7},
  {date:"2026-11-23",area:"SMT",shift:"1",line:"SMT 01",wo:"WO-SMT-DEMO-01",target:4500,output:4380,openNg:14},
  {date:"2026-11-22",area:"Assembly",shift:"1",line:"Lini 01",wo:"WO-ASSY-DEMO-03",target:4200,output:4090,openNg:17},
];
const dates=[...new Set(records.map(record=>record.date))];
export function ProductionOutput() {
  const {locale,t,number,percent}=useI18n();
  const day=new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"Asia/Jakarta"});
  const [date,setDate]=useState(dates[0]),[area,setArea]=useState<string>(areas[0]),[shift,setShift]=useState("");
  const rows=records.filter(item=>item.date===date && item.area===area && (!shift || item.shift===shift));
  const total=rows.reduce((sum,row)=>({target:sum.target+row.target,output:sum.output+row.output,ng:sum.ng+row.openNg}),{target:0,output:0,ng:0});
  const achieved=total.target?percent(total.output/total.target):"—";
  return <WorkspacePanel title="Production Output" source="Data contoh">
    <div className="workspace-filters">
      <label>{t("Tanggal produksi")}<select value={date} onChange={event=>setDate(event.target.value)}>
        {dates.map(value=><option value={value} key={value}>{day.format(new Date(value))}</option>)}
      </select></label>
      <label>{t("Area produksi")}<select value={area} onChange={event=>setArea(event.target.value)}>
        {areas.map(value=><option key={value}>{value}</option>)}
      </select></label>
      <label>{t("Shift")}<select value={shift} onChange={event=>setShift(event.target.value)}>
        <option value="">{t("Semua shift")}</option><option value="1">{t("Shift {value}",{value:1})}</option><option value="2">{t("Shift {value}",{value:2})}</option>
      </select></label>
    </div>
    {rows.length?<>
      <div className="workspace-figure">
        <WorkspaceMetrics label="Ringkasan output" items={[
          {label:"Target",value:total.target},{label:"Selesai",value:total.output},
          {label:"Capaian",value:achieved},{label:"NG terbuka",value:total.ng,tone:"warning"},
        ]}/>
      </div>
      <div className="workspace-comparison">
        <TargetChart title="Capaian per lini" rows={rows.map(row=>({
          id:row.line+" · "+t("Shift {value}",{value:row.shift}),target:row.target,finished:row.output,
        }))}/>
      <Grid caption="Production Output" headers={["Lini","Shift","Work order","Target","Selesai","Selisih","NG terbuka"]}>
        {rows.map(row=><tr key={[row.date,row.area,row.line,row.shift,row.wo].join("/")}>
          <th scope="row">{row.line}</th><td>{row.shift}</td><td>{row.wo}</td><td>{number(row.target)}</td>
          <td>{number(row.output)}</td><td>{row.output===row.target?t("Sesuai target"):t(row.output<row.target?"Kurang {value}":"Lebih {value}",{value:number(Math.abs(row.output-row.target))})}</td><td>{number(row.openNg)}</td>
        </tr>)}
      </Grid>
      </div>
    </>:<p className="empty workspace-feedback" role="status">{t("Belum ada data untuk area, tanggal, dan shift yang dipilih.")}</p>}
  </WorkspacePanel>;
}
