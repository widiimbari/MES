# Standar halaman portal MES

Aturan ini berlaku untuk halaman, dialog, formulir, dan komponen baru di portal MES, serta teks yang ditambah saat memperbaiki layar lama.

## Kode internal dan aksi tabel

- Sembunyikan isian kode internal yang diterbitkan otomatis pada formulir tambah dan ubah. Ambil kode dari respons API setelah simpan, dan gunakan identitas rekaman asli saat mengubahnya. Gunakan kembali Idempotency-Key pada pengiriman ulang. Nilai dari PLN, pemasok, HRIS atau dokumen teknis mengikuti sumber.
- Setiap tabel baru mendeklarasikan sumbernya, aksi per status, serta izin per modul. Tabel master menyediakan Ubah dan Arsipkan, dokumen menyediakan perubahan atau pembatalan yang sesuai tahapnya. Tabel hasil hitung dan bukti historis mengarahkan koreksi ke transaksi asal.
- Periksa izin pada server untuk setiap mutasi, termasuk saat replay. Ambil izin tampilan dari sesi server. Gunakan konfirmasi, pemeriksaan versi dan audit untuk aksi yang mengubah data.

## Bahasa

- Sediakan English (default), Bahasa Indonesia, dan Mandarin Sederhana (zh-CN). Simpan pasangan terjemahan di `src/i18n/messages.ts` atau katalog fitur yang digabungkan. Tampilkan pesan melalui `useI18n().t`.
- Terjemahkan judul, navigasi, label, petunjuk, placeholder, tombol, status, validasi, pesan berhasil atau gagal, loading, empty state, dan nama aksesibilitas. Gunakan placeholder bernama untuk kalimat dengan nilai dinamis.
- Gunakan locale aktif untuk angka, persentase, tanggal, dan daftar. Waktu operasi mengikuti zona waktu site. Gunakan nilai kanonis sebagai kunci, URL, dan payload. Pertahankan barcode, nomor seri, nomor dokumen, kode mesin, dan data masukan pengguna.
- Bedakan label dari nilai pada pilihan form. Gunakan nilai stabil di atribut `value` walaupun teks opsi diterjemahkan. Penyedia bahasa bertanggung jawab atas `html lang` dan preferensi pengguna.

## Layout dan animasi

- Kerjakan perombakan layar satu modul per tahap. Semua modul portal memakai pola visual, animasi, dan pagination yang sama melalui komponen bersama.

- Gunakan [Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance/guides) saat merancang atau meninjau HTML, CSS, dan interaksi browser. Pilih panduan sesuai fitur dan periksa dukungan browser pada perangkat target.
- Gunakan komponen bersama, Tailwind CSS, dan token Eclipse/Orbit/Nebula/Aurora. Periksa tema Terang dan Gelap. Gunakan label atau ikon bersama warna status.
- Gunakan `Grid` dari `src/components/table` dengan caption yang menjelaskan isi tabel. Tabel parameter teknis memakai `.tech-scroll`, `tabIndex={0}`, dan nama aksesibel. Gunakan kunci baris stabil agar polling, pencarian, dan penyortiran tidak membuat tabel berkedip.
- Kaitkan label form ke kontrol lewat `htmlFor` dan `id`. Saat form bisa diproses, izinkan submit untuk memicu validasi native dan memindahkan fokus ke isian yang perlu diperbaiki. Hubungkan pesan atau petunjuk tambahan ke field dengan `aria-describedby`.
- Gunakan gaya kontrol bersama dari `forms.css`. Kelompokkan isian panjang dengan fieldset dan legend. Pakai `form-reveal` pada bagian yang muncul karena pilihan operator. Kelas `themed-picker` meningkatkan tampilan select native pada browser dan perangkat yang mendukungnya.
- Gunakan Base UI untuk komponen interaktif yang membutuhkan menu, popup, dan pengelolaan fokus. `FormSelect` menyediakan dropdown bertema untuk pilihan fase dan profil serial pada model meter.
- Pakai `motion.css` untuk transisi kontrol (120 ms), masuk halaman/form/tabel/panel/umpan balik (160 ms), dan batang grafik (220 ms). Batasi perubahan pada opacity, transform, dan warna. Gunakan `prefers-reduced-motion: no-preference` untuk animasi nonesensial. Dalam mode `reduce`, tampilkan perubahan langsung dengan teks status yang tetap terbaca.
- Gunakan `LoadStatus` untuk operasi baca, `Grid loading` untuk tabel pada muatan pertama, dan `PendingButton` untuk aksi simpan asinkron. Loading mengikuti operasi aktual. Sediakan status kosong dan gagal, pertahankan data saat refresh latar belakang, dan cegah submit ganda selama penyimpanan.
- Setelah navigasi, fokus pindah ke judul halaman. Panel toolbar harus bisa ditutup lewat Escape dengan fokus kembali ke tombol pembuka. Pertahankan isian dan filter saat bahasa, tema, atau mode berubah.
- Gunakan paling banyak tiga tingkat navigasi portal. Nama modul membuka ikhtisar, kategori dengan beberapa tujuan membuka dropdown, dan kategori satu halaman menjadi tautan langsung. Gunakan tab atau filter di dalam halaman untuk variasi dari pekerjaan yang sama. Simpan hierarki dan tujuan di `src/factoryModules.ts`.

## Tabel dan alur data

- Portal operasional menampilkan hasil API PostgreSQL. Daftar kosong, sumber yang belum terhubung, dan layanan yang sedang gagal mempunyai pesan berbeda. Data peragaan di frontend hanya boleh diimpor pada jalur build simulator.
- Simpan kunci pesan sampai waktu render untuk alert, konfirmasi, tombol pemulihan dan validasi form. Jika bahasa diganti saat pesan terbuka, isi pesan dan tindakan langsung mengikuti bahasa aktif. Gunakan animasi `feedback-enter` dan hormati preferensi reduced motion.

- Setiap tabel menyediakan pencarian, filter, jumlah hasil dan pagination. Muatan awal 25 baris, pilihan 10, 25, 50 dan 100. Gunakan kontrol pencarian halaman yang sudah ada melalui `externalSearch` bila cakupannya sesuai.
- Untuk data API operasional, jalankan pembatasan akses, pencarian dan filter di server sebelum menghitung total serta mengambil halaman. Kirim hanya baris untuk halaman aktif. Gunakan urutan dengan pembeda unik dan batas 100 baris per permintaan.
- Simpan draf formulir per identitas material atau unit. Validasi seluruh dokumen ketika baris lain tersembunyi oleh pencarian atau pagination.
- Letakkan komponen dan gaya lintas modul di `src/components/`, migrasi di `services/runtime/migrations/`, skenario pengujian di `tests/`, dan prosedur serta hasil penerimaan di `docs/testing/`.

## Kriteria penerimaan

- Buka layar lewat navbar. Uji pergantian tiga bahasa tanpa kehilangan isian atau filter. Uji reload, aksi utama, validasi, kondisi kosong, serta teks panjang pada desktop dan ponsel.
- Jalankan `npm run check:i18n` untuk memeriksa pasangan terjemahan, placeholder, dan referensi pesan literal. Periksa pesan yang berasal dari konfigurasi atau status secara visual.
- Untuk tabel, uji keyboard, scroll, tema gelap, dan `prefers-reduced-motion`. Catat cakupan terjemahan layar lama yang masih dalam migrasi.
