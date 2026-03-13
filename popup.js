let lastData = null;
let lastTrends = null;
let allCollectedGigs = [];

// ─── TABS ───
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
  });
});

// ─── HELPERS ───
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2000);
}

function setStatus(text, active = false) {
  const el = document.getElementById('status');
  el.textContent = text;
  el.className = active ? 'status active' : 'status';
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str != null ? String(str) : '';
  return div.innerHTML;
}

// Validate a value is safe to use as a CSS numeric percentage (0-100)
function safePct(value) {
  const n = parseFloat(value);
  if (!isFinite(n)) return '0';
  return String(Math.max(0, Math.min(100, n)));
}

// Validate a value is a safe CSS color (hex, rgb, or named from allowlist)
const SAFE_CSS_COLORS = new Set(['#1dbf73', '#60a5fa', '#a78bfa', '#f59e0b', '#556', '#ef4444']);
function safeCssColor(value) {
  const s = String(value || '');
  if (SAFE_CSS_COLORS.has(s)) return s;
  // Allow hex colors: #rgb or #rrggbb
  if (/^#[0-9a-fA-F]{3,6}$/.test(s)) return s;
  return '#556'; // safe fallback
}

function showError(msg) {
  const el = document.getElementById('error');
  el.textContent = msg;
  el.style.display = 'block';
}

function hideError() {
  document.getElementById('error').style.display = 'none';
}

function parsePrice(p) {
  if (!p) return 0;
  const m = String(p).match(/[\d,.]+/);
  return m ? parseFloat(m[0].replace(',', '')) : 0;
}

function updateStatsBar(data) {
  const bar = document.getElementById('stats-bar');
  bar.style.display = 'flex';

  const notifCount = data?.notifications?.count ?? 0;
  const msgCount = data?.unreadMessages?.count ?? 0;
  const notifEl = document.getElementById('stat-notif');
  const msgEl = document.getElementById('stat-msgs');

  // Use textContent — these are plain numbers, no HTML needed
  notifEl.textContent = notifCount;
  if (notifCount > 0) notifEl.classList.add('warn');

  msgEl.textContent = msgCount;
  if (msgCount > 0) msgEl.classList.add('alert');
}

function updateGigCount(count) {
  document.getElementById('stat-gigs').textContent = count;
}

function updateKeywordCount(count) {
  document.getElementById('stat-keywords').textContent = count;
}

// ─── DASHBOARD ───
function showContent(data) {
  lastData = data;
  hideError();
  setStatus(new Date().toLocaleTimeString());
  updateStatsBar(data);

  const gigList = document.getElementById('gig-list');
  gigList.innerHTML = '';
  const pageStats = data.pageData?.pageStats || {};
  const gigTitles = Object.entries(pageStats)
    .filter(([k, v]) => (k.startsWith('stat_') || k.startsWith('gig_')) &&
      v.length > 10 && !v.includes('status') && !v.includes('Active') &&
      !v.includes('Share') && !v.includes('Pause') && !v.includes('Delete') &&
      !v.includes('Activate') && !v.includes('Create') && !v.includes('Milestone'))
    .map(([k, v]) => v);

  const seen = new Set();
  let gigCount = 0;
  for (const title of gigTitles) {
    if (!seen.has(title)) {
      seen.add(title);
      gigCount++;
      const div = document.createElement('div');
      div.className = 'gig-item';
      const titleDiv = document.createElement('div');
      titleDiv.className = 'gig-title';
      titleDiv.textContent = title;
      div.appendChild(titleDiv);
      gigList.appendChild(div);
    }
  }

  updateGigCount(gigCount);

  if (gigList.children.length === 0) {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'empty-state';
    const iconDiv = document.createElement('div');
    iconDiv.className = 'icon';
    iconDiv.textContent = '\u{1F4BC}';
    emptyDiv.appendChild(iconDiv);
    const p = document.createElement('p');
    p.textContent = 'Navigate to your Fiverr gigs page to see gig list';
    emptyDiv.appendChild(p);
    gigList.appendChild(emptyDiv);
  }
}

function showLoadError(msg) {
  hideError();
  const gigList = document.getElementById('gig-list');
  gigList.innerHTML = '';
  const errDiv = document.createElement('div');
  errDiv.className = 'empty-state';
  const p = document.createElement('p');
  p.style.color = '#ef4444';
  p.textContent = msg;
  errDiv.appendChild(p);
  gigList.appendChild(errDiv);
  setStatus('Error');
}

async function fetchData() {
  hideError();
  setStatus('Loading...', true);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url?.includes('fiverr.com')) {
      const stored = await chrome.storage.local.get('lastDashboard');
      if (stored.lastDashboard) {
        showContent(stored.lastDashboard);
        setStatus('Cached');
      } else {
        showLoadError('Navigate to fiverr.com first, then click this extension.');
        showError('Navigate to fiverr.com first, then click this extension.');
        setStatus('Offline');
      }
      return;
    }
    chrome.tabs.sendMessage(tab.id, { action: 'getDashboard' }, (response) => {
      if (chrome.runtime.lastError) {
        const errMsg = 'Could not connect to Fiverr page. Try refreshing the page.';
        showLoadError(errMsg);
        showError(errMsg);
        return;
      }
      if (response?.error) {
        showLoadError(response.error);
        showError(response.error);
        return;
      }
      if (!response) {
        showLoadError('No data received from page.');
        return;
      }
      showContent(response);
    });
  } catch (err) {
    showLoadError(err.message);
    showError(err.message);
  }
}

// ─── TRENDS ───
function getRating(gig) {
  if (!gig.rating) return null;
  if (typeof gig.rating === 'object') return { score: gig.rating.score, count: gig.rating.count };
  return { score: parseFloat(gig.rating), count: gig.reviews || 0 };
}

function renderGig(gig) {
  const div = document.createElement('div');
  div.className = 'gig-item';
  div.style.cursor = gig.url ? 'pointer' : 'default';

  const titleDiv = document.createElement('div');
  titleDiv.className = 'gig-title';
  titleDiv.textContent = gig.title || '(untitled)';
  div.appendChild(titleDiv);

  const metaDiv = document.createElement('div');
  metaDiv.className = 'gig-meta';

  if (gig.price) {
    const priceSpan = document.createElement('span');
    priceSpan.className = 'price';
    priceSpan.textContent = String(gig.price);
    metaDiv.appendChild(priceSpan);
  }

  const r = getRating(gig);
  if (r && r.score) {
    const ratingSpan = document.createElement('span');
    ratingSpan.className = 'rating';
    ratingSpan.textContent = `${Number(r.score).toFixed(1)} ★ (${r.count || 0})`;
    metaDiv.appendChild(ratingSpan);
  }

  if (gig.seller) {
    const sellerSpan = document.createElement('span');
    sellerSpan.className = 'seller';
    sellerSpan.textContent = gig.seller;
    metaDiv.appendChild(sellerSpan);
  }

  if (gig.level) {
    const lvl = String(gig.level).replace(/_/g, ' ').replace(/seller/i, '').trim();
    const levelSpan = document.createElement('span');
    levelSpan.className = 'level';
    levelSpan.textContent = lvl;
    metaDiv.appendChild(levelSpan);
  }

  div.appendChild(metaDiv);

  if (gig.url) {
    const rawUrl = gig.url.startsWith('http') ? gig.url : `https://www.fiverr.com${gig.url}`;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        div.addEventListener('click', () => chrome.tabs.create({ url: rawUrl }));
      }
    } catch (e) { /* invalid URL, no click handler */ }
  }
  return div;
}

function renderTrends(data) {
  lastTrends = data;
  const container = document.getElementById('trend-results');
  container.innerHTML = '';
  allCollectedGigs = [];

  if (!data.scans || data.scans.length === 0) {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'empty-state';
    const p = document.createElement('p');
    p.textContent = 'No results';
    emptyDiv.appendChild(p);
    container.appendChild(emptyDiv);
    return;
  }

  let totalGigs = 0;
  for (const scan of data.scans) {
    const group = document.createElement('div');
    group.className = 'trend-group';
    const gigCount = scan.results?.gigCount || scan.results?.gigs?.length || 0;
    totalGigs += gigCount;

    const keywordText = document.createTextNode(scan.keyword + ' ');
    group.appendChild(keywordText);
    const badge = document.createElement('span');
    badge.className = 'count-badge';
    badge.textContent = `(${gigCount} gigs)`;
    group.appendChild(badge);
    container.appendChild(group);

    if (Array.isArray(scan.suggestions) && scan.suggestions.length > 0) {
      const suggTexts = scan.suggestions.map(s =>
        typeof s === 'string' ? s : (s.text || s.value || JSON.stringify(s))
      ).slice(0, 5);
      const tagsDiv = document.createElement('div');
      tagsDiv.className = 'tags-row';
      tagsDiv.textContent = 'Related: ' + suggTexts.join(' | ');
      container.appendChild(tagsDiv);
    }

    if (scan.results?.gigs?.length > 0) {
      const sourceDiv = document.createElement('div');
      sourceDiv.style.cssText = 'font-size:9px;color:#445;padding:2px 0';
      sourceDiv.textContent = `Source: ${scan.results.source || 'unknown'}`;
      container.appendChild(sourceDiv);

      for (const gig of scan.results.gigs.slice(0, 8)) {
        container.appendChild(renderGig(gig));
        allCollectedGigs.push({ ...gig, keyword: scan.keyword });
      }
    } else if (scan.results?.error) {
      const errDiv = document.createElement('div');
      errDiv.style.cssText = 'font-size:11px;color:#ef4444;padding:4px 0';
      errDiv.textContent = `Error: ${scan.results.error}`;
      container.appendChild(errDiv);
    }
  }

  updateKeywordCount(data.scans.length);
  updateInsights(allCollectedGigs, data.scans);
  setStatus(`${totalGigs} gigs across ${data.scans.length} keywords`);
}

async function scanKeywords(keywords) {
  const scanStatus = document.getElementById('scan-status');
  scanStatus.style.display = 'block';
  setStatus('Scanning...', true);

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url?.includes('fiverr.com')) {
      showToast('Navigate to fiverr.com first');
      scanStatus.style.display = 'none';
      setStatus('Ready');
      return;
    }
    chrome.tabs.sendMessage(tab.id, { action: 'scanTrends', keywords }, (response) => {
      scanStatus.style.display = 'none';
      if (chrome.runtime.lastError) {
        showToast('Error: refresh the Fiverr page');
        setStatus('Error');
        return;
      }
      if (response?.error) { showToast(response.error); setStatus('Error'); return; }
      renderTrends(response);
    });
  } catch (err) {
    scanStatus.style.display = 'none';
    showToast(err.message);
    setStatus('Error');
  }
}

// ─── INSIGHTS ───
function updateInsights(gigs, scans) {
  if (!gigs || gigs.length === 0) return;

  // Rating distribution (prices are rarely available from Fiverr search)
  const ratingRanges = [
    { label: '5.0', min: 5.0, max: 5.0, color: '#1dbf73' },
    { label: '4.9', min: 4.9, max: 4.99, color: '#60a5fa' },
    { label: '4.7-4.8', min: 4.7, max: 4.89, color: '#a78bfa' },
    { label: '<4.7', min: 0.01, max: 4.69, color: '#f59e0b' },
    { label: 'No rating', min: -1, max: -1, color: '#556' }
  ];
  const counts = ratingRanges.map(r => ({
    ...r,
    count: r.label === 'No rating'
      ? gigs.filter(g => { const rt = getRating(g); return !rt || !rt.score || rt.score === 0; }).length
      : gigs.filter(g => {
          const rt = getRating(g);
          if (!rt || !rt.score) return false;
          return rt.score >= r.min && rt.score <= r.max;
        }).length
  }));
  const maxCount = Math.max(...counts.map(c => c.count), 1);

  const priceAnalysis = document.getElementById('price-analysis');
  priceAnalysis.innerHTML = '';
  for (const c of counts) {
    const barDiv = document.createElement('div');
    barDiv.className = 'price-bar';

    const labelDiv = document.createElement('div');
    labelDiv.className = 'price-bar-label';
    labelDiv.textContent = c.label;
    barDiv.appendChild(labelDiv);

    const trackDiv = document.createElement('div');
    trackDiv.style.cssText = 'flex:1;background:rgba(255,255,255,0.05);border-radius:3px;overflow:hidden';
    const fillDiv = document.createElement('div');
    fillDiv.className = 'price-bar-fill';
    // Use validated CSS values — no direct interpolation from external data
    fillDiv.style.width = safePct((c.count / maxCount) * 100) + '%';
    fillDiv.style.background = safeCssColor(c.color);
    trackDiv.appendChild(fillDiv);
    barDiv.appendChild(trackDiv);

    const valueDiv = document.createElement('div');
    valueDiv.className = 'price-bar-value';
    valueDiv.textContent = c.count;
    barDiv.appendChild(valueDiv);

    priceAnalysis.appendChild(barDiv);
  }

  // Top sellers
  const sellerMap = {};
  gigs.forEach(g => {
    if (g.seller) {
      if (!sellerMap[g.seller]) sellerMap[g.seller] = { name: g.seller, count: 0, level: null, avgRating: 0, ratings: [], totalReviews: 0 };
      sellerMap[g.seller].count++;
      if (g.level) sellerMap[g.seller].level = g.level;
      const rt = getRating(g);
      if (rt && rt.score) {
        sellerMap[g.seller].ratings.push(rt.score);
        sellerMap[g.seller].totalReviews += (rt.count || 0);
      }
    }
  });
  const topSellers = Object.values(sellerMap).sort((a, b) => b.count - a.count).slice(0, 10);
  topSellers.forEach(s => {
    if (s.ratings.length > 0) s.avgRating = (s.ratings.reduce((a, b) => a + b, 0) / s.ratings.length).toFixed(1);
  });

  const sellerEl = document.getElementById('seller-analysis');
  sellerEl.innerHTML = '';
  if (topSellers.length > 0) {
    for (const s of topSellers) {
      const lvl = s.level ? s.level.replace(/_/g, ' ').replace(/seller/i, '').trim() : '';

      const item = document.createElement('div');
      item.className = 'gig-item';
      item.style.cursor = 'default';

      const titleDiv = document.createElement('div');
      titleDiv.className = 'gig-title';
      titleDiv.style.color = '#60a5fa';
      titleDiv.textContent = s.name;
      if (lvl) {
        const lvlSpan = document.createElement('span');
        lvlSpan.className = 'level';
        lvlSpan.textContent = lvl;
        titleDiv.appendChild(lvlSpan);
      }
      item.appendChild(titleDiv);

      const metaDiv = document.createElement('div');
      metaDiv.className = 'gig-meta';

      const countSpan = document.createElement('span');
      countSpan.className = 'price';
      countSpan.textContent = `${s.count} gig${s.count > 1 ? 's' : ''}`;
      metaDiv.appendChild(countSpan);

      if (s.avgRating) {
        const ratingSpan = document.createElement('span');
        ratingSpan.className = 'rating';
        ratingSpan.textContent = `${s.avgRating} ★`;
        metaDiv.appendChild(ratingSpan);
      }

      if (s.totalReviews) {
        const reviewSpan = document.createElement('span');
        reviewSpan.style.color = '#556';
        reviewSpan.textContent = `${s.totalReviews.toLocaleString()} reviews`;
        metaDiv.appendChild(reviewSpan);
      }

      item.appendChild(metaDiv);
      sellerEl.appendChild(item);
    }
  }

  // Keyword competition
  if (scans && scans.length > 0) {
    const kwData = scans.map(s => ({
      keyword: s.keyword,
      gigCount: s.results?.gigCount || s.results?.gigs?.length || 0,
      avgPrice: 0,
      suggestions: Array.isArray(s.suggestions) ? s.suggestions.length : 0
    }));
    kwData.forEach(kw => {
      const kwGigs = gigs.filter(g => g.keyword === kw.keyword && g.price);
      if (kwGigs.length > 0) {
        kw.avgPrice = (kwGigs.reduce((sum, g) => sum + parsePrice(g.price), 0) / kwGigs.length).toFixed(0);
      }
    });
    kwData.sort((a, b) => b.gigCount - a.gigCount);

    const kwEl = document.getElementById('keyword-analysis');
    kwEl.innerHTML = '';
    for (const kw of kwData) {
      const item = document.createElement('div');
      item.className = 'gig-item';
      item.style.cursor = 'default';

      const titleDiv = document.createElement('div');
      titleDiv.className = 'gig-title';
      titleDiv.textContent = kw.keyword;
      item.appendChild(titleDiv);

      const metaDiv = document.createElement('div');
      metaDiv.className = 'gig-meta';

      const gigsSpan = document.createElement('span');
      gigsSpan.className = 'price';
      gigsSpan.textContent = `${kw.gigCount} gigs`;
      metaDiv.appendChild(gigsSpan);

      if (kw.avgPrice > 0) {
        const priceSpan = document.createElement('span');
        priceSpan.style.color = '#888';
        priceSpan.textContent = `Avg $${kw.avgPrice}`;
        metaDiv.appendChild(priceSpan);
      }

      if (kw.suggestions > 0) {
        const suggSpan = document.createElement('span');
        suggSpan.style.color = '#556';
        suggSpan.textContent = `${kw.suggestions} related`;
        metaDiv.appendChild(suggSpan);
      }

      item.appendChild(metaDiv);
      kwEl.appendChild(item);
    }
  }
}

// ─── EVENTS ───
document.getElementById('btn-refresh').addEventListener('click', fetchData);

document.getElementById('btn-export').addEventListener('click', async () => {
  if (!lastData) { showToast('No data'); return; }
  try {
    await navigator.clipboard.writeText(JSON.stringify(lastData, null, 2));
    showToast('Dashboard JSON copied!');
  } catch (err) {
    showToast('Clipboard error: ' + err.message);
  }
});

document.getElementById('btn-export-trends').addEventListener('click', async () => {
  if (!lastTrends) { showToast('Scan first'); return; }
  try {
    await navigator.clipboard.writeText(JSON.stringify(lastTrends, null, 2));
    showToast('Trends JSON copied!');
  } catch (err) {
    showToast('Clipboard error: ' + err.message);
  }
});

document.getElementById('btn-scan').addEventListener('click', () => {
  const input = document.getElementById('keyword-input').value.trim();
  if (!input) { showToast('Enter keywords'); return; }
  const keywords = input.split(',').map(k => k.trim()).filter(Boolean);
  scanKeywords(keywords);
});

document.getElementById('keyword-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('btn-scan').click();
});

document.getElementById('btn-scan-all').addEventListener('click', () => {
  scanKeywords([
    'python automation', 'ai chatbot', 'web scraping',
    'chatgpt prompts', 'nextjs website', 'ai content writer',
    'landing page', 'api integration', 'data analysis',
    'prompt engineering', 'ai agent', 'workflow automation'
  ]);
});

document.getElementById('btn-save-file').addEventListener('click', () => {
  if (!lastData) { showToast('No data'); return; }
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  chrome.runtime.sendMessage({
    action: 'exportToFile',
    data: lastData,
    filename: `dashboard-${ts}.json`
  }, (resp) => {
    if (chrome.runtime.lastError) { showToast('Extension error'); return; }
    showToast(resp?.status === 'ok' ? 'Saved to Downloads/fiverr_data/' : 'Save failed');
  });
});

document.getElementById('btn-save-trends').addEventListener('click', () => {
  if (!lastTrends) { showToast('Scan first'); return; }
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  chrome.runtime.sendMessage({
    action: 'exportToFile',
    data: lastTrends,
    filename: `trends-${ts}.json`
  }, (resp) => {
    if (chrome.runtime.lastError) { showToast('Extension error'); return; }
    showToast(resp?.status === 'ok' ? 'Saved to Downloads/fiverr_data/' : 'Save failed');
  });
});

// ─── INIT ───
fetchData();

// Show auto-collect status
chrome.runtime.sendMessage({ action: 'getAutoCollectStatus' }, (resp) => {
  if (chrome.runtime.lastError) { return; }
  const el = document.getElementById('auto-status');
  if (resp?.lastAutoCollect) {
    const d = new Date(resp.lastAutoCollect);
    el.textContent = `Auto-collect: last ${d.toLocaleTimeString()} | every 30 min`;
  } else {
    el.textContent = 'Auto-collect: active (every 30 min)';
  }
});

// Clear stale cached trends from previous versions
chrome.storage.local.remove(['lastTrendScan']);
