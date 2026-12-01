import type {ComponentProps,ReactNode} from "react";
import {Icon} from "../Icon";

type Props={label:string; value:string; current:string; icon:ComponentProps<typeof Icon>["name"];
  onChange:(next:string)=>void; children:ReactNode; id?:string};
export function ToolbarSelect({label,value,current,icon,onChange,children,id}:Props) {
  return <label className="toolbar-button toolbar-select" title={label+" · "+current}>
    <Icon name={icon} size={20}/>
    <select id={id} aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>{children}</select>
  </label>;
}
