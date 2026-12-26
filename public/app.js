'use strict';

(() => {
  const STORAGE_KEYS = {
    theme: 'meridian_theme',
    saved: 'meridian_saved_articles_v1',
    read: 'meridian_read_ids_v1',
    streak: 'meridian_streak_v1',
    dailyNotes: 'meridian_daily_notes_v1',
    storyNotes: 'meridian_story_notes_v1',
    autoRefresh: 'meridian_auto_refresh_v1'
  };

  const BEAT_META = {
    all: { label: 'All Updates', color: '#B5331E', plateA: '#2C2A27', plateB: '#191815', sub: 'Daily Dispatch' },
    india: { label: 'India', color: '#C2591A', plateA: '#8B3D12', plateB: '#3A1F10', sub: 'National Affairs' },
    world: { label: 'World', color: '#1D5B79', plateA: '#1D4E68', plateB: '#0E2432', sub: 'Global Desk' },
    economy: { label: 'Economy', color: '#2E6F40', plateA: '#235832', plateB: '#102917', sub: 'Markets & Policy' },
    tech: { label: 'Tech & AI', color: '#5B3E96', plateA: '#432C70', plateB: '#1D1533', sub: 'Technology Desk' },
    science: { label: 'Science & Climate', color: '#0E7490', plateA: '#0E5D73', plateB: '#072C36', sub: 'Research & Earth' },
    health: { label: 'Health', color: '#A63A50', plateA: '#7F283A', plateB: '#3A111A', sub: 'Public Health' },
    sports: { label: 'Sports', color: '#8C6D1F', plateA: '#6F5415', plateB: '#2E2308', sub: 'Sports Desk' },

  upsc: {
    label: 'UPSC Updates',
    color: '#B8860B',
    plateA: '#80600A',
    plateB: '#332604',
    sub: 'Civil Services Preparation'
  }
  };

  const READ_GOAL = 10;
  const PAGE_SIZE = 18;

  const state = {
    brief: null,
    categories: [],
    activeView: 'brief',
    activeCategory: 'all',
    windowKey: '24h',
    languageKey: localStorage.getItem('meridian_language') || 'en',
    selectedDate: '',
    searchQuery: '',
    activeTopic: '',
    sortBy: 'importance',
    visibleCount: PAGE_SIZE,
    focusedIndex: -1,
    activeArticleId: null,
    autoRefreshTimer: null,
    quizAnswers: {},
    savedMap: loadJson(STORAGE_KEYS.saved, {}),
    readMap: loadJson(STORAGE_KEYS.read, {}),
    dailyNotes: loadJson(STORAGE_KEYS.dailyNotes, {}),
    storyNotes: loadJson(STORAGE_KEYS.storyNotes, {}),
    streak: loadJson(STORAGE_KEYS.streak, { count: 1, lastDate: todayKey() })
  };

  // DOM helpers
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage quota full or blocked
    }
  }

  function todayKey() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    try {
      const u = new URL(String(url || ''));
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '#';
    } catch {
      return '#';
    }
  }

  function relativeTime(iso) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const diffMin = Math.round((Date.now() - ms) / 60000);
    if (diffMin < 1) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.round(diffHr / 24);
    return `${diffDay}d ago`;
  }

  function formatIstTime(iso) {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(iso)) + ' IST';
    } catch {
      return relativeTime(iso);
    }
  }

  function showToast(msg) {
    const region = $('#toastRegion');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    region.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 2400);
  }

  function updateStreak() {
    const tk = todayKey();
    const last = state.streak.lastDate;
    if (last === tk) return;
    const yesterday = new Date(Date.now() - 86400000);
    const yKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(yesterday);
    if (last === yKey) {
      state.streak.count = (state.streak.count || 0) + 1;
    } else {
      state.streak.count = 1;
    }
    state.streak.lastDate = tk;
    saveJson(STORAGE_KEYS.streak, state.streak);
  }

  function getTodayReadCount() {
    const tk = todayKey();
    return Object.values(state.readMap).filter((d) => d === tk).length;
  }

  function markAsRead(articleId) {
    if (!articleId) return;
    state.readMap[articleId] = todayKey();
    saveJson(STORAGE_KEYS.read, state.readMap);
    updateStreak();
    renderProgress();
  }

  
async function toggleBookmark(article) {
  if (!article) return;

  const isAlreadySaved = !!state.savedMap[article.id];

  if (isAlreadySaved) {
    delete state.savedMap[article.id];
    showToast('Removed from Saved');
  } else {
    state.savedMap[article.id] = {
      ...article,
      savedAt: new Date().toISOString()
    };
    showToast('Saved for revision');
  }

  // Always save locally, including for guest users.
  saveJson(STORAGE_KEYS.saved, state.savedMap);

  renderSavedBadge();

  if (state.activeView === 'brief') renderStories();
  if (state.activeView === 'saved') renderSavedView();
  if (state.activeArticleId === article.id) {
    syncDrawerBookmark(article.id);
  }

  // Sync with Supabase only when the user is logged in.
  if (!meridianAuth) return;

  try {
    const { data: { session }, error: sessionError } =
      await meridianAuth.auth.getSession();

    if (sessionError) throw sessionError;
    if (!session) return;

    const userId = session.user.id;
    const articleId = String(article.id);

    if (isAlreadySaved) {
      const { error } = await meridianAuth
        .from('user_bookmarks')
        .delete()
        .eq('user_id', userId)
        .eq('article_id', articleId);

      if (error) throw error;

    } else {
      const savedArticle = state.savedMap[article.id];

      const { error } = await meridianAuth
        .from('user_bookmarks')
        .upsert({
          user_id: userId,
          article_id: articleId,
          article_data: savedArticle,
          saved_at: savedArticle.savedAt
        }, {
          onConflict: 'user_id,article_id'
        });

      if (error) throw error;
    }

  } catch (error) {
    console.error('Bookmark cloud sync failed:', error);
    showToast('Saved locally, but cloud sync failed');
  }
}


  function renderSavedBadge() {
    $('#savedCount').textContent = Object.keys(state.savedMap).length;
  }

  function renderProgress() {
    const count = getTodayReadCount();
    const pct = Math.min(100, Math.round((count / READ_GOAL) * 100));
    $('#readTodayCount').textContent = count;
    $('#readGoalCount').textContent = READ_GOAL;
    $('#streakCount').textContent = state.streak.count || 1;
    $('#progressFill').style.width = `${pct}%`;
    $('#progressBar').setAttribute('aria-valuenow', String(Math.min(count, READ_GOAL)));
  }

  // Theme
  function initTheme() {
    const stored = localStorage.getItem(STORAGE_KEYS.theme);
    const preferred = stored || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', preferred);
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_KEYS.theme, next);
  }

  // Data loading
  async function loadBrief({ refresh = false } = {}) {
    const refreshIcon = $('.refresh-icon');
    const refreshBtn = $('#refreshBtn');
    refreshIcon.classList.add('spinning');
    refreshBtn.disabled = true;
    $('#errorBanner').hidden = true;

    if (!state.brief) {
      renderSkeletons();
    }

    try {
      const params = new URLSearchParams({ window: state.windowKey });
      if (refresh) params.set('refresh', '1');
      if (state.selectedDate) params.set('date', state.selectedDate);

      const res = await fetch(`/api/brief?${params.toString()}`);
      if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
      const data = await res.json();

      state.brief = data;
      state.categories = data.categories || Object.keys(BEAT_META).map((id) => ({ id, label: BEAT_META[id].label }));
      state.visibleCount = PAGE_SIZE;
      state.focusedIndex = -1;
      if (refresh) {
        state.quizAnswers = {};
        showToast(`Updated · ${data.meta.totalArticles} stories from ${data.meta.sourceStats.ok} sources`);
      }

      renderMeta();
      renderCategories();
      renderBriefView();
      renderSavedBadge();
      if (state.activeView === 'quiz') renderQuizView();
    } catch (err) {
      $('#errorMessage').textContent = `Could not load news feeds: ${err.message}`;
      $('#errorBanner').hidden = false;
      $('#liveDot').className = 'live-dot error';
      $('#liveStatusText').textContent = 'Offline / Error';
    } finally {
      refreshIcon.classList.remove('spinning');
      refreshBtn.disabled = false;
    }
  }

  function renderSkeletons() {
    $('#leadContainer').innerHTML = '<div class="skeleton skel-lead"></div>';
    $('#storiesGrid').innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton skel-card"></div>').join('');
  }

  function renderMeta() {
    const meta = state.brief?.meta;
    if (!meta) return;

    const ok = meta.sourceStats?.ok ?? 0;
    const total = meta.sourceStats?.total ?? 0;
    $('#liveDot').className = ok > 0 ? 'live-dot ok' : 'live-dot error';
    $('#liveStatusText').textContent = meta.isSnapshot
      ? `Archive · ${meta.totalArticles} stories`
      : `Live · ${ok}/${total} sources`;
    $('#editionDate').textContent = meta.editionDateLabel || meta.dateKey;
    $('#lastUpdatedText').textContent = `Updated ${relativeTime(meta.generatedAt)} (${formatIstTime(meta.generatedAt)})`;

    // Date archive select
    const select = $('#dateSelect');
    const dates = meta.availableDates || [meta.dateKey];
    select.innerHTML = dates
      .map((d, idx) => `<option value="${escapeHtml(d)}" ${d === meta.dateKey ? 'selected' : ''}>${idx === 0 && !meta.isSnapshot ? 'Today · ' : ''}${escapeHtml(d)}</option>`)
      .join('');

    if (meta.isSnapshot) {
      $('#snapshotDateLabel').textContent = meta.editionDateLabel || meta.dateKey;
      $('#snapshotBanner').hidden = false;
    } else {
      $('#snapshotBanner').hidden = true;
    }
  }

  
function renderCategories() {
  const counts = state.brief?.meta?.categoryCounts || {};

  const html = state.categories
    .map((cat) => {
      const meta = BEAT_META[cat.id] || BEAT_META.all;
      const active = state.activeCategory === cat.id;

      return `
        <button type="button" role="tab" class="cat-pill ${active ? 'active' : ''}" data-cat="${escapeHtml(cat.id)}" style="--cat-color:${meta.color}" aria-selected="${active}">
          <span class="cat-dot" aria-hidden="true"></span>
          <span>${escapeHtml(cat.label)}</span>
          <span class="cat-count">${counts[cat.id] ?? 0}</span>
        </button>
      `;
    })
    .join('');

  // Count UPSC-relevant articles for the selected language
  const upscCount = (state.brief?.articles || []).filter((article) =>
    article.upsc?.relevant &&
    (state.languageKey === 'both' ||
      (article.language || 'en') === state.languageKey)
  ).length;

  const upscActive = state.activeCategory === 'upsc';

  const upscTab = `
    <button type="button" role="tab" class="cat-pill ${upscActive ? 'active' : ''}" data-cat="upsc" style="--cat-color:#B8860B" aria-selected="${upscActive}">
      <span class="cat-dot" aria-hidden="true"></span>
      <span>UPSC Updates</span>
      <span class="cat-count">${upscCount}</span>
    </button>
  `;

  $('#categoryList').innerHTML = html + upscTab;
}

  
function getFilteredArticles() {
  const all = state.brief?.articles || [];
  const q = state.searchQuery.trim().toLowerCase();
  const topic = state.activeTopic.trim().toLowerCase();

  let list = all.filter((a) => {
    // Filter articles by selected language
    if (state.languageKey !== 'both' &&
        (a.language || 'en') !== state.languageKey) return false;

    // Special UPSC filter
    if (state.activeCategory === 'upsc') {
      if (!a.upsc?.relevant) return false;
    } else if (state.activeCategory !== 'all' &&
               a.category !== state.activeCategory) {
      return false;
    }

    // Filter by selected topic
    if (topic) {
      const hay = `${a.title} ${a.summary} ${(a.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(topic)) return false;
    }

    // Search filter
    if (q) {
      const hay = `${a.title} ${a.summary} ${a.sourceName} ${a.categoryLabel} ${(a.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });

  // Sorting
  if (state.sortBy === 'newest') {
    list = [...list].sort((a, b) =>
      Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
    );
  } else if (state.sortBy === 'coverage') {
    list = [...list].sort((a, b) =>
      (b.clusterSize - a.clusterSize) || (b.importance - a.importance)
    );
  } else {
    list = [...list].sort((a, b) =>
      (b.importance - a.importance) ||
      (Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    );
  }

  return list;
}

  function buildMediaMarkup(article, isLead = false) {
    const bm = BEAT_META[article.category] || BEAT_META.world;
    const mono = (article.categoryLabel || 'NW').slice(0, 2).toUpperCase();
    const fallbackHtml = `<div class="editorial-plate" data-monogram="${escapeHtml(mono)}" style="--plate-a:${bm.plateA};--plate-b:${bm.plateB}">
      <span class="plate-label">${escapeHtml(article.categoryLabel)}</span>
      <span class="plate-sub">${escapeHtml(article.sourceName)} · ${escapeHtml(bm.sub)}</span>
    </div>`;

    if (!article.image) return fallbackHtml;

    const safeImg = safeUrl(article.image);
    const loadingAttr = isLead ? 'eager' : 'lazy';
    return `<img src="${escapeHtml(safeImg)}" alt="" loading="${loadingAttr}" referrerpolicy="no-referrer" data-fallback-cat="${escapeHtml(article.category)}" data-fallback-label="${escapeHtml(article.categoryLabel)}" data-fallback-source="${escapeHtml(article.sourceName)}" />`;
  }

  function attachImageFallbacks(root) {
    root.querySelectorAll('img[data-fallback-cat]').forEach((img) => {
      img.addEventListener('error', () => {
        const cat = img.getAttribute('data-fallback-cat') || 'world';
        const label = img.getAttribute('data-fallback-label') || 'News';
        const source = img.getAttribute('data-fallback-source') || '';
        const bm = BEAT_META[cat] || BEAT_META.world;
        const plate = document.createElement('div');
        plate.className = 'editorial-plate';
        plate.setAttribute('data-monogram', label.slice(0, 2).toUpperCase());
        plate.style.setProperty('--plate-a', bm.plateA);
        plate.style.setProperty('--plate-b', bm.plateB);
        plate.innerHTML = `<span class="plate-label">${escapeHtml(label)}</span><span class="plate-sub">${escapeHtml(source)} · ${escapeHtml(bm.sub)}</span>`;
        img.replaceWith(plate);
      }, { once: true });
    });
  }

  function renderBriefView() {
    renderProgress();
    renderLeadAndFilterBar();
    renderStories();
    renderDigest();
    renderTrending();
    renderPulseBars();
  }

  function renderLeadAndFilterBar() {
    const hasFilter = state.activeCategory !== 'all' || state.searchQuery.trim() || state.activeTopic;
    const filterBar = $('#activeFilterBar');

    if (hasFilter) {
      const parts = [];
      if (state.activeCategory !== 'all') parts.push(`Beat: ${BEAT_META[state.activeCategory]?.label || state.activeCategory}`);
      if (state.activeTopic) parts.push(`Topic: "${state.activeTopic}"`);
      if (state.searchQuery.trim()) parts.push(`Search: "${state.searchQuery.trim()}"`);
      const filteredCount = getFilteredArticles().length;
      $('#activeFilterLabel').textContent = `${parts.join(' · ')} — ${filteredCount} matching update${filteredCount === 1 ? '' : 's'}`;
      filterBar.hidden = false;
      $('#leadContainer').innerHTML = '';
      $('#feedHeading').textContent = state.activeCategory === 'all' ? 'Filtered Dispatches' : (BEAT_META[state.activeCategory]?.label || 'Dispatches');
      return;
    }

    filterBar.hidden = true;
    $('#feedHeading').textContent = 'Latest Dispatches';
    const lead = state.brief?.lead;
    if (!lead) {
      $('#leadContainer').innerHTML = '';
      return;
    }
    const bm = BEAT_META[lead.category] || BEAT_META.world;
    const isSaved = Boolean(state.savedMap[lead.id]);
    const isRead = Boolean(state.readMap[lead.id]);

    $('#leadContainer').innerHTML = `
      <article class="lead-card" data-article-id="${escapeHtml(lead.id)}" tabindex="0" aria-label="Lead story: ${escapeHtml(lead.title)}">
        <div class="lead-media">
          ${buildMediaMarkup(lead, true)}
          ${isRead ? '<span class="read-badge">READ</span>' : ''}
        </div>
        <div class="lead-body">
          <div>
            <div class="card-eyebrow-row">
              <span class="eyebrow">Lead Brief</span>
              <span class="beat-badge" style="--beat-color:${bm.color}">${escapeHtml(lead.categoryLabel)}</span>
              ${lead.clusterSize > 1 ? `<span class="cluster-pill">${lead.clusterSize} outlets covering</span>` : ''}
            </div>
            <h2 class="lead-title">${escapeHtml(lead.title)}</h2>
            <p class="lead-summary">${escapeHtml(lead.summary)}</p>
          </div>
          <div class="card-meta-row">
            <span class="source-chip">
              <span class="source-monogram">${escapeHtml(lead.sourceBadge || 'NW')}</span>
              <span>${escapeHtml(lead.sourceName)}</span>
            </span>
            <span>${escapeHtml(relativeTime(lead.publishedAt))} · ${lead.readMinutes || 2} min</span>
            <button type="button" class="icon-chip ${isSaved ? 'active' : ''}" data-bookmark-id="${escapeHtml(lead.id)}" aria-label="${isSaved ? 'Remove bookmark' : 'Bookmark lead story'}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
            </button>
          </div>
        </div>
      </article>
    `;
    attachImageFallbacks($('#leadContainer'));
  }

  
function buildStoryCardHtml(article, idx = -1) {
  const bm = BEAT_META[article.category] || BEAT_META.world;
  const isSaved = Boolean(state.savedMap[article.id]);
  const isRead = Boolean(state.readMap[article.id]);
  const focused = idx >= 0 && idx === state.focusedIndex;

  const tagsHtml = (article.tags || [])
    .slice(0, 3)
    .map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`)
    .join('');

  // UPSC GS paper badges
  const upscHtml = (article.upsc?.papers || [])
    .map((paper) =>
      `<span class="tag-chip upsc-paper-chip">${escapeHtml(paper)}</span>`
    )
    .join('');

  return `
    <article class="story-card ${isRead ? 'is-read' : ''} ${focused ? 'is-focused' : ''}" data-article-id="${escapeHtml(article.id)}" tabindex="0">
      <div class="card-media">
        ${buildMediaMarkup(article)}
        ${isRead ? '<span class="read-badge">READ</span>' : ''}
      </div>
      <div class="card-body">
        <div class="card-eyebrow-row">
          <span class="beat-badge" style="--beat-color:${bm.color}">${escapeHtml(article.categoryLabel)}</span>
          ${article.clusterSize > 1 ? `<span class="cluster-pill">${article.clusterSize} outlets</span>` : ''}
        </div>

        <h3 class="card-title">${escapeHtml(article.title)}</h3>
        <p class="card-summary">${escapeHtml(article.summary)}</p>

        ${upscHtml ? `<div class="card-tags upsc-paper-tags">${upscHtml}</div>` : ''}
        ${tagsHtml ? `<div class="card-tags">${tagsHtml}</div>` : ''}
      </div>

      <div class="card-footer">
        <span class="source-chip">
          <span class="source-monogram">${escapeHtml(article.sourceBadge || 'NW')}</span>
          <span>${escapeHtml(article.sourceName)}</span>
          <span style="opacity:.45">·</span>
          <span style="font-weight:400;color:var(--muted)">${escapeHtml(relativeTime(article.publishedAt))}</span>
        </span>
        <div class="card-actions">
          <button type="button" class="icon-chip ${isSaved ? 'active' : ''}" data-bookmark-id="${escapeHtml(article.id)}" aria-label="${isSaved ? 'Remove bookmark' : 'Bookmark story'}" title="${isSaved ? 'Saved' : 'Save for revision'}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
          </button>
        </div>
      </div>
    </article>
  `;
}

  function renderStories() {
    const hasFilter = state.activeCategory !== 'all' || state.searchQuery.trim() || state.activeTopic;
    const leadId = !hasFilter ? state.brief?.lead?.id : null;
    const list = getFilteredArticles().filter((a) => a.id !== leadId);

    const grid = $('#storiesGrid');
    if (!list.length) {
      grid.innerHTML = `
        <div class="empty-state">
          <h3>No matching current affairs updates</h3>
          <p>Try widening the time window to 48h/7d or clearing your search filter.</p>
        </div>
      `;
      $('#loadMoreWrap').hidden = true;
      return;
    }

    const slice = list.slice(0, state.visibleCount);
    grid.innerHTML = slice.map((a, i) => buildStoryCardHtml(a, i)).join('');
    attachImageFallbacks(grid);

    const remaining = list.length - slice.length;
    $('#loadMoreWrap').hidden = remaining <= 0;
    $('#loadMoreMeta').textContent = `Showing ${slice.length} of ${list.length} dispatches`;
  }

  function renderDigest() {
    const items = state.brief?.digest || [];
    if (!items.length) {
      $('#digestList').innerHTML = '<li class="digest-item"><div class="digest-item-title">Waiting for today’s headlines…</div></li>';
      return;
    }
    $('#digestList').innerHTML = items
      .map(
        (d) => `
        <li class="digest-item" data-article-id="${escapeHtml(d.id)}" tabindex="0">
          <div>
            <div class="digest-item-cat">${escapeHtml(d.categoryLabel)} · ${escapeHtml(d.sourceName)}</div>
            <div class="digest-item-title">${escapeHtml(d.title)}</div>
          </div>
        </li>
      `
      )
      .join('');
  }

  function renderTrending() {
    const topics = state.brief?.trendingTopics || [];
    $('#trendingTopics').innerHTML = topics
      .map(
        (t) => `
        <button type="button" class="topic-pill ${state.activeTopic === t.query ? 'active' : ''}" data-topic="${escapeHtml(t.query)}">
          ${escapeHtml(t.term)} <span>${t.count}</span>
        </button>
      `
      )
      .join('');
  }

  function renderPulseBars() {
    const counts = state.brief?.meta?.categoryCounts || {};
    const beats = ['india', 'world', 'economy', 'tech', 'science', 'health', 'sports'];
    const maxVal = Math.max(1, ...beats.map((b) => counts[b] || 0));
    $('#pulseBars').innerHTML = beats
      .map((b) => {
        const meta = BEAT_META[b];
        const val = counts[b] || 0;
        const pct = Math.round((val / maxVal) * 100);
        return `
          <div class="pulse-row" data-cat-jump="${b}" style="--beat-color:${meta.color}">
            <span class="pulse-label">${escapeHtml(meta.label)}</span>
            <div class="pulse-track"><div class="pulse-fill" style="width:${pct}%"></div></div>
            <span class="pulse-num">${val}</span>
          </div>
        `;
      })
      .join('');
  }

  // Secondary Views
  function renderSavedView() {
    const items = Object.values(state.savedMap).sort((a, b) => Date.parse(b.savedAt || 0) - Date.parse(a.savedAt || 0));
    const grid = $('#savedGrid');
    if (!items.length) {
      grid.innerHTML = `
        <div class="empty-state">
          <h3>Your reading list is empty</h3>
          <p>Bookmark important stories from Today’s Brief to keep them here for revision and export.</p>
        </div>
      `;
      return;
    }
    grid.innerHTML = items.map((a) => buildStoryCardHtml(a)).join('');
    attachImageFallbacks(grid);
  }

  function renderQuizView() {
    const questions = state.brief?.quiz || [];
    const container = $('#quizContainer');
    if (!questions.length) {
      container.innerHTML = '<div class="empty-state"><h3>Quiz ready soon</h3><p>Refresh the daily brief to generate active-recall questions.</p></div>';
      return;
    }

    let answered = 0;
    let correct = 0;
    for (const q of questions) {
      const picked = state.quizAnswers[q.id];
      if (picked !== undefined) {
        answered++;
        if (picked === q.answer) correct++;
      }
    }
    $('#quizScorePill').textContent = `Score: ${correct} / ${answered}${answered < questions.length ? ` (${questions.length} total)` : ''}`;

    container.innerHTML = questions
      .map((q, idx) => {
        const picked = state.quizAnswers[q.id];
        const isDone = picked !== undefined;
        return `
          <div class="quiz-card">
            <div class="quiz-q-head">
              <span>Question ${idx + 1} · ${escapeHtml(q.type)}</span>
              <span>${isDone ? (picked === q.answer ? '✓ Correct' : '✕ Review') : ''}</span>
            </div>
            <p class="quiz-prompt">${escapeHtml(q.prompt)}</p>
            <h3 class="quiz-headline">${escapeHtml(q.headline)}</h3>
            <div class="quiz-options">
              ${q.options
                .map((opt) => {
                  let cls = 'quiz-opt';
                  if (isDone) {
                    if (opt === q.answer) cls += ' correct';
                    else if (opt === picked) cls += ' wrong';
                  }
                  return `<button type="button" class="${cls}" data-quiz-id="${escapeHtml(q.id)}" data-opt="${escapeHtml(opt)}" ${isDone ? 'disabled' : ''}>${escapeHtml(opt)}</button>`;
                })
                .join('')}
            </div>
            ${
              isDone
                ? `<div class="quiz-explanation">
                    <span>${escapeHtml(q.explanation)}</span>
                    <button type="button" class="text-btn" data-article-id="${escapeHtml(q.articleId)}">Open story →</button>
                  </div>`
                : ''
            }
          </div>
        `;
      })
      .join('');
  }

  function renderNotesView() {
    const dk = state.brief?.meta?.dateKey || todayKey();
    $('#notesDateLabel').textContent = dk;
    $('#dailyNoteArea').value = state.dailyNotes[dk] || '';

    const entries = Object.entries(state.storyNotes).filter(([, v]) => v && v.text && v.text.trim());
    $('#storyNotesCount').textContent = entries.length;
    const listEl = $('#storyNotesList');
    if (!entries.length) {
      listEl.innerHTML = '<p style="font-size:13px;color:var(--muted);margin:0;">Open any story and add a note inside the reader drawer — it will appear here automatically.</p>';
      return;
    }
    listEl.innerHTML = entries
      .map(
        ([id, n]) => `
        <div class="story-note-item">
          <h4 data-article-id="${escapeHtml(id)}">${escapeHtml(n.title || 'Story note')}</h4>
          <p>${escapeHtml(n.text)}</p>
        </div>
      `
      )
      .join('');
  }

  // Article Lookup
  function findArticle(id) {
    if (!id) return null;
    return (
      state.brief?.articles?.find((a) => a.id === id) ||
      state.savedMap[id] ||
      (state.brief?.lead?.id === id ? state.brief.lead : null)
    );
  }

  // Reader Drawer
  function openDrawer(articleId) {
    const article = findArticle(articleId);
    if (!article) return;

    state.activeArticleId = article.id;
    markAsRead(article.id);
    if (state.activeView === 'brief') renderStories();

    const bm = BEAT_META[article.category] || BEAT_META.world;
    $('#drawerCategoryLabel').textContent = article.categoryLabel || 'Dispatch';
    syncDrawerBookmark(article.id);

    const highlights = (article.highlights || [article.summary]).filter(Boolean);
    const related = article.related || [];
    const existingNote = state.storyNotes[article.id]?.text || '';
    const imgHtml = article.image
      ? `<img src="${escapeHtml(safeUrl(article.image))}" alt="" class="drawer-hero-img" referrerpolicy="no-referrer" />`
      : '';

    $('#drawerBody').innerHTML = `
      ${imgHtml}
      <div class="card-eyebrow-row" style="margin-bottom:8px;">
        <span class="beat-badge" style="--beat-color:${bm.color}">${escapeHtml(article.categoryLabel)}</span>
        ${article.clusterSize > 1 ? `<span class="cluster-pill">Covered by ${article.clusterSize} outlets</span>` : ''}
      </div>
      <h2 id="drawerTitle" class="drawer-title">${escapeHtml(article.title)}</h2>
      <div class="drawer-meta">
        <span class="source-chip">
          <span class="source-monogram">${escapeHtml(article.sourceBadge || 'NW')}</span>
          <span>${escapeHtml(article.sourceName)}</span>
        </span>
        <span>${escapeHtml(formatIstTime(article.publishedAt))}</span>
        <span>${article.readMinutes || 2} min read</span>
        ${article.author ? `<span>By ${escapeHtml(article.author)}</span>` : ''}
      </div>

      <div class="drawer-section">
        <h3>Briefing Summary</h3>
        <p class="drawer-summary">${escapeHtml(article.summary)}</p>
      </div>

      ${
        highlights.length > 1
          ? `<div class="drawer-section">
              <h3>Key Takeaways</h3>
              <ul class="highlights-list">${highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
            </div>`
          : ''
      }

      ${
        related.length
          ? `<div class="drawer-section">
              <h3>Cross-Source Coverage</h3>
              <div class="related-list">
                ${related
                  .map(
                    (r) => `<a class="related-link" href="${escapeHtml(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">
                      <span class="related-source">${escapeHtml(r.sourceName)}</span>
                      <span class="related-title">${escapeHtml(r.title)}</span>
                    </a>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      <div class="drawer-section">
        <h3>Personal Note (saved locally)</h3>
        <textarea id="drawerNoteInput" class="drawer-note-input" placeholder="Jot down dates, policy implications, or exam points…">${escapeHtml(existingNote)}</textarea>
      </div>

      <div class="drawer-cta-row">
        <a href="${escapeHtml(safeUrl(article.url))}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">Read Full Report ↗</a>
        <button type="button" class="btn btn-outline" id="drawerSaveTextBtn">${state.savedMap[article.id] ? 'Saved ✓' : 'Save for Revision'}</button>
      </div>
    `;

    const heroImg = $('#drawerBody').querySelector('.drawer-hero-img');
    if (heroImg) heroImg.addEventListener('error', () => heroImg.remove(), { once: true });

    $('#drawerNoteInput').addEventListener('input', (e) => {
      state.storyNotes[article.id] = {
        title: article.title,
        text: e.target.value,
        updatedAt: new Date().toISOString()
      };
      if (!e.target.value.trim()) delete state.storyNotes[article.id];
      saveJson(STORAGE_KEYS.storyNotes, state.storyNotes);
    });

    $('#drawerSaveTextBtn').addEventListener('click', () => {
      toggleBookmark(article);
      $('#drawerSaveTextBtn').textContent = state.savedMap[article.id] ? 'Saved ✓' : 'Save for Revision';
    });

    $('#drawerBackdrop').hidden = false;
    $('#readerDrawer').hidden = false;
    document.body.style.overflow = 'hidden';
    $('#drawerCloseBtn').focus();
  }

  function syncDrawerBookmark(articleId) {
    $('#drawerBookmarkBtn').classList.toggle('active', Boolean(state.savedMap[articleId]));
  }

  function closeDrawer() {
    $('#drawerBackdrop').hidden = true;
    $('#readerDrawer').hidden = true;
    state.activeArticleId = null;
    document.body.style.overflow = '';
  }

  // Sources Modal
  async function openSourcesModal() {
    $('#sourcesModal').hidden = false;
    $('#addSourceFeedback').hidden = true;
    const catSelect = $('#newSourceCategory');
    catSelect.innerHTML = state.categories
      .filter((c) => c.id !== 'all')
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`)
      .join('');
    await refreshSourcesList();
  }

  function closeSourcesModal() {
    $('#sourcesModal').hidden = true;
  }

  async function refreshSourcesList() {
    const listEl = $('#sourcesList');
    listEl.innerHTML = '<p style="font-size:13px;color:var(--muted);">Loading registry…</p>';
    try {
      const res = await fetch('/api/sources');
      const data = await res.json();
      const sources = data.sources || [];
      listEl.innerHTML = sources
        .map((s) => {
          const h = s.health;
          const dotCls = h ? (h.ok ? 'ok' : 'err') : '';
          const statusTxt = h
            ? h.ok
              ? `${h.count} items · ${h.latencyMs}ms`
              : `Error: ${h.error}`
            : 'Pending fetch';
          return `
            <div class="source-row">
              <div class="source-row-info">
                <div class="source-row-title">
                  <span class="health-dot ${dotCls}" title="${escapeHtml(statusTxt)}"></span>
                  <span>${escapeHtml(s.name)} <span style="font-weight:400;color:var(--muted)">(${escapeHtml(s.edition)})</span></span>
                  <span class="tag-chip">${escapeHtml(BEAT_META[s.category]?.label || s.category)}</span>
                </div>
                <div class="source-row-meta">${escapeHtml(statusTxt)} · ${escapeHtml(s.url)}</div>
              </div>
              <div class="source-row-actions">
                ${s.custom ? `<button type="button" class="text-btn" data-delete-source="${escapeHtml(s.id)}">Remove</button>` : ''}
                <label class="switch" title="${s.enabled ? 'Disable feed' : 'Enable feed'}">
                  <input type="checkbox" data-toggle-source="${escapeHtml(s.id)}" ${s.enabled ? 'checked' : ''} />
                  <span class="slider"></span>
                </label>
              </div>
            </div>
          `;
        })
        .join('');
    } catch (err) {
      listEl.innerHTML = `<p style="color:var(--accent);font-size:13px;">Failed to load sources: ${escapeHtml(err.message)}</p>`;
    }
  }

  // View Switcher
  function switchView(viewName) {
    state.activeView = viewName;
    $$('.view-tab').forEach((t) => {
      const on = t.dataset.view === viewName;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    $$('.view-panel').forEach((p) => {
      const on = p.id === `view-${viewName}`;
      p.hidden = !on;
      p.classList.toggle('active', on);
    });
    $('#categoryBar').hidden = viewName !== 'brief';

    if (viewName === 'saved') renderSavedView();
    if (viewName === 'quiz') renderQuizView();
    if (viewName === 'notes') renderNotesView();
  }

  // Copy / Export Helpers
  function copyText(text, successMsg) {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast(successMsg))
      .catch(() => showToast('Copy blocked by browser'));
  }

  function downloadFile(filename, content, type = 'text/markdown;charset=utf-8') {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function configureAutoRefresh(ms) {
    if (state.autoRefreshTimer) {
      clearInterval(state.autoRefreshTimer);
      state.autoRefreshTimer = null;
    }
    if (ms > 0) {
      state.autoRefreshTimer = setInterval(() => {
        if (!state.selectedDate && document.visibilityState === 'visible') {
          loadBrief({ refresh: true });
        }
      }, ms);
    }
  }

  // Events
  function bindEvents() {
    $('#themeToggle').addEventListener('click', toggleTheme);
    $('#refreshBtn').addEventListener('click', () => loadBrief({ refresh: true }));
    $('#retryBtn').addEventListener('click', () => loadBrief({ refresh: true }));
    $('#printBtn').addEventListener('click', () => window.print());

    $('#brandHome').addEventListener('click', (e) => {
      e.preventDefault();
      state.activeCategory = 'all';
      state.searchQuery = '';
      state.activeTopic = '';
      $('#searchInput').value = '';
      $('#searchClear').hidden = true;
      switchView('brief');
      renderCategories();
      renderBriefView();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    $$('.view-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchView(tab.dataset.view));
    });

    $('#dateSelect').addEventListener('change', (e) => {
      const val = e.target.value;
      const today = todayKey();
      state.selectedDate = val === today ? '' : val;
      loadBrief({ refresh: false });
    });
    // Language selector
    const languageSelect = $('#languageSelect');

    languageSelect.value = state.languageKey;

    languageSelect.addEventListener('change', (e) => {
    state.languageKey = e.target.value;
    localStorage.setItem('meridian_language', state.languageKey);
    state.visibleCount = PAGE_SIZE;
    state.focusedIndex = -1;
    renderBriefView();
  });

    $('#returnTodayBtn').addEventListener('click', () => {
      state.selectedDate = '';
      loadBrief({ refresh: false });
    });

    $$('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        $$('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.windowKey = btn.dataset.window;
        loadBrief({ refresh: false });
      });
    });

    const savedAuto = localStorage.getItem(STORAGE_KEYS.autoRefresh);
    if (savedAuto !== null) $('#autoRefreshSelect').value = savedAuto;
    configureAutoRefresh(Number($('#autoRefreshSelect').value) || 0);
    $('#autoRefreshSelect').addEventListener('change', (e) => {
      const ms = Number(e.target.value) || 0;
      localStorage.setItem(STORAGE_KEYS.autoRefresh, String(ms));
      configureAutoRefresh(ms);
      showToast(ms ? `Auto-refresh every ${ms / 60000}m` : 'Auto-refresh off');
    });

    // Search
    let searchTimer = null;
    $('#searchInput').addEventListener('input', (e) => {
      const val = e.target.value;
      $('#searchClear').hidden = !val;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.searchQuery = val;
        state.visibleCount = PAGE_SIZE;
        if (state.activeView !== 'brief') switchView('brief');
        renderBriefView();
      }, 150);
    });
    $('#searchClear').addEventListener('click', () => {
      $('#searchInput').value = '';
      $('#searchClear').hidden = true;
      state.searchQuery = '';
      renderBriefView();
    });

    $('#sortSelect').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderStories();
    });

    $('#clearFiltersBtn').addEventListener('click', () => {
      state.activeCategory = 'all';
      state.activeTopic = '';
      state.searchQuery = '';
      $('#searchInput').value = '';
      $('#searchClear').hidden = true;
      renderCategories();
      renderBriefView();
    });

    $('#loadMoreBtn').addEventListener('click', () => {
      state.visibleCount += PAGE_SIZE;
      renderStories();
    });

    // Delegated clicks
    document.addEventListener('click', (e) => {
      const bookmarkBtn = e.target.closest('[data-bookmark-id]');
      if (bookmarkBtn) {
        e.stopPropagation();
        const art = findArticle(bookmarkBtn.dataset.bookmarkId);
        if (art) toggleBookmark(art);
        return;
      }

      const catPill = e.target.closest('.cat-pill');
      if (catPill) {
        state.activeCategory = catPill.dataset.cat;
        state.visibleCount = PAGE_SIZE;
        state.focusedIndex = -1;
        renderCategories();
        renderBriefView();
        return;
      }

      const catJump = e.target.closest('[data-cat-jump]');
      if (catJump) {
        state.activeCategory = catJump.dataset.catJump;
        state.visibleCount = PAGE_SIZE;
        renderCategories();
        renderBriefView();
        window.scrollTo({ top: 180, behavior: 'smooth' });
        return;
      }

      const topicPill = e.target.closest('[data-topic]');
      if (topicPill) {
        const t = topicPill.dataset.topic;
        state.activeTopic = state.activeTopic === t ? '' : t;
        state.visibleCount = PAGE_SIZE;
        renderBriefView();
        return;
      }

      const quizOpt = e.target.closest('[data-quiz-id]');
      if (quizOpt) {
        state.quizAnswers[quizOpt.dataset.quizId] = quizOpt.dataset.opt;
        renderQuizView();
        return;
      }

      const articleTarget = e.target.closest('[data-article-id]');
      if (articleTarget && !e.target.closest('a')) {
        openDrawer(articleTarget.dataset.articleId);
        return;
      }
    });

    // Digest actions
    $('#copyDigestBtn').addEventListener('click', () => {
      const digest = state.brief?.digest || [];
      if (!digest.length) return;
      const lines = [
        `Meridian Daily Brief — ${state.brief.meta.editionDateLabel}`,
        '',
        ...digest.map((d, i) => `${i + 1}. [${d.categoryLabel}] ${d.title} (${d.sourceName})`)
      ];
      copyText(lines.join('\n'), '60-Second Digest copied');
    });

    $('#exportMdBtn').addEventListener('click', () => {
      const savedIds = Object.keys(state.savedMap).join(',');
      const dateParam = state.selectedDate ? `&date=${encodeURIComponent(state.selectedDate)}` : '';
      window.location.href = `/api/export?format=md${dateParam}&saved=${encodeURIComponent(savedIds)}`;
      showToast('Downloading Markdown brief…');
    });

    // Saved view actions
    $('#exportSavedBtn').addEventListener('click', () => {
      const items = Object.values(state.savedMap);
      if (!items.length) return showToast('No saved stories to export');
      const lines = [
        `# Saved Current Affairs Brief`,
        `*Exported ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST*`,
        '',
        ...items.map((a) => `- **[${a.title}](${a.url})** *(${a.sourceName} · ${a.categoryLabel})*\n  ${a.summary}`)
      ];
      downloadFile(`meridian-saved-${todayKey()}.md`, lines.join('\n\n'));
      showToast('Exported saved list');
    });

    $('#clearSavedBtn').addEventListener('click', () => {
      if (!Object.keys(state.savedMap).length) return;
      if (!confirm('Remove all saved stories from your reading list?')) return;
      state.savedMap = {};
      saveJson(STORAGE_KEYS.saved, state.savedMap);
      renderSavedBadge();
      renderSavedView();
      showToast('Saved list cleared');
    });

    // Quiz restart
    $('#restartQuizBtn').addEventListener('click', () => {
      state.quizAnswers = {};
      renderQuizView();
      showToast('Quiz reset');
    });

    // Notes autosave & export
    let noteTimer = null;
    $('#dailyNoteArea').addEventListener('input', (e) => {
      $('#autosaveHint').textContent = 'Saving…';
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => {
        const dk = state.brief?.meta?.dateKey || todayKey();
        state.dailyNotes[dk] = e.target.value;
        saveJson(STORAGE_KEYS.dailyNotes, state.dailyNotes);
        $('#autosaveHint').textContent = 'Saved locally';
      }, 280);
    });

    function buildNotesMarkdown() {
      const dk = state.brief?.meta?.dateKey || todayKey();
      const lines = [`# Meridian Daily Notes — ${dk}`, '', state.dailyNotes[dk] || '*No summary note recorded.*', ''];
      const entries = Object.values(state.storyNotes).filter((n) => n && n.text?.trim());
      if (entries.length) {
        lines.push('## Attached Story Notes', '');
        for (const n of entries) {
          lines.push(`### ${n.title}`, n.text, '');
        }
      }
      return lines.join('\n');
    }

    $('#copyNotesBtn').addEventListener('click', () => copyText(buildNotesMarkdown(), 'Notes copied'));
    $('#downloadNotesBtn').addEventListener('click', () => {
      const dk = state.brief?.meta?.dateKey || todayKey();
      downloadFile(`meridian-notes-${dk}.md`, buildNotesMarkdown());
      showToast('Notes downloaded');
    });

    // Drawer controls
    $('#drawerBackdrop').addEventListener('click', closeDrawer);
    $('#drawerCloseBtn').addEventListener('click', closeDrawer);
    $('#drawerBookmarkBtn').addEventListener('click', () => {
      const art = findArticle(state.activeArticleId);
      if (art) toggleBookmark(art);
    });
    $('#drawerCopyBtn').addEventListener('click', () => {
      const art = findArticle(state.activeArticleId);
      if (!art) return;
      copyText(`${art.title}\n${art.summary}\nSource: ${art.sourceName} — ${art.url}`, 'Story summary copied');
    });

    // Sources modal
    $('#sourcesBtn').addEventListener('click', openSourcesModal);
    $('#closeSourcesBtn').addEventListener('click', closeSourcesModal);
    $('#sourcesModal').addEventListener('click', (e) => {
      if (e.target === $('#sourcesModal')) closeSourcesModal();
    });

    $('#sourcesList').addEventListener('change', async (e) => {
      const toggle = e.target.closest('[data-toggle-source]');
      if (!toggle) return;
      const id = toggle.dataset.toggleSource;
      try {
        await fetch(`/api/sources/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: toggle.checked })
        });
        showToast(toggle.checked ? 'Source enabled' : 'Source disabled');
        loadBrief({ refresh: true });
      } catch {
        showToast('Could not update source');
      }
    });

    $('#sourcesList').addEventListener('click', async (e) => {
      const del = e.target.closest('[data-delete-source]');
      if (!del) return;
      const id = del.dataset.deleteSource;
      try {
        await fetch(`/api/sources/${encodeURIComponent(id)}`, { method: 'DELETE' });
        showToast('Custom source removed');
        await refreshSourcesList();
        loadBrief({ refresh: true });
      } catch {
        showToast('Could not delete source');
      }
    });

    $('#addSourceForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fb = $('#addSourceFeedback');
      const submitBtn = $('#addSourceSubmit');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Validating…';
      fb.hidden = true;
      try {
        const res = await fetch('/api/sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: $('#newSourceName').value.trim(),
            url: $('#newSourceUrl').value.trim(),
            category: $('#newSourceCategory').value
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not add feed');
        fb.className = 'form-feedback ok';
        fb.textContent = `Added "${data.source.name}" (${data.verifiedItems} live items verified).`;
        fb.hidden = false;
        $('#addSourceForm').reset();
        await refreshSourcesList();
        loadBrief({ refresh: true });
      } catch (err) {
        fb.className = 'form-feedback';
        fb.textContent = err.message;
        fb.hidden = false;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Add Feed';
      }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select';

      if (e.key === 'Escape') {
        if (!$('#readerDrawer').hidden) return closeDrawer();
        if (!$('#sourcesModal').hidden) return closeSourcesModal();
      }
      if (typing) return;

      if (e.key === '/') {
        e.preventDefault();
        $('#searchInput').focus();
      } else if (e.key === 'r' || e.key === 'R') {
        loadBrief({ refresh: true });
      } else if ((e.key === 'b' || e.key === 'B') && state.activeArticleId) {
        const art = findArticle(state.activeArticleId);
        if (art) toggleBookmark(art);
      } else if (e.key === 'j' || e.key === 'k') {
        if (state.activeView !== 'brief') return;
        const cards = $$('#storiesGrid .story-card');
        if (!cards.length) return;
        const delta = e.key === 'j' ? 1 : -1;
        state.focusedIndex = Math.max(0, Math.min(cards.length - 1, state.focusedIndex + delta));
        cards.forEach((c, idx) => c.classList.toggle('is-focused', idx === state.focusedIndex));
        cards[state.focusedIndex].scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else if (e.key === 'Enter' && state.focusedIndex >= 0 && $('#readerDrawer').hidden) {
        const cards = $$('#storiesGrid .story-card');
        const card = cards[state.focusedIndex];
        if (card) openDrawer(card.dataset.articleId);
      }
    });
  }

  // ==========================================
  // MERIDIAN SUPABASE AUTHENTICATION
  // ==========================================

  const authBtn = document.getElementById('authBtn');
  const authModal = document.getElementById('authModal');
  const closeAuthBtn = document.getElementById('closeAuthBtn');
  const authForm = document.getElementById('authForm');
  const authEmail = document.getElementById('authEmail');
  const authPassword = document.getElementById('authPassword');

const togglePasswordBtn = document.getElementById('togglePasswordBtn');

togglePasswordBtn.addEventListener('click', () => {
  const isPassword = authPassword.type === 'password';

  authPassword.type = isPassword ? 'text' : 'password';
  togglePasswordBtn.textContent = isPassword ? 'Hide' : 'Show';
  togglePasswordBtn.setAttribute(
    'aria-label',
    isPassword ? 'Hide password' : 'Show password'
  );
   });
  const signUpBtn = document.getElementById('signUpBtn');

const forgotPasswordBtn = document.getElementById('forgotPasswordBtn');

const resetPasswordModal = document.getElementById('resetPasswordModal');
const resetPasswordForm = document.getElementById('resetPasswordForm');
const newPassword = document.getElementById('newPassword');
const confirmNewPassword = document.getElementById('confirmNewPassword');
const resetPasswordFeedback = document.getElementById('resetPasswordFeedback');

resetPasswordForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  const password = newPassword.value;
  const confirmPassword = confirmNewPassword.value;

  if (password.length < 8) {
    resetPasswordFeedback.textContent =
      'Password must contain at least 8 characters.';
    resetPasswordFeedback.hidden = false;
    return;
  }

  if (password !== confirmPassword) {
    resetPasswordFeedback.textContent =
      'Passwords do not match. Please try again.';
    resetPasswordFeedback.hidden = false;
    return;
  }

  const submitBtn = resetPasswordForm.querySelector('[type="submit"]');
  submitBtn.disabled = true;

  try {
    const { error } = await meridianAuth.auth.updateUser({
      password: password
    });

    if (error) throw error;

    resetPasswordFeedback.textContent =
      'Password updated successfully! You can now sign in.';
    resetPasswordFeedback.hidden = false;
    resetPasswordFeedback.className = 'form-feedback ok';

    resetPasswordForm.reset();

    setTimeout(() => {
      resetPasswordModal.hidden = true;
      openAuthModal();
    }, 1800);

  } catch (error) {
    resetPasswordFeedback.textContent = error.message;
    resetPasswordFeedback.hidden = false;
    resetPasswordFeedback.className = 'form-feedback error';
  } finally {
    submitBtn.disabled = false;
  }
});

forgotPasswordBtn.addEventListener('click', async () => {
  if (!meridianAuth) {
    showAuthFeedback('Supabase connection is unavailable.', true);
    return;
  }

  const email = authEmail.value.trim();

  if (!email) {
    showAuthFeedback('Enter your registered email address first.', true);
    authEmail.focus();
    return;
  }

  forgotPasswordBtn.disabled = true;

  try {
    const { error } = await meridianAuth.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin
    });

    if (error) throw error;

    showAuthFeedback(
      'Password reset link sent. Please check your email.'
    );

  } catch (error) {
    showAuthFeedback(error.message, true);
  } finally {
    forgotPasswordBtn.disabled = false;
  }
});
  const authFeedback = document.getElementById('authFeedback');

  let meridianAuth = null;

async function loadCloudBookmarks() {
  if (!meridianAuth) return;

  try {
    const { data: { session }, error: sessionError } =
      await meridianAuth.auth.getSession();

    if (sessionError) throw sessionError;
    if (!session) return;

    const { data, error } = await meridianAuth
      .from('user_bookmarks')
      .select('article_id, article_data, saved_at')
      .eq('user_id', session.user.id);

    if (error) throw error;

    for (const item of data) {
      const article = item.article_data;

      if (!article) continue;

      const localArticle = state.savedMap[item.article_id];

      if (
        !localArticle ||
        new Date(item.saved_at) > new Date(localArticle.savedAt)
      ) {
        state.savedMap[item.article_id] = {
          ...article,
          savedAt: item.saved_at
        };
      }
    }

    saveJson(STORAGE_KEYS.saved, state.savedMap);
    renderSavedBadge();

    if (state.activeView === 'saved') {
      renderSavedView();
    }

  } catch (error) {
    console.error('Cloud bookmark loading failed:', error);
    showToast('Could not load cloud bookmarks');
  }
}

  if (
    window.supabase &&
    window.MERIDIAN_SUPABASE_URL &&
    window.MERIDIAN_SUPABASE_KEY
  ) {
    meridianAuth = window.supabase.createClient(
      window.MERIDIAN_SUPABASE_URL,
      window.MERIDIAN_SUPABASE_KEY
    );
  }

  function showAuthFeedback(message, isError = false) {
    authFeedback.textContent = message;
    authFeedback.hidden = false;
    authFeedback.className = isError
      ? 'form-feedback error'
      : 'form-feedback';
  }

  function openAuthModal() {
    authModal.hidden = false;
    authFeedback.hidden = true;
  }

  function closeAuthModal() {
    authModal.hidden = true;
  }

  function updateAuthButton(user) {
    authBtn.textContent = user ? 'Sign Out' : 'Login / Sign Up';
    authBtn.title = user ? user.email : 'Login or create an account';
  }

  authBtn.addEventListener('click', async () => {
    if (!meridianAuth) {
      alert('Authentication is not configured. Please check Supabase settings.');
      return;
    }

    const { data: { session } } =
      await meridianAuth.auth.getSession();

    if (session) {
      const { error } = await meridianAuth.auth.signOut();

      if (error) {
        alert(error.message);
        return;
      }

      updateAuthButton(null);
      alert('You have signed out successfully.');
    } else {
      openAuthModal();
    }
  });

  closeAuthBtn.addEventListener('click', closeAuthModal);

  authModal.addEventListener('click', (event) => {
    if (event.target === authModal) {
      closeAuthModal();
    }
  });

  authForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!meridianAuth) {
      showAuthFeedback('Supabase connection is unavailable.', true);
      return;
    }

    const email = authEmail.value.trim();
    const password = authPassword.value;

    const submitBtn = authForm.querySelector('[type="submit"]');
    submitBtn.disabled = true;

    try {
      const { data, error } =
        await meridianAuth.auth.signInWithPassword({
          email,
          password
        });

      if (error) throw error;

      updateAuthButton(data.user);
      showAuthFeedback('Welcome back! Login successful.');
      authForm.reset();

      setTimeout(closeAuthModal, 1200);

    } catch (error) {
      showAuthFeedback(error.message, true);
    } finally {
      submitBtn.disabled = false;
    }
  });

  signUpBtn.addEventListener('click', async () => {
    if (!meridianAuth) {
      showAuthFeedback('Supabase connection is unavailable.', true);
      return;
    }

    const email = authEmail.value.trim();
    const password = authPassword.value;

    if (!email || password.length < 8) {
      showAuthFeedback(
        'Enter a valid email and password of at least 8 characters.',
        true
      );
      return;
    }

    signUpBtn.disabled = true;

    try {
      const { data, error } =
        await meridianAuth.auth.signUp({
          email,
          password
        });

      if (error) throw error;

      if (data.session) {
        updateAuthButton(data.user);
        showAuthFeedback('Your account has been created successfully!');
        setTimeout(closeAuthModal, 1500);
      } else {
        showAuthFeedback(
          'Registration successful. Please verify your email before signing in.'
        );
      }

    } catch (error) {
      showAuthFeedback(error.message, true);
    } finally {
      signUpBtn.disabled = false;
    }
  });

  

if (meridianAuth) {
  meridianAuth.auth.onAuthStateChange((event, session) => {
    updateAuthButton(session?.user || null);

    if (event === 'PASSWORD_RECOVERY') {
      resetPasswordModal.hidden = false;
      authModal.hidden = true;
    }

    if (session?.user && event !== 'PASSWORD_RECOVERY') {
      setTimeout(() => {
        loadCloudBookmarks();
      }, 0);
    }
  });
}

  // Meridian Feedback Submission
  const feedbackForm = $('#feedbackForm');

  if (feedbackForm) {
    feedbackForm.addEventListener('submit', async (event) => {
      event.preventDefault();

      const status = $('#feedbackStatus');
      const submitBtn = feedbackForm.querySelector(
        'button[type="submit"]'
      );

      const type = $('#feedbackType').value;
      const rating = Number($('#feedbackRating').value);
      const message = $('#feedbackMessage').value.trim();
      const email = $('#feedbackEmail').value.trim() || null;

      if (!meridianAuth) {
        status.textContent = 'Feedback service is currently unavailable.';
        return;
      }

      submitBtn.disabled = true;
      status.textContent = 'Submitting your feedback...';

      try {
        const { data: { session }, error: sessionError } =
  await meridianAuth.auth.getSession();

if (sessionError) throw sessionError;

        const { error } = await meridianAuth
          .from('feedback')
          .insert({
            user_id: session?.user?.id || null,
            type,
            rating,
            message,
            email
          });

        if (error) throw error;

        status.textContent = 'Thank you! Your feedback has been submitted successfully.';
        feedbackForm.reset();

      } catch (error) {
        console.error('Feedback submission error:', error);
        status.textContent = 'Unable to submit feedback. Please try again.';
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  // Boot
  initTheme();
  updateStreak();
  bindEvents();
  loadBrief({ refresh: false });
})();
