// Serves dist/ over HTTP on the LAN so FBI (Remote Install > Scan QR Code) can download the CIA.
// Usage: node tools/serve-cia.mjs <lan-ip> [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';

const ip = process.argv[2];
const port = Number(process.argv[3] ?? 8080);
const dist = path.resolve('dist');
const url = `http://${ip}:${port}/tetrio3ds.cia`;

http.createServer((req, res) => {
  const name = path.basename(decodeURIComponent(req.url.split('?')[0]));
  const file = path.join(dist, name);
  if (!name.endsWith('.cia') || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  const size = fs.statSync(file).size;
  console.log(`${new Date().toLocaleTimeString()} ${req.socket.remoteAddress} -> ${name}`);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size });
  fs.createReadStream(file).pipe(res);
}).listen(port, '0.0.0.0', async () => {
  await QRCode.toFile('dist/qr-fbi.png', url, { width: 420, margin: 3 });
  console.log(`serving ${url}`);
});
