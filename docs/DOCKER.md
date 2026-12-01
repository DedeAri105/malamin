# MalamIn Docker

Satu image berisi Fastify API dan Web PWA hasil build. Container menulis SQLite dan credential BYOK ke volume `/data`. TLS dan reverse proxy disiapkan terpisah di luar repo ini.

Status: konfigurasi ini disiapkan dan belum dijalankan di mesin developer. Image belum dibangun atau diuji di sini; validasi pertama tetap `docker compose up --build` oleh operator.

## 1. Isi image

| Path | Isi |
|---|---|
| `/app/server/main.js` | API hasil `bun build` |
| `/app/server/migrations` | SQL migration |
| `/app/web` | Web PWA hasil `vite build` |
| `/data` | SQLite, WAL/SHM, dan credentials |

Image berjalan sebagai user non-root `malamin` (UID 10001). Port default `3040`.

## 2. Compose

```sh
cp .env.example .env
# edit MALAMIN_PUBLIC_ORIGIN dan MALAMIN_MASTER_KEY
docker compose up -d --build
```

Compose hanya menjalankan service `malamin`. Port dipublikasikan ke loopback host:

```text
127.0.0.1:3040 -> container:3040
```

Tidak ada Caddy, nginx, atau sertifikat di Compose. Pasang reverse proxy/TLS di setup terpisah, lalu arahkan ke `127.0.0.1:3040` atau ke network container sesuai kebutuhan.

## 3. Sebelum public

Buat akun pertama sebelum reverse proxy menerima traffic:

```sh
docker compose up -d
read -rsp 'PIN: ' MALAMIN_PIN; echo
docker compose exec -e PIN="$MALAMIN_PIN" malamin bun -e '
(async () => {
  const response = await fetch("http://127.0.0.1:3040/v1/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      display_name: "Nama",
      timezone: "Asia/Jakarta",
      pin: process.env.PIN
    })
  });
  console.log(response.status, await response.text());
})();
'
unset MALAMIN_PIN
```

Gunakan PIN 12 digit acak. Registrasi berikutnya ditolak `409 account_exists`.

## 4. Environment

`.env` minimal:

```env
MALAMIN_PUBLIC_ORIGIN=https://malamin.example.com
MALAMIN_MASTER_KEY=<32-byte-base64>
MALAMIN_SECURE_COOKIES=true
MALAMIN_ENABLE_API_DOCS=false
```

### Dokumentasi API (Swagger)

Image runtime menyertakan `swagger-ui-dist` sehingga dokumentasi dapat dinyalakan di container:

```env
MALAMIN_ENABLE_API_DOCS=true
```

Swagger UI tersedia di `/docs` dan dokumen mentah di `/openapi.json`, keduanya pada port yang sama dengan API. Biarkan `false` di produksi publik.

`MALAMIN_MASTER_KEY` wajib untuk BYOK di container:

```sh
openssl rand -base64 32
```

Jangan commit `.env`. Simpan master key terpisah dari backup credentials.

Jika reverse proxy berjalan di host dan masuk melalui Docker bridge, set `MALAMIN_TRUST_PROXY` ke gateway/CIDR proxy, misalnya `172.17.0.0/16`. Jangan set `true` pada API yang langsung terekspos.

## 5. Akses lokal tanpa proxy

Image dapat dijalankan langsung untuk uji lokal:

```sh
docker run --rm \
  -p 127.0.0.1:3040:3040 \
  --env-file .env \
  -v malamin-data:/data \
  ghcr.io/OWNER/malamin:latest
```

Jangan buka `3040` ke internet tanpa TLS. Untuk public, gunakan reverse proxy terpisah dan set `MALAMIN_PUBLIC_ORIGIN` ke origin HTTPS.

## 6. Backup dan restore

Backup volume saat container berhenti:

```sh
docker compose stop malamin
docker run --rm \
  -v malamin_malamin-data:/data:ro \
  -v "$PWD/backups:/backup" \
  alpine tar czf /backup/malamin-data.tgz -C /data .
docker compose start malamin
```

Nama volume mengikuti nama project Compose. Periksa dengan `docker volume ls`. Restore ke volume baru, lalu jalankan container dan cek `/healthz`, login, dan satu read. Master key harus sama agar credential BYOK bisa dibuka.

## 7. Publish image

Workflow [`.github/workflows/docker.yml`](../.github/workflows/docker.yml) membangun dan mendorong image multi-arch ke GHCR saat tag `v*` dibuat:

```sh
git tag v0.1.0
git push origin v0.1.0
```

Image: `ghcr.io/<owner>/<repo>:<version>` dan `:latest`. Platform: `linux/amd64`, `linux/arm64`.

Untuk memakai image hasil publish:

```sh
MALAMIN_IMAGE=ghcr.io/<owner>/<repo>:0.1.0 docker compose up -d
```

Workflow hanya berjalan di GitHub Actions; image belum dibangun atau dipublikasikan dari sesi ini.

## 8. Batas

- Satu akun/single-tenant; bukan SaaS multi-tenant.
- Satu instance API; rate limit masih in-memory.
- SQLite single-writer; jangan jalankan dua container API pada volume yang sama.
- TLS, reverse proxy, dan sertifikat dikelola terpisah dari repo ini.
- Belum ada healthcheck database terpisah; `/healthz` hanya menandakan proses Fastify hidup.
- Backup volume harus dilakukan saat write berhenti atau memakai mekanisme SQLite yang konsisten.
