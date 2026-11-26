# MalamIn — Dokumentasi Produk

- **Status:** M1–M4 verified locally; M5 daily lifecycle next
- **Tanggal:** 25 November 2026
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
| [TECH_STACK.md](TECH_STACK.md) | Stack Web/Flutter/server, repository layout, dan dependency policy | Engineer |
| [ROADMAP.md](ROADMAP.md) | Urutan delivery, cut line, demo, dan definition of done | Tim, agent implementer |
| [RESEARCH.md](RESEARCH.md) | Riset Pi, Immich, MCP, Calendar, Notion, browser, LMS, dan ADR | Reviewer, engineer |
| [PRODUCT_PLAN_PROPOSAL.md](PRODUCT_PLAN_PROPOSAL.md) | Decision record historis arah universal, tiga kanvas, backward planning, dan Web + Flutter | Semua pembaca yang butuh konteks keputusan |
| [UI_AGENT_GUIDE.md](UI_AGENT_GUIDE.md) | Panduan khusus agent yang akan membuat desain UI/FigCraft | UI designer, design agent |
| [UI_DESIGN_PLAN.md](UI_DESIGN_PLAN.md) | Hasil desain FigCraft, 64 frame, komponen, styles, dan batas reusability | Designer, engineer, reviewer |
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

Agent desain UI juga wajib membaca `docs/UI_AGENT_GUIDE.md`.

## Keputusan yang sudah dikunci

1. MalamIn adalah **adaptive activity planner universal**, bukan chatbot, reminder sederhana, atau to-do list biasa.
2. Mahasiswa adalah use case showcase, tetapi domain produk tidak khusus akademik.
3. Ada tiga kanvas dari data yang sama: **Hari Ini**, **Kalender**, dan **Tugas**.
4. Dashboard Hari Ini menjawab “hari ini ngapain?” dan menjadi pintu masuk harian.
5. Input bahasa alami menjadi draft terstruktur yang dapat diedit.
6. Deadline dapat dipecah menjadi proposal langkah persiapan beberapa hari sebelumnya.
7. Planner deterministik memiliki otoritas atas jadwal, konflik, durasi, deadline, validasi, dan approval.
8. AI membantu intake, klarifikasi, decomposition proposal, penjelasan, dan replan; AI tidak mengerjakan tugas.
9. Perubahan rencana memerlukan preview dan approval yang terikat pada draft/hash/context version.
10. Reminder berasal dari rencana yang sudah disetujui, dapat ditindaklanjuti, dan menghormati quiet hours.
11. Web dan Mobile Flutter memakai backend/API yang sama; mobile bukan scheduler kedua.
12. Backend dan tooling JavaScript/TypeScript memakai Bun; persistence memakai `bun:sqlite`.
13. Arah visual tenang dan hangat sudah dikonfirmasi.
14. Web M1 memakai PIN lokal, Argon2id, opaque Bearer session, dan fondasi device session server; pairing Mobile final tetap terbuka.
15. Client TypeScript Web memakai `openapi-typescript`; tooling client Dart/Mobile tetap terbuka.
16. Migrasi SQLite memakai SQL terurut dan `schema_migrations`; time resolution memakai Luxon.

## Batas produk

MalamIn boleh:

- menangkap kegiatan dengan bahasa alami;
- mengelola task, deadline, area, dan komitmen;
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
- memakai AI sebagai sumber otoritatif jadwal.

## Terminologi resmi

| Istilah | Domain | Catatan |
|---|---|---|
| User/Account | `User` | Akun lokal tunggal untuk MVP agar web dan mobile dapat terhubung |
| Task/Kegiatan | `Task` | Satuan kerja; dapat akademik, pekerjaan, pribadi, kesehatan, atau sosial |
| Area/Ruang | `Area` | Koleksi task bertipe dengan beberapa sumber opsional |
| Deadline/Target | `Deadline` | Batas waktu target, bukan janji bahwa AI akan mengerjakan task |
| Preparation Step | `PreparationStep` | Langkah persiapan hasil decomposition yang masih editable |
| Focus Session/Sesi Fokus | `FocusSession` | Sesi user mengerjakan task, bukan sesi AI mengerjakan task |
| Activity Guide/Panduan Aktivitas | `ActivityGuide` | Metode/checklist berbentuk data atau Markdown, bukan kode arbitrer |
| Commitment/Komitmen | `Commitment` | Kejadian tetap yang tidak boleh ditumpangi planner |
| Plan Revision | `PlanRevision` | Versi rencana aktif yang memiliki histori |
| Reminder | `Reminder` | Notifikasi turunan dari rencana/approval |

Istilah lama `StudySpace`, `StudySession`, dan `StudySkill` hanya boleh muncul sebagai migration alias atau konteks historis.

## Tiga kanvas utama

Ketiganya membaca dan mengubah domain yang sama:

- **Hari Ini:** ringkasan prioritas, sesi berikutnya, progres, dan gangguan.
- **Kalender:** agenda harian/mingguan dari rencana dan komitmen.
- **Tugas:** backlog, status, deadline, area, dan langkah persiapan.

Membuat task di satu kanvas harus tercermin di kanvas lain setelah data tersimpan. UI tidak boleh menyimpan salinan jadwal yang berbeda antar-client.

## Arsitektur ringkas

```text
Web React/PWA ─────┐
                   ├── REST/OpenAPI ── Fastify API on Bun
Mobile Flutter ────┘                      │
                                  TypeScript domain core
                                  planner + approval + reminders
                                           │
                                        SQLite / bun:sqlite
```

- Web menangani setup, administrasi, integrasi, BYOK, dan pengalaman planning lengkap.
- Mobile menangani quick capture, Hari Ini, sesi fokus, outcome, dan reminder harian.
- Backend adalah satu-satunya sumber otoritatif untuk jadwal dan approval.
- OpenAPI menjadi kontrak bersama; client TypeScript/Dart tidak menghitung ulang jadwal.
- Mobile membutuhkan akun/session/pairing. Mekanisme auth final masih terbuka; perilaku produk sudah dikunci sebagai online-first.
- Mobile offline hanya menampilkan status dan data terakhir bila cache read-only opsional diaktifkan; semua aksi tulis dan AI agent memerlukan server.
- Public cloud sync tetap di luar scope; koneksi mobile ke server lokal bukan cloud sync.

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
- Fungsi inti harus tetap berguna tanpa provider AI.

## Status implementasi

Saat ini:

- M1 backend dan Web sudah diimplementasikan serta diverifikasi lokal.
- Git initialized; Bun workspace, shared Zod contracts, Fastify API, SQLite migrations, OpenAPI generation, dan Vite PWA tersedia.
- Verifikasi M1: 96 test lulus, `typecheck`/`build` lulus, OpenAPI client generation berhasil, smoke API 24/24 lulus, dan browser proof desktop/mobile tersedia.
- M2 deterministik sudah merged: planner, preparation step, plan draft/hash/expiry, approval terpadu, apply atomik + audit, revisi, dan derivasi reminder. Verifikasi: 117 test lulus, `typecheck`/`build` lulus, 10 endpoint baru di OpenAPI.
- M3 tiga kanvas sudah merged: `GET /v1/today`, `GET /v1/calendar`, layar Hari Ini/Kalender/Tugas, Plan Preview + approval, dan Playwright E2E. Verifikasi: 124 test lulus, `typecheck`/`build` lulus, 6/6 E2E (desktop + mobile), 8 screenshot di `apps/web/screenshots/m3/`.
- Desain FigCraft selesai: 64 frame (34 Web + 18 Mobile + 12 State Matrix), native `.figcraft`, screenshot review, `DESIGN.md`, dan `design.json` tersedia.
- M4 sudah merged: `POST /v1/captures` (intent router deterministik sebelum tool, klarifikasi multi-giliran, fallback tanpa provider), agent Pi dengan allowlist sempit + redaction + audit, BYOK `CredentialStore` DPAPI, `/v1/ai/*`, composer bahasa alami di Hari Ini + navigasi otomatis ke Tugas, dan endpoint tulis Task. Verifikasi: 163 test lulus, `typecheck`/`build` lulus, 10/10 Playwright E2E (desktop + 390px), 18 screenshot di `apps/web/screenshots/m3|m4/`. Pi terverifikasi di Bun 1.4.4 dengan `pi-ai@1.6.1` + `pi-agent-core@1.6.1`.
- Mobile serta M5 (sesi fokus, outcome, replan UI, reminder UX) belum dimulai.

## Keputusan terbuka

### Produk dan UX

- Kanal reminder dan tingkat agresivitasnya.
- Format final Activity Guide dan batas/retensi memori preference.
- Durasi default kedaluwarsa `PlanDraft` / approval token.
- Apakah BYOK muncul saat onboarding atau setelah capture pertama.

### Teknis

- Detail pairing/session Mobile final; auth/session Web M1 sudah diputuskan.
- Kompatibilitas versi `pi-ai` dan `pi-agent-core` yang dipin pada Bun.
- Credential store dan provider/model BYOK default.
- OpenAPI generation tooling Dart/Mobile; TypeScript Web M1 sudah memakai `openapi-typescript`.
- State management, secure storage, dan cache read-only opsional Flutter.
- Limit numeric agent run, memory limits, dan retention data.
- Calendar vs Notion sebagai integrasi live pertama.
- Target campus/LMS dan packaging untuk juri.
- MCP write exposure.
- Dukungan iOS dan Dark Mode pasca-MVP.

Jangan menjawab keputusan terbuka di atas secara sepihak. Tandai sebagai asumsi desain bila perlu membuat prototype, lalu minta konfirmasi sebelum implementasi.
