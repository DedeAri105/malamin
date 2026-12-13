# MalamIn — Rencana Desain UI/UX & Eksekusi FigCraft

> **[HISTORICAL / ARCHIVED]** Artefak pra-implementasi (25 November 2026). Angka, navigasi, dan istilah di bawah mencerminkan desain saat itu dan tidak mengalahkan [SYSTEM_MAP.md](../SYSTEM_MAP.md), [docs/README.md](README.md), atau [DESIGN.md](../DESIGN.md).

- **Status:** **Selesai Dibangun & Diverifikasi** — 64 frame (34 Web + 18 Mobile Android M3 + 12 State Matrix), **24 master component dalam 18 keluarga reusable**, dan **12 shared styles** tersedia di [malamin-ui.figcraft](file:///C:/Users/ASUS/Documents/FigCraft/malamin-ui.figcraft). Arah visual terpilih `assigned` (*Ritual Meja Sore & Jendela Tenang*; `buildPath: code`), lolos **Verdict Pass** reviewer independen (`disposition: ship`, 15/15 checklist [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) §18 **PASS**), serta terdokumentasi di [DESIGN.md](../DESIGN.md) dan [.impeccable/design.json](../.impeccable/design.json).
- **Tanggal:** 25 November 2026
- **Platform Target:** Web React/PWA (`1440×900`) + Mobile Flutter Android-first Material 3 (`412×915`)
- **Mode Desain (Impeccable):** `Operate` (aplikasi kerja harian: keterbacaan, konsistensi, affordance familiar, dan ketenangan operasional lebih diutamakan daripada ornamentasi)
- **Batasan Repositori:** *Documentation & Design-only*. Belum ada `package.json`, scaffold, source code aplikasi, atau database yang dibuat.
- **Catatan Lokasi File Native:** Karena batas keamanan automation write-root FigCraft (`C:\Users\ASUS\Documents\FigCraft`), file native disimpan di `C:\Users\ASUS\Documents\FigCraft\malamin-ui.figcraft` (`910,974` bytes), dan 21 tangkapan layar review berada di `.impeccable/review/`.

## 1. Tujuan dan Dokumen Acuan

Dokumen ini menjadi cetak biru operasional untuk membangun sistem desain, komponen reusable, 34 layar Web, 18 layar Mobile Android, serta 12 varian state di FigCraft berdasarkan:

1. [PRODUCT.md](../PRODUCT.md) — *Product truth* resmi hasil Impeccable `init` (`Platform: adaptive`).
2. [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) — Inventaris frame wajib, batasan komponen/AI/API, dan checklist review.
3. [PRODUCT_DESIGN.md](PRODUCT_DESIGN.md) — Arsitektur informasi, komposisi layar, copy guidelines, dan aksesibilitas.
4. [APP_FLOW.md](APP_FLOW.md) — State machine, wizard first-run, tiga kanvas, backward planning, reminder, mobile states, dan error recovery.
5. [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) & [PRD.md](PRD.md) — Invarian AI-authored candidate + reject-only validation, deterministic fallback, approval (`draftId`, `planHash`, `contextVersion`), dan batas out-of-scope.

---

## 2. Sintesis Riset Desain & Benchmark Pola UX

Riset pola produk sejenis dilakukan pada empat kelompok aplikasi/pola untuk memastikan MalamIn terasa akrab secara langsung (*earned familiarity*) tanpa meniru gaya dashboard SaaS yang bising:

| Kelompok Referensi | Produk / Pola Acuan | Pola UX yang Diadopsi ke MalamIn | Pola yang Ditolak |
|---|---|---|---|
| **Calm & Warm Daily Planners** | **Sunsama, Amie, Structured, Things 3** | Lapisan netral hangat (*warm off-white layering*) tanpa bayangan berat; ritual harian *"Hari Ini"* yang memandu fokus alih-alih daftar tak berujung; *progressive disclosure* (sidebar/panel dapat diringkas); checklist dan transisi lembut tanpa badge merah penghakiman. | Gamifikasi/streak agresif, warna neon di mode gelap paksa, atau kartu dashboard metrik yang tidak bisa ditindaklanjuti. |
| **Backward Planning & Neuro-Inclusive Execution** | **Tiimo, Morgen, Akiflow** | Pemisahan tegas antara **Inbox Draft** (belum terjadwal) dan **Timeline Aktif** (terjadwal); checklist langkah persiapan (*PreparationStep*) berbobot menit yang bisa diedit sebelum masuk kalender; blok waktu proporsional; transisi ke layar **Focus Session** satu langkah mikro dengan timer tenang. | AI otomatis menjadwalkan atau menandai langkah selesai di belakang layar tanpa pratinjau. |
| **Human-in-the-Loop Schedule Approval** | **Diff-First Calendar Staging** | **Ghost-to-Solid Staging:** sesi usulan atau hasil replan tampil sebagai blok bergaris putus (*dashed ghost*) di atas jadwal aktif; **Reasoning Chip** ringkas per keputusan (*"Dipindah ke 19.30 agar tidak bentrok Kelas Etika"*); lencana pelanggaran batasan (`#C58B2A`); bar keputusan eksplisit (`Ubah` / `Tolak` / `Setujui`). | Tombol ambigu *"Simpan"*, modal buram yang menutupi konteks kalender, atau auto-apply tanpa diff. |
| **Local-First Mobile Pairing** | **Immich QR Onboarding Pattern** | Layar awal Mobile menempatkan tombol utama **"Pindai Kode QR dari Web"** berdampingan dengan fallback sekunder **"Masukkan URL Server Manual"** + PIN/sesi lokal; pemeriksaan koneksi bertahap yang membedakan URL LAN lokal, perlu login ulang, offline, dan konflik sinkronisasi. | Memaksa user non-teknis mengetik alamat IP/port panjang tanpa bantuan QR atau menyembunyikan status koneksi/stale data. |

---

## 3. Matriks Keputusan UX (Terkunci vs Terbuka)

### 3.1 Keputusan yang Sudah Dikunci User

1. **Model Approval & Quick Capture (Satu Approval Terpadu):**
   - Untuk task ber-deadline (*backward planning*), user meninjau dan mengedit daftar `PreparationStep[]` terlebih dahulu sebagai **draft** (edit judul, durasi, urutan, hapus, tambah).
   - Setelah AI author mengusulkan slot waktu (atau fallback deterministik bekerja), kode memvalidasi constraint sebelum user meninjau **Plan Preview** yang memuat langkah persiapan sekaligus sesi jadwalnya, konflik/alternatif, alasan, sumber planning, dan diff, lalu memutuskan lewat **satu approval terpadu** (`Ubah`, `Tolak`, `Setujui`).
   - Untuk kegiatan sederhana dari *Quick Capture* tanpa mutasi jadwal aktif, user boleh langsung menekan **Simpan sebagai Draft** tanpa memicu preview jadwal.
2. **Target Mobile Online-First, Pairing, & Offline:**
   - **Android-first** mengikuti **Material Design 3** dengan tema hangat MalamIn (*NavigationBar* 4 tujuan utama, *FloatingActionButton* tunggal untuk Quick Capture, target sentuh minimum `48×48dp` berjarak `8dp`, dan dukungan navigasi sistem Back).
   - **Koneksi Server Lokal:** pairing utama via **Pindai Kode QR** yang ditampilkan pada Web (*First-run* & *Pengaturan → Mobile & Devices*), dengan fallback eksplisit **URL Server + PIN/Sesi Lokal**.
   - **Mobile online-first:** quick capture, AI agent, approval, outcome, replan, dan snooze memerlukan server. Saat offline, seluruh aksi tulis dan AI nonaktif. Cache read-only untuk data Hari Ini/Kalender/Tugas terakhir hanya opsional pasca-MVP; tidak ada write queue, antrean draft offline, atau overwrite diam-diam.
3. **Cakupan Tema, Kalender Mingguan, & Preview Mobile:**
   - **Tema MVP:** fokus **Light mode hangat** (`#FAF8F3`) untuk seluruh 52 frame MVP FigCraft (Dark mode ditandai untuk iterasi pasca-MVP).
   - **Kalender Mingguan:** Web menampilkan **Kalender Minggu grid 7-hari penuh** (selain Kalender Hari); Mobile menampilkan **strip ringkasan 7-hari di atas Agenda Harian** agar tetap nyaman satu tangan.
   - **Plan Preview Mobile:** menampilkan ringkasan **diff sebelum → sesudah**, konflik utama, alasan, dan tombol keputusan (`Ubah` / `Tolak` / `Setujui`), dengan tautan opsional *"Lihat detail penuh di Web"* untuk skenario multi-hari yang padat.

### 3.2 Penanganan Keputusan yang Masih Terbuka

Keputusan terbuka pada [AGENTS.md](../AGENTS.md) §28 dan [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) §19 **tidak diputuskan sepihak**. Frame FigCraft sudah diberi anotasi komentar desain (*design assumption marker*) pada slot berikut:

- **Kanal & agresivitas reminder:** UI menyediakan pengaturan *Quiet Hours* dan batas frekuensi per hari, sementara pilihan kanal push/web notification ditandai sebagai opsi yang menunggu keputusan backend.
- **Expiry default PlanDraft / Approval:** PlanDraft berlaku 24 jam (`PLAN_DRAFT_TTL_MINUTES = 1440`); Plan Preview tidak menandai kedaluwarsa selama sesi review normal, tetapi tetap menampilkan state pemulihan *"Susun ulang"* bila draft lama dibuka kembali atau context version berubah.
- **Format final Activity Guide:** layar *Activity Guides* digambarkan sebagai dokumen terstruktur (judul, langkah checklist, estimasi default, versi) yang netral terhadap format Markdown/JSON.
- **Integrasi live pertama & target LMS:** layar *Sumber & Integrasi* menampilkan Google Calendar, Notion, dan LMS (read-only/paste) dengan status `not_connected` / `ready` / `error` dan impor selalu masuk sebagai draft.

---

## 4. Impeccable Visual World Workshop & Pilihan Arah Visual

Sesuai `impeccable/reference/new-work.md` dan `mode-operate.md`, world visual hanya menyumbang **tipografi, palet, kepadatan (density), dan satu signature move**—bukan memaksa layar aplikasi terlihat seperti poster atau artifak cetak.

### 4.1 Tujuh Kandidat Grounded (Lintas 5 Keluarga Material/Grafis)

1. **Arsip Jadwal Ruang Baca Kampus** (*Editorial & Library Index*): kartu bernapas di atas kertas `#FAF8F3`, penanda draft bergaris putus pensil vs blok aktif tinta solid.
2. **Papan Keberangkatan Peron Tenang** (*Transit Wayfinding*): top/side rail tegas `#244B5A`, angka tabular presisi, pita poros waktu dengan chip alasan pergeseran (`+30m`).
3. **Meja Studio & Baki Kerja Terpilah** (*Spatial Architectural Craft*): pemisahan tiga lapisan tonal (`#FAF8F3` kanvas, `#F3EEE5` baki samping, `#FFFFFF` kertas kerja utama).
4. **Penanggalan Dinding Risograph Dua-Tinta** (*Contemporary Print*): arsiran diagonal non-warna untuk komitmen tetap vs blok solid untuk sesi fokus.
5. **Buku Panduan Lapangan & Pos Persiapan** (*Field Documentation*): tangga pos mundur (*Backward Milestone Ladder*) dari deadline ke hari ini.
6. **Meja Baca Sore Hening ("MalamIn" Ritual)** (*Evening Study & Hospitality*): fokus pada jendela waktu malam yang realistis, pembatas *Quiet Hours Horizon*, dan kontras hangat bebas tekanan.
7. **Ubin Waktu Proporsional Taktil** (*Modular Physical Tiles*): blok durasi proporsional yang terhubung langsung ke layar mikro-fokus statis.

### 4.2 Hasil `impeccable concept-seed`

- **Perintah dijalankan:** `impeccable.cmd concept-seed --scope direction --mode operate` (setelah `PRODUCT.md` ditulis).
- **Seed Reference:** `seed:d2ecd45a87145c3a`
- **Assigned Index:** `6` (**Kandidat #6: Meja Baca Sore Hening / "MalamIn" Ritual**)
- **Status Roll (Transparansi Penuh):** Roll berjalan dalam mode **`degraded`** karena endpoint katalog `impeccable.style/api/roll` tidak dapat dijangkau dari lingkungan shell ini (`no local catalog`, `0 catalog challengers`, dan `0 quality-bar boards`). Oleh karena itu, perbandingan di bawah menyajikan **Assigned Direction (#6)**, **Impeccable's Pick (#1)**, dan **Standing Exit (Category Canon)** untuk dipilih secara eksplisit oleh user sebelum pembuatan `.figcraft`.

- **Status Konfirmasi User:** **TERPILIH & DIKUNCI** — **Opsi A (`assigned`)**: *"Ritual Meja Sore & Jendela Tenang"* dipilih langsung oleh user melalui **Impeccable Decision Board** (`serve-question` key `37c3a22f`, `buildPath: code`, `buildPathFlipped: false`).

### 4.3 Kartu Perbandingan Arah Visual (Hasil Pilihan)

#### Opsi A — Assigned Direction (Roll #6): **"Ritual Meja Sore & Jendela Tenang"** *(TERPILIH)*

- **Thesis:** Menggantikan rasa panik akibat daftar tugas tanpa akhir dengan **panggung "Sekarang / Jendela Tersisa"**—menggabungkan ketertiban aplikasi kalender modern dengan ritme manusiawi yang berhenti sopan saat *Quiet Hours* tiba.
- **Palet & Tonal Layering:**
  - Kanvas utama `#FAF8F3` (*Warm Paper*), baki navigasi/panel sekunder `#F3EEE5` (*Sand Tray*), kartu kerja aktif `#FFFFFF` berborder `#E7E1D8`.
  - Aksi & struktur utama Deep Teal `#244B5A`, target/deadline Terracotta Coral `#E07A5F`, selesai/aman Sage Lime `#A3B18A`, konflik/peringatan Amber `#C58B2A`, teks `#1F2933` & `#6B7280`.
- **Tipografi:** `Open Sans` (Web) + `Roboto` pada Android M3 Type Scale, dengan `Cascadia Mono` untuk metadata teknis dan angka waktu memakai `tabular-nums` agar jam mulai–selesai dan timer sejajar rapi.
- **First Viewport (Dashboard Hari Ini):**
  - Sidebar kiri ringkas (`232px`, latar `#F3EEE5`) memuat Hari Ini, Kalender, Tugas, Area, Reminder, dan Pengaturan.
  - Area utama lapang (`#FAF8F3`): Header tanggal/timezone/sync status + tombol global Composer; Kartu Hero **"Sesi Berikutnya"** (1 task, 1 langkah persiapan, durasi, tombol `Mulai Sesi`); Timeline harian berurutan yang menampilkan komitmen tetap (arsiran lembut) dan sesi fokus (blok solid), ditutup oleh **Pembatas Quiet Hours** di bagian bawah; Rail kanan (`320px`) untuk *"Perlu Perhatian"* (konflik/draft menunggu approval) dan *"Komitmen Terdekat"*.
- **Signature Move:** **Kartu Jendela Waktu & Pembatas Quiet Hours + Pembeda Draft Garis Putus vs Aktif Solid**—user langsung melihat batas waktu realistis hari ini (mis. `19.00–21.30 WIB sebelum jam tenang 22.00`) serta mana blok yang masih usulan (`dashed`) versus rencana resmi (`solid`).
- **Cross-Surface Web → Android M3:** Lapisan `#FAF8F3` / `#F3EEE5` / `#FFFFFF` diterjemahkan ke `MaterialTheme.colorScheme` (`surface`, `surfaceContainerLow`, `surfaceContainerLowest`) dengan `NavigationBar` 4 tab dan FAB tunggal `#244B5A`.
- **Honest Risk:** Jika kontras antara `#FAF8F3` dan `#FFFFFF` terlalu tipis pada monitor ber-gamma rendah, kartu dapat terlihat menyatu; mitigasi wajib berupa border `#E7E1D8` `1px` dan pembeda tonal `#F3EEE5` yang jelas pada sidebar/panel sekunder.

#### Opsi B — Impeccable's Pick (Kandidat #1): **"Arsip Jadwal Ruang Baca"**

- **Thesis:** Berangkat dari kejelasan jadwal cetak akademik/kerja—menonjolkan **Tangga Persiapan Mundur (*Backward Milestone Ladder*)** sebagai motif utama di Hari Ini dan Task Detail, dengan kepadatan sedikit lebih tinggi untuk pengguna dengan banyak mata kuliah/proyek paralel.
- **Palet & Tipografi:** Palet dasar sama (`#FAF8F3`, `#244B5A`, `#E07A5F`, `#A3B18A`), dengan garis pemisah `#DDD5C7` yang sedikit lebih tegas dan judul memakai `Source Sans 3` semi-bold.
- **First Viewport & Signature Move:** Header bar `#244B5A` tipis atau tab filter Area yang dominan di atas timeline; setiap deadline menampilkan bilah mini langkah persiapan (*"2/4 langkah siap • 135m tersisa"*).
- **Honest Risk:** Terasa lebih struktural/padat (*spreadsheet-adjacent*) dibanding kehangatan Opsi A, sehingga bisa terasa sedikit formal bagi pengguna non-akademik atau saat energi malam sedang rendah.

#### Opsi C — Standing Exit (Category Canon): **"Kanvas Kalender Hangat Standar"**

- **Thesis:** Standar kategori *calm planner* modern (setara Sunsama/Amie dalam palet hangat `#FAF8F3`), memakai komponen standar yang paling familiar tanpa *signature move* khusus *Quiet Hours Horizon* atau *Milestone Ladder*.
- **Honest Risk:** Aman dan langsung dipahami juri dalam 3 detik, namun pembeda visual terhadap aplikasi planner umum lebih mengandalkan alur preview/approval ketimbang identitas permukaan.

---

## 5. Arsitektur Design System & Token Awal (Web + Android M3)

### 5.1 Token Warna Semantik & Aksesibilitas Non-Warna

> **Catatan:** Nilai hex berikut adalah titik awal dari [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) §5 yang diperkaya dengan token container/error agar siap dipakai untuk Web & Material Design 3. Token final dikunci di `DESIGN.md` & `design.json` setelah prototipe FigCraft selesai diinspeksi.

| Peran Semantik | Hex | Penggunaan Web | Pemetaan Material 3 (Android) | Indikator Non-Warna Wajib |
|---|---|---|---|---|
| `bg.canvas` | `#FAF8F3` | Latar kanvas utama (Warm Paper) | `surface` | — |
| `bg.subtle` | `#F3EEE5` | Sidebar, rail sekunder, strip minggu | `surfaceContainerLow` / `surfaceVariant` | Garis pemisah `1px` |
| `bg.surface` | `#FFFFFF` | Kartu aktif, editor draft, modal | `surfaceContainerLowest` | Border `1px solid #E7E1D8` |
| `ink.primary` | `#1F2933` | Judul, isi utama, angka waktu | `onSurface` | Kontras tinggi (`>11:1` di atas `#FAF8F3`) |
| `ink.muted` | `#6B7280` | Subjudul, metadata, label sekunder | `onSurfaceVariant` | Ukuran & hierarki jelas |
| `brand.primary` | `#244B5A` | CTA utama (`Setujui`, `Mulai`), blok fokus aktif | `primary` (onPrimary `#FFFFFF`) | Blok solid + ikon jam/play |
| `brand.primarySoft` | `#E6EEF1` | Latar blok sesi fokus aktif & chip terpilih | `primaryContainer` | Border kiri solid `3px #244B5A` |
| `accent.coral` | `#E07A5F` | Penanda `Deadline`, prioritas hangat | `tertiary` / `tertiaryContainer` (`#FBEAE5`) | Ikon bendera/target + label `"Deadline"` |
| `accent.lime` | `#A3B18A` | Selesai, progres aman, status terhubung | `secondary` / `secondaryContainer` (`#ECF1E6`) | Ikon centang + teks `"Selesai"` / `"Tersambung"` |
| `state.warning` | `#C58B2A` | Konflik jadwal, waktu kurang, butuh konfirmasi | Custom Warning (`#FDF4E3` container) | Ikon segitiga/seru + label teks alasan |
| `state.danger` | `#B84A39` | Aksi destruktif (hapus/reset), error fatal, expired | `error` (`#FBE9E7` container) | Ikon peringatan + teks aksi pemulihan |
| `border.default` | `#E7E1D8` | Pemisah kartu, tabel, grid kalender | `outlineVariant` | Solid (aktif) vs Dashed `1.5px` (draft/usulan) |

**Aturan Visual Status Jadwal (Anti-Ambiguitas):**
1. **Rencana Aktif (`FocusSession`):** latar `#E6EEF1`, border kiri solid `3px #244B5A`, ikon lingkaran/play.
2. Draft / Usulan / Replan Preview (`PlanDraft`): latar `#FFFFFF` atau `#FAF8F3`, border **putus-putus** `1.5px dashed #244B5A`, lencana `"Usulan"` / `"Menunggu Persetujuan"`; tampilkan sumber `Direncanakan AI` atau `Mode deterministik`.
3. **Komitmen Tetap (`Commitment`):** latar `#F3EEE5` dengan pola **arsiran diagonal halus** atau ikon gembok/pin, tidak dapat tertumpangi planner.
4. **Task Tanpa Waktu (`Unscheduled`):** tampil pada area backlog/all-day dengan chip *"Belum dijadwalkan"*, **tidak pernah** dirender sebagai komitmen di slot jam.

### 5.2 Tipografi (Operate Mode)

Menghindari daftar klise generik yang dilarang Impeccable (`Inter-as-display`, `Plus Jakarta Sans`, `DM Sans`, `Outfit`, `Space Grotesk`, dll.), sistem memakai satu keluarga sans-serif workhorse yang jernih, manusiawi, dan memiliki angka tabular:

- **Web:** **`Open Sans`** untuk judul, UI label, body, dan data; selalu aktifkan `font-variant-numeric: tabular-nums` pada jam kalender, durasi menit, dan timer fokus. Skala fixed `rem` dengan rasio ketat (`12px` caption/meta, `13px` label/chip, `14px` UI body, `16px` card title, `20px` section heading, `24px–28px` page title).
- **Android Flutter:** **`Roboto`** dipetakan ke Material 3 `TextTheme` dengan satuan `sp` agar mengikuti pengaturan ukuran font sistem Android; lantai minimum `11sp`–`12sp`, body `14sp`–`16sp`.
- **Metadata teknis:** **`Cascadia Mono`** untuk `planHash`, request ID, dan detail teknis; tidak dipakai untuk body copy.

### 5.3 Grid, Spacing, Radius, & Motion

- **Grid Dasar:** skala `8px` (`4, 8, 12, 16, 20, 24, 32, 40`).
- **Frame Viewport FigCraft:**
  - **Web Desktop:** `1440 × 900` (Sidebar `232px` + Konten Utama `minmax(0, 1fr)` + Rail/Drawer kontekstual `340px–380px`).
  - **Mobile Android:** `412 × 915` (atau `390 × 844`, dengan Safe Area status bar `24dp`–`36dp`, Top App Bar `64dp`, Navigation Bar `80dp`, padding horizontal `16dp`).
- **Radius & Elevasi:** Web `8px` (button/input), `12px` (card), `16px` (drawer/modal); Android M3 `8dp / 12dp / 16dp`. Kartu menggunakan **border lembut `#E7E1D8`** tanpa bayangan tebal; hanya overlay (drawer preview, bottom sheet, dialog konfirmasi) yang memakai elevasi halus.
- **Motion & Reduced Motion:** Transisi status cepat `150–200ms` (Web) dan Material container/shared-axis (Android). Timer fokus wajib memiliki angka statis yang selalu terbaca tanpa bergantung pada animasi ring berputar.

---

## 6. Spesifikasi 18 Keluarga Komponen Reusable FigCraft

Seluruh komponen dibangun dalam **Batch 1** sebagai satu sumber kebenaran gaya (*Master Components*). Library berisi **24 master component** yang dikelompokkan menjadi **18 keluarga** berikut:

1. **Button (`Primary / Secondary / Ghost / Danger`):** state `default`, `hover`, `focus-ring`, `disabled`, `loading` (dengan label teks progres, bukan spinner bisu).
2. **Input & Natural-Language Composer:** `1` textarea utama dengan contoh prompt (*"Presentasi etika minggu depan jam 10..."*), pilihan Area cepat, tombol kirim & batal; state `idle`, `parsing`, `clarification`, `draft-ready`, `error`, `manual-mode`.
3. **Task Row / Card:** judul, `Area chip`, target/deadline, status (`draft` / `scheduled` / `active` / `completed` / `archived`), progres langkah (`2/4`), serta badge *"Perlu konfirmasi"* bila ada field belum lengkap.
4. **Area Chip (7 Tipe):** ikon + label untuk `Akademik (Showcase: Semester 5)`, `Pekerjaan`, `Proyek`, `Pribadi`, `Kesehatan`, `Sosial/Komunitas`, `Custom`.
5. **Calendar Event Block (`FocusSession`):** varian `Aktif (Solid)`, `Usulan/Preview (Dashed Ghost)`, `Berlangsung`, `Selesai`, `Terlewat`.
6. **Commitment Block (`Commitment`):** blok netral berarsiran/ikon pin dengan label sumber (Manual / Google Calendar) yang menandakan slot tidak bisa ditumpangi.
7. **Deadline Marker:** pita atau penanda coral `#E07A5F` + ikon bendera + jam target tepat.
8. **Preparation Step Row:** handle reorder (`≡`), nomor urut, judul langkah editable, chip estimasi menit (`45m`), chip tingkat energi, badge sumber (`Usulan AI` / `Template` / `Manual`), tombol edit & hapus.
9. **Plan Preview Panel / Drawer (Web) & Diff Card (Mobile):** header window & IANA timezone, daftar langkah + sesi, kotak *"Alasan & Asumsi"*, daftar konflik/alternatif, perbandingan *Sebelum → Sesudah*, footer detail teknis collapsible (`planHash`, `contextVersion`, `expiry`), dan bar keputusan eksplisit (`Ubah` | `Tolak` | `Setujui`).
10. **Conflict / Alternative Card:** banner amber `#C58B2A` menjelaskan benturan atau waktu kurang (mis. *"Jendela 20 menit lebih pendek dari durasi minimal 25 menit"*) beserta 2–3 pilihan aksi konkret (geser slot, pecah sesi, ubah durasi).
11. **Focus Timer:** tampilan angka statis besar (`tabular-nums`), sub-label langkah saat ini, tombol `Jeda`, `Lanjut`, `Selesai`, serta varian *Reduced Motion* (tanpa animasi progress ring).
12. **Outcome Selector:** 4 kartu/pilihan besar ramah sentuh: `Selesai`, `Sebagian` *(memicu jalur replan opsional)*, `Terhambat / Stuck` *(memicu replan)*, `Dilewati`, plus catatan singkat & input durasi aktual.
13. **Reminder Card:** sumber dari `Rencana Aktif`, menjelaskan tindakan konkret + waktu + Area, dengan 4 aksi jelas (`Buka Hari Ini`, `Mulai Sesi`, `Tunda/Snooze` dengan keterangan *"tidak mengubah jadwal"*, `Selesai`) dan varian status `Dibatalkan karena rencana berubah`.
14. **Sync & Connection Banner (10 Mobile States):** `NEEDS_SERVER_URL`, `CHECKING_CONNECTION`, `AUTHORIZATION_REQUIRED`, `PAIRING_PENDING`, `CONNECTED`, `SYNCING`, `OFFLINE (online-first; read-only last-synced data hanya bila cache opsional aktif)`, `SYNC_FAILED`, `SESSION_EXPIRED`, `SIGNED_OUT`.
15. **Empty State:** ilustrasi/ikon tenang + copy ramah yang membimbing langkah pertama tanpa menyalahkan user.
16. **Error State Actionable:** kode pesan ramah pengguna, penjelasan dampak (*"Data rencana aktifmu tetap aman"*), dan tombol pemulihan konkret (`Coba Lagi`, `Gunakan Mode Manual`, `Buat Pratinjau Baru`).
17. **Modal / Drawer / Bottom Sheet:** drawer kanan Web (`380px–460px`), dialog konfirmasi destruktif (hapus Area/Task/Reset), serta Material 3 `ModalBottomSheet` di Android.
18. **Navigation (`Web Sidebar` + `Mobile M3 NavigationBar`):** Web Sidebar (`Hari Ini`, `Kalender`, `Tugas`, `Area`, `Reminder`, `Pengaturan` + tombol global `+ Tambah Kegiatan`); Mobile `NavigationBar` (`Hari Ini`, `Agenda`, `Tugas`, `Pengaturan` + satu `FAB` untuk Quick Capture).

---

## 7. Rencana Batch Pembangunan FigCraft (52 Layar + 12 State Variants)

Untuk mencegah pembatalan batch apabila terjadi kesalahan pada sebuah layer/node desain (`UI_AGENT_GUIDE.md` §7), eksekusi FigCraft dibagi ke dalam **9 batch berurutan yang terisolasi**:

| Batch | Subsistem | Jumlah & Daftar Frame Eksak |
|---|---|---|
| **Batch 0** | **Foundation & Tokens** | Setup file `.figcraft`, page struktur (`00 Tokens & Components`, `01 Web First-Run`, `02 Web Main`, `03 Web Settings`, `04 Mobile Android`, `05 State Matrix`), token warna, skala tipe, grid `1440×900` & `412×915`. |
| **Batch 1** | **Master Component Library** | 24 master components dalam 18 keluarga reusable, lengkap dengan varian state & auto-layout. |
| **Batch 2** | **Web First-Run Wizard** *(7 frame)* | `W-FR-01` Welcome + bahasa + timezone; `W-FR-02` Akun lokal (tampilan, PIN/password, penjelasan server lokal); `W-FR-03` Area selection (`Semester 5` preset + 6 tipe universal lain); `W-FR-04` Sources & Import Preview sebagai draft; `W-FR-05` Routine, availability & quiet hours; `W-FR-06` Mobile QR connection & URL fallback; `W-FR-07` Ready summary. |
| **Batch 3** | **Web Tiga Kanvas Utama & Detail** *(5 frame)* | `W-MN-01` Dashboard Hari Ini; `W-MN-02` Kalender Hari; `W-MN-03` Kalender Minggu penuh (grid 7 hari + panel unscheduled); `W-MN-04` Daftar Tugas (filter Area/status/deadline); `W-MN-05` Task Detail Drawer di atas konteks kanvas. |
| **Batch 4** | **Web Capture, Backward Planning & Approval** *(7 frame)* | `W-MN-06` Natural-language Composer (termasuk contoh state *Out-of-Scope* nol tool call); `W-MN-07` Task Draft Editor (status `Terbaca` vs `Perlu Konfirmasi`); `W-MN-08` Clarification (maks 3 kartu blocking); `W-MN-09` Preparation Planner (langkah editable + indikator risiko waktu); `W-MN-10` Time Resolution Card eksplisit; `W-MN-11` Plan Preview (diff-first + satu approval terpadu `Ubah`/`Tolak`/`Setujui`); `W-MN-12` Active Plan. |
| **Batch 5** | **Web Focus, Outcome, Replan, Reminder & History** *(5 frame)* | `W-MN-13` Focus Session (1 task, 1 langkah, timer statis); `W-MN-14` Outcome (`completed`/`partial`/`stuck`/`skipped`); `W-MN-15` Replan (input gangguan + diff preview); `W-MN-16` Reminder Center; `W-MN-17` Revision History (pulihkan sebagai draft baru). |
| **Batch 6** | **Web Settings & Admin** *(10 frame)* | `W-ST-01` Profile/Account; `W-ST-02` Area Management; `W-ST-03` Routine & Quiet Hours; `W-ST-04` Devices/Mobile (QR pairing + revoke session); `W-ST-05` Sources/Integrations (Calendar, Notion, LMS read-only); `W-ST-06` AI/BYOK (tanpa tampilkan secret kembali + mode manual); `W-ST-07` Memory (bounded/editable/deletable); `W-ST-08` Activity Guides; `W-ST-09` Data/Audit/Export; `W-ST-10` Restart Onboarding. |
| **Batch 7** | **Mobile Flutter Android-First Material 3** *(18 frame)* | `M-01` Server URL + tombol Pindai QR; `M-02` Connection Check; `M-03` Login/Session/Pairing; `M-04` Hari Ini (1 sesi/kartu); `M-05` Quick Capture Bottom Sheet; `M-06` Task Draft Preview; `M-07` Clarification; `M-08` Preparation Steps; `M-09` Plan Preview Diff Ringkas; `M-10` Active Plan / Focus Session; `M-11` Outcome; `M-12` Replan Prompt; `M-13` Agenda Kalender + Strip 7-Hari; `M-14` Daftar Tugas; `M-15` Reminder/Action; `M-16` Sync/Online-First (offline tanpa aksi tulis/AI; cache read-only opsional pasca-MVP); `M-17` Device/Profile Settings; `M-18` Session Expired / Error Recovery. |
| **Batch 8** | **State Matrix & Edge Cases** *(12 varian wajib)* | Papan matriks terstruktur untuk: `default`, `empty`, `loading` (skeleton), `success`, `error` actionable, `conflict` + alternatif, `disabled action`, `destructive confirmation`, `long content` (overflow check), `offline / sync failed`, `session expired`, dan `reduced motion` + `provider unavailable (manual mode)` + `approval hash/context expired`. |

### 7.1 Protokol Verifikasi & Deliverable Akhir

Eksekusi FigCraft dilakukan setelah user mengonfirmasi arah visual dan mengizinkan pembuatan desain. Protokol yang dijalankan dan hasil akhirnya:

1. **Batch 0 → Batch 8 dibangun bertahap**, dengan `inspect_document` setiap selesai batch besar dan `screenshot` per kanvas untuk memverifikasi overflow, alignment, kontras, target sentuh `48×48dp` pada Android, serta konsistensi antara Hari Ini / Kalender / Tugas / Mobile.
2. File native `.figcraft` disimpan dan 21 PNG review disimpan di `.impeccable/review/`.
3. Review berdasarkan 15 butir checklist [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) §18 dan Impeccable finish review (`operate` + `android` platform checklist) diselesaikan dengan verdict **PASS**.
4. `DESIGN.md` dan `.impeccable/design.json` dihasilkan dari inspeksi file FigCraft untuk mencatat token dan komponen final.
5. **Catatan detector kode:** sesuai [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) §6 dan `impeccable/reference/routing.md`, *mechanical HTML/CSS detector* tidak relevan dan dilewati untuk desain murni FigCraft karena tidak ada implementasi kode web pada tahap ini.

### 7.2 Perbaikan Pasca-Review dan Status Reusability

- **Online-first diperbaiki di native design:** `M-16 Sync & Offline State` dan `ST-10 Offline & Read-only` kini menampilkan mode baca saja, menonaktifkan capture/AI/approval/outcome/replan/snooze saat offline, dan tidak menampilkan antrean tulis lokal.
- **Reuse nyata ditambahkan pada layar representatif:** `W-MN-01` memakai instance `WebSidebar`, sedangkan `M-04` memakai instance `MobileBar`. Sebagian besar frame lain tetap berupa mockup visual flatten agar komposisi 64-frame tidak berubah besar.
- **Shared styles ditambahkan:** 5 paint styles terikat ke variabel (`bg/canvas`, `bg/surface`, `bg/subtle`, `brand/primary`, `border/default`) dan 7 text styles (`Page Title`, `Card Title`, `Button Label`, `Mobile Banner`, `Mobile Body`, `Mobile Button`, `Technical Meta`).
- **Verifikasi perubahan:** frame `M-16`, `ST-10`, `M-04`, dan `W-MN-01` dibuka kembali sebagai screenshot dan diperiksa secara visual; font tidak hilang, layout tetap terbaca, dan file native disimpan.
- **Batas yang masih tersisa:** komponen kaya seperti `TaskCard` dan `PlanPreviewPanel` belum dipakai sebagai instance di semua layar; prototype link dan interaction audit penuh belum dilakukan.
