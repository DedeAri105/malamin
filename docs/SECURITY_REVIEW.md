# Security Review — Public Single-Tenant

- **Tanggal:** 29 November 2026
- **Cakupan:** API Bun/Fastify, auth/session, BYOK, host/origin, cookie, reverse proxy, SQLite, Web, Mobile planning.
- **Beban yang diasumsikan:** satu akun, satu domain, satu proses Bun, traffic internet kecil.
- **Bukan cakupan:** multi-tenant, SaaS billing, OAuth Calendar/Notion/LMS live, MCP remote, iOS.

## 1. Ringkasan

Public single-tenant **bisa** dijalankan di balik TLS reverse proxy setelah checklist [`SELF_HOSTING.md`](SELF_HOSTING.md). Ini belum aman untuk multi-user/SaaS.

Perubahan yang sudah diterapkan dalam review ini:

- allowlist Host/Origin dapat dikonfigurasi untuk domain public;
- cookie session `Secure` dapat diaktifkan;
- `trustProxy` dapat dibatasi ke IP reverse proxy;
- security header dasar ditambahkan;
- Swagger UI hanya aktif lewat flag dev;
- BYOK di Linux/self-host memakai `MALAMIN_MASTER_KEY`, bukan DPAPI Windows;
- database dan direktori credential dibatasi permission-nya.

## 2. Temuan yang sudah diperbaiki

| ID | Temuan | Dampak | Perbaikan |
|---|---|---|---|
| SEC-P1 | Host/Origin hanya menerima loopback/IP interface | Domain public selalu `400` | `MALAMIN_PUBLIC_ORIGIN`, `MALAMIN_ALLOWED_HOSTS`, `MALAMIN_ALLOWED_ORIGINS`; origin exact |
| SEC-P2 | Cookie session tidak pernah `Secure` | Cookie bisa terkirim di HTTP | `MALAMIN_SECURE_COOKIES`; default true untuk origin HTTPS |
| SEC-P3 | Rate limit memakai IP proxy | Semua user dianggap satu IP | Default trust proxy loopback; CIDR eksplisit untuk NPM/Docker |
| SEC-P4 | BYOK Linux gagal karena DPAPI Windows-only | AI BYOK tidak bisa dipakai di VPS Linux | `MALAMIN_MASTER_KEY` + AES-256-GCM protector portabel |
| SEC-P5 | Tidak ada security header dasar | MIME sniffing/frame/referrer | `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Cross-Origin-Resource-Policy` |
| SEC-P6 | Swagger UI tidak ada kontrol | Dokumentasi API bisa terekspos | Dev-only `MALAMIN_ENABLE_API_DOCS`; matcher Caddy tidak membuka `/docs` default |
| SEC-P7 | File database/credential permission longgar | Proses lokal lain bisa membaca | DB `chmod 0600`; credential dir `0700`; file `0600` |

Verifikasi: `runtime-config.test.ts`, `auth.test.ts`, `http-kernel.test.ts`, `ai/credential-store.test.ts`.

## 3. Blocker sebelum public

1. **TLS wajib.** Jangan ekspos API HTTP. Gunakan Caddy/Nginx dengan certificate valid. Cookie `Secure` dan HSTS hanya bermakna dengan HTTPS.
2. **Akun pertama harus dibuat sebelum public.** Jika server terbuka dalam keadaan kosong, orang lain bisa mendaftar lebih dulu. Ikuti urutan SSH tunnel di `SELF_HOSTING.md`.
3. **PIN publik harus kuat.** Gunakan 12 digit acak. Rate limit aplikasi 10 percobaan/15 menit per route+IP; ini tidak menghentikan serangan terdistribusi. Tambahkan firewall/fail2ban/CrowdSec dan pantau `401`/`429`.
4. **Jangan set `MALAMIN_TRUST_PROXY=true`.** Default sudah loopback; untuk NPM/Docker isi CIDR proxy. API harus bind `127.0.0.1`.
5. **Jangan aktifkan `/docs` permanen.** Nyalakan sementara, matikan lagi.
6. **Master key BYOK harus disimpan terpisah dari backup credentials.** Kehilangan key membuat credential tidak terbaca; kebocoran key + file credential membuka API key.
7. **Pairing QR Mobile belum diuji end-to-end.** Endpoint server (`/v1/auth/pairing-tokens`, `/v1/auth/pair`) sudah ada, tetapi client Mobile belum dibuat; jangan mengklaim pairing seamless sudah siap. Spesifikasi ada di `docs/mobile/PAIRING_AND_SESSION.md`.
8. **Generator Dart belum diuji.** `operationId` stabil sudah tersedia, tetapi kompatibilitas OpenAPI 3.1 harus di-spike sebelum codegen.
9. **Lisensi open-source belum dipilih.** Tambahkan `LICENSE` sebelum mengklaim open source.

## 4. Residual risk

| Risiko | Status | Catatan |
|---|---|---|
| Single account, tanpa 2FA | Diterima untuk MVP | PIN + rate limit + TLS; bukan untuk data sangat sensitif |
| Session 30 hari, tanpa refresh token | Diterima | Revoke per device; `401` memaksa pairing/login |
| Rate limit in-memory | Diterima untuk satu proses | Reset saat restart; tidak cocok horizontal scaling |
| SQLite single-writer | Diterima | Satu proses Bun; backup saat write berhenti |
| Tidak ada CSP | Terbuka | Perlu uji React/inline style sebelum menambahkan |
| Tidak ada CSRF token | Residual | `SameSite=Strict` + Origin exact + cookie HttpOnly |
| Log aplikasi default mati | Diterima | Jika diaktifkan, pastikan redaction dan rotasi |
| Audit retention belum final | Terbuka | Jangan simpan transcript mentah |
| `/openapi.json` publik | Rendah | Schema bukan secret; bisa digate bila perlu |
| API docs dev-only | Terkontrol | Jangan aktif di production |
| BYOK key di environment | Risiko operator | Gunakan secret manager; batasi akses proses |
| Backup database tidak terenkripsi | Risiko operator | Enkripsi arsip; simpan master key terpisah |
| Reverse proxy buffering SSE | Risiko konfigurasi | Caddy `flush_interval -1`; uji stream |
| Web/API beda origin | Tidak didukung | Samakan origin; jangan CORS `*` |
| Multi-tenant isolation | Tidak ada | Jangan pakai satu database untuk banyak akun |

## 5. Checklist review kode

- Input divalidasi Zod di boundary.
- Semua endpoint terautentikasi kecuali auth/health/openapi/pairing claim.
- Ownership dicek lewat `account_id`; single account bukan alasan menghapus cek.
- Approval terikat draft/hash/context version; apply revalidasi.
- Idempotency dan ETag mencegah double apply/overwrite.
- Secret tidak masuk response, audit, log, export.
- SSE `thinking` transient; tidak disimpan.
- BYOK tidak masuk Web/Mobile.
- Cookie HttpOnly/SameSite/Path; `Secure` untuk HTTPS.
- Host/Origin allowlist aktif; wildcard ditolak.
- Body limit 1 MB; agent punya limit langkah/tool/waktu/biaya.
- Error 500 tidak membocorkan stack trace.

## 6. Verdict

**Siap untuk single-tenant public self-host** setelah TLS, akun pertama diamankan, PIN kuat, dan checklist `SELF_HOSTING.md` dijalankan.

**Belum siap untuk SaaS/multi-tenant** tanpa isolasi akun, rate limit terdistribusi, audit retention, dan model recovery/2FA.
