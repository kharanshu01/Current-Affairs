'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { CATEGORIES, DATA_DIR, getSources } = require('./sources');
const { parseFeed } = require('./rss-parser');

const SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const FETCH_TIMEOUT_MS = 7500;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'had', 'were', 'was',
  'are', 'will', 'would', 'could', 'should', 'about', 'after', 'over', 'into', 'than', 'then',
  'they', 'their', 'there', 'them', 'what', 'when', 'where', 'which', 'while', 'who', 'whom',
  'whose', 'why', 'how', 'also', 'more', 'most', 'some', 'such', 'only', 'just', 'like', 'even',
  'back', 'been', 'being', 'between', 'both', 'says', 'said', 'say', 'new', 'news', 'latest',
  'today', 'live', 'updates', 'update', 'report', 'reports', 'amid', 'near', 'next', 'week',
  'year', 'years', 'month', 'months', 'days', 'time', 'first', 'last', 'high', 'down', 'home',
  'make', 'made', 'take', 'takes', 'taken', 'know', 'here', 'your', 'our', 'you', 'its', 'his',
  'her', 'she', 'him', 'not', 'but', 'all', 'any', 'can', 'may', 'out', 'off', 'one', 'two',
  'three', 'four', 'five', 'before', 'during', 'under', 'against', 'through', 'still', 'now',
  'look', 'watch', 'video', 'read', 'full', 'story', 'ahead', 'set', 'get', 'gets', 'got',
  'show', 'shows', 'need', 'needs', 'world', 'global', 'national', 'international', 'india',
  'indian', 'bbc', 'hindu', 'times', 'mint', 'npr', 'verge', 'could', 'plan', 'plans', 'deal',
  'talk', 'talks', 'call', 'calls', 'top', 'big', 'key', 'best', 'part', 'case', 'help',
  'way', 'long', 'good', 'well', 'much', 'very', 'many', 'want', 'wants', 'will', 'won', 'didn',
  'doesn', 'isn', 'aren', 'wasn', 'weren', 'via', 'per', 'use', 'used', 'using', 'into', 'onto'
]);

const ENTITY_WHITELIST = new Set([
  'ai', 'un', 'eu', 'us', 'uk', 'rbi', 'imf', 'who', 'nato', 'isro', 'nasa', 'gdp', 'cpi',
  'fed', 'ipo', 'ev', '5g', 'g7', 'g20', 'wto', 'sebi', 'upsc', 'supreme', 'cop'
]);

let cachedBrief = null;
let lastSourceHealth = [];
let inflightPromise = null;

function ensureSnapshotsDir() {
  if (!fs.existsSync(SNAPSHOTS_DIR)) {
    fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
  }
}

function getDateKey(date = new Date()) {
  // IST-aligned date key for user convenience; safe fallback to UTC ISO date
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function getEditionDateLabel(dateKey) {
  try {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC'
    }).format(dt);
  } catch {
    return dateKey;
  }
}

function canonicalizeUrl(url) {
  try {
    const u = new URL(url);
    const dropParams = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref', 'fbclid', 'gclid', 'ocid', 'at_medium', 'at_campaign'];
    for (const p of dropParams) u.searchParams.delete(p);
    u.hash = '';
    let pathName = u.pathname.replace(/\/+$/, '');
    if (!pathName) pathName = '/';
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${pathName}${u.search}`;
  } catch {
    return String(url || '').toLowerCase().trim();
  }
}

function tokenizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => (w.length >= 3 || ENTITY_WHITELIST.has(w)) && !STOPWORDS.has(w));
}

function clusterSimilarity(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return { match: false, score: 0 };
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap++;
  }
  const union = setA.size + setB.size - overlap;
  const minSize = Math.min(setA.size, setB.size);
  const jaccard = union === 0 ? 0 : overlap / union;
  const overlapCoeff = minSize === 0 ? 0 : overlap / minSize;
  const match = jaccard >= 0.42 || (overlap >= 3 && overlapCoeff >= 0.6);
  return { match, score: Math.max(jaccard, overlapCoeff * 0.85) };
}

function makeArticleId(url) {
  return crypto.createHash('sha1').update(url).digest('hex').slice(0, 12);
}

function estimateReadMinutes(title, summary) {
  const words = `${title} ${summary}`.split(/\s+/).filter(Boolean).length;
  // Assume users skim summary or open full piece (~3-5 min estimate based on richness)
  return Math.max(1, Math.min(6, Math.round(words / 28) + 1));
}

function extractTagsFromItem(item) {
  const tokens = tokenizeTitle(`${item.title}`);
  const seen = new Set();
  const tags = [];
  for (const raw of item.rawTags || []) {
    const clean = raw.trim();
    if (!clean || clean.length < 2 || clean.length > 22) continue;
    const low = clean.toLowerCase();
    if (seen.has(low) || STOPWORDS.has(low)) continue;
    seen.add(low);
    tags.push(clean);
    if (tags.length >= 2) break;
  }
  for (const t of tokens) {
    if (tags.length >= 3) break;
    if (t.length < 4 && !ENTITY_WHITELIST.has(t)) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    tags.push(ENTITY_WHITELIST.has(t) ? t.toUpperCase() : t.charAt(0).toUpperCase() + t.slice(1));
  }
  return tags.slice(0, 3);
}

function extractHighlights(article) {
  const raw = `${article.summary || ''}`.replace(/\s+/g, ' ').trim();
  if (!raw || raw.length < 45) {
    return [`Published by ${article.sourceName} under ${CATEGORY_MAP[article.category]?.label || article.category}.`];
  }
  const sentences = raw
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 22);
  if (sentences.length >= 2) return sentences.slice(0, 3);
  return [raw];
}

function scoreImportance(article, nowMs) {
  const ageHours = Math.max(0, (nowMs - article.publishedMs) / (1000 * 60 * 60));
  // Recency decay over 72h
  const recencyScore = ageHours <= 3 ? 40 : ageHours <= 8 ? 34 : ageHours <= 16 ? 27 : ageHours <= 24 ? 22 : ageHours <= 48 ? 14 : 6;
  // Cross-source coverage signal
  const clusterBoost = Math.min(35, (article.clusterSize - 1) * 14);
  // Media + summary richness
  const mediaBoost = article.image ? 8 : 0;
  const summaryBoost = article.summary && article.summary.length > 100 ? 6 : 0;
  // Flagship authority slight weighting for tie-breaking
  const tierSources = new Set(['BBC News', 'The Hindu', 'UN News', 'WHO', 'NASA', 'NPR', 'Al Jazeera', 'Mint', 'The Indian Express']);
  const sourceBoost = tierSources.has(article.sourceName) ? 5 : 2;
  return recencyScore + clusterBoost + mediaBoost + summaryBoost + sourceBoost;
}


function classifyUPSC(article) {
  const text = `${article.title || ''} ${article.summary || ''} ${(article.tags || []).join(' ')}`.toLowerCase();

  const rules = [
    {
      paper: 'GS-I',
      topics: [
        'history', 'ancient india', 'medieval india', 'freedom struggle',
        'culture', 'heritage', 'geography', 'climate geography', 'society',
        'इतिहास', 'प्राचीन भारत', 'मध्यकालीन भारत', 'स्वतंत्रता संग्राम',
        'संस्कृति', 'विरासत', 'भूगोल', 'जलवायु', 'समाज', 'जनजाति',
        'जनसंख्या', 'शहरीकरण'
      ]
    },
    {
      paper: 'GS-II',
      topics: [
        'constitution', 'supreme court', 'parliament', 'government',
        'governance', 'policy', 'election', 'international relations',
        'foreign policy', 'bilateral', 'united nations', 'rights', 'welfare',
        'संविधान', 'सर्वोच्च न्यायालय', 'सुप्रीम कोर्ट', 'संसद',
        'सरकार', 'शासन', 'नीति', 'चुनाव', 'निर्वाचन', 'अंतरराष्ट्रीय संबंध',
        'विदेश नीति', 'संयुक्त राष्ट्र', 'अधिकार', 'कल्याण',
        'लोकसभा', 'राज्यसभा', 'न्यायपालिका', 'पंचायती राज',
        'संघवाद', 'सामाजिक न्याय'
      ]
    },
    {
      paper: 'GS-III',
      topics: [
        'economy', 'gdp', 'inflation', 'budget', 'banking', 'agriculture',
        'technology', 'artificial intelligence', 'science', 'space',
        'environment', 'biodiversity', 'disaster', 'cybersecurity',
        'defence', 'energy', 'infrastructure',
        'अर्थव्यवस्था', 'जीडीपी', 'मुद्रास्फीति', 'महंगाई', 'बजट',
        'बैंकिंग', 'कृषि', 'किसान', 'प्रौद्योगिकी', 'तकनीक',
        'कृत्रिम बुद्धिमत्ता', 'विज्ञान', 'अंतरिक्ष', 'पर्यावरण',
        'जैव विविधता', 'आपदा', 'साइबर सुरक्षा', 'रक्षा',
        'ऊर्जा', 'बुनियादी ढांचा', 'नवीकरणीय ऊर्जा',
        'जलवायु परिवर्तन', 'प्रदूषण', 'अर्थव्यवस्था'
      ]
    },
    {
      paper: 'GS-IV',
      topics: [
        'ethics', 'integrity', 'probity', 'transparency',
        'accountability', 'corruption', 'empathy', 'emotional intelligence',
        'नैतिकता', 'ईमानदारी', 'सत्यनिष्ठा', 'पारदर्शिता',
        'जवाबदेही', 'भ्रष्टाचार', 'सहानुभूति', 'भावनात्मक बुद्धिमत्ता',
        'लोक सेवा मूल्य', 'नैतिक मूल्य', 'कर्तव्यनिष्ठा'
      ]
    }
  ];

  const matchedPapers = rules
    .filter(rule => rule.topics.some(topic => text.includes(topic)))
    .map(rule => rule.paper);

  const prelimsRelevant = matchedPapers.length > 0;

  return {
    relevant: prelimsRelevant,
    papers: matchedPapers,
    prelims: prelimsRelevant,
    mains: matchedPapers.length > 0
  };
}
function clusterAndDedupe(rawItems, nowMs) {
  // Sort newest first so the primary item of a cluster is fresh
  rawItems.sort((a, b) => b.publishedMs - a.publishedMs);

  const seenUrls = new Set();
  const clusters = [];

  for (const item of rawItems) {
    const canon = canonicalizeUrl(item.url);
    if (seenUrls.has(canon)) continue;
    seenUrls.add(canon);

    const tokens = tokenizeTitle(item.title);
    let matchedCluster = null;

    // Only compare against recent clusters for speed & precision
    let bestScore = 0;
    for (let i = 0; i < Math.min(clusters.length, 240); i++) {
      const c = clusters[i];

    // Never merge articles from different languages
    if ((c.primary.language || 'en') !== (item.language || 'en')) continue;

    if (Math.abs(c.primary.publishedMs - item.publishedMs) > 48 * 60 * 60 * 1000) continue;
      const sim = clusterSimilarity(tokens, c.tokens);
      if (sim.match && sim.score > bestScore) {
        bestScore = sim.score;
        matchedCluster = c;
      }
    }

    if (matchedCluster) {
      // Avoid listing duplicate report from exact same publisher inside related
      const sameSource = matchedCluster.sources.has(item.sourceName);
      if (!sameSource) {
        matchedCluster.sources.add(item.sourceName);
        matchedCluster.related.push({
          title: item.title,
          url: item.url,
          sourceName: item.sourceName,
          sourceBadge: item.sourceBadge,
          publishedAt: item.publishedAt
        });
      }
      // Prefer item with image or richer summary as primary; preserve richer summary across cluster
      const cur = matchedCluster.primary;
      const isFallbackSummary = (s) => !s || /^Open the full report from the source/i.test(s);
      const shouldReplace =
        (!cur.image && item.image) ||
        (cur.image === item.image && item.summary.length > cur.summary.length + 50);
      if (shouldReplace && item.publishedMs >= cur.publishedMs - 6 * 60 * 60 * 1000) {
        const mergedSummary = isFallbackSummary(item.summary) && !isFallbackSummary(cur.summary)
          ? cur.summary
          : item.summary;
        matchedCluster.primary = { ...item, summary: mergedSummary };
        matchedCluster.tokens = tokens;
      } else if (isFallbackSummary(cur.summary) && !isFallbackSummary(item.summary)) {
        matchedCluster.primary = { ...cur, summary: item.summary };
      }
    } else {
      clusters.push({
        primary: item,
        tokens,
        sources: new Set([item.sourceName]),
        related: []
      });
    }
  }

  return clusters.map((c) => {
    const art = c.primary;
    const article = {
      id: makeArticleId(art.url),
      title: art.title,
      summary: art.summary,
      url: art.url,
      image: art.image,
      sourceId: art.sourceId,
      sourceName: art.sourceName,
      sourceEdition: art.sourceEdition,
      sourceBadge: art.sourceBadge,
      category: art.category,
      language: art.language || 'en',
      categoryLabel: CATEGORY_MAP[art.category]?.label || art.category,
      publishedAt: art.publishedAt,
      publishedMs: art.publishedMs,
      author: art.author,
      readMinutes: estimateReadMinutes(art.title, art.summary),
      clusterSize: c.sources.size,
      related: c.related.slice(0, 4),
      tags: extractTagsFromItem(art),
      highlights: extractHighlights(art),
      upsc: classifyUPSC({
      ...art,
      tags: extractTagsFromItem(art)
      })
    };
    article.importance = scoreImportance(article, nowMs);
    return article;
  });
}

function extractTrendingTopics(articles) {
  const counts = new Map();
  const displayForms = new Map();

  for (const art of articles) {
    const seenInArt = new Set();
    // Use capitalized words/acronyms & clean tokens from title
    const rawWords = art.title.replace(/[^a-zA-Z0-9\s-]/g, ' ').split(/\s+/);
    for (const rw of rawWords) {
      if (!rw) continue;
      const low = rw.toLowerCase();
      if (STOPWORDS.has(low)) continue;
      if (low.length < 4 && !ENTITY_WHITELIST.has(low)) continue;
      if (/^\d+$/.test(low)) continue;
      if (seenInArt.has(low)) continue;
      seenInArt.add(low);

      counts.set(low, (counts.get(low) || 0) + 1);
      if (!displayForms.has(low)) {
        const isAcronym = rw.length <= 5 && rw === rw.toUpperCase();
        displayForms.set(low, isAcronym ? rw : rw.charAt(0).toUpperCase() + rw.slice(1).toLowerCase());
      }
    }
  }

  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([key, count]) => ({
      term: displayForms.get(key) || key,
      query: key,
      count
    }));
}

function buildDigest(articles) {
  const beats = ['india', 'world', 'economy', 'tech', 'science', 'health', 'sports'];
  const picked = [];
  const usedIds = new Set();

  // First pass: pick top ranked story from each beat
  for (const beat of beats) {
    const best = articles.find((a) => a.category === beat && !usedIds.has(a.id));
    if (best) {
      usedIds.add(best.id);
      picked.push({
        id: best.id,
        category: best.category,
        categoryLabel: best.categoryLabel,
        title: best.title,
        sourceName: best.sourceName,
        publishedAt: best.publishedAt,
        clusterSize: best.clusterSize
      });
    }
  }

  // Fill up to 8 with highest overall remaining
  for (const a of articles) {
    if (picked.length >= 8) break;
    if (usedIds.has(a.id)) continue;
    usedIds.add(a.id);
    picked.push({
      id: a.id,
      category: a.category,
      categoryLabel: a.categoryLabel,
      title: a.title,
      sourceName: a.sourceName,
      publishedAt: a.publishedAt,
      clusterSize: a.clusterSize
    });
  }
  return picked;
}

function buildQuiz(articles) {
  const questions = [];
  const pool = articles.slice(0, 40);
  const allCategories = CATEGORIES.filter((c) => c.id !== 'all');
  const uniqueSources = [...new Set(pool.map((a) => a.sourceName))];

  // Pick up to 6 diverse articles for recall questions
  const usedIds = new Set();
  const pickNext = (predicate) => {
    const found = pool.find((a) => !usedIds.has(a.id) && predicate(a));
    if (found) usedIds.add(found.id);
    return found || null;
  };

  // Type 1: Category recognition (4 questions)
  for (let i = 0; i < 4; i++) {
    const art = pickNext((a) => a.title.length >= 28 && a.title.length <= 130);
    if (!art) break;
    const correctLabel = CATEGORY_MAP[art.category]?.label || art.category;
    const distractors = allCategories
      .filter((c) => c.id !== art.category)
      .sort(() => 0.5 - Math.random())
      .slice(0, 3)
      .map((c) => c.label);
    const options = [correctLabel, ...distractors].sort((a, b) => a.localeCompare(b));
    questions.push({
      id: `q-cat-${art.id}`,
      articleId: art.id,
      type: 'Beat Check',
      prompt: `Which current affairs beat covers this headline?`,
      headline: art.title,
      options,
      answer: correctLabel,
      explanation: `Reported by ${art.sourceName} under ${correctLabel}. ${art.highlights[0] || ''}`.trim()
    });
  }

  // Type 2: Source match (2 questions)
  if (uniqueSources.length >= 4) {
    for (let i = 0; i < 2; i++) {
      const art = pickNext((a) => a.clusterSize === 1 && a.title.length >= 24);
      if (!art) break;
      const distractors = uniqueSources
        .filter((s) => s !== art.sourceName)
        .sort(() => 0.5 - Math.random())
        .slice(0, 3);
      const options = [art.sourceName, ...distractors].sort((a, b) => a.localeCompare(b));
      questions.push({
        id: `q-src-${art.id}`,
        articleId: art.id,
        type: 'Source Match',
        prompt: `Which outlet filed this briefing item?`,
        headline: art.title,
        options,
        answer: art.sourceName,
        explanation: `Published under ${art.categoryLabel} by ${art.sourceName}.`
      });
    }
  }

  // Type 3: Headline clue recall (2 questions using summary with keyword hint)
  for (let i = 0; i < 2; i++) {
    const art = pickNext((a) => a.summary && a.summary.length > 90 && !a.summary.includes('Open the full report'));
    if (!art) break;
    const wrongHeadlines = pool
      .filter((a) => a.id !== art.id && a.category !== art.category)
      .sort(() => 0.5 - Math.random())
      .slice(0, 3)
      .map((a) => a.title);
    if (wrongHeadlines.length < 3) break;
    const options = [art.title, ...wrongHeadlines].sort(() => 0.5 - Math.random());
    questions.push({
      id: `q-sum-${art.id}`,
      articleId: art.id,
      type: 'Briefing Match',
      prompt: `Which headline matches this briefing excerpt?`,
      headline: `“${art.summary.slice(0, 190)}${art.summary.length > 190 ? '…' : ''}”`,
      options,
      answer: art.title,
      explanation: `Correct headline from ${art.sourceName} (${art.categoryLabel}).`
    });
  }

  return questions.slice(0, 8);
}

async function fetchSingleSource(source) {
  const started = Date.now();
  try {
    const res = await fetch(source.url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*'
      }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const xml = await res.text();
    const parsed = parseFeed(xml);
    // Keep top 22 freshest items per source to balance across publishers
    const trimmed = parsed
      .sort((a, b) => b.publishedMs - a.publishedMs)
      .slice(0, 22)
      .map((item) => ({
        ...item,
        sourceId: source.id,
        sourceName: source.name,
        sourceEdition: source.edition,
        sourceBadge: source.badge,
        category: source.category,
        language: source.language || 'en'
      }));

    return {
      ok: true,
      sourceId: source.id,
      name: source.name,
      edition: source.edition,
      category: source.category,
      count: trimmed.length,
      latencyMs: Date.now() - started,
      error: null,
      items: trimmed
    };
  } catch (err) {
    return {
      ok: false,
      sourceId: source.id,
      name: source.name,
      edition: source.edition,
      category: source.category,
      count: 0,
      latencyMs: Date.now() - started,
      error: err.name === 'TimeoutError' ? 'Timed out' : String(err.message || 'Fetch failed').slice(0, 80),
      items: []
    };
  }
}

function saveSnapshot(brief) {
  try {
    ensureSnapshotsDir();
    const filePath = path.join(SNAPSHOTS_DIR, `${brief.meta.dateKey}.json`);
    const slimBrief = {
      ...brief,
      articles: brief.articles.slice(0, 140)
    };
    fs.writeFileSync(filePath, JSON.stringify(slimBrief), 'utf8');
  } catch (err) {
    console.error('[snapshot] Failed to save snapshot:', err.message);
  }
}

function listSnapshotDates() {
  ensureSnapshotsDir();
  try {
    return fs
      .readdirSync(SNAPSHOTS_DIR)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .map((f) => f.replace(/\.json$/, ''))
      .sort((a, b) => b.localeCompare(a));
  } catch {
    return [];
  }
}

function loadSnapshot(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey || '')) return null;
  const filePath = path.join(SNAPSHOTS_DIR, `${dateKey}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (parsed && parsed.meta) {
      parsed.meta.isSnapshot = true;
      parsed.meta.availableDates = listSnapshotDates();
    }
    return parsed;
  } catch {
    return null;
  }
}

async function refreshBrief() {
  if (inflightPromise) return inflightPromise;

  inflightPromise = (async () => {
    const nowMs = Date.now();
    const enabledSources = getSources().filter((s) => s.enabled);

    const results = await Promise.all(enabledSources.map((s) => fetchSingleSource(s)));
    lastSourceHealth = results.map(({ items, ...health }) => health);

    const allItems = results.flatMap((r) => r.items);
    const maxAgeMs = 8 * 24 * 60 * 60 * 1000; // Keep up to ~8 days for the "This Week" window
    const freshItems = allItems.filter((item) => {
      // Guard against obviously broken future dates (>2h ahead)
      if (item.publishedMs > nowMs + 2 * 60 * 60 * 1000) {
        item.publishedMs = nowMs;
        item.publishedAt = new Date(nowMs).toISOString();
      }
      return nowMs - item.publishedMs <= maxAgeMs;
    });

    const clustered = clusterAndDedupe(freshItems, nowMs);
    clustered.sort((a, b) => b.importance - a.importance || b.publishedMs - a.publishedMs);

    const dateKey = getDateKey(new Date(nowMs));
    const okCount = results.filter((r) => r.ok).length;
    const failedCount = results.length - okCount;

    // Pick a compelling lead story prioritizing cross-source coverage & image
    const leadCandidate =
      clustered.find((a) => a.image && a.clusterSize > 1 && a.publishedMs > nowMs - 24 * 60 * 60 * 1000) ||
      clustered.find((a) => a.image && (a.category === 'world' || a.category === 'india' || a.category === 'economy') && a.publishedMs > nowMs - 24 * 60 * 60 * 1000) ||
      clustered.find((a) => a.image) ||
      clustered[0] ||
      null;

    const categoryCounts = { all: clustered.length };
    for (const c of CATEGORIES) {
      if (c.id !== 'all') categoryCounts[c.id] = 0;
    }
    for (const a of clustered) {
      categoryCounts[a.category] = (categoryCounts[a.category] || 0) + 1;
    }

    const brief = {
      meta: {
        generatedAt: new Date(nowMs).toISOString(),
        dateKey,
        editionDateLabel: getEditionDateLabel(dateKey),
        totalArticles: clustered.length,
        sourceStats: {
          total: results.length,
          ok: okCount,
          failed: failedCount
        },
        categoryCounts,
        isSnapshot: false,
        availableDates: listSnapshotDates()
      },
      lead: leadCandidate,
      digest: buildDigest(clustered),
      trendingTopics: extractTrendingTopics(clustered.slice(0, 120)),
      articles: clustered.slice(0, 220),
      quiz: buildQuiz(clustered)
    };

    if (clustered.length > 0) {
      saveSnapshot(brief);
      brief.meta.availableDates = listSnapshotDates();
    }

    cachedBrief = brief;
    return brief;
  })().finally(() => {
    inflightPromise = null;
  });

  return inflightPromise;
}

function filterBriefByWindow(brief, windowKey) {
  if (!brief || !Array.isArray(brief.articles)) return brief;
  if (!windowKey || windowKey === '7d') return brief;

  const refMs = Date.parse(brief.meta?.generatedAt) || Date.now();
  const limitHours = windowKey === '24h' ? 24 : windowKey === '48h' ? 48 : 168;
  const cutoffMs = refMs - limitHours * 60 * 60 * 1000;

  const filtered = brief.articles.filter((a) => (a.publishedMs || Date.parse(a.publishedAt) || 0) >= cutoffMs);
  const articles = filtered.length >= 6 ? filtered : brief.articles;

  const categoryCounts = { all: articles.length };
  for (const c of CATEGORIES) {
    if (c.id !== 'all') categoryCounts[c.id] = 0;
  }
  for (const a of articles) {
    categoryCounts[a.category] = (categoryCounts[a.category] || 0) + 1;
  }

  const lead =
    articles.find((a) => a.id === brief.lead?.id) ||
    articles.find((a) => a.image) ||
    articles[0] ||
    null;

  return {
    ...brief,
    meta: {
      ...brief.meta,
      window: windowKey,
      totalArticles: articles.length,
      categoryCounts
    },
    lead,
    digest: buildDigest(articles),
    trendingTopics: extractTrendingTopics(articles.slice(0, 100)),
    articles
  };
}

async function getBrief({ refresh = false, windowKey = '24h', dateKey = '' } = {}) {
  const todayKey = getDateKey();

  // Historical snapshot requested
  if (dateKey && dateKey !== todayKey) {
    const snap = loadSnapshot(dateKey);
    if (snap) return filterBriefByWindow(snap, '7d');
  }

  const isStale = !cachedBrief || Date.now() - Date.parse(cachedBrief.meta.generatedAt) > CACHE_TTL_MS;
  if (refresh || isStale) {
    try {
      await refreshBrief();
    } catch (err) {
      console.error('[aggregator] Refresh failed:', err.message);
      if (!cachedBrief) {
        const fallback = loadSnapshot(todayKey) || loadSnapshot(listSnapshotDates()[0]);
        if (fallback) return filterBriefByWindow(fallback, windowKey);
        throw err;
      }
    }
  }

  return filterBriefByWindow(cachedBrief, windowKey);
}

function getSourceHealthMap() {
  const map = new Map();
  for (const h of lastSourceHealth) {
    map.set(h.sourceId, h);
  }
  return map;
}

function formatBriefAsMarkdown(brief, savedIds = []) {
  const lines = [];
  const savedSet = new Set(savedIds);
  lines.push(`# Meridian — Daily Current Affairs Brief`);
  lines.push(`**Edition:** ${brief.meta.editionDateLabel}  `);
  lines.push(`**Updated:** ${new Date(brief.meta.generatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST  `);
  lines.push(`**Coverage:** ${brief.meta.totalArticles} deduplicated reports from ${brief.meta.sourceStats.ok} live sources`);
  lines.push('');

  if (brief.lead) {
    lines.push(`## Lead Story`);
    lines.push(`### [${brief.lead.title}](${brief.lead.url})`);
    lines.push(`*${brief.lead.sourceName} · ${brief.lead.categoryLabel}*`);
    lines.push('');
    lines.push(brief.lead.summary);
    lines.push('');
  }

  lines.push(`## 60-Second Digest`);
  for (const item of brief.digest) {
    const full = brief.articles.find((a) => a.id === item.id);
    const link = full ? `[${item.title}](${full.url})` : item.title;
    lines.push(`- **${item.categoryLabel}:** ${link} *(${item.sourceName})*`);
  }
  lines.push('');

  if (brief.trendingTopics?.length) {
    lines.push(`## Trending Topics`);
    lines.push(brief.trendingTopics.slice(0, 10).map((t) => `\`${t.term}\` (${t.count})`).join(' · '));
    lines.push('');
  }

  if (savedSet.size > 0) {
    const savedArts = brief.articles.filter((a) => savedSet.has(a.id));
    if (savedArts.length > 0) {
      lines.push(`## Saved for Revision`);
      for (const a of savedArts) {
        lines.push(`- **[${a.title}](${a.url})** — *${a.sourceName} (${a.categoryLabel})*  `);
        lines.push(`  ${a.summary}`);
      }
      lines.push('');
    }
  }

  const beats = CATEGORIES.filter((c) => c.id !== 'all');
  for (const beat of beats) {
    const items = brief.articles.filter((a) => a.category === beat.id).slice(0, 5);
    if (!items.length) continue;
    lines.push(`## ${beat.label}`);
    for (const a of items) {
      lines.push(`- **[${a.title}](${a.url})** *(${a.sourceName})* — ${a.summary}`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push(`© 2026 Meridian · Owned by **Kharanshu Sekhar Das** · Contact: kharanshusekhardas01@gmail.com`);
  lines.push('');

  return lines.join('\n');
}

function invalidateCache() {
  cachedBrief = null;
}

module.exports = {
  getBrief,
  refreshBrief,
  listSnapshotDates,
  getSourceHealthMap,
  formatBriefAsMarkdown,
  invalidateCache,
  fetchSingleSource
};
