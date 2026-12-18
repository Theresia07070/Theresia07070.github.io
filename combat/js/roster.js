/**
 * PRTS 干员与敌人档案库 + 动态六边形雷达图引擎
 * 支持：流畅六边形展开/过渡动画、完整面板/源石技艺三词条/战技展示、
 * Excel(.xlsx/.csv) 一键批量导入、从库中一键部署至当前战场
 */
(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // ======================== 动态六边形能力雷达图 ========================
  class HexagonRadar {
    constructor(canvasEl) {
      this.canvas = canvasEl;
      this.ctx = canvasEl ? canvasEl.getContext('2d') : null;
      this.labels = ['耐受', '物理', '机动', '意志', '源石', '技巧'];
      this.currentVals = [0, 0, 0, 0, 0, 0];
      this.fromVals = [0, 0, 0, 0, 0, 0];
      this.targetVals = [0, 0, 0, 0, 0, 0];
      this.faction = 'player';
      this.animStart = 0;
      this.animDuration = 540;
      this.rafId = null;
      this.pulsePhase = 0;
    }

    extractSixStats(entry) {
      const bs = entry.baseStats || {};
      const endurance = bs.endurance ?? Math.min(93, (Number(entry.maxHp) || 20) * 2);
      const strength = bs.strength ?? Math.min(93, Math.max(30, (Number(entry.atk) || 5) * 10 + 5));
      const mobility = bs.mobility ?? (Number(entry.mobility) || 50);
      const will = bs.will ?? Math.min(93, Math.max(30, (Number(entry.res) || 2) * 15 + 15));
      const arts = bs.arts ?? Math.min(93, (Number(entry.maxSp) || 0) * 5);
      const tech = Math.min(93, Math.max(Number(entry.dodge) || 20, Number(entry.parry) || 15));
      return [endurance, strength, mobility, will, arts, tech].map((v) => Math.max(0, Math.min(100, Math.round(v))));
    }

    animateTo(entry, fromZero) {
      if (!this.canvas || !this.ctx || !entry) return;
      this.faction = entry.faction || 'player';
      this.fromVals = fromZero ? [0, 0, 0, 0, 0, 0] : [...this.currentVals];
      this.targetVals = this.extractSixStats(entry);
      this.animStart = performance.now();
      this._startLoop();
    }

    stop() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    _startLoop() {
      this.stop();
      const tick = (now) => {
        const rawT = Math.min(1, (now - this.animStart) / this.animDuration);
        // Cubic ease-out 顺滑展开缓动
        const ease = 1 - Math.pow(1 - rawT, 3);
        for (let i = 0; i < 6; i++) {
          this.currentVals[i] = this.fromVals[i] + (this.targetVals[i] - this.fromVals[i]) * ease;
        }
        this.pulsePhase = now * 0.0022;
        this._draw(rawT);
        if (!$('modal-roster').classList.contains('hidden')) {
          this.rafId = requestAnimationFrame(tick);
        } else {
          this.rafId = null;
        }
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _draw(progress) {
      const canvas = this.canvas;
      const ctx = this.ctx;
      const dpr = window.devicePixelRatio || 1;
      const cssW = canvas.clientWidth || 256;
      const cssH = canvas.clientHeight || 236;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const cx = cssW / 2;
      const cy = cssH / 2 + 2;
      const maxR = Math.min(cssW, cssH) * 0.34;
      const isEnemy = this.faction === 'enemy';
      const accent = isEnemy ? '#ef4444' : '#22bbff';
      const fillCol = isEnemy ? 'rgba(220, 38, 38, 0.28)' : 'rgba(34, 187, 255, 0.24)';
      const dotCol = isEnemy ? '#fca5a5' : '#ffd000';

      const angleOf = (i) => -Math.PI / 2 + (i * Math.PI * 2) / 6;

      // 1. 外圈旋转虚线战术环
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.pulsePhase * 0.16);
      ctx.beginPath();
      ctx.arc(0, 0, maxR + 12, 0, Math.PI * 2);
      ctx.strokeStyle = isEnemy ? 'rgba(220, 38, 38, 0.22)' : 'rgba(255, 255, 255, 0.10)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 8]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 2. 四层同心六边形标尺网格 (25 / 50 / 75 / 100)
      for (const ratio of [0.25, 0.5, 0.75, 1.0]) {
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const ang = angleOf(i);
          const x = cx + Math.cos(ang) * maxR * ratio;
          const y = cy + Math.sin(ang) * maxR * ratio;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = ratio === 1 ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.09)';
        ctx.lineWidth = ratio === 1 ? 1.2 : 1;
        ctx.stroke();
      }

      // 3. 6 条轴线
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        const ang = angleOf(i);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(ang) * maxR, cy + Math.sin(ang) * maxR);
        ctx.stroke();
      }

      // 4. 扫频六边形呼吸波（极克制科技动效）
      const waveFrac = ((this.pulsePhase * 0.25) % 1);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = angleOf(i);
        const x = cx + Math.cos(ang) * maxR * waveFrac;
        const y = cy + Math.sin(ang) * maxR * waveFrac;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = isEnemy
        ? `rgba(239, 68, 68, ${((1 - waveFrac) * 0.26).toFixed(3)})`
        : `rgba(34, 187, 255, ${((1 - waveFrac) * 0.24).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      // 5. 实际数值六边形多边形（带发光描边）
      const pts = [];
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = angleOf(i);
        const r = maxR * (Math.max(8, this.currentVals[i]) / 100);
        const x = cx + Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r;
        pts.push({ x, y, val: Math.round(this.currentVals[i]), ang });
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = fillCol;
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.stroke();

      // 6. 顶点亮标与外围属性名称+数值
      for (let i = 0; i < 6; i++) {
        const p = pts[i];
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = dotCol;
        ctx.fill();

        const lx = cx + Math.cos(p.ang) * (maxR + 24);
        const ly = cy + Math.sin(p.ang) * (maxR + 22);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '600 10.5px "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(this.labels[i], lx, ly - 6);
        ctx.font = '700 11px "Cascadia Code", Consolas, monospace';
        ctx.fillStyle = accent;
        ctx.fillText(String(p.val), lx, ly + 7);
      }

      // 中心微弱十字准星
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillRect(cx - 1.5, cy - 1.5, 3, 3);
    }
  }

  // ======================== 干员与敌人库界面控制器 ========================
  class PRTSRosterUI {
    constructor(app) {
      this.app = app;
      this.filter = 'all'; // 'all' | 'player' | 'enemy'
      this.search = '';
      this.selectedId = null;
      this.radar = new HexagonRadar($('roster-hex-canvas'));

      // 部署弹窗「从库中现选」状态
      this.pickerFilter = 'all';
      this.pickerSearch = '';

      this._bindEvents();
    }

    openLibrary(initialFilter) {
      if (initialFilter) this.filter = initialFilter;
      $('modal-roster').classList.remove('hidden');
      this._syncFilterPills();
      this.renderLibrary(true);
    }

    closeLibrary() {
      this.radar.stop();
      $('modal-roster').classList.add('hidden');
    }

    getRoster() {
      if (!this.app.workspace) return [];
      this.app.workspace.roster = this.app.workspace.roster || [];
      return this.app.workspace.roster;
    }

    renderLibrary(fromZeroAnim) {
      const roster = this.getRoster();
      const kw = (this.search || '').trim().toLowerCase();
      const list = roster.filter((item) => {
        if (this.filter !== 'all' && item.faction !== this.filter) return false;
        if (kw && !(`${item.name} ${item.tag} ${item.arts?.name || ''}`).toLowerCase().includes(kw)) return false;
        return true;
      });

      const listEl = $('roster-list');
      listEl.innerHTML = '';

      if (list.length === 0) {
        listEl.innerHTML = '<div class="roster-empty-mini">暂无匹配档案<br/>可点击上方「+ 新建档案」或「导入 Excel」</div>';
        this.selectedId = null;
        this._renderDetailEmpty();
        return;
      }

      if (!this.selectedId || !list.some((x) => x.id === this.selectedId)) {
        this.selectedId = list[0].id;
      }

      list.forEach((item) => {
        const isSel = item.id === this.selectedId;
        const card = document.createElement('div');
        card.className = `roster-card ${item.faction} ${isSel ? 'selected' : ''}`;
        card.innerHTML = `
          <img src="${item.avatar}" alt="" />
          <div class="rc-info">
            <div class="rc-name-row">
              <strong>${this._esc(item.name)}</strong>
              <span class="rc-badge ${item.faction}">${item.faction === 'enemy' ? '敌方' : '干员'}</span>
            </div>
            <div class="rc-tag">${this._esc(item.tag || '')}</div>
            <div class="rc-stats">HP ${item.maxHp} · SP ${item.maxSp} · 机动 ${item.mobility} · ${item.range || 3}格</div>
          </div>
        `;
        card.addEventListener('click', () => {
          this.selectedId = item.id;
          this.renderLibrary(false);
        });
        listEl.appendChild(card);
      });

      const current = list.find((x) => x.id === this.selectedId);
      if (current) this._renderDetail(current, Boolean(fromZeroAnim));
    }

    _renderDetailEmpty() {
      this.radar.stop();
      $('roster-detail-content').classList.add('hidden');
      $('roster-detail-empty').classList.remove('hidden');
    }

    _renderDetail(entry, fromZero) {
      $('roster-detail-empty').classList.add('hidden');
      $('roster-detail-content').classList.remove('hidden');

      const isEnemy = entry.faction === 'enemy';
      $('rd-avatar').src = entry.avatar;
      $('rd-avatar').className = `rd-avatar ${entry.faction}`;
      $('rd-name').textContent = entry.name;
      const fTag = $('rd-faction');
      fTag.textContent = isEnemy ? 'HOSTILE // 敌方目标' : 'RHODES // 罗德岛干员';
      fTag.className = `faction-tag ${entry.faction}`;
      $('rd-tag').textContent = entry.tag || (isEnemy ? '敌方单位' : '罗德岛干员');

      const inf = global.PRTSRules.getInfectionStage(entry.infection);
      const infEl = $('rd-infection');
      infEl.textContent = `源石 ${entry.infection ?? 0}% · ${inf.label}`;
      infEl.className = `stage-pill ${inf.cls}`;

      // 若当前正处于战斗地图内，显示一键部署按钮
      $('btn-rd-deploy').classList.toggle('hidden', this.app.view !== 'battle');

      // 播放动态六边形雷达图动画！
      this.radar.animateTo(entry, fromZero);

      // 战斗面板属性网格
      const rt = global.PRTSRules.getEffectiveRangeType(entry) === 'melee' ? '近战' : '远程/术式';
      const stats = [
        ['血量 HP', entry.maxHp, 'hp'],
        ['技力 SP', entry.maxSp > 0 ? entry.maxSp : '—', 'sp'],
        ['行动 AP', entry.maxAp, 'ap'],
        ['先攻机动', entry.mobility, ''],
        ['物理攻上限', entry.atk, ''],
        ['术式攻上限', entry.artsAtk, ''],
        ['基础护甲', entry.armor, ''],
        ['法术抗性', entry.res, ''],
        ['闪避值', entry.dodge, ''],
        ['招架反击', entry.parry, ''],
        ['幸运值', entry.luck, ''],
        ['攻击范围', `${entry.range || 3}格(${rt})`, '']
      ];
      $('rd-stat-grid').innerHTML = stats.map(([k, v, cls]) => `
        <div class="rd-stat-box ${cls}">
          <span>${k}</span>
          <strong>${v}</strong>
        </div>
      `).join('');

      // 基础四项 & 心智四项展示
      const bs = entry.baseStats || {};
      const endV = bs.endurance ?? Math.min(93, (Number(entry.maxHp) || 20) * 2);
      const strV = bs.strength ?? Math.min(93, Math.max(30, (Number(entry.atk) || 5) * 10 + 5));
      const mobV = bs.mobility ?? (Number(entry.mobility) || 50);
      const willV = bs.will ?? Math.min(93, Math.max(30, (Number(entry.res) || 2) * 15 + 15));
      const eduV = bs.edu ?? 60;
      const iqV = bs.iq ?? 60;
      const charmV = bs.charm ?? 60;
      const artsV = bs.arts ?? Math.min(93, (Number(entry.maxSp) || 0) * 5);

      $('rd-base-attrs').innerHTML = [
        ['生理耐受', endV], ['物理强度', strV], ['战场机动', mobV], ['精神意志', willV]
      ].map(([k, v]) => `<div class="rd-mini-attr"><span>${k}</span><strong>${v}</strong></div>`).join('');

      $('rd-mind-attrs').innerHTML = [
        ['教育', eduV], ['智商', iqV], ['个人魅力', charmV], ['源石适应', artsV]
      ].map(([k, v]) => `<div class="rd-mini-attr"><span>${k}</span><strong>${v}</strong></div>`).join('');

      // 源石技艺三词条展示
      const arts = entry.arts || {};
      const hasArts = arts.name || arts.premise || arts.effect || arts.overload;
      const artsBox = $('rd-arts-box');
      if (hasArts) {
        artsBox.innerHTML = `
          <div class="rd-arts-name">${this._esc(arts.name || '未命名源石技艺')}</div>
          ${arts.premise ? `<div class="rd-clause"><span>前提</span><p>${this._esc(arts.premise)}</p></div>` : ''}
          ${arts.effect ? `<div class="rd-clause"><span>效果</span><p>${this._esc(arts.effect)}</p></div>` : ''}
          ${arts.overload ? `<div class="rd-clause overload"><span>强化</span><p>${this._esc(arts.overload)}</p></div>` : ''}
        `;
      } else {
        artsBox.innerHTML = '<div class="rd-muted-tip">无登记源石技艺（物理 / 战术特化单位）</div>';
      }

      // 战技栏位展示（V2.0 5 栏位）
      const skills = entry.skills || [];
      const skBox = $('rd-skills-box');
      if (skills.length > 0) {
        skBox.innerHTML = skills.slice(0, 5).map((s, idx) => `
          <div class="rd-skill-row">
            <span class="rd-skill-idx">0${idx + 1}</span>
            <span>${this._esc(s)}</span>
          </div>
        `).join('');
      } else {
        skBox.innerHTML = '<div class="rd-muted-tip">暂未装配专精战技</div>';
      }

      // 人物卡专精与熟练技能徽章
      const notable = Array.isArray(entry.notableSkills) ? entry.notableSkills : [];
      const notableWrap = $('rd-notable-wrap');
      if (notable.length > 0) {
        notableWrap.classList.remove('hidden');
        $('rd-notable-skills').innerHTML = notable.map((s) => `
          <span class="notable-skill-pill"><em>${this._esc(s.name)}</em><strong>${s.val}</strong></span>
        `).join('');
      } else {
        notableWrap.classList.add('hidden');
      }

      $('rd-notes').textContent = entry.notes || '无附加档案备注';
    }

    // ======================== 地图内部署弹窗「从库中现选」 ========================
    renderDeployPicker() {
      const roster = this.getRoster();
      const kw = (this.pickerSearch || '').trim().toLowerCase();
      const list = roster.filter((item) => {
        if (this.pickerFilter !== 'all' && item.faction !== this.pickerFilter) return false;
        if (kw && !(`${item.name} ${item.tag}`).toLowerCase().includes(kw)) return false;
        return true;
      });

      const grid = $('deploy-picker-grid');
      grid.innerHTML = '';

      if (list.length === 0) {
        grid.innerHTML = '<div class="roster-empty-mini">档案库中暂无匹配单位，可切换「现场自创」或「导入 Excel」</div>';
        return;
      }

      list.forEach((entry) => {
        const rt = global.PRTSRules.getEffectiveRangeType(entry) === 'melee' ? '近战' : '远程';
        const card = document.createElement('div');
        card.className = `picker-card ${entry.faction}`;
        card.innerHTML = `
          <div class="pk-top">
            <img src="${entry.avatar}" alt="" />
            <div class="pk-meta">
              <div class="pk-name">${this._esc(entry.name)}</div>
              <div class="pk-tag">${this._esc(entry.tag || '')}</div>
              <div class="pk-nums">HP ${entry.maxHp}${entry.maxSp > 0 ? ` · SP ${entry.maxSp}` : ''} · 机动 ${entry.mobility} · ${entry.range}格${rt}</div>
            </div>
          </div>
          <div class="pk-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-pk="view">看六维档案</button>
            <button type="button" class="btn btn-yellow btn-sm" data-pk="deploy">+ 部署上场</button>
          </div>
        `;
        card.querySelector('[data-pk="view"]').addEventListener('click', () => {
          this.selectedId = entry.id;
          $('modal-unit').classList.add('hidden');
          this.openLibrary('all');
        });
        card.querySelector('[data-pk="deploy"]').addEventListener('click', () => {
          this.app.deployFromRoster(entry);
        });
        grid.appendChild(card);
      });
    }

    _syncFilterPills() {
      $('roster-filter-bar').querySelectorAll('[data-rf]').forEach((b) => {
        b.classList.toggle('active', b.dataset.rf === this.filter);
      });
    }

    _bindEvents() {
      // 打开档案库入口（地图档案馆首页 + 战斗界面顶栏 + 部署弹窗快捷入口）
      $('btn-fm-open-roster').addEventListener('click', () => this.openLibrary('all'));
      $('btn-battle-open-roster').addEventListener('click', () => this.openLibrary('all'));
      $('btn-picker-open-roster').addEventListener('click', () => {
        $('modal-unit').classList.add('hidden');
        this.openLibrary('all');
      });

      $('btn-close-roster').addEventListener('click', () => this.closeLibrary());
      $('modal-roster').addEventListener('mousedown', (e) => {
        if (e.target === $('modal-roster')) this.closeLibrary();
      });

      // 筛选与搜索
      $('roster-filter-bar').querySelectorAll('[data-rf]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.filter = btn.dataset.rf;
          this._syncFilterPills();
          this.renderLibrary(false);
        });
      });
      $('roster-search').addEventListener('input', (e) => {
        this.search = e.target.value;
        this.renderLibrary(false);
      });

      // 下载标准 Excel 模板
      $('btn-roster-dl-tpl').addEventListener('click', () => {
        global.PRTSExcel.downloadExcelTemplate();
        this.app.ui.toast('已下载标准 Excel 模板 (.xlsx)，填好后可直接导入！', 'success');
      });

      // 导入人物卡 / Excel (.xlsm / .xlsx / .csv，支持一次多选多张人物卡！)
      const handleExcelImport = async (e) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        try {
          const imported = await global.PRTSExcel.importFilesToRoster(files);
          if (imported.length === 0) {
            this.app.ui.toast('未在表格中解析到有效角色（支持《星版源石纪元全自动卡 .xlsm》或含「名称」列的批量表）', 'warn');
          } else {
            this.app.addRosterEntries(imported);
            const opCount = imported.filter((x) => x.faction === 'player').length;
            const enCount = imported.filter((x) => x.faction === 'enemy').length;
            this.selectedId = imported[0].id;
            this.renderLibrary(true);
            this.renderDeployPicker();
            const cardNames = imported.slice(0, 3).map((x) => x.name).join('、') + (imported.length > 3 ? ' 等' : '');
            this.app.ui.toast(`导入成功！共 ${imported.length} 份档案（${cardNames} · 干员 ${opCount} / 敌人 ${enCount}）`, 'success');
          }
        } catch (err) {
          console.error(err);
          this.app.ui.toast(`表格导入失败：${err.message || '请检查文件格式'}`, 'danger');
        }
        e.target.value = '';
      };
      $('input-roster-excel').addEventListener('change', handleExcelImport);
      $('input-picker-excel').addEventListener('change', handleExcelImport);

      // 档案库内的新建 / 编辑 / 删除 / 部署
      $('btn-roster-new').addEventListener('click', () => {
        this.app.ui.openUnitModal(null, { targetMode: 'roster' });
      });

      $('btn-rd-deploy').addEventListener('click', () => {
        const entry = this.getRoster().find((x) => x.id === this.selectedId);
        if (!entry) return;
        this.app.deployFromRoster(entry);
      });

      $('btn-rd-edit').addEventListener('click', () => {
        const entry = this.getRoster().find((x) => x.id === this.selectedId);
        if (!entry) return;
        this.app.ui.openUnitModal(entry, { targetMode: 'roster' });
      });

      $('btn-rd-delete').addEventListener('click', () => {
        const entry = this.getRoster().find((x) => x.id === this.selectedId);
        if (!entry) return;
        if (!confirm(`确认从档案库删除【${entry.name}】？`)) return;
        this.app.deleteRosterEntry(entry.id);
        this.selectedId = null;
        this.renderLibrary(true);
      });

      // 部署弹窗现选区的筛选与搜索
      $('picker-filter-bar').querySelectorAll('[data-pf]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.pickerFilter = btn.dataset.pf;
          $('picker-filter-bar').querySelectorAll('[data-pf]').forEach((b) => {
            b.classList.toggle('active', b.dataset.pf === this.pickerFilter);
          });
          this.renderDeployPicker();
        });
      });

      $('picker-search').addEventListener('input', (e) => {
        this.pickerSearch = e.target.value;
        this.renderDeployPicker();
      });
    }

    _esc(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  }

  global.PRTSRosterUI = PRTSRosterUI;
})(window);
