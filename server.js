'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns').promises;
const net = require('node:net');

const { CATEGORIES, getSources, setSourceEnabled, addCustomSource, removeCustomSource } = require('./lib/sources');
const {
  getBrief,
  refreshBrief,
  listSnapshotDates,
  getSourceHealthMap,
  formatBriefAsMarkdown,
  invalidateCache
} = require('./lib/aggregator');
const { parseFeed } = require('./lib/rss-parser');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const PUBLIC_DIR = path.resolve(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        req.destroy();
        reject(new Error('Request payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::') return true;
    if (low.startsWith('fc') || low.startsWith('fd')) return true;
    if (low.startsWith('fe80:')) return true;
    if (low.startsWith('::ffff:')) return isPrivateIp(low.slice(7));
    return false;
  }
  return true;
}

async function validateExternalFeedUrl(urlString) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error('Please enter a valid RSS/Atom feed URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// feed URLs are allowed.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error('Local or internal hostnames cannot be added as news sources.');
  }
  if (net.isIP(hostname) && isPrivateIp(hostname)) {
    throw new Error('Private IP addresses cannot be added as news sources.');
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length || records.some((r) => isPrivateIp(r.address))) {
      throw new Error('Feed URL must resolve to a public internet address.');
    }
  } catch (err) {
    if (err.message.includes('public internet')) throw err;
    throw new Error('Could not resolve feed hostname.');
  }

  // Test-fetch the feed to ensure it actually contains RSS/Atom items
  const res = await fetch(parsed.href, {
    signal: AbortSignal.timeout(7000),
    headers: { 'User-Agent': 'MeridianDailyBrief/1.0' }
  });
  if (!res.ok) {
    throw new Error(`Feed responded with HTTP ${res.status}.`);
  }
  const text = await res.text();
  const items = parseFeed(text);
  if (!items.length) {
    throw new Error('URL did not return valid RSS or Atom news items.');
  }
  return { url: parsed.href, count: items.length };
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    res.writeHead(400);
    return res.end('Bad Request');
  }
  const filePath = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // SPA fallback to index.html for unknown non-API paths without extension
      if (!path.extname(rel)) {
        const idx = path.join(PUBLIC_DIR, 'index.html');
        fs.readFile(idx, (e2, data) => {
          if (e2) {
            res.writeHead(404);
            return res.end('Not Found');
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(data);
        });
        return;
      }
      res.writeHead(404);
      return res.end('Not Found');
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, time: new Date().toISOString() });
    }

    if (pathname === '/api/categories' && method === 'GET') {
      return sendJson(res, 200, { categories: CATEGORIES });
    }

    if (pathname === '/api/brief' && method === 'GET') {
      const refresh = url.searchParams.get('refresh') === '1';
      const windowKey = url.searchParams.get('window') || '24h';
      const dateKey = url.searchParams.get('date') || '';
      const validWindow = ['24h', '48h', '7d'].includes(windowKey) ? windowKey : '24h';
      const brief = await getBrief({ refresh, windowKey: validWindow, dateKey });
      return sendJson(res, 200, { categories: CATEGORIES, ...brief });
    }

    if (pathname === '/api/snapshots' && method === 'GET') {
      return sendJson(res, 200, { dates: listSnapshotDates() });
    }

    if (pathname === '/api/export' && method === 'GET') {
      const dateKey = url.searchParams.get('date') || '';
      const savedParam = url.searchParams.get('saved') || '';
      const savedIds = savedParam ? savedParam.split(',').filter(Boolean).slice(0, 100) : [];
      const brief = await getBrief({ refresh: false, windowKey: '24h', dateKey });
      const md = formatBriefAsMarkdown(brief, savedIds);
      const filename = `meridian-brief-${brief.meta.dateKey}.md`;
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(md);
    }

    if (pathname === '/api/sources' && method === 'GET') {
      const healthMap = getSourceHealthMap();
      const sources = getSources().map((s) => ({
        ...s,
        health: healthMap.get(s.id) || null
      }));
      return sendJson(res, 200, { sources });
    }

    if (pathname === '/api/sources' && method === 'POST') {
      const body = await readJsonBody(req);
      const validated = await validateExternalFeedUrl(body.url);
      const created = addCustomSource({
        name: body.name,
        url: validated.url,
        category: body.category
      });
      invalidateCache();
      return sendJson(res, 201, { source: created, verifiedItems: validated.count });
    }

    const sourceMatch = pathname.match(/^\/api\/sources\/([a-zA-Z0-9_-]+)$/);
    if (sourceMatch) {
      const id = sourceMatch[1];
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const updated = setSourceEnabled(id, Boolean(body.enabled));
        if (!updated) return sendJson(res, 404, { error: 'Source not found' });
        invalidateCache();
        return sendJson(res, 200, { source: updated });
      }
      if (method === 'DELETE') {
        const ok = removeCustomSource(id);
        if (!ok) return sendJson(res, 404, { error: 'Custom source not found' });
        invalidateCache();
        return sendJson(res, 200, { deleted: true });
      }
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'API route not found' });
    }

    if (method === 'GET' || method === 'HEAD') {
      return serveStatic(req, res, pathname);
    }

    res.writeHead(405);
    res.end('Method Not Allowed');
  } catch (err) {
    console.error(`[server] ${method} ${pathname} error:`, err.message);
    sendJson(res, 400, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Meridian Daily Current Affairs running at http://${HOST}:${PORT}`);
  // Warm up cache immediately in the background
  refreshBrief()
    .then((b) => console.log(`[warmup] Loaded ${b.meta.totalArticles} stories from ${b.meta.sourceStats.ok}/${b.meta.sourceStats.total} sources.`))
    .catch((e) => console.warn(`[warmup] Initial fetch warning: ${e.message}`));

  // Refresh every 15 minutes to keep snapshots current
  setInterval(() => {
    refreshBrief().catch((e) => console.warn('[scheduler] Refresh warning:', e.message));
  }, 15 * 60 * 1000).unref();
});
