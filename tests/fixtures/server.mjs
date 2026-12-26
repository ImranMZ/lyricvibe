/**
 * Tiny static fixture server for the Playwright E2E suite (no dependencies).
 *   GET /                    -> 302 /player.html?lvxTest=1
 *   GET /player.html         -> tests/fixtures/player.html
 *   GET /tone-60s.wav        -> tests/fixtures/tone-60s.wav (supports HTTP Range for seeking)
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);

const FILES = {
  '/player.html': { file: 'player.html', type: 'text/html; charset=utf-8' },
  '/tone-60s.wav': { file: 'tone-60s.wav', type: 'audio/wav' },
};

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m) return null;
  const hasStart = m[1] !== '';
  const hasEnd = m[2] !== '';
  if (!hasStart && !hasEnd) return null;
  let start;
  let end;
  if (!hasStart) {
    // Suffix range: last N bytes.
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = hasEnd ? Number(m[2]) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start > end || start >= size) return { unsatisfiable: true };
  end = Math.min(end, size - 1);
  return { start, end };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
    if (url.pathname === '/') {
      res.writeHead(302, { Location: '/player.html?lvxTest=1', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    const entry = FILES[url.pathname];
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
      return;
    }
    const filePath = path.join(root, entry.file);
    const info = await stat(filePath);
    const size = info.size;
    const baseHeaders = {
      'Content-Type': entry.type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    };

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const range = parseRange(rangeHeader, size);
      if (range && range.unsatisfiable) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      if (range) {
        const length = range.end - range.start + 1;
        res.writeHead(206, {
          ...baseHeaders,
          'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
          'Content-Length': length,
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const data = await readFile(filePath);
        res.end(data.subarray(range.start, range.end + 1));
        return;
      }
    }

    res.writeHead(200, { ...baseHeaders, 'Content-Length': size });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const data = await readFile(filePath);
    res.end(data);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Fixture server error: ${err instanceof Error ? err.message : String(err)}`);
  }
});

server.listen(port, host, () => {
  console.log(`[fixture] serving http://${host}:${port}/player.html?lvxTest=1`);
});
