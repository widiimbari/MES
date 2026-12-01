import {meterFamily,type ProductField} from "../components/ProductAttributes";

const meterHelp:Readonly<Record<string,string>>={
  phases:"Menentukan sistem satu atau tiga fase yang dapat dipilih untuk model meter.",
  serial_family:"Menentukan apakah model menggunakan profil serial STS atau non-STS. Profil STS menampilkan isian SGC dan KRN.",
  standard:"Mencatat nomor standar dan edisi yang menjadi acuan spesifikasi model.",
  pln_code:"Menyimpan kode PLN untuk tipe produk. Salin persis dari dokumen produk, termasuk nol di depan.",
  extra_code_prefix:"Menyimpan awalan tambahan yang digunakan dalam ekspor Jimatek untuk tipe meter ini.",
  brand:"Mencatat merek yang tercantum pada produk.",
  factory:"Mencatat nama pabrik dan kota tempat model diproduksi.",
  certificate:"Menghubungkan spesifikasi model dengan nomor atau referensi sertifikatnya.",
  wiring:"Menentukan susunan fase dan kawat. Pengawatan menentukan isian tegangan L–N dan L–L yang berlaku.",
  connection:"Menunjukkan apakah meter terhubung langsung atau melalui trafo ukur.",
  voltage_ln_v:"Mencatat tegangan pengenal antara fase dan netral sesuai pelat nama.",
  voltage_ll_v:"Mencatat tegangan pengenal antara dua fase sesuai pelat nama.",
  voltage_range:"Mencatat rentang tegangan yang dicantumkan produsen pada pelat nama.",
  base_current_a:"Mencatat arus dasar atau arus nominal yang menjadi acuan rating model.",
  max_current_a:"Mencatat arus maksimum yang ditetapkan untuk model pada pelat nama.",
  starting_current_a:"Mencatat arus mula yang ditetapkan pada spesifikasi model.",
  frequency_hz:"Mencatat frekuensi pengenal jaringan dalam hertz.",
  active_class:"Mencatat kelas ketelitian untuk pengukuran energi aktif pada model ini.",
  pulse_per_kwh:"Mencatat jumlah pulsa yang mewakili satu kWh energi aktif.",
  reactive_class:"Mencatat kelas ketelitian energi reaktif jika model mendukung pengukuran tersebut.",
  pulse_per_kvarh:"Mencatat jumlah pulsa yang mewakili satu kvarh energi reaktif.",
  sensors:"Mencatat jumlah sensor arus yang terpasang pada model.",
  sensor_type:"Mencatat jenis sensor yang digunakan untuk mengukur arus.",
  relays:"Mencatat jumlah relai dalam model meter.",
  installation:"Menunjukkan apakah model dirancang untuk pemasangan di dalam atau di luar ruangan.",
  ip_rating:"Mencatat kode IP selungkup sesuai dokumen model.",
  insulation:"Mencatat kelas proteksi insulasi sesuai dokumen model.",
  voltage_circuit_w:"Mencatat batas daya aktif sirkit tegangan dalam watt.",
  voltage_circuit_va:"Mencatat batas daya semu sirkit tegangan dalam volt-ampere.",
  current_circuit_va:"Mencatat batas daya semu sirkit arus dalam volt-ampere.",
  sgc:"Mencatat Supply Group Code enam digit untuk model STS. Pertahankan nol di depan.",
  krn:"Mencatat referensi revisi kunci (KRN) yang ditetapkan untuk model STS.",
};
const dcuHelp:Readonly<Record<string,string>>={
  brand:meterHelp.brand,
  pln_code:meterHelp.pln_code,
  power_supply:"Mencatat spesifikasi catu daya yang dibutuhkan DCU.",
  meter_interface:"Menentukan antarmuka yang digunakan DCU untuk terhubung ke meter.",
  uplink:"Menentukan koneksi yang digunakan DCU untuk mengirim data ke server.",
  protocol:"Menentukan protokol komunikasi yang dapat dipilih untuk model DCU. Tambahkan nama protokol sesuai dokumen perangkat.",
  capacity:"Mencatat jumlah maksimum meter yang dapat dilayani satu DCU menurut spesifikasinya.",
  firmware:"Mencatat versi firmware yang ditetapkan untuk model DCU.",
};
const byKind:Record<ProductField["kind"],string>={
  text:"Gunakan teks untuk nama, referensi, atau kode yang memiliki nol di depan.",
  number:"Gunakan angka untuk besaran yang bisa memiliki nilai desimal, misalnya tegangan.",
  count:"Gunakan bilangan bulat mulai dari nol untuk jumlah perangkat atau komponen.",
  choice:"Tentukan pilihan yang akan tersedia saat Engineer mengisi spesifikasi model.",
};

export function fieldHelp(family:string,field:ProductField|undefined,kind:ProductField["kind"]){
  const descriptions=family===meterFamily?meterHelp:family==="DCU"?dcuHelp:undefined;
  return (field&&Object.hasOwn(descriptions??{},field.key)?descriptions?.[field.key]:undefined)??byKind[kind];
}
