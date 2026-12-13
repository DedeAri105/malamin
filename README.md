# MalamIn

> Rencana yang tidak hancur ketika harimu berantakan.

Repository ini berisi **dokumentasi produk, desain, kontrak, dan implementasi M1–M5** untuk backend Bun/Fastify serta Web React/PWA. M1–M5 sudah diverifikasi lokal; fase berikutnya adalah M6 Mobile/Flutter.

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
13. [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) — deploy public single-tenant dengan Caddy, TLS, dan systemd.
14. [`docs/DOCKER.md`](docs/DOCKER.md) — image API+Web, Docker Compose, volume data, dan publish GHCR.
15. [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md) — hasil review keamanan public deployment.
16. [`docs/mobile/README.md`](docs/mobile/README.md) — handoff M6 Mobile Flutter.

Peta arsitektur sistem ada di [`SYSTEM_MAP.md`](SYSTEM_MAP.md); aturan dan baseline test ada di [`TESTING_GUIDELINES.md`](TESTING_GUIDELINES.md).

Untuk agent yang akan membuat UI, baca [`docs/UI_AGENT_GUIDE.md`](docs/UI_AGENT_GUIDE.md).

[`docs/PRODUCT_PLAN_PROPOSAL.md`](docs/PRODUCT_PLAN_PROPOSAL.md) dipertahankan sebagai catatan keputusan arah baru yang sudah disetujui. [`MalamIn.md`](MalamIn.md) adalah konsep historis; dokumentasi di `docs/` lebih baru dan menjadi acuan utama.

## Instruksi untuk agent

[`AGENTS.md`](AGENTS.md) berisi aturan kerja yang wajib dibaca. M5 sudah delivered lokal; fase aktif berikutnya adalah M6 Mobile/Flutter setelah review user. Jangan menambah MCP atau integrasi live sebelum exit criteria fase aktif terpenuhi.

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

## Self-hosting

MalamIn mendukung **satu akun, satu domain, satu server**. Untuk public deployment:

```text
Internet -> Caddy (TLS + static Web) -> Bun API 127.0.0.1:3040 -> SQLite
```

Ikuti [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md). Jangan mengekspos port API langsung. BYOK di Linux/container memerlukan `MALAMIN_MASTER_KEY`; detail keamanan ada di [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md).

Untuk Docker, gunakan `Dockerfile` + `docker-compose.yml` dan ikuti [`docs/DOCKER.md`](docs/DOCKER.md). Image berisi API dan Web PWA; data disimpan di volume `/data`.

Multi-tenant/SaaS tetap di luar scope.

## Status

- Dokumentasi produk dan teknis: aktif diselaraskan ke arah universal activity planner.
- Desain UI: selesai dibangun dan diverifikasi di FigCraft (64 frame Web/Mobile/state); arah visual tenang dan hangat.
- Platform: Web React/PWA dan Mobile Flutter, terhubung ke backend/API bersama.
- Runtime backend/tooling JS-TS: Bun 1.4.x dengan SQLite via `bun:sqlite`.
- Scaffold repository: tersedia dan ter-commit.
- Implementasi aplikasi: M1–M5 backend + Web delivered (Unified Agent Harness v2.0 strict BYOK, validator reject-only, Daily Lifecycle). Baseline test terkini ada di [`TESTING_GUIDELINES.md`](TESTING_GUIDELINES.md); typecheck/build lulus.
- M5 Daily Lifecycle (focus, outcome, replan, reminder UX, riwayat revisi minimal) sudah delivered dan diverifikasi lokal; Mobile/Flutter tetap M6.
- Public single-tenant hardening dan runbook self-host tersedia; QR pairing endpoint sudah ada (uji end-to-end Mobile, uji TLS nyata, dan lisensi open-source masih pending).
- BYOK dan agent Pi sudah terimplementasi; integrasi live, MCP, LMS, serta provider live masih belum diuji.
