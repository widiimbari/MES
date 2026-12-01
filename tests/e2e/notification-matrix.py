"""Render the QA evidence without upgrading a draft/adapter to a tested delivery."""
import collections,json,sys
from pathlib import Path

src,dst=map(Path,sys.argv[1:]);e=json.loads(src.read_text(encoding='utf8'));matrix=e['matrix'];catalog=e['catalog'];sources={s['id']:s for s in catalog['sources']}
assert {m['path'] for m in catalog['menus']}==set(matrix)==set(e['reread'])
stats=collections.Counter(v['status'] for v in matrix.values());lines=['# Bukti backend per menu','',f"{len(matrix)} rute disimpan dan dibaca ulang. Bukti inbox: {stats['INBOX_VERIFIED']}. Adapter tanpa sampel yang cocok: {stats['NO_FIXTURE']}. Draf saja: {stats['DRAFT_ONLY']}.",'','Semua tautan bukti inbox adalah `GET /api/v1/inbox/{event_id}` sebagai penerima pada cluster latihan. Setelah cluster ditutup, jalankan ulang untuk memperoleh ID baru. Kolom adapter menunjukkan pilihan yang diimplementasikan, kolom bukti hanya pilihan yang diuji untuk menu itu.','', '| Modul · path | Adapter | Bukti atau tindak lanjut |','|---|---|---|']
for m in catalog['menus']:
    p=m['path'];row=matrix[p];result=row['status'];detail=(f"`{row['source']}` = `{row['value']}` → `{row['actor']}` · `{row['event_id']}`" if result=='INBOX_VERIFIED' else row.get('reason','Belum ada sampel sah untuk adapter ini pada fixture; perlukan rekaman operasional sintetis yang sesuai.'))
    lines.append(f"| {m['module']} · `{p}` | {', '.join('`'+s+'`' for s in m['sources']) or '—'} | **{result}** · {detail} |")
lines.extend(['','## Asal data dan batas baca','', '| Sumber | Asal | Hak baca |','|---|---|---|'])
for s in sources.values():lines.append(f"| `{s['id']}` | {s['origin']} | `{s['permission']}` |")
lines.extend(['','Scope site selalu diperiksa; objek WO memerlukan hak baca WO, objek penggantian juga memerlukan relasi ke permohonan. Target, realisasi dan FPY berlaku per WO/hari Jakarta, semua shift. Tidak ada bukti operasional dari tampilan simulator, klik halaman atau pengiriman luar portal.',''])
dst.write_text('\n'.join(lines),encoding='utf8');print(dict(stats))
