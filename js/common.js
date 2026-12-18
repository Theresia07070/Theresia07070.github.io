/**
 * 罗德岛跑团档案馆 - 全站共用脚本
 * 包含：QQ 群号一键复制、全局 Toast、移动端菜单、罗德岛极简开幕动画、规则页日/夜阅读模式
 */
(function () {
  'use strict';

  const QQ_GROUP = '688127318';
  const INTRO_SEEN_KEY = 'ri_archive_intro_seen_v3';
  const THEME_KEY = 'ri_rules_theme_mode';

  function showToast(message) {
    let stack = document.getElementById('site-toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'site-toast-stack';
      stack.className = 'site-toast-stack';
      document.body.appendChild(stack);
    }
    const toast = document.createElement('div');
    toast.className = 'site-toast';
    toast.textContent = message;
    stack.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(6px)';
      toast.style.transition = 'opacity 0.22s ease, transform 0.22s ease';
      setTimeout(() => toast.remove(), 240);
    }, 2400);
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove();
    return ok;
  }

  function initCopyButtons() {
    document.querySelectorAll('[data-copy-qq]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await copyText(QQ_GROUP);
        if (ok) {
          showToast('已复制跑团群号：' + QQ_GROUP + '，欢迎加入罗德岛跑团档案馆！');
        } else {
          showToast('跑团 QQ 群号：' + QQ_GROUP + '（请手动复制）');
        }
      });
    });
  }

  function initMobileNav() {
    const toggle = document.getElementById('btn-mobile-menu');
    const drawer = document.getElementById('mobile-nav-drawer');
    if (!toggle || !drawer) return;

    let backdrop = document.getElementById('mobile-nav-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'mobile-nav-backdrop';
      backdrop.className = 'mobile-nav-backdrop';
      backdrop.setAttribute('aria-hidden', 'true');
      drawer.parentNode.insertBefore(backdrop, drawer);
    }

    const setOpen = (open) => {
      drawer.classList.toggle('open', open);
      backdrop.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? '✕' : '☰';
    };

    toggle.addEventListener('click', () => {
      setOpen(!drawer.classList.contains('open'));
    });

    backdrop.addEventListener('click', () => setOpen(false));

    drawer.querySelectorAll('a, button').forEach((el) => {
      el.addEventListener('click', () => setOpen(false));
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drawer.classList.contains('open')) setOpen(false);
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 840 && drawer.classList.contains('open')) setOpen(false);
    });
  }

  // 一键返回顶部浮钮（自动避让规则书目录按钮）
  function initBackToTop() {
    if (document.getElementById('btn-back-to-top')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-back-to-top';
    btn.className = 'back-to-top-btn';
    btn.setAttribute('aria-label', '返回页面顶部');
    btn.title = '返回顶部';
    btn.textContent = '↑';
    if (document.getElementById('mobile-toc-fab')) {
      btn.classList.add('above-fab');
    }
    document.body.appendChild(btn);

    btn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    let ticking = false;
    const sync = () => {
      ticking = false;
      btn.classList.toggle('visible', window.scrollY > 420);
    };
    window.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(sync);
      }
    }, { passive: true });
    sync();
  }

  // 规则书页面支持“临床白昼 / 夜间终端”一键切换
  function initThemeToggle() {
    const btn = document.getElementById('btn-toggle-theme');
    if (!btn) return;

    const applyMode = (isNight) => {
      document.body.classList.toggle('theme-night', isNight);
      btn.textContent = isNight ? '☀ 临床白昼' : '☾ 夜间终端';
      try { localStorage.setItem(THEME_KEY, isNight ? 'night' : 'light'); } catch (_) {}
    };

    let savedNight = false;
    try { savedNight = localStorage.getItem(THEME_KEY) === 'night'; } catch (_) {}
    applyMode(savedNight);

    btn.addEventListener('click', () => {
      applyMode(!document.body.classList.contains('theme-night'));
    });
  }

  // 罗德岛开幕动画控制器（仅首页）
  function initOpeningIntro() {
    if (!document.getElementById('intro-overlay')) return;

    let timers = [];
    let activeFinish = null;

    const STATUS_STEPS = [
      [0, 'RHODES ISLAND // INITIALIZING ARCHIVE LINK...'],
      [560, 'VERIFYING OPERATOR CLEARANCE...'],
      [1150, 'LOADING DOSSIER V2.0 & TERRA ATLAS...'],
      [1720, 'CONNECTED // 欢迎归舰，干员']
    ];

    function clearAllTimers() {
      timers.forEach((id) => clearTimeout(id));
      timers = [];
    }

    function launch(shouldClone) {
      clearAllTimers();
      let overlay = document.getElementById('intro-overlay');
      if (!overlay) return;

      if (shouldClone) {
        const fresh = overlay.cloneNode(true);
        overlay.parentNode.replaceChild(fresh, overlay);
        overlay = fresh;
      }

      overlay.classList.remove('hidden', 'fade-out');
      document.body.classList.add('intro-lock');

      const statusEl = overlay.querySelector('#intro-status');
      const skipBtn = overlay.querySelector('#btn-skip-intro');

      const finish = () => {
        clearAllTimers();
        activeFinish = null;
        overlay.classList.add('fade-out');
        document.body.classList.remove('intro-lock');
        try { sessionStorage.setItem(INTRO_SEEN_KEY, '1'); } catch (_) {}
        timers.push(setTimeout(() => {
          overlay.classList.add('hidden');
        }, 560));
      };

      activeFinish = finish;
      if (skipBtn) skipBtn.addEventListener('click', finish, { once: true });

      STATUS_STEPS.forEach(([delay, text]) => {
        timers.push(setTimeout(() => {
          if (statusEl) statusEl.textContent = text;
        }, delay));
      });
      timers.push(setTimeout(finish, 2320));
    }

    document.addEventListener('keydown', (e) => {
      if ((e.code === 'Space' || e.code === 'Escape' || e.code === 'Enter') && activeFinish) {
        e.preventDefault();
        activeFinish();
      }
    });

    let alreadySeen = false;
    try { alreadySeen = sessionStorage.getItem(INTRO_SEEN_KEY) === '1'; } catch (_) {}

    const params = new URLSearchParams(window.location.search);
    if (!alreadySeen || params.get('intro') === '1') {
      launch(false);
    } else {
      const overlay = document.getElementById('intro-overlay');
      if (overlay) overlay.classList.add('hidden');
      document.body.classList.remove('intro-lock');
    }

    document.querySelectorAll('[data-replay-intro]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        launch(true);
      });
    });
  }

  // 顶部 PRTS 精密阅读进度条
  function initScrollProgress() {
    const bar = document.createElement('div');
    bar.className = 'scroll-progress-bar';
    bar.id = 'scroll-progress-bar';
    document.body.appendChild(bar);

    let ticking = false;
    const update = () => {
      ticking = false;
      const doc = document.documentElement;
      const max = doc.scrollHeight - doc.clientHeight;
      const pct = max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0;
      bar.style.width = pct.toFixed(2) + '%';
    };
    window.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    }, { passive: true });
    update();
  }

  // 平面设计滚动揭示动效（Curtain & Staggered Grid Reveal）
  function initMotionReveals() {
    const targets = document.querySelectorAll('[data-reveal]:not(.is-visible)');
    if (!targets.length) return;

    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !('IntersectionObserver' in window)) {
      targets.forEach((el) => el.classList.add('is-visible'));
      return;
    }

    document.documentElement.classList.add('js-motion');

    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -36px 0px' });

    targets.forEach((el) => io.observe(el));

    // Safety fallback so nothing ever stays hidden
    setTimeout(() => {
      targets.forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.top < window.innerHeight * 1.15) {
          el.classList.add('is-visible');
        }
      });
    }, 500);
  }

  // Hero 遥测数字跳动定格动画
  function initCountUp() {
    const els = document.querySelectorAll('[data-countup]');
    if (!els.length) return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const animate = (el) => {
      const target = parseInt(el.getAttribute('data-countup'), 10);
      const suffix = el.getAttribute('data-suffix') || '';
      if (isNaN(target)) return;
      const duration = 860;
      const start = performance.now();
      const step = (now) => {
        const progress = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        const cur = Math.round(target * eased);
        el.textContent = cur + suffix;
        if (progress < 1) requestAnimationFrame(step);
        else el.textContent = target + suffix;
      };
      requestAnimationFrame(step);
    };

    const startAll = () => els.forEach(animate);
    const intro = document.getElementById('intro-overlay');
    if (intro && !intro.classList.contains('hidden')) {
      setTimeout(startAll, 2400);
    } else {
      startAll();
    }
  }

  window.RI_SITE = { QQ_GROUP, showToast, copyText, initMotionReveals };

  document.addEventListener('DOMContentLoaded', () => {
    initCopyButtons();
    initMobileNav();
    initBackToTop();
    initThemeToggle();
    initOpeningIntro();
    initScrollProgress();
    initMotionReveals();
    initCountUp();
  });
})();
