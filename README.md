# MP3 Link Downloader 1.1

Web app untuk mengonversi posting publik dari YouTube, TikTok, Instagram, serta URL langsung file audio/video menjadi MP3.

## Deploy online dengan GitHub + Render

Repository ini menyertakan `Dockerfile` yang memasang Node.js, FFmpeg, Python, dan yt-dlp. Langkah deploy:

1. Upload seluruh isi folder project ke repository GitHub.
2. Buka https://dashboard.render.com/ dan hubungkan akun GitHub.
3. Pilih **New +** → **Blueprint** lalu pilih repository ini, atau **New +** → **Web Service** dan pilih repository.
4. Jika memakai Web Service, pilih **Docker** sebagai Environment/Language dan biarkan Dockerfile Path `./Dockerfile`.
5. Pilih region Singapore dan Free untuk percobaan, lalu deploy.
6. Setelah status deploy Live, buka alamat `https://nama-service.onrender.com`.

Free web services Render tidur setelah 15 menit tanpa traffic dan biasanya perlu sekitar satu menit untuk bangun kembali. Untuk layanan selalu aktif, pilih paket berbayar.

## Menjalankan lokal

Butuh Node.js 20+, FFmpeg, dan yt-dlp di PATH.

```bash
npm start
```

Buka http://localhost:3000.

## Platform
- YouTube video dan Shorts
- TikTok post publik
- Instagram Reels dan posting publik
- URL langsung file audio/video

## Batasan
- Hanya konten yang dapat diakses publik tanpa login.
- Tidak mengakses konten privat, tidak menggunakan cookies/login, dan tidak melewati DRM atau pembatasan akses.
- Batas ukuran hasil: 200 MB.
- Pastikan kamu memiliki hak atau izin untuk mengunduh dan mengonversi konten.
- Dukungan situs dapat berubah sewaktu-waktu; yt-dlp diperbarui pada saat image Docker dibangun ulang.
