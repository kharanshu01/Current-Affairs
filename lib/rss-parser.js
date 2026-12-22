'use strict';

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
  inr: '₹',
  middot: '·',
  bull: '•'
};

function decodeEntities(input) {
  if (!input) return '';
  let str = String(input);
  // Decode up to twice for double-encoded RSS descriptions
  for (let i = 0; i < 2; i++) {
    const next = str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, code) => {
      if (code[0] === '#') {
        const isHex = code[1] === 'x' || code[1] === 'X';
        const num = parseInt(isHex ? code.slice(2) : code.slice(1), isHex ? 16 : 10);
        if (Number.isFinite(num) && num > 0 && num <= 0x10ffff) {
          try {
            return String.fromCodePoint(num);
          } catch {
            return match;
          }
        }
        return match;
      }
      const lower = code.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : match;
    });
    if (next === str) break;
    str = next;
  }
  return str;
}

function unwrapCdata(val) {
  if (!val) return '';
  return String(val).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function stripHtml(val) {
  if (!val) return '';
  const raw = decodeEntities(unwrapCdata(val));
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeHttpUrl(raw) {
  if (!raw) return '';
  const cleaned = decodeEntities(unwrapCdata(raw)).trim();
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

function getTagContent(block, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = block.match(re);
    if (match && match[1]) {
      return match[1];
    }
  }
  return '';
}

function getAttr(tagText, attrName) {
  const re = new RegExp(`${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tagText.match(re);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
}

function extractAtomLink(block) {
  const linkTags = block.match(/<link\b[^>]*\/?>/gi) || [];
  let fallback = '';
  for (const tag of linkTags) {
    const href = getAttr(tag, 'href');
    const rel = getAttr(tag, 'rel').toLowerCase();
    const type = getAttr(tag, 'type').toLowerCase();
    if (!href) continue;
    if ((rel === 'alternate' || !rel) && (!type || type.includes('html'))) {
      const ok = sanitizeHttpUrl(href);
      if (ok) return ok;
    }
    if (!fallback && (!rel || rel === 'alternate')) {
      fallback = sanitizeHttpUrl(href);
    }
  }
  return fallback;
}

function extractImage(block, htmlCandidates) {
  // 1. media:thumbnail or media:content
  const mediaTags = block.match(/<media:(?:thumbnail|content)\b[^>]*>/gi) || [];
  let bestMedia = '';
  let bestWidth = -1;
  for (const tag of mediaTags) {
    const medium = getAttr(tag, 'medium').toLowerCase();
    const type = getAttr(tag, 'type').toLowerCase();
    const url = sanitizeHttpUrl(getAttr(tag, 'url'));
    if (!url) continue;
    if (medium && medium !== 'image' && !type.startsWith('image/')) continue;
    const width = parseInt(getAttr(tag, 'width'), 10) || 0;
    if (width >= bestWidth) {
      bestWidth = width;
      bestMedia = url;
    }
  }
  if (bestMedia) return bestMedia;

  // 2. enclosure
  const enclosures = block.match(/<enclosure\b[^>]*>/gi) || [];
  for (const tag of enclosures) {
    const type = getAttr(tag, 'type').toLowerCase();
    const url = sanitizeHttpUrl(getAttr(tag, 'url'));
    if (url && (type.startsWith('image/') || /\.(jpe?g|png|webp|avif)(\?|$)/i.test(url))) {
      return url;
    }
  }

  // 3. inline <img src="..."> from description / content:encoded
  for (const html of htmlCandidates) {
    if (!html) continue;
    const decoded = decodeEntities(unwrapCdata(html));
    const imgMatches = decoded.match(/<img\b[^>]+src\s*=\s*(?:"([^"]+)"|'([^']+)')/gi) || [];
    for (const imgTag of imgMatches) {
      const src = getAttr(imgTag, 'src');
      const url = sanitizeHttpUrl(src);
      if (!url) continue;
      if (/tracking|pixel|1x1|feedburner|doubleclick|spacer|badge|icon/i.test(url)) continue;
      return url;
    }
  }
  return '';
}

function parseDate(raw) {
  if (!raw) return null;
  const clean = stripHtml(raw);
  const ts = Date.parse(clean);
  if (Number.isFinite(ts)) return ts;
  return null;
}

function parseFeed(xmlText) {
  if (!xmlText || typeof xmlText !== 'string') return [];

  const items = [];
  const isRss = /<item[\s>]/i.test(xmlText);
  const blockRegex = isRss ? /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi : /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi;

  let match;
  while ((match = blockRegex.exec(xmlText)) !== null) {
    const block = match[1];
    const title = stripHtml(getTagContent(block, ['title']));
    if (!title || title.length < 6) continue;

    let url = '';
    if (isRss) {
      url = sanitizeHttpUrl(getTagContent(block, ['link']));
      if (!url) {
        const guid = getTagContent(block, ['guid']);
        if (/^https?:\/\//i.test(stripHtml(guid))) url = sanitizeHttpUrl(guid);
      }
      if (!url) url = extractAtomLink(block);
    } else {
      url = extractAtomLink(block) || sanitizeHttpUrl(getTagContent(block, ['id']));
    }
    if (!url) continue;

    const rawDesc = getTagContent(block, ['description', 'summary']);
    const rawContent = getTagContent(block, ['content:encoded', 'content']);
    const cleanDesc = stripHtml(rawDesc);
    const cleanContent = stripHtml(rawContent);

    // Choose the richer snippet without huge article dumps
    let summary = cleanDesc || cleanContent || '';
    if (summary.length < 60 && cleanContent.length > summary.length) {
      summary = cleanContent;
    }
    summary = summary
      .replace(/^The post .+ appeared first on .+\.$/i, '')
      .replace(/Read more(?:\.{3}|…)?$/i, '')
      .replace(/Continue reading(?:\.{3}|…)?$/i, '')
      .trim();

    if (summary.length > 420) {
      const cut = summary.slice(0, 415);
      const lastSpace = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(' '));
      summary = (lastSpace > 240 ? cut.slice(0, lastSpace) : cut).trim() + '…';
    }

    const rawDate = getTagContent(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const ts = parseDate(rawDate) || Date.now();

    const image = extractImage(block, [rawContent, rawDesc]);
    const author = stripHtml(getTagContent(block, ['dc:creator', 'author']))
      .replace(/\([^)]*\)/g, '')
      .replace(/<[^>]+>/g, '')
      .trim()
      .slice(0, 60);

    // Collect RSS categories as raw tags
    const catTags = [];
    const catRe = /<category(?:\s[^>]*)?>([\s\S]*?)<\/category>|<category\b[^>]*term\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let cm;
    while ((cm = catRe.exec(block)) !== null && catTags.length < 4) {
      const val = stripHtml(cm[1] || cm[2] || cm[3] || '');
      if (val && val.length >= 2 && val.length <= 28) catTags.push(val);
    }

    items.push({
      title: title.slice(0, 220),
      summary: summary || 'Open the full report from the source for complete context and updates.',
      url,
      image,
      publishedAt: new Date(ts).toISOString(),
      publishedMs: ts,
      author,
      rawTags: catTags
    });
  }

  return items;
}

module.exports = {
  parseFeed,
  stripHtml,
  decodeEntities,
  sanitizeHttpUrl
};
