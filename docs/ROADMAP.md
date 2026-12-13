# MalamIn — Roadmap

- **Status:** urutan delivery terkini
- **Tanggal:** 29 November 2026
- **Target:** local competition showcase
- **Stack runtime:** Bun 1.4.x + Fastify + `bun:sqlite`
- **Catatan estimasi:** estimasi lama bersifat Web-only dan tidak berlaku setelah Flutter + client-server masuk scope. Baseline waktu baru ditetapkan setelah desain seluruh layar dan spike teknis.

## 1. Prinsip delivery

1. Product truth dan desain seluruh layar lebih dulu.
2. Kontrak domain/API dibentuk sebelum client paralel.
3. Deterministic vertical slice lebih dulu.
4. Tiga kanvas dibangun dari model yang sama.
5. Flutter memakai API yang sama, bukan duplikasi planner.
6. AI tidak menjadi jalur kritis demo.
7. Integrasi live dan LMS dipotong pertama bila waktu mepet.
8. Setiap fase memiliki exit criteria yang dapat diperiksa.

## 2. Milestone ringkas

| Milestone | Hasil |
|---|---|
| M0 — Product truth & visual design | Dokumen selaras, PRODUCT.md, visual direction, seluruh frame Web/Mobile |
| M1 — Domain & API foundation | Account/session dasar, Area/Task/Time (Area kini legacy internal → Tag), OpenAPI, SQLite via `bun:sqlite` |
| M2 — Deterministic planning | Preparation scheduling, planner, preview, approval, audit, reminder |
| M3 — Three-view Web | Hari Ini, Kalender, Tugas konsisten |
| M4 — AI capture & backward planning | NL draft, clarification, decomposition proposal, BYOK, AI-led Planning Plan dengan validator/fallback |
| M4.5 Phase A — UX simplification & Area → Tag | First-run ringkas, audit polish, default Kalender mobile, `tags: string[]` & `GET /v1/tags` (selesai & terverifikasi lokal) |
| M4.5 Phase B — Asisten konsultasi & approval settings | Navigasi 5 bagian dengan panel `'Asisten'` persisten lokal + diff approval cards untuk aksi berisiko + opsi klarifikasi capture (selesai & terverifikasi lokal) |
| M4.5 Phase C — UX agentik & penjadwalan adaptif | Penghapusan energi di UX/agen (DB legacy `"medium"`), `distribution: "auto"` + `session_overrides` / `pinned_sessions`, langkah persiapan `0..N`, SSE `thinking`/`text`/`step`, Retry, `schedule_diff` + `ScheduleChangeDetailScreen` + `revise`, `Enter`/`Shift+Enter`, viewport-locked chat (selesai & terverifikasi lokal) |
| M4.5 Smart Auto — Safe execution & Undo | `schedule_direct_block`, auto-apply aksi aman, `confirm_all`, batch diff terpadu, Undo stale guard (selesai & terverifikasi lokal) |
| M5 — Daily lifecycle | Focus, outcome, replan, reminder UX |
| M6 — Mobile Flutter | Server connection, Hari Ini, capture, agenda, focus/outcome |
| M7 — Showcase hardening | Demo mahasiswa, memory, export, security, resiliensi |
| M8 — Optional interoperability | MCP, satu integrasi live, LMS PoC |

Jangan memulai M8 sebelum M0–M6 stabil.

## 3. Fase 0 — Product truth dan desain (selesai)

### Hasil yang sudah tercapai

- Selaraskan semua dokumentasi ke universal positioning.
- `PRODUCT.md`, visual world tenang dan hangat, dan seluruh 64 frame Web/Mobile/state di FigCraft tersedia.
- Empty/loading/error/conflict/offline/expired states, design tokens, 24 master components dalam 18 keluarga reusable, dan 12 shared styles terdokumentasi.
- Review flow dan data consistency menghasilkan `DESIGN.md`, `design.json`, native `.figcraft`, dan screenshot review.

Pekerjaan lanjutan pada tahap ini hanya sinkronisasi dokumentasi dan kontrak workflow, bukan pembuatan scaffold.

### Exit criteria

- Semua layar utama dan state penting tergambar.
- Web/Mobile memakai istilah dan model data sama.
- Reviewer memahami Hari Ini/Kalender/Tugas tanpa penjelasan tambahan.
- Keputusan UX terbuka ditandai atau diputuskan user.
- Native `.figcraft`, screenshots, `DESIGN.md`, dan `design.json` tersedia.

### Cut line

- Detail polish visual dapat ditunda, tetapi state dan flow tidak boleh hilang.

## 4. Fase 1 — Domain & API foundation

### Pekerjaan

- Scaffold repository setelah izin implementasi.
- Bun workspace monorepo untuk delivery awal: `apps/server`, `apps/web`, `packages/core`; `apps/mobile` ditunda ke M6.
- Bun 1.4.x + Fastify + OpenAPI.
- Repository SQLite melalui `bun:sqlite`.
- Account/session Web M1 dan fondasi device session server; pairing Mobile final tetap terbuka.
- Area, TaskDraft, Task, Availability, Commitment.
- Time resolver deterministik.
- Error contract dan audit dasar.
- Implementasi mengikuti canonical state/API/version/idempotency di [CORE_CONTRACTS.md](CORE_CONTRACTS.md).

### Exit criteria

- API M1 dapat membuat account/Area/task draft; Area kini legacy internal dan tidak diekspos publik.
- Relative time menghasilkan window eksplisit atau clarification.
- Client TypeScript/Dart dapat dikontrakkan dari OpenAPI.
- Tidak ada UI yang mengakses DB.
- `bun --bun run typecheck`, `test`, dan `build` lulus.
- Unit test time/timezone/validation lulus.

### Cut line

- UI auth boleh minimal, tetapi mobile session tidak boleh diabaikan.

## 5. Fase 2 — Deterministic planning

**Status:** selesai dan diverifikasi lokal; `typecheck`/`build` lulus, 10 endpoint baru di OpenAPI, smoke apply → revision + reminder.

### Pekerjaan

- PreparationStep contracts.
- Deterministic scheduler/planner.
- Context version.
- PlanDraft/hash/expiry.
- Preview + approval + revision.
- Atomic apply/audit.
- Reminder derivation.
- Conflict/alternative handling.

### Exit criteria

- Deadline dapat dijadwalkan menjadi preparation sessions.
- Tidak ada overlap/commitment violation.
- Window invalid ditolak.
- Hash/context mismatch ditolak.
- Reminder hanya berasal dari approved plan.
- Test planner/approval/reminder lulus.

### Cut line

- Advanced optimization ditunda; correctness lebih penting.

## 6. Fase 3 — Three-view Web

**Status:** tiga kanvas, `GET /v1/today`, `GET /v1/calendar`, shared composer, Plan Preview/approval, serta endpoint tulis Task (`PATCH /v1/tasks/{taskId}`, `POST /v1/tasks/{taskId}/archive`, `POST /v1/tasks/{taskId}/complete`) dan wiring siklus hidup di kanvas Tugas sudah terkirim; test dan Playwright E2E lulus. Edit memisahkan perubahan planning-relevant (menaikkan `context_version`) dari perubahan judul/catatan; selesaikan hanya mengubah status Task; arsip menyimpan riwayat dan membatalkan reminder Task terkait.

### Pekerjaan

- Hari Ini.
- Kalender Hari/Minggu.
- Daftar Tugas.
- Task detail/preparation.
- Shared state/API actions.
- Empty/loading/error/conflict states.
- Responsive dan accessibility dasar.

### Exit criteria

- Create/update/complete tercermin di ketiga kanvas.
- Task unscheduled tidak dianggap commitment.
- User dapat menjawab “hari ini ngapain?”.
- Preview/approval tidak ambigu.
- Playwright E2E inti lulus.

### Cut line

- Kalender Minggu grid penuh tidak boleh dipotong; polish visual dapat disederhanakan, tetapi Hari Ini, Kalender, dan Tugas wajib ada.

## 7. Fase 4 — AI capture dan backward planning

**Status:** selesai dan diverifikasi lokal; `typecheck`/`build` lulus. Planner deterministik eksplisit tersedia; Pi + BYOK diverifikasi di Bun 1.4.4 (`pi-ai@1.6.1`, `pi-agent-core@1.6.1`). Live provider/OAuth belum diuji dengan akun nyata.

### Pekerjaan

- Pi adapters.
- BYOK server-side.
- Intent router.
- NL capture → TaskDraft.
- Clarification maksimal tiga.
- Preparation proposal.
- Provider failure handling (strict BYOK).
- Limits/cancel/audit/redaction.

### Exit criteria

- “Presentasi minggu depan” menghasilkan draft + proposal steps.
- AI tidak mengubah jadwal aktif.
- Out-of-scope zero tools.
- Provider failure tidak menghapus alur manual.
- Secret tidak bocor ke UI/log/export.

### Cut line

- Multi-provider lanjutan dan memory advanced dapat ditunda.

## 7A. Fase 4.5 Phase A — UX Simplification + Area → Tag (Selesai)

**Status:** selesai dan diverifikasi lokal. Baseline test terkini ada di [`TESTING_GUIDELINES.md`](../TESTING_GUIDELINES.md).

### Pekerjaan

- Penyederhanaan navigasi Web menjadi 4 bagian utama (`Hari Ini`, `Kalender`, `Tugas`, `Pengaturan` dengan tab `Rutinitas & Jam Sibuk` dan `AI`).
- Penyederhanaan first-run wizard (`Welcome + bahasa + timezone -> akun lokal -> rutinitas/availability (skippable) -> koneksi mobile opsional -> selesai`), tanpa langkah Area/sumber per-Area.
- Migrasi Area → Tag: hapus `/v1/areas`, `area_id`, dan `MISSING_AREA` dari UI & API publik; tambah `tags: string[]` (lowercase, maks. 8/task, deduped) pada `Task`/`TaskDraft`, `GET /v1/tags` untuk jumlah tag aktif, serta filter `tag` pada `GET /v1/tasks`. Tabel `areas`/`area_id` tetap internal legacy untuk mengonversi nama Area non-default menjadi tag.
- Default Kalender mobile (`< lg` / `< 1024px`) ke agenda harian + strip 7-hari (desktop tetap grid mingguan penuh) dan audit polish UI.

### Exit criteria

- Navigasi 4 bagian dan tab `Pengaturan` bekerja konsisten tanpa regresi alur.
- First-run ringkas dapat diselesaikan atau dilewati tanpa langkah Area.
- Migrasi DB mengonversi nama Area non-default lama ke `tags`, `GET /v1/tags` mengembalikan jumlah akurat, dan API publik bebas `area_id`/`MISSING_AREA`.
- `typecheck`, test unit/kontrak/E2E Playwright desktop + mobile lulus.

## 7B. Fase 4.5 Phase B — Asisten Konsultasi & Pengaturan Berbasis Approval (Terimplementasi Lokal)

**Status:** Phase B + Phase C + Smart Auto terimplementasi dan terverifikasi lokal. Baseline test terkini ada di [`TESTING_GUIDELINES.md`](../TESTING_GUIDELINES.md).

### Pekerjaan

- Perluasan navigasi utama menjadi 5 bagian (`Hari Ini`, `Kalender`, `Tugas`, `Asisten`, `Pengaturan`).
- Panel/halaman khusus `'Asisten'` dengan sesi konsultasi persisten di SQLite lokal (dapat dihapus dengan konfirmasi dan diekspor ke JSON tanpa secret).
- Tool baca konteks + tool tulis sempit (`schedule_direct_block`, `propose_*`) dengan Smart Auto + Undo untuk aksi aman dan **kartu persetujuan diff (*diff approval cards*)** untuk aksi berisiko.
- Eksekusi deterministik + audit; `confirm_all` memaksa approval, batch multi-task memakai satu diff, dan Undo stale ditolak.
- Peningkatan capture: opsi klarifikasi klik-pilih (`options`) di atas input kustom dan resolusi idiom tanggal Indonesia `"besok <hari>"` / `"<hari> besok"`.

### Exit criteria

- Sesi konsultasi Asisten tersimpan di SQLite lokal serta dapat dihapus/diekspor tanpa secret leakage.
- Tidak ada mutasi berisiko sebelum user menyetujui diff approval card; aksi aman auto-apply + Undo dan stale Undo ditolak.
- Out-of-scope intent tetap nol tool call; tanpa provider, Asisten mengembalikan error terarah ke Pengaturan → AI (bukan fallback non-AI).

## 7C. Fase 4.5 Phase C — Penyempurnaan UX Agentik & Penjadwalan Adaptif (Selesai)

**Status:** selesai dan terverifikasi lokal; M5 (Daily Lifecycle) sudah delivered setelahnya.

### Pekerjaan

- **Penghapusan konsep energi dari UX dan agen:** hapus kontrol/badge Energi dari Task Draft Editor, Plan Preview, Capture Confirmation, Pengaturan, dan argumen/prompt agen; kolom DB legacy tetap ada bernilai default `"medium"` tanpa migrasi.
- **AI-led Planning Plan:** `POST /v1/plans/drafts` menerima `planning_mode: auto|ai|deterministic`; AI menulis kandidat sesi/alasan/asumsi, validator core reject-only memeriksa invariant, maksimal tiga kandidat, ID sesi milik server, `planning_source` tersisten, dan mode `auto` fallback deterministik dengan asumsi eksplisit. Approval/hash/context/apply/Undo tetap domain-owned.
- **Penjadwalan otomatis (`"auto"`) + edit langsung:** pertahankan `distribution: "auto"` sebagai default, tambahkan pilihan `Otomatis` / `Hari yang sama` / `Sebar beberapa hari` serta aksi `Sebar ulang` di Plan Preview; `request_changes` mewarisi distribusi dan pin yang tidak dikirim. Dukung edit tanggal/jam mulai per jadwal (`session_overrides` / `pinned_sessions`, lencana `"Diatur manual"`, tombol `"Kembalikan otomatis"`, perluasan window otomatis, serta peringatan non-blocking `PINNED_CONFLICT`).
- **Langkah persiapan adaptif `0..N`:** capture AI menyesuaikan jumlah langkah hanya bila diperlukan (`0` langkah untuk acara tetap/todo sederhana; `1..20` langkah untuk task kompleks). `buildDefaultPreparationSteps` tetap tersedia untuk template eksplisit lewat `/preparation-proposals`/Planning Plan dan tidak lagi menjadi fallback capture.
- **Streaming proses berpikir & kontrol chat Asisten:** event SSE `thinking` (cap 24.000 char, `thinkingLevel: reasoning ? "low" : "off"`, transient in-memory UI only — tidak disimpan ke DB/raw audit log), `text` (`delta`, `reset?`), dan `step` (`tool`, `label`, `status`); komponen `AgentThinkingPanel` (`"Lihat proses"` tersembunyi default, timer, timeline langkah, catatan jujur model non-reasoning) dengan animasi yang menghormati `prefers-reduced-motion`.
- **Retry, `schedule_diff`, & `ScheduleChangeDetailScreen`:** tombol `Coba lagi` (`retry_of_message_id` pada pesan asisten terakhir tanpa proposal `approved`, serta retry kirim gagal), kartu `schedule_diff` bebas kata `"sesi"` (`Digeser`/`Baru`/`Dihapus`), halaman detail `ScheduleChangeDetailScreen` untuk edit jam mulai manual + `Reset jam` + `Hitung ulang` (`POST /v1/assistant/proposals/:proposalId/revise`), shortcut `Enter` kirim / `Shift+Enter` baris baru, serta layout chat viewport-locked.

### Exit criteria & Cut line sebelum M5

- Typecheck, build, Vitest (termasuk kontrak planner, retry, revise, `0..N` langkah, `thinking` transient, UI components), dan Playwright E2E desktop + mobile lulus penuh untuk seluruh cakupan M4.5 Phase A–C sebelum mengerjakan M5.

## 8. Fase 5 — Daily lifecycle

**Status:** terimplementasi dan terverifikasi lokal. Focus session, outcome, replan + approval baru, reminder center/action/snooze, quiet hours, dan riwayat revisi minimal tersedia. Provider AI live tetap belum diuji; baseline test terkini ada di [`TESTING_GUIDELINES.md`](../TESTING_GUIDELINES.md).

### Pekerjaan

- Focus session.
- Outcome.
- Replan + diff + approval baru.
- Reminder center/action/snooze.
- Quiet hours.
- Revision history minimal.

### Exit criteria

- Partial/stuck outcome dapat memicu replan.
- Approval lama tidak berlaku untuk revision baru.
- Snooze tidak mengubah jadwal.
- Reminder lama diperbarui saat plan berubah.
- Demo end-to-end deterministik lulus.

### Cut line

- Full analytics ditunda.

## 8B. Public self-host readiness (Pre-M6)

**Status:** hardening dan dokumentasi tersedia; endpoint QR pairing sudah ada, uji end-to-end Mobile dan uji TLS nyata masih pending.

### Pekerjaan

- Allowlist Host/Origin public, `Secure` cookie, trust proxy terbatas, security header.
- BYOK Linux/container via `MALAMIN_MASTER_KEY`; DPAPI tetap default Windows.
- Swagger UI dev-only; `/openapi.json` tetap kontrak.
- Runbook Caddy + systemd + TLS, checklist akun pertama, backup, firewall.
- Review keamanan public dan residual risk.

### Exit criteria

- [`SELF_HOSTING.md`](SELF_HOSTING.md) dijalankan di server bersih.
- `SECURITY_REVIEW.md` tidak menyisakan blocker P0/P1.
- Akun pertama dibuat sebelum port publik dibuka.
- Mobile docs siap; QR endpoint menjadi pekerjaan M6.

## 9. Fase 6 — Mobile Flutter

### Pekerjaan

- Server URL/connection check.
- QR pairing one-time challenge + PIN fallback.
- Secure token storage.
- SSE chat/capture; tidak ada WebSocket untuk M6.
- Handoff: [`mobile/README.md`](mobile/README.md).
- Hari Ini.
- Quick capture/draft.
- Agenda kalender.
- Tugas.
- Focus/outcome.
- Replan prompt.
- Sync/offline state.
- API client dari OpenAPI.

### Exit criteria

- Mobile dan Web membaca plan yang sama.
- Tidak ada planner logic di Flutter.
- Session expired/offline memiliki recovery.
- Perubahan Mobile tercermin di Web.
- Mobile test/integration test dasar lulus.

### Cut line

- Mulai Android jika device decision belum selesai.
- Offline write tidak masuk MVP; cache read-only bersifat opsional pasca-MVP.
- Preview mobile dapat ringkas dengan tautan ke detail Web.

## 10. Fase 7 — Showcase hardening

### Pekerjaan

- Preference memory dasar.
- Activity Guide minimal.
- Export/import.
- Audit viewer.
- Accessibility pass.
- Error copy.
- Demo data/reset.
- Packaging untuk juri.
- Performance dan penanganan provider failure.

### Exit criteria

- Demo dapat diulang dari kondisi bersih.
- Tidak ada secret/data sensitif di artifacts.
- Empty/error/offline state tidak mematikan alur.
- Review dan test aktual dijalankan.
- Dokumen deployment terpisah tersedia bila diperlukan.

### Cut line

- Analytics kompleks, marketplace, dan advanced memory ditunda.

## 11. Fase 8 — Opsional

### MCP

- Stdio server.
- Deterministic tools.
- Approval challenge.
- Contract tests.

### Satu integrasi live

- Calendar atau Notion.
- Read/import only lebih dulu.
- Preview draft.

### LMS PoC

- Satu target.
- Official API atau read-only browser.
- Manual fallback.

Jangan mengerjakan ketiganya sekaligus.

## 12. Demo 90 detik

1. Tampilkan masalah: banyak target, tidak jelas prioritas hari ini.
2. Tulis “presentasi minggu depan” di composer.
3. Tampilkan draft dan satu clarification.
4. Tampilkan preparation steps.
5. Tampilkan preview jadwal dengan alasan/konflik.
6. Approve dan buka Hari Ini.
7. Mulai sesi, catat outcome parsial.
8. Tambahkan commitment baru.
9. Tampilkan replan diff dan approval baru.
10. Tunjukkan task yang sama di Kalender/Tugas/Mobile.
11. Tutup dengan penjelasan AI tidak mengerjakan tugas.

## 13. Minimum showcase path

Wajib:

- Account/Tag dasar.
- Natural capture/draft.
- Hari Ini/Kalender/Tugas.
- Backward planning.
- AI-led Planning Plan + mode deterministik eksplisit.
- Preview/approval/replan.
- Focus/outcome.
- Reminder dasar.
- BYOK (strict untuk Quick Prompt/Chat).
- Mobile daily-use connection.

Boleh dipotong:

- Live Calendar/Notion.
- MCP write.
- Live LMS.
- Complex history UI.
- Cache read-only mobile opsional pasca-MVP.
- Skill marketplace.
- Multi-agent.
- Cloud sync.
- Advanced analytics pasca-MVP (konsep energi dihapus dari UX & agen).
- Multi-user.

## 14. Definition of done per fase

- Exit criteria terpenuhi.
- Test relevan benar-benar dijalankan.
- Dokumentasi kontrak diperbarui.
- Tidak ada klaim live integration berdasarkan mock.
- Error/security/accessibility path diperiksa.
- Demo masih bekerja dari kondisi bersih.
- Keputusan terbuka tidak dijawab sepihak.

## 15. Dependencies dan paralelisasi

Setelah kontrak API stabil:

- Web dan Mobile dapat dikerjakan paralel.
- Domain/planner harus satu owner.
- Integration adapter memakai domain service.
- MCP memakai service yang sama, bukan akses DB langsung.
- Jangan membuat dua implementasi planner.

Sebelum kontrak stabil:

- Kerjakan domain/API/planner lebih dulu.
- UI boleh memakai mock, tetapi jangan mengunci schema yang berbeda.

## 16. Risiko jadwal

| Risiko | Respons |
|---|---|
| Flutter memperbesar pekerjaan | Daily-use slice, satu device target, API generated |
| Auth/pairing belum diputuskan | Spike awal, desain state, jangan tunda sampai akhir |
| Desain drift dari kontrak | Gunakan `DESIGN.md` dan `UI_DESIGN_PLAN.md`; jangan membuka keputusan yang sudah dikunci |
| AI mahal/tidak stabil | Manual mode dan deterministic fallback |
| Integrasi live lama | Potong live integration, pertahankan import/manual |
| Scope universal melebar | Task types/presets, bukan workflow khusus |
| Tiga kanvas inkonsisten | Satu API/domain, E2E consistency test |
| Upgrade Pi/Bun atau dependency AI | Smoke test ulang versi terkunci; manual/deterministic mode tetap berjalan |

## 17. Keputusan sebelum implementasi

Daftar kanonis keputusan terbuka ada di [AGENTS.md](../AGENTS.md) §28. Yang masih memblokir atau memengaruhi vertical slice pertama:

1. Implementasi endpoint QR pairing dan secure storage Flutter.
2. OpenAPI generation tooling Dart/Mobile; TypeScript Web sudah dipakai.
3. Provider AI yang akan diuji live; credential store DPAPI/`MALAMIN_MASTER_KEY` dan katalog/default model sudah diputuskan.
4. Packaging juri.
5. Numeric agent limits, memory limits, dan retention.
6. Integrasi live pertama dan target LMS.
7. Plan/approval expiry default dan format Activity Guide.
8. Reminder channel/aggressiveness.
9. Smoke test MCP stdio pada Bun; Fastify, Pi, SQLite, dan OpenAPI codegen sudah terverifikasi.

Keputusan berikut sudah dikunci dan tidak perlu dibuka lagi: satu approval terpadu, Kalender Minggu penuh di Web, diff preview ringkas di Mobile, quick capture draft langsung, Android-first, dan mobile online-first tanpa write queue.
