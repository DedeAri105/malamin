# MalamIn — Application Flow Plan

- **Status:** kontrak alur terkini
- **Tanggal:** 26 November 2026
- **Fokus:** pengalaman user di Web dan Mobile Flutter
- **Backend:** Bun 1.4.x + Fastify + `bun:sqlite`
- **Acuan:** [PRD](PRD.md), [Product Design](PRODUCT_DESIGN.md), [Technical Requirements](TECHNICAL_REQUIREMENTS.md)

## 1. Tujuan dokumen

Dokumen ini menjadi acuan urutan layar, state, percabangan, dan acceptance criteria sebelum desain/implementasi.

Dokumen ini menjawab:

- Apa yang user lakukan saat pertama membuka MalamIn?
- Bagaimana akun, rutinitas, dan mobile connection dibuat?
- Bagaimana Hari Ini, Kalender, dan Tugas terhubung?
- Bagaimana deadline menjadi langkah persiapan?
- Bagaimana preview, approval, reminder, outcome, dan replan bekerja?
- Apa yang terjadi saat AI, integrasi, server, atau jaringan gagal?

## 2. Batas setup aplikasi dan penggunaan aplikasi

### Termasuk alur penggunaan

- First-run wizard di dalam aplikasi.
- Pembuatan akun lokal.
- Rutinitas planning (opsional/skippable).
- Koneksi mobile ke server (opsional).
- Capture task, backward planning, preview, approval, sesi, outcome, replan.
- Pengaturan reminder, integrasi (di `Pengaturan`), AI/BYOK, memori, dan data.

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
8. AI menulis kandidat jadwal; kode memvalidasi dan approval mengaktifkan rencana, dengan fallback deterministik.
9. Perubahan rencana berisiko melalui preview + approval; penambahan aman tanpa konflik dapat auto-apply dengan Undo.
10. Reminder berasal dari rencana yang sudah disetujui.
11. Mobile adalah client, bukan scheduler kedua.
12. Error selalu memiliki langkah pemulihan.

## 4. Peta alur tingkat tinggi

```mermaid
flowchart TD
    START[First open Web] --> WELCOME[Welcome + bahasa + timezone]
    WELCOME --> ACCOUNT[Akun lokal]
    ACCOUNT --> ROUTINE[Rutinitas/availability skippable]
    ROUTINE --> MOBILE_WIZ[Koneksi mobile opsional]
    MOBILE_WIZ --> READY[Ready]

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

Web M1 memakai alur account-aware: bila server belum memiliki akun, layar awal langsung menampilkan form **Buat Akun Lokal** tanpa pemilih mode; setelah akun ada, layar hanya menampilkan **Masuk ke Akun Lokal**. Catatan cookie/token di bawah form tidak ditampilkan. Desain tetap harus menyediakan state session, logout, dan expired session.

### 5.3 Langkah 2 — Rutinitas planning (skippable)

Pertanyaan minimum:

- Jam tidur/bangun.
- Availability mingguan.
- Commitment tetap.
- Durasi sesi dan jeda.
- Quiet hours reminder.

*(Catatan: fitur energi/beban kognitif dihapus dari UX dan agen; kolom DB legacy tetap ada bernilai default `"medium"` tanpa migrasi.)*

Jika dilewati:

- Jangan menganggap user tanpa komitmen.
- Saat planning, minta window satu kali.
- Jangan menjadikan window satu kali sebagai preference permanen tanpa approval.

### 5.4 Langkah 3 — Koneksi mobile opsional

- QR / URL server dan panduan koneksi singkat ke server lokal.
- Dapat dilewati dan dihubungkan nanti dari `Pengaturan -> Mobile & Devices`.

### 5.5 Langkah 4 — Selesai

Isi:

- Ringkasan akun dan rutinitas (jika diisi).
- Catatan bahwa sumber/integrasi dan AI/BYOK dapat diatur kapan saja di `Pengaturan`.
- Tombol `Tambah kegiatan pertama`.
- Tombol `Buka Hari Ini`.
- Rekomendasi opsional seperti Calendar/BYOK.

Acceptance:

- Onboarding selesai dan tidak muncul tiap kali dibuka.
- Dapat dibuka ulang dari pengaturan.
- User langsung diarahkan ke Hari Ini.

## 6. Koneksi Mobile Flutter

### Tujuan

Mobile dan Web membaca/mengubah data yang sama melalui server/API.

Kontrak teknis Mobile ada di [`mobile/README.md`](mobile/README.md). QR pairing one-time challenge adalah jalur utama; PIN manual tetap tersedia.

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

Struktur navigasi Web mencakup lima bagian utama: `Hari Ini`, `Kalender`, `Tugas`, `Asisten`, dan `Pengaturan` (`Rutinitas & Jam Sibuk` serta `AI` berada sebagai tab di dalam `Pengaturan`). Pengelolaan **Jadwal Tetap/Komitmen** berada di Kalender; Pengaturan hanya mengatur rutinitas dan jam sibuk. Ketiga kanvas utama (`Hari Ini`, `Kalender`, `Tugas`) harus memakai task, plan, dan status yang sama.

### 7.1 Dashboard Hari Ini

Tujuan: menjawab “hari ini ngapain?”.

Isi:

- Composer bahasa alami (`Tangkap kegiatan dengan bahasa alami` → `Buat Draft`) sebagai pintu masuk utama penangkapan kegiatan.
- Tanggal, waktu, timezone, connection/sync state.
- Ringkasan prioritas.
- Sesi berikutnya.
- Hanya sesi yang sedang berlangsung atau belum berakhir; sesi dengan `end_at` yang sudah lewat tidak ditampilkan dan tidak dihitung pada progres Hari Ini, tetapi tetap tersimpan di histori Kalender.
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

- Pilihan hari/minggu (desktop memakai grid mingguan penuh; viewport mobile `< lg` / `< 1024px` default ke tampilan agenda harian + strip 7-hari).
- Grid mingguan desktop memakai seluruh lebar area utama, bukan kolom konten sempit. Blok sesi dan komitmen memakai pola Google Calendar: baris waktu kecil, lalu judul yang boleh membungkus hingga dua baris agar informasi utama tidak terpotong.
- Commitment.
- Sesi rencana. Label utama memakai judul langkah persiapan; judul task tampil sebagai konteks sekunder `Kegiatan: …`. Bila sesi tidak punya langkah, judul task menjadi label utama.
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

- Filter `Tag`/status/deadline.
- Task aktif dan draft.
- Preparation steps.
- Progres.
- Sumber/last sync.
- Aksi ubah, selesaikan, arsip.

Aksi siklus hidup:

- **Ubah** membuka form field yang didukung backend: judul, tag (`tags: string[]`), deadline, estimasi durasi, prioritas, dan catatan. Perubahan deadline, estimasi, atau prioritas menaikkan `context_version` sehingga preview/approval lama tidak berlaku; perubahan judul, tag, atau catatan tidak menaikkannya.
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
- Setelah capture berhasil (`draft_created`), pengguna tetap di **Hari Ini** dan melihat konfirmasi inline bahwa draft sudah tersimpan tetapi belum dijadwalkan. Konfirmasi menyebut target/deadline terbaca, durasi terbaca, `assumptions`, status provider yang jujur (`not_configured` / `unavailable`), serta aksi `Buka Draft` dan `Siapkan Rencana`. `Siapkan Rencana` melakukan stage draft lalu membuka preview; navigasi ke Tugas hanya terjadi jika user memilih `Buka Draft`.
- Input dengan rentang eksplisit (ujian, interview, presentasi, seminar, atau acara lain) membuat **komitmen Kalender** otomatis bila bebas konflik. Task persiapan terhubung memakai `commitment_id` dan deadline = jam mulai acara, sehingga planner tidak menjadwalkan persiapan di tengah acara. Planning Plan langsung dibuka; jadwal persiapan tetap menunggu approval. Konfirmasi menyediakan `Undo blok kalender` dengan proteksi context version.
- Saat provider aktif, capture memakai popup agen AI. Popup klarifikasi mengirim jawaban kembali ke model; popup proposal menampilkan judul, rentang, langkah, dan catatan. Bila model menahapkan `stage_task` lebih dulu pada acara berjadwal, server memberi satu turn tambahan agar `propose_preparation_plan` sempat dipanggil sebelum draft difinalkan; keputusan tetap milik model, dan acara tetap boleh berakhir tanpa langkah. Setelah user setuju, agen memanggil tool `commit_capture_plan`; server memvalidasi konflik dan menyimpan secara atomik. Bila penyimpanan ditolak (misalnya rentang sudah terisi atau kegiatan yang sama sudah ada), pesan error menyebut penyebab sebenarnya dengan kode `CONSTRAINT_VIOLATION`, bukan laporan palsu bahwa agen tidak memanggil tool. Tidak ada input deterministik atas nama agen.
- Halaman **Tugas** (dan tombol global `Tambah Kegiatan`) tetap mempertahankan form terstruktur untuk input manual.
- *Alur M4.5 Phase B/C + Smart Auto:* selain composer tenang di `Hari Ini`, tersedia panel/halaman khusus `'Asisten'` dengan sesi konsultasi persisten di SQLite lokal (export JSON bebas secret dan hapus dengan konfirmasi). Mode default `Smart Auto + Undo` menerapkan aksi aman tanpa konflik; aksi berisiko muncul sebagai **diff approval cards** (`Menunggu Persetujuan` → `Setujui Perubahan` atau `Tolak`). Mode `Konfirmasi Semua` memaksa semua perubahan menunggu approval.

### Input

- Composer bahasa alami di `Hari Ini` (textarea tenang yang mendukung `Enter` kirim, `Shift+Enter` baris baru, dan `Esc` lepas fokus; pada input jawaban klarifikasi, `Enter` mengirim jawaban).
- Tag opsional (`tags: string[]`, lowercase, maks. 8/task).
- Lampiran/link opsional bila diizinkan.
- Contoh prompt.

Contoh:

> “Presentasi etika minggu depan jam 10. Aku baru punya judul dan malam ini bisa fokus 45 menit.”

### Proses

1. Klasifikasikan intent.
2. Buat `TaskDraft`.
3. Isi field yang dipahami.
4. Tandai missing/assumed fields.
5. Simpan proposal langkah persiapan hanya jika agent secara eksplisit mengajukannya (`0..N` langkah sesuai kompleksitas tugas). Goal berjadwal seperti ujian/interview/presentasi biasanya memakai langkah persiapan; acara tetap tanpa persiapan dan todo sederhana boleh `0` langkah. Template tidak disuntikkan otomatis.
6. Tampilkan draft editable.
7. Tanyakan hanya blocker, maksimal tiga (dengan chip opsi klik-pilih di atas input teks kustom sebagai fallback bila server mengirim `options`).
8. Simpan incomplete draft bila user belum menjawab.

Saat client meminta streaming (`?stream=true`), server mengirim event SSE aktivitas nyata (`activity`), langkah tool (`step`), teks (`text`), dan — untuk model reasoning yang mendukung — stream `thinking` sementara (yang hanya disimpan di state UI in-memory dan tidak pernah disimpan ke DB atau raw audit log; argumen tool sensitif tetap tidak dikirim). Timeout 90 detik tidak membuang draft AI yang sudah valid; status `partial` menjelaskan bahwa finalisasi belum selesai.

Selama menunggu, composer menampilkan kartu proses `CaptureThinkingCard` (status `role="status"`, orb berdenyut, hitungan detik, frasa yang berganti sesuai `activity`, dan skeleton bar shimmer) sehingga user tahu AI benar-benar berjalan; jalur agen capture memang belum streaming, jadi animasi ini yang menjadi umpan balik utama. Reduced motion dihormati lewat aturan global.

Field:

- judul;
- tag (`tags: string[]`);
- deadline/target;
- estimasi;
- progres;
- prioritas;
- commitment terkait;
- notes;
- missing/confirmation fields.

*(Fitur energi dihapus dari UX dan agen; kolom DB legacy `energy_requirement` tetap bernilai default `"medium"` tanpa migrasi.)*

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
2. AI mengusulkan preparation steps adaptif `0..N` hanya bila memang diperlukan dan secara eksplisit. Tanpa usulan AI, langkah dimulai dari `0`; template deterministik tidak dimuat otomatis.
3. User melihat urutan langkah dan alasan (pada tahap persiapan preview, langkah dapat dibiarkan kosong `"Tanpa langkah persiapan — dijadwalkan sebagai satu blok"`, ditambah/diedit, atau diisi lewat aksi eksplisit `Gunakan template standar`).
4. User dapat edit/tambah/hapus/reorder, atau menulis permintaan lalu menekan `Minta AI buatkan rencana`. Teks kosong memakai “Tolong buatkan rencananya”.
5. Planning Plan meminta AI author kandidat jadwal (`planning_mode: "auto"`); bila provider/kandidat gagal, server memakai planner deterministik dan menampilkan asumsi fallback. Mode manual `"deterministic"` tetap tersedia. UI memakai satu halaman `Usulan Rencana` dengan linimasa padat, langkah persiapan yang bisa dilipat, serta `Minta AI ubah` (chip atau instruksi bebas via `planning_note`). Revisi eksplisit memakai `planning_mode: "ai"` dan memperluas jendela sampai tenggat (maksimal 7 hari) agar sesi bisa tersebar; kegagalan AI tampil sebagai error actionable, bukan draft deterministik yang penuh konflik. Badge membedakan `Direncanakan AI` dan `Fallback deterministik`, dan proses penyusunan menampilkan status bertahap. Revisi AI dari UI mengirim ulang distribusi dan pin yang sedang dipilih; `request_changes` API mewarisi field yang tidak dikirim. Bila task baru berprioritas tinggi dan task aktif lain punya tenggat lebih longgar, server ikut menjadwalkan ulang maksimal satu task tersebut dalam draft yang sama agar task mendesak tetap mendapat slot; approval/hash/context/apply/Undo tidak berubah.
6. Preview menampilkan jadwal, sumber planning (`Direncanakan AI`/`Mode deterministik`), asumsi, konflik, alternatif, pilihan distribusi dengan aksi `Sebar ulang`, dan kontrol edit manual jam per jadwal.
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
- AI menulis kandidat slot, bukan jadwal aktif; kode memvalidasi constraint dan user memberi approval.
- Preview menampilkan langkah persiapan dan jadwalnya dalam satu approval terpadu (`Ubah` / `Tolak` / `Setujui`).
- Perubahan deadline menghasilkan draft/preparation review baru, bukan perubahan aktif diam-diam.

## 10. Time resolution

Frasa yang didukung:

- sekarang;
- nanti;
- malam ini;
- besok pagi;
- besok `<hari>` / `<hari> besok` (idiom tanggal Indonesia, mis. “besok Jumat” / “Jumat besok”, diselesaikan deterministik ke hari target terdekat tanpa dianggap konflik);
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

- Task dan tag terkait.
- Preparation steps (`0..N` langkah).
- Window (otomatis diperluas bila user memilih jadwal manual di luar rentang awal).
- Ringkasan rencana netral (`"Rencana: dicicil di N hari"` atau `"Rencana: sekaligus di 1 hari"`) dan kontrol `Distribusi jadwal`: `Otomatis`, `Hari yang sama`, atau `Sebar beberapa hari`. Energi tetap tidak ditampilkan.
- Daftar sesi beserta kontrol edit tanggal/jam mulai langsung per jadwal (`session_overrides` / `pinned_sessions`):
  - Sesi yang diubah manual mendapat lencana `"Diatur manual"` dan tombol `"Kembalikan otomatis"` untuk melepaskan pin.
  - Bentrokan pada jadwal pilihan manual memunculkan peringatan non-blocking `PINNED_CONFLICT`.
- Alasan prioritas.
- Asumsi.
- Konflik (blocking maupun warning) dan alternatif (termasuk tombol bantu reschedule lewat Asisten bila penuh/bentrok).
- Diff terhadap revisi sebelumnya.
- `planHash`, `contextVersion`, expiry.

Aksi:

- `Ubah`.
- `Terapkan perubahan jam` (ketika ada suntingan manual `session_overrides` yang belum dihitung ulang).
- `Sebar ulang` setelah memilih `Distribusi jadwal` (`Otomatis`, `Hari yang sama`, atau `Sebar beberapa hari`); pin yang ada dipertahankan.
- `Tolak`.
- `Setujui Rencana`.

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
- Satu preparation step bila dipilih dari sesi rencana; kegiatan tanpa sesi kalender juga dapat difokuskan.
- Timer berjalan di panel Hari Ini, termasuk setelah reload.
- Catatan singkat.
- Tombol hasil.

Implementasi Web memakai `POST /v1/focus-sessions` dan hanya mengizinkan satu sesi aktif per akun. Menjalankan timer tidak mengubah status Task maupun jadwal.

MalamIn tidak menulis jawaban, membuka browser, mengumpulkan tugas, atau mengirim email.

### Outcome

- `completed`.
- `partial`.
- `stuck`.
- `skipped`.

Catat durasi aktual, waktu selesai, notes, dan hambatan opsional. `POST /v1/focus-sessions/{id}/finish` menyimpan FocusSession dan Outcome; `GET /v1/outcomes` menyediakan riwayat. Outcome tidak otomatis mengubah status Task atau PlanRevision.

Outcome `partial`/`stuck` menampilkan tawaran `Susun ulang rencana`. Replan memakai `POST /v1/replans`, menampilkan draft diff yang sama dengan Planning Plan, dan tetap memerlukan approval baru.

### Replan

Pemicu:

- User menekan “Rencanaku terganggu”.
- Outcome parsial/stuck.
- Commitment baru.
- Waktu/komitmen berubah.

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
- Task/tag terkait.
- Aksi: buka Hari Ini, mulai sesi, lihat detail, snooze, tandai selesai.

### Aturan

- Hormati quiet hours.
- Batasi frekuensi.
- Jangan menyesatkan seolah AI akan mengerjakan task.
- Snooze hanya mengubah reminder, bukan jadwal.
- Jika plan berubah, reminder lama harus diperbarui/dibatalkan.
- Kegagalan pengiriman tidak boleh menandai task selesai.

Web menampilkan **Pengingat** di Hari Ini untuk reminder aktif dalam 7 hari ke depan. Aksi `Tunda 10 mnt` dan `Tutup` memakai endpoint snooze/dismiss; keduanya tidak mengubah jadwal. Kanal final: in-app, Web Notification, mobile push, atau kombinasi masih terbuka.

Riwayat rencana minimal tersedia di Hari Ini: revisi aktif dan revisi yang digantikan, beserta jumlah sesi dan waktu dibuat.

## 15. Alur sekunder

### 15.1 Daftar task

- Filter per `Tag`/status/deadline.
- Edit field (termasuk `tags`).
- Arsipkan.
- Hapus dengan konfirmasi.

### 15.2 Profil dan rutinitas (di `Pengaturan`)

- Ubah nama/avatar.
- Ubah password/session settings.
- Ubah timezone.
- Ubah availability.
- Tambah/hapus commitment.
- Ubah durasi/jeda/quiet hours.

### 15.3 Mobile/devices

- Daftar device/session.
- Hubungkan/putuskan device.
- Lihat last sync.
- Logout remote session.
- Revoke pairing.

### 15.4 Integrasi (di `Pengaturan`)

- Calendar.
- Notion.
- LMS/browser.
- Status (`not_connected`, `authorization_required`, `connecting`, `importing`, `ready`, `error`, `disconnected`), scope, last sync, preview import sebagai draft, disconnect.
- Mutation eksternal selalu memerlukan preview/approval.

### 15.5 AI/BYOK (tab `AI` di `Pengaturan`)

- Pilih provider/model.
- Masukkan key di UI yang aman.
- Lihat status tanpa secret.
- Atur limit.
- Lihat tujuan data provider.
- Nonaktifkan AI.

### 15.6 Memori

- Lihat/edit/hapus preference.
- Lihat source/confidence.
- Setujui/tolak proposal.

### 15.7 Data

- Export JSON.
- Import dengan preview.
- Audit lokal.
- Reset demo.

### 15.8 Panel Asisten Konsultasi (M4.5 Phase B & Phase C)

- Tata letak chat **viewport-locked** dengan daftar percakapan di samping (atau drawer lipat di mobile), area thread yang menggulir internal beserta tombol mengambang `↓ Pesan terbaru` saat user menggulir ke atas, serta sticky bottom composer (`Enter` kirim, `Shift+Enter` baris baru, `Esc` lepas fokus).
- Membuat, membuka, dan mengelola sesi konsultasi persisten di SQLite lokal.
- Mengirim pesan konsultasi dengan SSE streaming (`activity`, `step`, `text`, `thinking`):
  - Panel `"Lihat proses"` (`AgentThinkingPanel`) tersembunyi secara default baik saat proses berjalan (`Berpikir · N dtk`) maupun setelah selesai (`Berpikir selama N dtk · Lihat proses`), berisi timeline langkah tool (`step`) dan stream `thinking` sementara (tidak pernah disimpan ke DB/raw audit log; hanya `thinking_chars` yang diaudit).
  - Untuk model non-reasoning, panel menampilkan catatan jujur: `"Model ini tidak menampilkan proses berpikir; berikut langkah yang dijalankan."`
  - Out-of-scope tetap mendapat respons bounded dengan nol tool call.
- Tombol **Retry (`Coba lagi`)**: tersedia pada balasan asisten terakhir (mengirim `retry_of_message_id` untuk mengulang jawaban tanpa proposal `approved`; ditolak `409` jika sudah ada perubahan yang disetujui) dan pada `ErrorBanner` saat pengiriman gagal.
- Mode eksekusi dapat dipilih di composer: `Smart Auto + Undo` (default) atau `Konfirmasi Semua`.
- Aksi aman (blok baru bebas konflik, komitmen baru bebas konflik, draf baru, edit non-jadwal, reschedule tanpa geser/hapus) langsung diterapkan server dan menampilkan status `Diterapkan Otomatis` + `Batalkan (Undo)`.
- Aksi berisiko (konflik, geser/hapus, arsip, rutinitas/komitmen lama, perubahan tenggat/estimasi/prioritas) selalu menjadi kartu diff `Menunggu Persetujuan` tanpa mutasi sebelum `Setujui Perubahan`/`Tolak`.
- Beberapa task dijadwalkan lewat satu `propose_plan_reschedule` dan satu `schedule_diff`; bila batch mengandung aksi berisiko, seluruh batch menunggu approval.
- Bila user hanya menyebut sebagian sesi, agen mengirim `session_ids`; hanya sesi itu yang dipindahkan dan sesi lain pada kegiatan yang sama tetap di tempat dan durasinya.
- Aktivitas tunggal berrentang eksplisit dari Asisten memakai `schedule_direct_block`, langsung tampil di Kalender tanpa deadline/preparation steps, dan tidak membuka Tugas/Plan Preview. Capture rentang eksplisit memakai jalur berbeda: komitmen Kalender + task persiapan terhubung + Planning Plan.
- Undo hanya tersedia saat proposal masih `approved` dan context version belum berubah; stale Undo menampilkan `CONTEXT_VERSION_CONFLICT` dan meminta muat ulang.
- Untuk usulan jadwal ulang, kartu menampilkan `schedule_diff` sebelum/sesudah (`Digeser`/`Baru`/`Dihapus`, bebas kata `"sesi"`, plus ringkasan jadwal yang tetap) serta tombol `Detail` yang membuka halaman **`ScheduleChangeDetailScreen`** (`Detail Perubahan Jadwal`). Di halaman detail tersebut user dapat mengubah waktu mulai per jadwal (`datetime-local`), menekan `Reset jam`, lalu menekan `Hitung ulang` (`POST /v1/assistant/proposals/:proposalId/revise`) sebelum menekan `Setujui Perubahan`.
- Export sesi ke JSON bebas secret dan hapus sesi dengan dialog konfirmasi destruktif.
- Meter konteks sesi di header menampilkan `terpakai/context window` dari prompt turn terakhir (input + cache read/write) beserta persentasenya. Di atas 75% meter berubah amber dan menyarankan `Sesi baru` karena riwayat yang dikirim ke provider dibatasi 16 pesan / 12.000 karakter sehingga sesi panjang perlu dipecah, bukan diringkas diam-diam.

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
| Provider AI gagal | Mode `auto` menampilkan fallback deterministik/asumsi; mode manual tetap tersedia | Tidak ada |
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

1. Welcome + bahasa + timezone.
2. Akun lokal.
3. Rutinitas/availability (skippable).
4. Mobile connection (opsional).
5. Selesai.

### Aplikasi utama

1. Dashboard Hari Ini.
2. Kalender Hari / Agenda Harian Mobile (`< 1024px` default + strip 7-hari).
3. Kalender Minggu (desktop).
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
18. Panel Asisten Konsultasi & Halaman Detail Perubahan Jadwal (`ScheduleChangeDetailScreen`, M4.5 Phase B & Phase C).

### Pengaturan

1. Profil & Account.
2. Rutinitas & Jam Sibuk (termasuk Quiet Hours). Jadwal Tetap dikelola dari Kalender.
3. AI/BYOK.
4. Devices & Mobile.
5. Sources & Integrasi.
6. Memori.
7. Activity Guides.
8. Data & Audit.
9. Onboarding ulang.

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

- Akun dapat dibuat dan langkah rutinitas/mobile dapat dilewati melalui jalur aman.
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
- AI author/validator atau planner deterministik menyusun jadwal.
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

1. First use, skip rutinitas dan mobile connection, langsung masuk Hari Ini.
2. First use mahasiswa dengan Calendar import gagal di Pengaturan -> fallback manual.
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
20. Tag dihapus atau diubah tanpa menghapus task aktif.
21. Preference dihapus user.
22. Import LMS berisi instruksi jahat.
23. Mobile offline tidak merusak data server.
24. Sync conflict tidak menimpa versi server diam-diam.

## 22. Urutan implementasi berdasarkan alur

1. Product truth dan desain seluruh layar.
2. Kontrak domain/API + account/session dasar.
3. Tag, task draft, time resolver.
4. Deterministic planner sebagai fondasi/fallback dan preparation scheduling; kemudian AI-led Planning Plan dengan validator reject-only.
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

Fallback deterministik/manual harus tetap bekerja sebelum AI diandalkan.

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
2. Implementasi endpoint QR pairing; desain one-time challenge + PIN fallback sudah diputuskan.
3. BYOK saat onboarding atau setelah capture.
4. Plan/approval expiry default.
5. Activity Guide format final.
6. Provider AI yang akan diuji live dengan akun nyata; credential store DPAPI/`MALAMIN_MASTER_KEY` dan katalog/default model sudah diputuskan.
7. Numeric agent limits, memory limits, dan retention.
8. Integrasi live pertama, target LMS, dan packaging juri.
9. Dukungan iOS, Dark Mode, dan cache read-only opsional pasca-MVP.

## 25. Definition of done alur

- User dapat menyelesaikan first-run atau melewatinya dengan aman.
- Akun, rutinitas, dan koneksi mobile memiliki state yang jelas.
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
