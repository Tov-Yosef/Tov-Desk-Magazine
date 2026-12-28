(function ($) {
  'use strict';

  var ctx = window.TOVDESK_MAG_CTX || {};
  if (!ctx.initialBundle) return;

  var state = {
    issues: ctx.issues || [],
    bundle: ctx.initialBundle,
    activeTab: 'articles',
    expandedPostId: null,
    dirty: false,
    saving: false,
    viewMode: 'single',
    zoom: 0.7,
    showGuides: false,
    candidateQuery: '',
    lastResult: null,
    dragPostId: null,
    adForm: null
  };

  var els = {
    issueSelect: document.getElementById('hl-ps-issue-select'),
    newIssueBtn: document.getElementById('hl-ps-new-issue-btn'),
    includeDrafts: document.getElementById('hl-ps-include-drafts'),
    preflightPill: document.getElementById('hl-ps-preflight-pill'),
    zoomSelect: document.getElementById('hl-ps-zoom-select'),
    guidesToggle: document.getElementById('hl-ps-guides-toggle'),
    saveStatus: document.getElementById('hl-ps-save-status'),
    saveBtn: document.getElementById('hl-ps-save-btn'),
    pressBtn: document.getElementById('hl-ps-press-btn'),
    printBtn: document.getElementById('hl-ps-print-btn'),
    sidebarBody: document.getElementById('hl-ps-sidebar-body'),
    pageJumps: document.getElementById('hl-ps-page-jumps'),
    warnings: document.getElementById('hl-ps-warnings'),
    viewport: document.getElementById('hl-ps-preview-viewport'),
    stage: document.getElementById('hl-ps-pages-stage')
  };

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function markDirty() {
    state.dirty = true;
    els.saveStatus.textContent = 'Unsaved';
    els.saveStatus.className = 'hl-ps-save-status is-dirty';
  }

  function markSaved(label) {
    state.dirty = false;
    els.saveStatus.textContent = label || 'Saved';
    els.saveStatus.className = 'hl-ps-save-status is-saved';
  }

  function populateIssueSelect() {
    var currentCode = state.bundle.issueCode;
    var hasCurrent = state.issues.some(function (i) { return i.code === currentCode; });
    var list = state.issues.slice();
    if (!hasCurrent && currentCode) {
      list.unshift({ code: currentCode, label: 'Issue ' + currentCode, count: state.bundle.articles.length });
    }

    els.issueSelect.innerHTML = list.map(function (iss) {
      return '<option value="' + esc(iss.code) + '"' + (iss.code === currentCode ? ' selected' : '') + '>' +
        esc(iss.label) + ' (' + iss.count + ')' +
      '</option>';
    }).join('');
  }

  function applyStageView() {
    els.stage.classList.toggle('is-spread', state.viewMode === 'spread');
    els.stage.classList.toggle('show-safe-guides', state.showGuides);
    els.stage.style.zoom = String(state.zoom);
  }

  var renderTimer = null;
  var renderToken = 0;

  function scheduleRender(immediate) {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(runRender, immediate ? 0 : 120);
  }

  async function runRender() {
    var token = ++renderToken;
    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch (e) {}
    }
    if (token !== renderToken) return;

    var res = await window.MagazinePrintEngine.render(els.stage, state.bundle);
    if (token !== renderToken) return;

    state.lastResult = res;
    applyStageView();

    // Update preflight pill
    var padDelta = (4 - (res.totalPages % 4)) % 4;
    var adSuffix = res.activeAdsCount ? (' · ' + res.activeAdsCount + (res.activeAdsCount === 1 ? ' Ad' : ' Ads')) : '';
    if (res.isMultipleOf4) {
      els.preflightPill.className = 'hl-ps-preflight';
      els.preflightPill.textContent = res.totalPages + ' Pages · ' + res.sheetCount + ' Sheets' + adSuffix + ' (Saddle-Stitch Ready ✓)';
    } else {
      els.preflightPill.className = 'hl-ps-preflight is-warn';
      els.preflightPill.textContent = res.totalPages + ' Pages' + adSuffix + ' (Need +' + padDelta + ' pg for multiple of 4)';
    }

    // Update page jumps
    var jumpsHtml = '';
    var insideFrontCount = res.insideFrontPagesCount || 0;
    var editorCount = res.showEditorPage ? 1 : 0;
    var tocPagesCount = res.tocPagesCount || 0;
    var editorStart = 2 + insideFrontCount;
    var tocStart = editorStart + editorCount;
    for (var p = 1; p <= res.totalPages; p++) {
      var lbl = 'P.' + p;
      if (p === 1) lbl = 'Cover';
      else if (insideFrontCount > 0 && p >= 2 && p < editorStart) lbl = 'Ads';
      else if (editorCount > 0 && p === editorStart) lbl = 'Editor';
      else if (tocPagesCount > 0 && p >= tocStart && p < tocStart + tocPagesCount) lbl = tocPagesCount > 1 ? 'TOC ' + (p - tocStart + 1) : 'TOC';
      else if (p === res.totalPages) lbl = 'Back';
      jumpsHtml += '<button type="button" class="hl-ps-jump-btn" data-jump-page="' + p + '">' + lbl + '</button>';
    }
    els.pageJumps.innerHTML = jumpsHtml;

    // Warnings & hidden drafts notice
    if (!els.includeDrafts.checked && Number(state.bundle.hiddenDraftCount) > 0) {
      var dc = Number(state.bundle.hiddenDraftCount);
      els.warnings.innerHTML =
        '<span>' + dc + (dc === 1 ? ' draft story' : ' draft stories') + ' assigned to this issue ' +
        (dc === 1 ? 'is' : 'are') + ' hidden. </span>' +
        '<button type="button" class="hl-ps-btn hl-ps-btn-sm" id="hl-ps-enable-drafts-btn">Include Drafts</button>';
    } else if (res.warnings && res.warnings.length > 0) {
      els.warnings.textContent = 'Pre-flight: ' + res.warnings[0] + (res.warnings.length > 1 ? ' (+' + (res.warnings.length - 1) + ' more)' : '');
    } else {
      els.warnings.textContent = '';
    }

    // Refresh article queue page badges without destroying expanded form focus
    updateQueuePageBadges();
  }

  function updateQueuePageBadges() {
    if (!state.lastResult || !state.lastResult.articlePageMap) return;
    var map = state.lastResult.articlePageMap;
    document.querySelectorAll('.hl-ps-item-pg').forEach(function (el) {
      var pid = Number(el.getAttribute('data-post-id'));
      var info = map[pid];
      el.textContent = info
        ? (info.startPage === info.endPage ? 'p. ' + info.startPage : 'pp. ' + info.startPage + '–' + info.endPage)
        : 'Excluded';
    });
  }

  function getArticleMap() {
    var map = {};
    (state.bundle.articles || []).forEach(function (a) {
      map[Number(a.id)] = a;
    });
    return map;
  }

  function renderSidebar() {
    var tab = state.activeTab;
    if (tab === 'articles') renderArticlesTab();
    else if (tab === 'ads') renderAdsTab();
    else if (tab === 'cover') renderCoverTab();
    else if (tab === 'frontback') renderFrontBackTab();
    else renderPressTab();
  }

  var AD_SIZE_LABELS = {
    quarter: 'Quarter Page',
    half: 'Half Page',
    full: 'Full Page',
    banner: 'Banner Strip'
  };

  var AD_PLACEMENT_LABELS = {
    auto: 'Auto Placement',
    ad_pages: 'Sponsor Ad Pages',
    inside_front: 'Inside Front (Page 2)',
    after_articles: 'Back-of-Book',
    back_cover: 'Back Cover'
  };

  function emptyAdForm() {
    return {
      id: '',
      customerName: '',
      contactInfo: '',
      paymentStatus: 'active',
      adSize: 'quarter',
      placementPref: 'auto',
      imageUrl: '',
      headline: '',
      bodyText: '',
      ctaLine: ''
    };
  }

  function renderAdsTab() {
    var layout = state.bundle.layout;
    var ps = layout.printSettings || {};
    var advertisers = state.bundle.advertisers || [];
    var excludedSet = new Set((layout.excludedAdIds || []).map(String));

    var activeList = advertisers.filter(function (a) { return a.paymentStatus === 'active'; });
    var pausedList = advertisers.filter(function (a) { return a.paymentStatus !== 'active'; });

    var formHtml = '';
    if (state.adForm) {
      var f = state.adForm;
      formHtml =
        '<div class="hl-ps-card" style="border-color:#38bdf8;">' +
          '<div class="hl-ps-section-label">' + (f.id ? 'Edit Paying Customer' : 'Add New Paying Customer') + '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Customer / Business Name *</label>' +
            '<input type="text" data-ad-field="customerName" value="' + esc(f.customerName) + '" placeholder="e.g. Magazine Feed &amp; Supply" />' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Contact / Billing Note</label>' +
            '<input type="text" data-ad-field="contactInfo" value="' + esc(f.contactInfo) + '" placeholder="e.g. Paid monthly · (863) 555-0142" />' +
          '</div>' +
          '<div class="hl-ps-field-row">' +
            '<div class="hl-ps-field">' +
              '<label>Payment Status</label>' +
              '<select data-ad-field="paymentStatus">' +
                '<option value="active"' + (f.paymentStatus === 'active' ? ' selected' : '') + '>Paid / Active</option>' +
                '<option value="paused"' + (f.paymentStatus === 'paused' ? ' selected' : '') + '>Past Due / Paused</option>' +
              '</select>' +
            '</div>' +
            '<div class="hl-ps-field">' +
              '<label>Ad Size</label>' +
              '<select data-ad-field="adSize">' +
                '<option value="quarter"' + (f.adSize === 'quarter' ? ' selected' : '') + '>Quarter Page</option>' +
                '<option value="half"' + (f.adSize === 'half' ? ' selected' : '') + '>Half Page</option>' +
                '<option value="full"' + (f.adSize === 'full' ? ' selected' : '') + '>Full Page</option>' +
                '<option value="banner"' + (f.adSize === 'banner' ? ' selected' : '') + '>Horizontal Banner</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Placement in Magazine</label>' +
            '<select data-ad-field="placementPref">' +
              '<option value="auto"' + (f.placementPref === 'auto' ? ' selected' : '') + '>Auto (Fill Page Space or Sponsor Pages)</option>' +
              '<option value="ad_pages"' + (f.placementPref === 'ad_pages' ? ' selected' : '') + '>Dedicated Sponsor Ad Pages</option>' +
              '<option value="inside_front"' + (f.placementPref === 'inside_front' ? ' selected' : '') + '>Inside Front (Page 2)</option>' +
              '<option value="after_articles"' + (f.placementPref === 'after_articles' ? ' selected' : '') + '>Back-of-Book (Before Back Cover)</option>' +
              '<option value="back_cover"' + (f.placementPref === 'back_cover' ? ' selected' : '') + '>Back Cover Sponsor</option>' +
            '</select>' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Ad Artwork or Logo (Print-Ready Image)</label>' +
            '<div class="hl-ps-media-box">' +
              (f.imageUrl ? '<img class="hl-ps-media-thumb" src="' + esc(f.imageUrl) + '" alt="" />' : '') +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
                '<button type="button" class="hl-ps-btn hl-ps-btn-sm" id="hl-ps-ad-pick-img">Choose Image</button>' +
                (f.imageUrl ? '<button type="button" class="hl-ps-btn hl-ps-btn-sm hl-ps-btn-danger" id="hl-ps-ad-clear-img">Clear</button>' : '') +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Ad Headline (leave blank if image is full finished artwork)</label>' +
            '<input type="text" data-ad-field="headline" value="' + esc(f.headline) + '" placeholder="Optional headline if composing text ad" />' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Ad Copy / Offer (optional)</label>' +
            '<textarea rows="2" data-ad-field="bodyText" placeholder="Optional description, hours, or special offer...">' + esc(f.bodyText) + '</textarea>' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Phone / Website / Address Line (optional)</label>' +
            '<input type="text" data-ad-field="ctaLine" value="' + esc(f.ctaLine) + '" placeholder="e.g. tovdesk_magfeed.com · 124 Main St" />' +
          '</div>' +
          '<div class="hl-ps-item-actions">' +
            '<button type="button" class="hl-ps-btn hl-ps-btn-sm hl-ps-btn-primary" id="hl-ps-ad-save-btn">Save Customer</button>' +
            '<button type="button" class="hl-ps-btn hl-ps-btn-sm" id="hl-ps-ad-cancel-btn">Cancel</button>' +
          '</div>' +
        '</div>';
    }

    function renderAdCard(ad, idx, isPaused) {
      var skippedHere = excludedSet.has(String(ad.id));
      var thumbHtml = ad.imageUrl
        ? '<img class="hl-ps-ad-thumb" src="' + esc(ad.imageUrl) + '" alt="" />'
        : '<div class="hl-ps-ad-thumb">' + esc((ad.adSize || 'AD').toUpperCase()) + '</div>';

      return '<div class="hl-ps-ad-card' + (isPaused ? ' is-paused' : '') + '">' +
        '<div class="hl-ps-ad-top">' +
          thumbHtml +
          '<div class="hl-ps-item-main">' +
            '<div class="hl-ps-item-title">' + esc(ad.customerName) + '</div>' +
            '<div class="hl-ps-item-meta">' +
              '<span class="' + (isPaused ? 'hl-ps-badge-paused' : 'hl-ps-badge-paid') + '">' + (isPaused ? '● Past Due / Paused' : '● Paid / Active') + '</span>' +
              '<span>· ' + esc(AD_SIZE_LABELS[ad.adSize] || ad.adSize) + '</span>' +
              '<span>· ' + esc(AD_PLACEMENT_LABELS[ad.placementPref] || ad.placementPref) + '</span>' +
            '</div>' +
            (ad.contactInfo ? '<div class="hl-ps-item-meta">' + esc(ad.contactInfo) + '</div>' : '') +
          '</div>' +
          (!isPaused ? (
            '<div class="hl-ps-item-arrows">' +
              '<button type="button" class="hl-ps-icon-btn" data-ad-move="' + esc(ad.id) + '" data-ad-dir="-1" title="Move priority up"' + (idx === 0 ? ' disabled' : '') + '>▲</button>' +
              '<button type="button" class="hl-ps-icon-btn" data-ad-move="' + esc(ad.id) + '" data-ad-dir="1" title="Move priority down"' + (idx === activeList.length - 1 ? ' disabled' : '') + '>▼</button>' +
            '</div>'
          ) : '') +
        '</div>' +
        (!isPaused ? (
          '<label class="hl-ps-toggle-row" style="font-size:11.5px;border-top:1px solid #1d334a;padding-top:6px;">' +
            '<span>Include in this issue (' + esc(state.bundle.issueCode) + ')</span>' +
            '<input type="checkbox" data-ad-issue-include="' + esc(ad.id) + '"' + (!skippedHere ? ' checked' : '') + ' />' +
          '</label>'
        ) : '') +
        '<div class="hl-ps-item-actions">' +
          '<button type="button" class="hl-ps-btn hl-ps-btn-sm" data-ad-edit="' + esc(ad.id) + '">Edit</button>' +
          '<button type="button" class="hl-ps-btn hl-ps-btn-sm" data-ad-toggle-pay="' + esc(ad.id) + '">' + (isPaused ? 'Mark Paid &amp; Restore' : 'Pause (Unpaid)') + '</button>' +
          '<button type="button" class="hl-ps-btn hl-ps-btn-sm hl-ps-btn-danger" data-ad-delete="' + esc(ad.id) + '">Delete</button>' +
        '</div>' +
      '</div>';
    }

    els.sidebarBody.innerHTML =
      '<div class="hl-ps-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
          '<div>' +
            '<div class="hl-ps-section-label">Recurring Print Advertisers</div>' +
            '<div style="font-size:12px;color:#9eb2c7;">' + activeList.length + ' active · ' + pausedList.length + ' paused</div>' +
          '</div>' +
          '<button type="button" class="hl-ps-btn hl-ps-btn-sm hl-ps-btn-primary" id="hl-ps-add-ad-btn">+ Add Customer</button>' +
        '</div>' +
        '<label class="hl-ps-toggle-row" style="border-top:1px solid #1d334a;padding-top:8px;">' +
          '<span>Render Paid Ads in Magazine</span>' +
          '<input type="checkbox" data-ps-prop="showAds"' + (ps.showAds !== false ? ' checked' : '') + ' />' +
        '</label>' +
      '</div>' +
      formHtml +
      '<div>' +
        '<div class="hl-ps-section-label">Active Paying Customers (' + activeList.length + ')</div>' +
        (activeList.length === 0
          ? '<div class="hl-ps-card"><p style="margin:0;font-size:12px;color:#9eb2c7;">No active paying advertisers yet. Click <strong>+ Add Customer</strong> above to add recurring sponsors.</p></div>'
          : '<div class="hl-ps-queue-list">' + activeList.map(function (ad, idx) { return renderAdCard(ad, idx, false); }).join('') + '</div>') +
      '</div>' +
      (pausedList.length > 0
        ? '<div>' +
            '<div class="hl-ps-section-label" style="color:#ffb627;">Past Due / Paused Customers (' + pausedList.length + ')</div>' +
            '<div class="hl-ps-queue-list">' + pausedList.map(function (ad, idx) { return renderAdCard(ad, idx, true); }).join('') + '</div>' +
          '</div>'
        : '');
  }

  function renderArticlesTab() {
    var layout = state.bundle.layout;
    var items = layout.items || [];
    var articleMap = getArticleMap();
    var candidates = state.bundle.candidates || [];

    var q = state.candidateQuery.trim().toLowerCase();
    var filteredCandidates = candidates.filter(function (c) {
      if (!q) return true;
      return (c.title || '').toLowerCase().includes(q) ||
        (c.category || '').toLowerCase().includes(q) ||
        (c.author_name || '').toLowerCase().includes(q);
    });

    var queueHtml = '';
    if (items.length === 0) {
      queueHtml = '<div class="hl-ps-card"><p style="margin:0;font-size:12.5px;color:#9eb2c7;">No articles are assigned to <strong>' + esc(state.bundle.issueCode) + '</strong> yet. Use the picker below to add articles to this issue.</p></div>';
    } else {
      queueHtml = '<div class="hl-ps-queue-list">' + items.map(function (item, idx) {
        var a = articleMap[Number(item.postId)];
        if (!a) return '';
        var isExpanded = Number(state.expandedPostId) === Number(item.postId);
        var isCover = Number(layout.coverStoryId) === Number(item.postId);
        var pgInfo = state.lastResult && state.lastResult.articlePageMap ? state.lastResult.articlePageMap[a.id] : null;
        var pgLabel = !item.included
          ? 'Excluded'
          : (pgInfo ? (pgInfo.startPage === pgInfo.endPage ? 'p. ' + pgInfo.startPage : 'pp. ' + pgInfo.startPage + '–' + pgInfo.endPage) : '…');

        var bodyHtml = '';
        if (isExpanded) {
          bodyHtml =
            '<div class="hl-ps-item-body">' +
              '<label class="hl-ps-toggle-row">' +
                '<span>Include in Print Edition</span>' +
                '<input type="checkbox" data-item-prop="included" data-post-id="' + a.id + '"' + (item.included !== false ? ' checked' : '') + ' />' +
              '</label>' +
              '<div class="hl-ps-field-row">' +
                '<div class="hl-ps-field">' +
                  '<label>Template</label>' +
                  '<select data-item-prop="template" data-post-id="' + a.id + '">' +
                    '<option value="feature"' + (item.template === 'feature' ? ' selected' : '') + '>Feature Spread</option>' +
                    '<option value="standard"' + (item.template === 'standard' ? ' selected' : '') + '>Standard Article</option>' +
                    '<option value="brief"' + (item.template === 'brief' ? ' selected' : '') + '>Brief Dispatch</option>' +
                  '</select>' +
                '</div>' +
                '<div class="hl-ps-field">' +
                  '<label>Columns</label>' +
                  '<select data-item-prop="columns" data-post-id="' + a.id + '">' +
                    '<option value="1"' + (Number(item.columns) === 1 ? ' selected' : '') + '>1 Column</option>' +
                    '<option value="2"' + (Number(item.columns) === 2 ? ' selected' : '') + '>2 Columns</option>' +
                    '<option value="3"' + (Number(item.columns) === 3 ? ' selected' : '') + '>3 Columns</option>' +
                  '</select>' +
                '</div>' +
              '</div>' +
              '<label class="hl-ps-toggle-row">' +
                '<span>Start on New Page</span>' +
                '<input type="checkbox" data-item-prop="startNewPage" data-post-id="' + a.id + '"' + (item.startNewPage !== false ? ' checked' : '') + ' />' +
              '</label>' +
              '<label class="hl-ps-toggle-row">' +
                '<span>Show Lead Photograph</span>' +
                '<input type="checkbox" data-item-prop="showLeadImage" data-post-id="' + a.id + '"' + (item.showLeadImage !== false ? ' checked' : '') + ' />' +
              '</label>' +
              '<label class="hl-ps-toggle-row">' +
                '<span>Show Author Bio Box</span>' +
                '<input type="checkbox" data-item-prop="showAuthorBio" data-post-id="' + a.id + '"' + (item.showAuthorBio !== false ? ' checked' : '') + ' />' +
              '</label>' +
              '<div class="hl-ps-field">' +
                '<label>Section Kicker Override</label>' +
                '<input type="text" data-item-prop="kickerOverride" data-post-id="' + a.id + '" value="' + esc(item.kickerOverride || '') + '" placeholder="' + esc(a.category ? a.category.name : 'Local News') + '" />' +
              '</div>' +
              '<div class="hl-ps-field">' +
                '<label>Pull Quote (optional callout)</label>' +
                '<textarea rows="2" data-item-prop="pullQuote" data-post-id="' + a.id + '" placeholder="Paste a striking quote from the story...">' + esc(item.pullQuote || '') + '</textarea>' +
              '</div>' +
              '<div class="hl-ps-item-actions">' +
                '<button type="button" class="hl-ps-btn hl-ps-btn-sm" data-set-cover="' + a.id + '">' + (isCover ? '★ Cover Story' : 'Set as Cover Story') + '</button>' +
                (a.edit_url ? '<a class="hl-ps-btn hl-ps-btn-sm" href="' + esc(a.edit_url) + '" target="_blank" rel="noopener">Edit Story ↗</a>' : '') +
                '<button type="button" class="hl-ps-btn hl-ps-btn-sm hl-ps-btn-danger" data-unassign-post="' + a.id + '">Remove from Issue</button>' +
              '</div>' +
            '</div>';
        }

        return '<div class="hl-ps-item-card' + (item.included === false ? ' is-excluded' : '') + '" draggable="true" data-card-post-id="' + a.id + '">' +
          '<div class="hl-ps-item-head" data-toggle-expand="' + a.id + '">' +
            '<span class="hl-ps-drag-handle" title="Drag to reorder">⠿</span>' +
            '<span class="hl-ps-item-num">' + String(idx + 1).padStart(2, '0') + '</span>' +
            '<div class="hl-ps-item-main">' +
              '<div class="hl-ps-item-title">' + esc(a.title) + '</div>' +
              '<div class="hl-ps-item-meta">' +
                '<span class="hl-ps-item-pg" data-post-id="' + a.id + '">' + esc(pgLabel) + '</span>' +
                '<span>· ' + Number(item.columns || 2) + ' col</span>' +
                '<span>· ' + esc(a.word_count || 0) + 'w</span>' +
                (isCover ? '<span class="hl-ps-badge-cover">★ COVER</span>' : '') +
                (a.status !== 'publish' ? '<span class="hl-ps-badge-draft">' + esc(a.status.toUpperCase()) + '</span>' : '') +
              '</div>' +
            '</div>' +
            '<div class="hl-ps-item-arrows">' +
              '<button type="button" class="hl-ps-icon-btn" data-move-idx="' + idx + '" data-move-dir="-1" title="Move up"' + (idx === 0 ? ' disabled' : '') + '>▲</button>' +
              '<button type="button" class="hl-ps-icon-btn" data-move-idx="' + idx + '" data-move-dir="1" title="Move down"' + (idx === items.length - 1 ? ' disabled' : '') + '>▼</button>' +
            '</div>' +
          '</div>' +
          bodyHtml +
        '</div>';
      }).join('') + '</div>';
    }

    var candidateHtml =
      '<div class="hl-ps-card">' +
        '<div class="hl-ps-section-label">Add Articles to Issue ' + esc(state.bundle.issueCode) + '</div>' +
        '<input type="text" id="hl-ps-candidate-search" value="' + esc(state.candidateQuery) + '" placeholder="Search unassigned articles..." />' +
        '<div class="hl-ps-candidate-list">' +
          (filteredCandidates.length === 0
            ? '<div style="font-size:12px;color:#9eb2c7;padding:6px 0;">No matching unassigned articles.</div>'
            : filteredCandidates.slice(0, 25).map(function (c) {
                return '<div class="hl-ps-candidate-row">' +
                  '<div class="hl-ps-candidate-info">' +
                    '<div class="hl-ps-candidate-title">' + esc(c.title) + '</div>' +
                    '<div class="hl-ps-candidate-sub">' + esc(c.category) + ' · ' + esc(c.author_name) + ' · ' + esc(c.word_count) + 'w' +
                      (c.status !== 'publish' ? ' · ' + esc(c.status) : '') +
                      (c.is_print_edition && c.print_issue ? ' · In ' + esc(c.print_issue) : '') +
                    '</div>' +
                  '</div>' +
                  '<button type="button" class="hl-ps-btn hl-ps-btn-sm hl-ps-btn-secondary" data-assign-post="' + c.id + '">+ Add</button>' +
                '</div>';
              }).join('')) +
        '</div>' +
      '</div>';

    els.sidebarBody.innerHTML =
      '<div>' +
        '<div class="hl-ps-section-label">Issue Story Lineup (' + items.length + ')</div>' +
        queueHtml +
      '</div>' +
      candidateHtml;
  }

  function renderCoverTab() {
    var layout = state.bundle.layout;
    var articles = state.bundle.articles || [];
    var teaserSet = new Set((layout.coverTeasers || []).map(Number));
    var cStyle = layout.coverStyle || 'classic';
    var isPulseStyle = (cStyle === 'classic' || cStyle === 'feature' || cStyle === 'eddm');

    var eddmHtml = '';
    if (cStyle === 'eddm') {
      eddmHtml =
        '<div class="hl-ps-card">' +
          '<div class="hl-ps-section-label">EDDM Postal Mailer Box</div>' +
          '<div class="hl-ps-field">' +
            '<label>Return Address</label>' +
            '<textarea rows="2" data-layout-prop="eddmReturnAddress">' + esc(layout.eddmReturnAddress || '') + '</textarea>' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Postage Permit Stamp</label>' +
            '<textarea rows="3" data-layout-prop="eddmPermitBox">' + esc(layout.eddmPermitBox || '') + '</textarea>' +
          '</div>' +
        '</div>';
    }

    els.sidebarBody.innerHTML =
      '<div class="hl-ps-card">' +
        '<div class="hl-ps-section-label">Cover Design &amp; Masthead</div>' +
        '<div class="hl-ps-field">' +
          '<label>Cover Template</label>' +
          '<select data-layout-prop="coverStyle">' +
            '<option value="classic"' + (cStyle === 'classic' ? ' selected' : '') + '>Local Local Classic (November Style)</option>' +
            '<option value="feature"' + (cStyle === 'feature' ? ' selected' : '') + '>Local Dark Feature Panel (December Style)</option>' +
            '<option value="eddm"' + (cStyle === 'eddm' ? ' selected' : '') + '>Local EDDM Postal Mailer (Issue #11 Style)</option>' +
            '<option value="editorial"' + (cStyle === 'editorial' ? ' selected' : '') + '>Classic Editorial (Newsprint + Framed Photo)</option>' +
            '<option value="fullbleed"' + (cStyle === 'fullbleed' ? ' selected' : '') + '>Full-Bleed Magazine Photo Cover</option>' +
          '</select>' +
        '</div>' +
        '<div class="hl-ps-field-row">' +
          '<div class="hl-ps-field">' +
            '<label>Issue Display Date</label>' +
            '<input type="text" data-layout-prop="issueTitle" value="' + esc(layout.issueTitle || '') + '" />' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>' + (isPulseStyle ? 'Top Banner Issue Line' : 'Volume / Number') + '</label>' +
            '<input type="text" data-layout-prop="volumeLabel" value="' + esc(layout.volumeLabel || '') + '" />' +
          '</div>' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>' + (isPulseStyle ? 'Top Gold Banner Text' : 'Edition Badge / Price Line') + '</label>' +
          '<input type="text" data-layout-prop="priceLabel" value="' + esc(layout.priceLabel || '') + '" />' +
        '</div>' +
        (isPulseStyle ? (
          '<div class="hl-ps-field">' +
            '<label>4-Thumbnail Strip Header</label>' +
            '<input type="text" data-layout-prop="coverInsideLabel" value="' + esc(layout.coverInsideLabel || '') + '" />' +
          '</div>'
        ) : '') +
        '<div class="hl-ps-field">' +
          '<label>' + (isPulseStyle ? 'Bottom Blue Ribbon Text' : 'Masthead Tagline') + '</label>' +
          '<input type="text" data-layout-prop="coverTagline" value="' + esc(layout.coverTagline || '') + '" />' +
        '</div>' +
      '</div>' +
      eddmHtml +
      '<div class="hl-ps-card">' +
        '<div class="hl-ps-section-label">Cover Lead Feature</div>' +
        '<div class="hl-ps-field">' +
          '<label>Lead Cover Story</label>' +
          '<select data-layout-prop="coverStoryId">' +
            articles.map(function (a) {
              return '<option value="' + a.id + '"' + (Number(layout.coverStoryId) === Number(a.id) ? ' selected' : '') + '>' + esc(a.title) + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Cover Headline Override (blank = story title)</label>' +
          '<input type="text" data-layout-prop="coverHeadline" value="' + esc(layout.coverHeadline || '') + '" placeholder="Optional punchy cover headline" />' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Cover Subhead Override (blank = story deck)</label>' +
          '<textarea rows="2" data-layout-prop="coverSubhead" placeholder="Optional cover subtitle...">' + esc(layout.coverSubhead || '') + '</textarea>' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Cover Photograph Override</label>' +
          '<div class="hl-ps-media-box">' +
            (layout.coverImage ? '<img class="hl-ps-media-thumb" src="' + esc(layout.coverImage) + '" alt="" />' : '') +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              '<button type="button" class="hl-ps-btn hl-ps-btn-sm" data-pick-media="coverImage">Choose Photo</button>' +
              (layout.coverImage ? '<button type="button" class="hl-ps-btn hl-ps-btn-sm hl-ps-btn-danger" data-clear-media="coverImage">Reset to Story Photo</button>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="hl-ps-card">' +
        '<div class="hl-ps-section-label">Cover Bottom Strip (Up to 4 Stories)</div>' +
        articles.filter(function (a) { return Number(a.id) !== Number(layout.coverStoryId); }).map(function (a) {
          return '<label class="hl-ps-toggle-row">' +
            '<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(a.title) + '</span>' +
            '<input type="checkbox" data-cover-teaser="' + a.id + '"' + (teaserSet.has(Number(a.id)) ? ' checked' : '') + ' />' +
          '</label>';
        }).join('') +
      '</div>';
  }

  function renderFrontBackTab() {
    var layout = state.bundle.layout;
    var p2Mode = layout.page2Mode || 'editor_staff';

    els.sidebarBody.innerHTML =
      '<div class="hl-ps-card">' +
        '<div class="hl-ps-section-label">Page 2 Front Matter</div>' +
        '<div class="hl-ps-field">' +
          '<label>Opening Pages Layout</label>' +
          '<select data-layout-prop="page2Mode">' +
            '<option value="editor_staff"' + (p2Mode === 'editor_staff' ? ' selected' : '') + '>From the Editor + Staff Portraits (Local Standard)</option>' +
            '<option value="both"' + (p2Mode === 'both' ? ' selected' : '') + '>Editor &amp; Staff (Page 2) + Table of Contents (Page 3)</option>' +
            '<option value="toc"' + (p2Mode === 'toc' ? ' selected' : '') + '>Table of Contents Only</option>' +
          '</select>' +
        '</div>' +
        '<div class="hl-ps-field-row">' +
          '<div class="hl-ps-field">' +
            '<label>Letter Headline</label>' +
            '<input type="text" data-layout-prop="editorsNoteHeadline" value="' + esc(layout.editorsNoteHeadline || '') + '" />' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Crimson Italic Line</label>' +
            '<input type="text" data-layout-prop="editorsNoteHeadlineAccent" value="' + esc(layout.editorsNoteHeadlineAccent || '') + '" />' +
          '</div>' +
        '</div>' +
        '<div class="hl-ps-field-row">' +
          '<div class="hl-ps-field">' +
            '<label>Editor Byline</label>' +
            '<input type="text" data-layout-prop="editorsNoteAuthor" value="' + esc(layout.editorsNoteAuthor || '') + '" />' +
          '</div>' +
          '<div class="hl-ps-field">' +
            '<label>Cursive Signature</label>' +
            '<input type="text" data-layout-prop="editorsNoteSignature" value="' + esc(layout.editorsNoteSignature || '') + '" />' +
          '</div>' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Editor\'s Letter Body (blank line = new paragraph)</label>' +
          '<textarea rows="5" data-layout-prop="editorsNote">' + esc(layout.editorsNote || '') + '</textarea>' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Publisher &amp; Sales Directory (Right Rail)</label>' +
          '<textarea rows="4" data-layout-prop="mastheadCredits">' + esc(layout.mastheadCredits || '') + '</textarea>' +
        '</div>' +
        '<label class="hl-ps-toggle-row">' +
          '<span>Show &ldquo;The People Behind the Pages&rdquo; Staff Strip</span>' +
          '<input type="checkbox" data-layout-prop="showStaffStrip"' + (layout.showStaffStrip !== false ? ' checked' : '') + ' />' +
        '</label>' +
        (p2Mode !== 'editor_staff' ? (
          '<div class="hl-ps-field">' +
            '<label>TOC Heading</label>' +
            '<input type="text" data-layout-prop="tocHeading" value="' + esc(layout.tocHeading || 'Inside This Issue') + '" />' +
          '</div>'
        ) : '') +
      '</div>' +

      '<div class="hl-ps-card">' +
        '<div class="hl-ps-section-label">Back Cover (Default when no Back Cover Sponsor Ad)</div>' +
        '<div class="hl-ps-field">' +
          '<label>Back Cover Headline</label>' +
          '<input type="text" data-layout-prop="backCoverTitle" value="' + esc(layout.backCoverTitle || '') + '" />' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Back Cover Body / Callout</label>' +
          '<textarea rows="3" data-layout-prop="backCoverBody">' + esc(layout.backCoverBody || '') + '</textarea>' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Back Cover Photo (optional)</label>' +
          '<div class="hl-ps-media-box">' +
            (layout.backCoverImage ? '<img class="hl-ps-media-thumb" src="' + esc(layout.backCoverImage) + '" alt="" />' : '') +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              '<button type="button" class="hl-ps-btn hl-ps-btn-sm" data-pick-media="backCoverImage">Choose Photo</button>' +
              (layout.backCoverImage ? '<button type="button" class="hl-ps-btn hl-ps-btn-sm hl-ps-btn-danger" data-clear-media="backCoverImage">Clear</button>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Colophon Footer Line</label>' +
          '<input type="text" data-layout-prop="backCoverFooter" value="' + esc(layout.backCoverFooter || '') + '" />' +
        '</div>' +
      '</div>';
  }

  function renderPressTab() {
    var ps = state.bundle.layout.printSettings || {};

    els.sidebarBody.innerHTML =
      '<div class="hl-ps-card">' +
        '<div class="hl-ps-section-label">Trim &amp; Print Production Specs</div>' +
        '<div class="hl-ps-field">' +
          '<label>Physical Trim Format</label>' +
          '<input type="text" value="US Letter Magazine — 8.5&quot; × 11&quot;" disabled />' +
        '</div>' +
        '<div class="hl-ps-field">' +
          '<label>Body Typography Size</label>' +
          '<select data-ps-prop="baseFontSizePt">' +
            '<option value="9.5"' + (Number(ps.baseFontSizePt) === 9.5 ? ' selected' : '') + '>9.5 pt (Dense Editorial)</option>' +
            '<option value="10"' + (Number(ps.baseFontSizePt || 10) === 10 ? ' selected' : '') + '>10 pt (Standard Magazine)</option>' +
            '<option value="10.5"' + (Number(ps.baseFontSizePt) === 10.5 ? ' selected' : '') + '>10.5 pt (Relaxed Reading)</option>' +
            '<option value="11"' + (Number(ps.baseFontSizePt) === 11 ? ' selected' : '') + '>11 pt (Large Print)</option>' +
          '</select>' +
        '</div>' +
        '<label class="hl-ps-toggle-row">' +
          '<span>Drop Caps on Article Openers</span>' +
          '<input type="checkbox" data-ps-prop="dropCaps"' + (ps.dropCaps ? ' checked' : '') + ' />' +
        '</label>' +
        '<label class="hl-ps-toggle-row">' +
          '<span>Running Headers on Interior Pages</span>' +
          '<input type="checkbox" data-ps-prop="showRunningHeaders"' + (ps.showRunningHeaders !== false ? ' checked' : '') + ' />' +
        '</label>' +
        '<label class="hl-ps-toggle-row">' +
          '<span>Page Numbers / Folios</span>' +
          '<input type="checkbox" data-ps-prop="showPageNumbers"' + (ps.showPageNumbers !== false ? ' checked' : '') + ' />' +
        '</label>' +
      '</div>' +

      '<div class="hl-ps-card">' +
        '<div class="hl-ps-section-label">Press Pre-Flight &amp; Binding</div>' +
        '<label class="hl-ps-toggle-row">' +
          '<span>0.125&quot; Bleed &amp; Corner Crop Marks (8.75&quot; × 11.25&quot;)</span>' +
          '<input type="checkbox" data-ps-prop="bleedMarks"' + (ps.bleedMarks ? ' checked' : '') + ' />' +
        '</label>' +
        '<label class="hl-ps-toggle-row">' +
          '<span>Saddle-Stitch Auto-Pad (Multiple of 4 Pages)</span>' +
          '<input type="checkbox" data-ps-prop="padToMultipleOf4"' + (ps.padToMultipleOf4 !== false ? ' checked' : '') + ' />' +
        '</label>' +
        '<p style="margin:4px 0 0;font-size:11.5px;color:#9eb2c7;line-height:1.45;">' +
          'When exporting via <strong>Print / Save PDF</strong>, choose <em>Save as PDF</em>, set Paper Size to <strong>Letter</strong> (or Custom 8.75×11.25&quot; with Bleed enabled), Margins <strong>None</strong>, and check <strong>Background graphics</strong>.' +
        '</p>' +
      '</div>';
  }

  function ajaxPost(action, payload) {
    var body = new URLSearchParams();
    body.append('action', action);
    body.append('nonce', ctx.nonce);
    Object.keys(payload).forEach(function (k) {
      body.append(k, payload[k]);
    });

    return fetch(ctx.ajaxUrl, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body.toString()
    }).then(function (r) { return r.json(); });
  }

  async function saveLayout() {
    if (state.saving) return false;
    state.saving = true;
    els.saveBtn.disabled = true;
    els.saveStatus.textContent = 'Saving…';

    try {
      var res = await ajaxPost('tovdesk_mag_save_layout', {
        issue: state.bundle.issueCode,
        layout: JSON.stringify(state.bundle.layout)
      });
      if (res && res.success) {
        if (res.data && res.data.issues) {
          state.issues = res.data.issues;
          populateIssueSelect();
        }
        markSaved('Saved ' + (res.data.savedAt || ''));
        return true;
      }
      els.saveStatus.textContent = 'Save Error';
      return false;
    } catch (e) {
      els.saveStatus.textContent = 'Save Error';
      return false;
    } finally {
      state.saving = false;
      els.saveBtn.disabled = false;
    }
  }

  async function loadIssue(issueCode, createIfMissing) {
    els.saveStatus.textContent = 'Loading…';
    var res = await ajaxPost('tovdesk_mag_get_issue', {
      issue: issueCode,
      include_drafts: els.includeDrafts.checked ? '1' : '0',
      create_if_missing: createIfMissing ? '1' : '0'
    });
    if (res && res.success && res.data && res.data.bundle) {
      state.issues = res.data.issues || state.issues;
      state.bundle = res.data.bundle;
      state.expandedPostId = null;
      populateIssueSelect();
      markSaved('Loaded');
      renderSidebar();
      scheduleRender(true);
    } else {
      els.saveStatus.textContent = 'Error';
    }
  }

  async function toggleAssignArticle(postId, assign) {
    if (state.dirty) {
      await saveLayout();
    }
    els.saveStatus.textContent = assign ? 'Adding…' : 'Removing…';
    var res = await ajaxPost('tovdesk_mag_toggle_article', {
      post_id: String(postId),
      issue: state.bundle.issueCode,
      assign: assign ? '1' : '0',
      include_drafts: els.includeDrafts.checked ? '1' : '0'
    });
    if (res && res.success && res.data && res.data.bundle) {
      state.issues = res.data.issues || state.issues;
      state.bundle = res.data.bundle;
      populateIssueSelect();
      markSaved('Updated');
      renderSidebar();
      scheduleRender(true);
    }
  }

  function openMediaPicker(propName) {
    if (!window.wp || !window.wp.media) return;
    var frame = window.wp.media({
      title: 'Select Magazine Photograph',
      button: { text: 'Use Photograph' },
      multiple: false,
      library: { type: 'image' }
    });
    frame.on('select', function () {
      var att = frame.state().get('selection').first().toJSON();
      var chosen = (att.sizes && att.sizes.full) ? att.sizes.full.url : att.url;
      state.bundle.layout[propName] = chosen;
      markDirty();
      renderSidebar();
      scheduleRender(true);
    });
    frame.open();
  }

  async function saveAdvertiserPayload(adObj) {
    els.saveStatus.textContent = 'Saving Ad…';
    var res = await ajaxPost('tovdesk_mag_save_advertiser', {
      advertiser: JSON.stringify(adObj)
    });
    if (res && res.success && res.data && Array.isArray(res.data.advertisers)) {
      state.bundle.advertisers = res.data.advertisers;
      state.adForm = null;
      markSaved(state.dirty ? 'Ad Saved (Layout Unsaved)' : 'Ad Saved');
      renderSidebar();
      scheduleRender(true);
    } else {
      alert((res && res.data && res.data.message) || 'Could not save customer.');
    }
  }

  async function deleteAdvertiserById(adId) {
    els.saveStatus.textContent = 'Deleting Ad…';
    var res = await ajaxPost('tovdesk_mag_delete_advertiser', {
      ad_id: adId
    });
    if (res && res.success && res.data && Array.isArray(res.data.advertisers)) {
      state.bundle.advertisers = res.data.advertisers;
      if (state.adForm && state.adForm.id === adId) {
        state.adForm = null;
      }
      markSaved(state.dirty ? 'Ad Removed (Layout Unsaved)' : 'Ad Removed');
      renderSidebar();
      scheduleRender(true);
    }
  }

  async function moveAdvertiser(adId, dir) {
    var list = (state.bundle.advertisers || []).slice();
    var active = list.filter(function (a) { return a.paymentStatus === 'active'; });
    var paused = list.filter(function (a) { return a.paymentStatus !== 'active'; });
    var idx = active.findIndex(function (a) { return a.id === adId; });
    var target = idx + dir;
    if (idx === -1 || target < 0 || target >= active.length) return;
    var tmp = active[idx];
    active[idx] = active[target];
    active[target] = tmp;
    var combinedIds = active.concat(paused).map(function (a) { return a.id; });

    var res = await ajaxPost('tovdesk_mag_reorder_advertisers', {
      ordered_ids: JSON.stringify(combinedIds)
    });
    if (res && res.success && res.data && Array.isArray(res.data.advertisers)) {
      state.bundle.advertisers = res.data.advertisers;
      renderSidebar();
      scheduleRender(true);
    }
  }

  function openAdMediaPicker() {
    if (!window.wp || !window.wp.media || !state.adForm) return;
    var frame = window.wp.media({
      title: 'Select Advertiser Artwork or Logo',
      button: { text: 'Use Image' },
      multiple: false,
      library: { type: 'image' }
    });
    frame.on('select', function () {
      var att = frame.state().get('selection').first().toJSON();
      var chosen = (att.sizes && att.sizes.full) ? att.sizes.full.url : att.url;
      state.adForm.imageUrl = chosen;
      renderSidebar();
    });
    frame.open();
  }

  // ---------- Event Wiring ----------
  document.querySelectorAll('.hl-ps-tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.hl-ps-tab').forEach(function (b) { b.classList.remove('is-active'); });
      btn.classList.add('is-active');
      state.activeTab = btn.getAttribute('data-tab');
      renderSidebar();
    });
  });

  document.querySelectorAll('[data-view-mode]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('[data-view-mode]').forEach(function (b) { b.classList.remove('is-active'); });
      btn.classList.add('is-active');
      state.viewMode = btn.getAttribute('data-view-mode');
      applyStageView();
    });
  });

  els.zoomSelect.addEventListener('change', function () {
    state.zoom = parseFloat(els.zoomSelect.value || '0.7');
    applyStageView();
  });

  els.guidesToggle.addEventListener('change', function () {
    state.showGuides = els.guidesToggle.checked;
    applyStageView();
  });

  els.issueSelect.addEventListener('change', function () {
    if (state.dirty && !confirm('You have unsaved layout changes on the current issue. Switch issues anyway?')) {
      els.issueSelect.value = state.bundle.issueCode;
      return;
    }
    loadIssue(els.issueSelect.value, false);
  });

  els.newIssueBtn.addEventListener('click', function () {
    var code = prompt('Enter new Print Issue code (e.g. 2027-01):', '');
    if (!code) return;
    code = code.trim();
    if (!code) return;
    loadIssue(code, true);
  });

  els.includeDrafts.addEventListener('change', function () {
    loadIssue(state.bundle.issueCode, false);
  });

  els.warnings.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'hl-ps-enable-drafts-btn') {
      els.includeDrafts.checked = true;
      loadIssue(state.bundle.issueCode, false);
    }
  });

  els.saveBtn.addEventListener('click', saveLayout);

  async function openPressWindow(autoprint) {
    if (state.dirty) {
      await saveLayout();
    }
    var url = ctx.pressUrl + '&issue=' + encodeURIComponent(state.bundle.issueCode) +
      (els.includeDrafts.checked ? '&drafts=1' : '') +
      (autoprint ? '&autoprint=1' : '');
    window.open(url, '_blank', 'noopener');
  }

  els.pressBtn.addEventListener('click', function () { openPressWindow(false); });
  els.printBtn.addEventListener('click', function () { openPressWindow(true); });

  els.pageJumps.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-jump-page]');
    if (!btn) return;
    var pg = btn.getAttribute('data-jump-page');
    var sheet = els.stage.querySelector('.mag-sheet[data-page="' + pg + '"]');
    if (sheet) {
      sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  // Sidebar delegation
  els.sidebarBody.addEventListener('click', function (e) {
    var moveBtn = e.target.closest('[data-move-idx]');
    if (moveBtn) {
      e.stopPropagation();
      var idx = Number(moveBtn.getAttribute('data-move-idx'));
      var dir = Number(moveBtn.getAttribute('data-move-dir'));
      var items = state.bundle.layout.items;
      var targetIdx = idx + dir;
      if (targetIdx >= 0 && targetIdx < items.length) {
        var tmp = items[idx];
        items[idx] = items[targetIdx];
        items[targetIdx] = tmp;
        markDirty();
        renderSidebar();
        scheduleRender(true);
      }
      return;
    }

    var toggleHead = e.target.closest('[data-toggle-expand]');
    if (toggleHead) {
      var pid = Number(toggleHead.getAttribute('data-toggle-expand'));
      state.expandedPostId = (state.expandedPostId === pid) ? null : pid;
      renderSidebar();
      return;
    }

    var coverBtn = e.target.closest('[data-set-cover]');
    if (coverBtn) {
      state.bundle.layout.coverStoryId = Number(coverBtn.getAttribute('data-set-cover'));
      markDirty();
      renderSidebar();
      scheduleRender(true);
      return;
    }

    var unassignBtn = e.target.closest('[data-unassign-post]');
    if (unassignBtn) {
      toggleAssignArticle(Number(unassignBtn.getAttribute('data-unassign-post')), false);
      return;
    }

    var assignBtn = e.target.closest('[data-assign-post]');
    if (assignBtn) {
      toggleAssignArticle(Number(assignBtn.getAttribute('data-assign-post')), true);
      return;
    }

    var pickMediaBtn = e.target.closest('[data-pick-media]');
    if (pickMediaBtn) {
      openMediaPicker(pickMediaBtn.getAttribute('data-pick-media'));
      return;
    }

    var clearMediaBtn = e.target.closest('[data-clear-media]');
    if (clearMediaBtn) {
      state.bundle.layout[clearMediaBtn.getAttribute('data-clear-media')] = '';
      markDirty();
      renderSidebar();
      scheduleRender(true);
      return;
    }

    // ---- Ads Tab Actions ----
    if (e.target.id === 'hl-ps-add-ad-btn') {
      state.adForm = emptyAdForm();
      renderSidebar();
      return;
    }

    if (e.target.id === 'hl-ps-ad-cancel-btn') {
      state.adForm = null;
      renderSidebar();
      return;
    }

    if (e.target.id === 'hl-ps-ad-pick-img') {
      openAdMediaPicker();
      return;
    }

    if (e.target.id === 'hl-ps-ad-clear-img' && state.adForm) {
      state.adForm.imageUrl = '';
      renderSidebar();
      return;
    }

    if (e.target.id === 'hl-ps-ad-save-btn' && state.adForm) {
      if (!state.adForm.customerName.trim()) {
        alert('Please enter the Customer / Business Name.');
        return;
      }
      saveAdvertiserPayload(state.adForm);
      return;
    }

    var editAdBtn = e.target.closest('[data-ad-edit]');
    if (editAdBtn) {
      var eid = editAdBtn.getAttribute('data-ad-edit');
      var found = (state.bundle.advertisers || []).find(function (a) { return a.id === eid; });
      if (found) {
        state.adForm = Object.assign({}, found);
        renderSidebar();
      }
      return;
    }

    var togglePayBtn = e.target.closest('[data-ad-toggle-pay]');
    if (togglePayBtn) {
      var pidAd = togglePayBtn.getAttribute('data-ad-toggle-pay');
      var targetAd = (state.bundle.advertisers || []).find(function (a) { return a.id === pidAd; });
      if (targetAd) {
        var updatedAd = Object.assign({}, targetAd, {
          paymentStatus: targetAd.paymentStatus === 'active' ? 'paused' : 'active'
        });
        saveAdvertiserPayload(updatedAd);
      }
      return;
    }

    var delAdBtn = e.target.closest('[data-ad-delete]');
    if (delAdBtn) {
      var did = delAdBtn.getAttribute('data-ad-delete');
      var targetDel = (state.bundle.advertisers || []).find(function (a) { return a.id === did; });
      if (targetDel && confirm('Permanently remove "' + targetDel.customerName + '" from your recurring advertisers?')) {
        deleteAdvertiserById(did);
      }
      return;
    }

    var moveAdBtn = e.target.closest('[data-ad-move]');
    if (moveAdBtn) {
      moveAdvertiser(moveAdBtn.getAttribute('data-ad-move'), Number(moveAdBtn.getAttribute('data-ad-dir')));
    }
  });

  els.sidebarBody.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'hl-ps-candidate-search') {
      state.candidateQuery = t.value;
      var pos = t.selectionStart;
      renderSidebar();
      var fresh = document.getElementById('hl-ps-candidate-search');
      if (fresh) {
        fresh.focus();
        if (typeof pos === 'number') fresh.setSelectionRange(pos, pos);
      }
      return;
    }

    if (t.hasAttribute('data-item-prop')) {
      var prop = t.getAttribute('data-item-prop');
      var pid = Number(t.getAttribute('data-post-id'));
      var item = state.bundle.layout.items.find(function (it) { return Number(it.postId) === pid; });
      if (!item) return;
      item[prop] = (t.type === 'checkbox') ? t.checked : t.value;
      markDirty();
      scheduleRender(false);
      return;
    }

    if (t.hasAttribute('data-layout-prop')) {
      if (t.tagName === 'SELECT' || t.type === 'checkbox') return;
      var lProp = t.getAttribute('data-layout-prop');
      state.bundle.layout[lProp] = t.value;
      markDirty();
      scheduleRender(false);
      return;
    }

    if (t.hasAttribute('data-ad-field') && state.adForm) {
      state.adForm[t.getAttribute('data-ad-field')] = t.value;
    }
  });

  els.sidebarBody.addEventListener('change', function (e) {
    var t = e.target;
    if (t.hasAttribute('data-item-prop')) {
      var prop = t.getAttribute('data-item-prop');
      var pid = Number(t.getAttribute('data-post-id'));
      var item = state.bundle.layout.items.find(function (it) { return Number(it.postId) === pid; });
      if (!item) return;
      item[prop] = (t.type === 'checkbox') ? t.checked : (prop === 'columns' ? Number(t.value) : t.value);
      markDirty();
      if (t.type === 'checkbox' || t.tagName === 'SELECT') renderSidebar();
      scheduleRender(true);
      return;
    }

    if (t.hasAttribute('data-layout-prop')) {
      var lProp = t.getAttribute('data-layout-prop');
      state.bundle.layout[lProp] = (t.type === 'checkbox')
        ? t.checked
        : (lProp === 'coverStoryId' ? Number(t.value) : t.value);
      markDirty();
      if (t.tagName === 'SELECT' || t.type === 'checkbox') renderSidebar();
      scheduleRender(true);
      return;
    }

    if (t.hasAttribute('data-ps-prop')) {
      var psProp = t.getAttribute('data-ps-prop');
      state.bundle.layout.printSettings[psProp] = (t.type === 'checkbox')
        ? t.checked
        : (psProp === 'baseFontSizePt' ? Number(t.value) : t.value);
      markDirty();
      scheduleRender(true);
      return;
    }

    if (t.hasAttribute('data-cover-teaser')) {
      var tid = Number(t.getAttribute('data-cover-teaser'));
      var list = (state.bundle.layout.coverTeasers || []).map(Number);
      if (t.checked) {
        if (!list.includes(tid)) {
          if (list.length >= 4) {
            t.checked = false;
            alert('Up to 4 cover teaser stories can be shown in the bottom strip.');
            return;
          }
          list.push(tid);
        }
      } else {
        list = list.filter(function (id) { return id !== tid; });
      }
      state.bundle.layout.coverTeasers = list;
      markDirty();
      scheduleRender(true);
      return;
    }

    if (t.hasAttribute('data-ad-field') && state.adForm) {
      state.adForm[t.getAttribute('data-ad-field')] = t.value;
      return;
    }

    if (t.hasAttribute('data-ad-issue-include')) {
      var adId = t.getAttribute('data-ad-issue-include');
      var exList = (state.bundle.layout.excludedAdIds || []).map(String);
      if (t.checked) {
        exList = exList.filter(function (id) { return id !== adId; });
      } else if (!exList.includes(adId)) {
        exList.push(adId);
      }
      state.bundle.layout.excludedAdIds = exList;
      markDirty();
      scheduleRender(true);
    }
  });

  // Drag & Drop reordering
  els.sidebarBody.addEventListener('dragstart', function (e) {
    var card = e.target.closest('.hl-ps-item-card');
    if (!card) return;
    state.dragPostId = Number(card.getAttribute('data-card-post-id'));
    card.classList.add('is-dragging');
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  });

  els.sidebarBody.addEventListener('dragend', function (e) {
    var card = e.target.closest('.hl-ps-item-card');
    if (card) card.classList.remove('is-dragging');
    state.dragPostId = null;
  });

  els.sidebarBody.addEventListener('dragover', function (e) {
    var card = e.target.closest('.hl-ps-item-card');
    if (card && state.dragPostId) {
      e.preventDefault();
    }
  });

  els.sidebarBody.addEventListener('drop', function (e) {
    var card = e.target.closest('.hl-ps-item-card');
    if (!card || !state.dragPostId) return;
    e.preventDefault();
    var targetId = Number(card.getAttribute('data-card-post-id'));
    if (targetId === state.dragPostId) return;

    var items = state.bundle.layout.items;
    var fromIdx = items.findIndex(function (i) { return Number(i.postId) === state.dragPostId; });
    var toIdx = items.findIndex(function (i) { return Number(i.postId) === targetId; });
    if (fromIdx === -1 || toIdx === -1) return;

    var moved = items.splice(fromIdx, 1)[0];
    items.splice(toIdx, 0, moved);
    state.dragPostId = null;
    markDirty();
    renderSidebar();
    scheduleRender(true);
  });

  // Ctrl/Cmd + S shortcut
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveLayout();
    }
  });

  // Boot
  populateIssueSelect();
  renderSidebar();
  scheduleRender(true);
})(jQuery);
