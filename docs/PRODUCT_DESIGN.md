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
- AI mengusulkan, user mengedit, planner menghitung, user menyetujui.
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

Catatan M4.5 Phase B: halaman `'Asisten'` menyediakan konsultasi AI persisten lokal dan usulan perubahan pengaturan berbasis kartu persetujuan diff (*diff approval cards*: `Menunggu Persetujuan` → `Setujui Perubahan` / `Tolak`).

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
- Baris/card menampilkan judul, Tag chips, target, status, preparation progress.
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

- Ditempatkan di kanvas utama **Hari Ini** sebagai textarea tenang (bukan jendela chat untuk composer inline ini). *Catatan M4.5 Phase B:* aturan umum "bukan jendela chat" kini digantikan (*superseded*) oleh halaman/panel khusus `'Asisten'` untuk konsultasi persisten lokal + diff approval cards pengaturan.
- Label: `Tangkap kegiatan dengan bahasa alami`.
- Tombol kirim: `Buat Draft` (mendukung `Cmd/Ctrl+Enter` untuk kirim dan `Esc` untuk lepas fokus tanpa lonjakan tata letak).
- Tombol terstruktur `Tambah Kegiatan` tetap dipertahankan sebagai jalur terpisah agar kedua cara membuat draft tidak membingungkan.
- Jika `provider_status` adalah `not_configured` atau `unavailable`, tampilkan dengan bahasa sederhana bahwa draft dibuat oleh parser lokal MalamIn. Jika `partial`, jelaskan bahwa AI sudah menyusun draft tetapi langkah akhir belum selesai; jangan menyebutnya fallback parser lokal.

### Prinsip

- Satu textarea utama yang membesar mengikuti teks panjang tanpa menggeser halaman.
- Contoh yang mudah dipahami.
- Setelah `draft_created`, user tetap di **Hari Ini** dan melihat konfirmasi inline bahwa draft sudah tersimpan tetapi **belum dijadwalkan**. Konfirmasi menampilkan target/durasi terbaca, `assumptions`, status provider yang jujur, serta aksi `Buka Draft` dan `Siapkan Rencana`.
- Submitting menampilkan status hidup, spinner pada tombol, dan aktivitas tingkat tinggi yang benar-benar dikirim server melalui SSE (membaca input, menyelesaikan waktu, menyusun draft/langkah). Sebelum event pertama, gunakan copy generik `Sedang memproses di server lokal…`.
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

- Gunakan status teks dan spinner yang punya konteks, bukan animasi tanpa keterangan.
- Tampilkan hanya aktivitas tingkat tinggi. Raw thinking, token stream, prompt, dan argumen tool tidak pernah ditampilkan.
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
- energy;
- notes;
- missing fields.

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

- Window.
- Preparation steps.
- Sesi.
- Alasan prioritas.
- Asumsi.
- Konflik/alternatif.
- Diff terhadap revisi sebelumnya.
- Expiry/hash/context version bila perlu di detail teknis.

### Aksi

- `Ubah`.
- `Tolak`.
- `Setujui`.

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

### Panel Asisten Konsultasi (M4.5 Phase B)

- Panel/halaman khusus `'Asisten'` dengan daftar sesi lokal SQLite yang dapat diekspor ke JSON bebas secret atau dihapus setelah dialog konfirmasi destruktif.
- Tool pengaturan sempit (`propose_*` untuk rutinitas, komitmen, tugas, preferensi) menghasilkan **kartu persetujuan diff (*diff approval cards*)** berstatus `Menunggu Persetujuan` dengan aksi `Setujui Perubahan` dan `Tolak`; tidak ada mutasi pengaturan sebelum user menyetujui.

### Profile/routine (tab `Rutinitas & Komitmen` di Pengaturan)

- Nama/avatar.
- Timezone.
- Sleep/wake.
- Availability.
- Commitment.
- Session duration/break.
- Quiet hours.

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
- Auth/pairing flow final.
- Provider AI yang akan diuji live; credential store DPAPI dan katalog/default model sudah diputuskan.
- Plan/approval expiry default.
- Activity Guide format final.
- Dukungan iOS dan Dark Mode pasca-MVP.
- Cache read-only opsional pasca-MVP; presentasi status offline wajib tetap jelas.

Jangan mengubah keputusan produk dari preference visual sepihak. Warna dan tipografi final sudah dikunci di `DESIGN.md`; mobile online-first tidak boleh digambar dengan write queue atau AI aktif saat offline.
