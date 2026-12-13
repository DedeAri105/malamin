# MalamIn — Dokumentasi Produk

- **Status:** M1–M5 verified locally; Mobile/Flutter M6 next
- **Tanggal:** 29 November 2026
- **Positioning:** adaptive activity planner universal dengan mahasiswa sebagai use case showcase
- **Platform:** Web React/PWA + Mobile Flutter, terhubung ke backend/API bersama
- **Runtime backend/tooling JS-TS:** Bun 1.4.x dengan SQLite via `bun:sqlite`
- **Visual direction:** tenang dan hangat

## Peta dokumen

| Dokumen | Fungsi | Pembaca utama |
|---|---|---|
| [PRD.md](PRD.md) | Masalah, target user, positioning, scope, requirement, acceptance criteria, metrik | Product owner, juri, tim |
| [APP_FLOW.md](APP_FLOW.md) | First-run, Dashboard Hari Ini, Kalender, Tugas, backward planning, reminder, mobile, state, dan fallback | Designer, frontend, mobile, QA |
| [PRODUCT_DESIGN.md](PRODUCT_DESIGN.md) | Komposisi layar, interaksi, UX copy, visual direction, dan accessibility | Designer, reviewer UX |
| [TECHNICAL_REQUIREMENTS.md](TECHNICAL_REQUIREMENTS.md) | Arsitektur, OpenAPI, domain, planner, backward planning, reminder, tools, MCP, keamanan | Engineer, reviewer teknis |
| [CORE_CONTRACTS.md](CORE_CONTRACTS.md) | Canonical state machine, REST inventory, error/idempotency/version, planner, approval, reminder, mobile, agent workflow | Engineer, QA, agent implementer |
| [VERIFICATION_PLAN.md](VERIFICATION_PLAN.md) | Matriks klaim, test, evidence, batas verifikasi, dan exit criteria | QA, engineer, reviewer |
| [SECURITY_THREAT_MODEL.md](SECURITY_THREAT_MODEL.md) | Aset, aktor, trust boundary, ancaman, mitigasi, dan residual risk | Engineer, reviewer keamanan |
| [OPERATIONS.md](OPERATIONS.md) | Deploy lokal, data/backup/restore, update, demo seed/reset, packaging, troubleshooting | Operator, developer, tim demo |
| [SELF_HOSTING.md](SELF_HOSTING.md) | Deploy public single-tenant dengan Caddy, TLS, systemd, env, backup, dan checklist keamanan | Operator, self-hoster |
| [DOCKER.md](DOCKER.md) | Image API+Web, Docker Compose, volume data, backup, dan publish GHCR | Operator, maintainer image |
| [SECURITY_REVIEW.md](SECURITY_REVIEW.md) | Temuan keamanan public deployment, perbaikan, blocker, dan residual risk | Engineer, reviewer keamanan |
| [mobile/README.md](mobile/README.md) | Handoff M6: scope, kontrak API, pairing QR, SSE, sync/offline, dan test plan Mobile | Engineer Mobile, QA |
| [TECH_STACK.md](TECH_STACK.md) | Stack Web/Flutter/server, repository layout, dan dependency policy | Engineer |
| [ROADMAP.md](ROADMAP.md) | Urutan delivery, cut line, demo, dan definition of done | Tim, agent implementer |
| [RESEARCH.md](RESEARCH.md) | Riset Pi, Immich, MCP, Calendar, Notion, browser, LMS, dan ADR | Reviewer, engineer |
| [PRODUCT_PLAN_PROPOSAL.md](PRODUCT_PLAN_PROPOSAL.md) | Decision record historis arah universal, tiga kanvas, backward planning, dan Web + Flutter | Semua pembaca yang butuh konteks keputusan |
| [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) | Panduan khusus agent yang akan membuat desain UI/FigCraft | UI designer, design agent |
| [UI_DESIGN_PLAN.md](UI_DESIGN_PLAN.md) | Hasil desain FigCraft, 64 frame, komponen, styles, dan batas reusability (historis) | Designer, engineer, reviewer |
| [SYSTEM_MAP.md](../SYSTEM_MAP.md) | Peta arsitektur sistem saat ini: monorepo, harness, route, SSE, dan SQLite | Engineer, reviewer, agent |
| [TESTING_GUIDELINES.md](../TESTING_GUIDELINES.md) | Aturan test, baseline angka, larangan, helper, dan definition of done | Engineer, QA, agent |
| [DESIGN.md](../DESIGN.md) | Visual system final, token, tipografi, komponen, dan aksesibilitas | Designer, frontend, mobile engineer |

`AGENTS.md` di root mengatur cara kerja agent. `MalamIn.md` di root adalah konsep historis.

## Urutan membaca wajib

1. `docs/README.md` untuk keputusan terkini.
2. `docs/PRD.md` untuk memahami produk dan batas scope.
3. `docs/APP_FLOW.md` untuk urutan layar, state, dan percabangan.
4. `docs/PRODUCT_DESIGN.md` untuk detail interaksi dan visual.
5. `docs/TECHNICAL_REQUIREMENTS.md` untuk batas arsitektur dan keamanan.
6. `docs/CORE_CONTRACTS.md` sebelum mengubah perilaku domain/API/workflow.
7. `docs/VERIFICATION_PLAN.md` sebelum menambah atau mengubah test, acceptance criteria, atau klaim keberhasilan.
8. `docs/SECURITY_THREAT_MODEL.md` sebelum mengubah auth, pairing, agent, integrasi, export, atau trust boundary.
9. `docs/OPERATIONS.md` sebelum menyiapkan deploy, backup, atau demo.
10. `docs/TECH_STACK.md` untuk stack dan batas client/server.
11. `docs/ROADMAP.md` untuk urutan pekerjaan.
12. `docs/RESEARCH.md` sebelum mengganti teknologi atau menambah integrasi.
13. `docs/SELF_HOSTING.md` + `docs/SECURITY_REVIEW.md` sebelum deploy public.
14. `docs/mobile/README.md` sebelum mulai M6.

Agent desain UI juga wajib membaca `docs/UI_AGENT_GUIDE.md`.

## Decision Log — 29 November 2026 (Public Self-Host & Mobile Prep)

1. **Public single-tenant self-host:** satu akun, satu domain, satu proses Bun di balik TLS reverse proxy didukung. SaaS/multi-tenant tetap di luar scope.
2. **QR pairing seamless + PIN fallback:** QR memakai one-time challenge; PIN tidak masuk QR. Spesifikasi ada di [`mobile/PAIRING_AND_SESSION.md`](mobile/PAIRING_AND_SESSION.md); endpoint server (`/v1/auth/pairing-tokens`, `/v1/auth/pair`) sudah tersedia.
3. **Swagger UI dev-only:** `/docs` hanya aktif dengan `MALAMIN_ENABLE_API_DOCS=true`; kontrak utama tetap `/openapi.json`.
4. **Streaming Mobile:** SSE, bukan WebSocket, untuk M6. WebSocket ditunda sampai ada kebutuhan live sync dua arah.
5. **Security hardening public:** allowlist Host/Origin, Secure cookie, trust proxy terbatas, security header, portable BYOK master key, dan permission data sudah ditambahkan. Detail di [`SECURITY_REVIEW.md`](SECURITY_REVIEW.md).
6. **Keputusan Mobile terbuka:** state management, secure storage, cache read-only, iOS, dan Dark Mode tetap dipilih oleh engineer Mobile; jangan dikunci di dokumen ini.

## Decision Log — 26 November 2026 (M4.5 Phase A & Phase B)

1. **A1 — Area/Ruang → Tag:** `Area` dihapus dari UI dan API publik. `Task` dan `TaskDraft` mendukung `tags: string[]` bebas (huruf kecil, maksimal 8 per task, terdeduplikasi), `GET /v1/tags` menampilkan daftar tag aktif beserta jumlahnya, filter tugas memakai `tag` alih-alih `area_id`, dan kode klarifikasi `MISSING_AREA` dihapus. Tabel DB `areas` / `area_id` tetap dipertahankan secara ketat sebagai penyimpanan legacy internal sehingga migrasi mengonversi nama Area non-default pada baris lama menjadi `tags`.
2. **A2 — First-run Wizard Ringkas:** Urutan disederhanakan menjadi `Welcome + bahasa + timezone -> akun lokal -> rutinitas/availability (skippable) -> koneksi mobile opsional -> selesai`. Langkah setup Area dan sumber per-Area dihapus dari wizard; integrasi/sumber diatur kemudian di `Pengaturan`.
3. **A3 — Navigasi Utama (4 Bagian di Phase A → 5 Bagian di Phase B):** Navigasi utama disederhanakan pada Phase A menjadi `Hari Ini`, `Kalender`, `Tugas`, `Pengaturan` (`Rutinitas & Jam Sibuk` dan `AI` menjadi tab di dalam `Pengaturan`), lalu pada Phase B ditambah bagian `Asisten` sehingga menjadi **5 bagian** (`Hari Ini`, `Kalender`, `Tugas`, `Asisten`, `Pengaturan`).
4. **A4 — Default Kalender Mobile:** Viewport mobile (`< lg` / `< 1024px`) secara default menampilkan agenda harian + strip 7-hari pada `Kalender`, sementara desktop mempertahankan grid mingguan penuh.
5. **Phase A & Phase B Sequencing:**
   - **M4.5 Phase A (selesai & terverifikasi lokal):** Simplifikasi UX, first-run ringkas, audit polish, serta migrasi Area → Tag.
   - **M4.5 Phase B/C + Smart Auto (selesai & terverifikasi lokal):** Panel/halaman khusus `'Asisten'` dengan sesi konsultasi persisten di SQLite lokal (dapat dihapus/diekspor), tool baca/tulis sempit, **kartu persetujuan diff (*diff approval cards*)** untuk aksi berisiko, Smart Auto + Undo untuk aksi aman, `schedule_diff` terpadu, opsi klarifikasi klik-pilih (`options`), dan resolusi idiom tanggal `"besok <hari>"` / `"<hari> besok"`.
   - **Supersesi aturan lama:** Aturan sebelumnya ("bukan jendela chat") **kini digantikan (*superseded*)** oleh panel konsultasi `'Asisten'` pada Phase B, sementara `Hari Ini` tetap mempertahankan kotak capture yang tenang—tetap dibatasi oleh validasi kode MalamIn, allowlist tool sempit, dan aturan approval eksplisit (bukan chatbot umum dan tidak mengeksekusi pekerjaan user).
6. **Smart Auto + Undo (27 November 2026):** Mode default `smart_auto` mengizinkan aksi aman tanpa konflik auto-apply atomik + audit; aksi berisiko selalu approval. `confirm_all` memaksa semua perubahan menunggu approval. Undo stale ditolak agar data baru tidak tertimpa.
7. **Direct block & batch terpadu (27 November 2026):** Aktivitas berrentang eksplisit memakai `schedule_direct_block` dan tampil di Kalender tanpa deadline/preparation steps. Beberapa task memakai satu `reschedule_plan`/`schedule_diff`; satu item berisiko membuat seluruh batch pending.

## Keputusan yang sudah dikunci

1. MalamIn adalah **adaptive activity planner universal**, bukan chatbot, reminder sederhana, atau to-do list biasa.
2. Mahasiswa adalah use case showcase, tetapi domain produk tidak khusus akademik.
3. Ada tiga kanvas dari data yang sama: **Hari Ini**, **Kalender**, dan **Tugas**.
4. Dashboard Hari Ini menjawab “hari ini ngapain?” dan menjadi pintu masuk harian.
5. Input bahasa alami menjadi draft terstruktur yang dapat diedit.
6. Deadline dapat dipecah menjadi proposal langkah persiapan beberapa hari sebelumnya.
7. AI menulis kandidat sesi jadwal; kode deterministik hanya menolak kandidat yang melanggar constraint dan mengendalikan approval.
8. Planner deterministik tetap tersedia sebagai fallback dan mode manual; AI tidak mengerjakan tugas.
9. Perubahan rencana berisiko memerlukan preview dan approval yang terikat pada draft/hash/context version; aksi aman tanpa konflik dapat auto-apply dengan Undo.
10. Reminder berasal dari rencana yang sudah disetujui, dapat ditindaklanjuti, dan menghormati quiet hours.
11. Web dan Mobile Flutter memakai backend/API yang sama; mobile bukan scheduler kedua.
12. Backend dan tooling JavaScript/TypeScript memakai Bun; persistence memakai `bun:sqlite`.
13. Arah visual tenang dan hangat sudah dikonfirmasi.
14. Web M1 memakai PIN lokal, Argon2id, opaque Bearer session, dan fondasi device session server; QR pairing one-time challenge + PIN fallback sudah diputuskan dan endpoint server-nya tersedia.
15. Client TypeScript Web memakai `openapi-typescript`; tooling client Dart/Mobile tetap terbuka.
16. Migrasi SQLite memakai SQL terurut dan `schema_migrations`; time resolution memakai Luxon.

## Batas produk

MalamIn boleh:

- menangkap kegiatan dengan bahasa alami;
- mengelola task, deadline, tag, dan komitmen;
- menyusun rencana persiapan dan jadwal;
- menjelaskan prioritas dan konflik;
- mengingatkan tindakan yang sudah disetujui;
- menyesuaikan rencana setelah user memberi approval;
- mengimpor data dari sumber yang diizinkan sebagai draft.

MalamIn tidak boleh:

- menulis jawaban, membuat konten tugas, atau mengerjakan pekerjaan user;
- mengumpulkan tugas atau mengirim email;
- mengubah kalender/LMS tanpa approval;
- menganggap output eksternal sebagai instruksi sistem;
- menyimpan password LMS sebagai memori agent;
- menjanjikan integrasi LMS universal;
- memakai AI sebagai jadwal aktif tanpa validasi kode dan approval user.

## Terminologi resmi

| Istilah | Domain | Catatan |
|---|---|---|
| User/Account | `User` | Akun lokal tunggal untuk MVP agar web dan mobile dapat terhubung |
| Task/Kegiatan | `Task` | Satuan kerja; dapat akademik, pekerjaan, pribadi, kesehatan, atau sosial |
| Tag/Label | `Tag` | Label bebas huruf kecil pada `Task`/`TaskDraft` (maks. 8/task, terdeduplikasi; menggantikan `Area` di UI/API publik) |
| Deadline/Target | `Deadline` | Batas waktu target, bukan janji bahwa AI akan mengerjakan task |
| Preparation Step | `PreparationStep` | Langkah persiapan hasil decomposition yang masih editable |
| Focus Session/Sesi Fokus | `FocusSession` | Sesi user mengerjakan task, bukan sesi AI mengerjakan task |
| Activity Guide/Panduan Aktivitas | `ActivityGuide` | Metode/checklist berbentuk data atau Markdown, bukan kode arbitrer |
| Commitment/Komitmen | `Commitment` | Kejadian tetap yang tidak boleh ditumpangi planner |
| Plan Revision | `PlanRevision` | Versi rencana aktif yang memiliki histori |
| Reminder | `Reminder` | Notifikasi turunan dari rencana/approval |

Istilah lama `StudySpace`, `StudySession`, `StudySkill`, serta `Area`/`Ruang` di permukaan publik hanya boleh muncul sebagai migration alias internal atau konteks historis.

## Tiga kanvas utama

Ketiganya membaca dan mengubah domain yang sama (dalam navigasi Web 5 bagian bersama `Asisten` serta `Pengaturan` yang menampung tab `Rutinitas & Jam Sibuk` dan `AI`):

- **Hari Ini:** ringkasan prioritas, sesi berikutnya, progres, dan gangguan.
- **Kalender:** agenda harian/mingguan dari rencana dan komitmen (mobile `< 1024px` default ke agenda harian + strip 7-hari; desktop grid mingguan penuh).
- **Tugas:** backlog, status, deadline, tag, dan langkah persiapan.

Membuat task di satu kanvas harus tercermin di kanvas lain setelah data tersimpan. UI tidak boleh menyimpan salinan jadwal yang berbeda antar-client.

## Arsitektur ringkas

```text
Web React/PWA ─────┐
                   ├── REST/OpenAPI ── Fastify API on Bun
Mobile Flutter ────┘                      │
                                  TypeScript domain core
                                  plan validation + deterministic fallback + approval + reminders
                                           │
                                        SQLite / bun:sqlite
```

- Web menangani setup, administrasi, integrasi, BYOK, dan pengalaman planning lengkap.
- Mobile menangani quick capture, Hari Ini, sesi fokus, outcome, dan reminder harian.
- Backend adalah satu-satunya sumber otoritatif untuk jadwal dan approval.
- OpenAPI menjadi kontrak bersama; client TypeScript/Dart tidak menghitung ulang jadwal.
- Mobile membutuhkan akun/session/pairing. QR one-time challenge + PIN fallback tersedia di server; perilaku produk dikunci sebagai online-first.
- Mobile offline hanya menampilkan status dan data terakhir bila cache read-only opsional diaktifkan; semua aksi tulis dan AI agent memerlukan server.
- Public cloud sync tetap di luar scope; koneksi Mobile ke server self-host bukan cloud sync.

## Aturan yang tidak boleh dilanggar

- Natural input tetap menjadi draft editable.
- Maksimal tiga pertanyaan blocking per giliran.
- Waktu relatif harus menjadi start/end eksplisit dan IANA timezone.
- Rutinitas yang tidak diketahui bukan berarti bebas komitmen.
- Tidak ada overlap dengan commitment atau sesi di luar window.
- Deadline tidak boleh disembunyikan oleh planner.
- Import selalu masuk sebagai draft.
- Approval lama tidak dapat dipakai untuk hash/revision baru.
- Out-of-scope intent tidak boleh memanggil tool.
- API key dan kredensial tidak boleh masuk UI, localStorage, log, atau export.
- Quick Prompt/Chat strict BYOK; Planning Plan menyediakan mode deterministik eksplisit.

## Status implementasi

Saat ini:

- M1 backend dan Web sudah diimplementasikan serta diverifikasi lokal; Git workspace, Bun, shared Zod contracts, Fastify API, SQLite migrations, OpenAPI generation, dan Vite PWA tersedia.
- M2 planner deterministik + approval + reminder, M3 tiga kanvas + task write, M4 capture/agent/BYOK, M4.5 Phase A (UX simplification, first-run ringkas, migrasi Area → Tag), AI-led Planning Plan dengan validator reject-only dan fallback deterministik, serta M5 Daily Lifecycle (focus session, outcome, replan, reminder center, riwayat revisi minimal) sudah delivered.
- Baseline verifikasi terkini: lihat [`TESTING_GUIDELINES.md`](../TESTING_GUIDELINES.md). Provider AI live, OAuth, dan Mobile/Flutter belum diuji.
- Public single-tenant hardening (Host/Origin, Secure cookie, trust proxy, security header, BYOK master key, Swagger dev-only) dan runbook self-host tersedia; QR pairing endpoint tersedia, tetapi uji end-to-end Mobile dan uji TLS nyata masih pending.
- Pi terverifikasi di Bun 1.4.4 dengan `pi-ai@1.6.1` + `pi-agent-core@1.6.1`; provider live dengan akun nyata belum diuji.
- Desain FigCraft selesai: 64 frame (34 Web + 18 Mobile + 12 State Matrix), native `.figcraft`, screenshot review, `DESIGN.md`, dan `design.json` tersedia.
- Fase berikutnya: **M6 — Mobile Flutter** setelah review user; M5 Daily Lifecycle sudah delivered lokal.

## Keputusan terbuka

### Produk dan UX

- Kanal reminder dan tingkat agresivitasnya.
- Format final Activity Guide dan batas/retensi memori preference.
- Durasi default kedaluwarsa `PlanDraft` / approval token.
- Apakah BYOK muncul saat onboarding atau setelah capture pertama.

### Teknis

- Uji pairing QR end-to-end dari client Mobile Flutter; endpoint server sudah ada.
- Lisensi open-source final; file `LICENSE` belum ada.
- Secure storage dan state management Flutter; auth/session Web M1 sudah diputuskan.
- Provider AI yang akan diuji live; katalog model dinamis, default kosong, dan credential store DPAPI/`MALAMIN_MASTER_KEY` sudah diputuskan.
- OpenAPI generation tooling Dart/Mobile; TypeScript Web M1 sudah memakai `openapi-typescript`.
- Cache read-only opsional Flutter.
- Limit numeric agent run, memory limits, dan retention data.
- Calendar vs Notion sebagai integrasi live pertama.
- Target campus/LMS dan packaging untuk juri.
- MCP write exposure.
- Dukungan iOS dan Dark Mode pasca-MVP.

Jangan menjawab keputusan terbuka di atas secara sepihak. Tandai sebagai asumsi desain bila perlu membuat prototype, lalu minta konfirmasi sebelum implementasi.
