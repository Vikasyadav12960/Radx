// Print demo.html to a paginated A4 PDF with a real page footer.
//
// Chromium's command line can only toggle its default header/footer, which puts
// the file URL on every page. This drives the DevTools protocol directly so the
// footer can say "RADX" on the left and "page / total" on the right.
//
// Usage: node scripts/print-pdf.mjs [input.html] [output.pdf]

import { spawn } from 'node:child_process';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CANDIDATES = [
  process.env.EDGE,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

const browser = CANDIDATES.find((p) => existsSync(p));
if (!browser) {
  console.error('No Edge or Chrome found. Set EDGE to the executable path.');
  process.exit(1);
}

const input = path.resolve(process.argv[2] ?? 'demo.html');
const output = path.resolve(process.argv[3] ?? 'radx.pdf');

if (!existsSync(input)) {
  console.error(`Input not found: ${input}`);
  process.exit(1);
}

const port = 9333 + Math.floor(Math.random() * 400);
const profile = await mkdtemp(path.join(tmpdir(), 'radx-print-'));
const fileUrl = 'file:///' + input.replace(/\\/g, '/');

const proc = spawn(browser, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  fileUrl,
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findPage() {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      // browser is still starting
    }
    await sleep(120);
  }
  throw new Error('Browser did not expose a debugging target.');
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let nextId = 0;
    const events = new Map();

    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve: done, reject: fail } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? fail(new Error(msg.error.message)) : done(msg.result);
      } else if (msg.method) {
        const waiters = events.get(msg.method);
        if (waiters) {
          events.delete(msg.method);
          waiters.forEach((fn) => fn(msg.params));
        }
      }
    };

    ws.onerror = () => reject(new Error('Could not connect to the browser.'));
    ws.onopen = () => {
      resolve({
        send(method, params = {}) {
          const id = ++nextId;
          ws.send(JSON.stringify({ id, method, params }));
          return new Promise((done, fail) => pending.set(id, { resolve: done, reject: fail }));
        },
        once(method) {
          return new Promise((done) => {
            const list = events.get(method) ?? [];
            list.push(done);
            events.set(method, list);
          });
        },
        close() { ws.close(); },
      });
    };
  });
}

const footer = `
  <div style="width:100%;padding:0 12mm;font-family:'Segoe UI',Arial,sans-serif;font-size:8px;color:#8A8279;display:flex;justify-content:space-between;align-items:center;">
    <span>RADX &middot; offline announcements for campus</span>
    <span><span class="pageNumber"></span> / <span class="totalPages"></span></span>
  </div>`;

let cdp;
try {
  const page = await findPage();
  cdp = await connect(page.webSocketDebuggerUrl);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
  await sleep(900); // let fonts, QR grids and the print-only steps settle

  // A PDF that links to file:///C:/Users/... leaks the author's disk layout and is
  // dead on any other machine. Strip link targets in print; keep the label text.
  await cdp.send('Runtime.evaluate', {
    expression: `document.querySelectorAll('a[href]').forEach(function (a) {
      var href = a.getAttribute('href') || '';
      if (href.indexOf('file:') === 0 || /\\.html?$|\\.pdf$/i.test(href)) {
        a.removeAttribute('href');
      }
    });`,
  });

  const { data } = await cdp.send('Page.printToPDF', {
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<div></div>',
    footerTemplate: footer,
    paperWidth: 8.27,
    paperHeight: 11.69,
    marginTop: 0.43,
    marginBottom: 0.62,
    marginLeft: 0.47,
    marginRight: 0.47,
    preferCSSPageSize: false,
    scale: 0.95,
  });

  await writeFile(output, Buffer.from(data, 'base64'));
  console.log(`Wrote ${path.basename(output)} (${Math.round(Buffer.from(data, 'base64').length / 1024)} KB)`);
} finally {
  try { cdp?.close(); } catch { /* already gone */ }
  proc.kill();
  await sleep(300);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
