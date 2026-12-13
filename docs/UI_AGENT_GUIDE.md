# MalamIn — UI Agent Guide

- **Status:** panduan wajib untuk agent yang akan membuat desain UI
- **Tanggal:** 26 November 2026
- **Target:** prototype seluruh Web dan Mobile Flutter di FigCraft
- **Visual direction:** tenang dan hangat
- **Batasan:** jangan membuat source code, package, dependency, database, atau scaffold

## 1. Tujuan panduan

Panduan ini membantu agent desain memahami produk, membaca aturan proyek, menjalankan workflow Impeccable + FigCraft, dan menghasilkan desain lengkap dari awal sampai akhir.

Bukan tugas agent desain:

- mengimplementasi React.
- mengimplementasi Flutter.
- membuat backend.
- memilih endpoint final.
- menjalankan scaffold.
- mengubah scope produk tanpa persetujuan user.

## 2. Urutan membaca wajib

1. `AGENTS.md` — aturan kerja dan batas implementasi.
2. `docs/README.md` — keputusan produk terkini.
3. `docs/PRD.md` — positioning, scope, acceptance criteria.
4. `docs/APP_FLOW.md` — semua flow, state, mobile, backward planning, reminder.
5. `docs/PRODUCT_DESIGN.md` — komposisi layar, copy, visual, accessibility.
6. `docs/TECHNICAL_REQUIREMENTS.md` — domain, API, approval, auth/sync boundaries.
7. `docs/TECH_STACK.md` — batas Web/Mobile/server.
8. `docs/ROADMAP.md` — urutan dan cut line.
9. `docs/PRODUCT_PLAN_PROPOSAL.md` — konteks keputusan arah universal.

`MalamIn.md` bersifat historis dan tidak perlu dibaca untuk membuat desain.

## 3. Product truth ringkas

MalamIn adalah **adaptive activity planner universal**. Mahasiswa adalah use case showcase, tetapi produk dapat digunakan untuk kegiatan sehari-hari.

Empat janji utama:

1. User menulis kegiatan/deadline dengan bahasa alami.
2. AI membantu mengusulkan draft dan langkah persiapan.
3. AI menulis kandidat jadwal; kode memvalidasi dan user memberi approval. Planning Plan punya mode deterministik eksplisit; Quick Prompt/Chat strict BYOK.
4. User melihat Hari Ini, Kalender, dan Tugas dari data yang sama.

AI **tidak**:

- menulis jawaban;
- membuat slide/konten tugas;
- mengumpulkan tugas;
- mengirim email;
- membuka website bebas;
- mengubah rencana tanpa approval.

Platform:

- Web React/PWA: setup, administrasi, integrasi, planning lengkap.
- Mobile Flutter: penggunaan harian, quick capture, agenda, fokus, outcome.
- Backend/API bersama di Bun: sumber otoritatif jadwal, approval, reminder, dan data; persistence memakai `bun:sqlite`.

## 4. Terminology yang wajib dipakai

| Istilah UI | Domain | Penjelasan |
|---|---|---|
| Akun | `User` | Akun lokal tunggal |
| Kegiatan/Task | `Task` | Satuan pekerjaan universal |
| Tag/Label | `Tag` | Label bebas huruf kecil pada `Task`/`TaskDraft` (maks. 8/task; menggantikan `Area` di UI & API publik) |
| Target/Deadline | `Deadline` | Batas waktu |
| Langkah persiapan | `PreparationStep` | Usulan langkah sebelum deadline |
| Sesi fokus | `FocusSession` | User mengerjakan task |
| Panduan aktivitas | `ActivityGuide` | Checklist/metode berbentuk data |
| Komitmen | `Commitment` | Kejadian tetap |
| Rencana aktif | `PlanRevision` | Rencana yang sudah disetujui |
| Pengingat | `Reminder` | Turunan dari rencana/approval |

Jangan menggunakan `StudySpace`, `StudySession`, `StudySkill`, atau `Area`/`Ruang` sebagai istilah UI utama.

## 5. Visual direction yang sudah dikunci

**Tenang dan hangat.**

Arah awal:

- warm-white canvas.
- navy/ink lembut.
- aksen coral dan lime secukupnya.
- border lembut.
- spacing lapang.
- tipografi readable.
- sedikit atau tanpa gradient dekoratif.
- tidak terasa seperti dashboard SaaS.
- familiar seperti kalender, tetapi lebih manusiawi.

Palet awal:

| Peran | Warna |
|---|---|
| Canvas | `#FAF8F3` |
| Surface | `#FFFFFF` |
| Ink | `#1F2933` |
| Muted | `#6B7280` |
| Primary | `#244B5A` |
| Coral | `#E07A5F` |
| Lime | `#A3B18A` |
| Warning | `#C58B2A` |
| Border | `#E7E1D8` |

Ini titik awal, bukan token final. Buat visual world spesifik dan minta konfirmasi sebelum membuat seluruh frame massal.

## 6. Workflow Impeccable

1. Jalankan `impeccable context` dari root proyek.
2. Baca `init.md` dan `new-work.md` dari skill.
3. Buat `PRODUCT.md` sebelum visual-world work.
4. Gunakan structured question tool minimal sekali sebelum menyimpulkan preferensi yang belum diketahui.
5. Buat concept seed dan direction yang berasal dari produk, bukan referensi generik.
6. Presentasikan visual direction spesifik untuk dikonfirmasi.
7. Bangun design system dan seluruh frame.
8. Render dan inspeksi hasil.
9. Jalankan reviewer.
10. Buat `DESIGN.md` dan `design.json` untuk visual world baru.
11. Jalankan mechanical detector bila ada perubahan UI berbasis kode; untuk FigCraft murni, laporkan bahwa detector kode tidak relevan.

### PRODUCT.md harus memuat

- positioning universal;
- target users;
- student showcase;
- tiga kanvas;
- natural capture;
- backward planning;
- AI-led planner + reject-only validator + deterministic fallback;
- approval;
- reminder;
- Web + Mobile roles;
- AI boundaries;
- local-first/BYOK;
- out-of-scope;
- open decisions.

## 7. Workflow FigCraft

Tools tersedia melalui `tools.figcraft.*`.

### Sebelum edit

- `inspect_document` untuk memahami file terbuka.
- `list_commands` untuk menemukan command yang tepat.
- `get_node` untuk detail layer.
- Jangan menebak ID.

### Saat membangun

- Gunakan `create_node`, `set_properties`, `batch`, dan `run_command`.
- Gunakan auto-layout untuk struktur responsif.
- Buat komponen reusable untuk pola berulang.
- Gunakan ID hasil tool, bukan koordinat rekaan.
- Simpan native `.figcraft`.

### Setelah membangun

- `inspect_document` untuk memeriksa tree/sizing/layout.
- `screenshot` untuk melihat hasil.
- `export` untuk artifact tambahan.
- Perbaiki overflow, alignment, contrast, dan konsistensi.

Satu batch yang gagal dapat membatalkan seluruh batch. Gunakan batch terpisah untuk subsistem yang besar.

## 8. Prinsip layout

### Desktop Web

- Sidebar ringkas dengan 5 bagian navigasi utama: `Hari Ini`, `Kalender`, `Tugas`, `Asisten`, dan `Pengaturan` (`Rutinitas & Jam Sibuk` serta `AI` menjadi tab di dalam `Pengaturan`). Jadwal Tetap/Komitmen dikelola dari Kalender.
- Konten utama lapang.
- Composer selalu mudah dijangkau.
- Kalender memakai lebar penuh (grid mingguan penuh di desktop; viewport `< 1024px` default ke agenda harian + strip 7-hari).
- Preview dapat memakai panel/drawer dengan sticky footer aksi pada modal panjang.
- Task detail tidak menghilangkan konteks tiga kanvas.

### Mobile Flutter

- Bottom navigation.
- Satu keputusan utama per layar.
- Satu sesi per kartu.
- Agenda harian lebih mudah dipakai daripada grid mingguan kecil.
- Quick capture sebagai bottom sheet/action utama.
- Touch target memadai.
- Sync/connection state selalu terlihat bila relevan.

### Tiga kanvas

- Hari Ini = fokus/prioritas.
- Kalender = waktu.
- Tugas = backlog/progres.
- Ketiganya harus terasa sebagai bagian dari produk yang sama.

## 9. Inventaris frame Web wajib

### First-run

1. Welcome + bahasa + timezone.
2. Akun lokal.
3. Routine/availability/quiet hours (skippable).
4. Mobile connection (opsional).
5. Ready/summary.

### Main

1. Dashboard Hari Ini.
2. Kalender Hari.
3. Kalender Minggu (default desktop; mobile `< 1024px` default Agenda Harian + strip 7-hari).
4. Daftar Tugas.
5. Task Detail.
6. Natural-language Composer.
7. Task Draft Editor.
8. Clarification.
9. Preparation Planner.
10. Time Resolution.
11. Plan Preview.
12. Active Plan.
13. Focus Session.
14. Outcome.
15. Replan.
16. Reminder Center.
17. Revision History.
18. Panel Asisten (M4.5 Phase B: konsultasi persisten + diff approval card `Menunggu Persetujuan` → `Setujui Perubahan` / `Tolak`, export JSON bebas secret, konfirmasi hapus sesi).

### Settings

1. Profile/Account.
2. Routine/quiet hours & Commitments.
3. AI/BYOK.
4. Devices/Mobile.
5. Sources/Integrations.
6. Memory.
7. Activity Guides.
8. Data/Audit.
9. Restart onboarding.

## 10. Inventaris frame Mobile wajib

1. Server URL.
2. Connection check.
3. Login/session/pairing.
4. Hari Ini.
5. Quick capture.
6. Task draft preview.
7. Clarification.
8. Preparation steps.
9. Plan preview ringkas.
10. Active plan/focus.
11. Outcome.
12. Replan prompt.
13. Agenda kalender.
14. Daftar Tugas.
15. Reminder/action.
16. Sync/offline.
17. Device/profile settings.
18. Session expired/error.

Mobile tidak harus memiliki semua halaman administrasi Web, tetapi tidak boleh memakai model/API yang berbeda.

## 11. State variants wajib

Untuk setiap layar utama, sediakan varian atau catatan desain untuk:

- default.
- empty.
- loading.
- success.
- error.
- conflict.
- disabled action.
- destructive confirmation.
- long content.
- offline/sync failed.
- session expired.
- reduced motion.

Jangan hanya mendesain happy path.

## 12. Alur desain penting

### Natural capture

- Composer → draft → clarification (chip opsi klik-pilih di atas input kustom fallback) → preparation proposal (bila deadline) → preview → approval.

### Backward planning

- Deadline → preparation steps editable → kandidat jadwal AI (atau planner deterministik eksplisit pada Planning Plan) → validasi kode → preview.

Tampilkan bahwa AI mengusulkan langkah dan menulis kandidat jadwal, tetapi kode memvalidasi dan user meng approve; AI tidak mengerjakan tugas.

### Approval

- Preview jelas.
- Hash/context version boleh berada di detail teknis.
- Tombol `Setujui` terlihat sebagai keputusan.
- Error approval lama menawarkan buat preview baru.

### Reminder

- Tindakan jelas.
- Snooze tidak terlihat seperti perubahan jadwal.
- Quiet hours terlihat di pengaturan.

### Mobile connection

- URL salah.
- Sedang mengecek.
- Perlu login.
- Tersambung.
- Sync gagal.
- Offline.
- Session expired.

## 13. Komponen reusable yang diharapkan

- Button primary/secondary/danger.
- Input/composer.
- Task row/card.
- Tag chip.
- Calendar event block.
- Commitment block.
- Deadline marker.
- Preparation step row.
- Plan preview panel.
- Conflict/alternative card.
- Focus timer.
- Outcome selector.
- Reminder card.
- Sync/connection banner.
- Empty state.
- Error state.
- Modal/drawer/bottom sheet.
- Navigation Web/Mobile.

Gunakan satu sumber style agar tidak ada drift antar-frame.

## 14. Batas data dan API

Jangan menggambar UI seolah-olah:

- client menghitung jadwal.
- mobile memiliki database otoritatif sendiri.
- AI langsung mengaktifkan plan.
- reminder mengubah jadwal.
- task tanpa waktu adalah commitment.
- approval dari agent setara dengan approval user.
- output LMS/Calendar/Notion langsung menjadi data aktif.

UI boleh menampilkan:

- draft;
- proposal;
- preview;
- active plan;
- syncing/offline;
- session expired;
- approval required;
- context conflict;
- provider unavailable.

## 15. Copy guidelines

- Gunakan “usulan”, “draft”, “rencana aktif”, dan “menunggu persetujuan” secara tepat.
- Jangan berkata “AI sudah mengerjakan”.
- Jelaskan tindakan pemulihan pada error.
- Gunakan bahasa Indonesia yang ringkas.
- Hindari jargon teknis di layar user.
- Jangan membuat reminder terasa menekan.

Contoh:

> Aku bisa membantu menyusun langkah persiapannya dan jadwalnya. Pengerjaannya tetap kamu yang lakukan.

## 16. Aksesibilitas dan kualitas visual

Wajib diperiksa:

- kontras.
- keyboard flow pada Web.
- focus state.
- label input/ikon.
- status non-color.
- touch target Mobile.
- overflow teks panjang.
- empty/error copy.
- reduced motion.
- timer statis.
- satu sesi per kartu Mobile.
- async update tidak menghilangkan fokus.

## 17. Deliverable akhir

1. `PRODUCT.md`.
2. Visual world/direction yang disetujui.
3. Native `.figcraft`.
4. Seluruh frame Web.
5. Seluruh frame Mobile.
6. State variants penting.
7. Komponen reusable.
8. Screenshot/export untuk review.
9. Inspeksi JSON dan perbaikan.
10. Reviewer feedback yang diselesaikan.
11. `DESIGN.md` dan `design.json`.

Jangan menyatakan selesai sebelum screenshot dan inspeksi JSON benar-benar diperiksa.

## 18. Review checklist

- [ ] Universal positioning terasa, bukan student-only.
- [ ] Mahasiswa tetap menjadi showcase yang jelas.
- [ ] Hari Ini langsung menjawab prioritas.
- [ ] Kalender dan Tugas konsisten dengan Hari Ini.
- [ ] Deadline menghasilkan preparation steps.
- [ ] AI tidak terlihat seperti executor.
- [ ] Preview/approval jelas.
- [ ] Reminder berasal dari plan aktif.
- [ ] Mobile memakai API/domain yang sama.
- [ ] Auth/connection/sync states ada.
- [ ] Out-of-scope tidak menggoda user mengerjakan via AI.
- [ ] Empty/error/conflict/offline states lengkap.
- [ ] Arah visual tenang dan hangat.
- [ ] Accessibility dasar terpenuhi.
- [ ] Tidak ada code/scaffold dibuat.

## 19. Keputusan yang masih terbuka

Jangan memutuskan sendiri:

- Reminder channel/aggressiveness.
- Uji pairing QR end-to-end dari client Mobile; desain one-time challenge + PIN fallback sudah dikunci dan endpoint server sudah ada.
- Provider AI yang akan diuji live; credential store DPAPI/`MALAMIN_MASTER_KEY` dan katalog/default model sudah diputuskan.
- Numeric agent limits, memory limits, dan retention.
- Plan/approval expiry default.
- Activity Guide format final.
- Integrasi live pertama, target LMS, dan packaging juri.
- Dukungan iOS, Dark Mode, dan cache read-only opsional pasca-MVP.

Keputusan yang sudah dikunci tidak boleh dibuka kembali: satu approval terpadu, Kalender Minggu penuh di Web, diff preview ringkas di Mobile, quick capture dapat menyimpan draft langsung, Android-first M3, serta mobile online-first tanpa write queue atau AI saat offline. Tipografi final mengikuti `DESIGN.md`: Open Sans (Web), Roboto (Android), Cascadia Mono (metadata teknis).

Jika desain membutuhkan asumsi, tandai dengan comment dan minta konfirmasi sebelum implementasi.
