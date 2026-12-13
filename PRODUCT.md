# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users

- **Pengguna universal:** Siapa saja yang mengelola kegiatan, deadline, komitmen rutin, dan proyek sehari-hari (pekerja/magang, freelancer, proyek pribadi, kesehatan, serta kegiatan sosial/komunitas). Domain produk tidak memaksakan field akademik.
- **Primary showcase user (kompetisi lokal):** Mahasiswa dengan banyak deadline, kelas tatap muka/kuliah, kegiatan organisasi, dan waktu belajar yang terbatas. Preset seperti `Semester 5` atau `Kuliah` ditampilkan untuk mempercepat showcase tanpa menutup kegiatan non-akademik.

## Product Purpose

MalamIn adalah **adaptive activity planner** open-source, local-first, dan universal yang mengubah kegiatan serta deadline berbahasa alami menjadi langkah persiapan terukur, jadwal bebas-bentrok, dan jawaban langsung atas pertanyaan *"hari ini ngapain?"*, serta membantu penyesuaian ulang rencana (*replan*) ketika hari user terganggu.

## Positioning

> MalamIn membantu siapa saja mengubah rencana dan target waktu menjadi langkah nyata hari ini, tanpa menyerahkan pekerjaannya kepada AI.

Berbeda dari to-do list biasa (tidak kontekstual terhadap waktu), kalender biasa (tidak memecah target menjadi persiapan), atau chatbot AI generatif (mengarang jam dan berisiko mengambil alih pekerjaan atau mengubah data tanpa izin), MalamIn memadukan:

1. **Natural-language capture** yang menghasilkan draft terstruktur yang dapat diedit (*user menulis; aplikasi mengisi*).
2. **Backward planning** dari deadline menjadi usulan langkah persiapan (*PreparationStep*) sebelum hari-H.
3. **AI-led planner dengan validator reject-only** di server: model menulis kandidat jadwal, kode memvalidasi komitmen/jeda/durasi/deadline/konflik, dan planner deterministik tetap menjadi fallback/manual untuk Planning Plan.
4. **Human-in-the-loop approval** untuk perubahan berisiko; penambahan aman tanpa konflik dapat auto-apply dengan Undo.

## Operating Context

### Tiga kanvas satu domain

Seluruh aplikasi beroperasi di atas satu sumber data dan versi rencana yang sama melalui tiga kanvas utama:

- **Hari Ini:** menjawab prioritas saat ini, sesi fokus berikutnya, progres hari ini, komitmen terdekat, gangguan, dan aksi cepat.
- **Kalender:** orientasi waktu harian dan mingguan yang menampilkan komitmen tetap, sesi fokus terjadwal, penanda deadline, serta task tanpa waktu (*unscheduled*, tidak pernah disamakan dengan komitmen).
- **Tugas:** pengelolaan backlog per Tag, status kanonis (`draft`, `scheduled`, `active`, `completed`, `archived`), target/deadline, dan progres langkah persiapan.

### Pembagian peran Web dan Mobile

- **Web React/PWA (`apps/web`):** onboarding first-run, pembuatan akun lokal, manajemen Tag dan sumber/import, pengaturan rutinitas & quiet hours, integrasi (Calendar, Notion, LMS terbatas), konfigurasi AI/BYOK, manajemen memori & Activity Guide, audit/export data, Kalender Minggu grid penuh, dan planning/replan lengkap.
- **Mobile Flutter Android-first (`apps/mobile`):** client penggunaan harian satu tangan yang terhubung ke server lokal melalui QR pairing (dari Web) atau input URL/PIN lokal manual; menampilkan agenda harian + strip ringkasan 7-hari, quick capture, focus session, outcome, replan prompt, diff plan preview ringkas, dan status koneksi/sinkronisasi. Mobile bersifat **online-first**: quick capture, AI agent, approval, outcome, replan, dan snooze memerlukan koneksi server. Cache read-only untuk melihat data terakhir hanya bersifat opsional pasca-MVP dan bukan write queue. Mobile bukan scheduler kedua dan tidak menghitung jadwal otoritatif.

### Arsitektur local-first dan BYOK

- Satu server lokal bersama (`Fastify` on `Bun 1.4.x` + `TypeScript domain core` + `SQLite` via `bun:sqlite`) menjadi sumber kebenaran jadwal yang tervalidasi, approval, dan reminder; AI hanya menghasilkan kandidat jadwal.
- Cloud AI bersifat opt-in melalui BYOK yang disimpan dan dipanggil hanya dari backend lokal. Quick Prompt dan Chat/Asisten bersifat strict BYOK: tanpa provider, UI menampilkan error terarah ke Pengaturan → AI. Planning draft deterministik tetap tersedia secara eksplisit.
- Setup/deploy server dan instalasi runtime tetap berada di luar alur penggunaan aplikasi.

## Capabilities and Constraints

### Alur inti dan mekanisme

- **Natural capture & clarification:** input bahasa alami masuk sebagai `TaskDraft` editable dengan penandaan field terbaca vs perlu konfirmasi; pertanyaan klarifikasi hanya diajukan untuk data yang memblokir, maksimal tiga per giliran.
- **Time resolution deterministik:** frasa relatif (*"malam ini"*, *"besok pagi"*, *"jam delapan"*, *"45 menit"*) diselesaikan ke timestamp start/end eksplisit dengan IANA timezone. Rutinitas yang kosong tidak dianggap bebas komitmen; sistem meminta window satu kali tanpa menyimpannya permanen tanpa izin.
- **Backward planning & satu approval terpadu:** task ber-deadline menghasilkan usulan `PreparationStep[]` yang bisa diedit, ditambah, dihapus, atau diurutkan ulang sebagai draft. Planning Plan meminta AI menulis kandidat jadwal, lalu kode memvalidasi; mode `auto` memakai planner deterministik dengan asumsi eksplisit bila provider/kandidat gagal. User meninjau **Plan Preview** (langkah, sesi, sumber planning, alasan, asumsi, konflik/alternatif, dan diff) dan menyetujui langkah sekaligus jadwalnya dalam **satu approval terpadu** (`Ubah` / `Tolak` / `Setujui`). Quick capture kegiatan sederhana tanpa mutasi jadwal dapat langsung disimpan sebagai draft.
- **Approval & revision binding:** approval terikat pada `draftId`, `planHash`, `expectedContextVersion`, dan expiry; apply memvalidasi ulang sebelum commit atomik bersama audit. Approval lama tidak berlaku untuk revisi baru.
- **Smart Auto + Undo:** mode default menerapkan aksi aman tanpa konflik (blok baru, komitmen baru, draf, edit non-jadwal, reschedule aman) secara atomik + audit. Konflik/geser/hapus/arsip/rutinitas/field planning selalu approval; mode `confirm_all` memaksa semua approval. Beberapa task memakai satu diff terpadu dan Undo stale ditolak.
- **Focus session, outcome, & replan:** sesi fokus menampilkan satu task, satu langkah kecil, timer opsional dengan angka statis, dan catatan singkat, lalu mencatat outcome (`completed`, `partial`, `stuck`, `skipped`). Gangguan atau outcome parsial/stuck memicu alur replan (diff baru + approval baru; rencana lama tetap tersimpan dalam histori).
- **Reminder:** hanya diturunkan dari rencana yang sudah disetujui, menghormati quiet hours dan batas frekuensi; snooze hanya menunda reminder dan tidak pernah menggeser jadwal; perubahan rencana membatalkan/memperbarui reminder lama.
- **Integrasi & data eksternal:** output dari Calendar, Notion, atau LMS selalu diperlakukan sebagai data tidak tepercaya dan selalu masuk sebagai draft setelah preview impor.

### Terminologi resmi UI

- `Akun` (`User`), `Kegiatan / Task` (`Task`), `Tag / Label` (`Tag`, label bebas huruf kecil, maksimal 8 per task), `Target / Deadline` (`Deadline`), `Langkah persiapan` (`PreparationStep`), `Sesi fokus` (`FocusSession`), `Panduan aktivitas` (`ActivityGuide`), `Komitmen` (`Commitment`), `Rencana aktif` (`PlanRevision`), dan `Pengingat` (`Reminder`).
- Istilah lama `StudySpace`, `StudySession`, dan `StudySkill` dilarang sebagai istilah UI utama.

### Batas keras AI dan Out-of-Scope

- AI hanya membantu ekstraksi, klarifikasi, usulan langkah persiapan, penjelasan, dan replan. AI **tidak** menentukan slot waktu final, tidak menandai langkah selesai, dan `approved: true` dari agent bukan bukti approval user.
- **Out-of-scope keras (nol tool call):** menulis makalah/jawaban/slide presentasi, mengumpulkan tugas ke LMS, mengirim email/transaksi, membuka sembarang website, mengubah kalender eksternal tanpa approval, menjalankan shell/raw SQL/filesystem arbitrary, menyimpan password LMS sebagai memori, multi-tenant cloud auth, SaaS billing, atau local LLM sebagai fokus.

### Keputusan yang sudah dikunci

1. **Model approval & capture:** satu approval terpadu pada `Plan Preview` (langkah persiapan diedit sebagai draft, lalu disetujui bersama jadwalnya); quick capture sederhana boleh langsung disimpan sebagai draft.
2. **Target mobile, pairing, & koneksi:** Android-first (Material Design 3), pairing utama via QR code dari Web dengan fallback input URL/PIN lokal. Mobile online-first; cache read-only untuk data terakhir opsional pasca-MVP, tanpa quick capture, AI, approval, outcome, replan, snooze, atau write queue saat offline.
3. **Tema, kalender, & preview mobile:** Light mode untuk seluruh frame MVP, Kalender Minggu grid penuh di Web (agenda harian + strip ringkasan 7-hari di Mobile), dan Plan Preview berformat diff ringkas di Mobile.

### Keputusan yang masih terbuka (jangan diputuskan sepihak)

1. Kanal notifikasi final dan tingkat agresivitas reminder.
2. Format final `ActivityGuide` (Markdown vs struktur JSON tertentu) dan batas/retensi memori preference.
3. Durasi default kedaluwarsa `PlanDraft` / approval token.
4. Provider AI yang akan diuji live; detail token pairing Mobile di client Flutter. Credential store sudah diputuskan (DPAPI / `MALAMIN_MASTER_KEY`) dan endpoint pairing server sudah ada.
5. Dukungan iOS dan Dark Mode pasca-MVP, serta integrasi live pertama (Calendar vs Notion) dan target LMS PoC.

## Brand Commitments

- **Nama produk:** MalamIn.
- **Arah visual yang dikonfirmasi:** tenang dan hangat, terasa akrab seperti kalender yang manusiawi dan bukan dashboard SaaS yang menekan atau menghakimi.
- **Nada & Bahasa UI:** Bahasa Indonesia yang ringkas, tenang, jujur, dan tidak menggurui. Wajib membedakan status *"usulan"*, *"draft"*, *"menunggu persetujuan"*, dan *"rencana aktif"*. Dilarang memakai kalimat seperti *"AI sudah mengerjakan"* atau bahasa reminder yang menekan.

## Evidence on Hand

- Dokumen kontrak dan desain aktif di repositori: [README.md](docs/README.md), [PRD.md](docs/PRD.md), [APP_FLOW.md](docs/APP_FLOW.md), [PRODUCT_DESIGN.md](docs/PRODUCT_DESIGN.md), [TECHNICAL_REQUIREMENTS.md](docs/TECHNICAL_REQUIREMENTS.md), [CORE_CONTRACTS.md](docs/CORE_CONTRACTS.md), [TECH_STACK.md](docs/TECH_STACK.md), [ROADMAP.md](docs/ROADMAP.md), [RESEARCH.md](docs/RESEARCH.md), [OPERATIONS.md](docs/OPERATIONS.md), [VERIFICATION_PLAN.md](docs/VERIFICATION_PLAN.md), [SECURITY_THREAT_MODEL.md](docs/SECURITY_THREAT_MODEL.md), [UI_DESIGN_PLAN.md](docs/UI_DESIGN_PLAN.md), dan [DESIGN.md](DESIGN.md).
- Skenario demo showcase 90 detik telah didefinisikan (contoh mahasiswa: *"Presentasi Etika Profesi minggu depan jam 10, baru setengah jadi"* yang dipecah ke sesi persiapan tanpa bentrok dengan jadwal kuliah).
- **Status implementasi:** M1–M5 backend dan Web delivered serta diverifikasi lokal; Mobile/Flutter tetap M6. Baseline angka test ada di [TESTING_GUIDELINES.md](TESTING_GUIDELINES.md). Belum ada database produksi, aset logo final, atau data metrik penggunaan nyata. Seluruh isi layar desain memakai data contoh realistis (*synthetic demonstration data*) tanpa mengarang klaim komersial, testimoni, atau performa live.

## Product Principles

1. **Merencanakan tanpa mengambil alih pekerjaan:** AI memecah dan mengusulkan; user selalu memegang kendali dan mengerjakan karyanya sendiri.
2. **Validasi deterministik & kendali manusia:** Kode backend memvalidasi kandidat jadwal, konflik, dan batas waktu; perubahan berisiko tidak berubah tanpa preview/approval, sedangkan aksi aman dapat auto-apply dengan Undo.
3. **Satu kebenaran di tiga kanvas:** Hari Ini, Kalender, dan Tugas (baik Web maupun Mobile) membaca dan memperbarui versi rencana yang sama.
4. **Tangkap cepat, tanya seperlunya:** Input bahasa alami mengeliminasi form panjang; klarifikasi dibatasi maksimal tiga pertanyaan yang benar-benar memblokir.
5. **Tenang saat hari berubah & tahan gagal:** Replan menampilkan diff dengan jujur tanpa menghapus histori; Quick Prompt/Chat memberi error terarah saat BYOK belum siap, sementara Planning Plan deterministik tetap tersedia secara eksplisit.

## Accessibility & Inclusion

- Navigasi keyboard penuh dan indikator fokus yang jelas di Web; target sentuh minimum `48x48dp` (dengan jarak antar-target memadai) di Android Mobile.
- Status rencana, komitmen, konflik, dan deadline tidak boleh hanya dibedakan dengan warna; wajib dipasangkan dengan ikon, label teks, atau pola visual (misalnya pembeda solid/garis putus/arsiran).
- Satu sesi per kartu pada tampilan Mobile agar nyaman dipakai satu tangan.
- Timer pada sesi fokus wajib menyediakan tampilan angka yang selalu terlihat dan mendukung `prefers-reduced-motion` / Remove Animations.
- Pembaruan asinkron (sync/parsing) tidak boleh menghilangkan fokus pengguna, dan seluruh pesan error wajib disertai langkah pemulihan yang konkret.
