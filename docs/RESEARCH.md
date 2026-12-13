# MalamIn — Research and Decision Log

- **Tanggal riset:** 25 November 2026
- **Tujuan:** mendukung keputusan produk, arsitektur, agent, MCP, integrasi, dan Web + Flutter
- **Status:** beberapa keputusan final, beberapa masih perlu verifikasi sebelum implementasi

## 1. Metode

Riset menggunakan dokumentasi resmi dan sumber proyek yang dapat diverifikasi. Klaim live integration tidak dianggap terbukti sampai diuji dengan akun nyata.

Versi library, API, dan layanan eksternal dapat berubah. Verifikasi dokumentasi resmi sebelum instalasi atau migrasi.

## 2. Ringkasan keputusan

| Aspek | Keputusan |
|---|---|
| Positioning | Universal adaptive activity planner; mahasiswa sebagai showcase |
| Kanvas utama | Hari Ini + Kalender + Tugas |
| Deadline | Backward planning menjadi fitur inti |
| Scheduler | Deterministic TypeScript di backend/domain |
| AI | Intake, clarification, decomposition proposal, explanation, replan orchestration |
| Platform | Web React/PWA + Mobile Flutter |
| Runtime JS/TS | Bun 1.4.x; baseline pengujian lokal 1.4.4 |
| Persistence | SQLite melalui `bun:sqlite` |
| Kontrak client | REST/OpenAPI bersama |
| Agent | `pi-ai` + `pi-agent-core`, bukan coding agent |
| BYOK | Cloud opt-in, key server-side |
| Internal tools | Native function calling |
| Interoperabilitas | MCP stdio lokal lebih dulu |
| LMS | Official API → read-only Playwright MCP → manual import |
| Target produk | Local showcase, bukan SaaS multi-tenant |

## 3. Immich: arsitektur Web + Mobile

Sumber resmi:

- Architecture: https://docs.immich.app/developer/architecture/
- Mobile app: https://docs.immich.app/features/mobile-app/
- API: https://docs.immich.app/api/
- Post-installation: https://docs.immich.app/install/post-installation/ dan https://docs.immich.app/install/post-install/
- User management: https://docs.immich.app/administration/user-management/
- OAuth: https://docs.immich.app/administration/oauth/
- CLI: https://docs.immich.app/features/command-line-interface/
- Remote access: https://docs.immich.app/guides/remote-access/

### Fakta yang relevan

- Immich memakai client-server dengan database khusus.
- Web, mobile, dan CLI berkomunikasi melalui HTTP REST API.
- OpenAPI digunakan untuk menghasilkan client TypeScript dan Dart.
- Mobile dibangun dengan Flutter/Dart.
- Web dibangun dengan SvelteKit/Tailwind.
- Mobile memakai local persistence (Drift/SQLite) dan Riverpod.
- Mobile login menggunakan URL server dan menampilkan data yang dibuat melalui web.
- Setup admin pertama dilakukan melalui web.
- Admin dapat mengelola user/system settings.
- OAuth/OIDC tersedia; API key memiliki permission scope.
- Remote access perlu VPN/Tailscale/WireGuard atau HTTPS reverse proxy; port HTTP tidak sebaiknya diekspos langsung ke internet.

### Dipinjam untuk MalamIn

- Client-server yang jelas.
- Satu kontrak OpenAPI untuk Web/Mobile.
- Flutter sebagai client harian.
- Web sebagai tempat setup/admin/planning lengkap.
- Connection/sync/offline state yang terlihat.
- Secure credential storage dan session/device management.
- Review sebelum destructive action.

### Tidak dipinjam

- PostgreSQL + Redis + microservices.
- Docker-heavy deployment sebagai kebutuhan wajib.
- Multi-user administration kompleks.
- Machine-learning service.
- Semua fitur backup/media Immich.

### Implikasi untuk MalamIn

- Flutter menambah kebutuhan auth/session/pairing.
- Profil-only tanpa login tidak cukup untuk mobile connection.
- Local-first tidak berarti setiap client menyimpan database otoritatif sendiri.
- Public cloud sync tetap di luar scope, tetapi koneksi client ke server lokal diperlukan.
- Backend/domain tetap satu-satunya scheduler.

## 4. Bun runtime dan SQLite

Sumber resmi:

- Bun installation: https://bun.com/docs/installation
- Bun 1.4: https://bun.com/blog/bun-v1.4
- SQLite: https://bun.com/docs/runtime/sqlite
- MCP TypeScript SDK: https://github.com/modelcontextprotocol/typescript-sdk
- Fastify inject compatibility: https://bun.com/blog/bun-v1.4

Temuan:

- Bun 1.4 mendukung Windows, TypeScript langsung, workspace, watch mode, test runner, dan bundler.
- `node:http` dan `node:stream` mencapai sekitar 97% test suite Node; Fastify `inject()` secara eksplisit dinyatakan bekerja.
- MCP TypeScript SDK v2 secara resmi mendukung Node.js, Bun, dan Deno, termasuk stdio.
- `bun:sqlite` menyediakan transaksi, prepared statement, WAL, rollback, dan dukungan `bigint`.
- `better-sqlite3` memiliki issue kompatibilitas native module/ABI di Bun, sehingga tidak dipilih.
- `@earendil-works/pi-ai@1.6.1` dan `@earendil-works/pi-agent-core@1.6.1` mendeklarasikan engine Node, namun telah diverifikasi berjalan di Bun 1.4.4 pada Windows (`builtinModels()` memuat 43 provider / 1696 chat model, serta `fauxProvider()` + `Agent` tool loop dengan `beforeToolCall` berjalan normal); tetap wajib diuji ulang setiap kali versi paket dinaikkan.

Pengujian lokal yang sudah dijalankan pada Windows dengan Bun 1.4.4:

- `bun:sqlite` berhasil membuat tabel, insert, dan query.
- `node:child_process` berhasil men-spawn child Bun dan Node dengan stdio.
- Bun dan Node 22.23.2 tersedia di mesin pengembangan.

Keputusan:

- Gunakan Bun sebagai runtime utama JS/TS.
- Gunakan `bun:sqlite` sebagai driver SQLite final.
- Jalankan tool JS/TS dengan `bun --bun run ...`.
- Wajibkan smoke test Fastify, Pi, MCP stdio, dan OpenAPI codegen sebelum implementasi fitur terkait.

## 5. Pi agent toolkit

Sumber:

- https://github.com/earendil-works/pi
- Paket `@earendil-works/pi-ai` dan `@earendil-works/pi-agent-core` (verifikasi versi/resmi sebelum instalasi).

Temuan:

- Pi adalah toolkit agent minimal.
- Pi bukan sandbox atau permission system.
- Semua panggilan model wajib membawa identitas client MalamIn dan `sessionId`; wrapper OpenCode di pi-ai menambahkan `x-opencode-session` hanya ketika opsi tersebut diberikan.
- Hook seperti `beforeToolCall` bukan pengganti otorisasi aplikasi.
- Full `pi-coding-agent` membawa kemampuan coding yang tidak relevan untuk planner.

Keputusan:

- Gunakan `pi-ai` + `pi-agent-core`.
- MalamIn mengimplementasikan allowlist, schema validation, approval, limits, cancel, audit, dan redaction.
- Planner deterministik tidak memakai Pi.

## 6. Memori bergaya Hermes

Temuan:

- Raw conversation history bukan preference memory yang baik.
- Memori durable perlu curated, bounded, dan dapat diaudit.

Keputusan:

- Preference menyimpan source, confidence, update time, approval status.
- User dapat view/edit/delete.
- Usulan tidak otomatis durable.
- Jangan menyimpan credential, password, atau dokumen sensitif.
- Batas jumlah, eviction, dan retention masih terbuka.

## 7. MCP

Sumber:

- Model Context Protocol: https://modelcontextprotocol.io/
- TypeScript SDK: https://github.com/modelcontextprotocol/typescript-sdk

Temuan:

- MCP berguna untuk tools/resources/prompt interoperability.
- Tidak semua internal operation perlu melalui MCP.
- Transport awal yang paling sederhana untuk showcase adalah stdio lokal.

Keputusan:

- Internal tools native function calling.
- MCP adapter terpisah.
- Remote HTTP ditunda.
- External agent dapat memakai deterministic tools tanpa BYOK MalamIn.
- Write memerlukan approval lokal dan token berumur pendek.
- NL parsing/decomposition tidak diekspos default.

## 8. Cloud BYOK

Keputusan:

- Cloud inference realistis untuk showcase.
- Local LLM bukan fokus.
- Key dimasukkan di UI, disimpan backend, tidak dikirim kembali.
- Minimum context dikirim.
- Provider tujuan ditampilkan.
- Manual/deterministic mode tetap bekerja tanpa provider.
- Credential store memakai file terenkripsi AES-256-GCM dengan data key dibungkus Windows DPAPI per-user atau `MALAMIN_MASTER_KEY` di Linux/container; katalog model diambil dari pi-ai dan default provider kosong.

## 9. Calendar, Notion, browser, LMS

### Calendar

- OAuth read-only dan calendar selection terlebih dahulu.
- Event dinormalisasi menjadi commitment.
- Write hanya setelah preview/approval.

### Notion

- Official hosted MCP `mcp.notion.com/mcp` atau official API.
- OAuth Code + PKCE.
- Page/database dipilih eksplisit.
- Output masuk sebagai draft.
- Tidak ada two-way sync MVP.

### Browser/LMS

- Official API lebih dulu.
- Read-only Playwright MCP sebagai fallback.
- Manual paste selalu tersedia.
- Domain allowlist, user login, visible activity/takeover, audit.
- Password tidak masuk memori.
- Tidak ada form/submit/settings mutation.
- Output untrusted.
- Canvas/Moodle site-specific; tidak ada universal scraper.

## 10. ADR

### ADR-001 — Pi toolkit, bukan coding agent

**Status:** disetujui.

**Alasan:** MalamIn membutuhkan agent loop dan provider abstraction, bukan coding tools.

**Konsekuensi:** MalamIn membangun permission/approval sendiri.

### ADR-002 — Deterministic planner

**Status:** disetujui.

**Alasan:** jadwal harus konsisten, dapat diuji, dan tidak boleh diarang LLM.

**Konsekuensi:** AI hanya menghasilkan draft/proposal/explanation.

### ADR-003 — Native internal tools + MCP adapter

**Status:** disetujui.

**Alasan:** internal calls lebih sederhana; MCP untuk interoperability.

**Konsekuensi:** kontrak domain harus stabil sebelum MCP dipisah.

### ADR-004 — Cloud BYOK, local LLM bukan fokus

**Status:** disetujui.

**Alasan:** realistis untuk showcase dan menjaga hardware sederhana.

**Konsekuensi:** credential store dan provider failure wajib ditangani.

### ADR-005 — Read-only LMS fallback

**Status:** disetujui.

**Alasan:** LMS heterogen dan berisiko.

**Konsekuensi:** tidak ada janji universal integration; manual import tetap wajib.

### ADR-006 — Local showcase, bukan SaaS

**Status:** disetujui.

**Alasan:** target kompetisi lokal, bukan paid multi-tenant product.

**Konsekuensi:** single local account cukup; mobile auth tetap diperlukan; public remote access dan multi-user lanjutan ditunda.

### ADR-007 — Bounded curated memory

**Status:** disetujui.

**Alasan:** privasi dan kontrol user.

**Konsekuensi:** raw transcript tidak menjadi durable memory.

### ADR-008 — Universal activity planner

**Status:** disetujui.

**Alasan:** domain tasking berlaku luas; mahasiswa adalah showcase yang kuat.

**Konsekuensi:** terminologi produk digeneralisasi; `Area` lama menjadi `Tag` di UI/API publik (tabel `areas` tetap legacy internal).

### ADR-009 — Hari Ini, Kalender, Tugas sebagai tiga kanvas

**Status:** disetujui.

**Alasan:** user butuh fokus harian, konteks waktu, dan backlog dalam satu model.

**Konsekuensi:** ketiganya wajib konsisten dan memakai API/domain yang sama.

### ADR-010 — Backward planning dan approved-plan reminders

**Status:** disetujui.

**Alasan:** deadline besar perlu langkah persiapan, bukan reminder sesaat.

**Konsekuensi:** preparation proposal editable; scheduler deterministik; reminder tidak mengubah plan.

### ADR-011 — Web + Flutter dengan REST/OpenAPI bersama

**Status:** disetujui.

**Alasan:** user menginginkan Web dan Mobile dengan pola client-server seperti Immich.

**Konsekuensi:** `apps/mobile`, auth/session/pairing, connection/sync states, dan client contract masuk scope. Flutter bukan scheduler kedua.

### ADR-012 — Bun sebagai runtime JS/TS dan `bun:sqlite` sebagai persistence

**Status:** disetujui oleh user pada 25 November 2026.

**Alasan:** Bun menyatukan runtime TypeScript, package manager, workspace, testing, bundling, dan SQLite bawaan. MCP SDK v2 mendukung Bun, Fastify telah menunjukkan kompatibilitas, dan `bun:sqlite` menghindari risiko native module `better-sqlite3`.

**Konsekuensi:** backend dan tool JS/TS memakai Bun; SQLite memakai `bun:sqlite`; script wajib memaksa Bun; kompatibilitas `pi-ai@1.6.1` dan `pi-agent-core@1.6.1` pada Bun 1.4.4 sudah diverifikasi dan harus diuji ulang setiap upgrade versi.

### ADR-013 — AI-led schedule authorship with reject-only validation

**Status:** disetujui oleh user pada 27 November 2026. Menggantikan ADR-002 dan konsekuensi scheduler ADR-010 untuk mode AI.

**Alasan:** showcase produk perlu memperlihatkan kemampuan model modern memahami konteks, menyusun urutan, memilih slot, dan menjelaskan trade-off. Model menerima konteks planning terstruktur dan menjadi penulis jadwal saat provider BYOK tersedia.

**Konsekuensi:** model mengusulkan sesi, alasan, asumsi, konflik, dan alternatif; kode hanya memvalidasi invariant dan menolak kandidat invalid dengan alasan terstruktur untuk replan terbatas. Approval, context version, hash, audit, apply atomik, dan Undo tetap dipegang domain. Non-determinisme diterima untuk showcase, sehingga live provider diuji terpisah. Planner deterministik tetap tersedia sebagai fallback/manual agar fungsi inti bekerja tanpa AI.

## 11. Alternatif yang ditolak

- Full Pi coding agent.
- AI-only scheduler.
- Local LLM sebagai fokus.
- Universal LMS scraper.
- MCP untuk semua internal tools.
- Multiple agent SDKs.
- Complex multi-agent.
- Autonomous task execution.
- SaaS/billing/public cloud sync.
- Chrome DevTools MCP sebagai general browser agent.
- Multi-user administration kompleks untuk MVP.
- Planner logic terduplikasi di Flutter.
- Profil-only tanpa auth untuk mobile.
- Node.js sebagai runtime utama setelah Bun dikunci.
- `better-sqlite3` pada backend Bun.

## 12. Caveat dan riset lanjutan

Riset dan implementasi lanjutan:

1. Verifikasi ulang versi resmi paket Pi dan dependency pada setiap upgrade.
2. Ulangi smoke test `pi-ai` dan `pi-agent-core` pada Bun dengan versi yang dipin; versi 1.6.1 sudah diverifikasi pada Bun 1.4.4.
3. Fastify dan `bun:sqlite` sudah berjalan pada alur Windows; smoke test MCP stdio dan jalur failure startup tetap diperlukan.
4. OpenAPI TypeScript Web sudah memakai `openapi-typescript`; tooling Dart/Mobile masih terbuka.
5. Pilih Flutter state/cache/secure storage setelah spike.
6. Uji pairing QR end-to-end dari client Mobile; desain one-time challenge + PIN fallback sudah dikunci dan endpoint server sudah ada. Offline model produk sudah dikunci sebagai mobile online-first, dengan cache read-only opsional pasca-MVP tanpa write queue.
7. Credential store DPAPI/`MALAMIN_MASTER_KEY` sudah diimplementasikan; uji rotasi dan platform tambahan tetap diperlukan.
8. Uji live Calendar/Notion/LMS/provider AI sebelum mengklaim berhasil.
9. Tetapkan numeric agent limits, memory limits, dan retention.
10. Tentukan packaging aplikasi untuk juri.

Jangan menjadikan hasil mock atau dokumentasi sebagai bukti live integration.
