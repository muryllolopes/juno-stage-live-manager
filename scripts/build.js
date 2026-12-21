const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const srcHtmlPath = path.join(rootDir, 'src', 'index.html');
const srcFirebasePath = path.join(rootDir, 'src', 'firebase-sync.js');
const inputCssPath = path.join(rootDir, 'src', 'input.css');
const configPath = path.join(rootDir, 'tailwind.config.js');
const distDir = path.join(rootDir, 'juno-stage-pwa');
const distHtmlPath = path.join(distDir, 'index.html');
const distFirebasePath = path.join(distDir, 'firebase-sync.js');
const zipPath = path.join(rootDir, 'juno-stage-pwa.zip');

const MARKER = '<!-- TW_BUILD -->';
const PWA_FILES = [
  'firebase-sync.js',
  'icon-192.png',
  'icon-512.png',
  'index.html',
  'manifest.webmanifest',
  'sw.js',
];

function makeCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = makeCrcTable();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = entry.data;
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = compressed.length < raw.length;
    const payload = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const { dosTime, dosDate } = dosDateTime(entry.mtime || new Date());

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function main() {
  const twCli = require.resolve('tailwindcss/lib/cli.js', { paths: [rootDir] });
  const css = execFileSync(
    process.execPath,
    [twCli, '-i', inputCssPath, '-c', configPath, '--minify'],
    { cwd: rootDir, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  ).trim();

  if (!css) {
    throw new Error('Tailwind gerou CSS vazio.');
  }

  const template = fs.readFileSync(srcHtmlPath, 'utf8');
  const parts = template.split(MARKER);
  if (parts.length !== 2) {
    throw new Error(`Esperado exatamente 1 marcador "${MARKER}" em src/index.html, encontrados: ${parts.length - 1}`);
  }

  const finalHtml = `${parts[0]}<style id="tw-build">${css}</style>${parts[1]}`;
  fs.writeFileSync(distHtmlPath, finalHtml, 'utf8');

  const esbuild = require('esbuild');
  esbuild.buildSync({
    entryPoints: [srcFirebasePath],
    outfile: distFirebasePath,
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    logLevel: 'silent',
  });
  const firebaseSize = fs.statSync(distFirebasePath).size;

  // Sincroniza HTML, Firebase bundle e icones para o projeto Android (assets/www e mipmap)
  const androidMainDir = path.join(rootDir, 'android', 'app', 'src', 'main');
  if (fs.existsSync(androidMainDir)) {
    const androidWwwDir = path.join(androidMainDir, 'assets', 'www');
    const xhdpiDir = path.join(androidMainDir, 'res', 'mipmap-xhdpi');
    const xxxhdpiDir = path.join(androidMainDir, 'res', 'mipmap-xxxhdpi');
    fs.mkdirSync(androidWwwDir, { recursive: true });
    fs.mkdirSync(xhdpiDir, { recursive: true });
    fs.mkdirSync(xxxhdpiDir, { recursive: true });
    fs.writeFileSync(path.join(androidWwwDir, 'index.html'), finalHtml, 'utf8');
    fs.copyFileSync(distFirebasePath, path.join(androidWwwDir, 'firebase-sync.js'));
    fs.copyFileSync(path.join(distDir, 'icon-192.png'), path.join(xhdpiDir, 'ic_launcher.png'));
    fs.copyFileSync(path.join(distDir, 'icon-512.png'), path.join(xxxhdpiDir, 'ic_launcher.png'));
  }

  const entries = PWA_FILES.map((fileName) => {
    const fullPath = path.join(distDir, fileName);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Arquivo ausente para empacotar no ZIP: ${fullPath}`);
    }
    const stat = fs.statSync(fullPath);
    return {
      name: `juno-stage-pwa/${fileName}`,
      data: fs.readFileSync(fullPath),
      mtime: stat.mtime,
    };
  });

  const zipBuf = buildZip(entries);
  fs.writeFileSync(zipPath, zipBuf);

  console.log(`Build concluido: index.html=${Buffer.byteLength(finalHtml, 'utf8')} bytes (tw-build=${Buffer.byteLength(css, 'utf8')} bytes), firebase-sync.js=${firebaseSize} bytes, zip=${zipBuf.length} bytes`);
}

main();
