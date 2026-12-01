type Field = {
  key: string;
  label: string;
  unit?: string;
  kind?: "number" | "count";
  required?: boolean;
  choices?: readonly (readonly [string, string])[];
};

export const identityFields = [
  {key:"standard",label:"Acuan standar dan edisi",required:true},
  {key:"pln_code",label:"Kode PLN"},
  {key:"extra_code_prefix",label:"Prefiks tambahan ekspor Jimatek"},
  {key:"brand",label:"Merek dagang"},
  {key:"factory",label:"Nama dan kota pabrik"},
  {key:"certificate",label:"Referensi sertifikat / Jimatek"},
] as const satisfies readonly Field[];

export const electricalFields = [
  {key:"wiring",label:"Pengawatan",required:true,choices:[["1P2W","1 fase · 2 kawat"],["3P3W","3 fase · 3 kawat"],["3P4W","3 fase · 4 kawat"]]},
  {key:"connection",label:"Jenis sambungan",required:true,choices:[["DIRECT","Langsung"],["TRANSFORMER","Melalui trafo ukur"]]},
  {key:"voltage_ln_v",label:"Tegangan pengenal L–N",unit:"V",kind:"number",required:true},
  {key:"voltage_ll_v",label:"Tegangan pengenal L–L",unit:"V",kind:"number",required:true},
  {key:"voltage_range",label:"Rentang tegangan pelat nama"},
  {key:"base_current_a",label:"Arus dasar / nominal",unit:"A",kind:"number",required:true},
  {key:"max_current_a",label:"Arus maksimum",unit:"A",kind:"number",required:true},
  {key:"starting_current_a",label:"Arus mula",unit:"A",kind:"number"},
  {key:"frequency_hz",label:"Frekuensi pengenal",unit:"Hz",kind:"number",required:true},
] as const satisfies readonly Field[];

export const metrologyFields = [
  {key:"active_class",label:"Kelas ketelitian aktif",required:true},
  {key:"pulse_per_kwh",label:"Konstanta energi aktif",unit:"imp/kWh",kind:"number",required:true},
  {key:"reactive_class",label:"Kelas ketelitian reaktif"},
  {key:"pulse_per_kvarh",label:"Konstanta energi reaktif",unit:"imp/kvarh",kind:"number"},
] as const satisfies readonly Field[];

export const hardwareFields = [
  {key:"sensors",label:"Jumlah sensor",kind:"count"},
  {key:"sensor_type",label:"Jenis sensor arus"},
  {key:"relays",label:"Jumlah relai",kind:"count"},
  {key:"installation",label:"Lokasi pemasangan",choices:[["OUTDOOR","Pasangan luar"],["INDOOR","Pasangan dalam"]]},
  {key:"ip_rating",label:"Derajat proteksi IP"},
  {key:"insulation",label:"Kelas proteksi insulasi"},
  {key:"voltage_circuit_w",label:"Daya aktif sirkit tegangan maks.",unit:"W",kind:"number"},
  {key:"voltage_circuit_va",label:"Daya semu sirkit tegangan maks.",unit:"VA",kind:"number"},
  {key:"current_circuit_va",label:"Daya semu sirkit arus maks.",unit:"VA",kind:"number"},
] as const satisfies readonly Field[];

export const stsFields = [
  {key:"sgc",label:"Supply Group Code (SGC)"},
  {key:"krn",label:"Versi KRN"},
] as const satisfies readonly Field[];

export const groups = [
  {label:"Identitas pelat nama dan dokumen",fields:identityFields},
  {label:"Rating listrik",fields:electricalFields},
  {label:"Metrologi",fields:metrologyFields},
  {label:"Konstruksi dan konsumsi daya",fields:hardwareFields},
  {label:"Konfigurasi STS",fields:stsFields},
];

export type SpecField = Field & {key:(typeof groups[number]["fields"][number])["key"]};
export type MeterRatings = Partial<Record<SpecField["key"],string | number | null>>;
export type SpecDraft = Partial<Record<SpecField["key"],string>>;

export const singlePhaseSts:SpecDraft = {
  standard:"SPLN D3.009-1:2020", wiring:"1P2W", connection:"DIRECT", voltage_ln_v:"230",
  base_current_a:"5", max_current_a:"60", starting_current_a:"0.01", frequency_hz:"50",
  active_class:"1,0", sensors:"2", relays:"2", installation:"OUTDOOR", ip_rating:"IP54",
  insulation:"II", voltage_circuit_w:"2", voltage_circuit_va:"10", current_circuit_va:"4", krn:"VK43",
};

export function applies(field:SpecField, wiring:string | undefined, profile:string) {
  if (field.key==="voltage_ln_v") return wiring==="3P4W" || wiring==="1P2W";
  if (field.key==="voltage_ll_v") return wiring==="3P4W" || wiring==="3P3W";
  if (field.key==="sgc" || field.key==="krn") return profile==="STS";
  return true;
}

export function payload(draft:SpecDraft, profile:string, exactKeys?:ReadonlySet<string>):MeterRatings {
  const result:MeterRatings={};
  for (const group of groups) for (const field of group.fields as readonly SpecField[]) {
    const raw=draft[field.key];
    const value=raw?.trim();
    if (applies(field,draft.wiring,profile)) {
      if (exactKeys?.has(field.key)) { if (raw) result[field.key]=raw; }
      else if (value) result[field.key]=field.kind ? Number(value) : value;
    }
  }
  return result;
}

export function display(field:SpecField, value:string | number) {
  const option=field.choices?.find(([id])=>id===value);
  return option?.[1] || [value,field.unit].filter(v=>v!==undefined).join(" ");
}
