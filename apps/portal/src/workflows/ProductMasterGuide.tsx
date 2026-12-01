import {useI18n} from "../i18n/Language";
import {Icon} from "../Icon";
import {meterPath} from "../orders/planning";

export function ProductMasterGuide({close}:{close:()=>void}){
  const {t}=useI18n();
  return <div className="pm-guide form-reveal">
    <div className="pm-guide-head"><h2>{t("Panduan Master Data Produk")}</h2>
      <button type="button" aria-label={t("Tutup panduan")} onClick={close}><Icon name="close" size={16}/></button></div>
    <p>{t("Engineering mengatur kolom spesifikasi di sini. Di Model Produk, kolom tersebut diisi dengan nilai untuk setiap model.")}</p>
    <ol>
      <li><strong>{t("Pilih keluarga produk")}</strong><span>{t("Pilih kWh Meter atau DCU. Gunakan Tambah keluarga jika kelompok produk baru memerlukan kumpulan atribut sendiri.")}</span></li>
      <li><strong>{t("Atur atribut")}</strong><span>{t("Cari atribut berdasarkan nama atau kode, atau gunakan tombol + untuk menambahnya. Tentukan jenis isian, satuan, pilihan, dan apakah nilainya wajib.")}</span></li>
      <li><strong>{t("Periksa dan simpan")}</strong><span>{t("Buka Pratinjau di Model Produk untuk melihat isian, lalu pilih Simpan atribut. Model yang dibuat atau direvisi berikutnya menggunakan pengaturan ini. WO lama tetap memakai revisinya.")}</span></li>
    </ol>
    <div className="pm-guide-examples"><div><h3>{t("Contoh meter kWh")}</h3><p>{t("Aktifkan 1 dan 3 pada Jumlah fase jika keduanya digunakan. Saat membuat model satu fase, pilih 1 fase pada form model.")}</p></div>
      <div><h3>{t("Contoh DCU")}</h3><p>{t("Buka Protokol komunikasi, ketik nama dari lembar data perangkat, lalu tekan Enter atau Tambah. Simpan atribut agar protokol tersedia di form model DCU.")}</p></div></div>
    <a className="text-action" href={"#"+meterPath}>{t("Buka Model Produk")} <Icon name="arrow" size={14}/></a>
  </div>;
}
