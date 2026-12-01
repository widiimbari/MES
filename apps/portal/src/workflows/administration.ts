export const platforms=["Web","Desktop","Android"] as const;
export type Platform=typeof platforms[number];
export const roleGrants={
  "Admin MES":{"Akun":["Lihat","Kelola"],Reports:["Lihat"]},
  PPIC:{Planning:["Lihat","Input"],Reports:["Lihat"]},
  Gudang:{Warehouse:["Lihat","Input","Setujui"]},
  "Supervisor Produksi":{Production:["Lihat","Input","Setujui"],Reports:["Lihat"]},
  "Operator Station":{Production:["Lihat","Jalankan station"]},
  QC:{Quality:["Lihat","Input","Setujui"]},
  Engineering:{Engineering:["Lihat","Input","Rilis konfigurasi"]},
  Auditor:{Reports:["Lihat","Lihat log"]},
} as const;
export type Role=keyof typeof roleGrants;
export const rolesByPlatform:Record<Platform,readonly Role[]>={
  Web:["Admin MES","PPIC","Gudang","Supervisor Produksi","QC","Engineering","Auditor"],
  Desktop:["Operator Station"],
  Android:["Gudang","Supervisor Produksi","QC"],
};

export const employees=[
  {id:"EMP-0104",name:"Dina Pratiwi",department:"PPIC",active:true},
  {id:"EMP-0172",name:"Raka Nugraha",department:"Produksi",active:true},
  {id:"EMP-0285",name:"Nisa Kurnia",department:"Quality",active:true},
  {id:"EMP-0341",name:"Arif Saputra",department:"Gudang",active:true},
  {id:"EMP-0069",name:"Maya Rahayu",department:"Engineering",active:false},
];

export type Account={id:string;name:string;source:"HRIS"|"Manual";platform:Platform;role:Role;scope:string;active:boolean};
export type Activity={id:string;at:string;actor:string;platform:Platform;module:string;action:string;object:string;result:"Berhasil"|"Ditahan"};
type Administration={accounts:Account[];activity:Activity[]};
const storageKey="hexing-mes-administration-v1";
const initial:Administration={
  accounts:[
    {id:"EMP-0104",name:"Dina Pratiwi",source:"HRIS",platform:"Web",role:"PPIC",scope:"Site A",active:true},
    {id:"qa.viewer",name:"Auditor Mutu",source:"Manual",platform:"Web",role:"Auditor",scope:"Site A",active:true},
    {id:"EMP-0172",name:"Raka Nugraha",source:"HRIS",platform:"Desktop",role:"Operator Station",scope:"Site A / Lini 01 / Test Bench 01",active:true},
    {id:"EMP-0285",name:"Nisa Kurnia",source:"HRIS",platform:"Android",role:"QC",scope:"Site A",active:true},
  ],
  activity:[
    {id:"example-4",at:"2026-11-23T10:26:00+07:00",actor:"Nisa Kurnia",platform:"Android",module:"Quality",action:"Ajukan verifikasi perbaikan",object:"QC-DEMO-103",result:"Berhasil"},
    {id:"example-3",at:"2026-11-23T10:12:00+07:00",actor:"Raka Nugraha",platform:"Desktop",module:"Production",action:"Mulai pengujian di Test Bench 01",object:"UNIT-DEMO-021",result:"Ditahan"},
    {id:"example-2",at:"2026-11-23T08:42:00+07:00",actor:"Arif Saputra",platform:"Web",module:"Warehouse",action:"Terbitkan pengeluaran material",object:"MR-DEMO-021",result:"Berhasil"},
    {id:"example-1",at:"2026-11-23T08:30:00+07:00",actor:"Dina Pratiwi",platform:"Web",module:"Planning",action:"Buat work order",object:"WO-DEMO-021",result:"Berhasil"},
  ],
};

export function readAdministration():Administration {
  try {
    const stored=sessionStorage.getItem(storageKey);
    return stored?JSON.parse(stored) as Administration:initial;
  } catch {
    return initial;
  }
}

export function saveAccounts(accounts:Account[],action:string,account:Account) {
  const current=readAdministration();
  const event:Activity={
    id:crypto.randomUUID(),at:new Date().toISOString(),actor:"Admin MES demo",platform:"Web",module:"Manajemen Akun",
    action,object:account.id+" · "+account.platform+" · "+account.scope,result:"Berhasil",
  };
  const next={accounts,activity:[event,...current.activity]};
  sessionStorage.setItem(storageKey,JSON.stringify(next));
  return next;
}
