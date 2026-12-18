/**
 * 罗德岛跑团档案馆 - 泰拉世界观互动控制脚本
 * 功能：
 * 1) 2D 俯瞰超清泰拉地图双视图 + 中文交互热区 + 缩放/拖拽/全屏灯箱
 * 2) 《泰拉年表速查.xlsx》全量 915 条事件 + 8 大时代段 + 26 分类子表 + 实时搜索高亮 + 分批流畅加载
 * 3) 16 国官方设定档案卡片筛选与详档弹窗（支持键盘左右切国、一键跳入总年表看该国完整记录）
 * 4) 20 势力标志总览大图灯箱
 */
(function () {
  'use strict';

  const NATIONS = window.TERRA_NATIONS_DATA || [];
  const CHRONICLE_DB = window.TERRA_CHRONICLE_DB || { meta: {}, eras: [], categories: [], events: [] };
  const EVENTS = Array.isArray(CHRONICLE_DB.events) ? CHRONICLE_DB.events : [];
  const ERAS = Array.isArray(CHRONICLE_DB.eras) ? CHRONICLE_DB.eras : [];
  const CATEGORIES = Array.isArray(CHRONICLE_DB.categories) ? CHRONICLE_DB.categories : [];

  // 16国卡片 ID -> Excel 年表分类子表名映射
  const NATION_TO_CAT = {
    yan: '炎',
    victoria: '维多利亚',
    ursus: '乌萨斯',
    columbia: '哥伦比亚',
    leithanien: '莱塔尼亚',
    siracusa: '叙拉古',
    kazimierz: '卡西米尔',
    laterano: '拉特兰',
    kazdel: '卡兹戴尔',
    iberia: '伊比利亚',
    aegir: '阿戈尔',
    sargon: '萨尔贡',
    kjerag: '谢拉格',
    sami: '萨米',
    higashi: '东',
    rim: '雷姆必拓'
  };

  const gridEl = document.getElementById('nation-grid');
  const filterBtns = document.querySelectorAll('[data-nation-group]');
  const countEl = document.getElementById('nation-count');

  const chronicleTrack = document.getElementById('chronicle-track');
  const chronicleMoreBar = document.getElementById('chronicle-more-bar');
  const chronicleCountEl = document.getElementById('chronicle-count');
  const chronicleEraTabsEl = document.getElementById('chronicle-era-tabs');
  const chronicleCatSelect = document.getElementById('chronicle-cat-select');
  const chronicleCatPillsEl = document.getElementById('chronicle-cat-pills');
  const chronicleSearchInput = document.getElementById('chronicle-search-input');
  const chronicleSearchClear = document.getElementById('chronicle-search-clear');
  const btnChronicleMajor = document.getElementById('btn-chronicle-major');
  const btnChronicleReset = document.getElementById('btn-chronicle-reset');

  const modalBackdrop = document.getElementById('nation-modal-backdrop');
  const modalBox = document.getElementById('nation-modal');

  const atlasBtn = document.getElementById('btn-open-atlas-lightbox');
  const lightboxBackdrop = document.getElementById('atlas-lightbox-backdrop');
  const lightboxClose = document.getElementById('btn-close-lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxCaption = document.getElementById('lightbox-caption');
  const lightboxViewport = document.getElementById('lightbox-viewport');
  const lightboxZoomBtn = document.getElementById('btn-lightbox-zoom');

  let currentGroup = 'all';
  let currentNationIndex = -1;

  // Chronicle filter state
  const PAGE_STEP = 35;
  let currentEra = 'all';
  let currentCat = 'all';
  let currentQuery = '';
  let onlyMajor = false;
  let visibleLimit = PAGE_STEP;

  function asArray(v) {
    if (!v) return [];
    return Array.isArray(v) ? v : [v];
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

  function highlightText(text, query) {
    const raw = String(text || '');
    if (!query) return escapeHtml(raw);
    const re = new RegExp(escapeRegExp(query), 'gi');
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(raw)) !== null) {
      out += escapeHtml(raw.slice(last, m.index));
      out += '<mark class="hl">' + escapeHtml(m[0]) + '</mark>';
      last = m.index + m[0].length;
      if (m[0].length === 0) break;
    }
    out += escapeHtml(raw.slice(last));
    return out;
  }

  // =========================================================================
  // 1. 2D 俯瞰超清泰拉地图双视图 + 中文交互热区 + 缩放拖拽控制器
  // =========================================================================
  const MAP_VIEWS = {
    wide: {
      src: 'assets/maps/terra-2d-wide-hd.png',
      downloadName: '泰拉大陆2D俯瞰超清地图_核心大陆.png',
      hud: '2D TOP-DOWN // CORE CONTINENT (2286 × 1530 LOSSLESS PNG)',
      caption: '泰拉大陆 2D 俯瞰核心大陆无损原图（2286×1530 · Esc 关闭）',
      pins: [
        { id: 'sami',       label: '萨米',     x: 37.5, y: 18.2 },
        { id: 'ursus',      label: '乌萨斯',   x: 61.5, y: 28.2 },
        { id: 'higashi',    label: '东国',     x: 91.5, y: 21.5 },
        { id: 'kazimierz',  label: '卡西米尔', x: 44.0, y: 34.0 },
        { id: 'columbia',   label: '哥伦比亚', x: 29.8, y: 41.6 },
        { id: 'kjerag',     label: '谢拉格',   x: 37.8, y: 49.6 },
        { id: 'leithanien', label: '莱塔尼亚', x: 56.8, y: 46.8 },
        { id: 'kazdel',     label: '卡兹戴尔', x: 72.5, y: 44.2 },
        { id: 'yan',        label: '炎国',     x: 86.2, y: 40.0 },
        { id: 'victoria',   label: '维多利亚', x: 46.2, y: 57.6 },
        { id: 'siracusa',   label: '叙拉古',   x: 68.5, y: 53.0 },
        { id: 'laterano',   label: '拉特兰',   x: 60.0, y: 63.0 },
        { id: 'rim',        label: '雷姆必拓', x: 77.2, y: 68.2 },
        { id: 'sargon',     label: '萨尔贡',   x: 25.0, y: 76.2 },
        { id: 'iberia',     label: '伊比利亚', x: 55.0, y: 81.8 }
      ]
    },
    full: {
      src: 'assets/maps/terra-2d-full-4k.png',
      downloadName: '泰拉大陆2D俯瞰4K全境地图.png',
      hud: '2D TOP-DOWN // FULL CONTINENT (2952 × 3680 LOSSLESS PNG)',
      caption: '泰拉全境 2D 俯瞰近 4K 无损原图 · 含无尽冰原/焚风热土/阿戈尔（2952×3680 · Esc 关闭）',
      pins: [
        { geo: true,        label: '无尽冰原', x: 49.0, y: 31.2 },
        { id: 'sami',       label: '萨米',     x: 40.2, y: 37.6 },
        { id: 'ursus',      label: '乌萨斯',   x: 59.5, y: 43.0 },
        { id: 'higashi',    label: '东国',     x: 84.0, y: 40.0 },
        { id: 'kazimierz',  label: '卡西米尔', x: 45.2, y: 44.8 },
        { id: 'columbia',   label: '哥伦比亚', x: 34.2, y: 48.6 },
        { id: 'kjerag',     label: '谢拉格',   x: 40.4, y: 52.3 },
        { id: 'leithanien', label: '莱塔尼亚', x: 56.2, y: 51.2 },
        { id: 'kazdel',     label: '卡兹戴尔', x: 68.2, y: 49.8 },
        { id: 'yan',        label: '炎国',     x: 79.4, y: 48.0 },
        { id: 'victoria',   label: '维多利亚', x: 47.0, y: 55.6 },
        { id: 'siracusa',   label: '叙拉古',   x: 65.0, y: 53.6 },
        { id: 'laterano',   label: '拉特兰',   x: 58.2, y: 58.0 },
        { id: 'rim',        label: '雷姆必拓', x: 72.8, y: 60.6 },
        { id: 'sargon',     label: '萨尔贡',   x: 30.2, y: 64.0 },
        { id: 'iberia',     label: '伊比利亚', x: 54.0, y: 66.2 },
        { geo: true,        label: '焚风热土', x: 25.0, y: 75.5 },
        { id: 'aegir',      label: '阿戈尔',   x: 76.5, y: 87.5 }
      ]
    }
  };

  let activeMapKey = 'wide';
  let pinsVisible = true;
  let mapScale = 1;
  let mapX = 0;
  let mapY = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOriginX = 0;
  let dragOriginY = 0;

  const mapStage = document.getElementById('map-stage');
  const mapInner = document.getElementById('map-stage-inner');
  const mapImg = document.getElementById('terra-map-img');
  const mapPinsLayer = document.getElementById('map-pins-layer');
  const mapHudLabel = document.getElementById('map-hud-label');
  const mapReadout = document.getElementById('map-zoom-readout');
  const mapDownloadBtn = document.getElementById('btn-map-download');
  const mapFullBtn = document.getElementById('btn-map-fullscreen');
  const btnTogglePins = document.getElementById('btn-toggle-pins');

  function renderMapPins() {
    if (!mapPinsLayer) return;
    const cfg = MAP_VIEWS[activeMapKey];
    if (!cfg || !cfg.pins) return;
    mapPinsLayer.classList.toggle('pins-hidden', !pinsVisible);

    mapPinsLayer.innerHTML = cfg.pins.map((p) => {
      if (p.geo) {
        return `<span class="map-pin is-geo" style="left:${p.x}%; top:${p.y}%;">${escapeHtml(p.label)}</span>`;
      }
      return `<button type="button" class="map-pin" data-map-nation="${escapeHtml(p.id)}" style="left:${p.x}%; top:${p.y}%;" title="点击查阅「${escapeHtml(p.label)}」官方设定详档">${escapeHtml(p.label)}</button>`;
    }).join('');

    mapPinsLayer.querySelectorAll('[data-map-nation]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-map-nation');
        const idx = NATIONS.findIndex((x) => x.id === id);
        if (idx >= 0) openNationModal(idx);
      });
    });
  }

  function clampMapPan() {
    if (!mapStage) return;
    if (mapScale <= 1.01) {
      mapX = 0;
      mapY = 0;
      return;
    }
    const maxX = Math.max(80, mapStage.clientWidth * (mapScale - 1) * 0.65);
    const maxY = Math.max(80, mapStage.clientHeight * (mapScale - 1) * 0.65);
    mapX = Math.max(-maxX, Math.min(maxX, mapX));
    mapY = Math.max(-maxY, Math.min(maxY, mapY));
  }

  function applyMapTransform() {
    if (!mapInner) return;
    clampMapPan();
    mapInner.style.transform = `translate3d(${mapX}px, ${mapY}px, 0) scale(${mapScale})`;
    if (mapReadout) mapReadout.textContent = Math.round(mapScale * 100) + '%';
    if (mapStage) mapStage.classList.toggle('is-zoomed', mapScale > 1.02);
  }

  function resetMapTransform() {
    mapScale = 1;
    mapX = 0;
    mapY = 0;
    applyMapTransform();
  }

  function setMapScale(nextScale) {
    mapScale = Math.max(0.85, Math.min(3.5, nextScale));
    if (mapScale <= 1.01) {
      mapX = 0;
      mapY = 0;
    }
    applyMapTransform();
  }

  function initMapWorkbench() {
    if (!mapStage || !mapImg) return;
    renderMapPins();

    document.querySelectorAll('[data-map-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-map-view');
        if (!MAP_VIEWS[key]) return;
        activeMapKey = key;
        const cfg = MAP_VIEWS[key];
        mapImg.src = cfg.src;
        if (mapHudLabel) mapHudLabel.textContent = cfg.hud;
        if (mapDownloadBtn) {
          mapDownloadBtn.href = cfg.src;
          mapDownloadBtn.setAttribute('download', cfg.downloadName);
        }
        document.querySelectorAll('[data-map-view]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderMapPins();
        resetMapTransform();
      });
    });

    if (btnTogglePins) {
      btnTogglePins.addEventListener('click', () => {
        pinsVisible = !pinsVisible;
        btnTogglePins.classList.toggle('active', pinsVisible);
        btnTogglePins.textContent = pinsVisible ? '中文标牌: 开' : '中文标牌: 关';
        if (mapPinsLayer) mapPinsLayer.classList.toggle('pins-hidden', !pinsVisible);
      });
    }

    const btnIn = document.getElementById('btn-map-zoom-in');
    const btnOut = document.getElementById('btn-map-zoom-out');
    const btnReset = document.getElementById('btn-map-reset');
    if (btnIn) btnIn.addEventListener('click', () => setMapScale(mapScale + 0.4));
    if (btnOut) btnOut.addEventListener('click', () => setMapScale(mapScale - 0.4));
    if (btnReset) btnReset.addEventListener('click', resetMapTransform);

    if (mapFullBtn) {
      mapFullBtn.addEventListener('click', () => {
        const cfg = MAP_VIEWS[activeMapKey];
        openLightbox(cfg.src, cfg.caption);
      });
    }

    mapStage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setMapScale(mapScale + delta);
    }, { passive: false });

    mapStage.addEventListener('dblclick', resetMapTransform);

    mapStage.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      if (e.target && e.target.closest && e.target.closest('.map-pin')) return;
      isDragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragOriginX = mapX;
      dragOriginY = mapY;
      mapStage.classList.add('dragging');
      try { mapStage.setPointerCapture(e.pointerId); } catch (_) {}
    });

    mapStage.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || !isDragging) return;
      mapX = dragOriginX + (e.clientX - dragStartX);
      mapY = dragOriginY + (e.clientY - dragStartY);
      applyMapTransform();
    });

    const endDrag = () => {
      isDragging = false;
      mapStage.classList.remove('dragging');
    };
    mapStage.addEventListener('pointerup', endDrag);
    mapStage.addEventListener('pointercancel', endDrag);

    // 移动端触控增强：双指捏合缩放 + 放大后单指平滑拖拽 + 未放大时放行页面竖向滚动 + 双击切换缩放
    let touchMode = 'none'; // 'none' | 'pan' | 'pinch'
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let pinchMidStartX = 0;
    let pinchMidStartY = 0;
    let touchOriginX = 0;
    let touchOriginY = 0;
    let lastTapAt = 0;

    const getTouchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    mapStage.addEventListener('touchstart', (e) => {
      if (e.target && e.target.closest && e.target.closest('.map-pin')) return;

      if (e.touches.length === 2) {
        e.preventDefault();
        touchMode = 'pinch';
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        pinchStartDist = Math.max(10, getTouchDist(t1, t2));
        pinchStartScale = mapScale;
        pinchMidStartX = (t1.clientX + t2.clientX) / 2;
        pinchMidStartY = (t1.clientY + t2.clientY) / 2;
        touchOriginX = mapX;
        touchOriginY = mapY;
        mapStage.classList.add('dragging');
      } else if (e.touches.length === 1) {
        const now = Date.now();
        if (now - lastTapAt < 300) {
          e.preventDefault();
          lastTapAt = 0;
          if (mapScale > 1.25) resetMapTransform();
          else setMapScale(2.0);
          return;
        }
        lastTapAt = now;

        if (mapScale > 1.02) {
          touchMode = 'pan';
          dragStartX = e.touches[0].clientX;
          dragStartY = e.touches[0].clientY;
          touchOriginX = mapX;
          touchOriginY = mapY;
          mapStage.classList.add('dragging');
        } else {
          touchMode = 'none';
        }
      }
    }, { passive: false });

    mapStage.addEventListener('touchmove', (e) => {
      if (touchMode === 'pinch' && e.touches.length === 2) {
        e.preventDefault();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = getTouchDist(t1, t2);
        const midX = (t1.clientX + t2.clientX) / 2;
        const midY = (t1.clientY + t2.clientY) / 2;
        mapScale = Math.max(0.85, Math.min(3.5, pinchStartScale * (dist / pinchStartDist)));
        mapX = touchOriginX + (midX - pinchMidStartX);
        mapY = touchOriginY + (midY - pinchMidStartY);
        applyMapTransform();
      } else if (touchMode === 'pan' && e.touches.length === 1) {
        e.preventDefault();
        mapX = touchOriginX + (e.touches[0].clientX - dragStartX);
        mapY = touchOriginY + (e.touches[0].clientY - dragStartY);
        applyMapTransform();
      }
    }, { passive: false });

    const endTouch = (e) => {
      if (e.touches && e.touches.length === 1 && mapScale > 1.02) {
        touchMode = 'pan';
        dragStartX = e.touches[0].clientX;
        dragStartY = e.touches[0].clientY;
        touchOriginX = mapX;
        touchOriginY = mapY;
      } else {
        touchMode = 'none';
        mapStage.classList.remove('dragging');
      }
    };
    mapStage.addEventListener('touchend', endTouch);
    mapStage.addEventListener('touchcancel', endTouch);
  }

  // =========================================================================
  // 2. 《泰拉年表速查》全量 915 条交互时间轴控制器
  // =========================================================================
  function getEraLabel(eraId) {
    const found = ERAS.find((e) => e.id === eraId);
    return found ? found.label : '';
  }

  function initChronicleControls() {
    if (!chronicleEraTabsEl) return;

    // Era Tabs
    chronicleEraTabsEl.innerHTML = [
      `<button type="button" class="filter-pill active" data-era-filter="all">全部时代 (${EVENTS.length})</button>`,
      ...ERAS.map((er) => `<button type="button" class="filter-pill" data-era-filter="${escapeHtml(er.id)}">${escapeHtml(er.label)} (${er.count})</button>`)
    ].join('');

    chronicleEraTabsEl.querySelectorAll('[data-era-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentEra = btn.getAttribute('data-era-filter') || 'all';
        visibleLimit = PAGE_STEP;
        syncChronicleControlUI();
        renderChronicle();
      });
    });

    // Category Select (all 26 Excel sub-sheets)
    if (chronicleCatSelect) {
      const sortedCats = [...CATEGORIES].sort((a, b) => b.count - a.count);
      chronicleCatSelect.innerHTML = `<option value="all">全部专题子表（主表 ${EVENTS.length} 条）</option>` +
        sortedCats.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}（${c.count} 条）</option>`).join('');

      chronicleCatSelect.addEventListener('change', () => {
        currentCat = chronicleCatSelect.value || 'all';
        visibleLimit = PAGE_STEP;
        syncChronicleControlUI();
        renderChronicle();
      });
    }

    // Featured quick category pills
    if (chronicleCatPillsEl) {
      const quickOrder = ['罗德岛', '前文明', '乌萨斯', '维多利亚', '哥伦比亚', '炎', '卡西米尔', '叙拉古', '卡兹戴尔', '莱塔尼亚', '拉特兰', '萨尔贡', '伊比利亚', '莱茵生命', '谢拉格', '岁', '阿戈尔', '高卢', '特里蒙弧光'];
      const catMap = {};
      CATEGORIES.forEach((c) => { catMap[c.name] = c.count; });

      chronicleCatPillsEl.innerHTML = [
        `<button type="button" class="cat-chip active" data-cat-chip="all">全部分类<span>${EVENTS.length}</span></button>`,
        ...quickOrder.filter((n) => catMap[n] !== undefined).map((n) =>
          `<button type="button" class="cat-chip" data-cat-chip="${escapeHtml(n)}">${escapeHtml(n)}<span>${catMap[n]}</span></button>`
        )
      ].join('');

      chronicleCatPillsEl.querySelectorAll('[data-cat-chip]').forEach((btn) => {
        btn.addEventListener('click', () => {
          currentCat = btn.getAttribute('data-cat-chip') || 'all';
          visibleLimit = PAGE_STEP;
          syncChronicleControlUI();
          renderChronicle();
        });
      });
    }

    // Search box
    if (chronicleSearchInput) {
      let timer = null;
      chronicleSearchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          currentQuery = chronicleSearchInput.value.trim();
          visibleLimit = PAGE_STEP;
          if (chronicleSearchClear) chronicleSearchClear.classList.toggle('hidden', !currentQuery);
          renderChronicle();
        }, 160);
      });
    }

    if (chronicleSearchClear) {
      chronicleSearchClear.addEventListener('click', () => {
        if (chronicleSearchInput) chronicleSearchInput.value = '';
        currentQuery = '';
        visibleLimit = PAGE_STEP;
        chronicleSearchClear.classList.add('hidden');
        renderChronicle();
      });
    }

    if (btnChronicleMajor) {
      btnChronicleMajor.addEventListener('click', () => {
        onlyMajor = !onlyMajor;
        visibleLimit = PAGE_STEP;
        syncChronicleControlUI();
        renderChronicle();
      });
    }

    if (btnChronicleReset) {
      btnChronicleReset.addEventListener('click', () => {
        currentEra = 'all';
        currentCat = 'all';
        currentQuery = '';
        onlyMajor = false;
        visibleLimit = PAGE_STEP;
        if (chronicleSearchInput) chronicleSearchInput.value = '';
        if (chronicleSearchClear) chronicleSearchClear.classList.add('hidden');
        syncChronicleControlUI();
        renderChronicle();
      });
    }
  }

  function syncChronicleControlUI() {
    if (chronicleEraTabsEl) {
      chronicleEraTabsEl.querySelectorAll('[data-era-filter]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-era-filter') === currentEra);
      });
    }
    if (chronicleCatSelect) {
      chronicleCatSelect.value = currentCat;
    }
    if (chronicleCatPillsEl) {
      chronicleCatPillsEl.querySelectorAll('[data-cat-chip]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-cat-chip') === currentCat);
      });
    }
    if (btnChronicleMajor) {
      btnChronicleMajor.classList.toggle('btn-black', onlyMajor);
      btnChronicleMajor.classList.toggle('btn-outline-dark', !onlyMajor);
      btnChronicleMajor.textContent = onlyMajor ? '✓ 仅看重大节点' : '仅看重大节点';
    }
  }

  function getFilteredEvents() {
    const q = currentQuery.toLowerCase();
    return EVENTS.filter((ev) => {
      if (currentEra !== 'all' && ev.era !== currentEra) return false;
      if (onlyMajor && !ev.major) return false;
      const tags = asArray(ev.tags);
      if (currentCat !== 'all' && !tags.includes(currentCat)) return false;
      if (q) {
        const hay = (ev.year + ' ' + ev.event + ' ' + ev.source + ' ' + tags.join(' ')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderChronicle() {
    if (!chronicleTrack) return;
    const matched = getFilteredEvents();
    const showing = matched.slice(0, visibleLimit);

    if (chronicleCountEl) {
      const catHint = currentCat !== 'all' ? ` · 分类「${currentCat}」` : '';
      chronicleCountEl.textContent = `CHRONICLE // 命中 ${matched.length} / ${EVENTS.length} 条${catHint}`;
    }

    if (matched.length === 0) {
      chronicleTrack.innerHTML = `<div class="chronicle-empty">当前筛选条件下未找到匹配的历史事件，可点击上方「重置筛选」或换个关键词试试。</div>`;
      if (chronicleMoreBar) chronicleMoreBar.classList.add('hidden');
      return;
    }

    chronicleTrack.innerHTML = showing.map((ev) => {
      const tags = asArray(ev.tags);
      const seqStr = '#' + String(ev.seq).padStart(3, '0');
      const eraLbl = getEraLabel(ev.era);

      return `
        <article class="chronicle-row ${ev.major ? 'is-highlight' : ''}">
          <div class="chronicle-date-col">
            <div class="chronicle-seq-row">
              <span class="chronicle-seq">${seqStr}</span>
              <span class="chronicle-era-badge" style="margin-top:0;">${escapeHtml(eraLbl)}</span>
            </div>
            <div class="chronicle-year">${highlightText(ev.year, currentQuery)}</div>
            ${tags.length ? `
              <div class="chronicle-tags-wrap">
                ${tags.map((t) => `<button type="button" class="chronicle-tag-btn" data-inline-cat="${escapeHtml(t)}" title="点击只看「${escapeHtml(t)}」年表">${escapeHtml(t)}</button>`).join('')}
              </div>
            ` : ''}
          </div>
          <div class="chronicle-axis-col" aria-hidden="true">
            <span class="chronicle-node-dot"></span>
          </div>
          <div class="chronicle-body-col">
            <div class="chronicle-event-text">${highlightText(ev.event, currentQuery)}</div>
            ${ev.source ? `<div class="chronicle-source-line"><strong>SOURCE //</strong>${highlightText(ev.source, currentQuery)}</div>` : ''}
          </div>
        </article>
      `;
    }).join('');

    // Inline category tag click
    chronicleTrack.querySelectorAll('[data-inline-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentCat = btn.getAttribute('data-inline-cat') || 'all';
        visibleLimit = PAGE_STEP;
        syncChronicleControlUI();
        renderChronicle();
      });
    });

    // Load more bar
    if (chronicleMoreBar) {
      const remaining = matched.length - showing.length;
      if (remaining > 0) {
        chronicleMoreBar.classList.remove('hidden');
        chronicleMoreBar.innerHTML = `
          <span class="file-meta">当前显示前 ${showing.length} 条，还有 ${remaining} 条未展开</span>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-black btn-sm" id="btn-chronicle-more">继续加载 +50 条</button>
            <button type="button" class="btn btn-outline-dark btn-sm" id="btn-chronicle-all">展开全部 ${matched.length} 条</button>
          </div>
        `;
        document.getElementById('btn-chronicle-more').addEventListener('click', () => {
          visibleLimit += 50;
          renderChronicle();
        });
        document.getElementById('btn-chronicle-all').addEventListener('click', () => {
          visibleLimit = matched.length;
          renderChronicle();
        });
      } else {
        chronicleMoreBar.classList.add('hidden');
      }
    }
  }

  function jumpToNationChronicle(catName) {
    closeNationModal();
    currentEra = 'all';
    currentCat = catName;
    currentQuery = '';
    onlyMajor = false;
    visibleLimit = PAGE_STEP;
    if (chronicleSearchInput) chronicleSearchInput.value = '';
    if (chronicleSearchClear) chronicleSearchClear.classList.add('hidden');
    syncChronicleControlUI();
    renderChronicle();
    if (chronicleCatPillsEl) {
      const activeChip = chronicleCatPillsEl.querySelector('.cat-chip.active');
      if (activeChip && typeof activeChip.scrollIntoView === 'function') {
        activeChip.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    }
    const sec = document.getElementById('terra-chronicle');
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // =========================================================================
  // 3. 泰拉 16 国官方设定档案矩阵与弹窗
  // =========================================================================
  function renderGrid() {
    if (!gridEl) return;
    const filtered = currentGroup === 'all'
      ? NATIONS
      : NATIONS.filter((n) => n.group === currentGroup);

    if (countEl) {
      countEl.textContent = `INDEX // 显示 ${filtered.length} / ${NATIONS.length} 份国别档案`;
    }

    gridEl.innerHTML = filtered.map((n, idx) => `
      <button type="button" class="nation-card" data-nation-id="${escapeHtml(n.id)}" data-reveal="up" style="--stagger:${Math.min((idx % 4) * 55, 180)}ms">
        <div class="nation-card-top">
          <div class="nation-emblem-box">
            <img src="${escapeHtml(n.emblem)}" alt="${escapeHtml(n.name)}官方标志" loading="lazy" />
          </div>
          <div class="nation-card-code">
            <strong>${escapeHtml(n.code)}</strong>
            <span>${escapeHtml(n.groupLabel)}</span>
          </div>
        </div>
        <div>
          <h3>${escapeHtml(n.name)}</h3>
          <div class="en-sub">${escapeHtml(n.en)}</div>
        </div>
        <p class="summary">${escapeHtml(n.summary)}</p>
        <div class="nation-card-foot">
          <span>${n.history.length} 项大事 · ${n.regions.length} 处地区</span>
          <span>查阅详档 →</span>
        </div>
      </button>
    `).join('');

    gridEl.querySelectorAll('.nation-card').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.getAttribute('data-nation-id');
        const idx = NATIONS.findIndex((x) => x.id === id);
        if (idx >= 0) openNationModal(idx);
      });
    });

    if (window.RI_SITE && typeof window.RI_SITE.initMotionReveals === 'function') {
      window.RI_SITE.initMotionReveals();
    }
  }

  function openNationModal(idx) {
    currentNationIndex = idx;
    const n = NATIONS[idx];
    if (!n || !modalBox || !modalBackdrop) return;

    const prevIdx = (idx - 1 + NATIONS.length) % NATIONS.length;
    const nextIdx = (idx + 1) % NATIONS.length;
    const firstRaceKeyword = (n.races.split(/[、，,（(]/)[0] || '').trim();
    const mappedCat = NATION_TO_CAT[n.id];
    const catObj = mappedCat ? CATEGORIES.find((c) => c.name === mappedCat) : null;

    modalBox.innerHTML = `
      <header class="nation-modal-head">
        <div class="nation-modal-identity">
          <div class="nation-modal-emblem">
            <img src="${escapeHtml(n.emblem)}" alt="${escapeHtml(n.name)}标志" />
          </div>
          <div class="nation-modal-title">
            <h2>${escapeHtml(n.name)}</h2>
            <div class="en">${escapeHtml(n.code)} // ${escapeHtml(n.en)}</div>
            <div class="nation-modal-tags">
              ${n.tags.map((t) => `<span>${escapeHtml(t)}</span>`).join('')}
            </div>
          </div>
        </div>
        <button type="button" class="modal-close-btn" id="btn-close-nation-modal" aria-label="关闭档案">✕</button>
      </header>

      <div class="nation-modal-body" id="nation-modal-scroll">
        <div class="dossier-meta-strip">
          <div>
            <span class="lbl">POLITY // 政体格局</span>
            <span class="val">${escapeHtml(n.polity)}</span>
          </div>
          <div>
            <span class="lbl">CAPITAL // 核心首府</span>
            <span class="val">${escapeHtml(n.capital)}</span>
          </div>
          <div>
            <span class="lbl">MAJOR RACES // 常见种族</span>
            <span class="val">${escapeHtml(n.races)}</span>
          </div>
        </div>

        <section>
          <h3 class="modal-sec-title">01 · 国家与社会概览 <span>OVERVIEW</span></h3>
          ${n.overview.map((p) => `<p class="modal-overview-p">${escapeHtml(p)}</p>`).join('')}
        </section>

        <section>
          <h3 class="modal-sec-title">02 · 核心历史大事记 <span>HIGHLIGHTS</span></h3>
          <ol class="history-timeline">
            ${n.history.map((h) => `
              <li>
                <span class="timeline-era">${escapeHtml(h.era)}</span>
                <div class="timeline-event-title">${escapeHtml(h.title)}</div>
                <p class="timeline-event-desc">${escapeHtml(h.desc)}</p>
              </li>
            `).join('')}
          </ol>
        </section>

        <section>
          <h3 class="modal-sec-title">03 · 重要地区与移动城市 <span>KEY REGIONS</span></h3>
          <div class="regions-grid">
            ${n.regions.map((r) => `
              <article class="region-item">
                <div class="region-item-head">
                  <h4>${escapeHtml(r.name)}</h4>
                  <span class="r-tag">${escapeHtml(r.tag)}</span>
                </div>
                <p>${escapeHtml(r.desc)}</p>
              </article>
            `).join('')}
          </div>
        </section>
      </div>

      <footer class="nation-modal-foot">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-outline-dark btn-sm" id="btn-prev-nation">← ${escapeHtml(NATIONS[prevIdx].name)}</button>
          <button type="button" class="btn btn-outline-dark btn-sm" id="btn-next-nation">${escapeHtml(NATIONS[nextIdx].name)} →</button>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${catObj ? `<button type="button" class="btn btn-blue btn-sm" id="btn-jump-nation-timeline">查阅该国全部 ${catObj.count} 条年表 →</button>` : ''}
          <a href="rules.html?race=${encodeURIComponent(firstRaceKeyword)}#ch-3" class="btn btn-black btn-sm">去规则书查常见种族 →</a>
        </div>
      </footer>
    `;

    modalBackdrop.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    const scrollEl = document.getElementById('nation-modal-scroll');
    if (scrollEl) scrollEl.scrollTop = 0;

    document.getElementById('btn-close-nation-modal').addEventListener('click', closeNationModal);
    document.getElementById('btn-prev-nation').addEventListener('click', () => openNationModal(prevIdx));
    document.getElementById('btn-next-nation').addEventListener('click', () => openNationModal(nextIdx));

    const jumpTlBtn = document.getElementById('btn-jump-nation-timeline');
    if (jumpTlBtn && catObj) {
      jumpTlBtn.addEventListener('click', () => jumpToNationChronicle(catObj.name));
    }
  }

  function closeNationModal() {
    if (!modalBackdrop) return;
    modalBackdrop.classList.add('hidden');
    document.body.style.overflow = '';
    currentNationIndex = -1;
  }

  // =========================================================================
  // 4. 通用高清大图灯箱
  // =========================================================================
  function setLightboxZoom(zoomed) {
    if (!lightboxViewport) return;
    lightboxViewport.classList.toggle('is-zoomed', zoomed);
    if (lightboxZoomBtn) {
      lightboxZoomBtn.classList.toggle('active', zoomed);
      lightboxZoomBtn.textContent = zoomed ? '还原 1x' : '放大 2x';
    }
    if (zoomed) {
      requestAnimationFrame(() => {
        lightboxViewport.scrollLeft = Math.max(0, (lightboxViewport.scrollWidth - lightboxViewport.clientWidth) / 2);
        lightboxViewport.scrollTop = Math.max(0, (lightboxViewport.scrollHeight - lightboxViewport.clientHeight) / 2);
      });
    } else {
      lightboxViewport.scrollLeft = 0;
      lightboxViewport.scrollTop = 0;
    }
  }

  function openLightbox(src, caption) {
    if (!lightboxBackdrop) return;
    setLightboxZoom(false);
    if (lightboxImg && src) lightboxImg.src = src;
    if (lightboxCaption && caption) lightboxCaption.textContent = caption;
    lightboxBackdrop.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    if (!lightboxBackdrop) return;
    setLightboxZoom(false);
    lightboxBackdrop.classList.add('hidden');
    document.body.style.overflow = '';
  }

  if (lightboxZoomBtn) {
    lightboxZoomBtn.addEventListener('click', () => {
      if (!lightboxViewport) return;
      setLightboxZoom(!lightboxViewport.classList.contains('is-zoomed'));
    });
  }

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      currentGroup = btn.getAttribute('data-nation-group') || 'all';
      filterBtns.forEach((b) => b.classList.toggle('active', b === btn));
      renderGrid();
    });
  });

  if (modalBackdrop) {
    modalBackdrop.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) closeNationModal();
    });
  }

  if (atlasBtn) {
    atlasBtn.addEventListener('click', () => {
      openLightbox('assets/terra-nations-atlas.png', 'TERRA OFFICIAL EMBLEMS ATLAS // 泰拉主要国家与势力官方标志总览（Esc 关闭）');
    });
  }
  if (lightboxClose) lightboxClose.addEventListener('click', closeLightbox);
  if (lightboxBackdrop) {
    lightboxBackdrop.addEventListener('click', (e) => {
      if (e.target === lightboxBackdrop) closeLightbox();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (lightboxBackdrop && !lightboxBackdrop.classList.contains('hidden')) closeLightbox();
      else if (modalBackdrop && !modalBackdrop.classList.contains('hidden')) closeNationModal();
    } else if (currentNationIndex >= 0 && modalBackdrop && !modalBackdrop.classList.contains('hidden')) {
      if (e.key === 'ArrowLeft') openNationModal((currentNationIndex - 1 + NATIONS.length) % NATIONS.length);
      else if (e.key === 'ArrowRight') openNationModal((currentNationIndex + 1) % NATIONS.length);
    }
  });

  initMapWorkbench();
  initChronicleControls();
  renderChronicle();
  renderGrid();
})();
