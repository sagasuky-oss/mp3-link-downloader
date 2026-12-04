const http = require('node:http');
const dns = require('node:dns').promises;
const net = require('node:net');
const { spawn } = require('node:child_process');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.join(__dirname, 'public');
const MAX_BYTES = 200 * 1024 * 1024;
const SOCIAL_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com',
  'tiktok.com', 'www.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com',
  'instagram.com', 'www.instagram.com'
];

function isPublicIp(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    return !(p[0] === 10 || p[0] === 127 || p[0] === 0 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168 || p[0] === 100 && p[1] >= 64 && p[1] <= 127));
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    return x !== '::1' && x !== '::' && !(x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80:') || x.startsWith('::ffff:127.'));
  }
  return false;
}

function isSocialUrl(u) {
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  return SOCIAL_HOSTS.some(domain => host === domain || host.endsWith(`.${domain}`));
}

async function validateUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('URL tidak valid.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Hanya URL HTTP atau HTTPS yang didukung.');
  if (u.username || u.password) throw new Error('URL dengan kredensial tidak didukung.');
  if (isSocialUrl(u)) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) throw new Error('Alamat lokal tidak diizinkan.');
  const records = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!records.length || records.some(r => !isPublicIp(r.address))) throw new Error('Alamat tujuan tidak diizinkan.');
  return u;
}

async function getDirectSource(raw) {
  let current = raw;
  for (let i = 0; i < 4; i++) {
    const u = await validateUrl(current);
    const response = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(45000), headers: { 'User-Agent': 'MP3LinkDownloader/1.1' } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const loc = response.headers.get('location');
      if (!loc) throw new Error('Redirect tidak valid.');
      current = new URL(loc, u).toString();
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Sumber menolak permintaan (HTTP ${response.status}).`);
    const type = (response.headers.get('content-type') || '').toLowerCase();
    if (!(type.startsWith('audio/') || type.startsWith('video/') || type.includes('application/octet-stream'))) {
      throw new Error('Link harus mengarah langsung ke file audio/video atau berasal dari YouTube, TikTok, atau Instagram.');
    }
    const length = Number(response.headers.get('content-length') || 0);
    if (length > MAX_BYTES) throw new Error('Ukuran file melebihi batas 200 MB.');
    return response.body;
  }
  throw new Error('Terlalu banyak redirect.');
}

function runSocialExtractor(url) {
  // yt-dlp supports publicly accessible posts from the three allow-listed platforms.
  // No cookies, credentials, DRM bypass, or private-content access are configured.
  return spawn('yt-dlp', [
    '--no-playlist', '--no-warnings', '--no-progress', '--format', 'bestaudio/best',
    '--output', '-', '--', url
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/api/convert') {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 12000) req.destroy(); });
    req.on('end', async () => {
      let extractor;
      let ffmpeg;
      try {
        const { url, quality = '192' } = JSON.parse(body || '{}');
        if (typeof url !== 'string' || url.length > 8000) throw new Error('Masukkan URL yang valid.');
        if (!['128', '192', '320'].includes(String(quality))) throw new Error('Kualitas tidak valid.');
        const parsed = await validateUrl(url);
        let source;
        if (isSocialUrl(parsed)) {
          extractor = runSocialExtractor(parsed.toString());
          let extractorError = '';
          const extractorClosed = new Promise(resolve => extractor.on('close', resolve));
          extractor.stderr.on('data', d => { extractorError += d.toString(); });
          extractor.on('error', err => { if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: `yt-dlp tidak tersedia: ${err.message}` })); } });
          source = extractor.stdout;
          source.on('close', () => {});
          ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-codec:a', 'libmp3lame', '-b:a', `${quality}k`, '-f', 'mp3', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
          const ffmpegClosed = new Promise(resolve => ffmpeg.on('close', resolve));
          ffmpeg.stderr.on('data', d => { extractorError += d.toString(); });
          source.pipe(ffmpeg.stdin);
          res.writeHead(200, {
            'Content-Type': 'audio/mpeg',
            'Content-Disposition': 'attachment; filename="audio-converted.mp3"',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
          });
          const limiter = new Transform({ transform(chunk, enc, cb) { this.bytes = (this.bytes || 0) + chunk.length; cb(this.bytes > MAX_BYTES ? new Error('File terlalu besar.') : null, chunk); } });
          await pipeline(ffmpeg.stdout, limiter, res);
          const [extractCode, ffmpegCode] = await Promise.all([extractorClosed, ffmpegClosed]);
          if (extractCode !== 0 || ffmpegCode !== 0) console.error('Media extraction/conversion failed:', extractorError.slice(-1500));
        } else {
          source = await getDirectSource(url);
          ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-codec:a', 'libmp3lame', '-b:a', `${quality}k`, '-f', 'mp3', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
          let errorText = '';
          const ffmpegClosed = new Promise(resolve => ffmpeg.on('close', resolve));
          ffmpeg.stderr.on('data', d => { errorText += d.toString(); });
          res.writeHead(200, {
            'Content-Type': 'audio/mpeg',
            'Content-Disposition': 'attachment; filename="audio-converted.mp3"',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
          });
          const limiter = new Transform({ transform(chunk, enc, cb) { this.bytes = (this.bytes || 0) + chunk.length; cb(this.bytes > MAX_BYTES ? new Error('File terlalu besar.') : null, chunk); } });
          await Promise.all([pipeline(source, ffmpeg.stdin), pipeline(ffmpeg.stdout, limiter, res)]);
          const code = await ffmpegClosed;
          if (code !== 0) console.error('FFmpeg conversion failed:', errorText.slice(-1500));
        }
      } catch (err) {
        if (extractor) extractor.kill('SIGKILL');
        if (ffmpeg) ffmpeg.kill('SIGKILL');
        if (!res.headersSent) { res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: err.message || 'Terjadi kesalahan.' })); }
        else if (!res.writableEnded) res.destroy();
      }
    });
    return;
  }

  const pathname = req.url.split('?')[0];
  const file = pathname === '/' ? 'index.html' : path.basename(pathname);
  const full = path.join(ROOT, file);
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const type = file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
});

server.listen(PORT, () => console.log(`MP3 Link Downloader running at http://localhost:${PORT}`));
