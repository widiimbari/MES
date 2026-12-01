import {Select} from "@base-ui/react/select";
import {Icon} from "./Icon";

type SelectProps<Value extends string> = {
  name:string;
  label:string;
  placeholder:string;
  value:Value|"";
  items:{value:Value;label:string}[];
  onChange:(value:Value|"")=>void;
};

export function FormSelect<Value extends string>({name,label,placeholder,value,items,onChange}:SelectProps<Value>) {
  return <div className="form-select">
    <Select.Root<Value> name={name} required modal={false} items={items} value={value===""?null:value}
      onValueChange={next=>onChange(next??"")}>
      <Select.Label>{label} <span aria-hidden="true">*</span></Select.Label>
      <Select.Trigger className="form-select-trigger">
        <Select.Value className="min-w-0 truncate" placeholder={placeholder}/>
        <Select.Icon className="form-select-icon"><Icon name="chevron" size={16}/></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="form-select-positioner" alignItemWithTrigger={false} sideOffset={6}>
          <Select.Popup className="form-select-popup">
            <Select.List>
              {items.map(item=><Select.Item className="form-select-item" value={item.value} key={item.value}>
                <Select.ItemText>{item.label}</Select.ItemText>
                <Select.ItemIndicator><Icon name="pass" size={16}/></Select.ItemIndicator>
              </Select.Item>)}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  </div>;
}
