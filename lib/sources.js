'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SOURCES_FILE = path.join(DATA_DIR, 'sources.json');

const CATEGORIES = [
  { id: 'all', label: 'All Updates', accent: '#B93822' },
  { id: 'india', label: 'India', accent: '#C2591A' },
  { id: 'world', label: 'World', accent: '#1D5B79' },
  { id: 'economy', label: 'Economy', accent: '#2E6F40' },
  { id: 'tech', label: 'Tech & AI', accent: '#5B3E96' },
  { id: 'science', label: 'Science & Climate', accent: '#0E7490' },
  { id: 'health', label: 'Health', accent: '#A63A50' },
  { id: 'sports', label: 'Sports', accent: '#8C6D1F' }
];

const DEFAULT_SOURCES = [
  { id: 'the-hindu-national', name: 'The Hindu', edition: 'National', badge: 'TH', category: 'india', url: 'https://www.thehindu.com/news/national/feeder/default.rss', enabled: true },
  { id: 'bbc-india', name: 'BBC News', edition: 'India', badge: 'BBC', category: 'india', url: 'https://feeds.bbci.co.uk/news/world/asia/india/rss.xml', enabled: true },
  { id: 'indian-express', name: 'The Indian Express', edition: 'India', badge: 'IE', category: 'india', url: 'https://indianexpress.com/feed/', enabled: true },
  { id: 'bbc-world', name: 'BBC News', edition: 'World', badge: 'BBC', category: 'world', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', enabled: true },
  { id: 'the-hindu-intl', name: 'The Hindu', edition: 'International', badge: 'TH', category: 'world', url: 'https://www.thehindu.com/news/international/feeder/default.rss', enabled: true },
  { id: 'al-jazeera', name: 'Al Jazeera', edition: 'World', badge: 'AJ', category: 'world', url: 'https://www.aljazeera.com/xml/rss/all.xml', enabled: true },
  { id: 'npr-news', name: 'NPR', edition: 'Top News', badge: 'NPR', category: 'world', url: 'https://feeds.npr.org/1001/rss.xml', enabled: true },
  { id: 'un-news', name: 'UN News', edition: 'Global Affairs', badge: 'UN', category: 'world', url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml', enabled: true },
  { id: 'the-hindu-economy', name: 'The Hindu', edition: 'Economy', badge: 'TH', category: 'economy', url: 'https://www.thehindu.com/business/Economy/feeder/default.rss', enabled: true },
  { id: 'bbc-business', name: 'BBC News', edition: 'Business', badge: 'BBC', category: 'economy', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', enabled: true },
  { id: 'livemint-economy', name: 'Mint', edition: 'Economy', badge: 'LM', category: 'economy', url: 'https://www.livemint.com/rss/economy', enabled: true },
  { id: 'bbc-tech', name: 'BBC News', edition: 'Technology', badge: 'BBC', category: 'tech', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', enabled: true },
  { id: 'techcrunch', name: 'TechCrunch', edition: 'Tech', badge: 'TC', category: 'tech', url: 'https://techcrunch.com/feed/', enabled: true },
  { id: 'ars-technica', name: 'Ars Technica', edition: 'Tech', badge: 'AT', category: 'tech', url: 'https://feeds.arstechnica.com/arstechnica/index', enabled: true },
  { id: 'the-verge', name: 'The Verge', edition: 'Tech', badge: 'TV', category: 'tech', url: 'https://www.theverge.com/rss/index.xml', enabled: true },
  { id: 'bbc-science', name: 'BBC News', edition: 'Science & Env.', badge: 'BBC', category: 'science', url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', enabled: true },
  { id: 'hindu-scitech', name: 'The Hindu', edition: 'Sci-Tech', badge: 'TH', category: 'science', url: 'https://www.thehindu.com/sci-tech/feeder/default.rss', enabled: true },
  { id: 'sciencedaily', name: 'ScienceDaily', edition: 'Research', badge: 'SD', category: 'science', url: 'https://www.sciencedaily.com/rss/all.xml', enabled: true },
  { id: 'nasa-breaking', name: 'NASA', edition: 'Space', badge: 'NS', category: 'science', url: 'https://www.nasa.gov/rss/dyn/breaking_news.rss', enabled: true },
  { id: 'bbc-health', name: 'BBC News', edition: 'Health', badge: 'BBC', category: 'health', url: 'https://feeds.bbci.co.uk/news/health/rss.xml', enabled: true },
  { id: 'who-news', name: 'WHO', edition: 'Global Health', badge: 'WHO', category: 'health', url: 'https://www.who.int/rss-feeds/news-english.xml', enabled: true },
  { id: 'bbc-sport', name: 'BBC Sport', edition: 'Sports', badge: 'BBC', category: 'sports', url: 'https://feeds.bbci.co.uk/sport/rss.xml', enabled: true },
  { id: 'the-hindu-sport', name: 'The Hindu', edition: 'Sport', badge: 'TH', category: 'sports', url: 'https://www.thehindu.com/sport/feeder/default.rss', enabled: true },
  { id: 'pib-hindi', name: 'Press Information Bureau',edition: 'Hindi', badge: 'PIB', category: 'india', url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=2&Regid=3', enabled: true, language: 'hi'},

{
  id: 'bbc-hindi',
  name: 'BBC Hindi',
  edition: 'Hindi',
  badge: 'BBC हिन्दी',
  category: 'world',
  url: 'https://feeds.bbci.co.uk/hindi/rss.xml',
  enabled: true,
  language: 'hi'
},
{
  id: 'oneindia-hindi-world',
  name: 'Oneindia Hindi',
  edition: 'Hindi',
  badge: 'Oneindia',
  category: 'world',
  url: 'https://hindi.oneindia.com/rss/feeds/hindi-international-fb.xml',
  enabled: true,
  language: 'hi'
},
{
  id: 'oneindia-hindi-business',
  name: 'Oneindia Hindi Business',
  edition: 'Hindi',
  badge: 'Oneindia Business',
  category: 'economy',
  url: 'https://hindi.oneindia.com/rss/feeds/hindi-business-fb.xml',
  enabled: true,
  language: 'hi'
},
{
  id: 'amar-ujala-hindi',
  name: 'Amar Ujala',
  edition: 'Hindi',
  badge: 'Amar Ujala',
  category: 'india',
  url: 'https://www.amarujala.com/rss/breaking-news.xml',
  enabled: true,
  language: 'hi'
},
{
  id: 'samachar-jagat-world',
  name: 'Samachar Jagat International',
  edition: 'Hindi',
  badge: 'Samachar Jagat',
  category: 'world',
  url: 'https://www.samacharjagat.com/rss/international',
  enabled: true,
  language: 'hi'
},
{
  id: 'samachar-jagat-business',
  name: 'Samachar Jagat Business',
  edition: 'Hindi',
  badge: 'Samachar Jagat Business',
  category: 'economy',
  url: 'https://www.samacharjagat.com/rss/business',
  enabled: true,
  language: 'hi'
},

{
  id: 'amar-ujala-technology',
  name: 'Amar Ujala Technology',
  edition: 'Hindi',
  badge: 'Amar Ujala Tech',
  category: 'tech',
  url: 'https://www.amarujala.com/rss/technology.xml',
  enabled: true,
  language: 'hi'
},
{
  id: 'amar-ujala-sports',
  name: 'Amar Ujala Sports',
  edition: 'Hindi',
  badge: 'Amar Ujala Sports',
  category: 'sports',
  url: 'https://www.amarujala.com/rss/sports.xml',
  enabled: true,
  language: 'hi'
},
{
  id: 'bbc-hindi-sports',
  name: 'BBC Hindi Sports',
  edition: 'Hindi',
  badge: 'BBC Sports',
  category: 'sports',
  url: 'https://feeds.bbci.co.uk/hindi/sports/rss.xml',
  enabled: true,
  language: 'hi'
},
{
  id: 'bbc-hindi-science',
  name: 'BBC Hindi Science',
  edition: 'Hindi',
  badge: 'BBC Science',
  category: 'science',
  url: 'https://feeds.bbci.co.uk/hindi/science/rss.xml',
  enabled: true,
  language: 'hi'
},

{
  id: 'amar-ujala-health',
  name: 'Amar Ujala Health',
  edition: 'Hindi',
  badge: 'Amar Ujala Health',
  category: 'health',
  url: 'https://www.amarujala.com/rss/fitness.xml',
  enabled: true,
  language: 'hi'
},
{
  id: 'live-hindustan-health',
  name: 'Live Hindustan Health',
  edition: 'Hindi',
  badge: 'Live Hindustan',
  category: 'health',
  url: 'https://api.livehindustan.com/feeds/rss/lifestyle/health/rssfeed.xml',
  enabled: true,
  language: 'hi'
}
];

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadUserOverrides() {
  ensureDataDir();
  if (!fs.existsSync(SOURCES_FILE)) {
    return { disabledIds: [], customSources: [] };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(SOURCES_FILE, 'utf8'));
    return {
      disabledIds: Array.isArray(raw.disabledIds) ? raw.disabledIds : [],
      customSources: Array.isArray(raw.customSources) ? raw.customSources : []
    };
  } catch {
    return { disabledIds: [], customSources: [] };
  }
}

function saveUserOverrides(overrides) {
  ensureDataDir();
  fs.writeFileSync(SOURCES_FILE, JSON.stringify(overrides, null, 2), 'utf8');
}

function getSources() {
  const { disabledIds, customSources } = loadUserOverrides();
  const disabledSet = new Set(disabledIds);

  const builtIn = DEFAULT_SOURCES.map((s) => ({
    ...s,
    custom: false,
    enabled: !disabledSet.has(s.id)
  }));

  const custom = customSources.map((s) => ({
    ...s,
    custom: true,
    enabled: !disabledSet.has(s.id)
  }));

  return [...builtIn, ...custom];
}

function setSourceEnabled(id, enabled) {
  const sources = getSources();
  const target = sources.find((s) => s.id === id);
  if (!target) return null;

  const overrides = loadUserOverrides();
  const disabledSet = new Set(overrides.disabledIds);
  if (enabled) {
    disabledSet.delete(id);
  } else {
    disabledSet.add(id);
  }
  overrides.disabledIds = [...disabledSet];
  saveUserOverrides(overrides);
  return { ...target, enabled };
}

function addCustomSource({ name, url, category }) {
  const validCategories = new Set(CATEGORIES.filter((c) => c.id !== 'all').map((c) => c.id));
  const cleanCategory = validCategories.has(category) ? category : 'world';
  const cleanName = String(name || '').trim().slice(0, 60);
  if (!cleanName) throw new Error('Source name is required.');

  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'feed';
  const id = `custom-${slug}-${Date.now().toString(36)}`;
  const badge = cleanName.split(/\s+/).map((w) => w[0]).join('').toUpperCase().slice(0, 3) || 'RSS';

  const newSource = {
    id,
    name: cleanName,
    edition: 'Custom',
    badge,
    category: cleanCategory,
    url: String(url).trim(),
    enabled: true,
    custom: true
  };

  const overrides = loadUserOverrides();
  overrides.customSources.push(newSource);
  saveUserOverrides(overrides);
  return newSource;
}

function removeCustomSource(id) {
  const overrides = loadUserOverrides();
  const idx = overrides.customSources.findIndex((s) => s.id === id);
  if (idx === -1) return false;
  overrides.customSources.splice(idx, 1);
  overrides.disabledIds = overrides.disabledIds.filter((d) => d !== id);
  saveUserOverrides(overrides);
  return true;
}

module.exports = {
  CATEGORIES,
  DEFAULT_SOURCES,
  DATA_DIR,
  getSources,
  setSourceEnabled,
  addCustomSource,
  removeCustomSource
};
