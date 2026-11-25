# MalamIn

> Rencana yang tidak hancur ketika harimu berantakan.

Repository ini berisi **dokumentasi produk, desain, kontrak, dan implementasi M1** untuk backend Bun/Fastify serta Web React/PWA. M1 sudah diverifikasi lokal; Mobile dan fase M2+ belum dimulai.

MalamIn adalah **adaptive activity planner** open-source dan local-first. Produk ini dapat digunakan untuk kegiatan sehari-hari, dengan mahasiswa sebagai use case utama showcase.

MalamIn membantu user:

- menulis kegiatan dan deadline dalam bahasa alami;
- mengubahnya menjadi draft yang bisa diedit;
- mengusulkan langkah persiapan jauh-jauh hari;
- menghitung jadwal berdasarkan waktu, komitmen, energi, dan prioritas;
- menjawab “hari ini ngapain?” melalui Dashboard Hari Ini;
- menyesuaikan rencana setelah gangguan dengan approval user.

MalamIn merencanakan; aplikasi ini tidak menulis, mengerjakan, mengumpulkan, atau mengirim pekerjaan user.

## Mulai membaca

1. [`docs/README.md`](docs/README.md) — indeks dan keputusan produk terkini.
2. [`docs/PRD.md`](docs/PRD.md) — masalah, target user, scope, dan acceptance criteria.
3. [`docs/APP_FLOW.md`](docs/APP_FLOW.md) — first-run, tiga kanvas utama, backward planning, mobile, state, dan fallback.
4. [`docs/PRODUCT_DESIGN.md`](docs/PRODUCT_DESIGN.md) — detail interaksi, copy, visual direction, dan accessibility.
5. [`docs/TECHNICAL_REQUIREMENTS.md`](docs/TECHNICAL_REQUIREMENTS.md) — batas arsitektur dan keamanan.
6. [`docs/CORE_CONTRACTS.md`](docs/CORE_CONTRACTS.md) — kontrak domain, API, planner, approval, reminder, mobile, dan agent.
7. [`docs/OPERATIONS.md`](docs/OPERATIONS.md) — deploy lokal, backup/restore, update, dan demo.
8. [`docs/VERIFICATION_PLAN.md`](docs/VERIFICATION_PLAN.md) — matriks verifikasi dan evidence.
9. [`docs/SECURITY_THREAT_MODEL.md`](docs/SECURITY_THREAT_MODEL.md) — ancaman, trust boundary, dan mitigasi keamanan.
10. [`docs/TECH_STACK.md`](docs/TECH_STACK.md) — stack dan batas client/server.
11. [`docs/ROADMAP.md`](docs/ROADMAP.md) — urutan delivery dan cut line.
12. [`docs/RESEARCH.md`](docs/RESEARCH.md) — riset Pi, Immich, MCP, integrasi, dan LMS.

Untuk agent yang akan membuat UI, baca [`docs/UI_AGENT_GUIDE.md`](docs/UI_AGENT_GUIDE.md).

[`docs/PRODUCT_PLAN_PROPOSAL.md`](docs/PRODUCT_PLAN_PROPOSAL.md) dipertahankan sebagai catatan keputusan arah baru yang sudah disetujui. [`MalamIn.md`](MalamIn.md) adalah konsep historis; dokumentasi di `docs/` lebih baru dan menjadi acuan utama.

## Instruksi untuk agent

[`AGENTS.md`](AGENTS.md) berisi aturan kerja yang wajib dibaca. Fase aktif adalah M1; jangan menambah Mobile, planner M2, AI, MCP, atau integrasi sebelum exit criteria M1 lulus.

## Development M1

```sh
bun install
bun --bun run dev:server
bun --bun run dev:web
bun --bun run check
```

`bun --bun run generate:api` menghasilkan `apps/server/openapi.json` dan tipe client Web dari kontrak server.

- API default: `http://127.0.0.1:3040`
- Web default: `http://127.0.0.1:5173`

## Status

- Dokumentasi produk dan teknis: aktif diselaraskan ke arah universal activity planner.
- Desain UI: selesai dibangun dan diverifikasi di FigCraft (64 frame Web/Mobile/state); arah visual tenang dan hangat.
- Platform: Web React/PWA dan Mobile Flutter, terhubung ke backend/API bersama.
- Runtime backend/tooling JS-TS: Bun 1.4.x dengan SQLite via `bun:sqlite`.
- Scaffold repository: tersedia dan ter-commit.
- Implementasi aplikasi: M1 backend + Web verified locally; M2 belum dimulai.
- Integrasi, BYOK, MCP, dan LMS: masih berupa rencana.
