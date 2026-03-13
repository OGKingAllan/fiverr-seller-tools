# Fiverr Seller Tools

Chrome Extension for Fiverr sellers. Dashboard stats, order monitoring, trend scanning, and auto-export. v2.0

## Features

- **Dashboard Overview** — See your gig stats, notifications, unread messages, and active gigs at a glance
- **Trend Scanner** — Search any keyword to see top gigs, pricing, ratings, seller levels, and related suggestions
- **Insights Tab** — Rating distribution, top sellers analysis, and keyword competition breakdown
- **Auto-Collect** — Background service worker collects dashboard data every 30 minutes automatically
- **Export** — Copy data as JSON to clipboard or save directly to `Downloads/fiverr_data/`
- **Default Keywords** — One-click scan of 12 popular freelancing categories (Python automation, AI chatbot, web scraping, etc.)

## Installation

1. Clone this repository or download the ZIP
2. Open Chrome and go to `chrome://extensions/`
3. Enable **Developer mode** (toggle in the top right)
4. Click **Load unpacked** and select the extension folder
5. Navigate to [fiverr.com](https://www.fiverr.com) and click the extension icon

## How It Works

- **Content Script** runs on Fiverr seller pages (`seller_dashboard`, `selling`, `inbox`, `manage-gigs`, `analytics`, `search`). It extracts data from Fiverr's internal APIs and page DOM — notifications, messages, gig listings, and search results.
- **Background Service Worker** sets a 30-minute alarm to auto-collect dashboard snapshots from any open Fiverr tab.
- **Popup UI** displays three tabs (Dashboard, Trends, Insights) with a dark theme matching Fiverr's brand colors. All rendering uses safe DOM construction (no innerHTML with external data).
- **Trend scanning** hits Fiverr's autocomplete and search endpoints, then parses results from Perseus SSR data, internal APIs, or DOM fallback — whichever returns data first.

## Permissions

| Permission | Why |
|------------|-----|
| `storage` | Cache dashboard data and trend scan results locally |
| `alarms` | Schedule auto-collection every 30 minutes |
| `downloads` | Save JSON exports to `Downloads/fiverr_data/` |
| `tabs` | Query active Fiverr tabs for data collection |
| `host_permissions: fiverr.com` | Access Fiverr pages and internal APIs |

## Tech

- Chrome Manifest V3
- Vanilla JS (no frameworks, no build step)
- Content Security Policy restricted to `self` + Fiverr domain
