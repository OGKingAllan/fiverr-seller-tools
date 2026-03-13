// Fiverr Seller Tools — Background Service Worker
// Auto-collects dashboard data every 30 min and exports to fiverr_data/

const ALARM_NAME = 'fiverr-auto-collect';
const COLLECT_INTERVAL_MIN = 30;

// Set up alarm on install
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: COLLECT_INTERVAL_MIN });
  console.log('[Fiverr Tools] Alarm set: every', COLLECT_INTERVAL_MIN, 'min');
});

// Also set up on startup — check if alarm exists before creating to avoid duplicates
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.get(ALARM_NAME, (existing) => {
    if (!existing) {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: COLLECT_INTERVAL_MIN });
    }
  });
});

// Handle alarm — find best Fiverr seller tab and collect data
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;

  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.fiverr.com/*' });
    if (tabs.length === 0) {
      console.log('[Fiverr Tools] No Fiverr tab open, skipping collection');
      return;
    }

    // Prefer seller dashboard or selling pages for richer data
    const sellerTab = tabs.find(t =>
      t.url && (t.url.includes('/seller_dashboard') || t.url.includes('/selling'))
    ) || tabs[0];

    chrome.tabs.sendMessage(sellerTab.id, { action: 'getDashboard' }, (response) => {
      if (chrome.runtime.lastError || !response) return;

      // Don't overwrite valid data with an error response
      if (response.error) {
        console.warn('[Fiverr Tools] Auto-collect got error response:', response.error);
        return;
      }

      const entry = {
        ...response,
        collectedAt: new Date().toISOString(),
        autoCollected: true
      };
      chrome.storage.local.set({
        lastDashboard: entry,
        lastAutoCollect: entry.collectedAt
      });
      console.log('[Fiverr Tools] Auto-collected at', entry.collectedAt);
    });
  } catch (e) {
    console.error('[Fiverr Tools] Auto-collect error:', e);
  }
});

// Handle messages from popup and content scripts
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Validate sender — only accept messages from this extension itself
  if (sender.id !== chrome.runtime.id) return;

  if (msg.action === 'exportToFile') {
    const data = msg.data;
    const safeFilename = (msg.filename || 'fiverr-export.json')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .substring(0, 100);

    const json = JSON.stringify(data, null, 2);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    const b64 = btoa(binary);
    const url = 'data:application/json;base64,' + b64;

    chrome.downloads.download({
      url: url,
      filename: `fiverr_data/${safeFilename}`,
      saveAs: false,
      conflictAction: 'overwrite'
    }, (downloadId) => {
      sendResponse({ status: 'ok', downloadId });
    });
    return true;
  }

  if (msg.action === 'getAutoCollectStatus') {
    chrome.storage.local.get('lastAutoCollect', (result) => {
      sendResponse({ lastAutoCollect: result.lastAutoCollect || null });
    });
    return true;
  }

  // Unknown action — return error so caller isn't left hanging
  sendResponse({ status: 'error', message: 'Unknown action' });
  return false;
});
