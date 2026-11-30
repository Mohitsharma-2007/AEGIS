import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const browser = await chromium.launch({ headless: true });

async function renderSvg(svgRel, pngRel, size, bg = 'transparent') {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const svg = fs.readFileSync(path.join(root, svgRel), 'utf8');
  await page.setContent(
    `<!doctype html><html><body style="margin:0;width:100vw;height:100vh;display:grid;place-items:center;background:${bg};border-radius:20%;overflow:hidden;">${svg.replace('<svg ', '<svg style="width:92%;height:92%;" ')}</body></html>`,
  );
  await page.screenshot({ path: path.join(root, pngRel), omitBackground: bg === 'transparent' });
  await page.close();
}

await renderSvg('assets/aegis-logo-dark.svg', 'assets/aegis-icon.png', 256, '#1F2224');
await renderSvg('assets/aegis-mark.svg', 'assets/aegis-tray.png', 64, 'transparent');
await browser.close();

// Wrap 256x256 PNG inside a valid Windows .ico container
const png = fs.readFileSync(path.join(root, 'assets/aegis-icon.png'));
const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt8(0, 6);
header.writeUInt8(0, 7);
header.writeUInt8(0, 8);
header.writeUInt8(0, 9);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(png.length, 14);
header.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(root, 'assets/aegis-icon.ico'), Buffer.concat([header, png]));
console.log('Icons ready: assets/aegis-icon.png, assets/aegis-tray.png, assets/aegis-icon.ico');
