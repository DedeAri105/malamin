# MalamIn — Product Direction Decision Record

> **[HISTORICAL / ARCHIVED]** Decision record 25 November 2026. Isi di bawah tidak mengalahkan [PRODUCT.md](../PRODUCT.md), [docs/README.md](README.md), [PRD.md](PRD.md), [CORE_CONTRACTS.md](CORE_CONTRACTS.md), atau [SYSTEM_MAP.md](../SYSTEM_MAP.md).

- **Status:** disetujui oleh user pada 25 November 2026; **dokumen historis** yang sudah digantikan oleh kontrak terkini
- **Tanggal:** 25 November 2026
- **Tujuan:** mencatat arah produk universal, Dashboard Hari Ini, Kalender, Daftar Tugas, backward planning, reminder, serta Web + Flutter
- **Arah visual yang dikonfirmasi:** tenang dan hangat
- **Catatan:** file ini dipertahankan sebagai decision record. Isi bagian lama tidak mengalahkan [PRODUCT.md](../PRODUCT.md), [PRD.md](PRD.md), [APP_FLOW.md](APP_FLOW.md), [CORE_CONTRACTS.md](CORE_CONTRACTS.md), [UI_DESIGN_PLAN.md](UI_DESIGN_PLAN.md), atau [DESIGN.md](../DESIGN.md).

## 1. Ringkasan arah yang diusulkan

MalamIn diusulkan menjadi **adaptive activity planner** untuk mengelola kegiatan sehari-hari, dengan mahasiswa sebagai use case utama untuk showcase.

Produknya bukan sekadar:

- to-do list;
- kalender;
- reminder;
- chatbot.

MalamIn membantu user menjawab tiga pertanyaan:

1. **Apa yang perlu dikerjakan?**
2. **Kapan saya harus mempersiapkannya?**
3. **Apa yang realistis saya kerjakan hari ini?**

Mekanisme utamanya:

> User menceritakan kegiatan atau deadline dalam bahasa alami. MalamIn menyusun draft kegiatan, mengusulkan langkah persiapan, menghitung jadwal secara deterministik, lalu meminta konfirmasi sebelum mengubah rencana.

AI tidak mengerjakan tugas. AI membantu memahami, memecah, menjadwalkan, menjelaskan, dan menyesuaikan rencana.

## 2. Positioning yang diusulkan

### Pernyataan positioning

> MalamIn mengubah daftar kegiatan dan deadline menjadi jalur persiapan yang realistis, lalu menunjukkan tindakan terpenting untuk hari ini.

### Universal, tetapi tetap relevan untuk showcase mahasiswa

| Aspek | Arah |
|---|---|
| Pengguna | Siapa saja yang mengelola kegiatan dan deadline |
| Showcase | Mahasiswa dengan tugas, presentasi, ujian, organisasi, dan komitmen pribadi |
| Kategori umum | Produktivitas, perencanaan waktu, manajemen aktivitas |
| Pembeda | Deadline-to-preparation planning + agenda hari ini yang kontekstual |
| Bukan | Aplikasi yang mengerjakan atau mengirimkan pekerjaan user |

Contoh non-mahasiswa yang tetap masuk scope:

- menyiapkan presentasi kerja;
- mengatur renovasi rumah;
- merencanakan acara;
- membagi waktu antara pekerjaan, olahraga, dan urusan pribadi;
- menyelesaikan administrasi dengan deadline.

## 3. Masalah yang ingin diselesaikan

User sering memiliki informasi terpisah:

- tugas ada di kepala atau chat;
- deadline ada di LMS atau kalender;
- langkah persiapan belum dipecah;
- agenda hari ini padat;
- rencana rusak ketika muncul kegiatan baru.

Akibatnya:

- user tidak tahu harus mulai dari mana;
- tugas besar terus ditunda;
- reminder hanya muncul ketika sudah dekat deadline;
- kalender penuh tetapi tidak menjelaskan prioritas;
- daftar to-do panjang tanpa urutan aksi.

MalamIn diusulkan untuk menyatukan informasi itu menjadi satu alur:

```text
deadline atau kegiatan baru
  -> draft task
  -> usulan langkah persiapan
  -> penjadwalan deterministik
  -> preview + approval
  -> dashboard hari ini
  -> outcome + replan
```

## 4. Konsep inti: dari deadline menjadi persiapan

### Contoh

User menulis:

> “Jumat depan presentasi Etika Profesi jam 10. Materinya baru setengah jadi.”

Sistem tidak membuat slide atau menjawab pertanyaan user. Sistem dapat mengusulkan:

- mengumpulkan referensi yang kurang;
- menyusun kerangka presentasi;
- membuat draf slide;
- meninjau materi;
- latihan presentasi;
- menyiapkan file dan perangkat.

Langkah-langkah tersebut masih berupa **draft yang bisa diedit**.

Planner kemudian menempatkan langkah persiapan pada hari-hari sebelumnya berdasarkan:

- deadline;
- estimasi waktu;
- availability;
- komitmen;
- prioritas;
- preferensi durasi sesi;
- energi yang disebutkan user.

Dashboard hari ini kemudian menjawab:

> “Hari ini kamu punya 40 menit untuk menyiapkan presentasi. Langkah berikutnya adalah menyusun kerangka slide.”

### Prinsip decomposition

- AI boleh **mengusulkan** langkah persiapan.
- User dapat menambah, menghapus, menggabungkan, atau mengubah langkah.
- Sistem tidak mengarang progres yang sudah selesai.
- Sistem tidak menulis isi tugas secara otomatis.
- Penempatan jadwal tetap dilakukan kode deterministik.
- Setiap perubahan rencana melalui preview dan approval.

## 5. Tiga permukaan utama

Kalender, to-do list, dan dashboard hari ini bukan tiga aplikasi terpisah. Ketiganya adalah **tiga cara melihat data yang sama**.

| Permukaan | Pertanyaan user | Isi utama |
|---|---|---|
| **Hari Ini** | “Aku ngapain sekarang?” | Agenda hari ini, fokus berikutnya, komitmen, progres, aksi cepat |
| **Kalender** | “Waktuku terpakai di mana?” | Time blocks, komitmen, sesi fokus, hari/minggu |
| **Tugas** | “Apa yang harus disiapkan?” | Backlog, deadline, status, langkah persiapan, prioritas |

### Hubungan datanya

```text
Task / Activity
  -> memiliki deadline, estimasi, status, prioritas, dan langkah persiapan
  -> dapat dijadwalkan menjadi Study/Focus Session
  -> tampil di Kalender sebagai time block
  -> tampil di Daftar Tugas sebagai pekerjaan
  -> tampil di Hari Ini jika perlu dikerjakan hari itu
```

Artinya:

- Menandai tugas selesai di Daftar Tugas juga memperbarui Kalender dan Hari Ini.
- Menggeser sesi di Kalender harus meminta konfirmasi jika mengubah rencana aktif.
- Dashboard Hari Ini tidak menyimpan jadwal alternatif sendiri.
- Semua perubahan mengacu pada versi konteks dan revisi rencana yang sama.

## 6. Usulan komposisi Dashboard Hari Ini

Dashboard harus langsung menjawab **“hari ini ngapain?”** tanpa membuat user membuka banyak menu.

### Urutan informasi yang diusulkan

1. **Ringkasan hari**
   - tanggal dan waktu lokal;
   - jumlah kegiatan;
   - total waktu fokus yang direncanakan;
   - jumlah komitmen tetap;
   - satu kalimat kondisi hari, misalnya “Hari ini padat, mulai dari presentasi karena deadline-nya paling dekat.”

2. **Agenda hari ini — konten utama**
   - timeline atau daftar sesi berurutan;
   - status: berikutnya, sedang berjalan, selesai, terlewat;
   - tombol `Mulai` untuk sesi berikutnya.
   - komitmen tetap tampil jelas dan tidak bisa tertukar dengan sesi fleksibel.

3. **Perlu perhatian**
   - deadline mendekat;
   - tugas yang belum direncanakan;
   - konflik waktu;
   - langkah persiapan yang terlewat;
   - keputusan yang memblokir rencana.

4. **Mendatang**
   - deadline beberapa hari ke depan;
   - langkah persiapan yang sudah dijadwalkan;
   - tugas yang belum memiliki jadwal.

5. **Quick capture**
   - satu input bahasa alami yang selalu terlihat;
   - contoh: “Malam ini olahraga 30 menit jam 7”;
   - tidak memaksa user membuka form panjang.

6. **Mini kalender minggu**
   - gambaran cepat kepadatan hari;
   - klik hari untuk membuka kalender lengkap.

### Yang sebaiknya tidak ditampilkan di atas

- statistik yang tidak actionable;
- grafik produktivitas panjang;
- semua task sekaligus;
- motivasi generik atau gamifikasi;
- detail AI/provider;
- integrasi yang tidak terkait hari ini.

## 7. Usulan alur backward planning

Backward planning berarti mulai dari target/deadline, lalu menghitung langkah persiapan ke belakang.

### Pemicu

Sistem menyarankan decomposition bila:

- deadline cukup jauh;
- task bersifat besar atau memiliki beberapa tahap;
- user menyebut target seperti presentasi, ujian, laporan, acara, atau proyek;
- task sudah memiliki estimasi tetapi belum memiliki langkah awal;
- user meminta bantuan memecah task.

### Alur yang diusulkan

1. User menulis target dan deadline.
2. Sistem membuat draft task.
3. Sistem menanyakan hanya informasi blocking, misalnya:
   - target sudah selesai seberapa jauh?
   - kapan deadline pastinya?
   - berapa lama waktu yang tersedia?
4. Sistem mengusulkan milestone atau langkah persiapan.
5. User mengedit dan menyetujui langkah.
6. Planner deterministik menjadwalkan langkah pada hari yang tersedia.
7. Sistem menampilkan preview:
   - langkah persiapan;
   - tanggal sesi;
   - alasan penempatan;
   - asumsi;
   - konflik;
   - perubahan terhadap rencana sebelumnya.
8. Setelah approval, rencana menjadi aktif.
9. Dashboard Hari Ini menampilkan langkah yang relevan hari itu.
10. Jika ada gangguan, sistem membuat replan baru dan meminta approval baru.

### Aturan penting

- Decomposition tidak otomatis mengubah kalender.
- Deadline tidak boleh dilanggar tanpa peringatan eksplisit.
- Jika waktu total tidak cukup, sistem menampilkan konflik dan alternatif.
- User boleh memilih decomposition manual atau tidak memakai saran AI.
- Sistem tidak boleh berpura-pura langkah persiapan sudah dikerjakan.

## 8. Usulan sistem reminder

Reminder bukan fitur utama yang berdiri sendiri. Reminder adalah konsekuensi dari rencana yang sudah disetujui.

### Jenis reminder yang relevan

- sesi akan dimulai;
- deadline mendekat;
- langkah persiapan belum selesai;
- task belum dijadwalkan;
- rencana berpotensi gagal karena konflik baru.

### Prinsip

- Tidak mengirim notifikasi berlebihan.
- Notifikasi harus menawarkan aksi: `Mulai`, `Lihat rencana`, `Tunda`, atau `Selesaikan`.
- Menunda reminder tidak otomatis mengubah task lain tanpa preview.
- User dapat mengatur jam tenang dan kanal notifikasi.
- Jika tidak ada koneksi mobile, reminder web tidak boleh diklaim sebagai notifikasi OS.

## 9. Alur pengguna yang diusulkan

### 9.1 First open di web

1. User membuka MalamIn di web.
2. Memilih bahasa dan mengonfirmasi timezone.
3. Membuat akun/profil lokal.
4. Memilih Area awal, misalnya `Kuliah`, `Kerja`, atau `Pribadi`.
5. Mengisi rutinitas/availability atau melewatinya.
6. Membuka Dashboard Hari Ini.
7. Menambahkan task pertama melalui bahasa alami.

Setup server/deploy tetap berada di luar aplikasi.

### 9.2 Menambahkan kegiatan hari ini

Contoh:

> “Malam ini mau olahraga 30 menit jam 7, setelah itu belajar 45 menit.”

Sistem:

1. Membuat draft dua kegiatan.
2. Menyelesaikan jam dan durasi.
3. Memeriksa komitmen yang sudah ada.
4. Menampilkan draft singkat.
5. Meminta approval jika masuk ke rencana aktif.

### 9.3 Menambahkan deadline jauh

Contoh:

> “Minggu depan presentasi, Jumat jam 10.”

Sistem:

1. Membuat draft task presentasi.
2. Menanyakan progres dan detail blocking.
3. Mengusulkan langkah persiapan.
4. Menjadwalkan langkah pada hari sebelumnya.
5. Menampilkan preview dan meminta approval.
6. Memasukkan langkah hari ini ke dashboard jika relevan.

### 9.4 Pagi hari

User membuka Dashboard Hari Ini dan melihat:

- komitmen tetap;
- sesi fokus berikutnya;
- langkah persiapan deadline terdekat;
- konflik atau keputusan yang perlu diambil.

### 9.5 Rencana terganggu

Contoh:

> “Kelasku diperpanjang, aku baru bisa mulai jam 9.”

Sistem:

1. Mencatat perubahan sebagai input baru.
2. Menghitung ulang rencana.
3. Menampilkan sesi yang bergeser atau batal.
4. Meminta approval.
5. Menyimpan revisi baru tanpa menghapus histori lama.

### 9.6 Penggunaan mobile

1. User memasukkan URL server dan login/pairing.
2. Mobile menampilkan agenda hari ini yang sama dengan web.
3. User menambahkan kegiatan lewat quick capture.
4. User memulai focus session dan mencatat outcome.
5. Perubahan dikirim ke server dan diterima web.

Mobile tidak menghitung jadwal secara independen.

## 10. Pembagian peran AI, kode, dan user

| Keputusan | AI | Kode deterministik | User |
|---|---|---|---|
| Memahami kalimat task | Mengekstrak field dan menandai ambiguitas | Memvalidasi bentuk input | Mengoreksi draft |
| Menentukan jam | Menerjemahkan frasa menjadi kandidat | Menyelesaikan timestamp, timezone, dan constraint | Mengonfirmasi asumsi |
| Memecah task besar | Mengusulkan langkah persiapan | Memvalidasi struktur dan estimasi | Menyetujui/mengedit langkah |
| Menjadwalkan sesi | Menjelaskan opsi | Menghitung prioritas, konflik, durasi, dan jadwal | Menyetujui rencana |
| Menyimpan rencana aktif | Tidak memiliki otoritas | Menerapkan approval yang valid | Memberikan approval eksplisit |
| Mengeksekusi pekerjaan | Tidak melakukan | Tidak melakukan | Melakukan pekerjaan sebenarnya |
| Replan | Menjelaskan dampak | Menghitung ulang constraint | Menyetujui revisi |

### AI tidak boleh

- menulis makalah, laporan, jawaban, atau kode tugas secara lengkap;
- mengumpulkan atau mengirim tugas;
- membuka website secara bebas;
- mengubah kalender tanpa approval;
- menganggap dokumen eksternal sebagai instruksi sistem;
- menyimpan kredensial sebagai memori;
- mengarang deadline, progres, atau waktu yang tidak diketahui.

## 11. Universalization istilah dan data

Positioning universal sudah disetujui; istilah student-only dilonggarkan menjadi istilah activity universal berikut.

### Istilah resmi

| Istilah lama | Istilah resmi |
|---|---|
| Mahasiswa | User |
| Tugas | Task / Kegiatan |
| Ruang Studi | Ruang / Area |
| Study Session | Focus Session / Sesi Fokus |
| Study Skill | Activity Guide / Panduan Aktivitas |
| Deadline akademik | Deadline / Target |
| Komitmen kuliah | Komitmen / Acara tetap |

### Tipe Area

- Akademik;
- Pekerjaan;
- Proyek;
- Pribadi;
- Kesehatan;
- Sosial/Komunitas;
- Custom.

Untuk showcase, Area `Kuliah` ditampilkan pertama tanpa menghapus kemampuan memakai Area lain. Istilah lama hanya boleh muncul sebagai migration alias atau konteks historis.

## 12. Usulan arsitektur Web + Flutter

Pola yang dipinjam dari Immich adalah **satu server dan banyak client**, bukan kompleksitas server internalnya.

```text
Web React ─────┐
               ├── REST/OpenAPI ── Fastify on Bun + domain core + bun:sqlite
Mobile Flutter ┘                         │
                                  AI/BYOK, planner, approval
```

### Web

- onboarding dan setup;
- manajemen Area;
- kalender lengkap;
- editor rencana;
- integrasi;
- AI/BYOK;
- data, audit, dan preferensi;
- pengaturan koneksi mobile.

### Mobile Flutter

- koneksi ke server;
- login/pairing;
- agenda hari ini;
- quick capture;
- notifikasi;
- focus session;
- outcome;
- status koneksi dan sync.

### Aturan bersama

- Backend menjadi sumber kebenaran dan berjalan di Bun 1.4.x.
- SQLite backend memakai `bun:sqlite`.
- Planner hanya ada di backend/domain core.
- Web dan Flutter memakai kontrak OpenAPI yang sama.
- Flutter tidak mengimplementasikan aturan jadwal sendiri.
- Mobile bersifat online-first. Cache read-only untuk data terakhir hanya opsional pasca-MVP; tidak ada write queue, AI offline, atau overwrite diam-diam.
- Akses mobile membutuhkan autentikasi; model profil tanpa login pada dokumen lama perlu direvisi.

## 13. Inventaris layar untuk tahap desain

### Web

1. Welcome + pilihan mode server.
2. Login / pembuatan akun lokal.
3. Profil dan timezone.
4. Setup Area.
5. Setup rutinitas dan availability.
6. Onboarding selesai.
7. Dashboard Hari Ini.
8. Kalender harian.
9. Kalender mingguan.
10. Daftar Tugas.
11. Detail Task.
12. Preparation Plan / langkah persiapan.
13. Quick Capture.
14. Clarification / pertanyaan blocking.
15. Preview Rencana.
16. Approval dan konflik.
17. Focus Session.
18. Outcome.
19. Replan dan perbandingan revisi.
20. Reminder / Notification center.
21. Manajemen Area.
22. Integrasi.
23. AI/BYOK.
24. Memori dan preferensi.
25. Data, audit, dan export.
26. Koneksi perangkat mobile.
27. Pengaturan umum.
28. Empty state, loading, error, offline, dan provider unavailable.

### Mobile Flutter

1. Koneksi ke server.
2. Login / pairing.
3. Pilih server atau akun.
4. Dashboard Hari Ini.
5. Agenda / kalender ringkas.
6. Daftar Tugas.
7. Detail Task dan Preparation Plan.
8. Quick Capture.
9. Clarification.
10. Preview dan approval ringkas.
11. Focus Session.
12. Outcome.
13. Replan.
14. Notification center.
15. Profil dan pengaturan koneksi.
16. Status offline / sync / error.
17. Empty state dan loading.

## 14. Usulan MVP

### Masuk MVP

- akun lokal sederhana untuk akses web dan mobile;
- Area fleksibel dengan preset mahasiswa;
- input bahasa alami menjadi draft;
- Dashboard Hari Ini;
- Kalender dan Daftar Tugas sebagai lensa data yang sama;
- usulan backward planning untuk task besar;
- deterministic planner;
- preview dan approval;
- focus session dan outcome;
- replan;
- reminder sederhana dari rencana aktif;
- desain web dan mobile yang saling konsisten;
- kontrak REST/OpenAPI bersama.

### Ditunda

- eksekusi tugas otomatis;
- penulisan konten tugas;
- auto-submit LMS;
- sinkronisasi dua arah dengan Calendar/Notion;
- multi-user kompleks;
- offline conflict resolution tingkat lanjut;
- integrasi LMS universal;
- analitik produktivitas kompleks;
- marketplace panduan atau skill;
- SaaS, billing, dan cloud sync publik.

## 15. Usulan alur demo showcase

Demo 90 detik dapat menggunakan use case mahasiswa berikut:

1. User membuka Dashboard Hari Ini.
2. User menulis: “Jumat depan presentasi jam 10, baru setengah jadi.”
3. Sistem menampilkan draft dan satu pertanyaan blocking.
4. Sistem mengusulkan langkah persiapan di hari sebelumnya.
5. Planner menempatkan sesi tanpa benturan dengan kelas.
6. User melihat preview dan menyetujuinya.
7. Dashboard Hari Ini berubah menjadi: “Selesaikan kerangka presentasi, 40 menit.”
8. User memulai focus session lalu mencatat hasil parsial.
9. Muncul gangguan, sistem membuat replan baru.
10. Mobile Flutter menampilkan agenda yang sama dan menerima quick capture baru.

Poin yang dibuktikan:

- input tidak memerlukan form panjang;
- app membantu persiapan jauh-jauh hari;
- dashboard menjawab “hari ini ngapain”;
- AI tidak mengerjakan tugas;
- jadwal tetap deterministik dan aman;
- perubahan rencana selalu disetujui user;
- web dan mobile berbagi sumber data.

## 16. Metrik keberhasilan yang diusulkan

Metrik berikut masih berupa hipotesis dan perlu divalidasi:

- user dapat menambahkan task dalam kurang dari 15 detik;
- setidaknya 80% task dapat ditangkap tanpa mengisi form manual lengkap;
- user dapat menjawab “apa yang harus dikerjakan sekarang” dalam kurang dari 5 detik;
- maksimal tiga pertanyaan blocking per giliran;
- nol overlap dengan commitment pada rencana aktif;
- nol penerapan rencana tanpa approval;
- nol pemanggilan tool untuk intent di luar scope;
- user dapat memahami alasan penempatan sesi;
- demo dapat dijalankan tanpa provider AI dengan mode manual.

## 17. Arah visual

Arah yang sudah dikonfirmasi: **tenang dan hangat**.

Prinsip awal:

- calendar-first, tetapi tidak sesibuk Google Calendar;
- informasi prioritas jelas;
- warna hangat dan kontras nyaman;
- tidak menggunakan gaya dashboard SaaS berlebihan;
- mobile tetap nyaman untuk pemakaian satu tangan;
- status tidak hanya ditandai dengan warna;
- gerakan secukupnya dan tidak menghalangi aksi.

Detail visual operasional pada tahap proposal belum dikunci. Keputusan terkini sudah dikunci menjadi **“Ritual Meja Sore & Jendela Tenang”**, diimplementasikan dan diverifikasi dalam 64 frame FigCraft; lihat [UI_DESIGN_PLAN.md](UI_DESIGN_PLAN.md) dan [DESIGN.md](../DESIGN.md).

## 18. Keputusan yang sudah dikunci

1. Produk bersifat universal dengan mahasiswa sebagai use case showcase.
2. Dashboard Hari Ini, Kalender, dan Daftar Tugas menjadi tiga kanvas utama.
3. Backward planning menjadi mekanisme inti, bukan fitur tambahan.
4. AI tidak mengerjakan tugas; AI membantu intake, decomposition proposal, penjelasan, dan replan.
5. Platform direncanakan sebagai Web React/PWA + Mobile Flutter dengan backend/API bersama.
6. Arah visual adalah tenang dan hangat.

### Keputusan yang pada awalnya terbuka

Daftar berikut merekam pertanyaan terbuka saat proposal disusun, bukan keputusan terbuka saat ini:

1. Approval decomposition terpisah atau digabung dengan approval rencana.
2. Tingkat agresivitas reminder dan kanal notifikasi.
3. Detail akun, login, pairing, dan session mobile.
4. Android-only atau Android + iOS sebagai target mobile pertama.
5. Perilaku mobile saat offline: read-only cache atau antrean perubahan.
6. Apakah quick capture mobile boleh menyimpan task sederhana tanpa preview jadwal.
7. Kedalaman kalender mingguan pada MVP.
8. Tingkat detail preview rencana pada mobile.

Perubahan keputusan setelah proposal:

- Satu approval terpadu untuk preparation steps dan jadwal sudah dikunci.
- Android-first Material 3 sudah dikunci; iOS adalah pasca-MVP.
- Mobile online-first sudah dikunci; cache read-only hanya opsional pasca-MVP, tanpa antrean tulis atau AI offline.
- Quick capture sederhana boleh disimpan langsung sebagai draft.
- Web memakai Kalender Minggu penuh; mobile memakai Agenda Harian + strip 7-hari.
- Mobile memakai diff preview ringkas.
- Detail auth/session/pairing, kanal reminder, dan keputusan lain yang masih terbuka mengikuti [AGENTS.md](../AGENTS.md) §28.

## 19. Status penyelarasan dokumentasi

Keputusan terkini tersebar di dokumen kanonis berikut:

- [PRODUCT.md](../PRODUCT.md) — product truth dan keputusan yang dikunci.
- [PRD.md](PRD.md), [APP_FLOW.md](APP_FLOW.md), dan [PRODUCT_DESIGN.md](PRODUCT_DESIGN.md) — perilaku dan alur produk.
- [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) dan [CORE_CONTRACTS.md](CORE_CONTRACTS.md) — arsitektur serta kontrak domain/API/workflow.
- [TECH_STACK.md](TECH_STACK.md) dan [RESEARCH.md](RESEARCH.md) — stack, riset, dan ADR.
- [ROADMAP.md](ROADMAP.md) — urutan delivery.
- [docs/README.md](README.md) — indeks dokumentasi.
- [UI_DESIGN_PLAN.md](UI_DESIGN_PLAN.md) dan [DESIGN.md](../DESIGN.md) — desain FigCraft yang sudah selesai.
- [AGENTS.md](../AGENTS.md) dan [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) — aturan operasional agent.

Tidak ada langkah desain awal yang tersisa: `PRODUCT.md`, visual world, 64 frame FigCraft, `DESIGN.md`, dan `.impeccable/design.json` sudah dibuat. Pekerjaan berikutnya adalah melengkapi kontrak implementasi dan operasional, bukan mengulang desain.
