# MalamIn

> **[HISTORICAL / ARCHIVED]** Konsep awal, bukan dokumentasi terkini. Isi di bawah tidak mengalahkan [docs/README.md](docs/README.md), [SYSTEM_MAP.md](SYSTEM_MAP.md), atau dokumen di `docs/`.

> **Dokumen produk terkini:** [docs/README.md](docs/README.md). File ini dipertahankan sebagai catatan konsep awal.
>
> **Catatan arah produk:** MalamIn telah berkembang dari study planner khusus mahasiswa menjadi **adaptive activity planner universal** dengan mahasiswa sebagai use case showcase. Tiga kanvas utamanya adalah Hari Ini, Kalender, dan Tugas; platformnya direncanakan sebagai Web + Flutter dengan backend/API bersama. Stack terkini memakai **Bun 1.4.x** dan **`bun:sqlite`**; referensi Node di bawah bersifat historis. Isi historis di bawah tidak mengalahkan dokumentasi di `docs/`.

> Rencana yang tidak hancur ketika harimu berantakan.

**Status:** Konsep awal  
**Tujuan:** Menampung ide produk untuk lomba  
**Target pengguna:** Mahasiswa  
**Bentuk awal yang disarankan:** Aplikasi web responsif/PWA, local-first, open source

---

## 1. Ringkasan Ide

MalamIn adalah study planning agent yang membantu mahasiswa mengubah tugas besar menjadi langkah kecil, menyusun rencana berdasarkan waktu dan energi yang tersedia, lalu menyesuaikan rencana ketika keadaan berubah.

MalamIn bukan sekadar to-do list, kalender, timer Pomodoro, atau chatbot motivasi. Inti produknya adalah kemampuan untuk menjawab:

1. Apa yang harus dikerjakan?
2. Berapa lama realistis untuk mengerjakannya?
3. Kalau hari ini tidak sesuai rencana, apa langkah berikutnya?

Nilai utama produk:

- Rekomendasi yang dapat dijelaskan.
- Rencana yang adaptif, bukan kaku.
- Langkah belajar yang kecil dan jelas.
- Data yang tetap menjadi milik pengguna.
- Skills belajar yang dapat dibagikan komunitas.

---

## 2. Masalah yang Ingin Diselesaikan

Banyak mahasiswa mengetahui daftar tugasnya, tetapi kesulitan menentukan langkah pertama ketika waktu terbatas.

Masalah yang sering muncul:

- Tugas besar terasa menakutkan sehingga ditunda.
- Daftar tugas tidak memperhitungkan jam kosong dan energi.
- Satu perubahan kecil membuat seluruh jadwal tidak berlaku.
- Pengguna merasa gagal ketika melewatkan sesi belajar.
- Aplikasi penjadwalan memberikan jadwal, tetapi tidak membantu mengambil keputusan.
- Chatbot AI memberi saran umum yang tidak terhubung dengan kondisi nyata pengguna.

MalamIn tidak bertujuan menghilangkan seluruh kebiasaan menunda. Produk ini berusaha membuat langkah berikutnya menjadi lebih kecil, jelas, dan mungkin dikerjakan.

---

## 3. Posisi Produk

### Pernyataan posisi

Untuk mahasiswa yang memiliki banyak tugas tetapi waktu dan energi terbatas, MalamIn adalah aplikasi perencana belajar yang menyusun langkah kecil dan memperbaiki rencana ketika kehidupan tidak berjalan sesuai jadwal.

### Pembeda utama

| Produk umum | Kekurangan yang sering muncul | Pendekatan MalamIn |
| --- | --- | --- |
| To-do list | Menyimpan tugas, tetapi tidak membantu memulai | Memecah tugas menjadi sesi yang dapat dikerjakan |
| Kalender | Menjadwalkan waktu, tetapi rapuh terhadap perubahan | Menyediakan replan yang cepat dan dapat dijelaskan |
| Timer fokus | Membantu fokus, tetapi tidak memilih prioritas | Memilih tugas dan tujuan sebelum sesi dimulai |
| Chatbot AI | Memberi nasihat umum tanpa state yang jelas | Bekerja berdasarkan tugas, waktu, preferensi, dan progres |
| Penjadwalan otomatis | Terasa seperti perintah yang tidak bisa dibantah | Menjelaskan alasan dan meminta persetujuan |

---

## 4. Filosofi Produk

### 4.1 Open source

Produk harus dapat dibaca, diaudit, dijalankan sendiri, dan dimodifikasi oleh pengguna atau komunitas.

Prinsip yang diusulkan:

- Kode inti terbuka.
- Algoritma prioritas dan penjadwalan dapat diperiksa.
- Skills dapat dibagikan.
- Format data terbuka.
- Tidak ada ketergantungan wajib pada layanan proprietary untuk fungsi inti.
- Usulan lisensi awal: MIT.

### 4.2 Local-first

Data utama disimpan di perangkat pengguna. Sinkronisasi dan layanan cloud bersifat opsional.

Manfaat:

- Dapat digunakan tanpa internet untuk fungsi inti.
- Pengguna dapat mengekspor datanya.
- Risiko kehilangan akun dapat dikurangi.
- Kebutuhan server untuk versi awal menjadi lebih kecil.

Catatan: open source tidak otomatis berarti privat. Jika data dikirim ke server atau model AI, privasi tetap harus dirancang secara eksplisit.

### 4.3 Satu alat, satu pekerjaan inti

MalamIn tidak perlu menjadi pusat seluruh kehidupan mahasiswa.

Fungsi intinya adalah:

> Mengubah tugas dan kondisi hari ini menjadi satu langkah belajar berikutnya.

Fitur yang tidak langsung mendukung fungsi ini tidak masuk ke MVP.

### 4.4 Transparan dan dapat diinterupsi

Setiap usulan harus memiliki alasan. Pengguna harus dapat:

- Menolak usulan.
- Mengubah prioritas.
- Menggeser sesi.
- Membatalkan replan.
- Melihat riwayat perubahan.

### 4.5 AI sebagai komponen, bukan seluruh produk

Model AI boleh digunakan untuk memahami bahasa alami atau menyarankan langkah belajar. Namun logika inti penjadwalan harus tetap deterministik dan dapat diuji.

---

## 5. Inspirasi dari Hermes Agent

Hermes Agent dari Nous Research adalah agent open-source dengan agent loop, tools, memori persisten, skills, dan session storage. Dokumen ini meminjam prinsip arsitekturnya, bukan menyalin seluruh fiturnya.

### Prinsip Hermes yang relevan

| Prinsip Hermes | Penerapan pada MalamIn |
| --- | --- |
| Agent loop | Mengamati state, memilih tindakan, menjalankan tool, memvalidasi, lalu menyimpan hasil |
| Tools | Tool khusus untuk memecah tugas, mengusulkan rencana, menjadwalkan ulang, dan mencatat hasil |
| Persistent memory | Menyimpan preferensi penting pengguna, bukan seluruh percakapan |
| Skills | Menyimpan prosedur untuk jenis tugas seperti makalah, presentasi, atau hafalan |
| Observable execution | Menampilkan alasan dan perubahan rencana |
| Interruptible | Pengguna dapat menghentikan proses kapan saja |
| Provider agnostic | Model AI dapat diganti dan bersifat opsional |
| Loose coupling | AI, sinkronisasi, dan tambahan lain tidak menjadi ketergantungan inti |

### Yang tidak perlu ditiru

MalamIn tidak membutuhkan:

- Akses terminal.
- Akses browser.
- Eksekusi perintah sistem.
- Puluhan platform messaging.
- Autonomous coding.
- Subagent yang bergerak tanpa batas.
- Self-modification tanpa persetujuan.

Semakin kecil domain agent, semakin aman dan mudah dipahami.

---

## 6. Workflow Pengguna

### 6.1 Onboarding singkat

Pengguna menjawab beberapa pertanyaan dasar:

- Mata kuliah atau proyek apa yang sedang berjalan?
- Jam yang tidak dapat digunakan?
- Berapa durasi fokus yang nyaman?
- Apakah lebih suka istirahat pendek atau sesi panjang?
- Kapan energi biasanya menurun?

Contoh profil:

```text
Nama: Raka
Waktu kosong: 19.30-22.00
Sesi nyaman: 25 menit
Energi rendah: setelah pukul 21.30
Tidak tersedia: Selasa malam
```

Preferensi awal dapat diubah kapan saja.

### 6.2 Menambahkan tugas

Input awal menggunakan form terstruktur:

```text
Judul       : Makalah Etika
Mata kuliah : Filsafat Ilmu
Tenggat     : Jumat, 23.59
Estimasi    : 3 jam
Kesulitan   : Sulit
Bobot       : 30%
```

Contoh input AI pada fase lanjutan:

> Tambahkan makalah etika 10 halaman, deadline Jumat, cukup sulit untukku.

Input bahasa alami tidak boleh menjadi satu-satunya cara menggunakan produk.

### 6.3 Menentukan kondisi hari ini

Sistem membaca:

- Daftar tugas.
- Tenggat dan bobot tugas.
- Estimasi waktu.
- Jam kosong.
- Komitmen tetap.
- Progres sebelumnya.
- Preferensi pengguna.

Pengguna juga dapat menginput kondisi sementara:

```text
Hari ini: Selasa
Energi: rendah
Ada kejadian: kelas tambahan sampai 21.00
Waktu tersisa: 60 menit
```

### 6.4 Membuat rencana malam

Sistem melakukan:

1. Mengurutkan tugas berdasarkan urgensi dan dampak.
2. Memecah tugas besar menjadi langkah kecil.
3. Mencocokkan langkah dengan waktu dan energi.
4. Menyisakan buffer agar rencana tidak terlalu rapuh.

Contoh hasil:

```text
RENCANA MALAM INI - 60 MENIT

19.30-19.40   Buka berkas dan pahami rubrik
19.40-20.00   Buat kerangka tiga bagian
20.00-20.05   Istirahat
20.05-20.30   Isi satu bagian argumen

Catatan:
Kuis Statistika diprioritaskan besok karena tenggatnya lebih dekat.
Makalah dimulai dari kerangka karena energi hari ini rendah.
```

Setiap rekomendasi harus menjawab:

> Mengapa tugas ini dipilih sekarang?

### 6.5 Menjalankan sesi fokus

Pengguna melihat satu sesi, bukan seluruh pekerjaan sekaligus.

```text
SESI SEKARANG
Buat kerangka makalah
20 menit

Target selesai:
- Pendahuluan
- Tiga argumen utama
- Bagian penutup
```

Pilihan hasil sesi:

- Mulai.
- Selesai.
- Selesai sebagian.
- Terjebak.
- Lewati.

### 6.6 Melakukan replan

Contoh input:

> Aku kelelahan dan belum mengerjakan apa-apa.

Contoh respons:

```text
Oke, kita sesuaikan.

Sisa waktu: 35 menit
Pilihan terbaik: kerjakan kerangka selama 10 menit.

Alasan:
Kuis besok lebih mendesak, tetapi makalah masih bisa dimulai
dengan langkah kecil tanpa banyak konsentrasi.
```

Jika waktu tidak cukup:

```text
Rencana hari ini tidak muat untuk semuanya.
Kita pertahankan Kuis Statistika, lalu geser Makalah ke besok.
```

Prinsip penting: replan bukan kegagalan pengguna. Replan adalah fungsi inti produk.

### 6.7 Review harian

Contoh ringkasan:

```text
Hari ini:
- Kerangka makalah selesai.
- Bagian argumen selesai sebagian.
- Kuis belum dimulai.

Besok:
Prioritas pertama adalah latihan Kuis Statistika.
```

Sistem dapat mengusulkan perubahan preferensi berdasarkan pola:

```text
Kamu sering menyelesaikan sesi 15 menit, tetapi melewatkan sesi 45 menit.
Mau MalamIn memakai sesi 15-20 menit sebagai default?
```

Perubahan preferensi memerlukan persetujuan pengguna.

---

## 7. Arsitektur Konseptual

### 7.1 Diagram alur

```text
Pengguna
   |
   v
Input tugas dan kondisi hari ini
   |
   v
Context Builder
(tugas + waktu + preferensi + progres)
   |
   v
Planner
(prioritas + pemecahan tugas + penjadwalan)
   |
   v
Validator
(tidak ada benturan, tenggat valid, durasi wajar)
   |
   v
Usulan dan alasan
   |
   v
Persetujuan pengguna
   |
   v
Menyimpan rencana dan memulai sesi
   |
   v
Mencatat hasil
   |
   v
Replan jika diperlukan
```

### 7.2 Agent loop MalamIn

```text
Melihat state
-> menentukan tujuan sesi
-> memilih tool
-> memvalidasi hasil
-> menjelaskan usulan
-> menunggu persetujuan
-> menyimpan perubahan
```

Agent loop tidak harus selalu memanggil LLM. Banyak keputusan dapat diambil oleh aturan biasa.

### 7.3 Tools inti

| Tool | Fungsi |
| --- | --- |
| `split_task` | Memecah tugas menjadi langkah kecil |
| `propose_plan` | Mengusulkan rencana berdasarkan konteks |
| `reschedule_session` | Menggeser atau membagi ulang sesi |
| `record_outcome` | Mencatat hasil sesi |
| `update_preference` | Mengubah preferensi setelah persetujuan |
| `explain_plan` | Menjelaskan alasan di balik rencana |

Tool lain tidak ditambahkan sebelum kebutuhan yang jelas muncul.

---

## 8. Pembagian Deterministic dan AI

### Lapisan deterministik

Bagian yang sebaiknya tidak bergantung pada LLM:

- Perhitungan prioritas.
- Pengalokasian waktu.
- Deteksi benturan jadwal.
- Batas durasi sesi.
- Penjadwalan ulang.
- Penyimpanan data.
- Pencatatan riwayat.
- Validasi input.

Lapisan ini harus:

- Konsisten.
- Dapat diuji.
- Dapat berjalan offline.
- Memberikan hasil yang sama untuk input yang sama.

### Lapisan AI opsional

Bagian yang dapat dibantu AI:

- Memahami input bahasa alami.
- Menyarankan langkah awal tugas.
- Membantu memecah tugas berdasarkan deskripsi atau rubrik.
- Menyusun penjelasan yang lebih alami.
- Meringkas catatan pengguna.

AI tidak boleh menjadi satu-satunya penentu jadwal. Model dapat menghasilkan hasil yang tidak konsisten, sedangkan penjadwalan memerlukan aturan yang pasti.

Jika AI gagal atau tidak tersedia, pengguna tetap dapat menggunakan form manual dan engine berbasis aturan.

---

## 9. Model Data Minimum

### Task

```text
id
title
course
deadline
estimatedMinutes
difficulty
weight
status
```

### Availability

```text
day
startTime
endTime
energyLevel
```

### StudySession

```text
id
taskId
startTime
duration
goal
status
actualMinutes
```

### Preference

```text
preferredSessionLength
breakDuration
quietHours
planningStyle
```

### PlanRevision

```text
id
createdAt
reason
changedSessions
previousPlanId
```

Data tersebut cukup untuk menjelaskan keputusan dan mencatat perubahan.

---

## 10. Perbedaan State, Memory, dan Skills

### State

Data operasional yang sedang digunakan.

Contoh:

- Daftar tugas.
- Sesi hari ini.
- Rencana aktif.

### Memory

Fakta penting tentang pengguna yang perlu diingat.

Contoh:

- Lebih nyaman dengan sesi 20 menit.
- Tidak tersedia Selasa malam.
- Lebih suka penjelasan singkat.

Memory sebaiknya ringkas, dapat dilihat, dapat diedit, dan tidak berisi seluruh riwayat percakapan.

### Skills

Prosedur untuk melakukan suatu jenis pekerjaan.

Contoh:

- Cara memecah makalah.
- Cara menyiapkan presentasi.
- Cara mengulang materi dengan active recall.

Skills lebih panjang dari memory dan hanya dimuat ketika relevan.

---

## 11. Konsep Skills Belajar

Skills dapat menjadi kontribusi open-source yang paling khas.

### Skill: Makalah

```text
Pahami rubrik
-> buat kerangka
-> kumpulkan bukti
-> tulis draf
-> revisi argumen
-> periksa sitasi
```

### Skill: Presentasi

```text
Tentukan tujuan
-> pilih tiga pesan utama
-> susun slide
-> latihan waktu
-> siapkan pertanyaan juri
```

### Skill: Pemrograman

```text
Pahami masalah
-> buat solusi minimum
-> tulis tes
-> perbaiki
-> rapikan kode
```

### Skill: Hafalan

```text
Pecah materi
-> baca sekali
-> lakukan active recall
-> ulang pada interval berikutnya
```

Skills sebaiknya berbentuk data atau dokumen yang mudah dibaca. Jangan langsung menjalankan kode dari skill tanpa kontrol keamanan.

---

## 12. Layar Utama

MalamIn tidak membutuhkan banyak halaman.

1. **Malam Ini** — rekomendasi utama dan sesi berikutnya.
2. **Tugas** — daftar tugas dan status.
3. **Fokus** — timer dan target sesi.
4. **Review** — progres dan pola pengerjaan.
5. **Pengaturan/Data** — preferensi, ekspor, impor, dan skills.

Layar pertama harus langsung menjawab:

> Apa yang harus kuliah malam ini?

---

## 13. MVP

### Termasuk dalam MVP

- Input tugas manual.
- Pengaturan jam kosong.
- Rencana satu malam.
- Templates pemecahan tugas.
- Sesi fokus.
- Tombol "Rencanaku berantakan".
- Alasan setiap rekomendasi.
- Riwayat versi rencana.
- Penyimpanan lokal.
- Ekspor data.

### Ditunda ke fase berikutnya

- Input bahasa alami dengan AI.
- Analisis dokumen atau rubrik.
- Sinkronisasi multi-perangkat.
- Komunitas dan berbagi skills.
- Integrasi kalender eksternal.
- Aplikasi Android native.
- Fitur sosial atau grup belajar.

MVP tanpa AI tetap memiliki nilai karena replan adaptif dan pemecahan tugas khusus mahasiswa sudah menyelesaikan masalah nyata.

---

## 14. Platform Awal

Rekomendasi awal adalah web responsif/PWA.

Alasannya:

- Lebih cepat dibuat dan diuji.
- Dapat dipakai melalui browser Android.
- Tidak membutuhkan dua basis kode.
- Mendukung pendekatan local-first.
- Lebih mudah didemokan melalui tautan.

Android native dapat dipertimbangkan setelah workflow inti terbukti berguna atau jika aturan lomba mensyaratkannya.

---

## 15. Skenario Demo untuk Lomba

Skenario demo sekitar 90 detik:

1. Pengguna memasukkan tiga tugas.
2. MalamIn membuat rencana malam.
3. Pengguna menunjukkan alasan prioritas.
4. Jadwal berubah karena ada kelas tambahan.
5. Pengguna menekan "Sesuaikan rencana".
6. Sistem memindahkan tugas dan memilih sesi yang lebih kecil.
7. Pengguna melihat perbandingan rencana sebelum dan sesudah.
8. Sistem mengekspor data ke JSON.
9. Penonton melihat bahwa algoritmanya terbuka dan dapat diperiksa.

Demo harus menunjukkan keputusan, pemulihan, transparansi, dan kepemilikan data, bukan hanya animasi antarmuka.

---

## 16. Rencana Validasi

Sebelum membangun fitur lengkap, uji workflow paling berisiko:

```text
Tambah tugas
-> buat rencana
-> rencana gagal
-> lakukan replan
```

Langkah validasi:

1. Wawancarai sekitar 5 mahasiswa.
2. Minta mereka menunjukkan cara mengatur tugas saat ini.
3. Uji prototype alur di atas.
4. Catat bagian yang membingungkan.
5. Ukur waktu dari membuka aplikasi sampai mendapatkan rencana pertama.
6. Amati apakah pengguna memahami alasan rekomendasi.
7. Catat apakah mereka masih ingin menggunakan rencana setelah perubahan.

Jangan mengklaim efektivitas akademik sebelum ada data pengujian yang memadai.

---

## 17. Risiko dan Mitigasi

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| Scope terlalu besar | Produk tidak selesai | Batasi MVP pada satu malam dan satu alur replan |
| AI memberi saran salah | Rencana menyesatkan | Validasi terstruktur dan engine deterministik |
| Agent mengubah rencana tanpa izin | Pengguna merasa kehilangan kontrol | Persetujuan dan riwayat versi |
| Memory menyimpan asumsi keliru | Rekomendasi menjadi tidak relevan | Tampilkan dan izinkan pengguna mengedit memory |
| Data bocor | Privasi pengguna terganggu | Local-first, tanpa tracking, AI opsional |
| Pengguna cepat bosan | Nilai produk tidak terbukti | Fokus pada langkah kecil dan replan |
| Masalah belum nyata | Produk tidak digunakan | Validasi dengan mahasiswa sebelum implementasi penuh |

---

## 18. Pertanyaan Terbuka

- Siapa target paling awal: seluruh mahasiswa, mahasiswa baru, atau mahasiswa dengan banyak tugas?
- Apakah lomba mensyaratkan Android native?
- Apakah penggunaan AI wajib?
- Stack apa yang paling nyaman digunakan?
- Apakah data hanya lokal atau perlu sinkronisasi?
- Siapa yang pertama akan menguji prototype?
- Skill atau metode belajar mana yang paling dibutuhkan pengguna awal?

---

## 19. Arah yang Disarankan

Bangun MalamIn sebagai:

> Open-source, local-first study planning agent untuk mahasiswa yang mengubah tugas besar menjadi langkah kecil dan menyesuaikan rencana ketika kehidupan tidak sesuai jadwal.

Urutan pembangunan yang disarankan:

1. Validasi alur inti.
2. Buat prototype input tugas dan rencana malam.
3. Bangun engine prioritas dan replan.
4. Tambahkan sesi fokus dan pencatatan hasil.
5. Tambahkan ekspor dan riwayat rencana.
6. Uji dengan mahasiswa.
7. Tambahkan AI hanya setelah fungsi inti stabil.

---

## 20. Referensi

- Hermes Agent repository: https://github.com/NousResearch/hermes-agent
- Hermes Agent architecture: https://hermes-agent.nousresearch.com/docs/developer-guide/architecture
- Hermes Agent persistent memory: https://hermes-agent.nousresearch.com/docs/user-guide/features/memory
- Hermes Agent skills: https://hermes-agent.nousresearch.com/docs/user-guide/features/skills
