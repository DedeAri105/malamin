# MalamIn — Product Requirements Document

- **Status:** kontrak produk terkini
- **Tanggal:** 26 November 2026
- **Positioning:** adaptive activity planner universal dengan mahasiswa sebagai use case showcase
- **Target rilis:** local competition showcase
- **Platform:** Web React/PWA + Mobile Flutter melalui backend Bun/Fastify dan API bersama

## 1. Ringkasan produk

MalamIn membantu user mengubah kegiatan dan deadline yang ditulis dalam bahasa alami menjadi rencana yang jelas, realistis, dan dapat disesuaikan.

Produk ini bukan sekadar reminder atau to-do list. Nilai utamanya adalah menjawab:

1. Apa yang perlu disiapkan?
2. Kapan waktu yang masuk akal untuk mengerjakannya?
3. Apa yang harus dilakukan hari ini?
4. Bagaimana rencana berubah ketika hari user terganggu?

Mahasiswa menjadi contoh showcase, tetapi task dapat berupa pekerjaan, proyek pribadi, kesehatan, sosial, atau kegiatan lain yang membutuhkan waktu.

MalamIn merencanakan; aplikasi ini tidak menulis, mengerjakan, mengumpulkan, atau mengirim pekerjaan user.

## 2. Masalah dan peluang

### Masalah

- User punya daftar kegiatan, tetapi tidak selalu tahu urutan waktu yang realistis.
- Deadline sering baru diingat beberapa hari sebelumnya.
- Task besar tidak otomatis terurai menjadi langkah persiapan.
- Kalender menunjukkan janji, tetapi tidak selalu menjelaskan pekerjaan yang perlu disiapkan.
- To-do list menunjukkan backlog, tetapi tidak selalu menjawab “hari ini ngapain?”.
- Input form panjang menghambat capture kegiatan cepat.
- Perubahan jadwal membuat rencana lama tidak relevan.
- AI generatif dapat terlihat membantu, tetapi berisiko mengarang waktu, mengerjakan tugas, atau mengubah data tanpa izin.

### Peluang

MalamIn menggabungkan natural-language capture, backward planning, AI-led scheduling dengan validasi kode, planner deterministik eksplisit, dan tiga tampilan yang konsisten:

- **Hari Ini** untuk fokus harian.
- **Kalender** untuk orientasi waktu.
- **Tugas** untuk backlog dan status.

## 3. Target user

### User utama showcase

Mahasiswa dengan banyak deadline, kelas, kegiatan organisasi, dan waktu belajar yang terbatas.

### User lain yang tetap didukung

- Pekerja atau magang.
- Freelancer.
- Orang dengan proyek pribadi.
- Siapa saja yang mengelola kegiatan dan target waktu.

Domain produk tidak memakai field khusus akademik sebagai syarat. Preset mahasiswa hanya mempercepat onboarding showcase.

## 4. Positioning dan value proposition

> MalamIn membantu siapa saja mengubah rencana dan target waktu menjadi langkah nyata hari ini, tanpa menyerahkan pekerjaannya kepada AI.

MalamIn berbeda dari:

- to-do list biasa: ada penjadwalan dan konteks waktu;
- kalender biasa: ada decomposition dan prioritas pekerjaan;
- chatbot AI umum: ada validator constraint deterministik, bounded replan, diff approval card, dan audit;
- assistant yang mengerjakan tugas: AI tidak mengeksekusi pekerjaan user.

## 5. Tujuan produk

1. Mengurangi beban capture menjadi input bahasa alami.
2. Membuat deadline menghasilkan langkah persiapan, bukan hanya satu entri terakhir.
3. Menyediakan jawaban harian yang mudah dipahami.
4. Menghindari jadwal yang bertabrakan atau tidak realistis.
5. Membuat perubahan rencana tetap transparan dan dapat ditinjau.
6. Menjaga data dan kredensial tetap lokal/terkendali.
7. Menyediakan pengalaman Web dan Mobile yang konsisten.

## 6. Scope

### P0 — inti showcase

- First-run wizard ringkas dengan akun lokal, rutinitas/availability (skippable), dan koneksi mobile opsional (tanpa langkah setup Area lama atau sumber per-Area; integrasi/sumber diatur di Pengaturan).
- Input bahasa alami menjadi `TaskDraft` dengan dukungan `tags: string[]` bebas.
- Maksimal tiga pertanyaan blocking per giliran.
- Resolusi waktu relatif menjadi start/end eksplisit dan IANA timezone.
- Navigasi 5 bagian (`Hari Ini`, `Kalender`, `Tugas`, `Asisten`, `Pengaturan`) dengan tiga kanvas domain konsisten.
- Backward planning: deadline → proposal preparation steps → kandidat jadwal AI yang divalidasi kode, dengan fallback deterministik.
- Validator planner, preview, approval, revision, dan audit.
- Focus session, outcome, dan replan.
- Reminder sederhana dari rencana yang disetujui.
- BYOK server-side dengan strict BYOK untuk Quick Prompt/Chat; Planning Plan menyediakan mode deterministik eksplisit.
- Kontrak REST/OpenAPI untuk Web dan Flutter.
- Public single-tenant self-host melalui TLS reverse proxy (satu akun, satu domain); SaaS/multi-tenant tetap di luar scope.
- Backend Bun 1.4.x dengan persistence SQLite melalui `bun:sqlite`.
- Desain responsif Web dan Mobile serta dasar accessibility.
- Demo mahasiswa dari kondisi bersih.

### P1 — memperkuat showcase jika waktu cukup

- Riwayat revisi yang lebih lengkap.
- Export/import data.
- MCP untuk interoperabilitas.
- Satu integrasi Calendar atau Notion.
- Aktivitas/checklist berbasis Activity Guide.
- Notifikasi mobile sederhana setelah auth/device connection stabil.

### P2 — eksplorasi, bukan komitmen

- LMS PoC untuk satu target.
- Integrasi tambahan.
- Penyempurnaan cache read-only mobile pasca-MVP.
- Analytics produktivitas pasca-MVP (catatan: konsep beban energi/kognitif dihapus dari UX user dan agen; kolom DB legacy tetap ada bernilai default `"medium"` tanpa migrasi).
- Multi-user lanjutan.

### Di luar scope

- Menulis jawaban, makalah, slide, atau konten tugas.
- Mengumpulkan tugas.
- Mengirim email atau transaksi.
- Membuka browser secara bebas.
- Auto-submit LMS.
- Mengubah kalender eksternal tanpa approval.
- Menyimpan password LMS sebagai memori.
- Universal LMS scraper.
- Local LLM sebagai fokus.
- SaaS billing.
- Multi-tenant production auth.
- Public cloud sync.
- Arbitrary skill code atau skill marketplace.
- Planner AI-only.

## 7. Functional requirements

### 7.1 Account, first-run, dan koneksi client

- User membuat akun lokal tunggal untuk MVP.
- Wizard menampilkan satu keputusan utama per langkah.
- Langkah non-kritis dapat dilewati.
- Progress first-run tersimpan.
- Akun dan rutinitas dapat diubah nanti di `Pengaturan` (`Rutinitas & Jam Sibuk` dan `AI` menjadi tab di dalam `Pengaturan`). Jadwal Tetap/Komitmen dikelola dari Kalender.
- Mobile membutuhkan URL server, login/session, atau pairing.
- UI menampilkan status koneksi, sinkronisasi, dan kesalahan yang dapat dipulihkan.
- QR pairing one-time challenge + PIN fallback sudah diputuskan dan endpoint server-nya tersedia; secure storage serta client Mobile masih terbuka. Mobile bersifat online-first; cache read-only opsional hanya untuk melihat data terakhir dan tidak menyediakan aksi tulis atau AI agent saat offline.

### 7.2 Tag

`Area`/`Ruang` dihapus dari UI dan API publik. Sebagai gantinya, setiap `Task` dan `TaskDraft` mendukung `tags: string[]` bebas (huruf kecil, maksimal 8 tag per task, terdeduplikasi).

- Daftar tag aktif beserta jumlahnya tersedia lewat `GET /v1/tags`.
- Showcase mahasiswa tetap didukung lewat tag atau contoh konten tanpa kategori kaku.
- Tabel DB `areas` / `area_id` tetap dipertahankan secara ketat sebagai penyimpanan legacy internal untuk mengonversi nama Area non-default lama menjadi tag saat migrasi.

### 7.3 Natural-language capture

- Jalur utama adalah composer teks, bukan form panjang.
- AI atau parser manual menghasilkan draft terstruktur.
- Field dapat diedit.
- Field yang ditebak harus ditandai.
- Deadline, durasi, atau komitmen tidak boleh diarang tanpa konfirmasi.
- Data impor dan output integrasi selalu masuk sebagai draft.
- User dapat menyimpan task sederhana sebagai draft tanpa langsung mengubah rencana aktif.

### 7.4 Time resolution

Frasa seperti “malam ini”, “besok pagi”, “setelah makan”, “jam delapan”, dan “45 menit” harus menghasilkan:

- start timestamp;
- end timestamp;
- IANA timezone;
- sumber window;
- asumsi;
- status konfirmasi.

Jika rutinitas tidak diketahui, aplikasi meminta jendela satu kali. Planner tidak berjalan tanpa window valid.

### 7.5 Dashboard Hari Ini

Dashboard harus menjawab:

- Apa yang paling penting hari ini?
- Sesi apa berikutnya?
- Apa progres hari ini?
- Apakah rencana terganggu?
- Kegiatan apa yang bisa ditambahkan?

State wajib: kosong, loading, rencana aktif, hari selesai, konflik, offline/sync error.

### 7.6 Kalender

- Menampilkan rencana dan commitment dalam tampilan waktu.
- Desktop (`>= lg`) menampilkan Kalender Minggu grid 7-hari penuh (plus toggle Hari); viewport mobile (`< lg` / `< 1024px`) dan Mobile Flutter secara default menampilkan Agenda Harian + strip ringkasan 7-hari.
- Task tanpa waktu harus dapat dibedakan dari task terjadwal.
- Menambah kegiatan dari tanggal tertentu memakai composer yang sama.
- Kalender tidak menyimpan jadwal otoritatif sendiri.

### 7.7 Daftar Tugas

- Filter per `Tag`, status, deadline, dan tanggal.
- Menampilkan preparation steps dan progres.
- Mendukung draft, terjadwal, selesai, dan diarsipkan.
- Menggunakan data yang sama dengan Hari Ini dan Kalender.

### 7.8 Backward planning

- User dapat menulis target/deadline.
- AI mengusulkan preparation steps secara adaptif (`0..N` langkah sesuai kompleksitas tugas; todo sederhana atau tugas singkat dapat memiliki `0` langkah dan dikerjakan sebagai satu blok tanpa padding jumlah default). Template deterministik hanya tersedia sebagai pilihan eksplisit user, bukan fallback otomatis.
- User dapat mengedit, menambah, atau menghapus langkah (termasuk mengosongkan menjadi `0` langkah).
- AI menulis kandidat sesi jadwal saat provider BYOK tersedia; kode deterministik hanya menolak kandidat yang melanggar constraint, lalu approval user mengaktifkan revisi. Planner deterministik tetap tersedia sebagai fallback dan mode manual.
- Hasil tampil sebagai preview.
- Perubahan rencana aktif memerlukan approval.
- Jika waktu tidak cukup, sistem menampilkan konflik/alternatif, bukan jadwal palsu.

Langkah persiapan dan jadwalnya disetujui dalam satu approval terpadu pada Plan Preview. AI tidak boleh langsung mengubah rencana aktif.

### 7.9 Planner

Invariant:

- Tidak ada sesi di luar window (kecuali bila user memilih slot manual di luar rentang awal: window diperluas otomatis dengan asumsi eksplisit).
- Tidak ada overlap dengan commitment pada penempatan otomatis; bentrokan akibat slot pilihan manual ditandai peringatan non-blocking (`PINNED_CONFLICT`).
- Deadline diperiksa dan pelanggaran ditandai.
- Durasi dan minimum/maximum sesi dihormati.
- Jeda dipertahankan.
- Penjadwalan deterministik fallback memakai `distribution: "auto"` untuk membagi tugas multi-langkah > 60 menit ke beberapa hari jika tenggat > 24 jam, atau menjadwalkan berurutan jika tenggat dekat / durasi ringkas. AI menerima konteks yang sama dan harus menjelaskan pilihan slotnya; validator tidak memperbaiki kandidat secara diam-diam.
- Prioritas mempertimbangkan deadline, dampak, progres, dan ukuran langkah.
- Konsep energi/beban kognitif dihapus dari UX dan agen; kolom DB legacy tetap ada bernilai default `"medium"` tanpa migrasi.
- Keputusan memiliki alasan dan asumsi.
- Core constraint yang tidak terpenuhi menghasilkan konflik/alternatif.

### 7.10 Preview dan approval

- Preview belum mengubah data aktif.
- Preview menampilkan window, sesi, alasan, asumsi, konflik, alternatif, hash, context version, dan expiry.
- Approval terikat pada draft ID, hash, dan context version.
- Apply melakukan validasi ulang dan commit atomik bersama audit.
- Approval lama tidak berlaku untuk revision baru.

### 7.11 Focus session dan outcome

- Menampilkan satu task dan satu langkah kecil.
- Timer opsional dan catatan singkat.
- Outcome: `completed`, `partial`, `stuck`, `skipped`.
- Outcome tidak otomatis mengubah preference durable.
- MalamIn tidak membuka browser, menulis jawaban, atau mengumpulkan tugas.

### 7.12 Replan

Pemicu: gangguan, outcome parsial/stuck, commitment baru, perubahan waktu atau kapasitas.

Replan:

1. Menanyakan hanya detail baru.
2. Mengambil konteks terbaru.
3. Menghitung draft baru.
4. Menampilkan perbedaan dari rencana lama.
5. Meminta approval baru.
6. Menyimpan revisi baru jika disetujui.

### 7.13 Reminder

- Diturunkan dari rencana yang sudah disetujui.
- Menjelaskan tindakan yang dapat dilakukan.
- Dibatasi dan menghormati quiet hours.
- Snooze tidak mengubah jadwal secara diam-diam.
- Reminder yang sudah tidak relevan harus dapat dibatalkan/diperbarui.
- Kanal dan tingkat agresivitas masih terbuka.

### 7.14 Memori dan Activity Guide

- Preference durable bersifat bounded, terlihat, editable, dan deletable.
- Tidak menyimpan raw transcript, kredensial, atau dokumen sensitif.
- Activity Guide berbentuk Markdown/JSON yang versioned dan readable.
- Activity Guide bukan kode arbitrer.

### 7.15 Integrasi dan MCP

- Internal tools memakai native function calling.
- MCP untuk interoperabilitas; stdio lokal lebih dulu.
- External agent dapat memakai deterministic tools tanpa BYOK MalamIn.
- Write memerlukan approval lokal.
- Calendar/Notion/LMS output selalu untrusted dan masuk sebagai draft.

### 7.16 Asisten Konsultasi & Pengaturan Berbasis Approval (M4.5 Phase B & Phase C — sebelum M5)

- Setelah M4.5 Phase A selesai, MalamIn menyediakan panel/halaman khusus `'Asisten'` dengan tata letak chat viewport-locked (composer sticky di bawah dengan shortcut `Enter` kirim / `Shift+Enter` baris baru) dan sesi konsultasi persisten di SQLite lokal (dapat dihapus dan diekspor tanpa secret).
- Saat memproses permintaan, Asisten mendukung SSE streaming aktivitas langkah (`step`), teks jawaban (`text`), dan ringkasan proses berpikir sementara (`thinking` pada panel `"Lihat proses"` yang tersembunyi secara default dan tidak pernah disimpan ke DB/raw audit log), serta tombol Retry (`Coba lagi`) pada balasan asisten terakhir atau saat pengiriman gagal.
- Panel ini memakai tool baca konteks dan tool tulis sempit (`schedule_direct_block`, `propose_*`). Mode default `Smart Auto + Undo` menerapkan aksi aman tanpa konflik secara deterministik + teraudit; aksi berisiko tetap **kartu persetujuan diff (*diff approval cards*)** hingga user mengklik *Setujui Perubahan*. Mode `Konfirmasi Semua` memaksa semua perubahan menunggu approval.
- Untuk usulan penjadwalan ulang, kartu menampilkan perbandingan jadwal sebelum/sesudah (`schedule_diff`) dengan akses ke halaman detail (`ScheduleChangeDetail`) agar user dapat mengedit jam mulai per jadwal secara manual dan menekan `Hitung ulang` sebelum menyetujui.
- Penambahan panel `'Asisten'` ini menggantikan (*supersedes*) pembatasan lama "bukan jendela chat" sementara `Hari Ini` tetap mempertahankan composer tenang, dan tetap tunduk pada intent router, narrow tool allowlist, validasi kode, serta larangan mengeksekusi pekerjaan user. Planning Plan dari capture memakai AI author dengan fallback deterministik; jalur reschedule Asisten yang ada tetap deterministik sampai diintegrasikan.

## 8. Product invariants

1. MalamIn merencanakan, tidak mengerjakan.
2. Natural input menjadi draft editable.
3. Hanya pertanyaan blocking, maksimal tiga per giliran.
4. Waktu relatif diselesaikan eksplisit.
5. Rutinitas kosong tidak berarti tanpa komitmen.
6. AI menulis kandidat jadwal; kode deterministik memvalidasi constraint dan approval.
7. Kandidat AI tidak menjadi jadwal aktif tanpa lolos validator dan approval user.
8. Tiga kanvas membaca domain yang sama.
9. Flutter tidak menghitung jadwal otoritatif.
10. Import selalu menjadi draft.
11. Perubahan rencana memerlukan approval.
12. Approval terikat pada draft/hash/context version.
13. Reminder berasal dari rencana yang disetujui.
14. Out-of-scope intent tidak memanggil tool.
15. Data tetap local-first; cloud inference opt-in lewat BYOK.

## 9. UX principles

- User menulis; aplikasi mengisi.
- Structured editor opsional.
- Hari Ini harus langsung dapat dipahami.
- Kalender memberi konteks waktu; Tugas memberi konteks pekerjaan.
- Preview sebelum mutasi.
- Jelaskan alasan, asumsi, dan konflik.
- Jangan berpura-pura mengerjakan pekerjaan.
- Gunakan status non-color untuk aksesibilitas.
- Error harus menyebut langkah pemulihan.
- Mobile tetap nyaman untuk satu tangan.

## 10. Non-functional requirements

### Privacy dan keamanan

- Local-first, least privilege.
- Kredensial tidak di UI, localStorage, URL, source control, log, atau export.
- Minimum context dikirim ke provider.
- Audit tidak menyimpan secret.
- Konten eksternal tidak diperlakukan sebagai instruksi.

### Reliability

- Atomic apply dan audit.
- Provider failure tidak menghapus fungsi manual.
- Client tidak menampilkan sukses sebelum server mengonfirmasi.
- Sync/offline state terlihat.
- Data penting dapat diekspor human-readable.

### Accessibility

- Keyboard navigable.
- Label jelas.
- Kontras memadai.
- Touch target memadai.
- Status tidak hanya warna.
- Fokus tidak hilang setelah async update.

### Performance

- Input harian harus cepat.
- Preview cukup cepat untuk penggunaan interaktif.
- Client tidak melakukan optimasi jadwal lokal.
- Target angka final ditetapkan setelah prototype/benchmark.

### Maintainability

- Satu sumber kebenaran domain.
- OpenAPI sebagai kontrak client/server.
- Validator planner murni dan tanpa LLM; AI author dipisahkan dari domain validator.
- Repository memisahkan persistence dari provider/integration.
- Tidak ada microservices untuk showcase.

## 11. Acceptance criteria minimum

### Capture dan waktu

- User dapat menulis “presentasi minggu depan” dan memperoleh draft editable.
- User tidak diwajibkan mengisi form panjang.
- Maksimal tiga pertanyaan blocking.
- “Malam ini” menghasilkan jam eksplisit.
- Window invalid ditolak.

### Three views

- Task yang dibuat di Hari Ini muncul di Kalender/Tugas sesuai waktunya.
- Task tanpa waktu muncul sebagai unscheduled, bukan dianggap commitment.
- Perubahan status tercermin di ketiga kanvas.
- Web dan mobile membaca rencana aktif yang sama.

### Backward planning

- Deadline menghasilkan proposal preparation steps adaptif (`0..N` langkah sesuai kompleksitas; todo sederhana boleh `0` langkah).
- User dapat mengedit langkah.
- AI menghasilkan kandidat jadwal (default `"auto"`), kode memvalidasi constraint, dan planner deterministik tetap tersedia sebagai fallback/manual; user dapat mengedit jam mulai per jadwal.
- Waktu kurang menghasilkan konflik/alternatif.
- AI tidak dapat mengaktifkan rencana tanpa approval.

### Planner dan approval

- Tidak ada overlap/commitment violation.
- Tidak ada sesi di luar window.
- Deadline tidak tersembunyi.
- Preview menampilkan alasan/konflik/asumsi.
- Apply tanpa approval ditolak.
- Hash/context mismatch ditolak.
- Kegagalan penyimpanan tidak menampilkan sukses.

### Daily use

- Dashboard menjawab prioritas dan sesi berikutnya.
- Outcome parsial/stuck memicu jalur replan.
- Replan membutuhkan approval baru.
- Reminder hanya dibuat dari rencana aktif.
- Snooze tidak mengubah jadwal diam-diam.

### Mobile

- Mobile dapat terhubung ke server yang sama.
- Mobile menampilkan connection/sync state.
- Flutter tidak memiliki implementasi planner otoritatif.
- Quick capture dan outcome tersedia.
- Kegagalan koneksi tidak merusak data server.

### Keamanan

- Out-of-scope intent memanggil nol tool.
- Tidak ada secret di log/export/UI.
- Output LMS/Calendar/Notion tidak mengubah aturan agent.
- Mutation eksternal memerlukan approval.

## 12. Success metrics

Metrik showcase:

- Demo dapat berjalan dari kondisi bersih.
- User memahami “hari ini ngapain?” tanpa penjelasan tambahan.
- Input alami menghasilkan draft yang dapat diedit.
- Deadline menghasilkan rencana persiapan yang masuk akal.
- Preview menunjukkan alasan dan konflik.
- Approval/replan bekerja tanpa merusak histori.
- Web dan mobile menunjukkan data yang konsisten.
- Tidak ada pelanggaran core planner/security dalam test.

Metrik produk yang perlu diukur saat prototype tersedia:

- waktu capture;
- persentase draft selesai tanpa edit besar;
- waktu memahami Hari Ini;
- rasio approval/reject;
- frekuensi replan;
- kegagalan koneksi mobile;
- biaya/provider error;
- task dengan reminder yang ditindaklanjuti.

Jangan mengklaim angka target sebelum baseline dan pengukuran nyata.

## 13. Risiko dan mitigasi

| Risiko | Mitigasi |
|---|---|
| Scope universal terlalu luas | Gunakan preset dan task types, bukan workflow khusus setiap audiens |
| Flutter memperbesar scope | Kunci kontrak API, mulai dari daily-use slice, jangan duplikasi planner |
| AI mengarang slot waktu | AI author + reject-only validator, maksimal tiga kandidat, preview, approval, dan fallback deterministik |
| Decomposition terasa menggurui | Proposal singkat, editable, dapat ditolak |
| Reminder berlebihan | Derived dari approval, quiet hours, batas frekuensi |
| Mobile auth/remote access rumit | Single local account, TLS reverse proxy, allowlist Host/Origin, dan dokumentasi self-host terpisah |
| Integrasi live tidak selesai | Manual import dan dummy data tetap menjadi fallback |
| Demo gagal karena provider | Mode deterministik/manual tetap tersedia dan fallback ditampilkan eksplisit |
| UI tiga kanvas tidak konsisten | Satu domain model, satu API, shared state dari server |
| Pi belum kompatibel dengan Bun | Smoke test versi paket; pertahankan mode deterministik/manual |

## 14. Keputusan terbuka

- Reminder channel/aggressiveness.
- Account/login/pairing detail.
- Credential store dan provider/model default.
- Numeric agent limits, memory limits, retention.
- Integrasi pertama, target LMS, packaging juri.
- MCP write exposure, expiry plan/approval, Activity Guide format.
- Apakah BYOK muncul saat onboarding atau setelah capture pertama.
- Dukungan iOS, Dark Mode, dan cache read-only opsional pasca-MVP.

## 15. Definition of done produk showcase

- First-run atau skip path dapat diselesaikan.
- User membuat task alami dan memperoleh draft.
- Deadline dapat menghasilkan preparation plan.
- Hari Ini, Kalender, dan Tugas konsisten.
- AI author/validator menghasilkan preview valid, dengan fallback deterministik bila provider tidak tersedia.
- Approval dan replan bekerja.
- Focus/outcome/reminder dasar bekerja.
- Web dan mobile terhubung ke kontrak yang sama.
- Mode manual tetap berfungsi saat AI gagal.
- Tidak ada task execution, secret leakage, atau mutation tanpa approval.
- Demo mahasiswa dapat diulang dari kondisi bersih.
