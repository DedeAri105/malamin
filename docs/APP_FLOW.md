# MalamIn — Application Flow Plan

- **Status:** kontrak alur terkini
- **Tanggal:** 25 November 2026
- **Fokus:** pengalaman user di Web dan Mobile Flutter
- **Backend:** Bun 1.4.x + Fastify + `bun:sqlite`
- **Acuan:** [PRD](PRD.md), [Product Design](PRODUCT_DESIGN.md), [Technical Requirements](TECHNICAL_REQUIREMENTS.md)

## 1. Tujuan dokumen

Dokumen ini menjadi acuan urutan layar, state, percabangan, dan acceptance criteria sebelum desain/implementasi.

Dokumen ini menjawab:

- Apa yang user lakukan saat pertama membuka MalamIn?
- Bagaimana akun, Area, rutinitas, dan mobile connection dibuat?
- Bagaimana Hari Ini, Kalender, dan Tugas terhubung?
- Bagaimana deadline menjadi langkah persiapan?
- Bagaimana preview, approval, reminder, outcome, dan replan bekerja?
- Apa yang terjadi saat AI, integrasi, server, atau jaringan gagal?

## 2. Batas setup aplikasi dan penggunaan aplikasi

### Termasuk alur penggunaan

- First-run wizard di dalam aplikasi.
- Pembuatan akun lokal.
- Pembuatan Area.
- Pemilihan sumber opsional.
- Rutinitas planning.
- Koneksi mobile ke server.
- Capture task, backward planning, preview, approval, sesi, outcome, replan.
- Pengaturan reminder, integrasi, AI/BYOK, memori, dan data.

### Tidak termasuk alur penggunaan

- Instalasi Bun atau Flutter SDK.
- Instalasi database.
- Environment variable developer.
- Konfigurasi port/reverse proxy.
- Hosting publik.
- Migrasi database manual.
- Setup MCP untuk developer.
- Operasi produksi.

Hal-hal tersebut menjadi dokumentasi deployment terpisah. UI boleh menunjukkan URL server dan status koneksi, tetapi tidak menggantikan dokumentasi instalasi server.

## 3. Prinsip alur

1. Satu keputusan utama per layar.
2. Jalur cepat tersedia; setup lanjutan tidak memblokir penggunaan.
3. Input alami menjadi draft editable.
4. Maksimal tiga pertanyaan blocking per giliran.
5. Waktu selalu eksplisit.
6. Tiga kanvas memakai domain yang sama.
7. Deadline dapat menghasilkan proposal langkah persiapan.
8. Planner deterministik menghitung jadwal.
9. Perubahan rencana aktif selalu melalui preview + approval.
10. Reminder berasal dari rencana yang sudah disetujui.
11. Mobile adalah client, bukan scheduler kedua.
12. Error selalu memiliki langkah pemulihan.

## 4. Peta alur tingkat tinggi

```mermaid
flowchart TD
    START[First open Web] --> WELCOME[Welcome + account]
    WELCOME --> AREA[Area setup]
    AREA --> SOURCES[Sources optional]
    SOURCES --> ROUTINE[Routine + availability]
    ROUTINE --> READY[Ready]

    READY --> TODAY[Dashboard Hari Ini]
    READY --> CALENDAR[Calendar]
    READY --> TASKS[Task list]

    TODAY --> CAPTURE[Natural-language capture]
    CALENDAR --> CAPTURE
    TASKS --> CAPTURE

    CAPTURE --> DRAFT[Task draft]
    DRAFT -->|Missing blocker| CLARIFY[Clarification]
    CLARIFY --> DRAFT
    DRAFT -->|Deadline| PREP[Preparation proposal]
    DRAFT -->|Simple task, no schedule mutation| DRAFT_SAVED[Save as draft]
    DRAFT -->|Simple task needs scheduling| WINDOW[Resolve window]
    DRAFT_SAVED --> TASKS
    PREP --> PREP_EDIT[Edit preparation steps]
    PREP_EDIT --> WINDOW
    WINDOW -->|Unknown routine| ASK_TIME[One-time window]
    ASK_TIME --> WINDOW
    WINDOW --> PREVIEW[Plan preview]
    PREVIEW -->|Reject/edit| DRAFT
    PREVIEW -->|Approve| ACTIVE[Active plan]
    ACTIVE --> TODAY
    ACTIVE --> FOCUS[Focus session]
    FOCUS --> OUTCOME[Outcome]
    OUTCOME -->|Disrupted| REPLAN[Replan draft]
    REPLAN --> PREVIEW

    READY --> MOBILE[Connect mobile]
    MOBILE --> AUTH[Account/session/pairing]
    AUTH --> SYNC[Connected + sync state]

    ACTIVE --> REMINDER[Approved-plan reminders]
    REMINDER --> TODAY
    REMINDER --> FOCUS
```

## 5. First-run wizard

### Prinsip

- Jalur minimal kurang dari dua menit.
- Progress tersimpan dan dapat dilanjutkan.
- Ada Back, Next, dan Skip pada langkah non-kritis.
- Tidak ada cloud login wajib.
- Semua hasil dapat diubah nanti.
- Wizard tidak memuat pengaturan integrasi lanjutan.

### 5.1 Langkah 0 — Welcome, bahasa, timezone

Isi:

- Nama dan tagline.
- Tiga manfaat: tangkap kegiatan, pecah persiapan, sesuaikan rencana.
- Pilihan bahasa.
- Timezone terdeteksi dengan konfirmasi/ubah.
- Tombol `Mulai`.
- Tombol `Coba dengan data contoh` bila demo mode tersedia.

Acceptance:

- Timezone dapat dikoreksi.
- User dapat masuk cepat.
- Penjelasan tidak mengklaim AI mengerjakan task.

### 5.2 Langkah 1 — Akun lokal

Tujuan:

- Memberi identitas pada data dan memungkinkan mobile terhubung.

Isi:

- Nama tampilan.
- Password/PIN sesuai keputusan auth final.
- Opsi `Gunakan perangkat ini saja` bila mode ini disetujui untuk MVP.
- Penjelasan data tersimpan di server lokal.

Acceptance:

- Profil-only tanpa autentikasi tidak dianggap cukup untuk koneksi mobile.
- UI menjelaskan bahwa ini akun lokal, bukan cloud account.
- Reset/delete account memerlukan konfirmasi dan opsi export.

Mekanisme auth final masih terbuka; desain harus menyediakan state login, session, logout, dan expired session.

### 5.3 Langkah 2 — Area/Ruang

Area adalah koleksi task bertipe dengan beberapa sumber opsional.

Pilihan cepat:

- Akademik/Kuliah.
- Pekerjaan.
- Proyek.
- Pribadi.
- Kesehatan.
- Sosial/Komunitas.
- Custom.

Showcase menampilkan preset `Semester 5`, tetapi pilihan lain tetap terlihat.

Saat menambah Area:

1. Pilih tipe.
2. Isi nama.
3. Tambahkan sumber sekarang atau nanti.
4. Isi default sederhana bila diperlukan.
5. Simpan.

Acceptance:

- User dapat membuat banyak Area.
- Satu Area dapat memiliki banyak sumber.
- Area dapat dilewati.
- Jika dilewati, buat default `Pribadi` atau `Tugas Pribadi`.
- Area default tidak dapat dihapus sampai ada Area lain.

### 5.4 Langkah 3 — Sumber opsional

Pilihan bertahap:

- Manual.
- Calendar.
- Notion.
- LMS.
- Import/paste.

Status:

```text
not_connected
authorization_required
connecting
importing
ready
error
disconnected
```

Alur:

1. Pilih sumber.
2. Tampilkan permission/scope.
3. Jalankan koneksi/import.
4. Tampilkan progress/error.
5. Tampilkan preview hasil.
6. Pilih item.
7. Simpan sebagai draft.

Acceptance:

- Import tidak mengaktifkan rencana.
- Hasil dapat dikoreksi.
- Menghapus sumber tidak menghapus task yang sudah diimpor.
- Kegagalan dapat dilewati atau dialihkan ke manual.

### 5.5 Langkah 4 — Rutinitas planning

Pertanyaan minimum:

- Jam tidur/bangun.
- Availability mingguan.
- Commitment tetap.
- Durasi sesi dan jeda.
- Pola energi opsional.
- Quiet hours reminder.

Jika dilewati:

- Jangan menganggap user tanpa komitmen.
- Saat planning, minta window satu kali.
- Jangan menjadikan window satu kali sebagai preference permanen tanpa approval.

### 5.6 Langkah 5 — Selesai

Isi:

- Ringkasan akun, Area, dan rutinitas.
- Status sumber.
- Tombol `Tambah kegiatan pertama`.
- Tombol `Buka Hari Ini`.
- Tombol `Hubungkan mobile`.
- Rekomendasi opsional seperti Calendar/BYOK.

Acceptance:

- Onboarding selesai dan tidak muncul tiap kali dibuka.
- Dapat dibuka ulang dari pengaturan.
- User langsung diarahkan ke Hari Ini.

## 6. Koneksi Mobile Flutter

### Tujuan

Mobile dan Web membaca/mengubah data yang sama melalui server/API.

### Alur awal

1. User mengunduh/membuka Mobile Flutter.
2. Memasukkan URL server.
3. Memvalidasi koneksi.
4. Login/session atau pairing sesuai model auth.
5. Memilih device name jika diperlukan.
6. Menampilkan status `Connected`, `Syncing`, `Offline`, atau `Session expired`.
7. Membuka Hari Ini.

### State koneksi

- `needs_server_url`.
- `checking_connection`.
- `authorization_required`.
- `pairing_pending`.
- `connected`.
- `syncing`.
- `offline` (online-first; cache read-only hanya bila fitur opsional diaktifkan).
- `sync_failed`.
- `session_expired`.
- `signed_out`.

### Acceptance

- URL dan kredensial tidak ditampilkan di log/export.
- Mobile tidak menghitung jadwal otoritatif.
- Perubahan server tercermin setelah sync.
- Kegagalan jaringan tidak menghapus data server.
- Mobile bersifat online-first. Saat offline, quick capture, AI agent, approval, outcome, replan, dan snooze dinonaktifkan; tidak ada antrean tulis lokal.
- Cache read-only data terakhir hanya boleh ditawarkan sebagai fitur opsional pasca-MVP dengan stempel waktu sinkronisasi yang jelas.

## 7. Tiga kanvas utama

Struktur navigasi Web mencakup enam bagian utama: `Hari Ini`, `Kalender`, `Tugas`, `Area`, `Rutinitas & Komitmen`, dan `Pengaturan`. Ketiga kanvas utama (`Hari Ini`, `Kalender`, `Tugas`) harus memakai task, plan, dan status yang sama.

### 7.1 Dashboard Hari Ini

Tujuan: menjawab “hari ini ngapain?”.

Isi:

- Composer bahasa alami (`Tangkap kegiatan dengan bahasa alami` → `Buat Draft`) sebagai pintu masuk utama penangkapan kegiatan.
- Tanggal, waktu, timezone, connection/sync state.
- Ringkasan prioritas.
- Sesi berikutnya.
- Progres hari ini.
- Commitment terdekat.
- Task yang perlu dipersiapkan.
- Aksi: tambah kegiatan (form terstruktur), mulai sesi, rencanaku terganggu.

State:

- kosong;
- loading;
- rencana aktif;
- semua selesai;
- konflik;
- offline;
- sync error;
- provider/manual mode.

Empty copy:

> Belum ada rencana hari ini. Tulis kegiatan atau target yang ingin kamu siapkan.

### 7.2 Kalender

Tujuan: melihat waktu dalam konteks hari/minggu.

Isi:

- Pilihan hari/minggu.
- Commitment.
- Sesi rencana.
- Deadline/target.
- Task unscheduled sebagai backlog/all-day sesuai keputusan UI.
- Detail saat item diklik.
- Composer tambahan kegiatan pada tanggal terpilih.

Aturan:

- Kalender tidak menjadi sumber jadwal tersendiri.
- Task tanpa waktu tidak boleh ditampilkan seolah-olah commitment.
- Perubahan dari Kalender harus mengikuti draft/preview/approval untuk mutasi rencana.

### 7.3 Daftar Tugas

Tujuan: mengelola pekerjaan dan status.

Isi:

- Filter Area/status/deadline.
- Task aktif dan draft.
- Preparation steps.
- Progres.
- Sumber/last sync.
- Aksi ubah, selesaikan, arsip.

Aksi siklus hidup:

- **Ubah** membuka form field yang didukung backend: judul, Area, deadline, estimasi durasi, prioritas, dan catatan. Perubahan Area, deadline, estimasi, atau prioritas menaikkan `context_version` sehingga preview/approval lama tidak berlaku; perubahan judul/catatan tidak menaikkannya.
- **Selesaikan** meminta konfirmasi dan hanya mengubah status Task menjadi `completed`. Outcome tetap dicatat terpisah; langkah persiapan dan plan revision aktif tidak berubah otomatis.
- **Arsipkan** meminta konfirmasi destruktif, memindahkan Task ke `archived`, menyimpan riwayat, dan membatalkan reminder aktif untuk Task tersebut.
- Semua aksi menunggu konfirmasi server lalu memuat ulang state bersama, sehingga Tugas, Hari Ini, dan Kalender konsisten tanpa reload manual.
- `412 SYNC_CONFLICT` menampilkan jalur pemulihan: muat ulang data terbaru sebelum mencoba lagi.
- Selama mutasi berjalan, kontrol terkait dinonaktifkan.

State:

- kosong;
- hanya draft;
- task terjadwal;
- task selesai;
- import error;
- filter tanpa hasil.

### 7.4 Konsistensi antar-kanvas

- Create/update/complete harus memakai action/API yang sama.
- Setelah server mengonfirmasi, ketiga kanvas memperbarui state.
- Edit, selesaikan, dan arsip menunggu respons server; tidak ada optimistic update untuk aksi Task.
- Optimistic update boleh hanya jika dapat rollback.
- Task dengan waktu muncul di Kalender; task tanpa waktu muncul sebagai unscheduled.
- Task `completed` keluar dari prioritas Hari Ini dan daftar unscheduled Kalender, tetapi riwayatnya tetap ada di Tugas.
- Plan revision yang sama tidak boleh berbeda versi antar-client.

## 8. Capture task dan clarification

### Penempatan & alur pasca-capture (keputusan produk)

- Kotak tangkap bahasa alami (`Tangkap kegiatan dengan bahasa alami`) berada di kanvas utama **Hari Ini**, bukan di halaman draft `Tugas`.
- Setelah capture berhasil (`draft_created`), pengguna diarahkan ke **Tugas** dengan draft yang baru dibuat langsung terpilih agar dapat diedit atau dijadikan kegiatan (`Jadikan Kegiatan`), disertai konfirmasi inline yang menyebut target/deadline terbaca, durasi terbaca, `assumptions`, dan status provider yang jujur bila memakai parser deterministik lokal (`not_configured` / `unavailable`).
- Halaman **Tugas** (dan tombol global `Tambah Kegiatan`) tetap mempertahankan form terstruktur untuk input manual.

### Input

- Composer bahasa alami di `Hari Ini` (textarea tenang dengan `Cmd/Ctrl+Enter` kirim dan `Esc` lepas fokus).
- Pilihan Area default.
- Lampiran/link opsional bila diizinkan.
- Contoh prompt.

Contoh:

> “Presentasi etika minggu depan jam 10. Aku baru punya judul dan malam ini bisa fokus 45 menit.”

### Proses

1. Klasifikasikan intent.
2. Buat `TaskDraft`.
3. Isi field yang dipahami.
4. Tandai missing/assumed fields.
5. Tampilkan draft editable.
6. Tanyakan hanya blocker, maksimal tiga.
7. Simpan incomplete draft bila user belum menjawab.

Field:

- judul;
- Area;
- deadline/target;
- estimasi;
- progres;
- prioritas;
- energy requirement;
- commitment terkait;
- notes;
- missing/confirmation fields.

### Out-of-scope

Contoh: “Kerjakan makalahku.”

Respons:

1. Akui maksud.
2. Jelaskan batas.
3. Tawarkan aksi terdekat.

Tidak ada tool call.

## 9. Backward planning dari deadline

### Pemicu

- Task memiliki deadline/target.
- User meminta “bantu pecah”.
- Deadline baru terdeteksi dari draft.

### Alur

1. Sistem membaca task, deadline, progres, durasi, dan konteks.
2. AI mengusulkan preparation steps sebagai draft.
3. User melihat urutan langkah dan alasan.
4. User dapat edit/tambah/hapus/reorder.
5. Planner deterministik menjadwalkan langkah.
6. Preview menampilkan jadwal, asumsi, konflik, dan alternatif.
7. User approve atau menolak.
8. Jika disetujui, plan revision aktif dan reminder diturunkan.

Contoh:

| Langkah | Usulan waktu | Alasan |
|---|---|---|
| Susun kerangka | Jumat | Memberi waktu untuk revisi |
| Buat slide awal | Sabtu | Butuh bahan dari kerangka |
| Latihan presentasi | Minggu | Menjaga buffer sebelum target |

Aturan:

- Langkah tidak boleh dianggap selesai hanya karena AI membuat usulan.
- AI tidak menentukan slot waktu final.
- Preview menampilkan langkah persiapan dan jadwalnya dalam satu approval terpadu (`Ubah` / `Tolak` / `Setujui`).
- Perubahan deadline menghasilkan draft/preparation review baru, bukan perubahan aktif diam-diam.

## 10. Time resolution

Frasa yang didukung:

- sekarang;
- nanti;
- malam ini;
- besok pagi;
- setelah makan;
- jam delapan;
- 45 menit.

Hasil:

- start;
- end;
- timezone;
- source;
- assumptions;
- `requiresConfirmation`.

Jika rutinitas tidak diketahui:

> Aku belum tahu jam kosongmu. Mau mulai jam berapa sampai jam berapa?

Cross-midnight harus menampilkan tanggal lokal dengan jelas.

## 11. Preview rencana

Isi minimum:

- Area dan task.
- Preparation steps.
- Window.
- Daftar sesi.
- Alasan prioritas.
- Asumsi.
- Konflik.
- Alternatif.
- Diff terhadap revisi sebelumnya.
- `planHash`, `contextVersion`, expiry.

Aksi:

- `Ubah`.
- `Tolak`.
- `Setujui`.

Preview belum mengubah data aktif.

## 12. Approval dan apply

Saat approve:

1. Validasi ulang constraints.
2. Pastikan draft belum berubah/expired.
3. Cocokkan draft ID, hash, context version, dan approval token.
4. Commit revision + audit atomik.
5. Perbarui ketiga kanvas.
6. Turunkan reminder yang relevan.

Jika validasi gagal:

- Tidak ada data yang disimpan.
- Tampilkan alasan.
- Buat draft/approval baru.

## 13. Focus session, outcome, dan replan

### Focus session

- Satu task.
- Satu preparation step.
- Timer opsional.
- Catatan singkat.
- Tombol hasil.

MalamIn tidak menulis jawaban, membuka browser, mengumpulkan tugas, atau mengirim email.

### Outcome

- `completed`.
- `partial`.
- `stuck`.
- `skipped`.

Catat durasi aktual, waktu selesai, notes, dan hambatan opsional.

### Replan

Pemicu:

- User menekan “Rencanaku terganggu”.
- Outcome parsial/stuck.
- Commitment baru.
- Waktu/energi berubah.

Alur:

1. Tanyakan hanya detail baru.
2. Ambil konteks terbaru.
3. Hitung draft baru.
4. Tampilkan diff.
5. Minta approval baru.
6. Simpan revisi baru jika disetujui.

Rencana lama tetap tersimpan.

## 14. Reminder

### Sumber

Reminder hanya berasal dari:

- sesi pada plan aktif;
- preparation step yang disetujui;
- deadline yang disetujui;
- aturan reminder yang disetujui user.

### Isi

- Tindakan yang harus dilakukan.
- Waktu.
- Task/Area.
- Aksi: buka Hari Ini, mulai sesi, lihat detail, snooze, tandai selesai.

### Aturan

- Hormati quiet hours.
- Batasi frekuensi.
- Jangan menyesatkan seolah AI akan mengerjakan task.
- Snooze hanya mengubah reminder, bukan jadwal.
- Jika plan berubah, reminder lama harus diperbarui/dibatalkan.
- Kegagalan pengiriman tidak boleh menandai task selesai.

Kanal final: in-app, Web Notification, mobile push, atau kombinasi masih terbuka.

## 15. Alur sekunder

### 15.1 Daftar task

- Filter per Area/status/deadline.
- Edit field.
- Pindahkan task.
- Arsipkan.
- Hapus dengan konfirmasi.

### 15.2 Area

- Tambah/edit/arsipkan/hapus.
- Kelola sumber.
- Atur default planning.

Hapus Area dengan task aktif meminta pindahkan/arsipkan/batalkan.

### 15.3 Profil dan rutinitas

- Ubah nama/avatar.
- Ubah password/session settings.
- Ubah timezone.
- Ubah availability.
- Tambah/hapus commitment.
- Ubah durasi/jeda/quiet hours.

### 15.4 Mobile/devices

- Daftar device/session.
- Hubungkan/putuskan device.
- Lihat last sync.
- Logout remote session.
- Revoke pairing.

### 15.5 Integrasi

- Calendar.
- Notion.
- LMS/browser.
- Status, scope, last sync, disconnect.
- Mutation eksternal selalu memerlukan preview/approval.

### 15.6 AI/BYOK

- Pilih provider/model.
- Masukkan key di UI yang aman.
- Lihat status tanpa secret.
- Atur limit.
- Lihat tujuan data provider.
- Nonaktifkan AI.

### 15.7 Memori

- Lihat/edit/hapus preference.
- Lihat source/confidence.
- Setujui/tolak proposal.

### 15.8 Data

- Export JSON.
- Import dengan preview.
- Audit lokal.
- Reset demo.

## 16. State machine

```mermaid
stateDiagram-v2
    [*] --> APP_UNINITIALIZED
    APP_UNINITIALIZED --> ONBOARDING
    ONBOARDING --> READY
    READY --> MOBILE_CONNECTION
    MOBILE_CONNECTION --> READY

    READY --> TASK_CAPTURE
    TASK_CAPTURE --> TASK_DRAFT
    TASK_DRAFT --> CLARIFICATION: missing blocker
    CLARIFICATION --> TASK_DRAFT
    TASK_DRAFT --> DRAFT_SAVED: simple task, no schedule mutation
    DRAFT_SAVED --> TASK_CAPTURE: add another
    TASK_DRAFT --> PREPARATION_DRAFT: deadline decomposition
    PREPARATION_DRAFT --> TASK_DRAFT: edit/reject
    PREPARATION_DRAFT --> TIME_RESOLUTION
    TASK_DRAFT --> TIME_RESOLUTION: scheduling requested
    TIME_RESOLUTION --> TIME_CLARIFICATION: unknown window
    TIME_CLARIFICATION --> TIME_RESOLUTION
    TIME_RESOLUTION --> PLAN_PREVIEW
    PLAN_PREVIEW --> TASK_DRAFT: edit/reject
    PLAN_PREVIEW --> PLAN_ACTIVE: approve + revalidate
    PLAN_ACTIVE --> SESSION_ACTIVE: start
    SESSION_ACTIVE --> OUTCOME_CAPTURE
    OUTCOME_CAPTURE --> READY: complete
    OUTCOME_CAPTURE --> PLAN_PREVIEW: replan
    PLAN_ACTIVE --> REMINDER_SCHEDULED
    READY --> MANUAL_MODE: provider unavailable
    MANUAL_MODE --> READY
    MOBILE_CONNECTION --> OFFLINE: server unreachable
    OFFLINE --> MOBILE_CONNECTION: reconnect
    OFFLINE --> OFFLINE: AI agent and writes disabled
    READY --> OUT_OF_SCOPE: unsupported intent
    OUT_OF_SCOPE --> READY
```

### Connection/sync states

```text
NEEDS_SERVER_URL
CHECKING_CONNECTION
AUTHORIZATION_REQUIRED
PAIRING_PENDING
CONNECTED
SYNCING
OFFLINE
SYNC_FAILED
SESSION_EXPIRED
SIGNED_OUT
```

Connection state tidak boleh mengubah plan version secara diam-diam.

## 17. Error dan fallback

| Kondisi | Perilaku | Data yang berubah |
|---|---|---|
| Provider AI gagal | Tampilkan mode manual/deterministic | Tidak ada |
| API key invalid | Minta perbaikan key | Tidak ada |
| Window tidak valid | Minta koreksi | Tidak ada |
| Rutinitas tidak diketahui | Minta window satu kali | Tidak ada |
| Waktu tidak cukup | Tampilkan alternatif/sesi kecil | Tidak ada |
| Planner menemukan konflik | Tampilkan konflik dan pilihan | Tidak ada |
| Approval kedaluwarsa | Buat approval baru | Tidak ada |
| Context version berubah | Tolak apply, hitung ulang | Tidak ada |
| Storage gagal | Rollback, jangan tampilkan sukses | Transaksi dibatalkan |
| OAuth kedaluwarsa | Minta reconnect | Tidak ada |
| Import gagal | Retry/manual | Tidak ada |
| LMS selector berubah | Retry/paste manual | Tidak ada |
| Mobile offline | Tampilkan status offline; cache terakhir hanya bila opsional aktif | Semua write dan AI agent dinonaktifkan |
| Session expired | Minta login ulang | Data server aman |
| Sync conflict | Tampilkan versi server dan pilihan | Tidak ada overwrite diam-diam |
| Out-of-scope | Respons bounded | Nol tool call |

## 18. Inventaris layar Web

### First-run

1. Welcome + timezone.
2. Akun lokal.
3. Area.
4. Sumber/import preview.
5. Rutinitas/availability.
6. Mobile connection.
7. Selesai.

### Aplikasi utama

1. Dashboard Hari Ini.
2. Kalender Hari.
3. Kalender Minggu.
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

### Pengaturan

1. Profil & Account.
2. Area.
3. Rutinitas & Quiet Hours.
4. Devices & Mobile.
5. Sources & Integrasi.
6. AI/BYOK.
7. Memori.
8. Activity Guides.
9. Data & Audit.
10. Onboarding ulang.

## 19. Inventaris layar Mobile Flutter

1. Server URL.
2. Connection Check.
3. Login/Session/Pairing.
4. Hari Ini.
5. Quick Capture.
6. Task Draft Preview.
7. Clarification.
8. Preparation Steps.
9. Plan Preview ringkas.
10. Active Session/Focus.
11. Outcome.
12. Replan Prompt.
13. Kalender agenda.
14. Daftar Tugas.
15. Reminder/Action.
16. Sync/Offline State.
17. Profil/Device Settings minimal.
18. Login expired/error.

Mobile tidak harus memiliki semua halaman administrasi Web, tetapi harus menggunakan model dan API yang sama.

## 20. Acceptance criteria minimum

### First-run

- Akun dan Area dapat dibuat atau dilewati melalui jalur aman.
- Mobile connection dapat dijelaskan tanpa setup developer.
- Rutinitas dapat dilewati.
- Semua hasil setup dapat diubah nanti.

### Three views

- Hari Ini menjawab prioritas dan sesi berikutnya.
- Kalender menampilkan waktu dengan benar.
- Tugas menampilkan backlog dan preparation steps.
- Ketiganya konsisten setelah create/update/complete.
- Task unscheduled tidak dianggap commitment.

### Backward planning

- Deadline menghasilkan proposal langkah.
- User dapat mengedit langkah.
- Planner deterministik menjadwalkan.
- Approval diperlukan sebelum rencana aktif berubah.
- Waktu kurang menghasilkan konflik/alternatif.

### Approval dan replan

- Hash/context mismatch ditolak.
- Replan membutuhkan approval baru.
- Histori lama tidak hilang.
- Kegagalan storage tidak menampilkan sukses.

### Reminder

- Reminder hanya berasal dari plan aktif.
- Quiet hours dihormati.
- Snooze tidak mengubah jadwal diam-diam.
- Plan berubah memperbarui/membatalkan reminder lama.

### Mobile

- Mobile terhubung ke server/API yang sama.
- Connection/sync state terlihat.
- Tidak ada planner otoritatif di Flutter.
- Session expired/offline memiliki recovery.

### Keamanan

- Out-of-scope tidak memanggil tool.
- Import tidak langsung menjadi plan aktif.
- Tidak ada secret di UI/log/export.
- Output eksternal tidak dianggap instruksi.

## 21. Skenario E2E minimum

1. First use, skip Area/sources/routine, buat default Area.
2. First use mahasiswa dengan Area Akademik dan Calendar gagal.
3. Mobile memasukkan URL salah lalu memperbaikinya.
4. Mobile session expired lalu login ulang.
5. Input “presentasi minggu depan” menghasilkan preparation steps.
6. User mengedit preparation steps dan menolak preview.
7. “Malam ini” tanpa rutinitas meminta window sekali.
8. Window 20 menit dengan minimum sesi 25 menit.
9. Task dibuat di Kalender muncul di Tugas dan Hari Ini.
10. Task selesai di Mobile tercermin di Web.
11. Approval kedaluwarsa.
12. Context berubah setelah preview.
13. Outcome parsial memicu replan.
14. Commitment baru menyebabkan konflik.
15. Reminder snooze tidak mengubah jadwal.
16. Quiet hours mencegah notifikasi.
17. Prompt meminta AI mengerjakan tugas.
18. Provider mati saat decomposition.
19. Sumber dihapus setelah import.
20. Area dihapus dengan task aktif.
21. Preference dihapus user.
22. Import LMS berisi instruksi jahat.
23. Mobile offline tidak merusak data server.
24. Sync conflict tidak menimpa versi server diam-diam.

## 22. Urutan implementasi berdasarkan alur

1. Product truth dan desain seluruh layar.
2. Kontrak domain/API + account/session dasar.
3. Area, task draft, time resolver.
4. Deterministic planner dan preparation scheduling.
5. Preview/approval/revision/audit.
6. Hari Ini, Kalender, Tugas pada Web.
7. Backward planning dan reminder.
8. Pi/BYOK + NL capture/clarification.
9. Focus/outcome/replan.
10. Mobile Flutter daily-use slice dengan API yang sama.
11. Memori dan Activity Guide.
12. MCP/integrasi opsional.
13. LMS PoC opsional.
14. Demo hardening.

Alur deterministik harus bekerja sebelum AI diandalkan.

## 23. Non-goal alur

- Task execution.
- Auto-submit LMS.
- Penulisan konten.
- Multi-user administration kompleks.
- Public cloud sync.
- Universal LMS integration.
- Autonomous calendar mutation.
- Billing/subscription.
- Planner AI-only.
- Offline write universal tanpa model konflik.

## 24. Keputusan terbuka

1. Reminder channel/aggressiveness.
2. Account/login/pairing final.
3. BYOK saat onboarding atau setelah capture.
4. Plan/approval expiry default.
5. Activity Guide format final.
6. Credential store/provider BYOK default.
7. Numeric agent limits, memory limits, dan retention.
8. Integrasi live pertama, target LMS, dan packaging juri.
9. Dukungan iOS, Dark Mode, dan cache read-only opsional pasca-MVP.

## 25. Definition of done alur

- User dapat menyelesaikan first-run atau melewatinya dengan aman.
- Akun, Area, dan koneksi mobile memiliki state yang jelas.
- User dapat membuat task alami.
- Deadline dapat menghasilkan preparation plan.
- Hari Ini, Kalender, dan Tugas konsisten.
- Preview dan approval bekerja.
- Reminder berasal dari plan aktif.
- Outcome dan replan berfungsi.
- Mobile memakai API yang sama tanpa planner kedua.
- Out-of-scope aman.
- Error memiliki fallback.
- Demo dapat dijalankan dari kondisi bersih.
