# Streaming Mobile — SSE

Status: server sudah mendukung SSE. Mobile belum diimplementasikan.

## 1. Keputusan transport

Gunakan **SSE**, bukan WebSocket, untuk M6.

Alasannya:

- Stream hanya satu arah: server → client.
- Aksi user tetap lewat POST biasa.
- Server sudah mengirim SSE untuk capture dan Asisten.
- WebSocket menambah auth, reconnect, dan lifecycle baru tanpa manfaat untuk MVP.
- Push notification nanti memakai FCM/APNs, bukan WebSocket.

WebSocket baru dipertimbangkan jika ada kebutuhan live sync multi-perangkat yang benar-benar dua arah.

## 2. Endpoint

| Endpoint | Stream | Catatan |
|---|---|---|
| `POST /v1/agent/capture-sessions?stream=true` | `activity`, `step`, `text`, `thinking`, `ask_user`, `proposal_preview`, `receipt`, `final`, `error` | Capture natural language |
| `POST /v1/assistant/sessions/{sessionId}/messages?stream=true` | `activity`, `step`, `text`, `thinking`, `ask_user`, `proposal_preview`, `receipt`, `final`, `error` | Pesan Asisten |

Kirim:

```http
Accept: text/event-stream
Authorization: Bearer <token>
Idempotency-Key: <key>
Content-Type: application/json
```

Tanpa `?stream=true`, response adalah JSON biasa.

## 3. Event

| Event | Data | Perilaku client |
|---|---|---|
| `activity` | `{ stage, label }` | Tampilkan status proses |
| `step` | `{ tool, label, status: "start" \| "end" }` | Timeline langkah; jangan tampilkan argumen tool |
| `text` | `{ delta, reset?: boolean }` | Append; jika `reset` clear buffer dulu |
| `thinking` | `{ delta }` | Hanya in-memory; jangan simpan/log |
| `final` | Response akhir | Ganti state proses dengan hasil final |
| `error` | Pesan aman + request ID | Hentikan proses; tampilkan retry |

Aturan:

- `thinking` hanya UI sementara; batas server 24.000 karakter. Jangan pernah menyimpan ke database, file, analytics, atau crash report.
- `text` dapat datang berkali-kali. Jangan render ulang seluruh Markdown di setiap delta jika mahal; buffer lalu throttle.
- `final` adalah sumber kebenaran state setelah stream.
- `error` tidak sama dengan `final`; jangan menampilkan pesan sukses.

## 4. Flutter implementation

Standard `EventSource` tidak bisa melakukan POST. Gunakan Dio:

```dart
final response = await dio.post<ResponseBody>(
  '/v1/assistant/sessions/$sessionId/messages',
  queryParameters: {'stream': 'true'},
  data: {'content': text, 'timezone': timezone},
  options: Options(
    responseType: ResponseType.stream,
    headers: {
      'Accept': 'text/event-stream',
      'Idempotency-Key': idempotencyKey,
    },
  ),
);
```

Lalu parse byte stream:

- decode UTF-8;
- split frame pada baris kosong (`\n\n`); dukung `\r\n`;
- ambil `event:` dan satu atau lebih `data:`;
- abaikan baris komentar `:` (heartbeat);
- jangan memakai JSON parser per byte;
- batasi buffer agar event rusak tidak menghabiskan memori.

## 5. Cancel dan disconnect

- Sediakan tombol **Berhenti**; batalkan `CancelToken`/subscription.
- Server membatalkan agent saat socket ditutup. Jangan menganggap pekerjaan selesai.
- Saat disconnect:
  - capture: tampilkan “Koneksi terputus, coba lagi”; retry dengan `Idempotency-Key` yang sama.
  - Asisten: gunakan `retry_of_message_id` untuk mengulang balasan terakhir, atau kirim ulang pesan dengan key baru bila state memungkinkan.
- Jangan retry otomatis berkali-kali; maksimal satu retry manual dengan konfirmasi.
- Jangan menampilkan token/PIN/request body di log error.

## 6. Heartbeat dan timeout

Server saat ini mengirim `Connection: keep-alive` tetapi belum mengirim heartbeat eksplisit.

Sebelum production Mobile, tambahkan:

- server mengirim komentar `: ping` setiap 15–30 detik saat stream idle;
- client menganggap stream mati jika tidak ada byte selama 60–90 detik;
- reverse proxy tidak boleh buffer SSE (`flush_interval -1` di Caddy);
- timeout HTTP client lebih panjang dari durasi agent (agent capture 90 detik).

## 7. OpenAPI

OpenAPI mendokumentasikan response JSON, bukan rangkaian event SSE. Jangan memaksakan event ke schema OpenAPI. Dokumen ini dan test server adalah kontrak event.

## 8. Test minimum

- Event `text` bertahap dengan `reset`.
- `thinking` tidak pernah masuk database/audit.
- `final` setelah stream selesai.
- `error` aman tanpa secret.
- Cancel di tengah stream tidak menyimpan hasil palsu.
- Disconnect tidak dianggap sukses.
- Retry memakai idempotency/retry semantics yang benar.
- SSE melewati reverse proxy tanpa buffering.
