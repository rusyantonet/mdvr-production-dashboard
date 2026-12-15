# Panduan Meitrack OpenAPI & Integrasi Web Video

Sumber: `Meitrack API & Web Video Integration_20230228.pdf` (39 halaman)

> Dokumen ini merangkum cara pakai API sesuai manual, ditambah langkah simulasi.
> Semua nama endpoint, parameter, dan contoh diambil dari manual. Bagian simulasi
> memakai server/akun uji milik Meitrack yang tercantum di halaman 30.

---

## 1. Ringkasan dokumen

Dokumen ini adalah spesifikasi integrasi **server MS03 (MDVR / platform video Meitrack)**
dengan sistem pihak ketiga (dashboard, ERP, aplikasi minesafe, dsb). Isinya dua bagian besar:

| Bagian | Isi | Kegunaan |
|---|---|---|
| Bab 1–3 | OpenAPI berbasis HTTP GET | Login token, kelola perangkat, kirim perintah GPRS, tarik histori lokasi/alarm, daftar file video, pencarian & unduh file dari FTP |
| Bab 4 | Integrasi video via `<iframe>` | Sematkan live view dan player histori ke halaman web sendiri |
| Bab 5 | Tabel *event code* | Kode alarm (SOS, overspeed, ADAS/DMS, video loss, dll.) untuk filter |

Intinya: **OpenAPI = kontrol & data**, **iframe = tampilan video**. Keduanya butuh
perangkat yang sudah terdaftar di akun dan terhubung ke *TCP Gateway* server MS03.

---

## 2. Arsitektur yang harus dipahami lebih dulu

```
MD600 / MDVR  --data GPS & alarm-->  Server MS03 (OpenAPI + FTP + TCP Gateway)
      ^                                        |
      |  perintah kontrol (stream on/off)      |  REST/iframe
      +----------- TCP Gateway <---------------+
                                               |
                                        Sistem Anda (backend/browser)
```

Poin krusial dari halaman 30:

- Perangkat **wajib** bisa menjangkau **TCP Gateway MS03**. Tanpa itu, server tidak bisa
  memerintahkan perangkat mengirim/menghentikan stream, sehingga live view gagal
  walaupun API lain berhasil.
- Caranya: set **IP/port 1 perangkat ke TCP Gateway MS03**. Port 2 boleh diarahkan ke
  server Anda sendiri, atau teruskan data Meitrack lewat server MS03.
- Untuk instalasi on-premise, semua URL `meiligao.org:3443` / `mdvr.trackingmate.com`
  diganti dengan alamat server MS03 Anda, dan dokumentasi fungsi ada di
  `http(s)://<ip-ms03>/OpenAPI/Help`.

---

## 3. Aturan umum API

| Aturan | Keterangan |
|---|---|
| Protokol | HTTP GET (huruf besar/kecil tidak berpengaruh) |
| HTTPS | Port default **443**; format request sama dengan HTTP |
| Encoding | UTF-8 untuk request dan response |
| Autentikasi | Semua endpoint **kecuali Login** wajib membawa `token` |
| Response | JSON `{ "state": bool, "message": string, "value": ... }` |
| Cross-domain | Didukung lewat JSONP (`text/javascript`) |
| Alat uji | Manual menyarankan **Postman** |

Token didapat dari endpoint Login, dipakai sebagai query `Token=...`, dan bersifat
rahasia. `state:true` = perintah dieksekusi, `message` bisa berisi kode error.

Alamat bantuan API:

- Uji: `http://meiligao.org:5888/OpenAPI/Help` dan `https://meiligao.org:3443/OpenAPI/Help`
- Produksi MS03: `http://mdvr.trackingmate.com/OpenAPI/Help`
- Instalasi lokal: `http(s)://<ip>/OpenAPI/Help`

---

## 4. Penjelasan tiap endpoint

### 4.1 Login — ambil Token (hal. 7)

```
GET http://<server>/openapi/api/Login?userid={userid}&password={password}
```

Response sukses:

```json
{ "state": true, "message": "Token application is successful", "value": "<TOKEN>" }
```

Simpan `value` sebagai token. Token ini yang dipakai di semua request berikutnya.

### 4.2 Tambah perangkat (hal. 7)

```
GET .../api/Tracker/Add?Token={Token}&Account={Account}&AddImei={AddImei}
    &TrackerPassword={TrackerPassword}&TrackerName={TrackerName}
    &TrackerSimNumber={TrackerSimNumber}&TrackerTypeId={TrackerTypeId}&Month={Month}
```

- `TrackerPassword` = password SMS perangkat (bukan password akun).
- `TrackerTypeId=0` boleh; tipe terdeteksi otomatis saat perangkat online.
- `Month` = jumlah bulan kredit, default `0`.
- Sukses mengembalikan `value: 1`.

### 4.3 Ubah nama perangkat (hal. 9)

```
GET .../api/Tracker/ChangeTrackerName?Token={Token}&Imei={Imei}&CarId={CarId}&Name={Name}
```

`CarId` adalah nomor polisi; jika diisi, nama tampil menjadi
`nomor polisi (nama perangkat)`. Kosongkan bila hanya ingin memakai nama.

### 4.4 Hapus perangkat (hal. 10)

```
GET .../api/Tracker/Delete?Token={Token}&Account={Account}&DelImei={DelImei}
```

### 4.5 Transmisi perintah GPRS Meitrack (hal. 11)

```
GET .../api/Commander/SendMeitrackCommand?Token={Token}&imei={imei}
    &cmd={cmd}&param={param}&sendoffline={sendoffline}
```

- `cmd` = nama perintah, `param` = argumennya. Keduanya dipisah, jadi koma di dalam
  argumen tidak perlu di-encode ulang selain encoding URL normal.
- `sendoffline=true` menahan perintah sampai perangkat online.

Contoh dari manual:

| Tujuan | Perintah penuh | `cmd` | `param` |
|---|---|---|---|
| Interval update | `A12,1` | `A12` | `1` |
| Batas kecepatan | `B07,100` | `B07` | `100` |
| Trigger output | `C01,100,22222` | `C01` | `100,22222` |
| Geofence poligon | `B11,5,22,114,23,114,22,115,1,1` | `B11` | `5,22,114,23,114,22,115,1,1` |

Response: `{ "state": true, "message": "OK" }`

Daftar perintah lengkap ada di `MEITRACK_GPRS_Total Command`.

### 4.6 Histori lokasi (hal. 13)

```
GET .../api/HistoryLocation?Token={Token}&Imeis={Imeis}&BeginGMT={BeginGMT}
    &EndGMT={EndGMT}&StartIdx={StartIdx}&Limit={Limit}&SpeedLimit={SpeedLimit}
```

- `Imeis` multi-IMEI dipisah koma.
- Waktu dalam **GMT**, format `2023-02-15 00:00:00`.
- `StartIdx` default 0, `Limit` default 100.
- `SpeedLimit > 0` memfilter hanya titik dengan kecepatan di atas nilai itu.
- `value` berisi array berisi `gps_info` (`latitude`, `longitude`, `speed`,
  `address`, `gps_valid`, …), `alarm_id`, `tracker_state` (bit I/O), jarak, dll.

### 4.7 Histori alarm (hal. 17)

```
GET .../api/HistoryAlarm?Token={Token}&Imeis={Imeis}&BeginGMT={BeginGMT}
    &EndGMT={EndGMT}&AlarmTypes={AlarmTypes}&StartIdx={StartIdx}&Limit={Limit}
```

- `AlarmTypes` = kode event Meitrack (lihat Lampiran bab 5). Kosong = semua.
- `extend_alarm_info` memuat nama file bukti ADAS/DMS, misalnya
  `230222080001_CH1_E126S10_0_DMS(DAA).jpg,2,1,2,...avmsg`.
- Gunakan `..._DMS(DAA).jpg` sebagai thumbnail alasan alarm.

### 4.8 Daftar file video di perangkat (hal. 23)

```
GET .../api/Commander/GetVideoFileInfo?Token={Token}&imei={imei}&channel={channel}
    &starttime={starttime}&endtime={endtime}&meitrackalarms={meitrackalarms}
    &audiovideo={audiovideo}&stream={stream}&store={store}
```

- Waktu di sini **waktu lokal perangkat**, format `YYMMDDhhmmss` (mis. `230209180000`).
- `channel=0` = semua channel.
- `audiovideo`: 0 audio+video, 1 audio, 2 video, 3 video/audio+video.
- `stream`: 0 semua, 1 major, 2 minor. `store`: 0 semua, 1 aktif, 2 cadangan.
- `value.files[]` berisi `channel`, `starttime`, `stoptime`, `alarm`, `filelen`.

Endpoint ini adalah sumber parameter untuk player iframe di bab 4.4.

### 4.9 Cari file di FTP (hal. 26)

```
GET .../api/Stream/SearchFTPFile?Token={Token}&imei={imei}&channels={channels}
    &startTime={startTime}&endTime={endTime}&filetype={filetype}
    &alarmtype={alarmtype}&adasalarmtype={adasalarmtype}
```

- `filetype`: 0 video, 1 gambar.
- Waktu memakai **zona waktu lokal**.
- Hasil menyertakan `movieName`, `downloadurl` (`.avmsg`), `downloadurlMP4`,
  `beginTime`, `endTime`, `ch`, `movieSize`.

### 4.10 Unduh file (hal. 29)

```
GET .../api/Download?f={imei},{filename}
```

Contoh:
`.../api/Download?f=864281041903585,CH1_220518105729_..._ADAS_DMS(Ddw_Right).avmsg`

File langsung terunduh (buka di browser). Nama file diambil dari `movieName`
pada hasil `SearchFTPFile`.

---

## 5. Integrasi video di web (bab 4)

### 5.1 Live view

```html
<iframe width="700" height="680"
        src="https://meiligao.org:3443/video.aspx?imei=860425040091256"></iframe>
```

Ganti host dengan alamat MS03 Anda. Parameter hanya `imei`.

### 5.2 Riwayat penuh (UI lengkap)

```html
<iframe width="1200" height="680"
        src="https://meiligao.org:3443/historyvideo.aspx?imei=860425040091256"></iframe>
```

### 5.3 Player saja (parameter dinamis)

Alur: panggil `GetVideoFileInfo` → pilih satu objek `files[]` → bangun URL:

```
https://<ms03>/historyplayer.aspx?trackername=<nama>&imei=<imei>&ch=<channel>
  &starttime=<starttime>&stoptime=<stoptime>&audiovideo=<audiovideo>
  &stream=<stream>&store=<store>[&playtime=<di antara start & stop>]
```

```html
<iframe style="border-width:0px;" scrolling="no" width="640" height="360"
        allowfullscreen
        src="https://meiligao.org:3443/HistoryPlayer.aspx?trackername=test&imei=860425040091256&ch=4&starttime=230209180000&stoptime=230209183000&playtime=230209182000&audiovideo=0&stream=1&store=0"></iframe>
```

Batasan penting:

- Nama file berubah setiap waktu, jadi URL **tidak boleh hardcode**.
- `starttime`/`stoptime` harus persis sama dengan data `GetVideoFileInfo`, kalau tidak
  perangkat tidak menemukan file.
- `playtime` harus > `starttime` dan < `stoptime`.
- Histori hanya mendukung **1 channel** pada satu waktu.
- Stream histori terhapus setelah beberapa lama.

---

## 6. Cara simulasi

### 6.1 Persiapan

1. Gunakan server & akun uji dari manual: `https://meiligao.org:3443`,
   akun `test`, password `000000`, IMEI `860425040091256`.
2. Pastikan perangkat uji memang online di server itu (live view bisa dicoba kapan
   saja; histori hanya untuk beberapa hari terakhir).
3. Siapkan Postman. Impor `Meitrack_API_Simulasi.postman_collection.json`.
4. Isi variabel koleksi: `baseUrl`, `imei`, `token`.

### 6.2 Urutan simulasi API

| # | Request | Ekspektasi |
|---|---|---|
| 1 | `Login` | `state: true` + token terisi otomatis ke variabel |
| 2 | `GetVideoFileInfo` (rentang 1 hari) | daftar `files[]` |
| 3 | `HistoryLocation` / `HistoryAlarm` | data titik/alarm |
| 4 | `SendMeitrackCommand` (`A12,1`) | `message: "OK"` |
| 5 | `SearchFTPFile` lalu `Download` | URL & file `.avmsg`/`.mp4` |
| 6 | `Tracker/Add` → `ChangeTrackerName` → `Delete` | siklus kelola perangkat |

Catatan: untuk langkah 6 gunakan IMEI yang belum terdaftar agar tidak bentrok.

### 6.3 Simulasi tanpa Postman (curl / PowerShell)

```powershell
$base = "https://meiligao.org:3443"
$tok  = (Invoke-RestMethod "$base/OpenAPI/api/Login?userid=test&password=000000").value
Invoke-RestMethod "$base/OpenAPI/api/HistoryAlarm?Token=$tok&Imeis=860425040091256&BeginGMT=2026-12-01%2000:00:00&EndGMT=2026-12-10%2023:59:59&Limit=20" | ConvertTo-Json -Depth 6
```

Jika server uji tidak merespons, tiru dengan mock lokal: jalankan server yang
mengembalikan JSON contoh dari manual, lalu arahkan `baseUrl` ke `http://localhost:PORT`.
Dengan cara ini logika parsing, paging, dan penyusunan URL player tetap bisa diuji.

### 6.4 Simulasi iframe

1. Buka `simulasi_player.html` di browser.
2. Isi host server, IMEI, channel, dan rentang waktu.
3. Halaman akan memanggil API, menampilkan tabel file, lalu menyusun URL
   `historyplayer.aspx` saat baris diklik.
4. Untuk live view, tekan tab Live.

Bila iframe kosong, periksa berurutan: token/permission akun, perangkat online,
konektivitas TCP Gateway, lalu header `X-Frame-Options` server MS03 (bila perlu
pasang reverse proxy yang mengizinkan embedding).

### 6.5 Checklist hasil simulasi

- [ ] Login mengembalikan token.
- [ ] Token dipakai di header/query semua request lanjutan.
- [ ] `state:false` tertangani (tampilkan `message`, jangan retry buta).
- [ ] Paging (`StartIdx`/`Limit`) berjalan.
- [ ] Filter `AlarmTypes` sesuai kode di Lampiran.
- [ ] URL player tersusun dari data API, bukan hardcode.
- [ ] Live view tampil di dalam iframe.

---

## 7. Ringkasan event code penting (Lampiran 5.1)

| Kode | Event | Kode | Event |
|---|---|---|---|
| 1 | SOS | 126 | ADAS/DMS Alarm |
| 19 | Speeding | 129 | Harsh braking |
| 20/21 | Masuk/keluar geofence | 130 | Harsh acceleration |
| 24/25 | GPS hilang/pulih | 576–583 | Video loss CH1–CH8 |
| 35 | Track by interval | 608/609 | Storage failure / full |

Daftar penuh ada di halaman 37–38 dokumen asli.
