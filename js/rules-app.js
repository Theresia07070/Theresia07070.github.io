/**
 * 罗德岛跑团档案馆 - V2.0 在线规则书交互引擎
 * 支持：分章精读、URL Hash 直达章节/小节、跨全书实时搜索高亮、第二章 30 种族快速筛选、移动端抽屉目录
 */
(function () {
  'use strict';

  const DATA = window.RULES_V2_DATA;
  if (!DATA || !Array.isArray(DATA.chapters)) return;

  const tocEl = document.getElementById('rules-toc');
  const contentEl = document.getElementById('rules-content');
  const breadcrumbEl = document.getElementById('rules-breadcrumb');
  const searchInput = document.getElementById('rules-search-input');
  const searchClear = document.getElementById('rules-search-clear');
  const sidebarSearchJump = document.getElementById('sidebar-search-jump');
  const mobileSearchInput = document.getElementById('mobile-rules-search-input');
  const mobileSearchClear = document.getElementById('mobile-rules-search-clear');
  const btnMobileOpenToc = document.getElementById('btn-mobile-open-toc');
  const btnCloseSidebar = document.getElementById('btn-close-sidebar');
  const searchPanel = document.getElementById('search-results-panel');
  const sidebarEl = document.getElementById('rules-sidebar');
  const backdropEl = document.getElementById('sidebar-backdrop');
  const fabEl = document.getElementById('mobile-toc-fab');

  let activeChapterId = DATA.chapters[0].id;
  let activeRaceFilter = '';

  function asArray(val) {
    if (!val) return [];
    return Array.isArray(val) ? val : [val];
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function highlightPlainText(text, query) {
    if (!query) return escapeHtml(text);
    const re = new RegExp(escapeRegExp(query), 'gi');
    let out = '';
    let last = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      out += escapeHtml(text.slice(last, match.index));
      out += '<mark class="hl">' + escapeHtml(match[0]) + '</mark>';
      last = match.index + match[0].length;
      if (match[0].length === 0) break;
    }
    out += escapeHtml(text.slice(last));
    return out;
  }

  function closeMobileSidebar() {
    sidebarEl.classList.remove('open');
    backdropEl.classList.remove('open');
    document.body.style.overflow = '';
  }

  function openMobileSidebar() {
    sidebarEl.classList.add('open');
    backdropEl.classList.add('open');
    if (window.innerWidth <= 840) {
      document.body.style.overflow = 'hidden';
    }
  }

  function getChapterById(id) {
    return DATA.chapters.find((c) => c.id === id) || DATA.chapters[0];
  }

  function findLocationByHash(hash) {
    const clean = (hash || '').replace(/^#/, '').trim();
    if (!clean) return { chapterId: DATA.chapters[0].id, sectionId: null };

    const exactChap = DATA.chapters.find((c) => c.id === clean);
    if (exactChap) return { chapterId: exactChap.id, sectionId: null };

    for (const ch of DATA.chapters) {
      for (const sec of asArray(ch.sections)) {
        if (sec.id === clean) {
          return { chapterId: ch.id, sectionId: sec.id };
        }
      }
    }
    return { chapterId: DATA.chapters[0].id, sectionId: null };
  }

  function renderTOC() {
    const html = DATA.chapters.map((ch, idx) => {
      const isActive = ch.id === activeChapterId;
      const numStr = String(idx).padStart(2, '0');
      const sections = asArray(ch.sections).filter((s) => !s.isIntro && s.title);

      let subHtml = '';
      if (isActive && sections.length > 0) {
        subHtml = `<ul class="toc-sub-list">${sections.map((s) => `
          <li>
            <button type="button" class="toc-sub-btn" data-sec-id="${escapeHtml(s.id)}">${escapeHtml(s.title)}</button>
          </li>
        `).join('')}</ul>`;
      }

      return `
        <li>
          <button type="button" class="toc-chapter-btn ${isActive ? 'active' : ''}" data-chap-id="${escapeHtml(ch.id)}">
            <span class="toc-chapter-num">${numStr}</span>
            <span>${escapeHtml(ch.title)}</span>
          </button>
          ${subHtml}
        </li>
      `;
    }).join('');

    tocEl.innerHTML = html;

    tocEl.querySelectorAll('.toc-chapter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-chap-id');
        navigateTo(cid, null, true);
        closeMobileSidebar();
      });
    });

    tocEl.querySelectorAll('.toc-sub-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.getAttribute('data-sec-id');
        scrollToSection(sid);
        closeMobileSidebar();
      });
    });
  }

  function renderBlock(block) {
    if (block.type === 'subhead') {
      return `<h4 class="rule-subhead">${block.html}</h4>`;
    }
    if (block.type === 'signoff') {
      return `<p class="rule-signoff">${block.html}</p>`;
    }
    if (block.type === 'p') {
      return `<p class="rule-p">${block.html}</p>`;
    }
    if (block.type === 'callout') {
      const variant = block.variant || 'note';
      const paras = asArray(block.paragraphs)
        .map((p) => `<p>${p}</p>`)
        .join('');
      return `<div class="rule-callout variant-${escapeHtml(variant)}">${paras}</div>`;
    }
    if (block.type === 'table') {
      const rows = asArray(block.rows);
      if (rows.length === 0) return '';
      const headRow = asArray(rows[0]);
      const bodyRows = rows.slice(1);

      const renderRow = (cells, tag) => `<tr>${asArray(cells).map((cell) => {
        const cs = cell.colspan && cell.colspan > 1 ? ` colspan="${cell.colspan}"` : '';
        return `<${tag}${cs}>${cell.html || ''}</${tag}>`;
      }).join('')}</tr>`;

      const thead = `<thead>${renderRow(headRow, 'th')}</thead>`;
      const tbody = bodyRows.length > 0
        ? `<tbody>${bodyRows.map((r) => renderRow(r, 'td')).join('')}</tbody>`
        : '';

      return `<div class="table-scroll"><table class="rule-table">${thead}${tbody}</table></div>`;
    }
    return '';
  }

  function renderChapter(chapterId, targetSectionId) {
    activeChapterId = chapterId;
    const chIdx = DATA.chapters.findIndex((c) => c.id === chapterId);
    const ch = DATA.chapters[chIdx >= 0 ? chIdx : 0];
    const sections = asArray(ch.sections);

    // Update breadcrumb & combat nav highlight
    breadcrumbEl.innerHTML = `ARCHIVES // V2.0 // <strong>${escapeHtml(ch.title)}</strong>`;
    const combatNav = document.getElementById('nav-combat-rules');
    const allRulesNav = document.getElementById('nav-all-rules');
    if (combatNav) {
      combatNav.classList.toggle('active', ch.type === 'combat');
    }
    if (allRulesNav) {
      allRulesNav.classList.toggle('active', ch.type !== 'combat');
    }

    // Cover metadata on Prologue
    let coverMetaHtml = '';
    if (chIdx === 0 && Array.isArray(DATA.coverMeta) && DATA.coverMeta.length > 0) {
      coverMetaHtml = `<div class="cover-meta-grid">${DATA.coverMeta.map((m) => `
        <div class="cover-meta-cell">
          <span class="label">${escapeHtml(m.label)}</span>
          <span class="val">${escapeHtml(m.value)}</span>
        </div>
      `).join('')}</div>`;
    }

    // Race quick filter toolbar for Chapter 2 (races)
    let raceToolbarHtml = '';
    const isRaceChapter = ch.type === 'races';
    if (isRaceChapter) {
      const raceSections = sections.filter((s) => !s.isIntro && s.title && !s.title.includes('补充说明'));
      const quickTags = ['全部', '物理强度', '战场机动', '生理耐受', '源石技艺', '精神意志', '教育', '潜行', '免'];
      raceToolbarHtml = `
        <div class="race-toolbar" id="race-toolbar">
          <div class="race-toolbar-top">
            <input type="text" id="race-filter-input" class="race-filter-input" value="${escapeHtml(activeRaceFilter)}" placeholder="按种族名、加成或特性筛选（如：龙 / 机动 / 免疫 / 萨卡兹）..." />
            <span class="race-count-badge" id="race-match-count">共 ${raceSections.length} 个种族</span>
          </div>
          <div class="race-quick-pills">
            ${quickTags.map((tag) => {
              const val = tag === '全部' ? '' : tag;
              const isAct = activeRaceFilter === val;
              return `<button type="button" class="race-pill ${isAct ? 'active' : ''}" data-race-tag="${escapeHtml(val)}">${escapeHtml(tag)}</button>`;
            }).join('')}
          </div>
          <button type="button" id="btn-toggle-race-index" class="race-index-toggle-btn" aria-expanded="false">
            <span>展开全部 ${raceSections.length} 个种族快速跳转索引</span>
            <span>▾</span>
          </button>
          <div class="race-index-chips is-collapsed-mobile" id="race-index-chips">
            ${raceSections.map((s) => `<button type="button" class="race-jump-chip" data-race-jump="${escapeHtml(s.id)}">${escapeHtml(s.title.replace(/（.*?）/, ''))}</button>`).join('')}
          </div>
        </div>
      `;
    }

    // Combat terminal quick-launch banner on Combat Chapter
    let combatBannerHtml = '';
    if (ch.type === 'combat') {
      combatBannerHtml = `
        <div class="rule-callout variant-bonus" style="display:flex; align-items:center; justify-content:space-between; gap:14px; flex-wrap:wrap;">
          <div>
            <strong>PRTS 主持人战术战斗终端 V2.0 已同步本篇全部战斗规则</strong>
            <p style="margin-top:4px;">支持导入《全自动人物卡 .xlsm》、先攻顺位自动排序、高台地形画笔、招架反击/闪避瞬时弹窗与敌方 AI 判定。</p>
          </div>
          <a href="combat/index.html" class="btn btn-black btn-sm">启动 PRTS 战斗终端 →</a>
        </div>
      `;
    }

    // Sections HTML
    const sectionsHtml = sections.map((sec) => {
      const blocksHtml = asArray(sec.blocks).map(renderBlock).join('');
      const isRaceItem = isRaceChapter && !sec.isIntro && sec.title && !sec.title.includes('补充说明');
      const searchable = isRaceItem
        ? (sec.title + ' ' + asArray(sec.blocks).map((b) => b.text || '').join(' ')).toLowerCase()
        : '';

      return `
        <section class="rule-section ${isRaceItem ? 'race-card-section' : ''}" id="${escapeHtml(sec.id)}" ${isRaceItem ? `data-race-item="1" data-race-search="${escapeHtml(searchable)}"` : ''}>
          ${sec.title ? `<h2 class="rule-sec-title">${escapeHtml(sec.title)}</h2>` : ''}
          ${blocksHtml}
        </section>
      `;
    }).join('');

    // Prev / Next chapter navigation
    const prevCh = chIdx > 0 ? DATA.chapters[chIdx - 1] : null;
    const nextCh = chIdx < DATA.chapters.length - 1 ? DATA.chapters[chIdx + 1] : null;
    const pagerHtml = `
      <nav class="chapter-pager" aria-label="章节切换">
        ${prevCh ? `
          <button type="button" class="pager-btn prev" data-nav-chap="${escapeHtml(prevCh.id)}">
            <span class="pager-dir">← 上一章</span>
            <span class="pager-name">${escapeHtml(prevCh.title)}</span>
          </button>
        ` : '<div></div>'}
        ${nextCh ? `
          <button type="button" class="pager-btn next" data-nav-chap="${escapeHtml(nextCh.id)}">
            <span class="pager-dir">下一章 →</span>
            <span class="pager-name">${escapeHtml(nextCh.title)}</span>
          </button>
        ` : '<div></div>'}
      </nav>
    `;

    contentEl.innerHTML = `
      <header class="chapter-header-banner ${ch.type === 'combat' ? 'combat-banner' : ''}">
        <div class="chapter-en-label">${escapeHtml(ch.enLabel)}</div>
        <h1 class="chapter-main-title">${escapeHtml(ch.title)}</h1>
        ${coverMetaHtml}
      </header>
      ${combatBannerHtml}
      ${raceToolbarHtml}
      <div id="chapter-sections-wrap">${sectionsHtml}</div>
      ${pagerHtml}
    `;

    // Bind pager buttons
    contentEl.querySelectorAll('[data-nav-chap]').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigateTo(btn.getAttribute('data-nav-chap'), null, true);
      });
    });

    // Bind race filter controls if in Chapter 2
    if (isRaceChapter) {
      bindRaceFilterControls();
      applyRaceFilter(activeRaceFilter);
    }

    renderTOC();

    if (targetSectionId) {
      setTimeout(() => scrollToSection(targetSectionId), 40);
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  function bindRaceFilterControls() {
    const input = document.getElementById('race-filter-input');
    const pills = contentEl.querySelectorAll('[data-race-tag]');
    const jumpChips = contentEl.querySelectorAll('[data-race-jump]');

    if (input) {
      input.addEventListener('input', () => {
        activeRaceFilter = input.value.trim();
        pills.forEach((p) => {
          p.classList.toggle('active', p.getAttribute('data-race-tag') === activeRaceFilter);
        });
        applyRaceFilter(activeRaceFilter);
      });
    }

    pills.forEach((pill) => {
      pill.addEventListener('click', () => {
        activeRaceFilter = pill.getAttribute('data-race-tag') || '';
        if (input) input.value = activeRaceFilter;
        pills.forEach((p) => p.classList.toggle('active', p === pill));
        applyRaceFilter(activeRaceFilter);
      });
    });

    const toggleRaceIndexBtn = document.getElementById('btn-toggle-race-index');
    const raceIndexWrap = document.getElementById('race-index-chips');
    if (toggleRaceIndexBtn && raceIndexWrap) {
      toggleRaceIndexBtn.addEventListener('click', () => {
        const collapsed = raceIndexWrap.classList.toggle('is-collapsed-mobile');
        toggleRaceIndexBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        const spans = toggleRaceIndexBtn.querySelectorAll('span');
        if (spans[0]) spans[0].textContent = collapsed ? '展开全部种族快速跳转索引' : '收起种族快速跳转索引';
        if (spans[1]) spans[1].textContent = collapsed ? '▾' : '▴';
      });
    }

    jumpChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const sid = chip.getAttribute('data-race-jump');
        if (activeRaceFilter) {
          activeRaceFilter = '';
          if (input) input.value = '';
          applyRaceFilter('');
        }
        scrollToSection(sid);
      });
    });
  }

  function applyRaceFilter(keyword) {
    const q = (keyword || '').trim().toLowerCase();
    const cards = contentEl.querySelectorAll('[data-race-item="1"]');
    let visibleCount = 0;
    cards.forEach((card) => {
      const hay = card.getAttribute('data-race-search') || '';
      const matched = !q || hay.includes(q);
      card.classList.toggle('hidden', !matched);
      if (matched) visibleCount++;
    });
    const badge = document.getElementById('race-match-count');
    if (badge) {
      badge.textContent = q ? `匹配 ${visibleCount} / ${cards.length} 个种族` : `共 ${cards.length} 个种族`;
    }
  }

  function scrollToSection(sectionId) {
    const el = document.getElementById(sectionId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.remove('flash-target');
    void el.offsetWidth;
    el.classList.add('flash-target');

    tocEl.querySelectorAll('.toc-sub-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-sec-id') === sectionId);
    });
  }

  function navigateTo(chapterId, sectionId, pushHash) {
    const targetHash = '#' + (sectionId || chapterId);
    if (pushHash && window.location.hash !== targetHash) {
      history.pushState(null, '', targetHash);
    }
    renderChapter(chapterId, sectionId);
  }

  function syncSearchInputs(val) {
    if (searchInput && searchInput.value !== val) searchInput.value = val;
    if (mobileSearchInput && mobileSearchInput.value !== val) mobileSearchInput.value = val;
    const empty = !(val || '').trim();
    if (searchClear) searchClear.classList.toggle('hidden', empty);
    if (mobileSearchClear) mobileSearchClear.classList.toggle('hidden', empty);
  }

  // Full-text cross-chapter search
  function runFullSearch(rawQuery) {
    const q = (rawQuery || '').trim();
    syncSearchInputs(rawQuery || '');

    if (!q) {
      searchPanel.classList.add('hidden');
      searchPanel.innerHTML = '';
      if (sidebarSearchJump) {
        sidebarSearchJump.classList.add('hidden');
        sidebarSearchJump.textContent = '';
      }
      return;
    }

    const qLower = q.toLowerCase();
    const hits = [];

    for (const ch of DATA.chapters) {
      for (const sec of asArray(ch.sections)) {
        const titleHit = sec.title && sec.title.toLowerCase().includes(qLower);
        let snippetSource = '';

        if (titleHit) {
          snippetSource = sec.title + ' — ' + asArray(sec.blocks).slice(0, 2).map((b) => b.text || '').join(' ');
        } else {
          for (const b of asArray(sec.blocks)) {
            const t = b.text || '';
            if (t.toLowerCase().includes(qLower)) {
              snippetSource = t;
              break;
            }
          }
        }

        if (snippetSource) {
          const idx = snippetSource.toLowerCase().indexOf(qLower);
          const start = Math.max(0, idx - 34);
          const end = Math.min(snippetSource.length, idx + q.length + 76);
          let rawSnippet = snippetSource.slice(start, end);
          if (start > 0) rawSnippet = '…' + rawSnippet;
          if (end < snippetSource.length) rawSnippet = rawSnippet + '…';

          const safeSnippet = highlightPlainText(rawSnippet, q);

          hits.push({
            chapterId: ch.id,
            chapterTitle: ch.title,
            sectionId: sec.id,
            sectionTitle: sec.title || '本章导言',
            snippetHtml: safeSnippet
          });
        }
      }
    }

    searchPanel.classList.remove('hidden');
    if (sidebarSearchJump) {
      sidebarSearchJump.classList.remove('hidden');
      sidebarSearchJump.textContent = hits.length > 0
        ? `已命中 ${hits.length} 处规则 · 点击查看结果 →`
        : `未找到「${q}」相关条目`;
    }
    if (hits.length === 0) {
      searchPanel.innerHTML = `
        <div class="search-results-head">
          <h2>未找到包含「${escapeHtml(q)}」的规则条目</h2>
          <button type="button" class="btn btn-outline-dark btn-sm" id="btn-close-search">关闭搜索</button>
        </div>
        <p style="font-size:13.5px; color:var(--ink-sub);">建议尝试更短的关键词，例如：源石、闪避、招架、战意点、濒死、萨卡兹、高台。</p>
      `;
    } else {
      const displayHits = hits.slice(0, 24);
      searchPanel.innerHTML = `
        <div class="search-results-head">
          <h2>全书检索结果：共命中 ${hits.length} 处${hits.length > 24 ? '（显示前 24 处）' : ''}</h2>
          <button type="button" class="btn btn-outline-dark btn-sm" id="btn-close-search">收起结果</button>
        </div>
        <div class="search-result-list">
          ${displayHits.map((h) => `
            <button type="button" class="search-hit-item" data-hit-chap="${escapeHtml(h.chapterId)}" data-hit-sec="${escapeHtml(h.sectionId)}">
              <div class="search-hit-loc">${escapeHtml(h.chapterTitle)} &nbsp;/&nbsp; ${escapeHtml(h.sectionTitle)}</div>
              <div class="search-hit-snippet">${h.snippetHtml}</div>
            </button>
          `).join('')}
        </div>
      `;
    }

    const closeBtn = document.getElementById('btn-close-search');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        searchInput.value = '';
        runFullSearch('');
      });
    }

    searchPanel.querySelectorAll('.search-hit-item').forEach((item) => {
      item.addEventListener('click', () => {
        const cid = item.getAttribute('data-hit-chap');
        const sid = item.getAttribute('data-hit-sec');
        activeRaceFilter = '';
        navigateTo(cid, sid, true);
        searchPanel.classList.add('hidden');
        closeMobileSidebar();
      });
    });
  }

  // Event bindings
  let searchTimer = null;
  const scheduleSearch = (val) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runFullSearch(val), 160);
  };

  if (searchInput) {
    searchInput.addEventListener('input', () => scheduleSearch(searchInput.value));
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && searchInput.value.trim()) {
        e.preventDefault();
        runFullSearch(searchInput.value);
        if (window.innerWidth <= 840) {
          closeMobileSidebar();
          searchPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    });
  }

  if (mobileSearchInput) {
    mobileSearchInput.addEventListener('input', () => scheduleSearch(mobileSearchInput.value));
  }

  if (searchClear) {
    searchClear.addEventListener('click', () => {
      runFullSearch('');
      if (searchInput) searchInput.focus();
    });
  }

  if (mobileSearchClear) {
    mobileSearchClear.addEventListener('click', () => {
      runFullSearch('');
      if (mobileSearchInput) mobileSearchInput.focus();
    });
  }

  if (sidebarSearchJump) {
    sidebarSearchJump.addEventListener('click', () => {
      closeMobileSidebar();
      if (!searchPanel.classList.contains('hidden')) {
        searchPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }

  document.querySelectorAll('[data-jump-chapter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigateTo(btn.getAttribute('data-jump-chapter'), null, true);
      closeMobileSidebar();
    });
  });

  if (fabEl) fabEl.addEventListener('click', openMobileSidebar);
  if (btnMobileOpenToc) btnMobileOpenToc.addEventListener('click', openMobileSidebar);
  if (btnCloseSidebar) btnCloseSidebar.addEventListener('click', closeMobileSidebar);
  if (backdropEl) backdropEl.addEventListener('click', closeMobileSidebar);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebarEl.classList.contains('open')) closeMobileSidebar();
  });

  window.addEventListener('hashchange', () => {
    const loc = findLocationByHash(window.location.hash);
    renderChapter(loc.chapterId, loc.sectionId);
  });

  // Lightweight ScrollSpy for active sub-section in TOC
  let spyTicking = false;
  window.addEventListener('scroll', () => {
    if (spyTicking) return;
    spyTicking = true;
    requestAnimationFrame(() => {
      spyTicking = false;
      const secs = contentEl.querySelectorAll('.rule-section[id]');
      if (!secs.length) return;
      let currentId = null;
      const offset = 130;
      secs.forEach((sec) => {
        if (sec.classList.contains('hidden')) return;
        const rect = sec.getBoundingClientRect();
        if (rect.top <= offset) currentId = sec.id;
      });
      if (currentId) {
        tocEl.querySelectorAll('.toc-sub-btn').forEach((btn) => {
          btn.classList.toggle('active', btn.getAttribute('data-sec-id') === currentId);
        });
      }
    });
  }, { passive: true });

  // Initial load (support ?race=keyword jump from Terra Nation Dossier)
  const urlParams = new URLSearchParams(window.location.search);
  const presetRace = urlParams.get('race');
  if (presetRace) {
    activeRaceFilter = presetRace.trim();
  }
  const initialLoc = findLocationByHash(window.location.hash);
  renderChapter(initialLoc.chapterId, initialLoc.sectionId);
})();
