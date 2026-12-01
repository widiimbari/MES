export const sections = { alur: "Rute & kontrol", resep: "Resep & titik uji", station: "Station & bench" };
export type Section = keyof typeof sections;
export const processes: [string, string][] = [
  [
    "PRC-01",
    "PCBA Inspection"
  ],
  [
    "PRC-02",
    "Bottom Case Installation"
  ],
  [
    "PRC-03",
    "Sealing Rope Installation"
  ],
  [
    "PRC-04",
    "Meter Cover Installation"
  ],
  [
    "PRC-05",
    "Meter Cover Screw and Visual Inspection"
  ],
  [
    "PRC-06",
    "Loading Arm Unit"
  ],
  [
    "PRC-07",
    "LCD and Binding Unit"
  ],
  [
    "PRC-08",
    "WVT Unit"
  ],
  [
    "PRC-09",
    "Functional Unit"
  ],
  [
    "PRC-10",
    "Calibration Unit"
  ],
  [
    "PRC-11",
    "Unloading Meter (Aging)"
  ],
  [
    "PRC-12",
    "Loading Meter (Aging)"
  ],
  [
    "PRC-13",
    "Ultrasonic Welding"
  ],
  [
    "PRC-14",
    "Info Binding Unit"
  ],
  [
    "PRC-15",
    "Verification Unit"
  ],
  [
    "PRC-16",
    "Unloading Arm Unit"
  ],
  [
    "PRC-17",
    "Terminal Block Screw"
  ],
  [
    "PRC-18",
    "Tightening Terminal Block Screw"
  ],
  [
    "PRC-19",
    "Laser Engraving"
  ],
  [
    "PRC-20",
    "Parameter Comparison Test"
  ],
  [
    "PRC-21",
    "Backplate and Accessories"
  ],
  [
    "PRC-22",
    "Tail Cover Installation"
  ],
  [
    "PRC-23",
    "Metrology Sealing Installation"
  ],
  [
    "PRC-24",
    "Tightening Seal"
  ],
  [
    "PRC-25",
    "Final Visual Inspection"
  ],
  [
    "PRC-26",
    "Packing Software Operator"
  ],
  [
    "PRC-27",
    "Packing Operator"
  ]
];
export type Values = Record<string, string>;
export type Field = { key: string; label: string; type?: "number"; min?: number; max?: number; step?: string; options?: string[]; required?: boolean };
const txt = (key: string, label: string, required = false): Field => ({key, label, required});
const num = (key: string, label: string, min?: number, step = "any", required = false): Field => ({key, label, type:"number", min, step, required});
const pick = (key: string, label: string, options: string[], required = false): Field => ({key, label, options, required});

export const families = ["Fitur / status", "FCT", "ModelTest · 22 kanal", "Accuracy / ErrCheck", "Calibration"];
export const metrics = ["Aktif total","Aktif A","Aktif B","Aktif C","Reaktif total","Reaktif A","Reaktif B","Reaktif C","Tegangan A","Tegangan B","Tegangan C","Arus A","Arus B","Arus C"];
const phases = ["A","B","C","AC","BC","ABC"];
export function pointFields(family: string): Field[] {
  if (family === "Fitur / status") return [txt("expected","Status yang diharapkan",true)];
  if (family === "ModelTest · 22 kanal") return [
    pick("modelNo","Model No.",["1","2","3","4"],true),
    {...num("channel","Kanal (1–22)",1,"1",true),max:22},
    num("min","Batas bawah",undefined,"any",true),num("max","Batas atas",undefined,"any",true),
    num("wait","Waktu tunggu (ms)",0,"1"),
  ];
  if (family === "FCT") return [
    pick("measure","Jenis pengukuran",["DCV","ACV","DCI","ACI"],true),
    txt("channel","Kanal logis",true), txt("pin","Pin / rail"),
    num("min","Batas bawah",undefined,"any",true), num("max","Batas atas",undefined,"any",true),
    num("wait","Waktu tunggu (ms)",0,"1"),
  ];
  const condition = [
    num("voltage","Tegangan (% nominal)",0), num("current","Arus (% nominal)",0),
    num("frequency","Frekuensi (Hz)",0), num("pulse","Konstanta pulsa",0), txt("pulseUnit","Satuan konstanta pulsa"),
    txt("powerFactor","Faktor daya / lead–lag"), txt("load","Beban (Ib)"),
    pick("vPhase","Fase tegangan",phases), pick("iPhase","Fase arus",[...phases,"Tanpa arus"]),
    pick("sequence","Urutan fase",["Positif","Terbalik"]), pick("direction","Arah arus",["Maju","Balik"]),
    pick("power","Jenis daya",["Aktif","Reaktif"]),
  ];
  return [...(family === "Calibration" ? [
    txt("algorithm","ID dan versi algoritme",true), txt("readback","Parameter verifikasi / readback",true),
    num("roundCount","Round Count (legacy)",0,"1"),num("errorRound","Error Round (legacy)",0),
  ] : [pick("metric","Metrik",metrics,true)]),
    num("min","Batas bawah",undefined,"any",true), num("max","Batas atas",undefined,"any",true),txt("unit","Satuan batas",true), ...condition];
}

export const benchInfo = [
  txt("benchType","Tipe bench",true),num("slots","Jumlah meter / slot",1,"1",true),
  txt("wires","Konfigurasi fase / phase wire"),
  pick("mode","Mode operasi",["Manual","Dipicu PLC"],true),
];
export const ports = [txt("benchPort","Port bench"),txt("rs485","Port RS-485"),txt("optical","Port optik"),txt("infrared","Port inframerah")];
export const backupPorts = ["1","2","3","4"].map(n => txt("backup"+n,"Port cadangan "+n));
export const timings = [num("rise","Raise time (s)",0,"1"),num("down","Down time (s)",0,"1"),num("pulseTime","Pulse time (s)",0,"1"),num("secondPulse","Second pulse / frequency time (s)",0,"1")];

