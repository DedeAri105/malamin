# MalamIn — Product Design

- **Status:** arahan desain terkini
- **Tanggal:** 26 November 2026
- **Arah visual:** tenang dan hangat
- **Platform:** Web responsif/PWA + Mobile Flutter
- **Backend:** Bun 1.4.x + Fastify + `bun:sqlite`
- **Acuan alur:** [APP_FLOW](APP_FLOW.md)

## 1. Inti pengalaman desain

MalamIn membantu user melihat rencana tanpa merasa ditenggelamkan administrasi.

Prinsip utama:

- User menulis; aplikasi mengisi.
- Hari Ini harus langsung menjawab apa yang perlu dilakukan.
- Kalender memberi konteks waktu.
- Tugas memberi konteks pekerjaan.
- Form panjang bukan jalur utama.
- AI mengusulkan, user mengedit, kode memvalidasi, user menyetujui.
- Aplikasi tidak berpura-pura mengerjakan task.

## 2. Information architecture

### Desktop/Web

```text
Sidebar (5 bagian utama)
├── Hari Ini
├── Kalender
├── Tugas
├── Asisten
└── Pengaturan
    ├── Akun & profil
    ├── Rutinitas & komitmen
    ├── AI/BYOK
    ├── Mobile & devices
    ├── Integrasi
    ├── Memori
    ├── Activity Guides
    └── Data & audit
```

Catatan M4.5 Phase B & Phase C: halaman `'Asisten'` menyediakan konsultasi AI persisten lokal (chat viewport-locked, stream proses berpikir `"Lihat proses"` tersembunyi default, tombol `Coba lagi`, `Enter` kirim / `Shift+Enter` baris baru) dan usulan perubahan pengaturan berbasis kartu persetujuan diff (*diff approval cards*: `Menunggu Persetujuan` → `Setujui Perubahan` / `Tolak`), termasuk kartu `schedule_diff` bebas kata `"sesi"` dan halaman detail `ScheduleChangeDetail` untuk edit manual waktu mulai.

Composer harus selalu mudah dijangkau melalui shortcut/tombol global.

### Mobile

Tab utama:

- Hari Ini.
- Kalender (default Agenda Harian + strip 7-hari pada viewport `< 1024px`).
- Tugas.
- Asisten.
- Pengaturan.

Quick capture berada sebagai aksi mengambang atau tombol utama, bukan form panjang.

## 3. Arah visual

### Kata kunci

- tenang;
- hangat;
- lapang;
- fokus;
- manusiawi;
- tidak seperti dashboard SaaS;
- familiar seperti kalender, tetapi lebih lembut.

### Palet awal

| Peran | Warna | Penggunaan |
|---|---|---|
| Canvas | warm-white `#FAF8F3` | Background utama |
| Surface | putih hangat `#FFFFFF` | Card/panel |
| Ink | navy lembut `#1F2933` | Teks utama |
| Muted | gray-cokelat `#6B7280` | Teks sekunder |
| Primary | deep teal/navy `#244B5A` | Aksi utama |
| Accent coral | `#E07A5F` | Deadline/prioritas hangat |
| Accent lime | `#A3B18A` | Selesai/progres positif |
| Warning | amber `#C58B2A` | Konflik/perlu perhatian |
| Border | `#E7E1D8` | Pemisah lembut |

Warna final ditetapkan setelah prototype. Jangan memakai gradient dekoratif, glow berlebihan, atau status yang hanya dibedakan warna.

### Tipografi

- Satu sans-serif readable dengan bobot terbatas.
- Heading jelas, body nyaman dibaca.
- Angka waktu mendapat perhatian khusus pada kalender.
- Tidak menggunakan uppercase tracked label secara berlebihan.

### Bentuk dan spacing

- Radius lembut, tidak seperti mainan.
- Grid 8px sebagai titik awal.
- Whitespace lebih penting daripada dekorasi.
- Satu elevasi utama untuk overlay; kartu datar dengan border lembut.
- Motion singkat untuk feedback, bukan animasi menyembunyikan state.

## 4. Dashboard Hari Ini

### Tujuan

Menjawab:

- Apa yang paling penting sekarang?
- Apa sesi berikutnya?
- Berapa progres hari ini?
- Apakah ada konflik?
- Bagaimana menambah kegiatan?

### Komposisi Desktop

```text
Header: tanggal, timezone, sync state
Ringkasan: prioritas | progres | waktu fokus
Hero: sesi berikutnya / rencana berikutnya
Daftar: fokus hari ini
Sidebar: commitment terdekat | task mendatang | reminder
Composer: tambah kegiatan
```

### Komposisi Mobile

- Header ringkas.
- Kartu “Sekarang/Berikutnya”.
- Daftar fokus hari ini satu item per kartu.
- Tombol mulai sesi.
- Bottom nav dan quick capture.

### State wajib

- kosong;
- loading skeleton;
- rencana aktif;
- semua selesai;
- konflik;
- offline/sync error;
- session expired;
- manual/AI unavailable.

### Copy

Empty (onboarding/empty-state):

> Belum ada rencana hari ini. Tulis kegiatan atau target yang ingin kamu siapkan, atau lengkapi rutinitas di Pengaturan bila diperlukan.

Conflict:

> Ada bagian rencana yang bertabrakan. Lihat alternatif sebelum menyetujui perubahan.

Completed:

> Semua sesi hari ini selesai. Kamu bisa meninjau hasil atau menambah kegiatan lain.

Jangan menulis “AI sudah mengerjakan” untuk status apa pun.

## 5. Kalender

### Tujuan

Memberi gambaran waktu tanpa menjadi tempat utama menyimpan backlog.

### Desktop

- View Hari dan Minggu (grid mingguan penuh).
- Timeline dengan commitment, sesi fokus, deadline, dan event.
- Sidebar mini calendar dan filter Tag.
- Klik slot membuka composer dengan tanggal/window terisi.
- Panel `Kelola Jadwal Tetap` menampilkan form tambah, daftar, edit, dan pembatalan Commitment. Ini adalah satu-satunya lokasi pengelolaan Jadwal Tetap; Pengaturan hanya berisi Rutinitas & Jam Sibuk.
- Hari Ini menampilkan `Sesi Fokus` (timer, catatan, outcome), `Pengingat` (tunda/tutup), dan `Riwayat Rencana` minimal.
- Klik item membuka detail tanpa kehilangan posisi kalender.

### Mobile (`< lg` / `< 1024px`)

- Agenda harian + strip 7-hari sebagai default (grid mingguan tetap tersedia di desktop).
- Swipe/pilih antar hari melalui strip 7-hari.
- Tap item membuka detail.
- Quick capture memakai tanggal terpilih.

### Perlakuan item

| Tipe | Visual | Interaksi |
|---|---|---|
| Commitment | blok netral | Detail, jangan overlap |
| Focus session | blok primary | Mulai/buka plan |
| Deadline | penanda | Buka task/preparation |
| Task unscheduled | backlog/all-day | Jadwalkan lewat preview |
| Conflict | warning | Tampilkan alternatif |

Kalender tidak boleh membuat user merasa perubahan jadwal sudah tersimpan sebelum approval.

## 6. Daftar Tugas

### Tujuan

Mengelola backlog dan progres.

### Komposisi

- Filter Tag, status, deadline, tanggal.
- Grup opsional: Hari Ini, Mendatang, Tanpa Waktu, Selesai.
- Baris/card menampilkan judul, Tag chips, target, status, preparation progress, serta aksi `Tandai selesai` di samping kartu.
- Filter `Semua Status` menyembunyikan kegiatan `completed`; pilih filter `Selesai` untuk melihat histori.
- Urutan default mengikuti jadwal terdekat di server (`sort=schedule`), lalu tenggat, prioritas, dan waktu dibuat. Pagination tetap konsisten karena cursor mengikuti urutan tersebut.
- Detail drawer untuk task dan preparation steps.

### State

- kosong;
- hanya draft;
- aktif;
- selesai;
- arsip;
- filter kosong;
- import error.

### Interaksi

- Quick complete hanya untuk task sederhana; jika mengubah plan, tampilkan konfirmasi/preview.
- Edit deadline memicu backward-planning review.
- Edit Tag mempertahankan histori tanpa memecah rencana aktif.
- Hapus meminta konfirmasi dan menjelaskan dampak pada rencana.

## 7. Natural-language composer

### Penempatan & copy

- Ditempatkan di kanvas utama **Hari Ini** sebagai textarea tenang (bukan jendela chat untuk composer inline ini). *Catatan M4.5 Phase B & Phase C:* aturan umum "bukan jendela chat" kini digantikan (*superseded*) oleh halaman/panel khusus `'Asisten'` untuk konsultasi persisten lokal + diff approval cards pengaturan.
- Label: `Tangkap kegiatan dengan bahasa alami`.
- Tombol kirim: `Buat Draft` (mendukung `Enter` untuk kirim, `Shift+Enter` untuk baris baru, dan `Esc` untuk lepas fokus tanpa lonjakan tata letak; pada input klarifikasi, `Enter` mengirim jawaban).
- Tombol terstruktur `Tambah Kegiatan` tetap dipertahankan sebagai jalur terpisah agar kedua cara membuat draft tidak membingungkan.
- Jika provider belum dikonfigurasi atau tidak tersedia, tampilkan error `PROVIDER_NOT_CONFIGURED` dengan arahan ke **Pengaturan → AI**; jangan mengklaim draft dibuat oleh parser lokal. Jika `partial`, jelaskan bahwa AI sudah menyusun draft tetapi langkah akhir belum selesai.

### Prinsip

- Satu textarea utama yang membesar mengikuti teks panjang tanpa menggeser halaman.
- Contoh yang mudah dipahami.
- Setelah `draft_created`, user tetap di **Hari Ini** dan melihat konfirmasi inline bahwa draft sudah tersimpan tetapi **belum dijadwalkan**. Konfirmasi menampilkan target/durasi terbaca, `assumptions`, status provider yang jujur, usulan langkah persiapan adaptif `0..N` hanya bila agent mengajukannya secara eksplisit (atau keterangan `"Siap dijadwalkan sebagai 1 blok kegiatan"` bila `0` langkah, tanpa badge/kontrol energi), serta aksi `Buka Draft` dan `Siapkan Rencana`. Planning Plan dimulai tanpa langkah dan menawarkan aksi eksplisit `Gunakan template standar` bila user menginginkannya.
- Submitting menampilkan status hidup (`AgentWorkingIndicator` dengan titik bergerak `ThreeDotsWave`, shimmer bar, dan label transisi halus yang menghormati `prefers-reduced-motion` melalui `motion-reduce:animate-none` dan media query CSS) serta aktivitas tingkat tinggi yang benar-benar dikirim server melalui SSE. Sebelum event pertama, antarmuka menunggu respons tanpa mengarang langkah.
- Jangan memaksa user memahami schema.

### Contoh

> Presentasi etika minggu depan jam 10. Saya baru punya judul dan malam ini bisa fokus 45 menit.

### State

- idle;
- disabled (teks kosong);
- submitting (tanpa lonjakan tata letak);
- needs_clarification (maksimal 3 pertanyaan blocking inline di bawah kotak; kirim ulang menggabungkan jawaban ke sesi klarifikasi yang sama);
- out_of_scope (penjelasan berbatas + aksi terdekat yang didukung, tanpa navigasi dan tanpa membuat draft);
- draft_created (tetap di `Hari Ini`; konfirmasi draft belum dijadwalkan dengan aksi `Buka Draft` / `Siapkan Rencana`);
- error dengan tombol coba lagi;
- manual / local parser mode.

### Feedback

- Gunakan status teks dan animasi indikator (`ThreeDotsWave`, `agent-pulse-soft`, `agent-shimmer-bar`) yang punya konteks dan menghormati `prefers-reduced-motion`, bukan animasi tanpa keterangan.
- Untuk composer capture, tampilkan aktivitas tingkat tinggi; prompt sistem dan argumen tool sensitif tidak pernah ditampilkan. Pada panel `'Asisten'`, stream `thinking` sementara boleh dibuka lewat toggle `"Lihat proses"` (tersembunyi default, transient UI state, tidak disimpan ke DB/raw audit log).
- Pesan error utama selalu actionable dan bebas kode teknis; kode serta request ID hanya muncul di detail dukungan.
- Provider unavailable menawarkan form/manual mode.

## 8. Task Draft Editor

Field utama:

- judul;
- tag (`tags: string[]`, huruf kecil, maks. 8);
- deadline;
- estimasi;
- prioritas;
- progres;
- notes;
- missing fields.

*(Fitur energi/beban kognitif dihapus dari UX dan agen; kolom DB legacy tetap ada bernilai default `"medium"` tanpa migrasi, sehingga tidak ada input atau badge Energi pada editor maupun formulir.)*

Aturan visual:

- Field dari input diberi status “terbaca”.
- Field yang perlu konfirmasi diberi label jelas.
- Field kosong tidak diisi tebakan tanpa tanda.
- Tombol simpan draft tidak sama dengan tombol buat rencana.

## 9. Clarification

- Maksimal tiga pertanyaan blocking.
- Satu pertanyaan per card.
- Chip opsi klik-pilih (`options`) dirender di atas input teks kustom (*custom fallback input*) agar user dapat memilih cepat atau mengetik jawaban sendiri.
- Jangan menanyakan data yang sudah diketahui.
- User dapat melewati dan menyimpan draft incomplete.

Copy:

> Deadline-nya jam berapa besok?

Pilihan: 09.00, 13.00, 17.00, isi sendiri.

## 10. Preparation Planner

### Tujuan

Mengubah deadline menjadi langkah persiapan yang dapat ditinjau.

### Komposisi

- Ringkasan deadline dan waktu tersedia.
- Daftar langkah dengan durasi/urutan/alasan.
- Tambah/edit/hapus/reorder.
- Indikator risiko jika waktu kurang.
- Tombol `Jadwalkan` atau `Lanjut ke preview`.

### State

- AI generating proposal.
- proposal ready.
- user edited.
- no proposal/manual.
- insufficient time.
- provider unavailable.

### Copy batas

> Aku bisa membantu memecah persiapannya dan menjadwalkan langkahnya, tetapi presentasinya tetap kamu yang kerjakan.

## 11. Time resolution

Tampilkan hasil dalam kartu eksplisit:

- tanggal;
- start;
- end;
- timezone;
- sumber window;
- asumsi.

Jika window tidak diketahui:

> Aku belum tahu jam kosongmu. Mau mulai jam berapa sampai jam berapa?

Perubahan tanggal/timezone memerlukan konfirmasi.

## 12. Plan Preview

### Isi

- Window (otomatis diperluas bila user memilih jadwal manual di luar rentang).
- Preparation steps (`0..N` langkah; bila kosong menampilkan `"Tanpa langkah persiapan — dijadwalkan sebagai satu blok"`; template hanya dimuat lewat aksi eksplisit `Gunakan template standar`).
- Ringkasan rencana netral (`"Rencana: dicicil di N hari"` / `"Rencana: sekaligus di 1 hari"`) dan kontrol `Distribusi jadwal`: `Otomatis`, `Hari yang sama`, atau `Sebar beberapa hari`.
- Sesi dengan input tanggal/jam mulai langsung (`datetime-local`), lencana `"Diatur manual"` dan tombol `"Kembalikan otomatis"` untuk override per jadwal.
- Sumber planning: `Direncanakan AI` atau `Mode deterministik`; fallback mode `auto` selalu dijelaskan lewat asumsi server.
- Alasan prioritas.
- Asumsi.
- Konflik (termasuk peringatan non-blocking `PINNED_CONFLICT` bila jadwal pilihan manual bertabrakan) dan alternatif (plus tombol minta Asisten bantu reschedule).
- Diff terhadap revisi sebelumnya.
- Expiry/hash/context version bila perlu di detail teknis.

### Aksi

- `Minta AI buatkan rencana` pada tahap persiapan, dengan kolom permintaan opsional; teks kosong memakai “Tolong buatkan rencananya”.
- `Ubah`.
- `Terapkan perubahan jam` (bila ada edit manual yang belum dihitung ulang).
- `Sebar ulang` untuk menerapkan pilihan distribusi; pin waktu yang sudah dipertahankan tetap berlaku.
- `Tolak`.
- `Setujui Rencana`.

Modal/drawer panjang (`PlanPreview`, editor draft, dan form pengaturan) memakai **sticky footer** agar tombol aksi utama tetap terjangkau tanpa scroll ulang ke dasar. Preview harus terasa seperti keputusan, bukan sukses final. Jangan gunakan tombol “Simpan” yang ambigu.

## 13. Active Plan dan Focus Session

### Active Plan

- Menampilkan sesi saat ini dan berikutnya.
- Menunjukkan versi rencana.
- Menyediakan aksi mulai, lihat detail, replan.

### Focus Session

- Satu task.
- Satu langkah kecil.
- Timer opsional.
- Catatan.
- Hasil: selesai, sebagian, stuck, dilewati.

Aksesibilitas timer:

- angka selalu terlihat;
- animasi tidak menjadi satu-satunya indikator;
- pause/stop jelas;
- state timer tidak hilang setelah rotasi/perubahan ringkas pada mobile bila memungkinkan.

## 14. Outcome dan Replan

Outcome harus mudah dipilih, tanpa banyak form.

Replan:

- Tanyakan hanya detail baru.
- Tampilkan perubahan penting.
- Jangan menimpa rencana lama sebelum approval.
- Mobile dapat menampilkan ringkasan diff dan aksi lanjut ke preview lengkap bila perlu.

## 15. Reminder

- Reminder center mengelompokkan hari ini/mendatang.
- Setiap reminder menjelaskan tindakan.
- Aksi: buka, mulai, snooze, selesai.
- Quiet hours terlihat di pengaturan.
- Snooze tidak mengubah jadwal.
- Reminder yang sudah tidak relevan diberi status dibatalkan/diperbarui.

Jangan memakai notifikasi berulang tanpa batas atau bahasa menekan.

## 16. Mobile connection dan sync

UI harus selalu menjelaskan keadaan:

- URL server belum diisi.
- Sedang mengecek koneksi.
- Perlu login/pairing.
- Tersambung.
- Sedang sinkron.
- Offline.
- Sync gagal.
- Session expired.

Prinsip:

- Jangan menampilkan data stale seolah terbaru tanpa label.
- Jangan menimpa perubahan server tanpa konflik yang terlihat.
- Jangan kehilangan input lokal yang belum terkirim.
- Tawarkan retry dan cek ulang URL.
- Jangan tampilkan token/password.

## 17. Secondary flows

### Tag (pengganti Area)

- Tambah/hapus tag bebas huruf kecil pada `Task` atau `TaskDraft` (maks. 8 tag per item, terdeduplikasi).
- Filter daftar tugas berdasarkan tag aktif (`GET /v1/tags`).

### Panel Asisten Konsultasi (M4.5 Phase B & Phase C)

- Tata letak chat **viewport-locked** dengan sidebar daftar sesi lokal SQLite (dapat diekspor ke JSON bebas secret atau dihapus setelah dialog konfirmasi destruktif), thread yang menggulir internal dengan tombol mengambang `↓ Pesan terbaru`, dan sticky bottom composer (`Enter` untuk kirim, `Shift+Enter` untuk baris baru, `Esc` untuk lepas fokus).
- Saat memproses, `AgentThinkingPanel` menampilkan status `"Asisten MalamIn sedang meninjau"`, timer detik (`Berpikir · N dtk`), serta animasi `ThreeDotsWave` / shimmer / pulse yang menghormati `prefers-reduced-motion` (`motion-reduce:animate-none` dan `@media (prefers-reduced-motion: reduce)`).
- Toggle `"Lihat proses"` **tersembunyi secara default** baik saat live maupun pada ringkasan (`Berpikir selama N dtk · Lihat proses`), memuat timeline langkah tool (`step`) dan stream `thinking` sementara (tidak disimpan ke DB/raw audit log). Untuk model non-reasoning, panel menampilkan catatan jujur: `"Model ini tidak menampilkan proses berpikir; berikut langkah yang dijalankan."`
- Tombol **Retry (`Coba lagi`)** muncul pada balasan asisten terakhir (bila tidak ada proposal yang sudah disetujui) dan pada `ErrorBanner` saat pengiriman gagal.
- Composer menyediakan pilihan `Mode eksekusi`: `Smart Auto + Undo` (default) atau `Konfirmasi Semua`.
- Aksi aman tanpa konflik diterapkan server secara atomik dan ditampilkan sebagai `Diterapkan Otomatis` dengan aksi `Batalkan (Undo)`; aksi berisiko tetap menjadi **kartu persetujuan diff (*diff approval cards*)** `Menunggu Persetujuan` dengan `Setujui Perubahan` dan `Tolak`.
- Konflik, geser/hapus jadwal, arsip, perubahan rutinitas/komitmen lama, serta perubahan tenggat/estimasi/prioritas selalu memerlukan approval. `Konfirmasi Semua` memaksa semua aksi menunggu approval.
- Beberapa task memakai satu proposal `reschedule_plan` dan satu `schedule_diff`; jika satu item berisiko, seluruh batch menunggu approval.
- Aktivitas berrentang waktu eksplisit memakai `schedule_direct_block` dan langsung tampil di Kalender tanpa deadline/langkah persiapan; user tidak dipaksa ke Tugas atau Plan Preview.
- Undo hanya aktif bila context version masih sama; stale Undo menampilkan error actionable dan meminta muat ulang, bukan menimpa data baru.
- Kartu perubahan jadwal (`reschedule_plan` dengan `schedule_diff`) **bebas dari kata `"sesi"`** dan memakai badge status `Digeser` (amber), `Baru` (sage), dan `Dihapus` (danger), plus lipatan jadwal yang tidak berubah dan tombol `Detail`.
- Halaman detail penjadwalan ulang (`ScheduleChangeDetailScreen` — `Detail Perubahan Jadwal`) mengelompokkan jadwal per hari, menampilkan perbandingan kolom `Sebelum` dan `Sesudah` yang dapat diedit manual (`datetime-local`), tautan `Reset jam`, dan tombol `Hitung ulang` di samping `Tolak` dan `Setujui Perubahan`.

### Profile/routine (tab `Rutinitas & Jam Sibuk` di Pengaturan; Jadwal Tetap di Kalender)

- Nama/avatar.
- Timezone.
- Sleep/wake.
- Availability.
- Commitment.
- Session duration/break.
- Quiet hours.

*(Tidak ada kontrol Energi di Pengaturan; kolom DB legacy tetap bernilai default `"medium"` tanpa migrasi.)*

### Integrations

- Status, scope, last sync, disconnect.
- Import preview.
- Error dengan retry/manual.

### AI/BYOK

- Provider ditampilkan dalam daftar ringkas yang dapat dicari, dengan label ramah dan ID teknis sebagai teks sekunder. Detail provider terpilih mencakup status kunci, form write-only, pilihan model, dan uji koneksi.
- Status provider membedakan `Belum dikonfigurasi`, `Terkonfigurasi · belum diuji`, `testing`, serta hasil `connected`/`rate_limited`/`auth`/`model_access_disabled`/`model_unavailable`/`timeout`/`provider_error` dari `POST /v1/ai/test-connection`.
- Tombol `Test Connection` mengirim permintaan provider minimal; hasil menampilkan waktu pemeriksaan tanpa output model atau secret.
- Input API key bersifat write-only (`type="password"`), langsung dikosongkan setelah tersimpan, dan tidak pernah dirender ulang, disimpan di `localStorage`, atau ditaruh di URL.
- Tombol hapus kunci dengan dialog konfirmasi.
- Status eksplisit `Mode lokal aktif` saat belum ada kunci terkonfigurasi: tangkap kegiatan di Hari Ini tetap berjalan penuh menggunakan parser lokal tanpa API key.

### Memory

- Preference list.
- Source/confidence.
- Edit/delete.
- Approval proposal.

### Data/audit

- Export/import.
- Reset demo.
- Riwayat perubahan tanpa secret.

## 18. Accessibility

Wajib:

- Keyboard navigable pada Web.
- Label eksplisit untuk input dan ikon.
- Focus terlihat.
- Kontras memadai.
- Status tidak hanya warna.
- Touch target memadai.
- Error terkait field dan actionable.
- Animasi dapat dikurangi.
- Timer memiliki alternatif statis.
- Mobile satu sesi per kartu.
- Async update tidak menghilangkan fokus.
- Bahasa Indonesia yang jelas dan tidak bertele-tele.

## 19. Responsive behavior

### Desktop

- Sidebar tetap.
- Kalender memakai lebar penuh.
- Detail/preview dapat memakai drawer atau panel.
- Composer dapat menjadi command bar.

### Tablet

- Sidebar ringkas.
- Kalender dua panel bila cukup ruang.
- Preview full-screen bila sempit.

### Mobile

- Bottom nav.
- Agenda lebih dominan daripada grid mingguan.
- Composer sebagai bottom sheet.
- Satu keputusan utama per layar.
- Satu sesi per kartu.

## 20. Copy guidelines

- Gunakan “kegiatan/task”, bukan istilah akademik untuk semua user.
- Gunakan “usulan” untuk hasil AI.
- Gunakan “rencana aktif” hanya setelah approval.
- Gunakan “disimpan sebagai draft” untuk input yang belum disetujui.
- Jelaskan batas AI tanpa menggurui.
- Hindari janji “otomatis selesai”.
- Error harus menyebut apa yang user bisa lakukan selanjutnya.

Contoh:

> Aku bisa bantu menyusun langkah persiapannya dan jadwalnya. Pengerjaannya tetap kamu yang lakukan.

## 21. State inventory untuk desain

Setiap layar utama harus memiliki desain atau varian untuk:

- default;
- empty;
- loading;
- error;
- success;
- conflict;
- offline/sync;
- expired session;
- long content;
- reduced motion;
- disabled action;
- destructive confirmation.

Jangan hanya mendesain happy path.

## 22. Deliverable desain yang diharapkan

- Product truth (`PRODUCT.md`) sebelum visual world.
- Visual direction yang dikonfirmasi.
- Seluruh frame Web dan Mobile.
- State variants penting.
- Komponen reusable: button, card, task row, calendar event, composer, preview, reminder, sync banner.
- Native `.figcraft`.
- Export PNG/PDF sesuai kebutuhan.
- `DESIGN.md` dan `design.json` setelah proses Impeccable.
- Inspeksi JSON dan screenshot sebagai bukti hasil.

## 23. Keputusan desain terbuka

- Reminder channel.
- Uji pairing QR end-to-end dari client Mobile; desain one-time challenge + PIN fallback sudah dikunci dan endpoint server sudah ada.
- Provider AI yang akan diuji live; credential store DPAPI/`MALAMIN_MASTER_KEY` dan katalog/default model sudah diputuskan.
- Plan/approval expiry default.
- Activity Guide format final.
- Dukungan iOS dan Dark Mode pasca-MVP.
- Cache read-only opsional pasca-MVP; presentasi status offline wajib tetap jelas.

Jangan mengubah keputusan produk dari preference visual sepihak. Warna dan tipografi final sudah dikunci di `DESIGN.md`; mobile online-first tidak boleh digambar dengan write queue atau AI aktif saat offline.
