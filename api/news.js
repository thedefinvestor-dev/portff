const { kvGet } = require('../lib/kv');

const SOURCES_WITH_TYPE = [
  { url: 'https://www.coindesk.com/arc/outboundfeeds/rss/',         label: 'CoinDesk',         type: 'crypto' },
  { url: 'https://cointelegraph.com/rss',                           label: 'CoinTelegraph',    type: 'crypto' },
  { url: 'https://decrypt.co/feed',                                 label: 'Decrypt',          type: 'crypto' },
  { url: 'https://unchainedcrypto.com/feed/',                       label: 'Unchained',        type: 'crypto' },
  { url: 'https://cryptopanic.com/news/rss/',                       label: 'CryptoPanic',      type: 'crypto' },
  { url: 'https://thedefiant.io/api/feed',                          label: 'The Defiant',      type: 'defi', urlIncludes: '/news/defi/', maxItems: 100 },
  { url: 'https://www.theblock.co/rss.xml', label: 'The Block', type: 'defi', categoryIncludes: 'DeFi', maxItems: 40 },
  { url: 'https://protos.com/tag/defi/feed/',                       label: 'Protos',           type: 'defi' },
  { url: 'https://www.bankless.com/feed',                           label: 'Bankless',         type: 'defi' },
  { url: 'https://news.google.com/rss/search?q=site:coindesk.com+DeFi&hl=en-US&gl=US&ceid=US:en', label: 'CoinDesk · DeFi', type: 'defi' },
  { url: 'https://news.google.com/rss/search?q=site:unchainedcrypto.com+DeFi&hl=en-US&gl=US&ceid=US:en', label: 'Unchained · DeFi', type: 'defi' },
  { url: 'https://news.google.com/rss/search?q=site:decrypt.co+DeFi&hl=en-US&gl=US&ceid=US:en', label: 'Decrypt · DeFi', type: 'defi' },
  { url: 'https://news.google.com/rss/search?q=site:cointelegraph.com+DeFi&hl=en-US&gl=US&ceid=US:en', label: 'CoinTelegraph · DeFi', type: 'defi' },
  { url: 'https://feeds.bbci.co.uk/news/business/rss.xml',          label: 'BBC Business',     type: 'macro' },
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml',             label: 'BBC World',        type: 'macro' },
  { url: 'https://www.investing.com/rss/news_25.rss',               label: 'Investing.com',    type: 'macro' },
  { url: 'https://feeds.content.dowjones.io/public/rss/RSSMarketsMain', label: 'WSJ Markets',  type: 'macro' },
  { url: 'https://www.cnbc.com/id/10000664/device/rss/rss.html',    label: 'CNBC Finance',     type: 'macro' },
  { url: 'https://www.marketwatch.com/rss/topstories',              label: 'MarketWatch',      type: 'macro' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',  label: 'NYT World',        type: 'macro' },
  { url: 'https://www.ft.com/rss/home',                             label: 'FT',               type: 'macro' },
];

const ASSET_ALIASES = {
  btc: ['btc', 'bitcoin'],
  xbt: ['xbt', 'bitcoin'],
  eth: ['eth', 'ethereum'],
  sol: ['sol', 'solana'],
  bnb: ['bnb', 'binance'],
  xrp: ['xrp', 'ripple'],
  doge: ['doge', 'dogecoin'],
  ada: ['ada', 'cardano'],
  avax: ['avax', 'avalanche'],
  link: ['link', 'chainlink'],
  aave: ['aave'],
  ondo: ['ondo'],
  ena: ['ena', 'ethena'],
  usde: ['usde', 'ethena usde'],
  hype: ['hype', 'hyperliquid'],
};

function cleanText(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10FFFF) {
        if (code >= 0xD800 && code <= 0xDFFF) return '';
        try { return String.fromCodePoint(code); } catch { return ''; }
      }
      return `&#${n};`;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10FFFF) {
        if (code >= 0xD800 && code <= 0xDFFF) return '';
        try { return String.fromCodePoint(code); } catch { return ''; }
      }
      return `&#x${h};`;
    })
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function safeFetch(url, timeout = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/rss+xml, application/xml, text/xml, */*' },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseRSS(xml, maxItems = 30) {
  const items = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let itemMatch;
  while ((itemMatch = itemRegex.exec(xml)) !== null) {
    const block = itemMatch[1];
    const get = name => {
      const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i');
      return cleanText((block.match(re) || [])[1] || '');
    };
    const title = get('title');
    const descRaw = (block.match(/<description[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/description>/i) ||
      block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1] || '';
    const contentEncoded = (block.match(/<content:encoded[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/content:encoded>/i) ||
      block.match(/<content:encoded[^>]*>([\s\S]*?)<\/content:encoded>/i) ||
      block.match(/<content[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/content>/i) ||
      block.match(/<content[^>]*>([\s\S]*?)<\/content>/i) || [])[1] || '';
    const body = cleanText(contentEncoded || descRaw).slice(0, 15000);
    const desc = cleanText(descRaw || contentEncoded).slice(0, 240);
    const link = get('link') || get('guid') || '#';
    const pubDate = get('pubDate') || get('dc:date') || get('updated') || get('published');
    const categories = [...block.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)]
      .map((m) => cleanText(m[1]))
      .filter(Boolean);
    if (title) items.push({ title, desc, body, link, pubDate, categories });
    if (items.length >= maxItems) break;
  }
  return items;
}

function parseAtom(xml, maxItems = 30) {
  const items = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let entryMatch;
  while ((entryMatch = entryRegex.exec(xml)) !== null) {
    const block = entryMatch[1];
    const get = name => {
      const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i');
      return cleanText((block.match(re) || [])[1] || '');
    };
    const linkMatch = block.match(/<link[^>]+href=["']([^"']+)["'][^>]*>/i);
    const title = get('title');
    const summaryRaw = (block.match(/<summary[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/summary>/i) ||
      block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) || [])[1] || '';
    const contentRaw = (block.match(/<content[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/content>/i) ||
      block.match(/<content[^>]*>([\s\S]*?)<\/content>/i) || [])[1] || '';
    const body = cleanText(contentRaw || summaryRaw).slice(0, 15000);
    const desc = cleanText(summaryRaw || contentRaw).slice(0, 240);
    const link = cleanText(linkMatch?.[1] || get('link') || get('id') || '#');
    const pubDate = get('published') || get('updated');
    const categories = [...block.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)]
      .map((m) => cleanText(m[1] || m[0]?.match(/term=["']([^"']+)["']/i)?.[1] || ''))
      .filter(Boolean);
    if (title) items.push({ title, desc, body, link, pubDate, categories });
    if (items.length >= maxItems) break;
  }
  return items;
}

async function fetchRSSFeed(url, maxItems = 30) {
  const urls = [url, `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`];
  for (const u of urls) {
    const text = await safeFetch(u);
    if (text && /<item\b/i.test(text)) return parseRSS(text, maxItems);
    if (text && /<entry\b/i.test(text)) return parseAtom(text, maxItems);
  }
  return [];
}

async function fetchSourceItems(src) {
  if (src.kind === 'telegram') {
    const items = await fetchTelegramChannelPosts(src.handle);
    return items.map(i => ({
      title: i.title, desc: i.desc, body: i.body || i.desc || '',
      url: i.link || '#', type: 'tg', tgCategory: src.type,
      source: src.label, pubDate: i.pubDate, publishedAt: publishedAt(i.pubDate),
    }));
  }
  let items = await fetchRSSFeed(src.url, src.maxItems || 30);
  if (src.urlIncludes) {
    const needle = String(src.urlIncludes).toLowerCase();
    items = items.filter((i) => String(i.link || i.url || '').toLowerCase().includes(needle));
  }
  if (src.categoryIncludes) {
    const needle = String(src.categoryIncludes).toLowerCase();
    items = items.filter((i) => (i.categories || []).some((c) => String(c || '').toLowerCase().includes(needle)));
  }
  if (src.label === 'The Defiant') items = await enrichDefiantDatesFromSanity(items);
  return items.map(i => ({
    title: i.title, desc: i.desc, body: i.body || i.desc || '',
    url: i.link || '#', type: src.type, source: src.label,
    pubDate: i.pubDate, publishedAt: i.publishedAt || publishedAt(i.pubDate),
  }));
}

function parseTs(pubDate) {
  const ts = Date.parse(pubDate || '');
  return Number.isFinite(ts) ? ts : null;
}

function publishedAt(pubDate) {
  const ts = parseTs(pubDate);
  return ts ? new Date(ts).toISOString() : '';
}

const DEFIANT_SANITY_QUERY = 'https://6oftkxoa.api.sanity.io/v2021-10-21/data/query/production';

function defiantSlugFromUrl(url) {
  const m = String(url || '').match(/thedefiant\.io\/(?:news|converge)\/[^/?#]+\/([^/?#]+)/i);
  return m ? decodeURIComponent(m[1]).toLowerCase() : '';
}

async function enrichDefiantDatesFromSanity(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return list;
  const slugs = [...new Set(list.map((i) => defiantSlugFromUrl(i.link || i.url)).filter(Boolean))];
  if (!slugs.length) return list;
  try {
    const query = `*[_type=="blog" && slug.current in ${JSON.stringify(slugs)}]{publishedAt,_createdAt,_updatedAt,"slug":slug.current}`;
    const res = await fetch(`${DEFIANT_SANITY_QUERY}?query=${encodeURIComponent(query)}`, {
      signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' },
    });
    if (!res.ok) return list;
    const data = await res.json();
    const bySlug = new Map();
    for (const row of data?.result || []) { if (row?.slug) bySlug.set(String(row.slug).toLowerCase(), row); }
    if (!bySlug.size) return list;
    return list.map((item) => {
      const row = bySlug.get(defiantSlugFromUrl(item.link || item.url));
      const iso = row?.publishedAt;
      const ts = Date.parse(iso || '');
      if (!Number.isFinite(ts)) return item;
      return { ...item, pubDate: new Date(ts).toUTCString(), publishedAt: new Date(ts).toISOString() };
    });
  } catch { return list; }
}

function isWithinWindow(item, windowMs = 24 * 60 * 60 * 1000, now = Date.now()) {
  const ts = parseTs(item.pubDate);
  return ts !== null && ts <= now + 5 * 60 * 1000 && now - ts <= windowMs;
}

function normalizeTitle(title) {
  return String(title || '').toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^a-z0-9\s$]/g, ' ')
    .replace(/\b(the|a|an|to|of|and|or|for|on|in|with|as|is|are|from|after|before|amid)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function titleOverlap(a, b) {
  const aw = new Set(normalizeTitle(a).split(' ').filter(w => w.length > 3));
  const bw = new Set(normalizeTitle(b).split(' ').filter(w => w.length > 3));
  if (!aw.size || !bw.size) return 0;
  const hit = [...aw].filter(w => bw.has(w)).length;
  return hit / Math.min(aw.size, bw.size);
}

function dedupeNews(items) {
  const out = []; const exact = new Set();
  for (const item of items) {
    const key = normalizeTitle(item.title).split(' ').slice(0, 10).join(' ');
    if (!key || exact.has(key)) continue;
    if (out.some(prev => titleOverlap(prev.title, item.title) >= 0.72)) continue;
    exact.add(key); out.push(item);
  }
  return out;
}

function marketMovingScore(item) {
  const text = `${item.title || ''} ${item.desc || ''} ${item.source || ''}`.toLowerCase();
  let score = 0;
  const strong = ['strategy','microstrategy','bitcoin purchase','institutional adoption','etf inflow',
    'sec','cftc','hack','exploit','breach','stolen','crash','upgrade','mainnet','airdrop','tvl',
    'federal reserve','fed','powell','trump','tariff','war','ceasefire','cpi','inflation',
    'jobs report','unemployment','gdp','oil','market crash'];
  for (const w of strong) if (text.includes(w)) score += 5;
  if (/\b(breaking|urgent|exclusive)\b/.test(text)) score += 4;
  if (/[+-]?\d+(?:\.\d+)?%/.test(text)) score += 2;
  if (/\b(record|surge|plunge|crash|rally|soar|slump|halts?|ban|approves?|rejects?|launches?|passes?)\b/.test(text)) score += 3;
  if (item.type === 'defi') score += 2;
  if (/kobeissi/i.test(item.source || '')) score += 6;
  if (item.type === 'tg') score += 2;
  if (/\b(opinion|guide|explainer|sponsored|podcast|newsletter roundup)\b/.test(text)) score -= 4;
  if (/\b(price prediction|price forecast|price target)\b/.test(text)) score -= 100;
  return score;
}

function expandHoldingTerms(holdings) {
  const terms = new Set();
  const generic = new Set(['usd','usdc','usdt','dai','weth','wbtc','pool','vault','token','yield','lending','staking']);
  for (const raw of holdings || []) {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean || generic.has(clean)) continue;
    terms.add(clean);
    for (const alias of (ASSET_ALIASES[clean.replace(/^\$/, '')] || [])) terms.add(alias);
  }
  return [...terms].filter(t => t.length >= 2);
}

function matchesHolding(item, terms) {
  const text = normalizeTitle(`${item.title || ''} ${item.desc || ''}`);
  return terms.some(term => {
    const t = normalizeTitle(term);
    if (!t) return false;
    if (t.length <= 4) return new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);
    return text.includes(t);
  });
}

function overlapsAny(item, list, threshold = 0.72) {
  return (list || []).some(prev => titleOverlap(prev.title, item.title) >= threshold);
}

function ensureTypeCoverage(selected, clean) {
  const out = [...selected];
  const seen = new Set(out.map(i => i.idx));
  for (const type of ['crypto', 'defi', 'macro', 'gov']) {
    if (out.some(i => (i.type || 'macro') === type)) continue;
    const best = clean.filter(i => (i.type || 'macro') === type).filter(i => !seen.has(i.idx))
      .filter(i => i.marketImpactScore >= (type === 'defi' ? -2 : 3))
      .sort((a, b) => b.marketImpactScore - a.marketImpactScore)[0];
    if (best) { seen.add(best.idx); out.push(best); }
  }
  return out;
}

function selectPortfolioItems(clean, holdingTerms, mainItems) {
  return clean.filter(item => matchesHolding(item, holdingTerms))
    .filter(item => item.marketImpactScore >= 4)
    .filter(item => !overlapsAny(item, mainItems)).slice(0, 2);
}

async function checkWithGroq(prompt, groqKey) {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + groqKey },
    body: JSON.stringify({ model: 'llama-3.1-8b-instant', temperature: 0, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!res.ok) throw new Error('Groq HTTP ' + res.status);
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '{}').replace(/```json|```/g, '').trim();
}

async function rankDailyBriefItems(items, holdingTerms, windowHours = 24) {
  const windowMs = windowHours * 60 * 60 * 1000;
  const clean = dedupeNews((items || []).filter(i => i && i.title)
    .filter(i => isWithinWindow(i, windowMs)))
    .map((i, idx) => ({ ...i, idx, marketImpactScore: marketMovingScore(i) }))
    .sort((a, b) => b.marketImpactScore - a.marketImpactScore);

  const feedItems = [...clean].sort((a, b) => (parseTs(b.pubDate) || 0) - (parseTs(a.pubDate) || 0) || b.marketImpactScore - a.marketImpactScore);

  const fallback = () => {
    const order = { tg: 0, crypto: 1, defi: 2, macro: 3, gov: 4 };
    const byType = clean.reduce((acc, item) => { const type = item.type || 'macro'; (acc[type] ||= []).push(item); return acc; }, {});
    const items = ensureTypeCoverage([...new Set(['tg', 'crypto', 'defi', 'macro', ...Object.keys(byType)])]
      .flatMap(type => (byType[type] || []).slice(0, 4))
      .sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9) || b.marketImpactScore - a.marketImpactScore), clean);
    return { items, portfolioItems: selectPortfolioItems(clean, holdingTerms, items), feedItems };
  };

  const key = process.env.GROQ_API_KEY;
  if (!key || !clean.length) return fallback();

  const compact = clean.slice(0, 90).map((item, i) =>
    `${i}. [${item.type || 'macro'} score=${item.marketImpactScore}] ${item.source || ''}: ${item.title}`).join('\n');
  const prompt = 'You are the editor of a crypto/DeFi portfolio Daily Brief.\nReturn ONLY JSON: {"keep":[numbers],"portfolio":[numbers]}.\n'
    + 'Keep rules: all headlines must be important and market-moving from the last 24h; keep up to 4 per type; reject price predictions, generic analysis, duplicates, guides, sponsored posts, and weak chatter.\n'
    + 'Crypto priorities: Saylor/Strategy BTC purchases, major BTC institutional adoption, causes of market crashes, major regulation, big exploits.\n'
    + 'DeFi priorities: protocol upgrades, major announcements, important industry developments, market-moving token upgrades.\n'
    + 'Macro priorities: causes of latest market move, major conflicts, US/China president statements, breaking Kobeissi-style news.\n'
    + 'Portfolio rules: choose up to 2 items directly tied to these holding terms and only if important: ' + holdingTerms.slice(0, 50).join(', ') + '.\n\n' + compact;

  try {
    const parsed = JSON.parse(await checkWithGroq(prompt, key));
    const pick = arr => (Array.isArray(arr) ? arr.map(Number).filter(Number.isInteger).map(i => clean[i]).filter(Boolean) : []);
    const selected = ensureTypeCoverage(dedupeNews(pick(parsed.keep)).filter(i => i.marketImpactScore > -50), clean);
    if (!selected.length) return fallback();
    const byType = {};
    for (const item of selected) { const type = item.type || 'macro'; (byType[type] ||= []); if (byType[type].length < 4) byType[type].push(item); }
    const mainItems = [...new Set(['tg', 'crypto', 'defi', 'macro', ...Object.keys(byType)])].flatMap(t => byType[t] || []);
    const aiPortfolio = dedupeNews(pick(parsed.portfolio)).filter(i => matchesHolding(i, holdingTerms))
      .filter(i => i.marketImpactScore >= 4).filter(i => !overlapsAny(i, mainItems));
    return { items: mainItems, portfolioItems: aiPortfolio.length ? aiPortfolio.slice(0, 2) : selectPortfolioItems(clean, holdingTerms, mainItems), feedItems };
  } catch (e) {
    return fallback();
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  const queryHoldings = String(req.query?.holdings || '').split(',').map(s => s.trim()).filter(Boolean);
  let serverHoldings = [];
  try {
    if (!queryHoldings.length) {
      const raw = await kvGet('vault:portfolio');
      const portfolio = typeof raw === 'string' ? JSON.parse(raw) : raw;
      for (const token of (portfolio?.tokens || [])) {
        if (token.symbol) serverHoldings.push(token.symbol);
      }
    }
  } catch {}
  const holdingTerms = expandHoldingTerms([...queryHoldings, ...serverHoldings]);
  const windowHours = [8, 24, 48, 168].includes(Number(req.query?.window)) ? Number(req.query?.window) : 24;

  const settled = await Promise.allSettled(SOURCES_WITH_TYPE.map(async (src) => fetchSourceItems(src)));
  const rawItems = settled.filter(r => r.status === 'fulfilled').flatMap(r => r.value);
  const ranked = await rankDailyBriefItems(rawItems, holdingTerms, windowHours);
  return res.status(200).json({ ok: true, ...ranked, ts: Date.now() });
};