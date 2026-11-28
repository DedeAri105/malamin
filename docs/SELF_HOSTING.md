# MalamIn Self-Hosting — Public Single-Tenant

Dokumen ini untuk satu akun, satu server, dan satu domain. Bukan untuk SaaS multi-tenant.

## 1. Arsitektur yang didukung

```text
Internet
  -> Caddy (TLS, static Web, reverse proxy /v1)
       -> Bun/Fastify API 127.0.0.1:3040
            -> SQLite + credential files /var/lib/malamin
```

Aturan:

- API tidak perlu bind `0.0.0.0` saat public; bind `127.0.0.1` dan biarkan Caddy menjadi satu-satunya pintu.
- Web statis dan API harus berada di origin yang sama.
- Jangan menaruh API langsung di internet tanpa TLS.
- Jangan menambahkan CORS `*`.

Untuk Docker Compose, lihat [DOCKER.md](DOCKER.md). Dokumen ini tetap menjadi acuan TLS, env, backup, dan checklist keamanan.

## 2. Prasyarat

- Linux server dengan akses SSH.
- Bun 1.4.x (baseline 1.4.4).
- Caddy 2.x.
- Domain yang A/AAAA record-nya mengarah ke server.
- Port 80/443 terbuka; port API tidak.

## 3. Build

```sh
git clone <repo> /opt/malamin
cd /opt/malamin
bun install --frozen-lockfile
bun --bun run check
bun --bun run build
```

Hasil:

- API: `apps/server/dist/main.js` + `apps/server/dist/migrations`
- Web: `apps/web/dist`

Salin Web ke lokasi Caddy:

```sh
sudo install -d -m 0755 /srv/malamin/web
sudo rsync -a --delete apps/web/dist/ /srv/malamin/web/
```

## 4. Data dan permission

```sh
sudo useradd --system --home /opt/malamin --shell /usr/sbin/nologin malamin
sudo install -d -m 0700 -o malamin -g malamin /var/lib/malamin
sudo install -d -m 0700 -o malamin -g malamin /var/lib/malamin/credentials
```

Database dibuat di `/var/lib/malamin/malamin.sqlite`; kode mencoba `chmod 0600`. Direktori harus tetap `0700`.

## 5. Environment

Gunakan `.env.example` sebagai template. Untuk systemd, simpan di `/etc/malamin/malamin.env` dengan mode `0600`.

| Variabel | Contoh | Wajib |
|---|---|---|
| `HOST` | `127.0.0.1` | ya untuk public |
| `PORT` | `3040` | tidak |
| `MALAMIN_DB_PATH` | `/var/lib/malamin/malamin.sqlite` | ya |
| `MALAMIN_CREDENTIALS_DIR` | `/var/lib/malamin/credentials` | ya |
| `MALAMIN_MASTER_KEY` | hasil `openssl rand -base64 32` | ya untuk BYOK Linux |
| `MALAMIN_PUBLIC_ORIGIN` | `https://malamin.example.com` | ya |
| `MALAMIN_TRUST_PROXY` | default `127.0.0.1,::1`; isi CIDR proxy untuk NPM/Docker | tidak untuk Caddy satu host |
| `MALAMIN_SECURE_COOKIES` | `true` (default jika origin HTTPS) | tidak |
| `MALAMIN_ALLOWED_HOSTS` | `malamin.example.com` | tidak |
| `MALAMIN_ALLOWED_ORIGINS` | `https://malamin.example.com` | tidak |
| `MALAMIN_ENABLE_API_DOCS` | `false` | tidak |

Generate master key:

```sh
openssl rand -base64 32
```

Simpan di secret manager. Jangan commit, jangan taruh di shell history, jangan screenshot.

Konsekuensi kehilangan master key: credential BYOK yang sudah tersimpan tidak bisa dibuka. User harus memasukkan ulang API key.

## 6. First boot yang aman

Jangan biarkan pendaftaran akun pertama terbuka ke internet. Urutan aman:

1. Jalankan API dengan `HOST=127.0.0.1`, Caddy belum meneruskan traffic publik.
2. Buat akun lewat SSH tunnel + `curl` (atau tunnel ke Web lokal), sehingga hanya kamu yang bisa mendaftar.
3. Baru aktifkan Caddy/public traffic.

Contoh SSH tunnel dari komputer lokal:

```sh
ssh -L 3040:127.0.0.1:3040 user@server
```

Di komputer lokal:

```sh
read -rsp 'PIN: ' MALAMIN_PIN; echo
curl -X POST http://127.0.0.1:3040/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d "{\"display_name\":\"Nama\",\"timezone\":\"Asia/Jakarta\",\"pin\":\"$MALAMIN_PIN\"}" \
  -o /dev/null -w '%{http_code}\n'
unset MALAMIN_PIN
```

Setelah akun ada, `POST /v1/auth/register` berikutnya ditolak `409 account_exists`.

Untuk PIN publik, gunakan 12 digit acak, bukan tanggal lahir atau pola.

## 7. Caddy

Gunakan [`deploy/Caddyfile.example`](../deploy/Caddyfile.example). Poin penting:

- TLS otomatis.
- `/v1/*`, `/openapi.json`, `/healthz` diproxy ke `127.0.0.1:3040`.
- Web statis + SPA fallback.
- `flush_interval -1` untuk SSE.
- HSTS hanya setelah HTTPS stabil.
- `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`.

Jika API docs diaktifkan sementara, tambahkan `/docs*` ke matcher `/v1` atau route terpisah, lalu matikan lagi.

## 8. systemd

Gunakan [`deploy/malamin.service.example`](../deploy/malamin.service.example). Sesuaikan user, `WorkingDirectory`, `EnvironmentFile`, dan path `bun`.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now malamin
sudo systemctl status malamin
curl http://127.0.0.1:3040/healthz
```

## 9. Firewall

- Buka hanya 80/443.
- Jangan buka 3040.
- Gunakan firewall host/cloud.
- Batasi SSH.
- Pertimbangkan fail2ban/CrowdSec untuk auth dan pairing.

Rate limit aplikasi berjalan di memori proses dan per IP. Default `MALAMIN_TRUST_PROXY` adalah loopback (`127.0.0.1,::1`), jadi Caddy di host yang sama sudah memakai IP asli. Jika Nginx Proxy Manager/Caddy berjalan di container/network lain, isi IP/CIDR proxy-nya, misalnya `172.18.0.0/16`. Jangan set `true` pada API yang langsung terekspos.

## 10. Backup dan restore

Backup:

- SQLite konsisten (hentikan service atau `sqlite3 .backup`);
- direktori credentials (terenkripsi);
- master key di tempat terpisah;
- versi aplikasi/schema dan checksum;
- Caddy/env config.

Jangan menyimpan master key di arsip backup yang sama dengan credentials.

Restore:

1. Hentikan service.
2. Cadangkan data saat ini.
3. Pulihkan database + credentials.
4. Pastikan owner/mode `0700`/`0600`.
5. Jalankan service, cek `/healthz`, login, dan satu read.
6. Jika master key berbeda, credential BYOK harus dimasukkan ulang.

## 11. Upgrade

```sh
sudo systemctl stop malamin
# backup dulu
git pull
bun install --frozen-lockfile
bun --bun run check
bun --bun run build
sudo rsync -a --delete apps/web/dist/ /srv/malamin/web/
sudo systemctl start malamin
```

Migration berjalan saat startup dan harus selesai sebelum menerima traffic. Jika migration gagal, service tidak boleh dianggap sehat.

## 12. Checklist keamanan sebelum public

- [ ] API bind `127.0.0.1`, bukan `0.0.0.0`.
- [ ] Caddy TLS aktif; HTTP redirect ke HTTPS.
- [ ] `MALAMIN_PUBLIC_ORIGIN` persis origin Web.
- [ ] `MALAMIN_SECURE_COOKIES=true` dan cookie `Secure` terlihat di browser.
- [ ] `MALAMIN_TRUST_PROXY` default loopback, atau CIDR proxy NPM/Docker; bukan `true`.
- [ ] Akun pertama dibuat sebelum public.
- [ ] PIN 12 digit acak.
- [ ] `MALAMIN_ENABLE_API_DOCS=false`.
- [ ] `MALAMIN_MASTER_KEY` ada dan disimpan di secret manager.
- [ ] Data dir `0700`, DB `0600`.
- [ ] Port 3040 tidak terbuka.
- [ ] Backup + restore diuji.
- [ ] Log tidak berisi token/PIN/API key.
- [ ] SSE melewati Caddy tanpa buffering.
- [ ] `openapi.json`/`docs` sesuai kebijakan eksposur.

## 13. Batas yang belum selesai

- Belum ada multi-tenant, 2FA, atau account recovery.
- Belum ada CSP; uji sebelum menambahkan.
- Belum ada rate limit terdistribusi; satu proses Bun.
- Belum ada pairing QR endpoint; spesifikasi ada di [`docs/mobile/PAIRING_AND_SESSION.md`](mobile/PAIRING_AND_SESSION.md).
- Docker image sudah disiapkan di [DOCKER.md](DOCKER.md), tetapi belum dibangun/dipublikasikan dari sesi ini.
- Lisensi open-source belum dipilih; jangan mengklaim lisensi sebelum file `LICENSE` ditambahkan.
