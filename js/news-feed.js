// ── News Feed — standalone client ──────────────────────────────────────

// ── State ──────────────────────────────────────────────────────────────
const NEWS_FEED_SETTINGS_KEY = 'portf-news-settings';
const _SAVED_KEY = 'portf-news-saved';
const _SEEN_KEY = 'portf-news-seen';
const _HIDDEN_KEY = 'portf-news-hidden';
const NEWS_FEED_SOURCE_CATALOG = [
  { id:'coindesk', label:'CoinDesk', type:'crypto', defaultOn:true },
  { id:'cointelegraph', label:'CoinTelegraph', type:'crypto', defaultOn:true },
  { id:'decrypt', label:'Decrypt', type:'crypto', defaultOn:true },
  { id:'theblock', label:'The Block', type:'defi', defaultOn:true },
  { id:'thedefiant', label:'The Defiant', type:'defi', defaultOn:true },
  { id:'bbc', label:'BBC', type:'macro', defaultOn:true },
  { id:'wsjmarkets', label:'WSJ Markets', type:'macro', defaultOn:true },
  { id:'cnbc', label:'CNBC Finance', type:'macro', defaultOn:true },
  { id:'marketwatch', label:'MarketWatch', type:'macro', defaultOn:true },
  { id:'ft', label:'FT', type:'macro', defaultOn:true },
];
const NEWS_FEED_CATEGORY_TYPES = ['crypto', 'defi', 'macro'];

let _newsFeedRawPool = [];
let _newsFeedSettings = { categories:{}, sources:{}, keywords:[], titleBlacklist:[], telegramHandles:[], newsletters:[] };
let _newsFeedSaved = [];
let _newsFeedSeen = {};
let _newsFeedHidden = {};
let _newsFeedTimeWindow = 24;
let _newsFeedCategoryFilter = '';

// ── Utilities ──────────────────────────────────────────────────────────
function dashEsc(s) { return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c)); }

// ── Load / Persist ─────────────────────────────────────────────────────
function newsFeedLoadSettings() {
  try {
    const raw = localStorage.getItem(NEWS_FEED_SETTINGS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      _newsFeedSettings = { categories:p.categories||{}, sources:p.sources||{}, keywords:p.keywords||[],
        titleBlacklist:p.titleBlacklist||[], telegramHandles:p.telegramHandles||[], newsletters:p.newsletters||[] };
    }
  } catch(e) {}
}
function newsFeedSaveSettings() {
  try { localStorage.setItem(NEWS_FEED_SETTINGS_KEY, JSON.stringify(_newsFeedSettings)); } catch(e) {}
}
function newsFeedLoadSaved() {
  try { const r = localStorage.getItem(_SAVED_KEY); if (r) _newsFeedSaved = JSON.parse(r); } catch(e) {}
  if (!Array.isArray(_newsFeedSaved)) _newsFeedSaved = [];
}
function newsFeedSaveSaved() {
  try { localStorage.setItem(_SAVED_KEY, JSON.stringify(_newsFeedSaved)); } catch(e) {}
}
function newsFeedLoadSeen() {
  try { const r = localStorage.getItem(_SEEN_KEY); if (r) _newsFeedSeen = JSON.parse(r); } catch(e) {}
}
function newsFeedSaveSeen() {
  try { localStorage.setItem(_SEEN_KEY, JSON.stringify(_newsFeedSeen)); } catch(e) {}
}
function newsFeedLoadHidden() {
  try { const r = localStorage.getItem(_HIDDEN_KEY); if (r) _newsFeedHidden = JSON.parse(r); } catch(e) {}
}
function newsFeedSaveHidden() {
  try { localStorage.setItem(_HIDDEN_KEY, JSON.stringify(_newsFeedHidden)); } catch(e) {}
}

// ── Saved CRUD ─────────────────────────────────────────────────────────
function newsFeedToggleSaved(item) {
  const url = item.url || '#';
  const idx = _newsFeedSaved.findIndex(s => s.url === url);
  if (idx >= 0) { _newsFeedSaved.splice(idx, 1); } else { _newsFeedSaved.unshift({ ...item, savedAt:Date.now() }); }
  newsFeedSaveSaved();
  newsFeedRenderSaved();
}
function newsFeedIsSaved(url) { return _newsFeedSaved.some(s => s.url === url); }
function newsFeedRemoveSavedByUrl(url) {
  _newsFeedSaved = _newsFeedSaved.filter(s => s.url !== url);
  newsFeedSaveSaved();
  newsFeedRenderSaved();
}

// ── Seen / Hidden ──────────────────────────────────────────────────────
function newsFeedMarkSeen(url) {
  if (!url) return;
  _newsFeedSeen[url] = Date.now();
  newsFeedSaveSeen();
}
function newsFeedToggleHidden(url) {
  if (!url) return;
  if (_newsFeedHidden[url]) { delete _newsFeedHidden[url]; } else { _newsFeedHidden[url] = Date.now(); }
  newsFeedSaveHidden();
  newsFeedRenderCenterFeed();
}

// ── Fetch ──────────────────────────────────────────────────────────────
async function fetchDailyNews(force = false) {
  const feed = document.getElementById('newsFeedFeed');
  if (!feed) return;
  feed.innerHTML = '<div class="news-feed-loading">Loading news…</div>';

  try {
    const params = new URLSearchParams({ window: String(_newsFeedTimeWindow) });
    const tg = (_newsFeedSettings.telegramHandles||[]).map(h => `${h.handle}:${h.category}`).join(',');
    if (tg) params.set('tg', tg);
    const nl = (_newsFeedSettings.newsletters||[]).map(n => `${encodeURIComponent(n.label)}|${encodeURIComponent(n.feedUrl)}|${n.category}`).join(',');
    if (nl) params.set('nl', nl);

    const res = await fetch(`/api/news?${params.toString()}`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    _newsFeedRawPool = data.feedItems || data.items || [];
    newsFeedRenderCenterFeed();
  } catch (e) {
    feed.innerHTML = `<div class="news-feed-empty">Failed to load news: ${dashEsc(e.message)}</div>`;
  }
}

// ── Filter + Sort ──────────────────────────────────────────────────────
function newsFeedApplyFilters() {
  let items = [...(_newsFeedRawPool || [])];
  // Category filter
  if (_newsFeedCategoryFilter) items = items.filter(i => (i.type||'') === _newsFeedCategoryFilter);
  // Source filter
  const srcSettings = _newsFeedSettings.sources || {};
  items = items.filter(i => {
    const srcId = (i.source||'').toLowerCase().replace(/[^a-z]/g,'');
    if (srcSettings[srcId] === false) return false;
    return true;
  });
  // Hidden
  items = items.filter(i => !_newsFeedHidden[i.url]);
  // Keywords
  const kws = (_newsFeedSettings.keywords||[]).filter(Boolean);
  if (kws.length) {
    items = items.filter(i => {
      const text = ((i.title||'') + ' ' + (i.desc||'')).toLowerCase();
      return kws.some(k => text.includes(k.toLowerCase()));
    });
  }
  // Title blacklist
  const bl = (_newsFeedSettings.titleBlacklist||[]).filter(Boolean);
  if (bl.length) {
    items = items.filter(i => !bl.some(b => (i.title||'').toLowerCase().includes(b.toLowerCase())));
  }
  return items;
}

function newsFeedOrderForDisplay(items) {
  return items.sort((a, b) => {
    const sa = (new Date(b.pubDate||'')).getTime() - (new Date(a.pubDate||'')).getTime();
    return sa || 0;
  });
}

// ── Rendering ──────────────────────────────────────────────────────────
function newsFeedRenderCenterFeed() {
  const feed = document.getElementById('newsFeedFeed');
  if (!feed) return;

  const filtered = newsFeedApplyFilters();
  const ordered = newsFeedOrderForDisplay(filtered);

  if (!ordered.length) {
    feed.innerHTML = '<div class="news-feed-empty">No matching articles.</div>';
    return;
  }

  feed.innerHTML = ordered.map(item => {
    const url = item.url || '#';
    const saved = newsFeedIsSaved(url);
    const source = item.source || '';
    const type = item.type || 'macro';
    const timeAgo = newsFeedTimeAgo(item.pubDate);
    return `<div class="news-feed-card" onclick="newsFeedCardClick('${dashEsc(url)}')" data-url="${dashEsc(url)}">
      <div style="flex:1;min-width:0;">
        <div class="news-feed-card-tags">
          <span class="news-feed-card-tag ${type}">${dashEsc(type)}</span>
          ${source ? `<span class="news-feed-card-tag meta">${dashEsc(source)}</span>` : ''}
        </div>
        <div class="news-feed-card-title">${dashEsc(item.title||'')}</div>
        ${item.desc ? `<div class="news-feed-card-snippet">${dashEsc(item.desc)}</div>` : ''}
        <div class="news-feed-card-footer">
          <span class="news-feed-card-time">${dashEsc(timeAgo)}</span>
        </div>
      </div>
      <div class="news-feed-card-actions">
        <button class="news-feed-card-star ${saved ? 'saved' : ''}" onclick="event.stopPropagation();newsFeedToggleSaved(item)" title="Save">★</button>
        <button class="news-feed-card-hide" onclick="event.stopPropagation();newsFeedToggleHidden('${dashEsc(url)}')" title="Hide">✕</button>
      </div>
    </div>`;
  }).join('');
}

function newsFeedCardClick(url) {
  if (url && url !== '#') {
    newsFeedMarkSeen(url);
    window.open(url, '_blank', 'noopener');
  }
}

function newsFeedTimeAgo(pubDate) {
  if (!pubDate) return '';
  const ts = Date.parse(pubDate);
  if (!Number.isFinite(ts)) return '';
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + 'm ago';
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + 'h ago';
  const days = Math.floor(hrs / 24);
  return days + 'd ago';
}

// ── Saved Rendering ────────────────────────────────────────────────────
function newsFeedRenderSaved() {
  const el = document.getElementById('newsFeedSavedList');
  if (!el) return;
  if (!_newsFeedSaved.length) {
    el.innerHTML = '<div class="news-feed-saved-empty">Star articles to save them here.</div>';
    return;
  }
  el.innerHTML = _newsFeedSaved.slice(0, 30).map(item => {
    const url = item.url || '#';
    const type = item.type || 'macro';
    return `<div class="news-feed-saved-card" onclick="window.open('${dashEsc(url)}','_blank','noopener')">
      <button class="news-feed-saved-remove" onclick="event.stopPropagation();newsFeedRemoveSavedByUrl('${dashEsc(url)}')" title="Remove">✕</button>
      <div class="news-feed-card-tags">
        <span class="news-feed-card-tag ${type}">${dashEsc(type)}</span>
      </div>
      <div class="news-feed-card-title">${dashEsc(item.title||'')}</div>
      <div class="news-feed-card-footer">
        <span class="news-feed-card-time">${dashEsc(newsFeedTimeAgo(item.pubDate))}</span>
      </div>
    </div>`;
  }).join('');
}

// ── Lens (Filters UI) ─────────────────────────────────────────────────
function newsFeedRenderLens() {
  const el = document.getElementById('newsFeedLens');
  if (!el) return;
  el.innerHTML = `
    <div style="font-size:0.65rem;color:var(--t3);font-weight:700;text-transform:uppercase;letter-spacing:0.07em;margin-bottom:4px;">Category</div>
    ${NEWS_FEED_CATEGORY_TYPES.map(t => `
      <button class="news-feed-lens-chip ${_newsFeedCategoryFilter === t ? 'active' : ''}" onclick="newsFeedSetCategory('${t}')">${t}</button>
    `).join('')}
    <button class="news-feed-lens-chip ${!_newsFeedCategoryFilter ? 'active' : ''}" onclick="newsFeedSetCategory('')" style="margin-top:2px;">All</button>
    <div style="font-size:0.65rem;color:var(--t3);font-weight:700;text-transform:uppercase;letter-spacing:0.07em;margin:8px 0 4px;">Time</div>
    ${[8,24,48,168].map(h => `
      <button class="news-feed-lens-chip ${_newsFeedTimeWindow === h ? 'active' : ''}" onclick="newsFeedSetTimeWindow(${h})">${h < 24 ? h+'h' : h/24+'d'}</button>
    `).join('')}
    <div style="font-size:0.65rem;color:var(--t3);font-weight:700;text-transform:uppercase;letter-spacing:0.07em;margin:8px 0 4px;">Sources</div>
    <div id="newsFeedSourceToggles"></div>
    <button class="news-feed-lens-chip" onclick="newsFeedOpenSettings()" style="margin-top:8px;">⚙ Settings</button>
  `;
  newsFeedRenderSourceToggles();
}

function newsFeedRenderSourceToggles() {
  const el = document.getElementById('newsFeedSourceToggles');
  if (!el) return;
  const srcSettings = _newsFeedSettings.sources || {};
  el.innerHTML = NEWS_FEED_SOURCE_CATALOG.map(s => {
    const on = srcSettings[s.id] !== false;
    return `<label style="display:flex;align-items:center;gap:4px;font-size:0.62rem;color:var(--t2);cursor:pointer;">
      <input type="checkbox" ${on ? 'checked' : ''} onchange="newsFeedToggleSource('${s.id}', this.checked)" style="accent-color:var(--teal);">
      ${dashEsc(s.label)}
    </label>`;
  }).join('');
}

function newsFeedSetCategory(cat) {
  _newsFeedCategoryFilter = cat;
  newsFeedRenderLens();
  newsFeedRenderCenterFeed();
}

function newsFeedSetTimeWindow(h) {
  _newsFeedTimeWindow = h;
  newsFeedRenderLens();
  fetchDailyNews(true);
}

function newsFeedToggleSource(id, on) {
  if (!_newsFeedSettings.sources) _newsFeedSettings.sources = {};
  _newsFeedSettings.sources[id] = on;
  newsFeedSaveSettings();
  newsFeedRenderLens();
  newsFeedRenderCenterFeed();
}

// ── Quick Links ────────────────────────────────────────────────────────
function newsFeedRenderQuickLinks() {
  const el = document.getElementById('newsFeedQuickLinks');
  if (!el) return;
  const links = _newsFeedSettings.quickLinks || [];
  if (!links.length) { el.innerHTML = '<div style="font-size:0.62rem;color:var(--t3);">No quick links.</div>'; return; }
  el.innerHTML = links.map((l, i) => `
    <div class="news-feed-quick-link-row">
      <span class="news-feed-quick-link-label" onclick="window.open('${dashEsc(l.url)}','_blank','noopener')">${dashEsc(l.label||l.url)}</span>
      <button class="news-feed-quick-link-remove" onclick="newsFeedRemoveQuickLink(${i})">✕</button>
    </div>
  `).join('');
}

function addQuickLink() {
  const input = document.getElementById('quickLinkInput');
  const url = (input?.value||'').trim();
  if (!url) return;
  if (!_newsFeedSettings.quickLinks) _newsFeedSettings.quickLinks = [];
  _newsFeedSettings.quickLinks.unshift({ url, label: url.replace(/^https?:\/\//,'').split('/')[0], addedAt:Date.now() });
  if (_newsFeedSettings.quickLinks.length > 50) _newsFeedSettings.quickLinks = _newsFeedSettings.quickLinks.slice(0, 50);
  newsFeedSaveSettings();
  newsFeedRenderQuickLinks();
  if (input) input.value = '';
}

function newsFeedRemoveQuickLink(idx) {
  if (!_newsFeedSettings.quickLinks) return;
  _newsFeedSettings.quickLinks.splice(idx, 1);
  newsFeedSaveSettings();
  newsFeedRenderQuickLinks();
}

// ── Settings Drawer ────────────────────────────────────────────────────
function newsFeedOpenSettings() {
  const el = document.getElementById('newsFeedSettingsDrawer');
  if (!el) return;
  el.classList.add('open');
  newsFeedBuildSettingsForm();
}
function newsFeedCloseSettings() {
  const el = document.getElementById('newsFeedSettingsDrawer');
  if (el) el.classList.remove('open');
}

function newsFeedBuildSettingsForm() {
  const el = document.getElementById('newsFeedSettingsDrawer');
  if (!el) return;
  const kws = (_newsFeedSettings.keywords||[]);
  el.innerHTML = `
    <div class="news-feed-settings-head">
      <div class="news-feed-settings-title">Settings</div>
      <button class="news-feed-settings-close" onclick="newsFeedCloseSettings()">✕</button>
    </div>
    <div class="news-feed-settings-section">
      <div class="news-feed-settings-label">Keywords (match any)</div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px;" id="newsFeedKeywordChips">
        ${kws.map((k,i) => `<span style="background:rgba(94,234,212,0.1);border-radius:4px;padding:1px 7px;font-size:0.65rem;display:flex;align-items:center;gap:4px;">${dashEsc(k)}<span style="cursor:pointer;opacity:0.5;" onclick="newsFeedRemoveKeyword(${i})">✕</span></span>`).join('')}
      </div>
      <div style="display:flex;gap:4px;">
        <input class="form-input" id="newsFeedKeywordInput" placeholder="Add keyword…" style="flex:1;font-size:0.65rem;padding:3px 6px;">
        <button class="btn btn-secondary" onclick="newsFeedAddKeyword()" style="font-size:0.65rem;padding:3px 8px;">Add</button>
      </div>
    </div>
    <div class="news-feed-settings-section">
      <div class="news-feed-settings-label">Title Blacklist (hide if contains)</div>
      <div style="display:flex;gap:4px;">
        <input class="form-input" id="newsFeedBlacklistInput" placeholder="e.g. sponsored" style="flex:1;font-size:0.65rem;padding:3px 6px;">
        <button class="btn btn-secondary" onclick="newsFeedAddBlacklist()" style="font-size:0.65rem;padding:3px 8px;">Add</button>
      </div>
    </div>
    <div class="news-feed-settings-section">
      <div class="news-feed-settings-label">Telegram Channels</div>
      <div id="newsFeedTelegramList"></div>
      <div class="news-feed-add-telegram">
        <input class="form-input" id="newsFeedTelegramInput" placeholder="handle or t.me/…" style="flex:1;font-size:0.65rem;padding:3px 6px;">
        <select id="newsFeedTelegramCategory" style="font-size:0.65rem;"><option value="crypto">Crypto</option><option value="defi">DeFi</option><option value="macro">Macro</option></select>
        <button class="btn btn-secondary" onclick="newsFeedAddTelegram()" style="font-size:0.65rem;padding:3px 8px;">Add</button>
      </div>
    </div>
  `;
  newsFeedRenderTelegramList();
}

function newsFeedAddKeyword() {
  const input = document.getElementById('newsFeedKeywordInput');
  const val = (input?.value||'').trim();
  if (!val) return;
  if (!_newsFeedSettings.keywords) _newsFeedSettings.keywords = [];
  _newsFeedSettings.keywords.push(val);
  newsFeedSaveSettings();
  newsFeedBuildSettingsForm();
  newsFeedRenderCenterFeed();
  if (input) input.value = '';
}
function newsFeedRemoveKeyword(i) {
  _newsFeedSettings.keywords.splice(i, 1);
  newsFeedSaveSettings();
  newsFeedBuildSettingsForm();
  newsFeedRenderCenterFeed();
}
function newsFeedAddBlacklist() {
  const input = document.getElementById('newsFeedBlacklistInput');
  const val = (input?.value||'').trim();
  if (!val) return;
  if (!_newsFeedSettings.titleBlacklist) _newsFeedSettings.titleBlacklist = [];
  _newsFeedSettings.titleBlacklist.push(val);
  newsFeedSaveSettings();
  newsFeedRenderCenterFeed();
  if (input) input.value = '';
}

function newsFeedRenderTelegramList() {
  const el = document.getElementById('newsFeedTelegramList');
  if (!el) return;
  el.innerHTML = (_newsFeedSettings.telegramHandles||[]).map((h,i) => `
    <div style="display:flex;align-items:center;gap:4px;padding:2px 0;font-size:0.65rem;">
      <span class="news-feed-card-tag ${h.category||'crypto'}">${dashEsc(h.category||'')}</span>
      <span style="flex:1;">${dashEsc(h.handle)}</span>
      <button style="background:none;border:none;color:var(--t3);cursor:pointer;font-size:0.7rem;" onclick="newsFeedRemoveTelegram(${i})">✕</button>
    </div>
  `).join('');
}
function newsFeedAddTelegram() {
  const input = document.getElementById('newsFeedTelegramInput');
  const cat = document.getElementById('newsFeedTelegramCategory');
  const handle = (input?.value||'').trim().replace(/^@/,'').replace(/^https?:\/\/t\.me\/(?:s\/)?/i,'');
  if (!handle) return;
  if (!_newsFeedSettings.telegramHandles) _newsFeedSettings.telegramHandles = [];
  _newsFeedSettings.telegramHandles.push({ handle, category: cat?.value||'crypto' });
  newsFeedSaveSettings();
  newsFeedRenderTelegramList();
  if (input) input.value = '';
}
function newsFeedRemoveTelegram(i) {
  _newsFeedSettings.telegramHandles.splice(i, 1);
  newsFeedSaveSettings();
  newsFeedRenderTelegramList();
}

// ── Boot ───────────────────────────────────────────────────────────────
newsFeedLoadSettings();
newsFeedLoadSaved();
newsFeedLoadSeen();
newsFeedLoadHidden();
newsFeedRenderLens();
newsFeedRenderSaved();
newsFeedRenderQuickLinks();
fetchDailyNews();

// Auto-refresh every 5 minutes
setInterval(() => fetchDailyNews(), 5 * 60 * 1000);