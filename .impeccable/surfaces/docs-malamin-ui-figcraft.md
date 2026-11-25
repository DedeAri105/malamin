---
version: 1
slug: "docs-malamin-ui-figcraft"
primary_target: "docs/malamin-ui.figcraft"
related_targets: []
---

# Surface Brief — MalamIn Web & Mobile Android UI (`docs/malamin-ui.figcraft`)

- **Scope & Mode:** Full multi-surface UI design (`Operate` mode; Web React/PWA `1440x900` + Mobile Flutter Android-first Material Design 3 `412x915`)
- **Audience & Job:** Universal activity planner dengan mahasiswa (`Semester 5`) sebagai primary showcase user; menjawab *"hari ini ngapain?"*, menangkap kegiatan bahasa alami, memecah deadline menjadi langkah persiapan, menjadwalkan secara deterministik, dan replan saat hari terganggu tanpa menyerahkan pengerjaan tugas ke AI.
- **Confirmed Constraints:** Satu approval terpadu (`Ubah` / `Tolak` / `Setujui`); Android-first M3 dengan QR pairing + URL/PIN fallback dan mobile online-first (tanpa AI/aksi tulis offline; cache read-only opsional pasca-MVP); Light mode hangat MVP (`#FAF8F3`); Kalender Minggu penuh di Web + strip 7-hari & Agenda di Mobile; diff preview ringkas di Mobile.

## Direction contract

THESIS: MalamIn menolak tampilan daftar tugas tak berujung atau kalender SaaS yang riuh; permukaan utama menghadirkan panggung "Sesi Berikutnya & Jendela Waktu Tersisa" yang tenang dan manusiawi, tempat AI hanya mengusulkan draft sementara manusia memegang kendali penuh atas rencana aktifnya.
OWN-WORLD: Kanvas kertas hangat (#FAF8F3), baki navigasi/rail sand (#F3EEE5), permukaan kartu putih hangat (#FFFFFF) berborder tegas (#E7E1D8), deep teal (#244B5A) untuk aksi/fokus aktif, coral (#E07A5F) untuk target deadline, sage lime (#A3B18A) untuk progres aman, dan amber (#C58B2A) untuk konflik; tipografi Open Sans (Web) dan Roboto (Android) dengan angka tabular (tnum) serta ikon vektor seragam.
STORY: Pengunjung langsung memahami prioritas sekarang, melihat pembeda visual taktil antara usulan bergaris putus (dashed) dengan rencana resmi (solid) dan komitmen tetap, meninjau alasan planner, lalu menyetujui atau memulai sesi fokus tanpa merasa dihakimi.
FIRST VIEWPORT: Web 1440x900 membuka Dashboard Hari Ini dengan sidebar #F3EEE5 (232px), header tanggal/timezone/sync + jendela malam realistis, kartu hero Sesi Berikutnya dengan tombol Mulai Sesi, timeline yang ditutup Pembatas Jam Tenang (Quiet Hours 22.00), composer bahasa alami, serta rail kanan Perlu Perhatian & Komitmen Terdekat.
FORM: Ritual Meja Sore & Jendela Tenang, posisi #6 pada daftar kandidat grounded, seed:d2ecd45a87145c3a.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
