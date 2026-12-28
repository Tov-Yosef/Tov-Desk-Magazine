(function (global) {
  'use strict';

  var INCH_PX = 96;
  var COL_GAP_PX = 0.22 * INCH_PX; // matches print-magazine.css .mag-cols-grid gap
  var MIN_SHARED_PAGE_REMAINING_PX = 3.15 * INCH_PX;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function createEl(tag, className, html) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (html !== undefined) el.innerHTML = html;
    return el;
  }

  function collectImageUrls(bundle) {
    var urls = new Set();
    var layout = bundle.layout || {};
    if (layout.coverImage) urls.add(layout.coverImage);
    if (layout.backCoverImage) urls.add(layout.backCoverImage);

    (bundle.articles || []).forEach(function (a) {
      if (a.lead_image) urls.add(a.lead_image);
      if (a.html) {
        var tmp = document.createElement('div');
        tmp.innerHTML = a.html;
        tmp.querySelectorAll('img').forEach(function (img) {
          var src = img.getAttribute('src');
          if (src) urls.add(src);
        });
      }
    });
    (bundle.advertisers || []).forEach(function (ad) {
      if (ad && ad.imageUrl) urls.add(ad.imageUrl);
    });
    (bundle.staff || []).forEach(function (st) {
      if (st && st.avatar) urls.add(st.avatar);
    });
    if (bundle.brandAssets) {
      if (bundle.brandAssets.floridaBadgeUrl) urls.add(bundle.brandAssets.floridaBadgeUrl);
      if (bundle.brandAssets.publicationsSealUrl) urls.add(bundle.brandAssets.publicationsSealUrl);
    }
    return Array.from(urls);
  }

  var preloadedUrlCache = new Set();

  function preloadImages(urls) {
    return Promise.all(
      urls.map(function (url) {
        return new Promise(function (resolve) {
          if (!url || preloadedUrlCache.has(url)) return resolve();
          var img = new Image();
          var done = false;
          var finish = function () {
            if (done) return;
            done = true;
            preloadedUrlCache.add(url);
            resolve();
          };
          var timer = setTimeout(finish, 3000);
          img.onload = function () {
            clearTimeout(timer);
            finish();
          };
          img.onerror = function () {
            clearTimeout(timer);
            finish();
          };
          img.src = url;
        });
      })
    );
  }

  /**
   * Flatten Gutenberg/HTML article body into print-ready block elements.
   */
  function normalizeArticleBlocks(article, itemCfg, layout) {
    var container = document.createElement('div');
    container.innerHTML = article.html || '';

    // Remove unsafe or non-print interactive tags
    container.querySelectorAll('script, style, iframe, object, embed, form, button, video, audio').forEach(function (el) {
      el.remove();
    });

    var blocks = [];

    function pushElement(el) {
      var tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (!tag) return;

      // Unwrap generic container wrappers (div, section, wp-block-group, wp-block-columns, etc.)
      if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'main') {
        if (el.children.length === 0) {
          if (el.textContent.trim()) {
            var dp = document.createElement('p');
            dp.innerHTML = el.innerHTML;
            blocks.push(dp);
          }
          return;
        }
        Array.from(el.children).forEach(pushElement);
        return;
      }

      if (tag === 'img') {
        var fig = document.createElement('figure');
        var clonedImg = el.cloneNode(true);
        clonedImg.removeAttribute('width');
        clonedImg.removeAttribute('height');
        clonedImg.removeAttribute('srcset');
        clonedImg.removeAttribute('sizes');
        fig.appendChild(clonedImg);
        blocks.push(fig);
        return;
      }

      if (tag === 'figure') {
        var clonedFig = el.cloneNode(true);
        clonedFig.querySelectorAll('img').forEach(function (im) {
          im.removeAttribute('width');
          im.removeAttribute('height');
          im.removeAttribute('srcset');
          im.removeAttribute('sizes');
        });
        if (clonedFig.querySelector('img') || clonedFig.textContent.trim()) {
          blocks.push(clonedFig);
        }
        return;
      }

      if (tag === 'p') {
        // If paragraph only contains an <img>, promote to figure
        var imgs = el.querySelectorAll('img');
        if (imgs.length > 0 && el.textContent.trim() === '') {
          imgs.forEach(function (im) {
            pushElement(im);
          });
          return;
        }
        if (el.textContent.trim() === '') return;
        blocks.push(el.cloneNode(true));
        return;
      }

      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
        if (!el.textContent.trim()) return;
        var h = document.createElement(tag === 'h1' ? 'h2' : tag);
        h.innerHTML = el.innerHTML;
        blocks.push(h);
        return;
      }

      if (tag === 'blockquote' || tag === 'ul' || tag === 'ol' || tag === 'hr' || tag === 'table' || tag === 'pre') {
        if (tag !== 'hr' && !el.textContent.trim() && !el.querySelector('img')) return;
        blocks.push(el.cloneNode(true));
        return;
      }

      if (el.textContent.trim()) {
        var p = document.createElement('p');
        p.innerHTML = el.innerHTML;
        blocks.push(p);
      }
    }

    Array.from(container.children).forEach(pushElement);

    if (blocks.length === 0 && article.subtitle) {
      var fallbackP = document.createElement('p');
      fallbackP.textContent = article.subtitle;
      blocks.push(fallbackP);
    }

    // Inject manual pull quote if provided
    var pq = (itemCfg.pullQuote || '').trim();
    if (pq) {
      var pqEl = createEl('blockquote', 'mag-pullquote', '<p>“' + escapeHtml(pq.replace(/^[“"]|[”"]$/g, '')) + '”</p>');
      var insertIdx = Math.min(blocks.length, Math.max(1, Math.floor(blocks.length * 0.38)));
      blocks.splice(insertIdx, 0, pqEl);
    }

    // Apply drop cap to the first paragraph if enabled
    var useDropCaps = !layout.printSettings || layout.printSettings.dropCaps !== false;
    if (useDropCaps) {
      for (var i = 0; i < blocks.length; i++) {
        if (blocks[i].tagName.toLowerCase() === 'p') {
          var firstText = blocks[i].textContent.trim();
          if (/^[A-Za-z0-9“"']/.test(firstText)) {
            blocks[i].classList.add('mag-dropcap');
          }
          break;
        }
      }
    }

    // Append end mark to last text paragraph/heading/list if possible
    for (var j = blocks.length - 1; j >= 0; j--) {
      var t = blocks[j].tagName.toLowerCase();
      if (t === 'p') {
        var endMark = createEl('span', 'mag-endmark', '&#9632;');
        blocks[j].appendChild(endMark);
        break;
      }
    }

    // Append Author Bio Box at the end if enabled
    if (itemCfg.showAuthorBio !== false && (article.author_bio || article.author_name)) {
      var bioHtml = '<strong>' + escapeHtml(article.author_name) +
        (article.author_role ? ' · ' + escapeHtml(article.author_role) : '') + '</strong>' +
        escapeHtml(article.author_bio || ('Contributor for Your Magazine.'));
      blocks.push(createEl('div', 'mag-author-box', bioHtml));
    }

    return blocks;
  }

  /**
   * Tokenize an inline HTML element into word chunks while preserving open/close inline tags
   * so splitting a <p> across columns/pages never produces broken HTML.
   */
  function tokenizeInlineElement(pEl) {
    var tokens = [];
    var ALLOWED_INLINE = {
      STRONG: true, B: true, EM: true, I: true, A: true, SPAN: true, CODE: true, U: true, S: true, SUP: true, SUB: true
    };

    function walk(node, tagStack) {
      if (node.nodeType === 3) {
        var text = node.nodeValue || '';
        // Split keeping whitespace attached to preceding word
        var parts = text.match(/\S+\s*/g);
        if (!parts) return;
        parts.forEach(function (part) {
          tokens.push({
            text: part,
            tags: tagStack.slice()
          });
        });
      } else if (node.nodeType === 1) {
        var upper = node.tagName.toUpperCase();
        if (upper === 'BR') {
          tokens.push({ text: ' ', tags: tagStack.slice(), isBr: true });
          return;
        }
        if (node.classList && node.classList.contains('mag-endmark')) {
          tokens.push({ html: node.outerHTML, tags: [], isRaw: true });
          return;
        }
        var nextStack = tagStack;
        if (ALLOWED_INLINE[upper]) {
          var attrs = '';
          if (upper === 'A' && node.getAttribute('href')) {
            attrs = ' href="' + escapeHtml(node.getAttribute('href')) + '"';
          }
          nextStack = tagStack.concat([{ tag: upper.toLowerCase(), open: '<' + upper.toLowerCase() + attrs + '>', close: '</' + upper.toLowerCase() + '>' }]);
        }
        Array.from(node.childNodes).forEach(function (child) {
          walk(child, nextStack);
        });
      }
    }

    Array.from(pEl.childNodes).forEach(function (child) {
      walk(child, []);
    });

    return tokens;
  }

  function renderTokensToHtml(tokens) {
    var html = '';
    var openTags = [];

    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (tok.isRaw) {
        // Close currently open tags first if needed
        while (openTags.length > 0) {
          html += openTags.pop().close;
        }
        html += tok.html;
        continue;
      }

      var target = tok.tags || [];
      // Find common prefix
      var common = 0;
      while (common < openTags.length && common < target.length && openTags[common].open === target[common].open) {
        common++;
      }
      while (openTags.length > common) {
        html += openTags.pop().close;
      }
      while (openTags.length < target.length) {
        var t = target[openTags.length];
        html += t.open;
        openTags.push(t);
      }

      html += tok.isBr ? '<br />' : escapeHtml(tok.text);
    }

    while (openTags.length > 0) {
      html += openTags.pop().close;
    }

    return html;
  }

  /**
   * Split a <p> element using binary search against measureCol so the first chunk
   * fits within `maxHeight` and leaves the remainder in `tailEl`.
   */
  function splitParagraphToFit(pEl, measureCol, existingNodes, maxHeight) {
    var tokens = tokenizeInlineElement(pEl);
    if (tokens.length < 8) {
      return null;
    }

    var wasDropCap = pEl.classList.contains('mag-dropcap');

    function testCount(count) {
      measureCol.innerHTML = '';
      existingNodes.forEach(function (n) {
        measureCol.appendChild(n.cloneNode(true));
      });
      var head = document.createElement('p');
      head.className = pEl.className;
      head.classList.add('mag-p-split-head');
      head.innerHTML = renderTokensToHtml(tokens.slice(0, count));
      measureCol.appendChild(head);
      return measureCol.scrollHeight <= maxHeight;
    }

    // Must fit at least ~5 words cleanly
    if (!testCount(5)) {
      return null;
    }

    var lo = 5;
    var hi = tokens.length - 3;
    var best = -1;

    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (testCount(mid)) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (best < 5 || best >= tokens.length - 2) {
      return null;
    }

    var headEl = document.createElement('p');
    headEl.className = pEl.className;
    headEl.classList.add('mag-p-split-head');
    headEl.innerHTML = renderTokensToHtml(tokens.slice(0, best)).trimEnd();

    var tailEl = document.createElement('p');
    tailEl.className = pEl.className;
    tailEl.classList.remove('mag-dropcap');
    tailEl.classList.remove('mag-p-split-head');
    tailEl.classList.add('mag-p-split-tail');
    tailEl.innerHTML = renderTokensToHtml(tokens.slice(best)).trimStart();

    if (wasDropCap) {
      headEl.classList.add('mag-dropcap');
    }

    return { headEl: headEl, tailEl: tailEl };
  }

  function buildOpenerElement(article, itemCfg) {
    var tpl = itemCfg.template || 'standard';
    var opener = createEl('div', 'mag-opener mag-tpl-' + tpl);

    var barHtml = '<div class="mag-opener-bar">' +
      '<h2 class="mag-headline">' + escapeHtml(article.title || 'Untitled Story') + '</h2>' +
      (article.subtitle ? '<p class="mag-dek">' + escapeHtml(article.subtitle) + '</p>' : '') +
    '</div>';
    opener.insertAdjacentHTML('beforeend', barHtml);

    var bylineLeft = 'By ' + escapeHtml(article.author_name || 'Staff Reporter');
    var bylineRight = article.reading_time ? (article.reading_time + ' min read') : '';
    opener.appendChild(createEl('div', 'mag-byline-bar',
      '<span><strong>' + bylineLeft + '</strong></span><span>' + escapeHtml(bylineRight) + '</span>'
    ));

    if (itemCfg.showLeadImage !== false && article.lead_image) {
      var fig = createEl('figure', 'mag-hero-figure');
      var img = document.createElement('img');
      img.src = article.lead_image;
      img.alt = article.title || '';
      fig.appendChild(img);
      if (article.lead_image_caption) {
        fig.appendChild(createEl('figcaption', 'mag-hero-caption', escapeHtml(article.lead_image_caption)));
      }
      opener.appendChild(fig);
    }

    return opener;
  }

  function createCropMarksSvg() {
    // 8.75in x 11.25in viewBox in inches (0.125in bleed margin on all 4 sides)
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'mag-crop-marks');
    svg.setAttribute('viewBox', '0 0 8.75 11.25');
    svg.setAttribute('preserveAspectRatio', 'none');

    var marks = [
      // Top-left (trim x=0.125, y=0.125)
      [0, 0.125, 0.095, 0.125],
      [0.125, 0, 0.125, 0.095],
      // Top-right (trim x=8.625, y=0.125)
      [8.655, 0.125, 8.75, 0.125],
      [8.625, 0, 8.625, 0.095],
      // Bottom-left (trim x=0.125, y=11.125)
      [0, 11.125, 0.095, 11.125],
      [0.125, 11.155, 0.125, 11.25],
      // Bottom-right (trim x=8.625, y=11.125)
      [8.655, 11.125, 8.75, 11.125],
      [8.625, 11.155, 8.625, 11.25]
    ];

    marks.forEach(function (m) {
      var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(m[0]));
      line.setAttribute('y1', String(m[1]));
      line.setAttribute('x2', String(m[2]));
      line.setAttribute('y2', String(m[3]));
      line.setAttribute('stroke', '#111827');
      line.setAttribute('stroke-width', '0.0045');
      svg.appendChild(line);
    });

    return svg;
  }

  function wrapInSheet(innerEl, pageNumber, totalPages, isBleed, isCoverOrBack) {
    var parity = (pageNumber % 2 === 0) ? 'mag-even' : 'mag-odd';
    var sheet = createEl('section', 'mag-sheet ' + parity + (isBleed ? ' is-bleed' : ''));
    sheet.setAttribute('data-page', String(pageNumber));

    if (isBleed) {
      sheet.appendChild(createCropMarksSvg());
    }

    var trim = createEl('div', 'mag-trim');
    if (!isCoverOrBack) {
      trim.appendChild(createEl('div', 'mag-safe-guide'));
    }
    trim.appendChild(innerEl);
    sheet.appendChild(trim);
    return sheet;
  }

  function buildCoverSheet(layout, articleMap, articlePageMap, isBleed, brandAssets) {
    var coverStory = articleMap[Number(layout.coverStoryId)] || Object.values(articleMap)[0] || null;
    var coverStyle = layout.coverStyle || 'classic';

    var coverHeadline = (layout.coverHeadline || '').trim() || (coverStory ? coverStory.title : 'Stories From the Magazine');
    var coverSubhead = (layout.coverSubhead || '').trim() || (coverStory ? coverStory.subtitle : '');
    var coverImage = (layout.coverImage || '').trim() || (coverStory ? coverStory.lead_image : '');
    var coverPageNum = coverStory && articlePageMap[coverStory.id] ? articlePageMap[coverStory.id].startPage : 3;
    var badgeUrl = brandAssets && brandAssets.floridaBadgeUrl ? brandAssets.floridaBadgeUrl : '';

    var teasers = (layout.coverTeasers || [])
      .map(function (id) { return articleMap[Number(id)]; })
      .filter(Boolean)
      .slice(0, 4);

    // ---- Legacy v1 Cover Templates: 'editorial' & 'fullbleed' ----
    if (coverStyle === 'editorial' || coverStyle === 'fullbleed') {
      var legacyMasthead =
        '<div class="mag-cover-masthead">' +
          '<div class="mag-cover-kicker-bar">' +
            '<span>' + escapeHtml(layout.volumeLabel || 'Vol. 1') + '</span>' +
            '<span class="mag-issue-pill">' + escapeHtml(layout.issueTitle || layout.issueCode || 'Print Edition') + '</span>' +
            '<span>' + escapeHtml(layout.priceLabel || 'Monthly Print Edition') + '</span>' +
          '</div>' +
          '<h1 class="mag-cover-wordmark">YOUR MAGAZINE</h1>' +
          '<div class="mag-cover-tagline">' + escapeHtml(layout.coverTagline || 'Independent Journalism for Our Communities') + '</div>' +
        '</div>';

      var legacyTeasers = '';
      if (teasers.length > 0) {
        legacyTeasers = '<div class="mag-cover-teasers">' + teasers.slice(0, 3).map(function (t) {
          var pg = articlePageMap[t.id] ? articlePageMap[t.id].startPage : '';
          return '<div class="mag-cover-teaser">' +
            '<div class="mag-cover-teaser-cat">' + escapeHtml(t.category ? t.category.name : 'Story') + (pg ? ' · p. ' + pg : '') + '</div>' +
            '<h3 class="mag-cover-teaser-title">' + escapeHtml(t.title) + '</h3>' +
          '</div>';
        }).join('') + '</div>';
      }

      var legacyBottom =
        '<div class="mag-cover-bottom">' +
          '<span>Issue ' + escapeHtml(layout.issueCode || '') + ' · example.com</span>' +
          '<span>Published in Print · Your Printer</span>' +
        '</div>';

      var legacyCover = createEl('div', 'mag-cover mag-cover-' + coverStyle);

      if (coverStyle === 'fullbleed') {
        if (coverImage) {
          var bgImg = createEl('img', 'mag-bleed-photo');
          bgImg.src = coverImage;
          bgImg.alt = coverHeadline;
          legacyCover.appendChild(bgImg);
        } else {
          var fbBg = createEl('div', 'mag-bleed-bg');
          fbBg.style.background = 'linear-gradient(145deg, #1b365d 0%, #0b1523 65%, #8b0000 100%)';
          legacyCover.appendChild(fbBg);
        }
        legacyCover.appendChild(createEl('div', 'mag-cover-scrim'));
        legacyCover.insertAdjacentHTML('beforeend', legacyMasthead);

        var fbFooter = createEl('div', 'mag-cover-fb-footer');
        fbFooter.innerHTML =
          '<div class="mag-cover-story-box" style="margin-bottom: 12pt;">' +
            '<div class="mag-cover-story-kicker">' +
              '<span>' + escapeHtml((coverStory && coverStory.category && coverStory.category.name) || 'Cover Feature') + '</span>' +
              '<span class="mag-cover-page-ref">PAGE ' + coverPageNum + '</span>' +
            '</div>' +
            '<h2 class="mag-cover-headline">' + escapeHtml(coverHeadline) + '</h2>' +
            (coverSubhead ? '<p class="mag-cover-subhead">' + escapeHtml(coverSubhead) + '</p>' : '') +
          '</div>' +
          legacyTeasers +
          legacyBottom;
        legacyCover.appendChild(fbFooter);
      } else {
        var bleedBgLegacy = createEl('div', 'mag-bleed-bg');
        bleedBgLegacy.style.background = '#fcfbf7';
        legacyCover.appendChild(bleedBgLegacy);

        var legacyPhoto = coverImage
          ? '<img src="' + escapeHtml(coverImage) + '" alt="' + escapeHtml(coverHeadline) + '" />'
          : '<div class="mag-cover-photo-fallback">Your Magazine<br />' + escapeHtml(layout.issueTitle || layout.issueCode || '') + '</div>';

        legacyCover.insertAdjacentHTML('beforeend',
          legacyMasthead +
          '<div class="mag-cover-hero-wrap">' +
            '<div class="mag-cover-photo-frame">' + legacyPhoto + '</div>' +
            '<div class="mag-cover-story-box">' +
              '<div class="mag-cover-story-kicker">' +
                '<span>' + escapeHtml((coverStory && coverStory.category && coverStory.category.name) || 'Cover Story') + '</span>' +
                '<span class="mag-cover-page-ref">PAGE ' + coverPageNum + '</span>' +
              '</div>' +
              '<h2 class="mag-cover-headline">' + escapeHtml(coverHeadline) + '</h2>' +
              (coverSubhead ? '<p class="mag-cover-subhead">' + escapeHtml(coverSubhead) + '</p>' : '') +
            '</div>' +
          '</div>' +
          '<div>' + legacyTeasers + legacyBottom + '</div>'
        );
      }

      return wrapInSheet(legacyCover, 1, 1, isBleed, true);
    }

    // ---- Authentic Local Print Cover Templates: 'classic' | 'feature' | 'eddm' ----
    var topBannerHtml =
      '<div class="mag-Local-top-banner">' +
        '<div class="mag-Local-top-stripe"></div>' +
        '<div class="mag-Local-top-tab">' +
          '<div class="mag-Local-top-gold">' + escapeHtml(layout.priceLabel || 'Complimentary copy - Take one!') + '</div>' +
          '<div class="mag-Local-top-issue">' + escapeHtml(layout.volumeLabel || layout.issueTitle || layout.issueCode || '') + '</div>' +
        '</div>' +
      '</div>';

    var mastheadHtml = '';
    if (coverStyle === 'eddm') {
      var eddmRet = String(layout.eddmReturnAddress || 'YOUR PUBLICATION\n123 Main Street, Anytown, USA 00000').trim();
      var eddmLines = eddmRet.split(/\r?\n/);
      var eddmStrong = /^Local\s+publications$/i.test(eddmLines[0] || '') ? eddmLines.shift() : 'Local PUBLICATIONS';
      mastheadHtml =
        '<div class="mag-eddm-masthead">' +
          '<div>' +
            '<div class="mag-eddm-box">' +
              '<div class="mag-eddm-return"><strong>' + escapeHtml(eddmStrong) + '</strong>' +
                escapeHtml(eddmLines.join('\n')).replace(/\n/g, '<br />') +
              '</div>' +
              '<div class="mag-eddm-permit">' + escapeHtml(layout.eddmPermitBox || "PRSRT STD\nU.S. POSTAGE PAID\nVictorville, CA\nPERMIT #187") + '</div>' +
              '<div class="mag-eddm-customer">*************ECRWSSEDDM*****<br /><br />POSTAL CUSTOMER</div>' +
            '</div>' +
            '<div class="mag-eddm-title-line">YOUR MAGAZINE</div>' +
          '</div>' +
          (badgeUrl ? '<img class="mag-Local-badge" src="' + escapeHtml(badgeUrl) + '" alt="Your Magazine Local" />' : '') +
        '</div>';
    } else {
      mastheadHtml =
        '<div class="mag-Local-masthead">' +
          '<div class="mag-Local-wordmark-wrap">' +
            '<h1 class="mag-Local-big">Local</h1>' +
            '<div class="mag-Local-subword">MONTHLY</div>' +
          '</div>' +
          (badgeUrl ? '<img class="mag-Local-badge" src="' + escapeHtml(badgeUrl) + '" alt="Your Magazine Local" />' : '') +
        '</div>';
    }

    var dividerHtml = '<div class="mag-Local-divider"></div>';

    var heroHtml = '';
    if (coverStyle === 'feature') {
      heroHtml =
        '<div class="mag-Local-hero-area">' +
          '<div class="mag-Local-feature-panel">' +
            (coverImage ? '<img class="mag-Local-feature-bg" src="' + escapeHtml(coverImage) + '" alt="' + escapeHtml(coverHeadline) + '" />' : '') +
            '<div class="mag-Local-feature-scrim"></div>' +
            '<div class="mag-Local-feature-copy">' +
              '<div class="mag-Local-feature-kicker">' + escapeHtml((coverStory && coverStory.category && coverStory.category.name) || 'Featured Story') + '</div>' +
              '<h2 class="mag-Local-feature-headline">' + escapeHtml(coverHeadline) + '</h2>' +
              '<div class="mag-Local-feature-rule"></div>' +
              (coverSubhead ? '<p class="mag-Local-feature-subhead">' + escapeHtml(coverSubhead) + '</p>' : '') +
              '<span class="mag-Local-feature-pg">STORY INSIDE · PAGE ' + coverPageNum + '</span>' +
            '</div>' +
          '</div>' +
        '</div>';
    } else {
      var photoHtml = coverImage
        ? '<img src="' + escapeHtml(coverImage) + '" alt="' + escapeHtml(coverHeadline) + '" />'
        : '<div class="mag-cover-photo-fallback">Your Magazine<br />' + escapeHtml(layout.issueTitle || layout.issueCode || '') + '</div>';
      heroHtml =
        '<div class="mag-Local-hero-area">' +
          '<div class="mag-Local-classic-frame">' + photoHtml + '</div>' +
          '<div class="mag-Local-classic-title-box">' +
            '<h2 class="mag-Local-classic-headline">' + escapeHtml(coverHeadline) + '</h2>' +
            (coverSubhead ? '<p class="mag-Local-classic-subhead">' + escapeHtml(coverSubhead) + '</p>' : '') +
          '</div>' +
        '</div>';
    }

    var teasersHtml = '';
    if (teasers.length > 0) {
      teasersHtml =
        '<div class="mag-Local-inside-bar">' + escapeHtml(layout.coverInsideLabel || 'INSIDE: OUR NEIGHBORS • OUR COMMUNITY • OUR STORIES') + '</div>' +
        '<div class="mag-Local-teaser-strip">' +
          teasers.map(function (t) {
            var pg = articlePageMap[t.id] ? articlePageMap[t.id].startPage : '';
            var imgEl = t.lead_image
              ? '<img class="mag-Local-teaser-img" src="' + escapeHtml(t.lead_image) + '" alt="' + escapeHtml(t.title) + '" />'
              : '<div class="mag-Local-teaser-fallback">' + escapeHtml(t.category ? t.category.name : 'Story') + '</div>';
            return '<div class="mag-Local-teaser-tile">' +
              imgEl +
              '<div class="mag-Local-teaser-cap">' + escapeHtml(t.title) + (pg ? ' · p.' + pg : '') + '</div>' +
            '</div>';
          }).join('') +
        '</div>';
    }

    var bottomHtml =
      '<div class="mag-Local-bottom-wrap">' +
        teasersHtml +
        '<div class="mag-Local-cover-credit">Stories inside · Cover feature on Page ' + coverPageNum + '</div>' +
        '<div class="mag-Local-footer-ribbon">' + escapeHtml(layout.coverTagline || 'Honor our veterans • Shop local • Celebrate the season') + '</div>' +
      '</div>';

    var coverEl = createEl('div', 'mag-cover mag-cover-Local');
    var bleedBg = createEl('div', 'mag-bleed-bg');
    bleedBg.style.background = '#ffffff';
    coverEl.appendChild(bleedBg);
    coverEl.insertAdjacentHTML('beforeend', topBannerHtml + mastheadHtml + dividerHtml + heroHtml + bottomHtml);

    return wrapInSheet(coverEl, 1, 1, isBleed, true);
  }

  function buildEditorStaffSheet(layout, staffList, brandAssets, pageNumber, totalPages, isBleed) {
    var shell = buildInteriorShell(
      pageNumber,
      layout.editorsNoteTitle || 'From the Editor',
      layout.issueTitle || layout.issueCode || '',
      layout
    );

    var noteParagraphs = String(layout.editorsNote || '')
      .split(/\n{2,}/)
      .map(function (p) { return p.trim(); })
      .filter(Boolean);

    var badgeUrl = brandAssets && brandAssets.floridaBadgeUrl ? brandAssets.floridaBadgeUrl : '';
    var sealUrl = brandAssets && brandAssets.publicationsSealUrl ? brandAssets.publicationsSealUrl : '';

    var staffGridHtml = '';
    if (layout.showStaffStrip !== false && Array.isArray(staffList) && staffList.length > 0) {
      var shown = staffList.slice(0, 6);
      staffGridHtml =
        '<section class="mag-staff-band">' +
          '<h3 class="mag-staff-heading">The People Behind the Pages</h3>' +
          '<div class="mag-staff-grid">' +
            shown.map(function (st) {
              return '<div class="mag-staff-card">' +
                '<img class="mag-staff-avatar" src="' + escapeHtml(st.avatar || '') + '" alt="' + escapeHtml(st.name || '') + '" />' +
                '<div class="mag-staff-name">' + escapeHtml(st.name || '') + '</div>' +
                '<div class="mag-staff-role">' + escapeHtml(st.role || '') + '</div>' +
              '</div>';
            }).join('') +
          '</div>' +
        '</section>';
    }

    shell.body.innerHTML =
      '<div class="mag-editor-page">' +
        '<div class="mag-editor-top-grid">' +
          '<div class="mag-editor-letter-col">' +
            '<h2 class="mag-editor-h1">' + escapeHtml(layout.editorsNoteHeadline || ((layout.issueTitle || 'Monthly') + ', Together')) + '</h2>' +
            (layout.editorsNoteHeadlineAccent ? '<div class="mag-editor-h1-accent">' + escapeHtml(layout.editorsNoteHeadlineAccent) + '</div>' : '') +
            (layout.editorsNoteAuthor ? '<div class="mag-editor-byline">' + escapeHtml(layout.editorsNoteAuthor) + '</div>' : '') +
            '<div class="mag-editor-prose">' +
              noteParagraphs.map(function (p) { return '<p>' + escapeHtml(p) + '</p>'; }).join('') +
            '</div>' +
            (layout.editorsNoteSignature ? '<div class="mag-editor-signature">' + escapeHtml(layout.editorsNoteSignature) + '</div>' : '') +
          '</div>' +
          '<aside class="mag-editor-rail">' +
            (badgeUrl ? '<img class="mag-editor-rail-badge" src="' + escapeHtml(badgeUrl) + '" alt="Your Magazine" />' : '') +
            (sealUrl ? '<div class="mag-editor-seal-row"><img class="mag-editor-seal" src="' + escapeHtml(sealUrl) + '" alt="Local Publications" /></div>' : '') +
            '<div class="mag-editor-directory">' + escapeHtml(layout.mastheadCredits || '') + '</div>' +
          '</aside>' +
        '</div>' +
        staffGridHtml +
      '</div>';

    return wrapInSheet(shell.inner, pageNumber, totalPages, isBleed, false);
  }

  function buildInteriorShell(pageNumber, headerLeft, headerRight, layout) {
    var ps = layout.printSettings || {};
    var inner = createEl('div', 'mag-page-inner');

    if (ps.showRunningHeaders !== false) {
      inner.appendChild(createEl('div', 'mag-running-header',
        '<span>' + escapeHtml(headerLeft) + '</span>' +
        '<span class="mag-rh-accent">' + escapeHtml(headerRight) + '</span>'
      ));
    }

    var body = createEl('div', 'mag-page-body');
    inner.appendChild(body);

    if (ps.showPageNumbers !== false) {
      inner.appendChild(createEl('div', 'mag-running-footer',
        '<span class="mag-footer-date">' + escapeHtml(layout.issueTitle || layout.issueCode || '') + '</span>' +
        '<span class="mag-footer-wordmark">Your Magazine</span>' +
        '<span class="mag-folio">' + pageNumber + '</span>'
      ));
    }

    return { inner: inner, body: body };
  }

  function buildTocItemHtml(entry, layout, pageText) {
    var a = entry.article;
    var isCover = Number(layout.coverStoryId) === Number(a.id);
    var kicker = (entry.cfg.kickerOverride || '').trim() || (a.category ? a.category.name : 'Story');
    return '<div class="mag-toc-item" data-toc-post-id="' + a.id + '">' +
      '<div class="mag-toc-item-top">' +
        '<span class="mag-toc-kicker">' + escapeHtml(kicker) + '</span>' +
        (isCover ? '<span class="mag-toc-cover-badge">Cover Story</span>' : '') +
      '</div>' +
      '<div class="mag-toc-row">' +
        '<span class="mag-toc-title">' + escapeHtml(a.title) + '</span>' +
        '<span class="mag-toc-dots"></span>' +
        '<span class="mag-toc-page">' + escapeHtml(pageText || '00') + '</span>' +
      '</div>' +
      (a.subtitle ? '<p class="mag-toc-dek">' + escapeHtml(a.subtitle) + '</p>' : '') +
      '<div class="mag-toc-byline">By ' + escapeHtml(a.author_name || 'Staff Reporter') + ' · ' + (a.reading_time || 3) + ' min read</div>' +
    '</div>';
  }

  function paginateTocPages(probeShell, pageBodyH, layout, includedEntries) {
    var queue = includedEntries.slice();
    var pages = [];

    // Page 2: Masthead + First TOC page
    probeShell.body.innerHTML =
      '<div class="mag-toc-layout">' +
        '<aside class="mag-masthead-col">' +
          '<div>' +
            '<div class="mag-masthead-brand">Your Magazine</div>' +
            '<div class="mag-masthead-sub">' + escapeHtml(layout.volumeLabel || '') + ' · ' + escapeHtml(layout.issueCode || '') + '</div>' +
            '<div class="mag-editors-note">' +
              '<h3>' + escapeHtml(layout.editorsNoteTitle || 'From the Publisher') + '</h3>' +
              '<p>' + escapeHtml(layout.editorsNote || '') + '</p>' +
            '</div>' +
          '</div>' +
          '<div class="mag-credits-box">' + escapeHtml(layout.mastheadCredits || '') + '</div>' +
        '</aside>' +
        '<section class="mag-toc-col">' +
          '<div class="mag-toc-header">' +
            '<h2>' + escapeHtml(layout.tocHeading || 'Inside This Issue') + '</h2>' +
            '<span>' + includedEntries.length + (includedEntries.length === 1 ? ' Story' : ' Stories') + '</span>' +
          '</div>' +
          '<div class="mag-toc-list"></div>' +
        '</section>' +
      '</div>';

    var listEl = probeShell.body.querySelector('.mag-toc-list');
    var firstPageEntries = [];
    while (queue.length > 0) {
      var candidate = queue[0];
      var itemEl = createEl('div', '', buildTocItemHtml(candidate, layout, '99')).firstChild;
      listEl.appendChild(itemEl);
      if (probeShell.body.scrollHeight <= pageBodyH || firstPageEntries.length === 0) {
        firstPageEntries.push(queue.shift());
      } else {
        listEl.removeChild(itemEl);
        break;
      }
    }
    pages.push({ isFirst: true, entries: firstPageEntries });

    // Overflow TOC pages in clean 2-column grid
    var guard = 0;
    while (queue.length > 0 && guard < 10) {
      guard++;
      probeShell.body.innerHTML =
        '<div class="mag-toc-cont-wrap">' +
          '<div class="mag-toc-header">' +
            '<h2>' + escapeHtml((layout.tocHeading || 'Inside This Issue') + ' (Continued)') + '</h2>' +
            '<span>' + includedEntries.length + ' Stories</span>' +
          '</div>' +
          '<div class="mag-toc-cont-grid"></div>' +
        '</div>';
      var gridEl = probeShell.body.querySelector('.mag-toc-cont-grid');
      var contEntries = [];
      while (queue.length > 0) {
        var cand2 = queue[0];
        var itemEl2 = createEl('div', '', buildTocItemHtml(cand2, layout, '99')).firstChild;
        gridEl.appendChild(itemEl2);
        if (probeShell.body.scrollHeight <= pageBodyH || contEntries.length === 0) {
          contEntries.push(queue.shift());
        } else {
          gridEl.removeChild(itemEl2);
          break;
        }
      }
      pages.push({ isFirst: false, entries: contEntries });
    }

    probeShell.body.innerHTML = '';
    return pages;
  }

  function buildTocSheet(layout, tocPageDesc, totalStoryCount, articlePageMap, pageNumber, totalPages, isBleed) {
    var shell = buildInteriorShell(
      pageNumber,
      'Your Magazine · ' + (layout.issueTitle || layout.issueCode || ''),
      tocPageDesc.isFirst ? 'Contents & Masthead' : 'Contents (Continued)',
      layout
    );

    var itemsHtml = tocPageDesc.entries.map(function (entry) {
      var pg = articlePageMap[entry.article.id] ? articlePageMap[entry.article.id].startPage : '—';
      return buildTocItemHtml(entry, layout, String(pg));
    }).join('');

    if (tocPageDesc.isFirst) {
      shell.body.innerHTML =
        '<div class="mag-toc-layout">' +
          '<aside class="mag-masthead-col">' +
            '<div>' +
              '<div class="mag-masthead-brand">Your Magazine</div>' +
              '<div class="mag-masthead-sub">' + escapeHtml(layout.volumeLabel || '') + ' · ' + escapeHtml(layout.issueCode || '') + '</div>' +
              '<div class="mag-editors-note">' +
                '<h3>' + escapeHtml(layout.editorsNoteTitle || 'From the Publisher') + '</h3>' +
                '<p>' + escapeHtml(layout.editorsNote || '') + '</p>' +
              '</div>' +
            '</div>' +
            '<div class="mag-credits-box">' + escapeHtml(layout.mastheadCredits || '') + '</div>' +
          '</aside>' +
          '<section class="mag-toc-col">' +
            '<div class="mag-toc-header">' +
              '<h2>' + escapeHtml(layout.tocHeading || 'Inside This Issue') + '</h2>' +
              '<span>' + totalStoryCount + (totalStoryCount === 1 ? ' Story' : ' Stories') + '</span>' +
            '</div>' +
            '<div class="mag-toc-list">' + itemsHtml + '</div>' +
          '</section>' +
        '</div>';
    } else {
      shell.body.innerHTML =
        '<div class="mag-toc-cont-wrap">' +
          '<div class="mag-toc-header">' +
            '<h2>' + escapeHtml((layout.tocHeading || 'Inside This Issue') + ' (Continued)') + '</h2>' +
            '<span>' + totalStoryCount + (totalStoryCount === 1 ? ' Story' : ' Stories') + '</span>' +
          '</div>' +
          '<div class="mag-toc-cont-grid">' + itemsHtml + '</div>' +
        '</div>';
    }

    return wrapInSheet(shell.inner, pageNumber, totalPages, isBleed, false);
  }

  function buildPadSheet(layout, pageNumber, totalPages, isBleed) {
    var shell = buildInteriorShell(
      pageNumber,
      'Your Magazine · ' + (layout.issueTitle || layout.issueCode || ''),
      'Reader Notes',
      layout
    );

    var linesHtml = '';
    for (var i = 0; i < 16; i++) {
      linesHtml += '<div class="mag-pad-line"></div>';
    }

    shell.body.innerHTML =
      '<div class="mag-pad-page">' +
        '<div class="mag-pad-head">' +
          '<span>Community &amp; Reader Notes</span>' +
          '<h2>Notes, Dates &amp; Local Contacts</h2>' +
        '</div>' +
        '<div class="mag-pad-lines">' + linesHtml + '</div>' +
        '<div class="mag-pad-foot">' +
          '<span>Issue ' + escapeHtml(layout.issueCode || '') + '</span>' +
          '<span>Read online at example.com</span>' +
        '</div>' +
      '</div>';

    return wrapInSheet(shell.inner, pageNumber, totalPages, isBleed, false);
  }

  function buildAdBoxElement(ad, sizeOverride) {
    var size = sizeOverride || ad.adSize || 'quarter';
    var hasText = Boolean((ad.headline || '').trim() || (ad.bodyText || '').trim() || (ad.ctaLine || '').trim());
    var isPureArtwork = Boolean(ad.imageUrl) && !hasText;

    var box = createEl('div', 'mag-ad-box size-' + size + (isPureArtwork ? ' has-artwork' : ''));
    if (isPureArtwork) {
      var art = document.createElement('img');
      art.className = 'mag-ad-artwork';
      art.src = ad.imageUrl;
      art.alt = ad.customerName || 'Sponsor Advertisement';
      box.appendChild(art);
      return box;
    }

    var composed = createEl('div', 'mag-ad-composed');
    if (ad.imageUrl) {
      var thumb = document.createElement('img');
      thumb.className = 'mag-ad-composed-thumb';
      thumb.src = ad.imageUrl;
      thumb.alt = ad.customerName || '';
      composed.appendChild(thumb);
    }

    var body = createEl('div', 'mag-ad-composed-body');
    body.innerHTML =
      '<div class="mag-ad-sponsor-tag">Local Print Sponsor</div>' +
      '<h3 class="mag-ad-customer">' + escapeHtml((ad.headline || '').trim() || ad.customerName || 'Local Business') + '</h3>' +
      (ad.bodyText ? '<p class="mag-ad-copy">' + escapeHtml(ad.bodyText) + '</p>' : '');
    composed.appendChild(body);

    var ctaRight = (ad.headline && ad.customerName && ad.headline.trim() !== ad.customerName.trim())
      ? ad.customerName
      : 'Your Magazine Partner';
    if (ad.ctaLine || ctaRight) {
      composed.appendChild(createEl('div', 'mag-ad-cta',
        '<span>' + escapeHtml((ad.ctaLine || '').trim() || ad.contactInfo || '') + '</span>' +
        '<span>' + escapeHtml(ctaRight) + '</span>'
      ));
    }

    box.appendChild(composed);
    return box;
  }

  function packAdsIntoPages(adsList, headingTitle, kickerTitle) {
    var pages = [];
    var current = null;

    function openPage() {
      current = {
        type: 'adpage',
        headingTitle: headingTitle || 'Community Sponsors & Local Businesses',
        kickerTitle: kickerTitle || 'Paid Advertisements',
        ads: [],
        usedRows: 0,
        openQuarterRow: false
      };
      pages.push(current);
    }

    adsList.forEach(function (ad) {
      var size = ad.adSize || 'quarter';
      if (size === 'full') {
        openPage();
        current.ads.push(ad);
        current.usedRows = 4;
        current = null;
        return;
      }

      if (size === 'quarter') {
        if (current && current.openQuarterRow) {
          current.ads.push(ad);
          current.openQuarterRow = false;
          return;
        }
        if (!current || current.usedRows + 2 > 4) {
          openPage();
        }
        current.ads.push(ad);
        current.usedRows += 2;
        current.openQuarterRow = true;
        return;
      }

      var rowsNeeded = (size === 'half') ? 2 : 1; // banner = 1 row, half = 2 rows
      if (!current || current.usedRows + rowsNeeded > 4) {
        openPage();
      }
      current.ads.push(ad);
      current.usedRows += rowsNeeded;
      current.openQuarterRow = false;
    });

    return pages;
  }

  function buildAdSheet(layout, adPageDesc, pageNumber, totalPages, isBleed) {
    var shell = buildInteriorShell(
      pageNumber,
      'Your Magazine · ' + (layout.issueTitle || layout.issueCode || ''),
      adPageDesc.kickerTitle || 'Sponsors',
      layout
    );

    var isSingleFull = adPageDesc.ads.length === 1 && adPageDesc.ads[0].adSize === 'full';
    if (!isSingleFull) {
      shell.body.appendChild(createEl('div', 'mag-ad-page-header',
        '<h2>' + escapeHtml(adPageDesc.headingTitle || 'Community Sponsors & Local Businesses') + '</h2>' +
        '<span>' + escapeHtml(adPageDesc.kickerTitle || 'Paid Advertisements') + '</span>'
      ));
    } else {
      shell.body.appendChild(createEl('div', 'mag-ad-kicker-label', 'Paid Advertisement'));
    }

    var grid = createEl('div', 'mag-ad-grid');
    adPageDesc.ads.forEach(function (ad) {
      var size = ad.adSize || 'quarter';
      var slot = createEl('div', 'mag-ad-slot-' + size);
      slot.appendChild(buildAdBoxElement(ad, size));
      grid.appendChild(slot);
    });

    // If an ad page has half or less filled and isn't single full, add a clean house promo card
    if (!isSingleFull && adPageDesc.usedRows <= 2) {
      var houseSlot = createEl('div', 'mag-ad-slot-half');
      var house = createEl('div', 'mag-ad-house-box size-half');
      house.style.height = '4.18in';
      house.innerHTML =
        '<h3>Feature Your Business in Print</h3>' +
        '<p>Reach engaged local readers across the tovdesk_mag every month in print and online. Contact <strong>editor@example.com</strong> to reserve space in our next edition.</p>';
      houseSlot.appendChild(house);
      grid.appendChild(houseSlot);
    }

    shell.body.appendChild(grid);
    return wrapInSheet(shell.inner, pageNumber, totalPages, isBleed, false);
  }

  function buildBackCoverSheet(layout, pageNumber, totalPages, isBleed, backCoverAd) {
    if (backCoverAd) {
      var hasPosterText = Boolean((backCoverAd.headline || '').trim() || (backCoverAd.bodyText || '').trim() || (backCoverAd.ctaLine || '').trim());
      var isFullPoster = Boolean(backCoverAd.imageUrl) && !hasPosterText;

      var sponsored = createEl('div', 'mag-back-sponsored' + (isFullPoster ? ' is-full-poster' : ''));
      var spBg = createEl('div', 'mag-bleed-bg');
      spBg.style.background = '#ffffff';
      sponsored.appendChild(spBg);

      if (isFullPoster) {
        sponsored.appendChild(buildAdBoxElement(backCoverAd, 'full'));
      } else {
        sponsored.appendChild(createEl('div', 'mag-ad-kicker-label', 'Back Cover Sponsor'));
        sponsored.appendChild(buildAdBoxElement(backCoverAd, 'full'));
        sponsored.appendChild(createEl('div', 'mag-back-sponsored-bar',
          '<span><strong>Your Magazine</strong> · ' + escapeHtml(layout.backCoverFooter || 'Printed by Your Printer • example.com') + '</span>' +
          '<span style="font-family:\'JetBrains Mono\',monospace;">ISSUE ' + escapeHtml(layout.issueCode || '') + ' · ' + totalPages + ' PAGES</span>'
        ));
      }
      return wrapInSheet(sponsored, pageNumber, totalPages, isBleed, true);
    }

    var backEl = createEl('div', 'mag-back-cover');
    var bg = createEl('div', 'mag-bleed-bg');
    bg.style.background = '#1b365d';
    backEl.appendChild(bg);

    var photoHtml = layout.backCoverImage
      ? '<div class="mag-back-photo"><img src="' + escapeHtml(layout.backCoverImage) + '" alt="Your Magazine" /></div>'
      : '';

    var html =
      '<div class="mag-back-top" style="position:relative;z-index:2;">' +
        '<div class="mag-back-kicker">Your Magazine · ' + escapeHtml(layout.issueTitle || layout.issueCode || '') + '</div>' +
        '<h2 class="mag-back-title">' + escapeHtml(layout.backCoverTitle || 'Support Independent Local Journalism') + '</h2>' +
        '<p class="mag-back-body">' + escapeHtml(layout.backCoverBody || '') + '</p>' +
      '</div>' +
      '<div style="position:relative;z-index:2;">' + photoHtml + '</div>' +
      '<div class="mag-back-colophon" style="position:relative;z-index:2;">' +
        '<div>' +
          '<div class="mag-back-brand">YOUR MAGAZINE</div>' +
          '<div style="margin-top:4pt;">' + escapeHtml(layout.backCoverFooter || 'Printed by Your Printer • example.com') + '</div>' +
        '</div>' +
        '<div style="text-align:right;font-family:\'JetBrains Mono\',monospace;">' +
          '<div>ISSUE ' + escapeHtml(layout.issueCode || '') + '</div>' +
          '<div>' + totalPages + ' PAGES · US LETTER</div>' +
        '</div>' +
      '</div>';

    backEl.insertAdjacentHTML('beforeend', html);
    return wrapInSheet(backEl, pageNumber, totalPages, isBleed, true);
  }

  /**
   * Main render & pagination pipeline.
   */
  async function render(stageEl, bundle) {
    var layout = bundle.layout || {};
    var ps = layout.printSettings || {};
    var baseFontPt = Number(ps.baseFontSizePt || 10);
    var isBleed = !!ps.bleedMarks;
    var showToc = ps.showToc !== false;
    var showAds = ps.showAds !== false;
    var padTo4 = ps.padToMultipleOf4 !== false;

    stageEl.style.setProperty('--mag-font-size', baseFontPt + 'pt');

    // 1. Preload all images so DOM height measurement is pixel-accurate
    var urls = collectImageUrls(bundle);
    await preloadImages(urls);

    var articleMap = {};
    (bundle.articles || []).forEach(function (a) {
      articleMap[Number(a.id)] = a;
    });

    var includedEntries = (layout.items || [])
      .filter(function (cfg) { return cfg.included !== false && articleMap[Number(cfg.postId)]; })
      .map(function (cfg) {
        return { cfg: cfg, article: articleMap[Number(cfg.postId)] };
      });

    var excludedAds = new Set((layout.excludedAdIds || []).map(String));
    var activeAds = showAds
      ? (bundle.advertisers || []).filter(function (ad) {
          return ad && ad.paymentStatus === 'active' && !excludedAds.has(String(ad.id));
        })
      : [];

    var insideFrontAds = [];
    var backCoverAd = null;
    var autoAds = [];
    var dedicatedAds = [];
    var afterArticlesAds = [];

    activeAds.forEach(function (ad) {
      if (ad.placementPref === 'inside_front') {
        insideFrontAds.push(ad);
      } else if (ad.placementPref === 'back_cover' && !backCoverAd) {
        backCoverAd = ad;
      } else if (ad.placementPref === 'ad_pages') {
        dedicatedAds.push(ad);
      } else if (ad.placementPref === 'after_articles') {
        afterArticlesAds.push(ad);
      } else {
        autoAds.push(ad);
      }
    });

    var insideFrontPages = insideFrontAds.length > 0
      ? packAdsIntoPages(insideFrontAds, 'Community Connections', layout.issueTitle || layout.issueCode || 'Inside Front')
      : [];

    // 2. Build offscreen measurement sandbox
    var sandbox = createEl('div', 'mag-measure-sandbox');
    sandbox.style.setProperty('--mag-font-size', baseFontPt + 'pt');
    document.body.appendChild(sandbox);

    var probeShell = buildInteriorShell(3, 'Probe', 'Probe', layout);
    var probeSheet = wrapInSheet(probeShell.inner, 3, 3, false, false);
    sandbox.appendChild(probeSheet);

    var pageBodyH = probeShell.body.clientHeight;
    var pageBodyW = probeShell.body.clientWidth;

    // Measure continuation header & footer heights
    var contHeaderProbe = createEl('div', 'mag-cont-header',
      '<span class="mag-cont-title">Probe Title</span><span class="mag-cont-from">By Author | Continued</span>'
    );
    var contFooterProbe = createEl('div', 'mag-cont-footer-note', 'Continued on the following page');
    probeShell.body.appendChild(contHeaderProbe);
    probeShell.body.appendChild(contFooterProbe);

    var contHeaderStyle = window.getComputedStyle(contHeaderProbe);
    var contHeaderH = contHeaderProbe.offsetHeight + parseFloat(contHeaderStyle.marginBottom || '0');
    var contFooterStyle = window.getComputedStyle(contFooterProbe);
    var contFooterH = contFooterProbe.offsetHeight + parseFloat(contFooterStyle.marginTop || '0') + 4;

    probeShell.body.innerHTML = '';

    var measureCol = createEl('div', 'mag-measure-col');
    sandbox.appendChild(measureCol);

    // 2b. Page 2 Front Matter mode ('editor_staff' | 'toc' | 'both')
    var page2Mode = layout.page2Mode || 'editor_staff';
    var showEditorPage = (page2Mode === 'editor_staff' || page2Mode === 'both');
    var needToc = (page2Mode === 'toc' || page2Mode === 'both') && showToc;
    var tocPages = needToc ? paginateTocPages(probeShell, pageBodyH, layout, includedEntries) : [];

    // 3. Paginate every included article into logical page slots
    var firstArticlePage = 1 + insideFrontPages.length + (showEditorPage ? 1 : 0) + tocPages.length;
    var logicalPages = []; // each item: { type: 'article', slots: [...], inlineAd: null, ... }
    var articlePageMap = {};
    var warnings = [];

    if (includedEntries.length === 0) {
      warnings.push('No articles are currently assigned and enabled in this issue.');
    }

    function openNewLogicalPage(article, cfg) {
      var pageNumber = firstArticlePage + logicalPages.length;
      var kicker = (cfg.kickerOverride || '').trim() || (article.category && article.category.name) || 'Local News';
      var pageObj = {
        pageNumber: pageNumber,
        headerLeft: kicker,
        headerRight: layout.issueTitle || layout.issueCode || '',
        remainingH: pageBodyH,
        slots: []
      };
      logicalPages.push(pageObj);
      return pageObj;
    }

    includedEntries.forEach(function (entry, entryIdx) {
      var article = entry.article;
      var cfg = entry.cfg;
      var cols = Number(cfg.columns || 2);
      var colWidth = (pageBodyW - COL_GAP_PX * (cols - 1)) / cols;
      measureCol.style.width = colWidth + 'px';

      if (cfg.showLeadImage !== false && !article.lead_image) {
        warnings.push('"' + article.title + '" has no featured photo.');
      }

      // Build and measure opener
      var openerEl = buildOpenerElement(article, cfg);
      probeShell.body.innerHTML = '';
      probeShell.body.appendChild(openerEl);
      var openerStyle = window.getComputedStyle(openerEl);
      var openerH = openerEl.offsetHeight + parseFloat(openerStyle.marginBottom || '0');
      probeShell.body.innerHTML = '';

      // Decide whether to share the previous logical page or start a new page
      var currentPage = null;
      var isSharedFollow = false;

      if (
        entryIdx > 0 &&
        cfg.startNewPage === false &&
        logicalPages.length > 0 &&
        logicalPages[logicalPages.length - 1].remainingH >= Math.max(MIN_SHARED_PAGE_REMAINING_PX, openerH + 90)
      ) {
        currentPage = logicalPages[logicalPages.length - 1];
        isSharedFollow = true;
      } else {
        currentPage = openNewLogicalPage(article, cfg);
      }

      var startPage = currentPage.pageNumber;
      var blocks = normalizeArticleBlocks(article, cfg, layout);
      var queue = blocks.slice();

      var safetyLoops = 0;
      var isFirstPageOfArticle = true;
      var prevArticlePageSlot = null;

      while (queue.length > 0 && safetyLoops < 80) {
        safetyLoops++;

        if (!isFirstPageOfArticle) {
          currentPage = openNewLogicalPage(article, cfg);
        }

        var slotH = currentPage.remainingH;
        if (isSharedFollow && isFirstPageOfArticle) {
          slotH -= 28; // top divider + margin for .is-shared-follow
        }

        var availColH = isFirstPageOfArticle
          ? Math.max(80, slotH - openerH - contFooterH)
          : Math.max(120, slotH - contHeaderH - contFooterH);

        // Cap figure heights in narrow columns so they fit cleanly
        var maxImgH = Math.max(90, Math.min(206, availColH - 42));

        var colElements = [];
        var maxUsedColH = 0;

        for (var c = 0; c < cols; c++) {
          var colBox = createEl('div', 'mag-col');
          var colNodes = [];

          while (queue.length > 0) {
            var nextBlock = queue[0];
            nextBlock.querySelectorAll && nextBlock.querySelectorAll('img').forEach(function (im) {
              im.style.maxHeight = maxImgH + 'px';
            });

            measureCol.innerHTML = '';
            colNodes.forEach(function (n) {
              measureCol.appendChild(n.cloneNode(true));
            });
            measureCol.appendChild(nextBlock.cloneNode(true));

            if (measureCol.scrollHeight <= availColH) {
              colNodes.push(queue.shift());
            } else {
              // Try splitting <p> across columns/pages
              if (nextBlock.tagName && nextBlock.tagName.toLowerCase() === 'p') {
                var split = splitParagraphToFit(nextBlock, measureCol, colNodes, availColH);
                if (split) {
                  colNodes.push(split.headEl);
                  queue[0] = split.tailEl;
                  break;
                }
              }

              // Guarantee forward progress if column is still completely empty
              if (colNodes.length === 0 && c === 0) {
                colNodes.push(queue.shift());
              }
              break;
            }
          }

          // Measure final height used in this column
          measureCol.innerHTML = '';
          colNodes.forEach(function (n) {
            colBox.appendChild(n);
            measureCol.appendChild(n.cloneNode(true));
          });
          if (measureCol.scrollHeight > maxUsedColH) {
            maxUsedColH = measureCol.scrollHeight;
          }

          colElements.push(colBox);
        }

        var slot = {
          article: article,
          cfg: cfg,
          cols: cols,
          isFirstPageOfArticle: isFirstPageOfArticle,
          isSharedFollow: isSharedFollow && isFirstPageOfArticle,
          openerEl: isFirstPageOfArticle ? openerEl : null,
          colElements: colElements,
          contFromPage: isFirstPageOfArticle ? null : prevArticlePageSlot.pageNumber,
          contToPage: null,
          pageNumber: currentPage.pageNumber
        };

        if (prevArticlePageSlot) {
          prevArticlePageSlot.contToPage = currentPage.pageNumber;
        }
        prevArticlePageSlot = slot;

        currentPage.slots.push(slot);

        var totalSlotUsed = (isFirstPageOfArticle ? openerH : contHeaderH) + maxUsedColH + (isSharedFollow && isFirstPageOfArticle ? 28 : 0);
        currentPage.remainingH = Math.max(0, currentPage.remainingH - totalSlotUsed);

        isFirstPageOfArticle = false;
      }

      articlePageMap[article.id] = {
        startPage: startPage,
        endPage: currentPage.pageNumber
      };
    });

    sandbox.remove();

    // 3b. Place inline 'auto' banner/half ads on article pages with spare bottom space
    var remainingAutoAds = [];
    autoAds.forEach(function (ad) {
      var placed = false;
      if (ad.adSize === 'banner' || ad.adSize === 'half') {
        var neededH = ad.adSize === 'banner' ? (2.22 * INCH_PX) : (4.48 * INCH_PX);
        for (var li = 0; li < logicalPages.length; li++) {
          var lp = logicalPages[li];
          if (!lp.inlineAd && lp.remainingH >= neededH) {
            lp.inlineAd = ad;
            lp.remainingH -= neededH;
            placed = true;
            break;
          }
        }
      }
      if (!placed) {
        remainingAutoAds.push(ad);
      }
    });

    // 3c. Pack remaining auto, dedicated, and after-articles ads into Ad Pages
    var autoAdPages = remainingAutoAds.length > 0
      ? packAdsIntoPages(remainingAutoAds, 'Community Sponsors & Local Businesses', 'Paid Advertisements')
      : [];
    var dedicatedAdPages = dedicatedAds.length > 0
      ? packAdsIntoPages(dedicatedAds, 'Community Sponsors & Local Businesses', 'Sponsor Directory')
      : [];
    var afterAdPages = afterArticlesAds.length > 0
      ? packAdsIntoPages(afterArticlesAds, 'Local Business Partners', 'Paid Advertisements')
      : [];

    // Interleave autoAdPages evenly at article boundaries (never splitting inside a multi-page article)
    var middleStream = logicalPages.map(function (lp) {
      lp.type = 'article';
      return lp;
    });

    if (autoAdPages.length > 0 && middleStream.length > 0) {
      var safeBoundaryIndices = [];
      for (var idx = 1; idx < middleStream.length; idx++) {
        var firstSlot = middleStream[idx].slots && middleStream[idx].slots[0];
        if (firstSlot && firstSlot.isFirstPageOfArticle) {
          safeBoundaryIndices.push(idx);
        }
      }

      if (safeBoundaryIndices.length > 0) {
        var insertions = [];
        for (var ai = 0; ai < autoAdPages.length; ai++) {
          var bIdx = Math.min(
            safeBoundaryIndices.length - 1,
            Math.floor(((ai + 1) * safeBoundaryIndices.length) / (autoAdPages.length + 1))
          );
          insertions.push({ pos: safeBoundaryIndices[bIdx], page: autoAdPages[ai] });
        }
        // Insert from back to front so indices don't shift
        insertions.sort(function (a, b) { return b.pos - a.pos; });
        insertions.forEach(function (ins) {
          middleStream.splice(ins.pos, 0, ins.page);
        });
      } else {
        middleStream = middleStream.concat(autoAdPages);
      }
    } else if (autoAdPages.length > 0) {
      middleStream = middleStream.concat(autoAdPages);
    }

    middleStream = middleStream.concat(dedicatedAdPages).concat(afterAdPages);

    // Renumber all middleStream pages & update articlePageMap / continuation pointers
    var pageCursor = firstArticlePage;
    articlePageMap = {};
    var prevSlotByArticle = {};

    middleStream.forEach(function (item) {
      item.pageNumber = pageCursor++;
      if (item.type === 'article') {
        item.slots.forEach(function (slot) {
          slot.pageNumber = item.pageNumber;
          var aid = slot.article.id;
          if (!articlePageMap[aid]) {
            articlePageMap[aid] = { startPage: item.pageNumber, endPage: item.pageNumber };
          } else {
            articlePageMap[aid].endPage = item.pageNumber;
          }
          if (prevSlotByArticle[aid]) {
            slot.contFromPage = prevSlotByArticle[aid].pageNumber;
            prevSlotByArticle[aid].contToPage = item.pageNumber;
          } else {
            slot.contFromPage = null;
          }
          slot.contToPage = null;
          prevSlotByArticle[aid] = slot;
        });
      }
    });

    // 4. Calculate total pages & optional saddle-stitch padding to multiple of 4
    var contentPagesCount = 1 + insideFrontPages.length + (showEditorPage ? 1 : 0) + tocPages.length + middleStream.length;
    var padPagesNeeded = 0;
    if (padTo4) {
      var withBack = contentPagesCount + 1;
      padPagesNeeded = (4 - (withBack % 4)) % 4;
    }
    var totalPages = contentPagesCount + padPagesNeeded + 1; // +1 for Back Cover

    // 5. Render physical .mag-sheet DOM nodes into stageEl
    var frag = document.createDocumentFragment();

    // Page 1: Cover
    frag.appendChild(buildCoverSheet(layout, articleMap, articlePageMap, isBleed, bundle.brandAssets || {}));

    // Optional Inside Front Ad Pages
    insideFrontPages.forEach(function (adDesc, idx) {
      frag.appendChild(buildAdSheet(layout, adDesc, 2 + idx, totalPages, isBleed));
    });

    // Optional Page 2: From the Editor + Staff Directory + The People Behind the Pages
    var frontCursor = 2 + insideFrontPages.length;
    if (showEditorPage) {
      frag.appendChild(buildEditorStaffSheet(layout, bundle.staff || [], bundle.brandAssets || {}, frontCursor, totalPages, isBleed));
      frontCursor++;
    }

    // Optional TOC & Masthead Pages (multi-page safe)
    tocPages.forEach(function (tocDesc, idx) {
      frag.appendChild(buildTocSheet(layout, tocDesc, includedEntries.length, articlePageMap, frontCursor + idx, totalPages, isBleed));
    });

    // Articles + Inline Ads + Interleaved/Dedicated Ad Pages
    middleStream.forEach(function (item) {
      if (item.type === 'adpage') {
        frag.appendChild(buildAdSheet(layout, item, item.pageNumber, totalPages, isBleed));
        return;
      }

      var shell = buildInteriorShell(item.pageNumber, item.headerLeft, item.headerRight, layout);

      item.slots.forEach(function (slot) {
        var slotEl = createEl('div', 'mag-article-slot' + (slot.isSharedFollow ? ' is-shared-follow' : ''));

        if (slot.isFirstPageOfArticle && slot.openerEl) {
          slotEl.appendChild(slot.openerEl);
        } else if (slot.contFromPage) {
          slotEl.appendChild(createEl('div', 'mag-cont-header',
            '<span class="mag-cont-title">' + escapeHtml(slot.article.title) + '</span>' +
            '<span class="mag-cont-from">By ' + escapeHtml(slot.article.author_name || 'Staff Reporter') + ' | Continued</span>'
          ));
        }

        var grid = createEl('div', 'mag-cols-grid cols-' + slot.cols);
        slot.colElements.forEach(function (cEl) {
          grid.appendChild(cEl);
        });
        slotEl.appendChild(grid);

        if (slot.contToPage) {
          slotEl.appendChild(createEl('div', 'mag-cont-footer-note',
            'Continued on the following page'
          ));
        }

        shell.body.appendChild(slotEl);
      });

      if (item.inlineAd) {
        var inlineWrap = createEl('div', 'mag-inline-ad-wrap');
        inlineWrap.appendChild(createEl('div', 'mag-ad-kicker-label', 'Advertisement'));
        inlineWrap.appendChild(buildAdBoxElement(item.inlineAd, item.inlineAd.adSize));
        shell.body.appendChild(inlineWrap);
      }

      frag.appendChild(wrapInSheet(shell.inner, item.pageNumber, totalPages, isBleed, false));
    });

    // Optional Saddle-Stitch Pad Pages
    for (var p = 0; p < padPagesNeeded; p++) {
      var padNum = contentPagesCount + 1 + p;
      frag.appendChild(buildPadSheet(layout, padNum, totalPages, isBleed));
    }

    // Back Cover (optional sponsored back cover or standard colophon back cover)
    frag.appendChild(buildBackCoverSheet(layout, totalPages, totalPages, isBleed, backCoverAd));

    stageEl.innerHTML = '';
    stageEl.appendChild(frag);

    return {
      totalPages: totalPages,
      insideFrontPagesCount: insideFrontPages.length,
      showEditorPage: showEditorPage,
      tocPagesCount: tocPages.length,
      activeAdsCount: activeAds.length,
      sheetCount: Math.ceil(totalPages / 4),
      isMultipleOf4: totalPages % 4 === 0,
      padPagesAdded: padPagesNeeded,
      articlePageMap: articlePageMap,
      warnings: warnings
    };
  }

  global.MagazinePrintEngine = {
    render: render
  };
})(window);
