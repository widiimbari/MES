// Translations (EN / zh-CN) for Work Order Short-Close under target due to material shortage (0064).
export const shortCloseMessages: Readonly<Record<string, readonly [english: string, chinese: string]>> = {
  "Penutupan WO di bawah target": ["Short-close work order below target", "缺料低于目标关闭工单"],
  "Alur resmi server untuk menutup WO dengan kekurangan material setelah bukti material dan keluaran terverifikasi.": [
    "Server-verified workflow to close a work order below target due to material shortage after output and material reconciliation.",
    "在核实产出与物料核对证据后，按服务端正式流程执行缺料低于目标关闭工单。",
  ],
  "Muat ulang ringkasan": ["Reload summary", "重新加载汇总"],
  "Memuat ringkasan penutupan WO…": ["Loading work order short-close summary…", "正在加载工单提前关闭汇总…"],
  "Layanan penutupan WO di bawah target belum tersedia pada server ini.": [
    "Work order short-close service is not available on this server.",
    "此服务端暂未提供缺料关闭工单服务。",
  ],
  "Akses ditolak: Anda tidak memiliki izin membaca ringkasan penutupan untuk lokasi WO ini.": [
    "Access denied: you do not have permission to view the short-close summary for this work order site.",
    "访问被拒绝：您没有查看该工单所在厂区关闭汇总的权限。",
  ],
  "Respons izin atau ringkasan penutupan dari server tidak valid. Seluruh aksi pengajuan, rekonsiliasi, dan keputusan ditahan.": [
    "Invalid short-close permission or summary response from server. All request, reconciliation, and decision actions are held.",
    "服务端返回的关闭权限或汇总数据无效，已暂停所有申请、核对与审批操作。",
  ],
  "Penutupan sah (server)": ["Official closure (server)", "正式关闭（服务端）"],
  "Target asli (meter)": ["Original target (meters)", "原始目标（台）"],
  "Selesai aktual (meter)": ["Actual completed (meters)", "实际完工（台）"],
  "Tidak diproduksi (meter)": ["Not produced (meters)", "未生产数量（台）"],
  "Belum diproduksi (sisa meter)": ["Not produced (remaining meters)", "未生产（剩余台数）"],
  "Material & MR terkait": ["Linked material & MR", "关联物料与领料单"],
  "Pengaju": ["Requester", "申请人"],
  "Pengaju & waktu": ["Requester & time", "申请人与时间"],
  "Penyetuju & waktu tutup": ["Approver & closure time", "审批人与关闭时间"],
  "Alasan kekurangan": ["Shortage reason", "缺料原因"],
  "Alasan persetujuan": ["Approval reason", "批准原因"],
  "Nomor unit tersisa tetap dapat ditelusuri dan tidak dipakai ulang. Penutupan ini tidak menerbitkan unit pengganti atau mencatat scrap otomatis.": [
    "Remaining unit identities stay traceable and cannot be reused. This closure does not issue replacement units or record automatic scrap.",
    "剩余电表编号保持可追溯且不可重复使用。此关闭不会自动签发替代编号或记录报废。",
  ],
  "WO masih terbuka ({status}). Jika unit tersisa masih akan diproduksi, biarkan WO tetap terbuka dan lengkapi material melalui alur MR normal. Mengajukan permohonan tutup tidak mengubah target atau status WO.": [
    "Work order is still open ({status}). If remaining units will still be produced, leave the work order open and replenish material through the normal MR flow. Submitting a closure request does not change the work order target or status.",
    "工单仍处于打开状态（{status}）。如剩余电表仍计划生产，请保持工单打开并通过常规领料流程补料。提交关闭申请不会更改工单目标或状态。",
  ],
  "Ringkasan unit meter terverifikasi": ["Verified meter output summary", "已核实电表产出汇总"],
  "Status WO (server)": ["Work order status (server)", "工单状态（服务端）"],
  "Angka unit meter berasal dari keluaran produksi terverifikasi server dan tidak disamakan dengan selisih jumlah komponen material.": [
    "Meter counts come from server-verified production output and are never equated with component stock variance.",
    "电表数量来自服务端核实的生产产出，不与物料库存差异混为一谈。",
  ],
  "Kendala persetujuan & langkah operator": ["Approval blockers & operator steps", "审批阻碍与操作指引"],
  "Persetujuan terkunci ({count} kendala)": ["Approval locked ({count} blockers)", "审批已锁定（{count} 项阻碍）"],
  "Siap ditinjau pihak berwenang": ["Ready for authorized review", "可供授权人员审批"],
  "Kendala server: {code}": ["Server blocker: {code}", "服务端阻碍：{code}"],
  "Periksa kondisi WO dan bukti material di server, lalu muat ulang ringkasan.": [
    "Check work order status and material evidence on the server, then reload the summary.",
    "请在服务端核查工单状态和物料证据后重新加载汇总。",
  ],
  "Seluruh syarat keluaran, unit, dan pencocokan material telah terpenuhi di server.": [
    "All output, unit, and material reconciliation requirements are satisfied on the server.",
    "服务端已满足全部产出、单件状态与物料核对条件。",
  ],
  "WO tidak berada pada status aktif (Dirilis atau Dalam produksi).": [
    "Work order is not in an active status (Released or In Production).",
    "工单未处于活动状态（已下发或生产中）。",
  ],
  "Periksa status WO; penutupan di bawah target hanya berlaku pada WO yang masih aktif.": [
    "Check the work order status; short-closing only applies to active work orders.",
    "请检查工单状态；低于目标关闭仅适用于活动工单。",
  ],
  "Target meter WO sudah tercapai (tidak ada sisa unit yang belum diproduksi).": [
    "The work order meter target is already met (no remaining unproduced units).",
    "工单电表目标已完成（无剩余未生产数量）。",
  ],
  "Jalur tutup di bawah target tidak berlaku; gunakan alur penyelesaian WO normal.": [
    "Short-close does not apply; use the normal work order completion workflow.",
    "低于目标关闭不适用，请使用常规工单完工流程。",
  ],
  "Bukti pengeluaran dan/atau penerimaan material pada MR belum lengkap di server.": [
    "Material issue and/or receipt evidence for the MR is incomplete on the server.",
    "服务端领料单的发料或签收证据尚不完整。",
  ],
  "Lengkapi bukti keluar dan terima material antara Gudang dan Produksi. Data kosong tidak dianggap nol.": [
    "Complete warehouse issue and production receipt evidence. Missing data is never treated as zero.",
    "请补齐仓库发料与生产签收证据；缺失数据不会视作零。",
  ],
  "Terdapat selisih serah terima fisik (jumlah keluar melebihi jumlah diterima).": [
    "Physical handover variance exists (issued quantity exceeds received quantity).",
    "存在实物交接差异（发料数量大于签收数量）。",
  ],
  "Tuntaskan selisih serah terima fisik antara Gudang dan Produksi berdasarkan bukti resmi. Catatan administratif tidak dapat menutup kehilangan fisik.": [
    "Resolve the physical handover variance between Warehouse and Production using official evidence. Administrative notes cannot close physical loss.",
    "请由仓库与生产依据正式凭证解决实物交接差异；行政确认不能抵消实物短少。",
  ],
  "Sisa pasokan material belum memiliki penyelesaian administratif dari Gudang dan Produksi.": [
    "Remaining material supply gap does not yet have administrative resolution from both Warehouse and Production.",
    "剩余物料供料缺口尚未完成仓库与生产双方的行政确认。",
  ],
  "Catat konfirmasi penyelesaian administratif sisa pasokan dari Gudang dan Produksi (dua aktor berbeda) pada tabel material tanpa membuat mutasi stok fiktif.": [
    "Record administrative supply-gap resolution from both Warehouse and Production (two different actors) in the material table without creating fictitious stock movements.",
    "请在物料表中由仓库与生产（两位不同人员）记录剩余供料缺口的行政确认，不生成虚假库存变动。",
  ],
  "Tidak ada baris MR dengan kekurangan pasokan material yang terverifikasi.": [
    "No MR line has a verified material supply shortage.",
    "当前没有已核实的缺料领料单明细。",
  ],
  "Jika unit tersisa masih akan diproduksi, biarkan WO tetap terbuka dan gunakan alur pelengkapan material biasa.": [
    "If remaining units will still be produced, leave the work order open and use the standard material replenishment flow.",
    "如剩余电表仍将继续生产，请保持工单打开并使用常规补料流程。",
  ],
  "Masih ada unit meter yang sedang diproses atau belum selesai ditinjau.": [
    "Some meter units are still in process or awaiting review.",
    "仍有电表单件处于加工中或待核查状态。",
  ],
  "Selesaikan atau tuntaskan status seluruh unit yang sedang diproses sebelum menyetujui penutupan.": [
    "Complete or resolve all in-process units before approving closure.",
    "请先处理完成所有在制电表单件，再审批关闭。",
  ],
  "Masih ada permohonan penggantian meter yang belum diputuskan.": [
    "There is still an open meter replacement request pending decision.",
    "仍有待审批的电表替换申请。",
  ],
  "Setujui atau tolak seluruh permohonan penggantian meter aktif pada WO ini terlebih dahulu.": [
    "Approve or reject all active meter replacement requests for this work order first.",
    "请先批准或驳回本工单所有待处理的电表替换申请。",
  ],
  "Pencocokan material MR (Gudang & Produksi)": ["MR material reconciliation (Warehouse & Production)", "领料单物料核对（仓库与生产）"],
  "Nilai kosong (—) berarti bukti belum tersedia dan tidak dianggap nol. Penyelesaian administratif hanya berlaku untuk sisa pasokan (bukan selisih serah terima fisik) dan tidak membuat transaksi stok.": [
    "Blank values (—) mean evidence is not yet available and are never treated as zero. Administrative resolution only applies to supply gaps (never physical handover variance) and creates no stock transaction.",
    "空值（—）表示尚无凭证，不视作零。行政确认仅适用于供料缺口（不适用于实物交接差异），且不产生库存交易。",
  ],
  "Belum ada baris material MR yang tercatat pada WO ini.": [
    "No MR material lines are recorded for this work order yet.",
    "此工单尚无已记录的领料单物料行。",
  ],
  "Ringkasan kebutuhan, pengeluaran, penerimaan, dan penyelesaian administratif material MR": [
    "Summary of MR material requirements, issues, receipts, and administrative resolutions",
    "领料单物料需求、发料、签收及行政确认汇总",
  ],
  "No. MR": ["MR No.", "领料单号"],
  "Sisa pasokan": ["Supply gap", "供料缺口"],
  "Bukti keluar / terima": ["Issue / receipt evidence", "发料/签收凭证"],
  "Status kecocokan": ["Match status", "核对状态"],
  "Penyelesaian administratif": ["Administrative resolution", "行政确认"],
  "Cocok (lengkap)": ["Matched (complete)", "已匹配（齐全）"],
  "Bukti belum lengkap": ["Missing evidence", "凭证缺失"],
  "Konfirmasi Gudang dan Produksi harus dilakukan oleh dua aktor berbeda.": [
    "Warehouse and Production confirmations must be completed by two different actors.",
    "仓库与生产确认必须由两位不同人员完成。",
  ],
  "Catat penyelesaian Gudang": ["Record Warehouse resolution", "记录仓库确认"],
  "Catat penyelesaian Produksi": ["Record Production resolution", "记录生产确认"],
  "Terkunci (selisih fisik)": ["Locked (physical variance)", "已锁定（实物差异）"],
  "Menunggu bukti": ["Awaiting evidence", "等待凭证"],
  "Belum tercatat": ["Not recorded", "尚未记录"],
  "Permohonan menunggu keputusan": ["Request pending decision", "待审批关闭申请"],
  "Permohonan ini belum menutup WO. WO tetap terbuka sampai disetujui pihak berwenang setelah seluruh kendala terpenuhi.": [
    "This request has not closed the work order. The work order stays open until an authorized approver approves it after all blockers are resolved.",
    "此申请尚未关闭工单。在全部阻碍消除并获授权审批前，工单保持打开状态。",
  ],
  "Snapshot unit saat pengajuan": ["Unit snapshot at request", "申请时电表数量快照"],
  "Target {target} · Selesai {actual} · Sisa {remaining}": [
    "Target {target} · Completed {actual} · Remaining {remaining}",
    "目标 {target} · 完工 {actual} · 剩余 {remaining}",
  ],
  "Status izin keputusan pada permohonan ini tidak valid. Aksi ditahan.": [
    "Invalid decision permission status on this request. Actions are held.",
    "此申请的审批权限状态无效，操作已暂停。",
  ],
  "Hanya baca: Anda tidak memiliki izin memutuskan permohonan penutupan pada WO ini.": [
    "Read only: you do not have permission to decide short-close requests for this work order.",
    "只读：您没有审批此工单关闭申请的权限。",
  ],
  "Permohonan Anda sendiri — keputusan harus dilakukan oleh pihak berwenang lain.": [
    "Your own request — decision must be made by another authorized approver.",
    "您本人提交的申请——必须由其他有权限的人员审批。",
  ],
  "Setujui penutupan": ["Approve closure", "批准关闭"],
  "Tolak permohonan": ["Reject request", "驳回申请"],
  "Persetujuan terkunci hingga seluruh kendala selesai; Anda tetap dapat menolak permohonan agar WO tetap terbuka.": [
    "Approval is locked until all blockers are resolved; you can still reject the request to leave the work order open.",
    "所有阻碍解决前已锁定批准；您仍可驳回申请并保持工单打开。",
  ],
  "Permohonan terakhir ditolak — WO tetap terbuka": ["Latest request rejected — work order stays open", "最近一次申请已驳回——工单保持打开"],
  "Ditolak oleh {actor} pada {when}: {reason}": [
    "Rejected by {actor} at {when}: {reason}",
    "由 {actor} 于 {when} 驳回：{reason}",
  ],
  "Ajukan penutupan di bawah target": ["Request short-close below target", "提交低于目标关闭申请"],
  "Hanya baca: Anda tidak memiliki izin mengajukan penutupan di bawah target untuk WO ini.": [
    "Read only: you do not have permission to submit a short-close request for this work order.",
    "只读：您没有提交此工单低于目标关闭申请的权限。",
  ],
  "Belum ada baris material MR bermasalah yang dapat dipilih sebagai referensi pengajuan.": [
    "No MR material line with a shortage or constraint is available to reference.",
    "暂无可关联的缺料或受限领料单物料行。",
  ],
  "Referensi MR & material bermasalah": ["Referenced MR & constrained material", "关联领料单与受限物料"],
  "Alasan kekurangan material": ["Material shortage reason", "缺料原因"],
  "Pilih baris MR dan material dengan kekurangan atau kendala.": [
    "Select an MR and material line with a shortage or constraint.",
    "请选择存在缺料或阻碍的领料单物料行。",
  ],
  "Isi alasan penutupan di bawah target karena kekurangan material.": [
    "Enter the material shortage reason for requesting short-close.",
    "请填写因缺料申请提前关闭的原因。",
  ],
  "Server menghitung target, aktual, sisa unit, aktor, dan lokasi secara otomatis. Pengajuan boleh dibuat sebelum rekonsiliasi selesai dan tidak langsung menutup WO.": [
    "The server calculates target, actual, remaining units, actor, and site automatically. Requests can be submitted before reconciliation completes and do not close the work order immediately.",
    "目标数、实际完工数、剩余数、操作人与厂区均由服务端自动核定。可在核对完成前提交申请，提交不会立即关闭工单。",
  ],
  "Draf alasan dan pilihan material Anda tetap dipertahankan. Muat ulang ringkasan lalu tinjau ulang sebelum mengirim.": [
    "Your draft reason and selected material are preserved. Reload the summary and review before submitting again.",
    "您的原因草稿与物料选择已保留。请重新加载汇总并核对后再提交。",
  ],
  "Hasil pengajuan belum diketahui karena balasan server terputus. Baca ulang status server sebelum mengirim ulang.": [
    "Request outcome is unknown because the server response was interrupted. Read back server status before retrying.",
    "由于服务端响应中断，申请结果未知。请在重试前重新读取服务端状态。",
  ],
  "Hasil baca ulang server: belum ada permohonan Menunggu keputusan dan versi ringkasan belum berubah. Anda dapat mengirim ulang permohonan yang sama dengan kunci asli.": [
    "Server readback: no pending request exists and the summary version is unchanged. You can resend the exact same request with the original key.",
    "服务端回读结果：尚无待审批申请且汇总版本未变。您可以使用原始幂等键重新发送相同申请。",
  ],
  "Baca ulang status server": ["Read back server status", "回读服务端状态"],
  "Kirim ulang permohonan yang sama": ["Resend identical request", "重发相同申请"],
  "Tinjau draf pada ringkasan terbaru": ["Review draft against latest summary", "按最新汇总核对草稿"],
  "Riwayat permohonan penutupan ({count})": ["Short-close request history ({count})", "工单关闭申请历史（{count}）"],
  "Belum ada permohonan penutupan di bawah target pada WO ini.": [
    "No short-close requests have been submitted for this work order yet.",
    "此工单尚无低于目标关闭申请记录。",
  ],
  "Daftar riwayat permohonan, penolakan, dan persetujuan penutupan WO": [
    "History of work order short-close requests, rejections, and approvals",
    "工单关闭申请、驳回与批准历史列表",
  ],
  "Target / Selesai / Sisa": ["Target / Completed / Remaining", "目标 / 完工 / 剩余"],
  "Keputusan & alasan": ["Decision & reason", "审批结果与原因"],
  "Pemutus & waktu": ["Decider & time", "审批人与时间"],
  "Disetujui (Penutupan sah)": ["Approved (Official closure)", "已批准（正式关闭）"],
  "Ditolak (WO tetap terbuka)": ["Rejected (WO stays open)", "已驳回（工单仍打开）"],
  "Konfirmasi penyelesaian administratif (Gudang)": ["Confirm administrative resolution (Warehouse)", "确认行政结案（仓库）"],
  "Konfirmasi penyelesaian administratif (Produksi)": ["Confirm administrative resolution (Production)", "确认行政结案（生产）"],
  "Catatan ini hanya menyelesaikan sisa pasokan secara administratif pada bukti yang sama dan tidak membuat transaksi penerimaan, retur, atau koreksi stok.": [
    "This record only resolves the remaining supply gap administratively against the same evidence and creates no receipt, return, or stock adjustment transaction.",
    "此记录仅基于同一凭证对剩余供料缺口作行政结案，不会生成签收、退库或库存调整单据。",
  ],
  "Diminta / Keluar / Terima": ["Requested / Issued / Received", "申请 / 发料 / 签收"],
  "Alasan penyelesaian administratif": ["Administrative resolution reason", "行政确认原因"],
  "Isi alasan penyelesaian administratif sisa pasokan.": [
    "Enter a reason for the administrative supply-gap resolution.",
    "请填写剩余供料缺口行政确认原因。",
  ],
  "Draf alasan Anda tetap dipertahankan. Muat ulang ringkasan sebelum konfirmasi ulang.": [
    "Your draft reason is preserved. Reload the summary before confirming again.",
    "您的原因草稿已保留。请先重新加载汇总后再确认。",
  ],
  "Hasil penyimpanan belum diketahui karena balasan server terputus. Baca ulang status server sebelum mengirim ulang.": [
    "Save outcome is unknown because the server response was interrupted. Read back server status before retrying.",
    "由于服务端响应中断，保存结果未知。请在重试前重新读取服务端状态。",
  ],
  "Hasil baca ulang server: penyelesaian sisi ini belum tercatat dan versi ringkasan masih sama. Anda dapat mengirim ulang dengan kunci asli.": [
    "Server readback: this side's resolution is not recorded yet and the summary version is unchanged. You can resend with the original key.",
    "服务端回读结果：本侧行政确认尚未记录且汇总版本未变。可使用原始幂等键重发。",
  ],
  "Kirim ulang permintaan yang sama": ["Resend identical submission", "重发相同提交"],
  "Simpan penyelesaian administratif": ["Save administrative resolution", "保存行政确认"],
  "Setujui penutupan WO di bawah target": ["Approve work order short-close", "批准低于目标关闭工单"],
  "Tolak permohonan penutupan WO": ["Reject work order short-close request", "驳回工单关闭申请"],
  "Persetujuan menutup WO secara atomik di server. Status penutupan sah baru ditampilkan setelah baca ulang server mengonfirmasi WO Ditutup.": [
    "Approval closes the work order atomically on the server. Official closure is only shown after server readback confirms the work order is Closed.",
    "批准将在服务端原子化关闭工单。仅当服务端回读确认工单已关闭后，界面才显示为正式关闭。",
  ],
  "Penolakan menyimpan alasan keputusan dan membiarkan WO tetap terbuka.": [
    "Rejection records your reason and leaves the work order open.",
    "驳回将保存审批原因，并保持工单打开。",
  ],
  "Target / Selesai / Sisa (meter)": ["Target / Completed / Remaining (meters)", "目标 / 完工 / 剩余（台）"],
  "Isi alasan keputusan sebelum konfirmasi.": [
    "Enter a decision reason before confirming.",
    "请在确认前填写审批原因。",
  ],
  "Draf alasan keputusan Anda tetap dipertahankan.": [
    "Your decision reason draft is preserved.",
    "您的审批原因草稿已保留。",
  ],
  "Ubah ke Tolak permohonan": ["Switch to Reject request", "切换为驳回申请"],
  "Hasil keputusan belum diketahui karena balasan server terputus. Baca ulang status server sebelum mengirim ulang.": [
    "Decision outcome is unknown because the server response was interrupted. Read back server status before retrying.",
    "由于服务端响应中断，审批结果未知。请在重试前重新读取服务端状态。",
  ],
  "Keputusan dikirim, menunggu verifikasi baca ulang server untuk memastikan WO benar-benar Ditutup.": [
    "Decision sent, awaiting server readback verification to confirm the work order is officially Closed.",
    "审批已提交，正在等待服务端回读确认工单已正式关闭。",
  ],
  "Hasil baca ulang server: permohonan masih Menunggu keputusan (v{version}) dan ringkasan belum berubah. Anda dapat membaca ulang lagi atau mengirim ulang keputusan yang sama dengan kunci asli.": [
    "Server readback: request is still Pending (v{version}) and summary is unchanged. You can read back again or resend the identical decision with the original key.",
    "服务端回读结果：申请仍为待审批（v{version}）且汇总未变。您可以再次回读或使用原始幂等键重发相同审批。",
  ],
  "Konfirmasi setujui penutupan": ["Confirm approve closure", "确认批准关闭"],
  "Konfirmasi tolak permohonan": ["Confirm reject request", "确认驳回申请"],
  "Penyelesaian administratif sisi {side} untuk {material} tercatat. Tidak ada transaksi stok fiktif dibuat.": [
    "Administrative {side} resolution for {material} recorded. No fictitious stock transaction was created.",
    "已记录 {material} 的{side}行政确认，未生成虚假库存交易。",
  ],
  "Catatan terkirim, namun baca ulang ringkasan gagal. Baca ulang status server untuk memastikan.": [
    "Record sent, but summary readback failed. Read back server status to confirm.",
    "记录已发送，但回读汇总失败。请回读服务端状态以确认。",
  ],
  "Baca ulang ringkasan belum berhasil. Coba baca ulang lagi.": [
    "Summary readback did not succeed. Try reading back again.",
    "回读汇总失败，请重试回读。",
  ],
  "Terkonfirmasi pada server: penyelesaian administratif sudah tercatat. Tidak ada kirim ulang.": [
    "Confirmed on server: administrative resolution is already recorded. No resend performed.",
    "服务端已确认：行政确认已记录，无需重复发送。",
  ],
  "Terkonfirmasi pada server: penyelesaian administratif {material} sudah tercatat.": [
    "Confirmed on server: administrative resolution for {material} is recorded.",
    "服务端已确认：{material} 的行政确认已记录。",
  ],
  "Ringkasan WO atau bukti material berubah di server. Draf Anda dipertahankan; tinjau ringkasan terbaru sebelum mengirim.": [
    "Work order summary or material evidence changed on the server. Your draft is preserved; review the latest summary before submitting.",
    "服务端工单汇总或物料证据已变更。您的草稿已保留，请核对最新汇总后再提交。",
  ],
  "Ringkasan dimuat ulang. Draf alasan Anda tetap dipertahankan untuk ditinjau ulang.": [
    "Summary reloaded. Your reason draft is preserved for review.",
    "汇总已重新加载，您的原因草稿已保留供复核。",
  ],
  "Permohonan penutupan tercatat (Menunggu keputusan). WO masih terbuka dan target tidak berubah.": [
    "Short-close request recorded (Pending decision). Work order remains open and target is unchanged.",
    "已记录关闭申请（待审批）。工单仍保持打开，目标数未改变。",
  ],
  "Permohonan dikirim, namun baca ulang ringkasan gagal. Baca ulang status server sebelum mengirim ulang.": [
    "Request sent, but summary readback failed. Read back server status before retrying.",
    "申请已发送，但回读汇总失败。请在重试前回读服务端状态。",
  ],
  "Terkonfirmasi pada server: permohonan penutupan tercatat (Menunggu keputusan). WO masih terbuka.": [
    "Confirmed on server: short-close request is recorded (Pending decision). Work order remains open.",
    "服务端已确认：关闭申请已记录（待审批），工单仍保持打开。",
  ],
  "Ringkasan WO berubah di server. Draf pengajuan Anda tetap dipertahankan; tinjau angka dan kendala terbaru sebelum mengirim.": [
    "Work order summary changed on the server. Your request draft is preserved; review the latest figures and blockers before submitting.",
    "服务端工单汇总已变更。您的申请草稿已保留，请核对最新数量与阻碍后再提交。",
  ],
  "Ringkasan dimuat ulang. Draf alasan dan pilihan MR Anda tetap dipertahankan.": [
    "Summary reloaded. Your reason draft and MR selection are preserved.",
    "汇总已重新加载，您的原因草稿与领料单选择已保留。",
  ],
  "Baca ulang ringkasan dari server gagal. Ulangi baca ulang sebelum mengambil tindakan lain.": [
    "Server summary readback failed. Retry readback before taking further action.",
    "服务端汇总回读失败，请再次回读后再操作。",
  ],
  "Hasil penolakan belum terkonfirmasi karena baca ulang gagal.": [
    "Rejection outcome is not yet confirmed because readback failed.",
    "由于回读失败，驳回结果尚未确认。",
  ],
  "Penutupan WO sah terkonfirmasi pada server: target {target}, selesai {actual}, tidak diproduksi {remaining}.": [
    "Official work order closure confirmed on server: target {target}, completed {actual}, not produced {remaining}.",
    "服务端已确认工单正式关闭：目标 {target}、完工 {actual}、未生产 {remaining}。",
  ],
  "Penutupan WO sah tercatat: target {target}, selesai {actual}, tidak diproduksi {remaining}.": [
    "Official work order closure recorded: target {target}, completed {actual}, not produced {remaining}.",
    "已记录工单正式关闭：目标 {target}、完工 {actual}、未生产 {remaining}。",
  ],
  "Terkonfirmasi pada server: permohonan ditolak dan WO tetap terbuka.": [
    "Confirmed on server: request rejected and work order remains open.",
    "服务端已确认：申请已驳回，工单仍保持打开。",
  ],
  "Permohonan penutupan ditolak. WO tetap terbuka.": [
    "Short-close request rejected. Work order remains open.",
    "关闭申请已驳回，工单仍保持打开。",
  ],
  "Status WO belum terkonfirmasi Ditutup pada baca ulang server. Baca ulang lagi atau periksa status WO.": [
    "Work order status is not yet confirmed Closed on server readback. Read back again or inspect the work order status.",
    "服务端回读尚未确认工单已关闭，请再次回读或核查工单状态。",
  ],
  "Status permohonan, ringkasan WO, atau kendala berubah di server. Draf alasan Anda dipertahankan; muat ulang dan tinjau sebelum memutuskan.": [
    "Request status, work order summary, or blockers changed on the server. Your reason draft is preserved; reload and review before deciding.",
    "服务端申请状态、工单汇总或阻碍已变更。您的原因草稿已保留，请重新加载并核对后再审批。",
  ],
  "Persetujuan terkunci karena masih terdapat kendala aktif pada ringkasan WO.": [
    "Approval is locked because active blockers remain on the work order summary.",
    "由于工单汇总仍存在未解决阻碍，批准已锁定。",
  ],
  "Ringkasan dimuat ulang. Draf alasan keputusan Anda tetap dipertahankan.": [
    "Summary reloaded. Your decision reason draft is preserved.",
    "汇总已重新加载，您的审批原因草稿已保留。",
  ],
  "WO tidak sedang aktif (Dirilis atau Dalam produksi). Muat ulang ringkasan sebelum melanjutkan.": [
    "Work order is not active (Released or In Production). Reload summary before continuing.",
    "工单未处于活动状态（已下发或生产中），请重新加载汇总后再继续。",
  ],
  "Ringkasan WO atau bukti material berubah di server. Muat ulang ringkasan lalu tinjau ulang sebelum mengirim.": [
    "Work order summary or material evidence changed on the server. Reload the summary and review before submitting.",
    "服务端工单汇总或物料证据已变更。请重新加载汇总并复核后再提交。",
  ],
  "Bukti material atau keluaran aktual berubah sejak permohonan dibuat. Tolak permohonan lama dan buat permohonan baru atas fakta terkini.": [
    "Material evidence or actual output changed since the request was created. Reject the stale request and create a new request against current facts.",
    "自申请提交以来物料证据或实际产出已变更。请驳回旧申请并基于最新事实重新提交申请。",
  ],
  "Penutupan di bawah target masih tertahan kendala di server. Muat ulang ringkasan untuk melihat kendala terkini.": [
    "Short-close is still blocked on the server. Reload the summary to see current blockers.",
    "服务端仍存在阻碍，无法关闭。请重新加载汇总查看最新阻碍。",
  ],
  "Sudah ada permohonan penutupan yang menunggu keputusan pada WO ini. Muat ulang ringkasan.": [
    "A pending short-close request already exists for this work order. Reload the summary.",
    "该工单已有待审批的关闭申请，请重新加载汇总。",
  ],
  "Versi permohonan berubah di server. Muat ulang ringkasan sebelum mencoba lagi.": [
    "Request version changed on the server. Reload the summary before trying again.",
    "服务端申请版本已变更，请重新加载汇总后再试。",
  ],
  "Periksa referensi MR, alasan, versi, dan pilihan keputusan penutupan WO.": [
    "Check the MR reference, reason, version, and work order short-close decision.",
    "请检查领料单引用、原因、版本及工单关闭审批选项。",
  ],
  "WO sudah ditutup di bawah target dan tidak menerima perubahan produksi lagi.": [
    "Work order is already short-closed and no longer accepts production changes.",
    "工单已提前关闭，不再接受新的生产变更。",
  ],
  "Catatan lokal simulator": ["Simulator local note", "模拟器本地记录"],
  "Mode simulator: catatan lokal browser tidak menutup WO secara resmi di server. Gunakan detail WO Planning untuk alur penutupan resmi.": [
    "Simulator mode: browser local notes do not officially close a work order on the server. Use Planning WO detail for the official closure workflow.",
    "模拟器模式：浏览器本地记录不会在服务端正式关闭工单。请前往计划工单详情使用正式关闭流程。",
  ],
  "Catatan simulasi tersimpan di browser — bukan penutupan resmi server.": [
    "Simulator note saved in this browser — not an official server closure.",
    "模拟记录已保存在本浏览器——并非服务端正式关闭。",
  ],
  "Catatan simulasi tersedia selama halaman ini terbuka — bukan penutupan resmi server.": [
    "Simulator note is available while this page stays open — not an official server closure.",
    "模拟记录仅在当前页面打开期间有效——并非服务端正式关闭。",
  ],
  "Simpan catatan lokal simulator": ["Save simulator local note", "保存模拟器本地记录"],
  "Baca ulang ringkasan belum berhasil. Ulangi baca ulang untuk memverifikasi tanda terima Anda.": [
    "Summary readback did not succeed. Retry readback to verify your server receipt.",
    "回读汇总失败，请重试回读以核实您的服务端回执。",
  ],
  "Penyelesaian administratif sisi {side} untuk {material} terkonfirmasi pada server (aktor {actor}, {when}). Tidak ada transaksi stok fiktif dibuat.": [
    "Administrative {side} resolution for {material} confirmed on server (actor {actor}, {when}). No fictitious stock transaction was created.",
    "服务端已确认 {material} 的{side}行政确认（操作人 {actor}，{when}），未生成虚假库存交易。",
  ],
  "Tanda terima pengesahan material dari server tidak cocok atau tidak lengkap. Baca ulang status server tanpa menganggap berhasil.": [
    "Server material attestation receipt is missing or mismatched. Read back server status without assuming success.",
    "服务端物料确认回执缺失或不匹配，请在未视为成功的前提下回读服务端状态。",
  ],
  "Baris MR asal ({mr} · {material}) berubah atau tidak lagi berstatus sisa pasokan yang dapat disahkan. Draf alasan Anda dipertahankan, tetapi penyimpanan ditahan.": [
    "The original MR line ({mr} · {material}) changed or is no longer eligible for supply-gap attestation. Your draft reason is preserved, and saving is blocked.",
    "原领料单行（{mr} · {material}）已变更或不再具备供料缺口确认条件。您的原因草稿已保留，已暂停保存。",
  ],
  "Sisi ini sudah memiliki catatan di server oleh {actor} ({when}). Draf alasan Anda dipertahankan dan penyimpanan ditahan.": [
    "This side already has a server record by {actor} ({when}). Your draft reason is preserved and saving is blocked.",
    "服务端本侧已有 {actor}（{when}）的记录。您的原因草稿已保留并已暂停保存。",
  ],
  "Baca ulang ringkasan belum berhasil. Ulangi baca ulang untuk memverifikasi tanda terima pengajuan Anda.": [
    "Summary readback did not succeed. Retry readback to verify your request receipt.",
    "回读汇总失败，请重试回读以核实您的申请回执。",
  ],
  "Permohonan penutupan ({id}) terkonfirmasi pada server (Menunggu keputusan). WO masih terbuka dan target tidak berubah.": [
    "Short-close request ({id}) confirmed on server (Pending decision). Work order remains open and target is unchanged.",
    "服务端已确认关闭申请（{id}，待审批）。工单仍保持打开，目标数未改变。",
  ],
  "Ringkasan WO berubah di server. Draf pengajuan Anda tetap dipertahankan; tinjau angka, referensi MR, dan kendala terbaru sebelum mengirim.": [
    "Work order summary changed on the server. Your request draft is preserved; review the latest figures, MR reference, and blockers before submitting.",
    "服务端工单汇总已变更。您的申请草稿已保留，请核对最新数量、领料单引用与阻碍后再提交。",
  ],
  "Tanda terima pengajuan dari server tidak cocok atau tidak lengkap. Baca ulang status server tanpa menganggap berhasil.": [
    "Server request receipt is missing or mismatched. Read back server status without assuming success.",
    "服务端申请回执缺失或不匹配，请在未视为成功的前提下回读服务端状态。",
  ],
  "Referensi MR asal sudah tidak berlaku. Pilih referensi MR & material baru secara eksplisit.": [
    "The original MR reference is no longer valid. Explicitly select a new MR & material reference.",
    "原领料单引用已失效，请明确选择新的领料单与物料引用。",
  ],
  "Ringkasan dimuat ulang. Draf alasan dan pilihan MR ({mr} · {material}) masih layak dan dipertahankan.": [
    "Summary reloaded. Your reason draft and MR selection ({mr} · {material}) remain eligible and are preserved.",
    "汇总已重新加载，您的原因草稿和领料单选择（{mr} · {material}）仍有效并已保留。",
  ],
  "Ringkasan dimuat ulang. Referensi MR asal ({mr} · {material}) berubah atau tidak lagi layak. Draf alasan disimpan; pilih referensi MR baru secara eksplisit sebelum mengajukan.": [
    "Summary reloaded. The original MR reference ({mr} · {material}) changed or is no longer eligible. Your reason draft is saved; explicitly select a new MR reference before submitting.",
    "汇总已重新加载。原领料单引用（{mr} · {material}）已变更或不再有效。您的原因草稿已保存，请明确选择新的领料单引用后再提交。",
  ],
  "Ringkasan dimuat ulang. Draf alasan Anda tetap dipertahankan; periksa pilihan MR sebelum mengirim.": [
    "Summary reloaded. Your reason draft is preserved; verify the MR selection before submitting.",
    "汇总已重新加载，您的原因草稿已保留，请在提交前核对领料单选择。",
  ],
  "Fakta terbaru WO: WO sudah ditutup sah oleh {actor} ({when}). Pengiriman keputusan Anda sendiri tidak terkonfirmasi; draf alasan Anda dipertahankan tanpa kirim ulang otomatis.": [
    "Latest work order state: the work order was officially closed by {actor} ({when}). Your own decision submission was not confirmed; your reason draft is preserved without automatic retry.",
    "工单最新事实：工单已由 {actor}（{when}）正式关闭。您本人的审批提交未获确认；您的原因草稿已保留且不会自动重发。",
  ],
  "Fakta terbaru WO: permohonan ditolak oleh {actor} ({when}) sehingga WO tetap terbuka. Keputusan Anda sendiri belum terkonfirmasi; draf alasan Anda dipertahankan tanpa kirim ulang otomatis.": [
    "Latest work order state: the request was rejected by {actor} ({when}) so the work order stays open. Your own decision submission was not confirmed; your reason draft is preserved without automatic retry.",
    "工单最新事实：申请已由 {actor}（{when}）驳回，工单仍打开。您本人的审批提交未获确认；您的原因草稿已保留且不会自动重发。",
  ],
  "Pengajuan ({id}) dikirim, menunggu verifikasi baca ulang ringkasan server sebelum dinyatakan selesai.": [
    "Request ({id}) sent, awaiting server summary readback verification before marking complete.",
    "申请（{id}）已发送，正在等待服务端汇总回读验证。",
  ],
  "Pengiriman Anda ({id}) belum ditemukan cocok pada baca ulang ringkasan server. Jangan anggap catatan lain sebagai hasil pengiriman Anda.": [
    "Your submission ({id}) was not matched in the server summary readback. Do not treat another record as your submission result.",
    "在服务端汇总回读中未匹配到您的提交（{id}），请勿将其他记录视为您的提交结果。",
  ],
  "Fakta terbaru WO di server: permohonan {id} oleh {actor} ({when}) — {reason}": [
    "Latest work order state on server: request {id} by {actor} ({when}) — {reason}",
    "服务端工单最新事实：申请 {id}，申请人 {actor}（{when}）— {reason}",
  ],
  "Pengiriman Anda sendiri belum terkonfirmasi (balasan tidak diterima). Permohonan Menunggu keputusan yang tercatat pada WO saat ini dibuat oleh aktor lain ({actor}), bukan bukti bahwa pengiriman Anda tersimpan.": [
    "Your own submission is not confirmed (no response received). The current Pending request on this work order was created by another actor ({actor}), not proof that your submission was saved.",
    "您本人的提交尚未确认（未收到响应）。当前工单上的待审批申请由其他人员（{actor}）创建，并非您提交已保存的证明。",
  ],
  "Draf alasan Anda tetap dipertahankan di bawah dalam konteks WO dan aktor asal, tanpa kirim ulang otomatis.": [
    "Your draft reason is preserved below within the original work order and actor context, with no automatic resend.",
    "您的原因草稿已在原工单与原操作人上下文中保留在下方，不会自动重发。",
  ],
  "Pengiriman Anda sendiri belum terkonfirmasi karena balasan POST sebelumnya tidak diterima. Riwayat WO memang memuat permohonan Menunggu keputusan atas aktor Anda ({actor}), tetapi tanpa tanda terima server catatan itu belum terbukti berasal dari percobaan ini.": [
    "Your own submission is not confirmed because the previous POST response was not received. The work order history shows a Pending request under your actor ({actor}), but without a server receipt it is not proven to come from this attempt.",
    "由于先前的 POST 响应未收到，您本人的提交尚未确认。工单历史中确有您名下（{actor}）的待审批申请，但缺少服务端回执，无法证明来自本次尝试。",
  ],
  "Draf alasan Anda tetap dipertahankan tanpa kirim ulang otomatis. Anda dapat memverifikasi percobaan ini secara eksplisit memakai kunci permintaan asli (idempoten).": [
    "Your draft reason is preserved without automatic resend. You can explicitly verify this attempt using the original idempotent request key.",
    "您的原因草稿已保留且不会自动重发。您可使用原始幂等请求键显式核验本次尝试。",
  ],
  "Draf alasan Anda yang dipertahankan": ["Your preserved reason draft", "已保留的您的原因草稿"],
  "Referensi MR percobaan Anda": ["MR reference from your attempt", "您尝试提交的领料单引用"],
  "Verifikasi dengan kunci permintaan asli": ["Verify with original request key", "使用原始请求键核验"],
  "Tutup status percobaan": ["Dismiss attempt status", "关闭本次尝试状态"],
  "Status pengiriman pengajuan Anda": ["Your request submission status", "您的申请提交状态"],
  "Referensi MR asal ({mr} · {material}) kini berstatus cocok dan tidak lagi layak untuk pengajuan kekurangan material.": [
    "The original MR reference ({mr} · {material}) is now matched and no longer eligible for a material-shortage request.",
    "原领料单引用（{mr} · {material}）现已匹配，不再适用于缺料关闭申请。",
  ],
  "Referensi MR asal ({mr} · {material}) tidak lagi tersedia pada ringkasan WO terbaru.": [
    "The original MR reference ({mr} · {material}) is no longer available in the latest work order summary.",
    "原领料单引用（{mr} · {material}）在最新工单汇总中已不可用。",
  ],
  "Draf alasan Anda tetap disimpan, tetapi pengajuan diblokir sampai Anda memilih referensi MR & material baru secara eksplisit.": [
    "Your draft reason is saved, but submission is blocked until you explicitly choose a new MR & material reference.",
    "您的原因草稿已保存，但在您明确选择新的领料单与物料引用前无法提交。",
  ],
  "Pilih referensi MR & material secara eksplisit…": ["Explicitly select an MR & material reference…", "请明确选择领料单与物料引用…"],
  "Draf alasan Anda tetap dipertahankan. Muat ulang ringkasan lalu periksa kembali referensi MR sebelum mengirim.": [
    "Your draft reason is preserved. Reload the summary and re-check the MR reference before submitting.",
    "您的原因草稿已保留。请重新加载汇总并再次核对领料单引用后再提交。",
  ],
  "Pengesahan sisi {side} dikirim, menunggu verifikasi baca ulang ringkasan server.": [
    "{side} attestation sent, awaiting server summary readback verification.",
    "{side}确认已发送，正在等待服务端汇总回读验证。",
  ],
  "Tanda terima pengesahan Anda (aktor {actor}, {when}) tidak cocok dengan catatan baca ulang server. Jangan anggap catatan lain sebagai hasil pengiriman Anda.": [
    "Your attestation receipt (actor {actor}, {when}) does not match the server readback record. Do not treat another record as your submission result.",
    "您的确认回执（操作人 {actor}，{when}）与服务端回读记录不符，请勿将其他记录视为您的提交结果。",
  ],
  "Fakta terbaru WO di server: tercatat oleh {actor} ({when}) — {reason}": [
    "Latest work order state on server: recorded by {actor} ({when}) — {reason}",
    "服务端工单最新事实：由 {actor}（{when}）记录 — {reason}",
  ],
  "Pengiriman Anda sendiri belum terkonfirmasi (balasan tidak diterima). Pengesahan sisi {side} di server tercatat oleh aktor lain ({actor}), bukan bukti bahwa percobaan Anda tersimpan.": [
    "Your own submission is not confirmed (no response received). The {side} attestation on the server was recorded by another actor ({actor}), not proof that your attempt was saved.",
    "您本人的提交尚未确认（未收到响应）。服务端{side}确认由其他人员（{actor}）记录，并非您本次尝试已保存的证明。",
  ],
  "Draf alasan Anda tetap dipertahankan dalam konteks WO dan aktor asal, tanpa kirim ulang otomatis.": [
    "Your draft reason is preserved within the original work order and actor context, with no automatic resend.",
    "您的原因草稿已在原工单与原操作人上下文中保留，不会自动重发。",
  ],
  "Pengiriman Anda sendiri belum terkonfirmasi karena balasan POST sebelumnya tidak diterima. Pengesahan sisi {side} atas aktor Anda ({actor}) tampak di server, tetapi tanpa tanda terima server belum terbukti berasal dari percobaan ini.": [
    "Your own submission is not confirmed because the previous POST response was not received. A {side} attestation under your actor ({actor}) appears on the server, but without a server receipt it is not proven to come from this attempt.",
    "由于先前的 POST 响应未收到，您本人的提交尚未确认。服务端虽显示您名下（{actor}）的{side}确认，但缺少服务端回执，无法证明来自本次尝试。",
  ],
  "Alasan tercatat di server: {reason}": ["Reason recorded on server: {reason}", "服务端记录原因：{reason}"],
  "Konteks WO telah berpindah. Kirim ulang dibatalkan tanpa mengirim POST.": [
    "Work order context has changed. Resend cancelled without sending a POST.",
    "工单上下文已切换，已取消重发且未发送 POST 请求。",
  ],
  "Identitas sesi aktif belum terkonfirmasi atau berbeda dari aktor asal. Kirim ulang dibatalkan tanpa mengirim POST.": [
    "Active session identity is unconfirmed or differs from the originating actor. Resend cancelled without sending a POST.",
    "当前活动会话身份尚未确认或与原操作人不一致，已取消重发且未发送 POST 请求。",
  ],
  "Sesi aktif tidak mengembalikan identitas aktor yang sah. Kirim ulang dibatalkan tanpa mengirim POST.": [
    "Active session did not return a valid actor identity. Resend cancelled without sending a POST.",
    "活动会话未返回有效的操作人身份，已取消重发且未发送 POST 请求。",
  ],
  "Akun sesi aktif telah berubah. Draf akun lama dibersihkan dan kirim ulang dibatalkan tanpa mengirim POST.": [
    "The active session account has changed. Previous account drafts were cleared and resend was cancelled without sending a POST.",
    "当前活动会话账号已切换，已清除旧账号草稿并取消重发（未发送 POST 请求）。",
  ],
  "Gagal memverifikasi sesi aktif sebelum mengirim ulang. Aksi dibatalkan tanpa mengirim POST.": [
    "Failed to verify the active session before resending. Action cancelled without sending a POST.",
    "重发前校验活动会话失败，操作已取消且未发送 POST 请求。",
  ],
  "Identitas sesi aktif belum terkonfirmasi. Muat ulang sesi sebelum mengirim.": [
    "Active session identity is not yet confirmed. Reload the session before submitting.",
    "当前活动会话身份尚未确认，请先重新加载会话再提交。",
  ],
  "Izin penyelesaian administratif atau konteks WO tidak lagi terpenuhi. Kirim ulang dibatalkan tanpa mengirim POST.": [
    "Administrative resolution permission or work order context is no longer valid. Resend cancelled without sending a POST.",
    "行政确认权限或工单上下文已不再满足，已取消重发且未发送 POST 请求。",
  ],
  "Status WO atau versi ringkasan berubah. Muat ulang ringkasan sebelum mengirim.": [
    "Work order status or summary version changed. Reload the summary before submitting.",
    "工单状态或汇总版本已变更，请先重新加载汇总再提交。",
  ],
  "Izin pengajuan atau konteks WO tidak lagi terpenuhi. Kirim ulang dibatalkan tanpa mengirim POST.": [
    "Request submission permission or work order context is no longer valid. Resend cancelled without sending a POST.",
    "关闭申请权限或工单上下文已不再满足，已取消重发且未发送 POST 请求。",
  ],
  "Konteks WO tidak lagi cocok. Kirim ulang dibatalkan tanpa mengirim POST.": [
    "Work order context no longer matches. Resend cancelled without sending a POST.",
    "工单上下文不再匹配，已取消重发且未发送 POST 请求。",
  ],
  "Izin keputusan, versi permohonan, atau kendala WO berubah. Kirim ulang dibatalkan tanpa mengirim POST.": [
    "Decision permission, request version, or work order blockers changed. Resend cancelled without sending a POST.",
    "审批权限、申请版本或工单阻碍已变更，已取消重发且未发送 POST 请求。",
  ],
  "Izin keputusan pada lokasi WO ini tidak terkonfirmasi pada sesi aktif. Kirim ulang dibatalkan tanpa mengirim POST.": [
    "Decision permission for this work order site is not confirmed on the active session. Resend cancelled without sending a POST.",
    "当前活动会话未确认此工单所在厂区的审批权限，已取消重发且未发送 POST 请求。",
  ],
  "Anda tidak memiliki izin memutuskan permohonan ini pada konteks sesi aktif.": [
    "You do not have permission to decide this request under the active session context.",
    "您在当前活动会话下没有审批此申请的权限。",
  ],
  "Hasil keputusan belum terkonfirmasi karena baca ulang gagal.": [
    "Decision outcome is not yet confirmed because readback failed.",
    "由于回读失败，审批结果尚未确认。",
  ],
  "Baca ulang ringkasan dari server gagal. Ulangi baca ulang untuk melihat fakta WO terbaru.": [
    "Server summary readback failed. Retry readback to inspect the latest work order facts.",
    "服务端汇总回读失败，请重试回读以查看最新工单事实。",
  ],
  "Tanda terima POST dari server tidak cocok dengan target WO, ID permohonan, aktor, aksi, alasan, versi, atau waktu keputusan percobaan Anda.": [
    "The server POST receipt does not match your attempt's work order, request ID, actor, action, reason, version, or decision timestamp.",
    "服务端 POST 回执与本次提交的工单、申请编号、操作人、审批动作、原因、版本或审批时间不匹配。",
  ],
  "Baca ulang ringkasan server tidak cocok dengan tanda terima keputusan (status WO, status permohonan, aktor, alasan, versi, atau waktu keputusan berbeda).": [
    "Server summary readback does not match the decision receipt (work order status, request status, actor, reason, version, or decision timestamp differs).",
    "服务端汇总回读与审批回执不一致（工单状态、申请状态、操作人、原因、版本或审批时间不同）。",
  ],
  "Tanda terima keputusan dari server tidak lengkap atau tidak valid. Baca ulang status server tanpa menganggap berhasil.": [
    "Server decision receipt is incomplete or invalid. Read back server status without assuming success.",
    "服务端审批回执不完整或无效，请回读服务端状态，切勿视作成功。",
  ],
  "Draf alasan Anda tetap dipertahankan tanpa kirim ulang otomatis. Jika Anda ingin memeriksa apakah catatan server berasal dari percobaan ini, tombol di bawah mengirim ulang POST dengan kunci permintaan dan isi asli; jika perintah sebelumnya belum tersimpan di server, aksi ini dapat menjalankannya.": [
    "Your draft reason is preserved with no automatic resend. If you want to check whether the server record came from this attempt, the button below resends POST with the original request key and payload; if the previous command was not yet saved on the server, this action may execute it.",
    "您的原因草稿已保留且不会自动重发。如需核查服务端记录是否来自本次提交，下方按钮将使用原始请求键和内容重新发送 POST；若先前指令尚未在服务端保存，此操作可能会执行该指令。",
  ],
  "Hasil baca ulang server: belum ada permohonan Menunggu keputusan dan versi ringkasan belum berubah. Tombol kirim ulang di bawah mengirim ulang POST dengan kunci permintaan dan isi asli dan akan menjalankan pengajuan jika belum tersimpan.": [
    "Server readback: no Pending request exists and the summary version has not changed. The resend button below sends POST with the original request key and payload and will submit the request if not yet saved.",
    "服务端回读结果：尚无待审批申请且汇总版本未变更。下方重发按钮将使用原始请求键和内容重新发送 POST，如尚未保存则会提交申请。",
  ],
  "Hasil baca ulang server: penyelesaian sisi ini belum tercatat dan versi ringkasan masih sama. Tombol kirim ulang di bawah mengirim ulang POST dengan kunci permintaan dan isi asli dan akan menyimpan pengesahan jika belum tercatat.": [
    "Server readback: this side's resolution is not yet recorded and the summary version is unchanged. The resend button below sends POST with the original request key and payload and will record the resolution if not yet saved.",
    "服务端回读结果：该侧行政确认尚未记录且汇总版本未变更。下方重发按钮将使用原始请求键和内容重新发送 POST，如尚未记录则会保存确认。",
  ],
  "Hasil baca ulang server: permohonan masih Menunggu keputusan (v{version}) dan ringkasan belum berubah. Tombol kirim ulang di bawah mengirim ulang POST dengan kunci permintaan dan isi asli dan akan menjalankan keputusan jika belum tersimpan.": [
    "Server readback: request is still Pending (v{version}) and the summary is unchanged. The resend button below sends POST with the original request key and payload and will execute the decision if not yet saved.",
    "服务端回读结果：申请仍为待审批（v{version}）且汇总未变更。下方重发按钮将使用原始请求键和内容重新发送 POST，如尚未保存则会执行审批。",
  ],
  "Kirim ulang permohonan (kunci & isi asli)": [
    "Resend request (original key & content)",
    "重发申请（原始键与内容）",
  ],
  "Kirim ulang pengesahan (kunci & isi asli)": [
    "Resend resolution (original key & content)",
    "重发确认（原始键与内容）",
  ],
  "Kirim ulang keputusan (kunci & isi asli)": [
    "Resend decision (original key & content)",
    "重发审批（原始键与内容）",
  ],
  "Kirim ulang untuk verifikasi (kunci & isi asli)": [
    "Resend to verify (original key & content)",
    "重发以核验（原始键与内容）",
  ],
  "Identitas sesi aktif belum terkonfirmasi. Draf pengajuan dan aksi kirim/verifikasi ditahan sampai sesi terverifikasi.": [
    "Active session identity is not yet confirmed. Request drafts and submit/verify actions are held until the session is verified.",
    "当前活动会话身份尚未确认，已暂扣申请草稿及提交/核验操作，直至会话确认完成。",
  ],
  "Identitas sesi aktif belum terkonfirmasi. Draf penyelesaian dan aksi kirim/verifikasi ditahan sampai sesi terverifikasi.": [
    "Active session identity is not yet confirmed. Resolution drafts and submit/verify actions are held until the session is verified.",
    "当前活动会话身份尚未确认，已暂扣行政确认草稿及提交/核验操作，直至会话确认完成。",
  ],
  "Identitas sesi aktif belum terkonfirmasi. Draf keputusan dan aksi kirim/verifikasi ditahan sampai sesi terverifikasi.": [
    "Active session identity is not yet confirmed. Decision drafts and submit/verify actions are held until the session is verified.",
    "当前活动会话身份尚未确认，已暂扣审批草稿及提交/核验操作，直至会话确认完成。",
  ],
  "Muat ulang sesi": ["Reload session", "重新加载会话"],
  "Keputusan penolakan dikirim, menunggu verifikasi baca ulang server untuk memastikan status Ditolak dan WO tetap terbuka.": [
    "Rejection decision sent; awaiting server readback verification to confirm Rejected status and that the work order stays open.",
    "驳回审批已发送，正在等待服务端回读确认已驳回且工单保持打开。",
  ],
  "Tanda terima atau hasil baca ulang keputusan dari server tidak cocok dengan pengiriman Anda. Jangan anggap catatan lain sebagai hasil pengiriman Anda; draf alasan dipertahankan tanpa kirim ulang otomatis.": [
    "The server decision receipt or readback does not match your submission. Do not treat another record as your submission; your draft reason is preserved with no automatic resend.",
    "服务端审批回执或回读结果与您的提交不匹配。请勿将其他记录视作您的提交；您的原因草稿已保留且不会自动重发。",
  ],
  "Fakta resmi WO di server: Status {status} · Permohonan {reqStatus} (v{version}) oleh {actor} ({when}) — {reason}": [
    "Official server WO facts: Status {status} · Request {reqStatus} (v{version}) by {actor} ({when}) — {reason}",
    "服务端工单正式事实：状态 {status} · 申请 {reqStatus}（v{version}），操作人 {actor}（{when}）— {reason}",
  ],
  "Pengiriman persetujuan Anda sendiri belum terkonfirmasi karena balasan POST sebelumnya tidak diterima. Fakta resmi WO memang sudah Ditutup atas aktor Anda ({actor}), tetapi tanpa tanda terima server catatan itu belum terbukti berasal dari percobaan ini.": [
    "Your own approval submission is not confirmed because the previous POST response was not received. Official WO facts show the work order Closed under your actor ({actor}), but without a server receipt that record is not proven to come from this attempt.",
    "由于未收到先前的 POST 响应，您本人的批准提交尚未确认。服务端工单正式事实虽显示已由您的账号（{actor}）关闭，但在没有服务端回执的情况下，不能证明该记录来自本次提交。",
  ],
  "Pengiriman penolakan Anda sendiri belum terkonfirmasi karena balasan POST sebelumnya tidak diterima. Fakta resmi WO memang memuat penolakan atas aktor Anda ({actor}) dengan WO tetap terbuka, tetapi tanpa tanda terima server catatan itu belum terbukti berasal dari percobaan ini.": [
    "Your own rejection submission is not confirmed because the previous POST response was not received. Official WO facts show a rejection under your actor ({actor}) with the work order still open, but without a server receipt that record is not proven to come from this attempt.",
    "由于未收到先前的 POST 响应，您本人的驳回提交尚未确认。服务端工单正式事实虽显示您的账号（{actor}）已驳回且工单保持打开，但在没有服务端回执的情况下，不能证明该记录来自本次提交。",
  ],
  "Fakta resmi WO di server: Status {status} · Target {target} / Selesai {actual} / Sisa {remaining} · Diputuskan oleh {actor} ({when}, v{version}) — {reason}": [
    "Official server WO facts: Status {status} · Target {target} / Actual {actual} / Remaining {remaining} · Decided by {actor} ({when}, v{version}) — {reason}",
    "服务端工单正式事实：状态 {status} · 目标 {target} / 实际 {actual} / 剩余 {remaining} · 审批人 {actor}（{when}，v{version}）— {reason}",
  ],
  "Fakta resmi WO di server: Status {status} (WO tetap terbuka) · Ditolak oleh {actor} ({when}, v{version}) — {reason}": [
    "Official server WO facts: Status {status} (work order stays open) · Rejected by {actor} ({when}, v{version}) — {reason}",
    "服务端工单正式事实：状态 {status}（工单保持打开）· 驳回人 {actor}（{when}，v{version}）— {reason}",
  ],
  "Sesi terbaru tidak memiliki izin short_close.decide pada lokasi WO ini. Kirim ulang dibatalkan tanpa mengirim transaksi; muat ulang sesi atau minta otorisasi keputusan pada lokasi ini.": [
    "The latest session does not hold short_close.decide permission for this work order site. Resend cancelled without sending a transaction; reload the session or request decision authority for this site.",
    "最新会话未包含此工单所在厂区的 short_close.decide 权限。已取消重发且未发送交易；请重新加载会话或申请该厂区审批权限。",
  ],
  "Sesi terbaru tidak memiliki izin short_close.request pada lokasi WO ini. Kirim ulang dibatalkan tanpa mengirim transaksi; muat ulang sesi atau minta otorisasi pengajuan pada lokasi ini.": [
    "The latest session does not hold short_close.request permission for this work order site. Resend cancelled without sending a transaction; reload the session or request submission authority for this site.",
    "最新会话未包含此工单所在厂区的 short_close.request 权限。已取消重发且未发送交易；请重新加载会话或申请该厂区提交权限。",
  ],
  "Sesi terbaru tidak memiliki izin short_close.warehouse pada lokasi WO ini. Kirim ulang dibatalkan tanpa mengirim transaksi; muat ulang sesi atau minta otorisasi Gudang pada lokasi ini.": [
    "The latest session does not hold short_close.warehouse permission for this work order site. Resend cancelled without sending a transaction; reload the session or request Warehouse authority for this site.",
    "最新会话未包含此工单所在厂区的 short_close.warehouse 权限。已取消重发且未发送交易；请重新加载会话或申请该厂区仓库确认权限。",
  ],
  "Sesi terbaru tidak memiliki izin short_close.production pada lokasi WO ini. Kirim ulang dibatalkan tanpa mengirim transaksi; muat ulang sesi atau minta otorisasi Produksi pada lokasi ini.": [
    "The latest session does not hold short_close.production permission for this work order site. Resend cancelled without sending a transaction; reload the session or request Production authority for this site.",
    "最新会话未包含此工单所在厂区的 short_close.production 权限。已取消重发且未发送交易；请重新加载会话或申请该厂区生产确认权限。",
  ],
  "Gagal membaca ringkasan WO terbaru dari server. Muat ulang ringkasan dan periksa izin sebelum mengirim ulang; transaksi tidak dikirim.": [
    "Failed to read the latest work order summary from the server. Reload the summary and check permissions before resending; no transaction was sent.",
    "从服务端读取最新工单汇总失败。请重新加载汇总并检查权限后再重发；未发送交易。",
  ],
  "Ringkasan WO terbaru dari server tidak valid. Muat ulang ringkasan sebelum mengirim ulang; transaksi tidak dikirim.": [
    "The latest work order summary from the server is invalid. Reload the summary before resending; no transaction was sent.",
    "服务端返回的最新工单汇总无效。请重新加载汇总后再重发；未发送交易。",
  ],
  "Status WO, bukti material, atau versi ringkasan berubah pada data terbaru. Transaksi tidak dikirim; tinjau ringkasan terbaru sebelum mengirim.": [
    "Work order status, material evidence, or summary version changed in the latest data. No transaction was sent; review the latest summary before submitting.",
    "最新数据中的工单状态、物料凭证或汇总版本已变更。未发送交易；请核查最新汇总后再提交。",
  ],
  "Status WO, referensi MR, atau versi ringkasan berubah pada data terbaru. Transaksi tidak dikirim; tinjau ringkasan terbaru sebelum mengirim.": [
    "Work order status, MR reference, or summary version changed in the latest data. No transaction was sent; review the latest summary before submitting.",
    "最新数据中的工单状态、领料单引用或汇总版本已变更。未发送交易；请核查最新汇总后再提交。",
  ],
  "Baris permohonan asal tidak lagi ditemukan pada ringkasan terbaru. Transaksi tidak dikirim; tutup dialog dan periksa riwayat WO.": [
    "The original request row is no longer present in the latest summary. No transaction was sent; close the dialog and check the work order history.",
    "最新汇总中已找不到原始申请记录。未发送交易；请关闭弹窗并查看工单历史。",
  ],
  "Status atau versi permohonan di server telah berubah. Transaksi tidak dikirim; baca ulang dan tinjau status permohonan terbaru pada panel WO.": [
    "The request status or version on the server has changed. No transaction was sent; read back and review the latest request status on the work order panel.",
    "服务端上的申请状态或版本已变更。未发送交易；请回读并在工单面板核查最新申请状态。",
  ],
  "Izin keputusan pada baris permohonan ini tidak lagi aktif pada ringkasan terbaru. Transaksi tidak dikirim; muat ulang sesi atau minta otorisasi keputusan.": [
    "Decision permission on this request row is no longer active in the latest summary. No transaction was sent; reload the session or request decision authority.",
    "最新汇总中此申请行的审批权限已失效。未发送交易；请重新加载会话或申请审批权限。",
  ],
  "Ringkasan WO atau kendala persetujuan berubah di server. Transaksi tidak dikirim; tinjau ringkasan terbaru sebelum memutuskan.": [
    "Work order summary or approval blockers changed on the server. No transaction was sent; review the latest summary before deciding.",
    "服务端工单汇总或审批阻碍已变更。未发送交易；请在审批前核查最新汇总。",
  ],
  "Konteks keputusan WO berubah: WO kini sudah ditutup sah melalui permohonan lain ({closureId}) oleh {actor} ({when}). Pengiriman Anda pada permohonan asal ({reqId}) tetap belum terkonfirmasi; transaksi susulan tidak dikirim dan draf alasan Anda dipertahankan.": [
    "Work order decision context changed: the work order is now officially closed via another request ({closureId}) by {actor} ({when}). Your submission on the original request ({reqId}) remains unconfirmed; no follow-up transaction was sent and your draft reason is preserved.",
    "工单审批上下文已变更：工单现已通过另一条申请（{closureId}）由 {actor}（{when}）正式关闭。您对原申请（{reqId}）的提交仍未确认；未发送后续交易，您的原因草稿已保留。",
  ],
  "Fakta terbaru WO: WO berstatus Ditutup dan permohonan asal ({reqId}) tercatat ditolak oleh {actor} ({when}). Keputusan Anda sendiri belum terkonfirmasi; draf alasan Anda dipertahankan tanpa kirim ulang otomatis.": [
    "Latest work order facts: the work order is Closed and the original request ({reqId}) is recorded as rejected by {actor} ({when}). Your own decision is not confirmed; your draft reason is preserved with no automatic resend.",
    "工单最新事实：工单状态为已关闭，原申请（{reqId}）记录为由 {actor}（{when}）驳回。您本人的审批尚未确认；您的原因草稿已保留且不会自动重发。",
  ],
  "Konteks keputusan atau status WO di server berubah dibandingkan observasi awal ({status}). Pengiriman Anda pada permohonan asal ({reqId}) tetap belum terkonfirmasi; transaksi susulan tidak dikirim dan draf alasan Anda dipertahankan.": [
    "The work order decision context or status on the server changed compared to the initial observation ({status}). Your submission on the original request ({reqId}) remains unconfirmed; no follow-up transaction was sent and your draft reason is preserved.",
    "服务端上的工单审批上下文或状态已与最初读取不一致（{status}）。您对原申请（{reqId}）的提交仍未确认；未发送后续交易，您的原因草稿已保留。",
  ],
  "Fakta penutupan WO terbaru: Status {status} oleh permohonan {closureId} · Target {target} / Selesai {actual} / Sisa {remaining} · Disetujui oleh {actor} ({when}, v{version}) — {reason}": [
    "Latest work order closure facts: Status {status} via request {closureId} · Target {target} / Actual {actual} / Remaining {remaining} · Approved by {actor} ({when}, v{version}) — {reason}",
    "工单最新关闭事实：状态 {status}，来自申请 {closureId} · 目标 {target} / 实际 {actual} / 剩余 {remaining} · 批准人 {actor}（{when}，v{version}）— {reason}",
  ],
  "Riwayat permohonan asal ({reqId}): {reqStatus} (v{version}) oleh {actor} ({when}) — {reason}": [
    "Original request history ({reqId}): {reqStatus} (v{version}) by {actor} ({when}) — {reason}",
    "原申请历史记录（{reqId}）：{reqStatus}（v{version}），操作人 {actor}（{when}）— {reason}",
  ],
  "WO kini berstatus Ditutup sah di server; tinjau fakta terbaru di bawah.": [
    "The work order is now officially Closed on the server; review the latest facts below.",
    "工单现已在服务端正式关闭；请在下方查看最新事实。",
  ],
};
