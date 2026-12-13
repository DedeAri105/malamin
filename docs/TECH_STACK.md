# MalamIn — Technology Stack

- **Status:** stack terkini untuk perencanaan
- **Tanggal:** 25 November 2026
- **Arsitektur:** Web + Mobile Flutter → shared REST/OpenAPI → local Bun backend
- **Runtime:** Bun 1.4.x; baseline pengujian lokal 1.4.4
- **Prinsip:** satu sumber otoritatif domain, client tidak menghitung jadwal

## 1. Pilihan utama

| Aspek | Pilihan | Catatan |
|---|---|---|
| Bahasa backend/core | TypeScript | Domain, API, planner, tools |
| Web | React + Vite | Client untuk setup/admin/planning lengkap |
| PWA | Vite PWA Plugin | Installable Web dan offline shell |
| Styling Web | Tailwind CSS | Iterasi awal; desain tetap tenang dan hangat |
| Mobile | Flutter + Dart | Daily use, quick capture, focus, outcome |
| Backend | Bun 1.4.x + Fastify | Local API; baseline pengujian 1.4.4 |
| Validation | Zod | Input/domain/tool trust boundaries |
| Persistence | SQLite via `bun:sqlite` | Data lokal server tanpa native addon |
| API contract | OpenAPI | Satu kontrak untuk Web dan Mobile |
| Agent | `@earendil-works/pi-ai` + `@earendil-works/pi-agent-core` | Bukan full Pi coding agent |
| MCP | Official MCP TypeScript SDK v2 | Interoperabilitas, stdio lebih dulu |
| Browser fallback | Playwright MCP opsional | Read-only LMS fallback |
| Unit/contract Web/server | Vitest dijalankan dengan Bun | Domain, API, tool contracts |
| E2E Web | Playwright Test dijalankan dengan Bun | Alur tiga kanvas dan approval |
| Test Mobile | Flutter test + integration test | Client behavior, bukan planner ulang |
| Package manager Web/server | Bun workspaces | Satu repository |
| Package manager Mobile | Flutter pub | Toolchain Flutter terpisah |
| Container | Docker + Docker Compose | Satu image API+Web; data di volume `/data`; TLS/proxy terpisah |

## 2. Arsitektur client-server

```text
apps/web (React/Vite/PWA)
apps/mobile (Flutter/Dart)
            │
            └── REST/OpenAPI ── apps/server (Fastify on Bun)
                                      │
                               packages/core (TS)
                                      │
                                    SQLite / bun:sqlite
```

Aturan:

- Fastify/domain core memiliki otoritas validasi jadwal, konflik, deadline, approval, dan reminder; AI author hanya mengirim kandidat draft.
- Web dan Flutter hanya menampilkan dan mengirim intent/approval.
- OpenAPI menjadi kontrak bersama.
- Client TypeScript dan Dart dibangkitkan dari spesifikasi yang sama bila tooling stabil.
- Flutter tidak mengimpor TypeScript planner.
- Mobile tidak menyimpan salinan jadwal otoritatif.
- Cloud sync publik tetap di luar scope; koneksi ke server lokal adalah client-server biasa.

## 3. Struktur repository

```text
apps/
  web/          React + Vite + PWA; tests/ untuk Vitest
  server/       Fastify, persistence, credentials, agent adapters; tests/ untuk Vitest
packages/
  core/         Pure TypeScript domain contracts, time, planner, validation; tests/ untuk Vitest
e2e/            Playwright desktop + mobile Web
docs/
Dockerfile      Image API+Web
docker-compose.yml
```

`apps/mobile` (Flutter) dan `packages/mcp` belum dibuat; keduanya tetap di luar fase aktif.

Aturan:

- Satu repository, bukan microservices.
- `packages/core` boleh tetap berada di server pada iterasi awal jika lebih sederhana.
- Jangan membuat package baru hanya untuk simetris.
- `apps/mobile` boleh memiliki toolchain dan dependency terpisah.
- Generated API clients harus jelas ditandai dan tidak diedit manual.
- UI tidak mengakses SQLite atau driver database.

## 4. Web

### Dipilih

- React.
- Vite.
- Vite PWA Plugin.
- Tailwind CSS.
- TypeScript.

### Alasan

- API key, provider call, SQLite, MCP stdio, dan credentials tetap di backend.
- React/Vite memberi batas yang jelas antara UI dan runtime Bun.
- Cocok untuk showcase lokal dan instalasi PWA.

### Tidak dipilih untuk MVP

- Next.js: tidak dibutuhkan karena backend lokal sudah terpisah dan tidak ada kebutuhan SSR.
- Redux: state awal cukup memakai pola lokal/sederhana.
- Microfrontend: tidak dibutuhkan.

## 5. Mobile Flutter

### Dipilih

- Flutter/Dart.
- REST client berbasis OpenAPI.
- Client online-first dengan state management yang dipilih setelah spike.
- Cache read-only data terakhir hanya opsional pasca-MVP; bukan write queue.

### Fokus MVP

- Server URL dan connection state.
- Login/session/pairing.
- Hari Ini.
- Quick capture/draft.
- Agenda kalender.
- Daftar tugas.
- Focus session.
- Outcome.
- Replan prompt.
- Reminder/action.
- Sync/offline state.

### Kandidat yang perlu diverifikasi

- State management: Riverpod atau pola yang sudah disepakati tim.
- HTTP client dan secure storage.
- Background notification/push constraints.
- Bila cache read-only opsional dikerjakan nanti: Drift/SQLite atau alternatif yang lebih sederhana, dengan stempel waktu sinkronisasi dan tanpa antrean tulis.

Jangan menganggap kandidat di atas sudah final. Immich memakai Riverpod/Drift, tetapi MalamIn dapat memilih pendekatan lebih ringan.

### Batas penting

- Flutter tidak menghitung jadwal.
- Flutter tidak menyimpan API key provider BYOK.
- Flutter tidak mengubah plan tanpa approval yang divalidasi server.
- Flutter online-first: quick capture, AI agent, approval, outcome, replan, dan snooze memerlukan server.
- Flutter tidak memiliki write queue atau antrean draft offline; cache read-only opsional hanya untuk melihat data terakhir.

## 6. Backend dan domain core

### Dipilih

- Bun 1.4.x; baseline pengujian lokal 1.4.4.
- Fastify.
- TypeScript.
- Zod.
- SQLite melalui `bun:sqlite`.
- Luxon untuk IANA timezone dan DST.
- `Bun.password` Argon2id untuk PIN lokal.
- Opaque Bearer session token; hanya hash token yang disimpan.
- Migrasi SQL terurut dengan tabel `schema_migrations`, tanpa ORM.

Script JavaScript/TypeScript dijalankan dengan Bun. Versi patch Bun dipin saat scaffold dibuat.

### Tanggung jawab backend

- REST/OpenAPI.
- Auth/session/pairing.
- Persistence dan transaksi.
- Credential store.
- Agent adapters.
- AI plan author adapter.
- Deterministic fallback planner.
- Backward-plan scheduling.
- Approval/revision/audit.
- Reminder engine.
- Integration adapters.
- MCP server opsional.

### Tanggung jawab domain core

- Task/Tag/Deadline/PreparationStep contracts.
- Time resolution.
- Planner constraint validation.
- Deterministic fallback planning.
- Reminder derivation rules.
- Approval/hash/context validation.
- Error contracts.

Domain core harus pure dan tidak memanggil LLM. AI plan author berada di adapter server; core hanya menyediakan validator reject-only dan planner deterministik fallback.

### Alasan memakai Bun

- TypeScript dijalankan langsung tanpa `ts-node`/`tsx`.
- `bun:sqlite` menyediakan transaksi, prepared statement, dan WAL tanpa native addon.
- Package manager, workspace, watch mode, test runner, dan bundler berada dalam satu toolchain.
- MCP TypeScript SDK v2 secara resmi mendukung Bun.
- `bun:sqlite` dan `child_process` stdio sudah diuji dasar di lingkungan Windows dengan Bun 1.4.4; Fastify, server HTTP, dan test suite berjalan pada runtime tersebut.
- Pi terverifikasi pada Bun 1.4.4 dengan `pi-ai@1.6.1` dan `pi-agent-core@1.6.1`. Kompatibilitas harus diuji ulang setiap upgrade versi; MCP stdio dan provider live tetap memerlukan bukti terpisah.

## 7. Persistence

- SQLite lokal.
- Timestamp ISO 8601/UTC.
- IANA timezone disimpan bersama planning window.
- Draft dipisahkan dari data aktif.
- Histori plan revision dipertahankan.
- Transaksi apply + audit atomik.
- Export human-readable JSON tanpa secret.

Driver final adalah `bun:sqlite`. `better-sqlite3` tidak digunakan karena kompatibilitas native module/ABI di Bun masih menjadi risiko. Repository harus memakai transaksi sinkron dan melakukan awaited work sebelum masuk ke transaksi.

## 8. API dan generated clients

- OpenAPI dibuat dari kontrak server Zod dengan `@asteasolutions/zod-to-openapi`.
- Endpoint mengikuti domain actions, bukan akses DB langsung.
- Semua trust boundary memakai schema validation.
- Error shape stabil dan secret-free.
- Client TypeScript Web dibangkitkan dengan `openapi-typescript`; file generated tidak diedit manual.
- Client Dart/Mobile dapat dibangkitkan dari spec yang sama; tooling finalnya tetap terbuka.

## 9. Agent stack

### Dipilih

- `@earendil-works/pi-ai`.
- `@earendil-works/pi-agent-core`.

### Prinsip

- Pi adalah toolkit, bukan sandbox.
- MalamIn mengimplementasikan allowlist, limits, cancel, approval, dan audit.
- AI hanya intake, clarification, decomposition proposal, explanation, dan orchestration.
- Validator/planner deterministik tidak memanggil AI; AI plan author berada di adapter server dan kandidatnya wajib melewati validator core.
- Internal tools memakai native function calling.
- BYOK cloud opt-in.
- Deterministic tools tetap bekerja tanpa BYOK.

### Tidak dipakai

- Full `pi-coding-agent`.
- Mastra.
- LangGraph.js.
- Multi-agent kompleks.
- Local LLM sebagai fokus.

## 10. MCP dan integrasi

- Official MCP TypeScript SDK v2.
- Local `stdio` lebih dulu.
- Remote HTTP ditunda.
- External agent dapat memanggil deterministic MalamIn tools tanpa BYOK MalamIn.
- Write memerlukan approval lokal.
- Calendar/Notion/LMS output untrusted.
- LMS fallback: official API → read-only Playwright MCP → manual paste.

## 11. Testing

| Layer | Tool | Cakupan |
|---|---|---|
| Domain | Vitest on Bun | Time, planner, preparation schedule, reminder rules, approval |
| API contract | Vitest/Fastify inject on Bun | Schema, auth, error, context version |
| MCP contract | Vitest on Bun | Tool exposure, approval, redaction |
| Web E2E | Playwright Test on Bun | Three views, capture, preview, approval, replan |
| Mobile unit | Flutter test | State, connection, forms |
| Mobile integration | Flutter integration test | Daily-use flow dengan test server |

Live provider, OAuth, Calendar, Notion, dan LMS dilaporkan terpisah dari test deterministik.

## 12. Security boundaries

- Kredensial hanya di backend/credential store.
- UI hanya menerima status provider.
- Mobile auth token disimpan dengan mekanisme secure storage yang diverifikasi.
- Tidak ada secret di localStorage Web, URL, source control, log, screenshot, fixture, atau export.
- Minimum context dikirim ke provider.
- Konten eksternal tidak diperlakukan sebagai instruksi.
- Browser domain allowlist dan read-only default.
- Export/delete/reset memerlukan konfirmasi.

## 13. Repo quality gates

Quality gate yang tersedia:

```sh
bun --bun run typecheck
bun --bun run test
bun --bun run build
bun --bun run test:e2e
```

`bun --bun run check` menjalankan `typecheck`, `test`, dan `build`. Flag `--bun` memaksa tool JavaScript/TypeScript memakai Bun, bukan Node melalui shebang. Flutter memerlukan analisis dan test Flutter secara terpisah saat fase Mobile dimulai. Baseline angka test ada di [`TESTING_GUIDELINES.md`](../TESTING_GUIDELINES.md).

## 14. Dependency policy

- Jangan menambah dependency untuk beberapa baris logika.
- Jangan menambah package untuk hypothetical reuse.
- Gunakan platform/library resmi bila memadai.
- Verifikasi dokumentasi dan versi sebelum instalasi.
- Jangan mengklaim integrasi live berhasil sebelum diuji dengan akun nyata.
- Jangan menyalin dependency kompleks Immich seperti PostgreSQL/Redis/microservices tanpa kebutuhan terbukti.

## 15. Tidak dipilih

- Node.js sebagai runtime utama; Bun sudah dikunci untuk toolchain JS/TS.
- `better-sqlite3` sebagai driver backend; gunakan `bun:sqlite`.
- `ts-node`/`tsx`; Bun menjalankan TypeScript langsung.
- Full Pi coding agent.
- Mastra/LangGraph.js.
- Local LLM sebagai fokus.
- Redux awal.
- ORM besar.
- Microservices.
- Kubernetes.
- SaaS billing.
- Multi-tenant production auth.
- Public cloud sync.
- Chrome DevTools MCP sebagai browser agent LMS umum.
- MCP untuk semua internal tools.
- Universal LMS scraper.

## 16. Keputusan teknologi terbuka

1. OpenAPI client generation tooling Dart/Mobile; TypeScript Web M1 sudah diputuskan.
2. Flutter state management.
3. Mobile secure storage.
4. Provider AI yang akan diuji live; credential store DPAPI/`MALAMIN_MASTER_KEY` dan katalog/default model sudah diputuskan.
5. Uji pairing QR end-to-end dari client Mobile; desain one-time challenge + PIN fallback sudah dikunci dan endpoint server sudah ada.
6. Lisensi open-source final.
7. Cache read-only opsional pasca-MVP.
8. Packaging aplikasi untuk juri.
9. Integrasi live pertama.
10. Target LMS.
11. Numeric agent limits.
12. Dukungan iOS dan Dark Mode pasca-MVP.
