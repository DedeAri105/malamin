# MalamIn — Roadmap

- **Status:** urutan delivery terkini
- **Tanggal:** 25 November 2026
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
| M1 — Domain & API foundation | Account/session dasar, Area/Task/Time, OpenAPI, SQLite via `bun:sqlite` |
| M2 — Deterministic planning | Preparation scheduling, planner, preview, approval, audit, reminder |
| M3 — Three-view Web | Hari Ini, Kalender, Tugas konsisten |
| M4 — AI capture & backward planning | NL draft, clarification, decomposition proposal, BYOK |
| M5 — Daily lifecycle | Focus, outcome, replan, reminder UX |
| M6 — Mobile Flutter | Server connection, Hari Ini, capture, agenda, focus/outcome |
| M7 — Showcase hardening | Demo mahasiswa, memory, export, security, fallback |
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

- API dapat membuat account/Area/task draft.
- Relative time menghasilkan window eksplisit atau clarification.
- Client TypeScript/Dart dapat dikontrakkan dari OpenAPI.
- Tidak ada UI yang mengakses DB.
- `bun --bun run typecheck`, `test`, dan `build` lulus.
- Unit test time/timezone/validation lulus.

### Cut line

- UI auth boleh minimal, tetapi mobile session tidak boleh diabaikan.

## 5. Fase 2 — Deterministic planning

**Status:** selesai dan diverifikasi lokal — 117 test lulus, `typecheck`/`build` lulus, 10 endpoint baru di OpenAPI, smoke apply → revision + reminder.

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

**Status:** tiga kanvas, `GET /v1/today`, `GET /v1/calendar`, shared composer, Plan Preview/approval, serta endpoint tulis Task (`PATCH /v1/tasks/{taskId}`, `POST /v1/tasks/{taskId}/archive`, `POST /v1/tasks/{taskId}/complete`) dan wiring siklus hidup di kanvas Tugas sudah terkirim; 156 test lulus, 8/8 Playwright E2E, 8 screenshot. Edit memisahkan perubahan planning-relevant (menaikkan `context_version`) dari perubahan judul/catatan; selesaikan hanya mengubah status Task; arsip menyimpan riwayat dan membatalkan reminder Task terkait.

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

**Status:** selesai dan diverifikasi lokal — 163 test, `typecheck`/`build` lulus, 10/10 Playwright. Deterministik fallback jalan tanpa provider; Pi + BYOK diverifikasi di Bun 1.4.4 (`pi-ai@1.6.1`, `pi-agent-core@1.6.1`). Live provider/OAuth belum diuji dengan akun nyata.

### Pekerjaan

- Pi adapters.
- BYOK server-side.
- Intent router.
- NL capture → TaskDraft.
- Clarification maksimal tiga.
- Preparation proposal.
- Provider fallback/manual mode.
- Limits/cancel/audit/redaction.

### Exit criteria

- “Presentasi minggu depan” menghasilkan draft + proposal steps.
- AI tidak mengubah jadwal aktif.
- Out-of-scope zero tools.
- Provider failure tidak menghapus alur manual.
- Secret tidak bocor ke UI/log/export.

### Cut line

- Multi-provider lanjutan dan memory advanced dapat ditunda.

## 8. Fase 5 — Daily lifecycle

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

## 9. Fase 6 — Mobile Flutter

### Pekerjaan

- Server URL/connection check.
- Login/session/pairing.
- Secure token storage.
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
- Performance/provider failure fallback.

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

- Account/Area dasar.
- Natural capture/draft.
- Hari Ini/Kalender/Tugas.
- Backward planning.
- Deterministic planner.
- Preview/approval/replan.
- Focus/outcome.
- Reminder dasar.
- BYOK atau demo provider dengan fallback.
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
- Advanced energy/analytics.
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
| Pi belum kompatibel dengan Bun | Smoke test versi paket lebih dulu; manual/deterministic mode tetap berjalan |

## 17. Keputusan sebelum implementasi

Daftar kanonis keputusan terbuka ada di [AGENTS.md](../AGENTS.md) §28. Yang masih memblokir atau memengaruhi vertical slice pertama:

1. Auth/session/pairing final dan secure storage Mobile.
2. OpenAPI generation tooling.
3. Credential store/provider default.
4. Packaging juri.
5. Numeric agent limits, memory limits, dan retention.
6. Integrasi live pertama dan target LMS.
7. Plan/approval expiry default dan format Activity Guide.
8. Reminder channel/aggressiveness.
9. Smoke test Fastify, Pi, MCP stdio, dan OpenAPI codegen pada Bun.

Keputusan berikut sudah dikunci dan tidak perlu dibuka lagi: satu approval terpadu, Kalender Minggu penuh di Web, diff preview ringkas di Mobile, quick capture draft langsung, Android-first, dan mobile online-first tanpa write queue.
