// Fiverr Seller Tools — Content Script
// Runs on seller-specific Fiverr pages. Extracts API data,
// scrapes page data, scans trends, and responds to popup requests.

function getCsrfToken() {
  for (const selector of [
    'meta[name="csrf-token"]',
    'meta[name="csrf_token"]',
    'meta[name="_csrf"]',
    'meta[name="csrfToken"]'
  ]) {
    const meta = document.querySelector(selector);
    if (meta) return meta.getAttribute('content');
  }
  const metas = document.querySelectorAll('meta');
  for (const m of metas) {
    const name = (m.getAttribute('name') || '').toLowerCase();
    if (name.includes('csrf')) return m.getAttribute('content');
  }
  const scripts = document.querySelectorAll('script');
  for (const s of scripts) {
    // Guard against very large script tags to prevent ReDoS
    if (s.textContent.length > 200000) continue;
    const match = s.textContent.match(/csrf[_-]?token['":\s]*['"]([^'"]+)['"]/i);
    if (match) return match[1];
  }
  const cookieMatch = document.cookie.match(/fvrr_csrf=([^;]+)/);
  if (!cookieMatch) return null;
  try { return decodeURIComponent(cookieMatch[1]); } catch { return null; }
}

async function fiverrFetch(path, options = {}) {
  const csrf = getCsrfToken();
  const headers = {
    'accept': 'application/json',
    'x-requested-with': 'XMLHttpRequest',
    ...(csrf ? { 'x-csrf-token': csrf } : {}),
    ...options.headers
  };
  const resp = await fetch(`https://www.fiverr.com${path}`, {
    credentials: 'include', ...options, headers
  });
  if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText}`);
  return resp.json();
}

// ─── TREND SCANNER ───

async function getSearchSuggestions(query) {
  // Try multiple Fiverr autocomplete endpoints
  const endpoints = [
    `/search/auto_complete?query=${encodeURIComponent(query)}`,
    `/gigs/auto_complete?query=${encodeURIComponent(query)}`,
    `/search_perseus/auto_complete?query=${encodeURIComponent(query)}`
  ];
  for (const endpoint of endpoints) {
    try {
      const resp = await fetch(`https://www.fiverr.com${endpoint}`, {
        credentials: 'include',
        headers: { 'accept': 'application/json', 'x-requested-with': 'XMLHttpRequest' }
      });
      if (!resp.ok) continue;
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('json')) continue;
      const data = await resp.json();
      const suggestions = data.suggestions || data.results || data;
      if (Array.isArray(suggestions) && suggestions.length > 0) return suggestions;
    } catch (e) { continue; }
  }
  // Fallback: extract suggestions from search page HTML
  try {
    const resp = await fetch(
      `https://www.fiverr.com/search/gigs?query=${encodeURIComponent(query)}`,
      { credentials: 'include', headers: { 'accept': 'text/html' } }
    );
    if (!resp.ok) return [];
    const html = await resp.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const tags = [];
    doc.querySelectorAll('[class*="tag"], [class*="related"], [class*="suggest"]').forEach(el => {
      const t = el.textContent.trim();
      if (t && t.length > 2 && t.length < 60) tags.push(t);
    });
    return [...new Set(tags)].slice(0, 10);
  } catch (e) {
    return [];
  }
}

async function scrapeSearchResults(query) {
  // Strategy 0: Try Fiverr's internal search API (returns clean JSON)
  const apiEndpoints = [
    `/search/gigs?query=${encodeURIComponent(query)}&source=top-bar&ref_ctx_id=search&search_in=everywhere&search[gigs_query_string]=${encodeURIComponent(query)}`,
    `/perseus/search/gigs?query=${encodeURIComponent(query)}&source=top-bar`,
    `/api/v1/search?query=${encodeURIComponent(query)}&type=gigs`
  ];

  for (const endpoint of apiEndpoints) {
    try {
      const resp = await fetch(`https://www.fiverr.com${endpoint}`, {
        credentials: 'include',
        headers: {
          'accept': 'application/json',
          'x-requested-with': 'XMLHttpRequest',
          ...(getCsrfToken() ? { 'x-csrf-token': getCsrfToken() } : {})
        }
      });
      if (!resp.ok) continue;
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('json')) continue;
      const data = await resp.json();
      const gigs = extractGigsFromJSON(data);
      if (gigs.length > 0) {
        return { query, gigCount: gigs.length, gigs: gigs.slice(0, 20), source: 'api' };
      }
    } catch (e) { continue; }
  }

  // Fallback: fetch HTML and parse
  try {
    const resp = await fetch(
      `https://www.fiverr.com/search/gigs?query=${encodeURIComponent(query)}&source=top-bar&ref_ctx_id=search`,
      { credentials: 'include', headers: { 'accept': 'text/html' } }
    );
    if (!resp.ok) return { error: `${resp.status}` };
    const html = await resp.text();
    return parseSearchResults(html, query);
  } catch (e) {
    return { error: e.message };
  }
}

function parseSearchResults(html, query) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  // Strategy 1: Extract Perseus SSR JSON data (most reliable)
  const scripts = doc.querySelectorAll('script');
  for (const s of scripts) {
    const text = s.textContent;
    // Guard against very large script tags to prevent ReDoS
    if (text.length > 200000) continue;
    // Perseus embeds data as JSON in script tags
    const patterns = [
      /window\.__PERSEUS_DATA__\s*=\s*({.+?});?\s*$/ms,
      /window\.__data\s*=\s*({.+?});?\s*$/ms,
      /window\.__INITIAL_STATE__\s*=\s*({.+?});?\s*$/ms,
    ];
    for (const pat of patterns) {
      const match = text.match(pat);
      if (match) {
        try {
          const data = JSON.parse(match[1]);
          const gigs = extractGigsFromJSON(data);
          if (gigs.length > 0) {
            return { query, gigCount: gigs.length, gigs: gigs.slice(0, 20), source: 'perseus' };
          }
        } catch (e) { /* try next pattern */ }
      }
    }

    // Also look for inline JSON objects with gig arrays
    if (text.includes('"gig_id"') || text.includes('"seller_name"') || text.includes('"cached_slug"')) {
      try {
        // Try to extract any JSON object from the script
        const jsonMatch = text.match(/(\{[\s\S]*"gig_id"[\s\S]*\})/);
        if (jsonMatch) {
          const data = JSON.parse(jsonMatch[1]);
          const gigs = extractGigsFromJSON(data);
          if (gigs.length > 0) {
            return { query, gigCount: gigs.length, gigs: gigs.slice(0, 20), source: 'inline_json' };
          }
        }
      } catch (e) { /* ignore */ }
    }
  }

  // Strategy 2: Parse gig links with deep text extraction
  const gigs = [];
  const seen = new Set();

  // Cap DOM query results to prevent unbounded growth
  Array.from(doc.querySelectorAll('a[href]')).slice(0, 50).forEach(a => {
    const href = a.getAttribute('href') || '';
    // Match gig URLs: /username/i-will-do-something or full URL
    const gigMatch = href.match(/(?:fiverr\.com)?\/([a-z0-9_]+)\/(i-will-[a-z0-9-]+|[a-z0-9-]{20,})/i);
    if (!gigMatch) return;

    const seller = gigMatch[1];
    const slug = gigMatch[2];
    const key = `${seller}/${slug}`;
    if (seen.has(key)) return;
    seen.add(key);

    // Get ALL text content from the link and its parent container
    const card = a.closest('[class*="gig"], [class*="Gig"], article, [class*="card"], [class*="Card"]') || a.parentElement;
    const title = getDeepText(a) || slug.replace(/-/g, ' ').replace(/^i will /, 'I will ');

    // Search the card container for price and rating
    let price = null, rating = null, reviews = null;
    if (card) {
      const cardText = card.textContent;
      const priceMatch = cardText.match(/(?:From\s+)?\$[\d,.]+/);
      if (priceMatch) price = priceMatch[0];
      const ratingMatch = cardText.match(/([\d.]+)\s*\((\d+[kK]?)\)/);
      if (ratingMatch) { rating = ratingMatch[1]; reviews = ratingMatch[2]; }
    }

    gigs.push({ title: title.substring(0, 150), price, rating, reviews, seller, url: href });
  });

  if (gigs.length > 0) {
    return { query, gigCount: gigs.length, gigs: gigs.slice(0, 20), source: 'links' };
  }

  // Strategy 3: Last resort — extract any text blocks that look like gig titles
  const fallbackGigs = [];
  doc.querySelectorAll('h3, [role="heading"]').forEach(h => {
    const text = h.textContent.trim();
    if (text.length > 15 && text.length < 150 && /will|can|do|build|create|make|design|develop/i.test(text)) {
      const parent = h.closest('a') || h.parentElement?.querySelector('a');
      fallbackGigs.push({
        title: text,
        url: parent ? parent.getAttribute('href') : null,
        price: null, rating: null, reviews: null, seller: null
      });
    }
  });

  return { query, gigCount: fallbackGigs.length, gigs: fallbackGigs.slice(0, 20), source: 'fallback' };
}

function getDeepText(el) {
  // Get meaningful text from an element, skipping hidden/tiny elements
  const text = el.textContent.trim().replace(/\s+/g, ' ');
  if (text.length > 15 && text.length < 200) return text;
  // Try just the first meaningful child
  for (const child of el.querySelectorAll('h3, p, span, [class*="title"], [class*="Title"]')) {
    const t = child.textContent.trim();
    if (t.length > 15 && t.length < 200) return t;
  }
  return text;
}

function extractGigsFromJSON(data, depth = 0, visited = null) {
  if (depth > 5) return [];

  // Use a visited Set to prevent processing the same object reference twice
  // (prevents infinite loops and duplicate results from circular/shared references)
  if (visited === null) visited = new Set();
  if (data && typeof data === 'object') {
    if (visited.has(data)) return [];
    visited.add(data);
  }

  const gigs = [];

  if (Array.isArray(data)) {
    for (const item of data) {
      if (item && typeof item === 'object' && (item.gig_id || item.title || item.cached_slug)) {
        gigs.push({
          title: item.title || item.gig_title || (item.cached_slug || '').replace(/-/g, ' '),
          price: item.price ? `$${item.price}` : (item.starting_price ? `$${item.starting_price}` : null),
          rating: item.rating || item.seller_rating || null,
          reviews: item.num_of_reviews || item.reviews_count || null,
          seller: item.seller_name || item.seller?.username || item.username || null,
          url: item.url || item.gig_url || (item.cached_slug ? `/${item.seller_name || ''}/${item.cached_slug}` : null),
          level: item.seller_level || null,
          deliveryTime: item.delivery_time || null
        });
      } else if (typeof item === 'object') {
        gigs.push(...extractGigsFromJSON(item, depth + 1, visited));
      }
    }
  } else if (data && typeof data === 'object') {
    // Recurse into known container keys
    for (const key of ['gigs', 'results', 'items', 'data', 'searchResults', 'rows', 'listings']) {
      if (data[key]) {
        gigs.push(...extractGigsFromJSON(data[key], depth + 1, visited));
      }
    }
    // Check if this object itself is a gig
    if (data.gig_id || (data.title && data.seller_name)) {
      gigs.push({
        title: data.title || data.gig_title || '',
        price: data.price ? `$${data.price}` : null,
        rating: data.rating || null,
        reviews: data.num_of_reviews || null,
        seller: data.seller_name || null,
        url: data.url || data.gig_url || null,
        level: data.seller_level || null
      });
    }
  }
  return gigs;
}

async function scanTrends(keywords) {
  // Scan multiple keywords for trending gigs and competition
  const results = { timestamp: new Date().toISOString(), scans: [] };

  for (const keyword of keywords) {
    // Get autocomplete suggestions
    const suggestions = await getSearchSuggestions(keyword);

    // Get search results for this keyword
    const searchData = await scrapeSearchResults(keyword);

    results.scans.push({
      keyword,
      suggestions: Array.isArray(suggestions) ? suggestions.slice(0, 10) : suggestions,
      results: searchData
    });

    // Small delay to avoid rate limiting
    await new Promise(r => setTimeout(r, 500));
  }

  return results;
}

// ─── PAGE DATA ───

function getPageData() {
  const data = { url: location.href, title: document.title, timestamp: Date.now() };

  const scripts = document.querySelectorAll('script');
  for (const s of scripts) {
    const text = s.textContent;
    // Guard against very large script tags to prevent ReDoS
    if (text.length > 200000) continue;
    const patterns = [
      /__PERSEUS_DATA__\s*=\s*({.+?});?\s*$/ms,
      /window\.__data\s*=\s*({.+?});?\s*$/ms,
      /window\.__INITIAL_STATE__\s*=\s*({.+?});?\s*$/ms,
      /window\.initialData\s*=\s*({.+?});?\s*$/ms
    ];
    for (const pat of patterns) {
      const match = text.match(pat);
      if (match) {
        try {
          data.ssrData = JSON.parse(match[1]);
          break;
        } catch (e) { data.ssrError = e.message; }
      }
    }
    if (data.ssrData) break;
  }

  data.pageStats = scrapeVisibleStats();
  return data;
}

function scrapeVisibleStats() {
  const stats = {};

  // Cap DOM query results to prevent unbounded growth
  Array.from(document.querySelectorAll('[data-testid], [aria-label]')).slice(0, 50).forEach((el, i) => {
    const id = el.getAttribute('data-testid') || el.getAttribute('aria-label');
    const text = el.textContent.trim().replace(/\s+/g, ' ');
    if (text && text.length < 300) stats[id || `labeled_${i}`] = text;
  });

  Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).slice(0, 50).forEach(heading => {
    const label = heading.textContent.trim();
    const parent = heading.parentElement;
    if (parent && label.length < 100) {
      const parentText = parent.textContent.trim().replace(/\s+/g, ' ');
      if (parentText.length < 500 && parentText !== label)
        stats[`section_${label}`] = parentText;
    }
  });

  const classPatterns = ['stat', 'metric', 'count', 'kpi', 'dashboard', 'overview',
                         'order', 'earning', 'revenue', 'rating', 'response',
                         'impression', 'click', 'view', 'gig', 'level'];
  for (const pattern of classPatterns) {
    // Cap DOM query results to prevent unbounded growth
    Array.from(document.querySelectorAll(`[class*="${pattern}"]`)).slice(0, 50).forEach((el, i) => {
      const text = el.textContent.trim().replace(/\s+/g, ' ');
      if (text && text.length > 2 && text.length < 300) {
        const key = `${pattern}_${i}`;
        if (!stats[key]) stats[key] = text;
      }
    });
  }

  return stats;
}

// ─── DASHBOARD ───

async function fetchDashboardData() {
  const results = {};
  try { results.notifications = await fiverrFetch('/notification_items/unread_count'); }
  catch (e) { results.notifications = { error: e.message }; }
  try { results.unreadMessages = await fiverrFetch('/inbox/counters/unread'); }
  catch (e) { results.unreadMessages = { error: e.message }; }
  try { results.chatConfig = await fiverrFetch('/chat/support/config'); }
  catch (e) { results.chatConfig = { error: e.message }; }
  results.pageData = getPageData();
  // NOTE: CSRF token intentionally NOT stored here — it's only used per-request
  results.timestamp = new Date().toISOString();
  return results;
}

// ─── MESSAGE HANDLER ───

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === 'getDashboard') {
    fetchDashboardData().then(data => {
      chrome.storage.local.set({ lastDashboard: data });
      sendResponse(data);
    }).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (msg.action === 'getPageData') {
    sendResponse(getPageData());
    return true;
  }

  if (msg.action === 'checkOnline') {
    fiverrFetch(`/users/mass_is_online?user_ids=${encodeURIComponent(msg.userIds || '')}`)
      .then(data => sendResponse(data))
      .catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (msg.action === 'scanTrends') {
    const keywords = msg.keywords || [
      'python automation', 'ai chatbot', 'web scraping',
      'nextjs website', 'chatgpt prompts', 'ai content'
    ];
    scanTrends(keywords).then(data => {
      chrome.storage.local.set({ lastTrendScan: data });
      sendResponse(data);
    }).catch(err => sendResponse({ error: err.message }));
    return true;
  }

  if (msg.action === 'searchSuggestions') {
    getSearchSuggestions(msg.query || '').then(data => sendResponse(data))
      .catch(err => sendResponse({ error: err.message }));
    return true;
  }

  // Debug: test a single keyword and return detailed results
  if (msg.action === 'testSearch') {
    (async () => {
      const query = msg.query || 'python automation';
      const suggestions = await getSearchSuggestions(query);
      const results = await scrapeSearchResults(query);
      sendResponse({
        query,
        suggestionsType: Array.isArray(suggestions) ? 'array' : typeof suggestions,
        suggestionsCount: Array.isArray(suggestions) ? suggestions.length : 0,
        suggestions: Array.isArray(suggestions) ? suggestions.slice(0, 5) : suggestions,
        results,
        source: results.source || 'unknown'
      });
    })().catch(err => sendResponse({ error: err.message }));
    return true;
  }
});

// Auto-collect on seller-specific Fiverr pages
const SELLER_PAGE_PATTERNS = ['/seller_dashboard', '/selling', '/inbox', '/manage-gigs', '/analytics'];
if (SELLER_PAGE_PATTERNS.some(p => location.pathname.includes(p))) {
  setTimeout(() => {
    fetchDashboardData().then(data => {
      chrome.storage.local.set({ lastDashboard: data });
    });
  }, 3000);
}
