# MalamIn

> Rencana yang tidak hancur ketika harimu berantakan.

Repository ini berisi **dokumentasi produk, desain, kontrak, dan implementasi M1–M4.5** untuk backend Bun/Fastify serta Web React/PWA. M1–M4.5 sudah diverifikasi lokal; fase berikutnya adalah M5, sedangkan Mobile/Flutter tetap M6.

MalamIn adalah **adaptive activity planner** open-source dan local-first. Produk ini dapat digunakan untuk kegiatan sehari-hari, dengan mahasiswa sebagai use case utama showcase.

MalamIn membantu user:

- menulis kegiatan dan deadline dalam bahasa alami;
- mengubahnya menjadi draft yang bisa diedit;
- mengusulkan langkah persiapan jauh-jauh hari;
- menghitung jadwal berdasarkan waktu, komitmen, tenggat, dan prioritas;
- menjawab “hari ini ngapain?” melalui Dashboard Hari Ini;
- menyesuaikan rencana setelah gangguan dengan approval untuk perubahan berisiko dan Undo untuk aksi aman.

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

[`AGENTS.md`](AGENTS.md) berisi aturan kerja yang wajib dibaca. Fase aktif berikutnya adalah M5 setelah review user; jangan menambah Mobile/Flutter, MCP, atau integrasi live sebelum exit criteria fase aktif terpenuhi.

## Development

```sh
bun install
bun --bun run dev:server
bun --bun run dev:web
bun --bun run check
```

`bun --bun run generate:api` menghasilkan `apps/server/openapi.json` dan tipe client Web dari kontrak server.

- API default: bind `0.0.0.0:3040`, buka melalui `http://<IP-host>:3040`
- Web default: bind `0.0.0.0:5173`, buka melalui `http://<IP-host>:5173`

## Status

- Dokumentasi produk dan teknis: aktif diselaraskan ke arah universal activity planner.
- Desain UI: selesai dibangun dan diverifikasi di FigCraft (64 frame Web/Mobile/state); arah visual tenang dan hangat.
- Platform: Web React/PWA dan Mobile Flutter, terhubung ke backend/API bersama.
- Runtime backend/tooling JS-TS: Bun 1.4.x dengan SQLite via `bun:sqlite`.
- Scaffold repository: tersedia dan ter-commit.
- Implementasi aplikasi: M1–M4.5 backend + Web delivered, termasuk AI-led Planning Plan dengan validator reject-only dan fallback deterministik; 359 test, typecheck/build, dan 22/22 Playwright desktop + mobile lulus.
- M5 (focus, outcome, replan, reminder UX) menunggu review user; Mobile/Flutter tetap M6.
- BYOK dan agent Pi sudah terimplementasi; integrasi live, MCP, LMS, serta provider live masih belum diuji.
