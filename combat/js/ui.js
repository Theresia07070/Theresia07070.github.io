/**
 * PRTS UI 交互与弹窗管理模块 (V3 地图库 + 即时防卫选择 + 敌方AI判定)
 */
(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);

  class PRTSUI {
    constructor(app) {
      this.app = app;
      this.inspectorUnitId = null;
      this.pendingAttack = null;
      this.pendingDefense = null;
      this.dmgMode = 'raw';
      this.formFaction = 'player';
      this.formAvatarData = null;
      this.avatarCycleIdx = 0;
      this.introTimers = [];
      this.contextCell = null;

      // 文件管理器 UI 状态
      this.selectedFolderId = 'ALL'; // 'ALL' | folderId
      this.fmSearch = '';
      this.newMapBgData = null;
      this.pendingUnsavedCallback = null;

      // 即时防卫浮窗状态与 AI 衔接数据
      this.defPopState = null; // { src, dst, anchor, pinned }
      this.pointerOverDefPop = false;
      this.pendingAIAttack = null; // { enemyId, targetId, attackResult }
      this.pendingAttackResult = null;
      this.pendingDefMeta = null;
      this.popModDelta = 0;
      this.popAutoMod = 0;
      this.popUserPickedCheck = false;
      this.popCheckOptions = [];

      this._bindFileManagerUI();
      this._bindInitiativeScroll();
      this._bindDefensePopover();
      this._bindInspector();
      this._bindCellMenu();
      this._bindUnitModal();
      this._bindDamageModal();
      this._bindDiceDrawer();
      this._bindGeneralModals();
    }

    // ========================================================================
    // 1. 罗德岛经典标志开幕动画
    // ========================================================================
    playIntro() {
      this._clearIntroTimers();
      const overlay = $('intro-overlay');
      const statusEl = $('intro-status');
      const svgWrap = overlay.querySelector('.ri-emblem-wrap');
      const brandEl = overlay.querySelector('.intro-brand');

      overlay.classList.remove('hidden', 'fade-out');
      svgWrap.innerHTML = svgWrap.innerHTML;
      const bar = overlay.querySelector('.intro-progress-bar');
      if (bar) {
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = '';
      }
      brandEl.querySelectorAll('.intro-en, .intro-sub-en').forEach((el) => {
        el.style.animation = 'none';
        void el.offsetWidth;
        el.style.animation = '';
      });

      statusEl.textContent = 'INITIALIZING NEURAL LINK...';
      this.introTimers.push(setTimeout(() => {
        statusEl.textContent = 'MOUNTING PRTS TACTICAL ARCHIVES...';
      }, 850));
      this.introTimers.push(setTimeout(() => {
        statusEl.textContent = 'ARCHIVE READY // WELCOME, DOCTOR.';
      }, 1700));
      this.introTimers.push(setTimeout(() => {
        this.dismissIntro();
      }, 2450));
    }

    dismissIntro() {
      this._clearIntroTimers();
      const overlay = $('intro-overlay');
      if (overlay.classList.contains('hidden')) return;
      overlay.classList.add('fade-out');
      setTimeout(() => overlay.classList.add('hidden'), 560);
    }

    _clearIntroTimers() {
      this.introTimers.forEach((t) => clearTimeout(t));
      this.introTimers = [];
    }

    // ========================================================================
    // 2. 视图切换与文件管理器渲染
    // ========================================================================
    showFileManager() {
      this.closeInspector();
      this.closeCellMenu();
      this.hideDefensePopover();
      $('battle-view').classList.add('hidden');
      $('file-manager-view').classList.remove('hidden');
      this.renderFileManager();
    }

    showBattleView() {
      $('file-manager-view').classList.add('hidden');
      $('battle-view').classList.remove('hidden');
      this.updateBattleDocHeader();
    }

    updateBattleDocHeader() {
      const map = this.app.getActiveMapRecord();
      const folder = map ? this.app.workspace.folders.find((f) => f.id === map.folderId) : null;
      $('active-folder-name').textContent = folder ? folder.name : '未分类';
      $('active-map-name').textContent = map ? map.name : '未命名地图';

      const pill = $('dirty-indicator');
      if (this.app.isDirty) {
        pill.textContent = '● 未保存';
        pill.className = 'dirty-pill dirty';
      } else {
        pill.textContent = '✓ 已保存';
        pill.className = 'dirty-pill saved';
      }
    }

    renderFileManager() {
      const ws = this.app.workspace;
      if (!ws) return;

      // 左侧文件夹列表
      const folderList = $('fm-folder-list');
      folderList.innerHTML = '';

      const allItem = document.createElement('div');
      allItem.className = `fm-folder-item ${this.selectedFolderId === 'ALL' ? 'active' : ''}`;
      allItem.innerHTML = `
        <div class="fm-folder-left">
          <span class="fm-folder-icon">◈</span>
          <span class="fm-folder-name">全部战术地图</span>
        </div>
        <div class="fm-folder-right">
          <span class="fm-folder-count">${ws.maps.length}</span>
        </div>
      `;
      allItem.addEventListener('click', () => {
        this.selectedFolderId = 'ALL';
        this.renderFileManager();
      });
      folderList.appendChild(allItem);

      ws.folders.forEach((fld) => {
        const count = ws.maps.filter((m) => m.folderId === fld.id).length;
        const row = document.createElement('div');
        row.className = `fm-folder-item ${this.selectedFolderId === fld.id ? 'active' : ''}`;
        row.innerHTML = `
          <div class="fm-folder-left">
            <span class="fm-folder-icon">▸</span>
            <span class="fm-folder-name" title="${this._escape(fld.name)}">${this._escape(fld.name)}</span>
          </div>
          <div class="fm-folder-right">
            <div class="fm-folder-ops">
              <button class="fm-op-btn" data-act="rename" title="重命名文件夹">✎</button>
              <button class="fm-op-btn danger" data-act="delete" title="删除文件夹">✕</button>
            </div>
            <span class="fm-folder-count">${count}</span>
          </div>
        `;
        row.addEventListener('click', (e) => {
          const op = e.target.closest('.fm-op-btn');
          if (op) {
            e.stopPropagation();
            if (op.dataset.act === 'rename') {
              const next = prompt('请输入新的文件夹名称：', fld.name);
              if (next && next.trim()) this.app.renameFolder(fld.id, next.trim());
            } else if (op.dataset.act === 'delete') {
              const deleted = this.app.deleteFolder(fld.id);
              if (deleted) {
                if (this.selectedFolderId === fld.id) this.selectedFolderId = 'ALL';
                this.renderFileManager();
              }
            }
            return;
          }
          this.selectedFolderId = fld.id;
          this.renderFileManager();
        });
        folderList.appendChild(row);
      });

      // 右侧当前文件夹标题与地图网格
      const activeFolder = ws.folders.find((f) => f.id === this.selectedFolderId);
      $('fm-current-folder-name').textContent = activeFolder ? activeFolder.name : '全部战术地图';

      const kw = (this.fmSearch || '').trim().toLowerCase();
      const filtered = ws.maps.filter((m) => {
        if (this.selectedFolderId !== 'ALL' && m.folderId !== this.selectedFolderId) return false;
        if (kw && !(m.name || '').toLowerCase().includes(kw)) return false;
        return true;
      }).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

      $('fm-map-count').textContent = `${filtered.length} 份地图`;

      const grid = $('fm-map-grid');
      grid.innerHTML = '';

      if (filtered.length === 0) {
        grid.innerHTML = `
          <div class="fm-empty">
            <div>该文件夹下暂无战术地图</div>
            <button id="btn-fm-empty-create" class="btn btn-yellow btn-sm">+ 在此新建地图</button>
          </div>
        `;
        $('btn-fm-empty-create').addEventListener('click', () => this.openNewMapModal());
        return;
      }

      filtered.forEach((m) => {
        const st = m.state || {};
        const unitCount = (st.units || []).length;
        const terrainCount = Object.keys(st.terrains || {}).length;
        const folderObj = ws.folders.find((f) => f.id === m.folderId);
        const timeStr = m.updatedAt ? new Date(m.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

        const card = document.createElement('div');
        card.className = 'fm-map-card';
        card.innerHTML = `
          <div class="fm-card-thumb" title="双击进入战场">
            ${st.backgroundImage
              ? `<img src="${st.backgroundImage}" alt="" />`
              : `<div class="fm-blueprint-thumb"><span>PRTS BLUEPRINT</span><small>罗德岛默认战术蓝图</small></div>`
            }
            <div class="fm-thumb-badges">
              <span class="fm-badge">单位 ${unitCount}</span>
              <span class="fm-badge">要素 ${terrainCount}</span>
              <span class="fm-badge">R${st.round || 1}</span>
            </div>
          </div>
          <div class="fm-card-info">
            <div class="fm-card-title" title="${this._escape(m.name)}">${this._escape(m.name)}</div>
            <div class="fm-card-meta">
              <span>${this._escape(folderObj ? folderObj.name : '未分类')}</span>
              <span>${timeStr}</span>
            </div>
            <div class="fm-card-actions">
              <button class="btn btn-yellow btn-sm" data-act="open">进入战场</button>
              <button class="btn btn-ghost btn-sm" data-act="rename" title="重命名地图">改名</button>
              <button class="btn btn-danger-ghost btn-sm" data-act="delete" title="删除地图">删</button>
            </div>
          </div>
        `;

        card.querySelector('.fm-card-thumb').addEventListener('dblclick', () => this.app.openMap(m.id));
        card.querySelector('[data-act="open"]').addEventListener('click', () => this.app.openMap(m.id));
        card.querySelector('[data-act="rename"]').addEventListener('click', () => {
          const next = prompt('请输入新的地图名称：', m.name);
          if (next && next.trim()) this.app.renameMap(m.id, next.trim());
        });
        card.querySelector('[data-act="delete"]').addEventListener('click', () => {
          if (confirm(`确认永久删除地图【${m.name}】？`)) this.app.deleteMap(m.id);
        });
        grid.appendChild(card);
      });
    }

    openNewMapModal() {
      this.newMapBgData = null;
      $('nm-name').value = '';
      $('nm-with-demo').checked = false;
      $('nm-bg-preview').innerHTML = '默认战术蓝图';
      $('btn-nm-clear-bg').classList.add('hidden');

      const sel = $('nm-folder');
      sel.innerHTML = '';
      this.app.workspace.folders.forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = f.name;
        if (f.id === this.selectedFolderId) opt.selected = true;
        sel.appendChild(opt);
      });

      $('modal-new-map').classList.remove('hidden');
      setTimeout(() => $('nm-name').focus(), 40);
    }

    openSaveAsModal() {
      const cur = this.app.getActiveMapRecord();
      $('sa-name').value = cur ? `${cur.name} - 副本` : '新战局副本';
      const sel = $('sa-folder');
      sel.innerHTML = '';
      this.app.workspace.folders.forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = f.name;
        if (cur && f.id === cur.folderId) opt.selected = true;
        sel.appendChild(opt);
      });
      $('modal-save-as').classList.remove('hidden');
      setTimeout(() => { $('sa-name').focus(); $('sa-name').select(); }, 40);
    }

    openUnsavedModal(onProceed) {
      const cur = this.app.getActiveMapRecord();
      $('unsaved-msg').textContent = `当前地图【${cur ? cur.name : '未命名'}】存在尚未保存的更改，离开后将丢失本次未保存进度。是否先保存？`;
      this.pendingUnsavedCallback = onProceed;
      $('modal-unsaved').classList.remove('hidden');
    }

    _bindFileManagerUI() {
      $('btn-fm-replay-intro').addEventListener('click', () => this.playIntro());

      $('btn-fm-new-folder').addEventListener('click', () => {
        const name = prompt('请输入新文件夹名称：', '新战役章节');
        if (name && name.trim()) {
          const created = this.app.createFolder(name.trim());
          this.selectedFolderId = created.id;
          this.renderFileManager();
        }
      });

      $('btn-fm-new-map').addEventListener('click', () => this.openNewMapModal());

      $('fm-search').addEventListener('input', (e) => {
        this.fmSearch = e.target.value;
        this.renderFileManager();
      });

      $('input-fm-import-json').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(reader.result);
            const loadedState = parsed.state || parsed;
            if (!Array.isArray(loadedState.units)) throw new Error('Invalid format');
            const name = parsed.mapName || file.name.replace(/\.json$/i, '');
            const folderId = this.selectedFolderId !== 'ALL' ? this.selectedFolderId : this.app.workspace.folders[0].id;
            const rec = this.app.createMapRecord(name, folderId, loadedState);
            this.renderFileManager();
            this.toast(`已导入战局【${rec.name}】到当前文件夹`, 'success');
          } catch (_) {
            this.toast('战局 JSON 文件格式无效', 'danger');
          }
        };
        reader.readAsText(file);
        e.target.value = '';
      });

      // 新建地图弹窗事件
      $('nm-bg-file').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const dataUrl = await global.PRTSStorage.readImageAsDataURL(file, 2600);
          this.newMapBgData = dataUrl;
          $('nm-bg-preview').innerHTML = `<img src="${dataUrl}" alt="" />`;
          $('btn-nm-clear-bg').classList.remove('hidden');
        } catch (_) {
          this.toast('底图读取失败', 'danger');
        }
        e.target.value = '';
      });

      $('btn-nm-clear-bg').addEventListener('click', () => {
        this.newMapBgData = null;
        $('nm-bg-preview').innerHTML = '默认战术蓝图';
        $('btn-nm-clear-bg').classList.add('hidden');
      });

      $('form-new-map').addEventListener('submit', (e) => {
        e.preventDefault();
        const name = $('nm-name').value.trim() || '新建战术地图';
        const folderId = $('nm-folder').value || this.app.workspace.folders[0].id;
        const withDemo = $('nm-with-demo').checked;
        const st = withDemo ? global.PRTSRules.createDemoState() : global.PRTSRules.createBlankBattleState(this.newMapBgData);
        if (this.newMapBgData) st.backgroundImage = this.newMapBgData;
        const rec = this.app.createMapRecord(name, folderId, st);
        $('modal-new-map').classList.add('hidden');
        this.app.openMap(rec.id);
      });

      // 另存为弹窗
      $('form-save-as').addEventListener('submit', (e) => {
        e.preventDefault();
        const name = $('sa-name').value.trim();
        const folderId = $('sa-folder').value;
        if (!name) return;
        this.app.saveAsMap(name, folderId);
        $('modal-save-as').classList.add('hidden');
      });

      // 未保存自动提示弹窗
      $('btn-unsaved-cancel').addEventListener('click', () => {
        this.pendingUnsavedCallback = null;
        $('modal-unsaved').classList.add('hidden');
      });
      $('btn-unsaved-discard').addEventListener('click', () => {
        const cb = this.pendingUnsavedCallback;
        this.pendingUnsavedCallback = null;
        $('modal-unsaved').classList.add('hidden');
        this.app.isDirty = false;
        if (cb) cb();
      });
      $('btn-unsaved-save').addEventListener('click', async () => {
        const cb = this.pendingUnsavedCallback;
        this.pendingUnsavedCallback = null;
        $('modal-unsaved').classList.add('hidden');
        await this.app.saveCurrentMap();
        if (cb) cb();
      });
    }

    // ========================================================================
    // 3. ★ 指向目标头像旁即时双模式大字浮窗 ★
    //    - 干员指向敌人：选择 常规攻击 / 源石技艺 / 专精战技 (同步判定 + 敌方AI随机格挡或闪避)
    //    - 敌人指向干员：干员大字自主选择 招架反击 / 闪避
    // ========================================================================
    showDefensePopover(src, dst, anchor, pinned) {
      if (this.pointerOverDefPop && !pinned && this.defPopState && this.defPopState.dst.id !== dst.id) {
        return;
      }

      const pop = $('defense-popover');
      const sameTarget = this.defPopState && !pop.classList.contains('hidden') &&
        this.defPopState.src.id === src.id && this.defPopState.dst.id === dst.id;
      const isPinned = Boolean(pinned) || (sameTarget && Boolean(this.defPopState.pinned));
      this.defPopState = { src, dst, anchor, pinned: isPinned };

      const isOperatorAct = src.faction === 'player';
      const isFriendlySupport = isOperatorAct && dst.faction === 'player';

      if (!sameTarget) {
        this.popModDelta = 0;
        this.popAutoMod = 0;
        this.popUserPickedCheck = false;

        pop.classList.toggle('operator-mode', isOperatorAct);
        $('def-pane-operator').classList.toggle('hidden', !isOperatorAct);
        $('def-pane-defense').classList.toggle('hidden', isOperatorAct);

        const distCells = Math.hypot(dst.x - src.x, dst.y - src.y);
        const rEval = global.PRTSRules.evaluateAttackRange(src, distCells);
        const warnEl = $('def-pop-range-warn');
        if (rEval.status === 'ok' || isFriendlySupport) {
          warnEl.classList.add('hidden');
        } else {
          warnEl.classList.remove('hidden', 'out');
          if (rEval.status === 'out') warnEl.classList.add('out');
          warnEl.textContent = `${rEval.label}：${rEval.detail}`;
        }

        const actingUnit = isOperatorAct ? src : dst;
        this._renderPopResourceStrip(actingUnit);
        this._populatePopCheckControl(actingUnit, isOperatorAct ? 'basic' : 'parry', '');

        if (isOperatorAct) {
          const autoInfo = global.PRTSRules.computeAttackAutoMod(src, dst, distCells, 'basic', this.app.state);
          this.popAutoMod = autoInfo.autoMod || 0;
          this._refreshPopModUI(autoInfo.modNotes);

          $('def-pop-tag').textContent = isFriendlySupport ? '友方支援' : '干员进攻';
          $('def-pop-target').textContent = `${src.name} → ${dst.name}`;

          const hasArts = (Number(src.maxSp) || 0) > 0 || Boolean(src.arts && (src.arts.name || src.arts.effect));
          const curSp = Number(src.sp) || 0;
          const topGrid = pop.querySelector('.op-act-top');
          topGrid.classList.toggle('no-arts', !hasArts);

          $('btn-op-arts-basic').classList.toggle('hidden', !hasArts);
          $('btn-op-arts-full').classList.toggle('hidden', !hasArts);
          $('btn-op-direct-heal').classList.toggle('hidden', !isFriendlySupport);

          if (hasArts) {
            const artsLabel = (src.arts && src.arts.name) ? src.arts.name.slice(0, 6) : '源石技艺';
            const artsStat = Math.max(10, Number(src.baseStats?.arts) || ((Number(src.artsAtk) || 6) * 10));
            $('op-arts-name').textContent = artsLabel;
            $('op-arts-sub').textContent = `2AP·2SP · 适应${artsStat} (余${curSp})`;
            $('btn-op-arts-basic').disabled = curSp < 2;
            $('btn-op-arts-full').disabled = curSp < 4;
          }

          // 动态渲染该干员的 1~5 个专精战技
          const skListEl = $('op-skills-list');
          skListEl.innerHTML = '';
          const skills = Array.isArray(src.skills) ? src.skills.filter(Boolean) : [];
          if (skills.length === 0) {
            skListEl.innerHTML = '<div class="op-skills-empty">未装配战技（可点常规攻击 / 源石技艺，或右键编辑添加战技）</div>';
          } else {
            skills.slice(0, 5).forEach((skText, idx) => {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'op-skill-btn';
              btn.title = skText;
              const shortTitle = skText.split(/[:：]/)[0];
              btn.innerHTML = `<span class="op-sk-idx">0${idx + 1}</span><span class="op-sk-txt">${this._escape(shortTitle)}</span>`;
              btn.addEventListener('click', () => {
                this._executeOperatorAction({ type: 'skill', skillIndex: idx, skillText: skText });
              });
              skListEl.appendChild(btn);
            });
          }
          this._syncPopCheckLabels();
        } else {
          // ---- 模式 A：操控敌人指向干员 -> 干员头像旁大字自主选择招架反击 / 闪避 / 受击源石技艺 ----
          const defAuto = (dst.statuses || []).includes('suppressed') ? -1 : 0;
          this.popAutoMod = defAuto;
          this._refreshPopModUI(defAuto < 0 ? ['受击者压制(惩罚骰)'] : []);

          $('def-pop-tag').textContent = dst.faction === 'player' ? '干员受击应对' : '目标受击应对';
          $('def-pop-target').textContent = dst.name;
          $('btn-def-ai').classList.toggle('hidden', dst.faction !== 'enemy');

          const artsObj = dst.arts || {};
          const artsTxt = `${artsObj.name || ''} ${artsObj.premise || ''} ${artsObj.effect || ''} ${artsObj.overload || ''}`;
          const hasReactiveArts = ((Number(dst.maxSp) || 0) > 0 || Boolean(artsObj.name || artsObj.effect)) &&
            Boolean(artsObj.name || artsObj.effect) &&
            /(受击|受到攻击|来袭|被.*击|接触到攻击|防御|招架|格挡|闪避|反击|护盾|屏障|抵挡|反震|弹反)/.test(artsTxt);
          const raBox = $('def-reactive-arts-box');
          raBox.classList.toggle('hidden', !hasReactiveArts);
          if (hasReactiveArts) {
            const curSp = Number(dst.sp) || 0;
            const artsStat = Math.max(10, Number(dst.baseStats?.arts) || ((Number(dst.artsAtk) || 6) * 10));
            $('def-ra-name').textContent = artsObj.name || '受击源石技艺';
            const snippet = [artsObj.premise ? `前提:${artsObj.premise}` : '', artsObj.effect || ''].filter(Boolean).join(' ｜ ');
            $('def-ra-desc').textContent = snippet;
            $('def-ra-basic-sub').textContent = `2 SP · 适应${artsStat} (余${curSp})`;
            $('def-ra-full-sub').textContent = `4 SP · 强化 (余${curSp})`;
            $('btn-def-arts-basic').disabled = curSp < 2;
            $('btn-def-arts-full').disabled = curSp < 4;
            $('chk-def-arts-parry').checked = /招架|格挡|防御判定|优势/.test(`${artsObj.effect || ''} ${artsObj.premise || ''}`);
          }
          this._syncPopCheckLabels();
        }

        pop.classList.remove('hidden');
      }

      this._placeDefensePopover(pop, anchor, isOperatorAct);
    }

    _renderPopResourceStrip(unit) {
      const strip = $('pop-res-strip');
      if (!strip || !unit) return;
      const luck = Number(unit.luck) || 0;
      const spirit = Number(unit.spiritPts) || 0;
      const orig = Number(unit.originiumPts) || 0;
      const sp = Number(unit.sp) || 0;
      const maxSp = Number(unit.maxSp) || 0;
      const pills = [
        `<span class="pop-res-pill spirit" title="战斗/格挡失败+1；每3点可改判常规/战技/防御失败">战意 ${spirit}</span>`,
        `<span class="pop-res-pill orig" title="施法失败+1；每3点(巨兽2点)可改判源石技艺失败词条">源能 ${orig}</span>`,
        `<span class="pop-res-pill luck" title="1:1补差挽救1~8点内的非大失败检定">幸运 ${luck}</span>`
      ];
      if (maxSp > 0) {
        pills.unshift(`<span class="pop-res-pill">技力 ${sp}/${maxSp}</span>`);
      }
      strip.innerHTML = pills.join('');
      strip.classList.remove('hidden');
    }

    _populatePopCheckControl(unit, modeHint, hintText) {
      const sel = $('pop-check-select');
      const customInp = $('pop-check-custom');
      const { options, defaultId } = global.PRTSRules.getUnitCheckOptions(unit, modeHint, hintText);
      this.popCheckOptions = options;
      sel.innerHTML = '';

      const skGroup = document.createElement('optgroup');
      skGroup.label = '技能检定';
      const attrGroup = document.createElement('optgroup');
      attrGroup.label = '属性检定';

      options.forEach((opt) => {
        const op = document.createElement('option');
        op.value = opt.id;
        op.textContent = `${opt.label} (${opt.val})`;
        if (opt.group === '技能') skGroup.appendChild(op);
        else attrGroup.appendChild(op);
      });
      if (skGroup.children.length > 0) sel.appendChild(skGroup);
      if (attrGroup.children.length > 0) sel.appendChild(attrGroup);

      const customOpt = document.createElement('option');
      customOpt.value = 'custom';
      customOpt.textContent = '自定义数值...';
      sel.appendChild(customOpt);

      if (defaultId && options.some((o) => o.id === defaultId)) {
        sel.value = defaultId;
      } else if (options.length > 0) {
        sel.value = options[0].id;
      }
      const picked = options.find((o) => o.id === sel.value);
      if (picked) customInp.value = picked.val;
      customInp.classList.add('hidden');
    }

    _readSelectedPopCheck() {
      const sel = $('pop-check-select');
      const customInp = $('pop-check-custom');
      if (!sel) return { id: '', label: '物理强度', val: 60, isCustom: false };
      if (sel.value === 'custom') {
        const v = Math.max(1, Math.min(100, Math.round(Number(customInp.value) || 50)));
        return { id: 'custom', label: `自定义(${v})`, val: v, isCustom: true };
      }
      const found = (this.popCheckOptions || []).find((o) => o.id === sel.value);
      return found ? { ...found, isCustom: false } : { id: '', label: '物理强度', val: 60, isCustom: false };
    }

    _syncPopCheckLabels() {
      if (!this.defPopState) return;
      const sel = this._readSelectedPopCheck();
      if (this.defPopState.src.faction === 'player') {
        $('op-basic-sub').textContent = `1 AP · ${sel.label} ${sel.val}`;
      } else {
        const dst = this.defPopState.dst;
        $('def-parry-val').textContent = `${sel.label} ${sel.val}`;
        const dodgeShow = sel.isCustom
          ? `自定义 ${sel.val}`
          : (sel.id === 'attr:mobility' ? `机动 ${sel.val}` : `闪避 ${dst.dodge ?? 25}`);
        $('def-dodge-val').textContent = dodgeShow;
      }
    }

    _refreshPopModUI(notes) {
      const lbl = $('pop-mod-label');
      if (!lbl) return;
      const total = Math.max(-4, Math.min(4, (this.popAutoMod || 0) + (this.popModDelta || 0)));
      const auto = this.popAutoMod || 0;
      const delta = this.popModDelta || 0;
      let txt = global.PRTSRules.formatModCount(total);
      if (auto !== 0 && delta !== 0) {
        txt = `${txt} (自${auto > 0 ? `+${auto}` : auto}/手${delta > 0 ? `+${delta}` : delta})`;
      } else if (delta !== 0) {
        txt = `${txt} (手动)`;
      } else if (auto !== 0) {
        txt = `${txt} (战场自动)`;
      }
      lbl.textContent = txt;
      lbl.className = `pop-mod-label${total > 0 ? ' pos' : total < 0 ? ' neg' : ''}`;
      lbl.title = Array.isArray(notes) && notes.length ? `自动修正：${notes.join('、')}` : '可用左右按钮自由增减奖励骰或惩罚骰';
    }

    _placeDefensePopover(pop, anchor, isOperatorAct) {
      const popW = pop.offsetWidth || (isOperatorAct ? 326 : 292);
      const popH = pop.offsetHeight || 260;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = 12;

      let left;
      if (anchor.clearLeftX != null && anchor.clearRightX != null) {
        if (anchor.preferSide === 'left') {
          left = anchor.clearLeftX - popW - 10;
          if (left < pad) left = anchor.clearRightX + 10;
        } else {
          left = anchor.clearRightX + 10;
          if (left + popW > vw - pad) left = anchor.clearLeftX - popW - 10;
        }
      } else {
        left = anchor.x + anchor.r + 10;
        if (left + popW > vw - pad) {
          left = anchor.x - anchor.r - popW - 10;
        }
      }
      left = Math.max(pad, Math.min(vw - popW - pad, left));

      let top = anchor.y - popH / 2;
      top = Math.max(112, Math.min(vh - popH - 14, top));

      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    }

    repositionDefensePopover() {
      if (!this.defPopState || this.pointerOverDefPop) return;
      const pop = $('defense-popover');
      if (pop.classList.contains('hidden')) return;
      const anchor = this.app.canvas.getUnitScreenAnchor(this.defPopState.dst);
      this.defPopState.anchor = anchor;
      this._placeDefensePopover(pop, anchor, this.defPopState.src.faction === 'player');
    }

    _executeOperatorAction(action) {
      if (!this.defPopState) return;
      const { src, dst } = this.defPopState;
      const distCells = Math.hypot(dst.x - src.x, dst.y - src.y);
      const selectedCheck = this._readSelectedPopCheck();
      const userModDelta = this.popModDelta || 0;
      const userPickedCheck = this.popUserPickedCheck;
      this.hideDefensePopover();

      const fullAction = { ...action, userModDelta };
      if (action.type === 'basic') {
        fullAction.checkVal = selectedCheck.val;
        fullAction.checkLabel = selectedCheck.label;
      } else if (action.type === 'skill') {
        if (userPickedCheck) {
          fullAction.checkVal = selectedCheck.val;
          fullAction.checkLabel = selectedCheck.label;
        }
      } else if (action.type === 'arts_basic' || action.type === 'arts_full') {
        if (userPickedCheck && (selectedCheck.isCustom || selectedCheck.id === 'attr:arts')) {
          fullAction.checkVal = selectedCheck.val;
          fullAction.checkLabel = selectedCheck.label;
        }
      }

      // 1) 执行干员 常规攻击 / 源石技艺 / 战技 判定
      const atkRes = global.PRTSRules.resolveOperatorAttack(src, dst, fullAction, this.app.state);

      // 自动同步扣减 AP / SP 与失败积攒源能点/战意点
      src.ap = Math.max(0, (Number(src.ap) || 0) - (atkRes.apCost || 0));
      if (atkRes.spCost) src.sp = Math.max(0, (Number(src.sp) || 0) - atkRes.spCost);
      if (atkRes.gainOriginiumPts) src.originiumPts = (Number(src.originiumPts) || 0) + atkRes.gainOriginiumPts;
      if (atkRes.gainSpiritPts) src.spiritPts = (Number(src.spiritPts) || 0) + atkRes.gainSpiritPts;
      this.app.markDirty();
      this.renderInitiative();
      this.syncInspectorValues();

      const g = this.app.state.gridSize;
      // 在干员头顶弹出招式/判定飘字
      this.app.canvas.addFloater(
        src.x * g,
        src.y * g - g * 0.48,
        atkRes.hit ? `${atkRes.actionTitle.slice(0, 8)} ${atkRes.tier}段!` : `${atkRes.actionTitle.slice(0, 8)} 失败`,
        atkRes.hit ? '#22bbff' : '#94a3b8'
      );
      this.app.log(atkRes.summary, atkRes.hit ? 'sys' : 'warn');

      // 2) 若干员攻击命中敌人，敌人 AI 立刻随机自主选择「格挡招架」或「闪避」并掷骰！
      let enemyDefRes = null;
      if (dst.faction === 'enemy' && atkRes.hit) {
        enemyDefRes = global.PRTSRules.decideEnemyDefense(dst, distCells);
        const wx = dst.x * g;
        const wy = dst.y * g - g * 0.45;
        if (enemyDefRes.fullNegate) {
          this.app.canvas.addFloater(wx, wy, enemyDefRes.choice === 'dodge' ? 'AI闪避成功!' : 'AI完美全挡!', '#4ade80');
        } else if (enemyDefRes.blockValue > 0) {
          this.app.canvas.addFloater(wx, wy, `AI格挡 -${enemyDefRes.blockValue}`, '#ffd000');
        } else if (enemyDefRes.rollResult) {
          this.app.canvas.addFloater(wx, wy, `AI${enemyDefRes.choiceLabel}失败`, '#f87171');
        }
        this.app.log(`[AI自主应对] ${enemyDefRes.summary}`, enemyDefRes.fullNegate ? 'heal' : enemyDefRes.blockValue > 0 ? 'warn' : 'sys');
      }

      // 3) 联显双方判定结果并进入伤害/治疗结算弹窗
      const defaultMode = (dst.faction === 'player') ? 'heal' : atkRes.dmgMode;
      this.openDamageModal(src, dst, enemyDefRes, atkRes, defaultMode);
    }

    checkDefensePopoverDismiss(clientX, clientY) {
      if (!this.defPopState || this.defPopState.pinned || this.pointerOverDefPop) return;
      const pop = $('defense-popover');
      const rect = pop.getBoundingClientRect();
      const { anchor } = this.defPopState;

      const minX = Math.min(anchor.x - anchor.r - 24, rect.left - 18);
      const maxX = Math.max(anchor.x + anchor.r + 24, rect.right + 18);
      const minY = Math.min(anchor.y - anchor.r - 24, rect.top - 18);
      const maxY = Math.max(anchor.y + anchor.r + 24, rect.bottom + 18);

      if (clientX < minX || clientX > maxX || clientY < minY || clientY > maxY) {
        this.hideDefensePopover();
        this.app.canvas.attackFocusTargetId = null;
      }
    }

    hideDefensePopover() {
      this.defPopState = null;
      this.pointerOverDefPop = false;
      $('defense-popover').classList.add('hidden');
    }

    _bindDefensePopover() {
      const pop = $('defense-popover');
      pop.addEventListener('mouseenter', () => { this.pointerOverDefPop = true; });
      pop.addEventListener('mouseleave', () => { this.pointerOverDefPop = false; });
      pop.addEventListener('mousedown', (e) => e.stopPropagation());
      pop.addEventListener('mousemove', (e) => e.stopPropagation());

      // 模式 A：敌人指向干员 -> 干员自主选招架反击 / 闪避 / 受击源石技艺 / 硬吃
      const triggerDefense = (mode) => {
        if (!this.defPopState) return;
        const { src, dst } = this.defPopState;
        const distCells = Math.hypot(dst.x - src.x, dst.y - src.y);
        const modCount = Math.max(-4, Math.min(4, (this.popAutoMod || 0) + (this.popModDelta || 0)));
        const selCheck = this._readSelectedPopCheck();
        const linkParry = $('chk-def-arts-parry') ? $('chk-def-arts-parry').checked : true;
        this.hideDefensePopover();

        const parryMeta = { parryTarget: selCheck.val, parryLabel: selCheck.label };
        let defRes = null;
        if (mode === 'ai') {
          defRes = global.PRTSRules.decideEnemyDefense(dst, distCells);
        } else if (mode === 'arts_basic' || mode === 'arts_full') {
          const artsTarget = selCheck.isCustom ? selCheck.val : undefined;
          defRes = global.PRTSRules.resolveReactiveArtsDefense(dst, mode, distCells, {
            modCount,
            artsCheckTarget: artsTarget,
            linkParry,
            parryTarget: selCheck.val,
            parryLabel: selCheck.label
          });
        } else if (mode === 'dodge') {
          const useCustomDodge = selCheck.isCustom || selCheck.id === 'attr:mobility' || selCheck.id === 'skill:闪避';
          defRes = global.PRTSRules.resolveDefenseCheck(dst, 'dodge', distCells, {
            modCount,
            checkTarget: useCustomDodge ? selCheck.val : undefined,
            checkLabel: useCustomDodge ? selCheck.label : '闪避'
          });
        } else if (mode === 'parry') {
          defRes = global.PRTSRules.resolveDefenseCheck(dst, 'parry', distCells, {
            modCount,
            checkTarget: selCheck.val,
            checkLabel: selCheck.label
          });
        } else {
          defRes = global.PRTSRules.resolveDefenseCheck(dst, mode, distCells, { modCount });
        }

        if (defRes.spCost) dst.sp = Math.max(0, (Number(dst.sp) || 0) - defRes.spCost);
        if (defRes.gainOriginiumPts) dst.originiumPts = (Number(dst.originiumPts) || 0) + defRes.gainOriginiumPts;
        if (defRes.gainSpiritPts) dst.spiritPts = (Number(dst.spiritPts) || 0) + defRes.gainSpiritPts;
        if (defRes.spCost || defRes.gainOriginiumPts || defRes.gainSpiritPts) {
          this.app.markDirty();
          this.renderInitiative();
          this.syncInspectorValues();
        }

        const g = this.app.state.gridSize;
        const wx = dst.x * g;
        const wy = dst.y * g - g * 0.45;
        if (defRes.fullNegate) {
          this.app.canvas.addFloater(wx, wy, defRes.choice === 'dodge' ? '闪避成功!' : (defRes.choice === 'reactive_arts' ? '术式防卫成功!' : '完美全挡!'), '#4ade80');
        } else if (defRes.blockValue > 0) {
          this.app.canvas.addFloater(wx, wy, `格挡 -${defRes.blockValue}`, '#ffd000');
        } else if (defRes.rollResult || (defRes.rolls && defRes.rolls.length > 0)) {
          this.app.canvas.addFloater(wx, wy, `${defRes.choiceLabel}失败`, '#f87171');
        }

        this.app.log(defRes.summary, defRes.fullNegate ? 'heal' : defRes.blockValue > 0 ? 'warn' : 'sys');

        let aiAtk = null;
        if (this.pendingAIAttack && this.pendingAIAttack.enemyId === src.id && this.pendingAIAttack.targetId === dst.id) {
          aiAtk = this.pendingAIAttack.attackResult;
        }
        this.pendingAIAttack = null;
        this.pendingDefMeta = parryMeta;
        this.openDamageModal(src, dst, defRes, aiAtk, aiAtk ? aiAtk.dmgMode : null);
      };

      $('pop-check-select').addEventListener('change', () => {
        this.popUserPickedCheck = true;
        const isCustom = $('pop-check-select').value === 'custom';
        $('pop-check-custom').classList.toggle('hidden', !isCustom);
        if (isCustom) {
          $('pop-check-custom').focus();
          $('pop-check-custom').select();
        }
        this._syncPopCheckLabels();
      });
      $('pop-check-custom').addEventListener('input', () => {
        this.popUserPickedCheck = true;
        this._syncPopCheckLabels();
      });
      $('btn-pop-mod-minus').addEventListener('click', () => {
        this.popModDelta = Math.max(-4, (this.popModDelta || 0) - 1);
        this._refreshPopModUI();
      });
      $('btn-pop-mod-plus').addEventListener('click', () => {
        this.popModDelta = Math.min(4, (this.popModDelta || 0) + 1);
        this._refreshPopModUI();
      });

      $('btn-def-parry').addEventListener('click', () => triggerDefense('parry'));
      $('btn-def-dodge').addEventListener('click', () => triggerDefense('dodge'));
      $('btn-def-arts-basic').addEventListener('click', () => triggerDefense('arts_basic'));
      $('btn-def-arts-full').addEventListener('click', () => triggerDefense('arts_full'));
      $('btn-def-tank').addEventListener('click', () => triggerDefense('tank'));
      $('btn-def-ai').addEventListener('click', () => triggerDefense('ai'));

      // 模式 B：干员指向敌人 -> 选常规攻击 / 源石技艺 / 直接输伤害或治疗
      $('btn-op-basic').addEventListener('click', () => this._executeOperatorAction({ type: 'basic' }));
      $('btn-op-arts-basic').addEventListener('click', () => this._executeOperatorAction({ type: 'arts_basic' }));
      $('btn-op-arts-full').addEventListener('click', () => this._executeOperatorAction({ type: 'arts_full' }));

      $('btn-op-direct-dmg').addEventListener('click', () => {
        if (!this.defPopState) return;
        const { src, dst } = this.defPopState;
        this.hideDefensePopover();
        this.openDamageModal(src, dst, null, null, 'raw');
      });

      $('btn-op-direct-heal').addEventListener('click', () => {
        if (!this.defPopState) return;
        const { src, dst } = this.defPopState;
        this.hideDefensePopover();
        this.openDamageModal(src, dst, null, null, 'heal');
      });
    }

    // ========================================================================
    // 4. 敌方 AI 自主行动判定弹窗
    // ========================================================================
    showEnemyAIModal(enemy) {
      const res = global.PRTSRules.decideEnemyAction(enemy, this.app.state);
      this.app.log(res.summary, res.rollResult && res.rollResult.tier >= 1 ? 'dmg' : 'sys');

      const body = $('ai-result-body');
      const r = res.rollResult;
      const dmg = res.suggestedDamage;

      body.innerHTML = `
        <div class="ai-card-header">
          <img src="${enemy.avatar}" alt="" />
          <div>
            <div style="font-size:11px;color:#fca5a5;">${this._escape(enemy.name)} · 自主决策结果</div>
            <div class="ai-action-title">${this._escape(res.actionName)}</div>
          </div>
        </div>
        <div class="ai-reason-box">
          <strong>态势研判：</strong>${this._escape(res.reason)}
        </div>
        ${r ? `
          <div class="ai-roll-panel">
            <div class="ai-roll-big" style="color:${r.color}">${r.roll} <span style="font-size:15px;color:var(--text-muted)">/ ${r.target}</span></div>
            <div class="ai-roll-grade" style="color:${r.color}">${r.grade}${r.mode !== 'normal' ? `（${r.mode === 'bonus' ? '奖励骰' : '惩罚骰'}: ${r.detail}）` : ''}</div>
            <div class="ai-roll-sub">${dmg
              ? `伤害基数 1d = ${dmg.baseRoll} × ${dmg.tier}段${dmg.elevBonus ? ` + ${dmg.elevBonus}高台` : ''} = <strong>${dmg.raw}</strong>（预计扣甲/抗后 <strong>${dmg.estFinal}</strong>）`
              : this._escape(r.note)
            }</div>
          </div>
        ` : `
          <div class="ai-roll-panel">
            <div class="ai-roll-grade" style="color:#fde047">${this._escape(res.summary)}</div>
          </div>
        `}
        <div class="modal-foot">
          <button type="button" id="btn-ai-reroll" class="btn btn-ghost">再判一次</button>
          ${(dmg && res.targetUnit) ? `<button type="button" id="btn-ai-proceed-target" class="btn btn-yellow">指向【${this._escape(res.targetUnit.name)}】结算</button>` : `<button type="button" id="btn-ai-ok" class="btn btn-yellow">知道了</button>`}
        </div>
      `;

      $('modal-ai-result').classList.remove('hidden');

      $('btn-ai-reroll').addEventListener('click', () => this.showEnemyAIModal(enemy));
      const okBtn = $('btn-ai-ok');
      if (okBtn) okBtn.addEventListener('click', () => $('modal-ai-result').classList.add('hidden'));

      const proceedBtn = $('btn-ai-proceed-target');
      if (proceedBtn && res.targetUnit) {
        proceedBtn.addEventListener('click', () => {
          // 自动扣减消耗的 AP / SP，若包含起身则移除倒地标签
          if (res.apCost) enemy.ap = Math.max(0, (enemy.ap || 0) - res.apCost);
          if (res.spCost) enemy.sp = Math.max(0, (enemy.sp || 0) - res.spCost);
          if (res.clearsProne && Array.isArray(enemy.statuses)) {
            enemy.statuses = enemy.statuses.filter((s) => s !== 'prone');
          }
          this.app.markDirty();
          this.renderInitiative();
          this.syncInspectorValues();

          this.pendingAIAttack = {
            enemyId: enemy.id,
            targetId: res.targetUnit.id,
            attackResult: {
              actionTitle: res.actionName,
              hit: true,
              tier: dmg.tier,
              pierceHalf: dmg.tier >= 3,
              dmgMode: dmg.type === 'arts' ? 'arts' : 'phys',
              rawDmg: dmg.raw,
              modNotes: [],
              summary: res.summary
            }
          };

          $('modal-ai-result').classList.add('hidden');
          // 直接进入该敌人的指向攻击并立刻在目标干员头像旁弹出大字「招架反击 / 闪避」选择！
          this.app.canvas.focusUnit(res.targetUnit);
          this.app.activateAttackFrom(enemy.id);
          this.app.canvas.attackFocusTargetId = res.targetUnit.id;
          const anchor = this.app.canvas.getUnitScreenAnchor(res.targetUnit);
          this.showDefensePopover(enemy, res.targetUnit, anchor, true);
        });
      }
    }

    // ========================================================================
    // 5. Toast 与战术日志
    // ========================================================================
    toast(msg, type) {
      const stack = $('toast-stack');
      const el = document.createElement('div');
      el.className = `toast ${type || ''}`;
      el.textContent = msg;
      stack.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        el.style.transform = 'translateX(16px)';
        el.style.transition = 'all 0.25s';
        setTimeout(() => el.remove(), 260);
      }, 3400);
    }

    renderLogs() {
      const logs = this.app.state?.logs || [];
      const body = $('log-body');
      const latest = $('log-latest');
      body.innerHTML = '';
      const recent = logs.slice(-45);
      recent.forEach((item) => {
        const div = document.createElement('div');
        div.className = `log-entry ${item.type || ''}`;
        div.innerHTML = `<span class="log-time">${item.time}</span><span>${this._escape(item.text)}</span>`;
        body.appendChild(div);
      });
      if (recent.length > 0) latest.textContent = recent[recent.length - 1].text;
      body.scrollTop = body.scrollHeight;
    }

    // ========================================================================
    // 6. 独立醒目先攻顺位条、格子右键菜单与模式提示条
    // ========================================================================
    _bindInitiativeScroll() {
      const strip = $('initiative-strip');
      const btnLeft = $('btn-init-left');
      const btnRight = $('btn-init-right');

      // 鼠标滚轮支持（把垂直滚轮直接转换为横向滚动，兼顾触控板横向滑动）
      strip.addEventListener('wheel', (e) => {
        if (strip.scrollWidth <= strip.clientWidth + 2) return;
        e.preventDefault();
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        strip.scrollLeft += delta;
        this._updateInitScrollButtons();
      }, { passive: false });

      // 左/右快捷按钮滚动
      btnLeft.addEventListener('click', () => {
        const step = Math.max(160, Math.round(strip.clientWidth * 0.6));
        strip.scrollBy({ left: -step, behavior: 'smooth' });
      });
      btnRight.addEventListener('click', () => {
        const step = Math.max(160, Math.round(strip.clientWidth * 0.6));
        strip.scrollBy({ left: step, behavior: 'smooth' });
      });

      // 支持鼠标按住先攻栏左右拖拽滚动，但不误触卡片点击
      this._initDragScrolling = false;
      this._initDragMoved = false;
      let startX = 0;
      let startScroll = 0;
      strip.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || strip.scrollWidth <= strip.clientWidth + 2) return;
        this._initDragScrolling = true;
        this._initDragMoved = false;
        startX = e.clientX;
        startScroll = strip.scrollLeft;
      });
      window.addEventListener('mousemove', (e) => {
        if (!this._initDragScrolling) return;
        const dx = e.clientX - startX;
        if (Math.abs(dx) > 5) {
          this._initDragMoved = true;
          strip.classList.add('dragging-scroll');
        }
        if (this._initDragMoved) {
          strip.scrollLeft = startScroll - dx;
          this._updateInitScrollButtons();
        }
      });
      window.addEventListener('mouseup', () => {
        if (!this._initDragScrolling) return;
        this._initDragScrolling = false;
        strip.classList.remove('dragging-scroll');
        if (this._initDragMoved) {
          setTimeout(() => { this._initDragMoved = false; }, 0);
        }
      });

      strip.addEventListener('scroll', () => this._updateInitScrollButtons());
      window.addEventListener('resize', () => this._updateInitScrollButtons());
    }

    _updateInitScrollButtons() {
      const strip = $('initiative-strip');
      const btnLeft = $('btn-init-left');
      const btnRight = $('btn-init-right');
      if (!strip || !btnLeft || !btnRight) return;
      const maxScroll = strip.scrollWidth - strip.clientWidth;
      const overflow = maxScroll > 4;
      btnLeft.classList.toggle('hidden', !overflow);
      btnRight.classList.toggle('hidden', !overflow);
      if (overflow) {
        btnLeft.disabled = strip.scrollLeft <= 2;
        btnRight.disabled = strip.scrollLeft >= maxScroll - 2;
      }
    }

    renderInitiative(scrollToActive) {
      const state = this.app.state;
      if (!state) return;
      $('round-num').textContent = String(state.round).padStart(2, '0');
      const strip = $('initiative-strip');
      const prevScrollLeft = strip.scrollLeft;
      strip.innerHTML = '';

      const ordered = this.app.getOrderedUnits();
      if (ordered.length === 0) {
        strip.innerHTML = '<span style="color:var(--text-muted);font-size:11px;padding:0 6px;">暂无部署单位 · 点击右上「+ 部署单位」</span>';
        this._updateInitScrollButtons();
        return;
      }

      const activeIdx = state.activeTurnIndex % ordered.length;
      let activePillEl = null;

      ordered.forEach((u, idx) => {
        if (idx > 0) {
          const arrow = document.createElement('span');
          arrow.className = 'init-sep-arrow';
          arrow.textContent = '›';
          strip.appendChild(arrow);
        }

        const isActive = idx === activeIdx;
        const rankStr = String(idx + 1).padStart(2, '0');
        const pill = document.createElement('div');
        pill.className = `init-pill ${u.faction} ${isActive ? 'active-turn' : ''}`;
        if (isActive) activePillEl = pill;
        pill.innerHTML = `
          <span class="init-rank">${rankStr}</span>
          <img src="${u.avatar}" alt="" draggable="false" />
          <div class="init-meta">
            <div class="init-name-line">
              <span>${this._escape(u.name)}</span>
              ${isActive ? '<span class="acting-tag">ACTING</span>' : ''}
            </div>
            <div class="init-sub-line">机动 ${u.mobility} · AP ${u.ap}/${u.maxAp}</div>
          </div>
        `;
        pill.addEventListener('click', () => {
          if (this._initDragMoved) return;
          state.activeTurnIndex = idx;
          this.app.canvas.focusUnit(u);
          this.renderInitiative(true);
        });
        pill.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.app.canvas.focusUnit(u);
          this.openInspector(u, e.clientX, e.clientY + 12);
        });
        strip.appendChild(pill);
      });

      strip.scrollLeft = prevScrollLeft;
      requestAnimationFrame(() => {
        if (scrollToActive && activePillEl) {
          const leftBound = strip.scrollLeft;
          const rightBound = leftBound + strip.clientWidth;
          const pLeft = activePillEl.offsetLeft;
          const pRight = pLeft + activePillEl.offsetWidth;
          if (pLeft < leftBound + 16 || pRight > rightBound - 16) {
            const targetScroll = Math.max(0, pLeft - strip.clientWidth / 2 + activePillEl.offsetWidth / 2);
            strip.scrollTo({ left: targetScroll, behavior: 'smooth' });
          }
        }
        this._updateInitScrollButtons();
      });
    }

    openCellMenu(cx, cy, clientX, clientY) {
      this.closeInspector();
      this.contextCell = { cx, cy };
      const key = `${cx},${cy}`;
      const existing = this.app.state.terrains[key];
      const def = existing ? global.PRTSRules.TERRAIN_TYPES[existing] : null;
      const coordLabel = `${String.fromCharCode(65 + (((cy % 26) + 26) % 26))}${cx + 1}`;

      $('cell-menu-title').textContent = def
        ? `坐标 ${coordLabel} · 当前：${def.name}`
        : `坐标 ${coordLabel} · 空地`;

      $('btn-cell-delete-terrain').classList.toggle('hidden', !def);

      const menu = $('cell-context-menu');
      menu.classList.remove('hidden');
      const w = 172;
      const h = menu.offsetHeight || 220;
      menu.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, clientX + 4))}px`;
      menu.style.top = `${Math.max(50, Math.min(window.innerHeight - h - 8, clientY + 4))}px`;
    }

    closeCellMenu() {
      this.contextCell = null;
      $('cell-context-menu').classList.add('hidden');
    }

    _bindCellMenu() {
      $('btn-cell-delete-terrain').addEventListener('click', () => {
        if (!this.contextCell) return;
        const { cx, cy } = this.contextCell;
        const key = `${cx},${cy}`;
        const prev = this.app.state.terrains[key];
        if (prev) {
          delete this.app.state.terrains[key];
          const name = global.PRTSRules.TERRAIN_TYPES[prev]?.name || '地形';
          this.app.log(`移除了地图要素【${name}】`, 'warn');
          this.app.markDirty();
        }
        this.closeCellMenu();
      });

      $('cell-context-menu').querySelectorAll('[data-cell-paint]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!this.contextCell) return;
          const { cx, cy } = this.contextCell;
          const type = btn.dataset.cellPaint;
          this.app.state.terrains[`${cx},${cy}`] = type;
          const name = global.PRTSRules.TERRAIN_TYPES[type]?.name || type;
          this.app.log(`放置了地图要素【${name}】`, 'sys');
          this.app.markDirty();
          this.closeCellMenu();
        });
      });
    }

    updateModeBanner() {
      const banner = $('mode-banner');
      const textEl = $('mode-banner-text');
      const tool = this.app.canvas.tool;

      banner.classList.remove('attack-mode');
      if (tool === 'attack') {
        banner.classList.remove('hidden');
        banner.classList.add('attack-mode');
        if (this.app.canvas.attackSourceId) {
          const src = this.app.state.units.find((u) => u.id === this.app.canvas.attackSourceId);
          if (src && src.faction === 'player') {
            textEl.textContent = `干员指向中：[${src.name}] → 指向敌人弹出【源石技艺 / 专精战技 / 常规攻击】（点击同步判定 + 敌方AI随机格挡/闪避）`;
          } else {
            textEl.textContent = `敌人指向中：[${src ? src.name : ''}] → 指向干员，头像旁立刻弹出大字【招架反击 / 闪避】`;
          }
        } else {
          textEl.textContent = '攻击指向模式：请先点击地图上的「攻击发起者」';
        }
      } else if (tool.startsWith('terrain:')) {
        const type = tool.split(':')[1];
        banner.classList.remove('hidden');
        if (type === 'erase') {
          textEl.textContent = '地形擦除模式：左键或右键涂抹格子，立即删除障碍物 / 高台 / 天灾区等要素';
        } else {
          const def = global.PRTSRules.TERRAIN_TYPES[type];
          textEl.textContent = `正在绘制【${def.name}】：左键涂抹添加 · 单击同格或按住右键直接擦除`;
        }
      } else {
        banner.classList.add('hidden');
      }
    }

    // ========================================================================
    // 7. 右键浮出单位详细数值面板 (PRTS 档案卡)
    // ========================================================================
    openInspector(unit, x, y) {
      if (!unit) return;
      this.inspectorUnitId = unit.id;
      const el = $('unit-inspector');
      el.classList.remove('hidden');
      el.classList.toggle('enemy-theme', unit.faction === 'enemy');

      this.syncInspectorValues();

      const pad = 14;
      const w = 336;
      const h = el.offsetHeight || 520;
      const left = Math.max(pad, Math.min(window.innerWidth - w - pad, x + 12));
      const top = Math.max(54, Math.min(window.innerHeight - h - pad, y - 24));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    }

    closeInspector() {
      this.inspectorUnitId = null;
      $('unit-inspector').classList.add('hidden');
    }

    syncInspectorValues() {
      if (!this.inspectorUnitId || !this.app.state) return;
      const u = this.app.state.units.find((item) => item.id === this.inspectorUnitId);
      if (!u) { this.closeInspector(); return; }

      $('insp-avatar').src = u.avatar;
      $('insp-name').textContent = u.name;
      const fTag = $('insp-faction');
      fTag.textContent = u.faction === 'enemy' ? 'ENEMY' : 'RHODES';
      fTag.className = `faction-tag ${u.faction}`;
      $('insp-subtitle').textContent = u.tag || (u.faction === 'enemy' ? '敌方单位' : '罗德岛干员');

      const numFields = [
        'hp', 'maxHp', 'shield', 'sp', 'maxSp', 'ap', 'maxAp',
        'atk', 'artsAtk', 'armor', 'res', 'mobility',
        'dodge', 'parry', 'luck', 'originiumPts', 'spiritPts', 'infection'
      ];
      numFields.forEach((f) => {
        const inp = $(`insp-${f}`);
        if (inp && document.activeElement !== inp) inp.value = u[f] ?? 0;
      });

      this._updateInfectionPill(u.infection);

      const isEnemy = u.faction === 'enemy';
      $('btn-insp-ai').classList.toggle('hidden', !isEnemy);

      // 干员与敌人均支持右键调节攻击范围与近战/远程类型
      const rBox = $('insp-range-box');
      rBox.classList.toggle('player-range-theme', !isEnemy);
      $('insp-range-title').textContent = isEnemy ? '战斗范围（暗红向心圆）' : '干员攻击范围（指向时显示）';
      $('insp-show-range-wrap').classList.toggle('hidden', !isEnemy);
      const rVal = Number(u.range) || (isEnemy ? 3 : 6);
      $('insp-range').value = rVal;
      $('insp-range-lbl').textContent = `${rVal} 格 (${(rVal * 5).toFixed(0)}m)`;
      $('insp-range-type').value = global.PRTSRules.getEffectiveRangeType(u);
      if (isEnemy) {
        $('insp-show-range').checked = u.showRange !== false;
      }

      const stWrap = $('insp-statuses');
      stWrap.innerHTML = '';
      const activeSet = new Set(u.statuses || []);
      global.PRTSRules.STATUS_LIST.forEach((st) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `status-chip ${activeSet.has(st.id) ? 'active ' + st.level : ''}`;
        btn.textContent = st.name;
        btn.title = st.tip;
        btn.addEventListener('click', () => {
          u.statuses = u.statuses || [];
          const i = u.statuses.indexOf(st.id);
          if (i >= 0) u.statuses.splice(i, 1);
          else u.statuses.push(st.id);
          this.syncInspectorValues();
          this.app.markDirty();
        });
        stWrap.appendChild(btn);
      });

      const notesEl = $('insp-notes');
      if (document.activeElement !== notesEl) notesEl.value = u.notes || '';
    }

    _updateInfectionPill(val) {
      const info = global.PRTSRules.getInfectionStage(val);
      const pill = $('insp-infection-stage');
      pill.textContent = info.label;
      pill.className = `stage-pill ${info.cls}`;
    }

    _bindInspector() {
      $('btn-close-inspector').addEventListener('click', () => this.closeInspector());

      const el = $('unit-inspector');
      const handle = $('inspector-drag-handle');
      let dragging = false, startX = 0, startY = 0, origL = 0, origT = 0;

      handle.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) return;
        dragging = true;
        startX = e.clientX; startY = e.clientY;
        origL = parseFloat(el.style.left) || 100;
        origT = parseFloat(el.style.top) || 100;
      });
      window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        el.style.left = `${Math.max(8, Math.min(window.innerWidth - 340, origL + e.clientX - startX))}px`;
        el.style.top = `${Math.max(52, Math.min(window.innerHeight - 100, origT + e.clientY - startY))}px`;
      });
      window.addEventListener('mouseup', () => { dragging = false; });

      el.querySelectorAll('[data-step]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
          if (!u) return;
          const [field, deltaStr] = btn.dataset.step.split(':');
          let val = (Number(u[field]) || 0) + Number(deltaStr);
          if (field === 'hp') val = Math.max(0, Math.min(u.maxHp || 999, val));
          else if (field === 'sp') val = Math.max(0, Math.min(u.maxSp || 999, val));
          else if (field === 'ap') val = Math.max(0, Math.min(u.maxAp + 4, val));
          else val = Math.max(0, val);
          u[field] = val;
          this.syncInspectorValues();
          this.renderInitiative();
          this.app.markDirty();
        });
      });

      const numFields = [
        'hp', 'maxHp', 'shield', 'sp', 'maxSp', 'ap', 'maxAp',
        'atk', 'artsAtk', 'armor', 'res', 'mobility',
        'dodge', 'parry', 'luck', 'originiumPts', 'spiritPts', 'infection'
      ];
      numFields.forEach((f) => {
        const inp = $(`insp-${f}`);
        if (!inp) return;
        inp.addEventListener('input', () => {
          const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
          if (!u) return;
          u[f] = Math.max(0, Number(inp.value) || 0);
          if (f === 'infection') this._updateInfectionPill(u.infection);
          if (f === 'mobility' || f === 'ap' || f === 'maxAp') this.renderInitiative();
          this.app.markDirty();
        });
      });

      $('insp-range').addEventListener('input', (e) => {
        const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
        if (!u) return;
        u.range = Number(e.target.value);
        $('insp-range-lbl').textContent = `${u.range} 格 (${(u.range * 5).toFixed(0)}m)`;
        this.app.markDirty();
      });

      $('insp-range-type').addEventListener('change', (e) => {
        const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
        if (!u) return;
        u.rangeType = e.target.value;
        this.app.markDirty();
      });

      $('insp-show-range').addEventListener('change', (e) => {
        const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
        if (!u) return;
        u.showRange = e.target.checked;
        this.app.markDirty();
      });

      $('insp-notes').addEventListener('input', (e) => {
        const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
        if (!u) return;
        u.notes = e.target.value;
        this.app.markDirty();
      });

      $('btn-insp-attack').addEventListener('click', () => {
        const id = this.inspectorUnitId;
        this.closeInspector();
        this.app.activateAttackFrom(id);
      });

      $('btn-insp-ai').addEventListener('click', () => {
        const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
        if (!u) return;
        this.closeInspector();
        this.showEnemyAIModal(u);
      });

      $('btn-insp-edit').addEventListener('click', () => {
        const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
        if (!u) return;
        this.closeInspector();
        this.openUnitModal(u);
      });

      $('btn-insp-delete').addEventListener('click', () => {
        const u = this.app.state.units.find((x) => x.id === this.inspectorUnitId);
        if (!u) return;
        if (!confirm(`确认从战场移除【${u.name}】？`)) return;
        this.app.deleteUnit(u.id);
        this.closeInspector();
      });
    }

    // ========================================================================
    // 8. 创建 / 编辑单位弹窗（支持「从库中现选」与「现场自创 / 编辑档案」）
    // ========================================================================
    setDeployMode(mode) {
      const isPicker = mode === 'picker';
      $('deploy-mode-tabs').querySelectorAll('.dm-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.dm === mode);
      });
      $('deploy-picker-pane').classList.toggle('hidden', !isPicker);
      $('form-unit').classList.toggle('hidden', isPicker);
      if (isPicker && this.app.rosterUI) {
        this.app.rosterUI.renderDeployPicker();
      }
    }

    openUnitModal(editUnit, opts) {
      const targetMode = opts?.targetMode || 'battle'; // 'battle' | 'roster'
      const isEdit = Boolean(editUnit);
      $('u-target-mode').value = targetMode;
      $('u-id').value = isEdit ? editUnit.id : '';

      // 仅在地图内新增部署时显示「从干员/敌人库现选部署 vs 现场自创」切换栏
      const showPickerTabs = (targetMode === 'battle' && !isEdit);
      $('deploy-mode-tabs').classList.toggle('hidden', !showPickerTabs);
      $('u-save-roster-wrap').classList.toggle('hidden', targetMode !== 'battle' || isEdit);
      $('u-save-to-roster').checked = true;

      if (targetMode === 'roster') {
        $('modal-unit-title').textContent = isEdit ? `编辑档案库条目 · ${editUnit.name}` : '新建干员 / 敌人档案';
        $('btn-unit-submit').textContent = isEdit ? '保存档案修改' : '保存到干员/敌人库';
      } else {
        $('modal-unit-title').textContent = isEdit ? `编辑战场单位 · ${editUnit.name}` : '部署战术单位';
        $('btn-unit-submit').textContent = isEdit ? '保存单位修改' : '确认部署至战场';
      }

      this.setFormFaction(isEdit ? editUnit.faction : 'player');

      if (isEdit) {
        this.formAvatarData = editUnit.avatar;
        $('u-avatar-preview').src = editUnit.avatar;
        $('u-name').value = editUnit.name;
        $('u-tag').value = editUnit.tag || '';
        const bs = editUnit.baseStats || {};
        $('c-endurance').value = bs.endurance ?? Math.min(93, (editUnit.maxHp || 20) * 2);
        $('c-strength').value = bs.strength ?? Math.min(93, Math.max(40, (editUnit.atk || 5) * 10 + 5));
        $('c-mobility').value = bs.mobility ?? (editUnit.mobility || 60);
        $('c-will').value = bs.will ?? Math.min(93, Math.max(40, (editUnit.res || 2) * 15 + 10));
        $('c-edu').value = bs.edu ?? 60;
        $('c-iq').value = bs.iq ?? 60;
        $('c-charm').value = bs.charm ?? 60;
        $('c-arts').value = bs.arts ?? Math.min(93, (editUnit.maxSp || 0) * 5);

        $('u-maxHp').value = editUnit.maxHp;
        $('u-maxSp').value = editUnit.maxSp;
        $('u-maxAp').value = editUnit.maxAp;
        $('u-mobility').value = editUnit.mobility;
        $('u-atk').value = editUnit.atk;
        $('u-artsAtk').value = editUnit.artsAtk;
        $('u-armor').value = editUnit.armor;
        $('u-res').value = editUnit.res;
        $('u-dodge').value = editUnit.dodge;
        $('u-parry').value = editUnit.parry;
        $('u-luck').value = editUnit.luck;
        $('u-infection').value = editUnit.infection;
        const rVal = Number(editUnit.range) || 3;
        $('u-range').value = rVal;
        $('u-range-val').textContent = `${rVal} 格 (${(rVal * 5).toFixed(0)}m)`;
        $('u-range-type').value = global.PRTSRules.getEffectiveRangeType(editUnit);

        const arts = editUnit.arts || {};
        $('u-arts-name').value = arts.name || '';
        $('u-arts-premise').value = arts.premise || '';
        $('u-arts-effect').value = arts.effect || '';
        $('u-arts-overload').value = arts.overload || '';
        const skArr = Array.isArray(editUnit.skills) ? editUnit.skills : [];
        for (let k = 1; k <= 5; k++) {
          $(`u-skill-${k}`).value = skArr[k - 1] || '';
        }
        $('u-notes').value = editUnit.notes || '';
      } else {
        this.avatarCycleIdx = Math.floor(Math.random() * 3);
        const defAv = global.PRTSRules.DEFAULT_AVATARS.player[this.avatarCycleIdx % 3];
        this.formAvatarData = defAv;
        $('u-avatar-preview').src = defAv;
        $('u-name').value = '';
        $('u-tag').value = '';
        $('c-endurance').value = 60;
        $('c-strength').value = 60;
        $('c-mobility').value = 65;
        $('c-will').value = 60;
        $('c-edu').value = 60;
        $('c-iq').value = 60;
        $('c-charm').value = 60;
        $('c-arts').value = 55;
        $('u-maxHp').value = 30;
        $('u-maxSp').value = 11;
        $('u-maxAp').value = 3;
        $('u-mobility').value = 65;
        $('u-atk').value = 6;
        $('u-artsAtk').value = 5;
        $('u-armor').value = 2;
        $('u-res').value = 4;
        $('u-dodge').value = 32;
        $('u-parry').value = 15;
        $('u-luck').value = 60;
        $('u-infection').value = 12;
        $('u-range').value = 6;
        $('u-range-val').textContent = '6 格 (30m)';
        $('u-range-type').value = 'ranged';
        $('u-arts-name').value = '';
        $('u-arts-premise').value = '';
        $('u-arts-effect').value = '';
        $('u-arts-overload').value = '';
        for (let k = 1; k <= 5; k++) {
          $(`u-skill-${k}`).value = '';
        }
        $('u-notes').value = '';
      }

      this._updateAttrSummary();
      $('modal-unit').classList.remove('hidden');
      if (showPickerTabs) {
        this.setDeployMode('picker');
      } else {
        this.setDeployMode('custom');
        setTimeout(() => $('u-name').focus(), 40);
      }
    }

    _updateAttrSummary() {
      const end = Number($('c-endurance').value) || 0;
      const str = Number($('c-strength').value) || 0;
      const mob = Number($('c-mobility').value) || 0;
      const will = Number($('c-will').value) || 0;
      const edu = Number($('c-edu').value) || 0;
      const iq = Number($('c-iq').value) || 0;
      const charm = Number($('c-charm').value) || 0;
      const arts = Number($('c-arts').value) || 0;
      const baseSum = end + str + mob + will;
      const mindSum = edu + iq + charm + arts;
      const skillPool = edu * 2 + iq;
      $('v2-attr-summary').textContent = `基础 ${baseSum}/260 · 心智 ${mindSum}/270 · 专精池 ${skillPool}`;
    }

    setFormFaction(faction) {
      this.formFaction = faction;
      $('u-faction-seg').querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.faction === faction);
      });
      const isEnemy = faction === 'enemy';
      $('enemy-template-bar').classList.toggle('hidden', !isEnemy);
      $('u-range-group').classList.toggle('enemy-theme', isEnemy);
      $('u-range-label').textContent = isEnemy
        ? '敌人战斗范围半径（暗红向心圆，1格=5m）'
        : '干员攻击范围（指向时显示青色射程圈，1格=5m）';
      document.querySelector('.avatar-preview-box').classList.toggle('enemy', isEnemy);

      const allDefaults = [
        ...global.PRTSRules.DEFAULT_AVATARS.player,
        ...global.PRTSRules.DEFAULT_AVATARS.enemy
      ];
      if (!this.formAvatarData || allDefaults.includes(this.formAvatarData)) {
        const pool = global.PRTSRules.DEFAULT_AVATARS[faction];
        this.formAvatarData = pool[this.avatarCycleIdx % pool.length];
        $('u-avatar-preview').src = this.formAvatarData;
      }
    }

    _bindUnitModal() {
      $('deploy-mode-tabs').querySelectorAll('.dm-tab').forEach((btn) => {
        btn.addEventListener('click', () => this.setDeployMode(btn.dataset.dm));
      });

      $('u-faction-seg').querySelectorAll('.seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => this.setFormFaction(btn.dataset.faction));
      });

      $('enemy-template-bar').querySelectorAll('.tpl-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tpl = global.PRTSRules.ENEMY_TEMPLATES[btn.dataset.tpl];
          if (!tpl) return;
          $('u-name').value = tpl.name;
          $('u-tag').value = tpl.tag;
          const bs = tpl.baseStats || {};
          $('c-endurance').value = bs.endurance ?? Math.min(93, tpl.maxHp * 2);
          $('c-strength').value = bs.strength ?? Math.min(93, tpl.atk * 10);
          $('c-mobility').value = bs.mobility ?? tpl.mobility;
          $('c-will').value = bs.will ?? Math.min(93, tpl.res * 15 + 15);
          $('c-edu').value = bs.edu ?? 50;
          $('c-iq').value = bs.iq ?? 50;
          $('c-charm').value = bs.charm ?? 45;
          $('c-arts').value = bs.arts ?? tpl.maxSp * 5;
          this._updateAttrSummary();

          $('u-maxHp').value = tpl.maxHp;
          $('u-maxSp').value = tpl.maxSp;
          $('u-maxAp').value = tpl.maxAp;
          $('u-mobility').value = tpl.mobility;
          $('u-atk').value = tpl.atk;
          $('u-artsAtk').value = tpl.artsAtk;
          $('u-armor').value = tpl.armor;
          $('u-res').value = tpl.res;
          $('u-dodge').value = tpl.dodge;
          $('u-parry').value = tpl.parry;
          $('u-luck').value = tpl.luck;
          $('u-infection').value = tpl.infection;
          $('u-range').value = tpl.range;
          $('u-range-val').textContent = `${tpl.range} 格 (${(tpl.range * 5).toFixed(0)}m)`;
          $('u-range-type').value = tpl.rangeType || (tpl.range <= 2.2 ? 'melee' : 'ranged');

          const arts = tpl.arts || {};
          $('u-arts-name').value = arts.name || '';
          $('u-arts-premise').value = arts.premise || '';
          $('u-arts-effect').value = arts.effect || '';
          $('u-arts-overload').value = arts.overload || '';
          const skArr = Array.isArray(tpl.skills) ? tpl.skills : [];
          for (let k = 1; k <= 5; k++) {
            $(`u-skill-${k}`).value = skArr[k - 1] || '';
          }
          $('u-notes').value = tpl.notes;
          this.toast(`已套用 V2.0【${tpl.name}】模板`, 'info');
        });
      });

      ['c-endurance', 'c-strength', 'c-mobility', 'c-will', 'c-edu', 'c-iq', 'c-charm', 'c-arts'].forEach((id) => {
        $(id).addEventListener('input', () => this._updateAttrSummary());
      });

      $('btn-apply-calc').addEventListener('click', () => {
        const res = global.PRTSRules.calcDerivedFromBase(
          Number($('c-endurance').value) || 60,
          Number($('c-strength').value) || 60,
          Number($('c-mobility').value) || 60,
          Number($('c-will').value) || 60,
          Number($('c-arts').value) || 50
        );
        $('u-maxHp').value = res.maxHp;
        $('u-maxSp').value = res.maxSp;
        $('u-maxAp').value = res.maxAp;
        $('u-mobility').value = res.mobility;
        $('u-atk').value = res.atk;
        $('u-artsAtk').value = res.artsAtk;
        $('u-armor').value = res.armor;
        $('u-res').value = res.res;
        $('u-dodge').value = res.dodge;
        this.toast('已按 V2.0 规则换算并填入衍生数值', 'success');
      });

      $('u-avatar-file').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const dataUrl = await global.PRTSStorage.readImageAsDataURL(file, 256);
          this.formAvatarData = dataUrl;
          $('u-avatar-preview').src = dataUrl;
        } catch (_) {
          this.toast('头像读取失败，请更换图片格式', 'danger');
        }
        e.target.value = '';
      });

      $('btn-cycle-avatar').addEventListener('click', () => {
        this.avatarCycleIdx++;
        const pool = global.PRTSRules.DEFAULT_AVATARS[this.formFaction];
        this.formAvatarData = pool[this.avatarCycleIdx % pool.length];
        $('u-avatar-preview').src = this.formAvatarData;
      });

      $('u-range-presets').querySelectorAll('.preset-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const r = Number(btn.dataset.r);
          const rt = btn.dataset.rt;
          $('u-range').value = r;
          $('u-range-val').textContent = `${r} 格 (${(r * 5).toFixed(0)}m)`;
          $('u-range-type').value = rt;
        });
      });

      $('u-range').addEventListener('input', (e) => {
        const v = Number(e.target.value);
        $('u-range-val').textContent = `${v} 格 (${(v * 5).toFixed(0)}m)`;
      });

      $('form-unit').addEventListener('submit', (e) => {
        e.preventDefault();
        const id = $('u-id').value;
        const targetMode = $('u-target-mode').value || 'battle';
        const maxHp = Math.max(1, Number($('u-maxHp').value) || 20);
        const maxSp = Math.max(0, Number($('u-maxSp').value) || 0);
        const maxAp = Math.max(1, Number($('u-maxAp').value) || 2);

        const arts = {
          name: $('u-arts-name').value.trim(),
          premise: $('u-arts-premise').value.trim(),
          effect: $('u-arts-effect').value.trim(),
          overload: $('u-arts-overload').value.trim()
        };
        const skills = [];
        for (let k = 1; k <= 5; k++) {
          const v = $(`u-skill-${k}`).value.trim();
          if (v) skills.push(v);
        }

        const payload = {
          name: $('u-name').value.trim() || '未命名单位',
          tag: $('u-tag').value.trim(),
          faction: this.formFaction,
          avatar: this.formAvatarData,
          baseStats: {
            endurance: Number($('c-endurance').value) || Math.min(93, maxHp * 2),
            strength: Number($('c-strength').value) || Math.min(93, (Number($('u-atk').value) || 5) * 10 + 5),
            mobility: Number($('c-mobility').value) || Number($('u-mobility').value) || 60,
            will: Number($('c-will').value) || Math.min(93, (Number($('u-res').value) || 2) * 15 + 10),
            edu: Number($('c-edu').value) || 60,
            iq: Number($('c-iq').value) || 60,
            charm: Number($('c-charm').value) || 60,
            arts: Number($('c-arts').value) || Math.min(93, maxSp * 5)
          },
          maxHp, maxSp, maxAp,
          mobility: Number($('u-mobility').value) || 50,
          atk: Number($('u-atk').value) || 0,
          artsAtk: Number($('u-artsAtk').value) || 0,
          armor: Number($('u-armor').value) || 0,
          res: Number($('u-res').value) || 0,
          dodge: Number($('u-dodge').value) || 25,
          parry: Number($('u-parry').value) || 15,
          luck: Number($('u-luck').value) || 50,
          infection: Number($('u-infection').value) || 0,
          range: Number($('u-range').value) || 3,
          rangeType: $('u-range-type').value || 'ranged',
          arts,
          skills,
          notes: $('u-notes').value.trim()
        };

        if (targetMode === 'roster') {
          this.app.saveRosterEntry(id, payload);
        } else {
          if (id) {
            this.app.updateUnit(id, payload);
          } else {
            this.app.createUnit(payload);
            if ($('u-save-to-roster').checked) {
              this.app.saveRosterEntry('', payload, true);
            }
          }
        }

        $('modal-unit').classList.add('hidden');
      });
    }

    // ========================================================================
    // 9. 攻击伤害手动输入弹窗（联显：干员招式判定 + 敌方AI/干员防卫判定）
    // ========================================================================
    openDamageModal(src, dst, defenseResult, attackResult, preferredMode) {
      this.pendingAttack = { src, dst };
      this.pendingDefense = defenseResult || null;
      this.pendingAttackResult = attackResult || null;
      this.dmgMode = 'raw';

      $('dmg-src-avatar').src = src.avatar;
      $('dmg-src-name').textContent = src.name;
      $('dmg-dst-avatar').src = dst.avatar;
      $('dmg-dst-name').textContent = dst.name;

      const cells = Math.hypot(dst.x - src.x, dst.y - src.y);
      const band = global.PRTSRules.getDistanceBand(cells);
      $('dmg-dist-badge').textContent = `${cells.toFixed(1)} 格 (${(cells * 5).toFixed(1)}m) · ${band.label}`;

      this._renderDamageBoxes();

      const hints = [];
      const rEval = global.PRTSRules.evaluateAttackRange(src, cells);
      if (rEval.status !== 'ok') {
        hints.push({ text: `${rEval.label} · ${rEval.detail}`, cls: '' });
      }
      hints.push({ text: band.hint, cls: 'info' });
      const tDefs = global.PRTSRules.TERRAIN_TYPES;
      const srcElev = tDefs[this.app.state.terrains[`${Math.floor(src.x)},${Math.floor(src.y)}`]]?.elevation || 0;
      const dstElev = tDefs[this.app.state.terrains[`${Math.floor(dst.x)},${Math.floor(dst.y)}`]]?.elevation || 0;
      const diff = srcElev - dstElev;
      if (diff === 1) hints.push({ text: '高台优势：高一级（远程/投掷伤害 +2）', cls: '' });
      else if (diff >= 2) hints.push({ text: '高台压制：高两级（自动奖励骰且远程伤害 +3）', cls: '' });
      hints.push({ text: `目标甲 ${dst.armor} / 法抗 ${dst.res}${dst.shield > 0 ? ` / 护盾 ${dst.shield}` : ''}`, cls: 'info' });

      $('dmg-tactical-hints').innerHTML = hints
        .map((h) => `<span class="hint-tag ${h.cls}">${this._escape(h.text)}</span>`)
        .join('');

      // 自动预填伤害值、破半甲勾选与结算模式（主持人仍可随时手动改数值）
      $('dmg-pierce').checked = Boolean(attackResult && attackResult.pierceHalf);
      if ((attackResult && !attackResult.hit) || (defenseResult && defenseResult.fullNegate)) {
        $('dmg-amount').value = 0;
      } else if (attackResult && attackResult.rawDmg > 0) {
        $('dmg-amount').value = attackResult.rawDmg;
      } else {
        $('dmg-amount').value = Math.max(1, src.atk || src.artsAtk || 5);
      }

      let initMode = preferredMode || 'raw';
      if (!preferredMode) {
        if (attackResult && attackResult.dmgMode) initMode = attackResult.dmgMode;
        else if (defenseResult && defenseResult.blockValue > 0 && !defenseResult.fullNegate) initMode = 'phys';
      }
      this._setDmgMode(initMode);

      $('modal-damage').classList.remove('hidden');
      setTimeout(() => { $('dmg-amount').focus(); $('dmg-amount').select(); }, 40);
    }

    _buildOverrideButtonsHtml(unit, failRoll, preFailPts, allowOriginium, allowSpirit, sideTag) {
      if (!unit || !failRoll || failRoll.tier >= 1) return '';
      const opts = [];
      const hints = [];

      const luckChk = global.PRTSRules.canUsePointOverride(failRoll, unit, 'luck', 0);
      if (luckChk.ok) {
        opts.push(`<button type="button" class="dmg-override-btn luck" data-override="${sideTag}:luck">⚡ ${this._escape(luckChk.label)}（余 ${unit.luck || 0}）</button>`);
      } else if (luckChk.reason) {
        hints.push(luckChk.reason);
      }

      if (allowSpirit) {
        const spChk = global.PRTSRules.canUsePointOverride(failRoll, unit, 'spiritPts', preFailPts.spirit || 0);
        if (spChk.ok) {
          opts.push(`<button type="button" class="dmg-override-btn" data-override="${sideTag}:spiritPts">⚔ ${this._escape(spChk.label)}（可用 ${spChk.available}）</button>`);
        } else {
          hints.push(`战意 ${spChk.available}/3`);
        }
      }

      if (allowOriginium) {
        const origChk = global.PRTSRules.canUsePointOverride(failRoll, unit, 'originiumPts', preFailPts.orig || 0);
        const needOrig = global.PRTSRules.getOriginiumOverrideCost(unit);
        if (origChk.ok) {
          opts.push(`<button type="button" class="dmg-override-btn orig" data-override="${sideTag}:originiumPts">◈ ${this._escape(origChk.label)}（可用 ${origChk.available}）</button>`);
        } else {
          hints.push(`源能 ${origChk.available}/${needOrig}`);
        }
      }

      if (opts.length === 0 && hints.length === 0) return '';
      return `<div class="dmg-override-row">${opts.join('')}${hints.length ? `<span class="dmg-override-hint">（${this._escape(hints.join(' · '))}）</span>` : ''}</div>`;
    }

    _renderDamageBoxes() {
      if (!this.pendingAttack) return;
      const { src, dst } = this.pendingAttack;
      const attackResult = this.pendingAttackResult;
      const defenseResult = this.pendingDefense;

      // 1) 进攻方判定框
      const atkBox = $('dmg-attack-box');
      if (attackResult) {
        atkBox.classList.remove('hidden', 'miss');
        if (!attackResult.hit) atkBox.classList.add('miss');
        const modStr = attackResult.modNotes && attackResult.modNotes.length
          ? `<div style="font-size:11px;color:#fde047;">修正：${this._escape(attackResult.modNotes.join(' · '))}</div>`
          : '';
        const skDetail = attackResult.skillDetail
          ? `<div style="font-size:11px;color:var(--text-sub);margin-top:2px;">效果：${this._escape(attackResult.skillDetail)}</div>`
          : '';

        let overrideHtml = '';
        if (!attackResult.hit && Array.isArray(attackResult.rolls)) {
          const failEntry = attackResult.rolls.find((x) => x.result && x.result.tier < 1);
          if (failEntry) {
            const isArts = attackResult.actionType === 'arts_basic' || attackResult.actionType === 'arts_full';
            overrideHtml = this._buildOverrideButtonsHtml(
              src,
              failEntry.result,
              { spirit: attackResult.gainSpiritPts || 0, orig: attackResult.gainOriginiumPts || 0 },
              isArts,
              !isArts,
              'attack'
            );
          }
        }
        atkBox.innerHTML = `
          <div><strong>[${this._escape(attackResult.actionTitle)}]</strong> ${this._escape(attackResult.summary)}</div>
          ${modStr}${skDetail}${overrideHtml}
        `;
      } else {
        atkBox.classList.add('hidden');
      }

      // 2) 防卫方判定框
      const defBox = $('dmg-defense-box');
      if (defenseResult) {
        defBox.classList.remove('hidden', 'negated', 'failed');
        if (defenseResult.fullNegate) defBox.classList.add('negated');
        else if (defenseResult.rollResult && defenseResult.rollResult.tier <= 0) defBox.classList.add('failed');

        const aiLine = defenseResult.aiReason ? `<div style="color:#fca5a5;margin-bottom:2px;">${this._escape(defenseResult.aiReason)}</div>` : '';
        const counterLine = defenseResult.counterText ? `<div style="color:#fde047;margin-top:3px;font-weight:700;">⚔ ${this._escape(defenseResult.counterText)}</div>` : '';

        let defOverrideHtml = '';
        if (!defenseResult.fullNegate) {
          let failRoll = null;
          let allowOrig = false;
          let allowSpir = false;
          if (defenseResult.choice === 'reactive_arts') {
            if (!defenseResult.allSuccess && Array.isArray(defenseResult.rolls)) {
              const f = defenseResult.rolls.find((x) => x.result && x.result.tier < 1);
              if (f) { failRoll = f.result; allowOrig = true; }
            } else if (defenseResult.linkedParry && defenseResult.linkedParry.rollResult && defenseResult.linkedParry.rollResult.tier < 1) {
              failRoll = defenseResult.linkedParry.rollResult;
              allowSpir = true;
            }
          } else if (defenseResult.rollResult && defenseResult.rollResult.tier < 1) {
            failRoll = defenseResult.rollResult;
            allowSpir = true;
          }
          if (failRoll) {
            defOverrideHtml = this._buildOverrideButtonsHtml(
              dst,
              failRoll,
              { spirit: defenseResult.gainSpiritPts || 0, orig: defenseResult.gainOriginiumPts || 0 },
              allowOrig,
              allowSpir,
              'defense'
            );
          }
        }

        let counterActionHtml = '';
        if (defenseResult.counterText && dst.faction === 'player') {
          counterActionHtml = `
            <div class="dmg-counter-row">
              <button type="button" id="btn-dmg-counter-aim" class="dmg-override-btn">↺ 先结算本击并由【${this._escape(dst.name)}】指向反击【${this._escape(src.name)}】</button>
            </div>
          `;
        }

        defBox.innerHTML = `${aiLine}<div><strong>[${this._escape(defenseResult.choiceLabel)}]</strong> ${this._escape(defenseResult.summary)}</div>${counterLine}${defOverrideHtml}${counterActionHtml}`;
      } else {
        defBox.classList.add('hidden');
      }

      // 绑定改判与反击快捷按钮事件
      atkBox.querySelectorAll('[data-override]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [, ptType] = btn.dataset.override.split(':');
          this._handleAttackOverride(ptType);
        });
      });
      defBox.querySelectorAll('[data-override]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [, ptType] = btn.dataset.override.split(':');
          this._handleDefenseOverride(ptType);
        });
      });
      const counterBtn = $('btn-dmg-counter-aim');
      if (counterBtn) {
        counterBtn.addEventListener('click', () => this._confirmDamageAndCounterAim());
      }
    }

    _handleAttackOverride(ptType) {
      if (!this.pendingAttack || !this.pendingAttackResult) return;
      const { src, dst } = this.pendingAttack;
      const res = global.PRTSRules.applyRollOverrideToAttack(src, dst, this.pendingAttackResult, ptType, this.app.state);
      if (!res.ok) {
        this.toast(res.reason || '无法改判', 'warn');
        return;
      }
      src[res.costType] = Math.max(0, (Number(src[res.costType]) || 0) - res.costAmount);
      if (res.spDelta) src.sp = Math.max(0, (Number(src.sp) || 0) - res.spDelta);
      if (res.gainSpiritDelta) src.spiritPts = Math.max(0, (Number(src.spiritPts) || 0) + res.gainSpiritDelta);
      if (res.gainOriginiumDelta) src.originiumPts = Math.max(0, (Number(src.originiumPts) || 0) + res.gainOriginiumDelta);

      this.pendingAttackResult = res.atkRes;
      this.app.log(`[点数改判] ${res.atkRes.summary}`, res.atkRes.hit ? 'sys' : 'warn');

      if (res.enemyDefRes) {
        this.pendingDefense = res.enemyDefRes;
        this.app.log(`[AI自主应对] ${res.enemyDefRes.summary}`, res.enemyDefRes.fullNegate ? 'heal' : res.enemyDefRes.blockValue > 0 ? 'warn' : 'sys');
      }

      if (res.atkRes.hit && !(this.pendingDefense && this.pendingDefense.fullNegate)) {
        $('dmg-amount').value = res.atkRes.rawDmg || 1;
      } else if (!res.atkRes.hit || (this.pendingDefense && this.pendingDefense.fullNegate)) {
        $('dmg-amount').value = 0;
      }
      $('dmg-pierce').checked = Boolean(res.atkRes.pierceHalf);

      this._renderDamageBoxes();
      this._updateDamagePreview();
      this.renderInitiative();
      this.syncInspectorValues();
      this.app.markDirty();
      this.toast(res.atkRes.hit ? '已改判生效！' : '前序词条已改判，请查看后续词条结果', res.atkRes.hit ? 'success' : 'info');
    }

    _handleDefenseOverride(ptType) {
      if (!this.pendingAttack || !this.pendingDefense) return;
      const { src, dst } = this.pendingAttack;
      const distCells = Math.hypot(dst.x - src.x, dst.y - src.y);
      const res = global.PRTSRules.applyRollOverrideToDefense(dst, this.pendingDefense, ptType, distCells, this.pendingDefMeta || {});
      if (!res.ok) {
        this.toast(res.reason || '无法改判', 'warn');
        return;
      }
      dst[res.costType] = Math.max(0, (Number(dst[res.costType]) || 0) - res.costAmount);
      if (res.spDelta) dst.sp = Math.max(0, (Number(dst.sp) || 0) - res.spDelta);
      if (res.gainSpiritDelta) dst.spiritPts = Math.max(0, (Number(dst.spiritPts) || 0) + res.gainSpiritDelta);
      if (res.gainOriginiumDelta) dst.originiumPts = Math.max(0, (Number(dst.originiumPts) || 0) + res.gainOriginiumDelta);

      this.pendingDefense = res.defRes;
      this.app.log(`[防卫改判] ${res.defRes.summary}`, res.defRes.fullNegate ? 'heal' : 'warn');

      if (res.defRes.fullNegate) {
        $('dmg-amount').value = 0;
      } else if (res.defRes.blockValue > 0 && this.dmgMode === 'raw') {
        this._setDmgMode('phys');
      }

      this._renderDamageBoxes();
      this._updateDamagePreview();
      this.renderInitiative();
      this.syncInspectorValues();
      this.app.markDirty();
      this.toast(res.defRes.fullNegate ? '已改判完全免伤！' : '已改判生效！', 'success');
    }

    _confirmDamageAndCounterAim() {
      if (!this.pendingAttack) return;
      const { src: origSrc, dst: counterActor } = this.pendingAttack;
      const calc = this._computeFinalAmount();
      this.app.applyCombatResult(origSrc, counterActor, this.dmgMode, calc);
      this.pendingAttack = null;
      this.pendingDefense = null;
      this.pendingAttackResult = null;
      this.pendingDefMeta = null;
      $('modal-damage').classList.add('hidden');

      if (counterActor && origSrc) {
        this.app.activateAttackFrom(counterActor.id);
        this.app.canvas.selectedUnitId = counterActor.id;
        this.app.canvas.attackFocusTargetId = origSrc.id;
        const anchor = this.app.canvas.getUnitScreenAnchor(origSrc);
        this.showDefensePopover(counterActor, origSrc, anchor, true);
        this.toast(`已锁定反击目标【${origSrc.name}】，请选择反击招式！`, 'info');
      }
    }

    _setDmgMode(mode) {
      this.dmgMode = mode;
      $('dmg-type-tabs').querySelectorAll('.dmg-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === mode);
      });
      $('dmg-pierce-wrap').classList.toggle('hidden', mode !== 'phys' && mode !== 'arts');

      const lbl = $('dmg-input-label');
      if (mode === 'raw') lbl.textContent = '手动输入最终造成伤害（直接扣护盾与血量）';
      else if (mode === 'phys') lbl.textContent = '输入物理原始伤害（自动扣格挡值与目标护甲）';
      else if (mode === 'arts') lbl.textContent = '输入术式原始伤害（自动扣目标法抗）';
      else lbl.textContent = '输入治疗回复血量';

      this._updateDamagePreview();
    }

    _computeFinalAmount() {
      if (!this.pendingAttack) return { final: 0, text: '' };
      const { dst } = this.pendingAttack;
      const raw = Math.max(0, Math.round(Number($('dmg-amount').value) || 0));
      const pierce = $('dmg-pierce').checked;
      const blockVal = (this.pendingDefense && !this.pendingDefense.fullNegate) ? (this.pendingDefense.blockValue || 0) : 0;

      if (this.dmgMode === 'heal') {
        const after = Math.min(dst.maxHp, dst.hp + raw);
        return { final: raw, text: `回复 +${raw} HP（${dst.hp} → ${after} / ${dst.maxHp}）` };
      }

      let dmg = raw;
      let formula = `直接伤害 ${raw}`;
      if (this.dmgMode === 'phys') {
        const afterBlock = Math.max(0, raw - blockVal);
        const effArmor = pierce ? Math.ceil((dst.armor || 0) / 2) : (dst.armor || 0);
        dmg = afterBlock > 0 ? Math.max(1, afterBlock - effArmor) : 0;
        formula = `原始 ${raw}${blockVal > 0 ? ` − 格挡 ${blockVal}` : ''} − 护甲 ${effArmor}${pierce ? '(破半甲)' : ''} = ${dmg}`;
      } else if (this.dmgMode === 'arts') {
        const effRes = pierce ? Math.ceil((dst.res || 0) / 2) : (dst.res || 0);
        dmg = raw > 0 ? Math.max(1, raw - effRes) : 0;
        formula = `原始 ${raw} − 法抗 ${effRes}${pierce ? '(破半抗)' : ''} = ${dmg}`;
      }

      const shieldAbsorb = Math.min(dst.shield || 0, dmg);
      const hpLoss = dmg - shieldAbsorb;
      const afterHp = Math.max(0, dst.hp - hpLoss);
      const shNote = shieldAbsorb > 0 ? `（护盾吸收 ${shieldAbsorb}，实扣 HP ${hpLoss}）` : '';
      return { final: dmg, shieldAbsorb, hpLoss, text: `${formula}${shNote} ｜ 血量 ${dst.hp} → ${afterHp}` };
    }

    _updateDamagePreview() {
      const calc = this._computeFinalAmount();
      $('dmg-preview-calc').textContent = calc.text;
    }

    _bindDamageModal() {
      $('dmg-type-tabs').querySelectorAll('.dmg-tab').forEach((btn) => {
        btn.addEventListener('click', () => this._setDmgMode(btn.dataset.mode));
      });
      $('dmg-amount').addEventListener('input', () => this._updateDamagePreview());
      $('dmg-pierce').addEventListener('change', () => this._updateDamagePreview());

      $('form-damage').addEventListener('submit', (e) => {
        e.preventDefault();
        if (!this.pendingAttack) return;
        const { src, dst } = this.pendingAttack;
        const calc = this._computeFinalAmount();
        this.app.applyCombatResult(src, dst, this.dmgMode, calc);
        this.pendingAttack = null;
        this.pendingDefense = null;
        this.pendingAttackResult = null;
        this.pendingDefMeta = null;
        $('modal-damage').classList.add('hidden');
      });
    }

    // ========================================================================
    // 10. 1d100 判定终端 & 通用弹窗关闭
    // ========================================================================
    _bindDiceDrawer() {
      $('btn-toggle-dice').addEventListener('click', () => $('dice-drawer').classList.toggle('hidden'));
      $('btn-close-dice').addEventListener('click', () => $('dice-drawer').classList.add('hidden'));

      $('btn-roll-d100').addEventListener('click', () => {
        const target = Number($('dice-target').value) || 50;
        const mod = $('dice-mod').value;
        const r = global.PRTSRules.rollD100(target, mod);
        $('dice-result').innerHTML = `
          <div class="dice-num" style="color:${r.color}">${r.roll}</div>
          <div class="dice-grade" style="color:${r.color};font-weight:600;">${r.grade}（目标 ${target}）</div>
          <div style="font-size:10.5px;color:var(--text-muted);margin-top:3px;">${r.detail !== String(r.roll) ? '出目: ' + r.detail + ' · ' : ''}${r.note}</div>
        `;
        this.app.log(`1d100 检定(${target}) = ${r.roll} → ${r.grade}`, r.tier >= 2 ? 'sys' : r.tier < 0 ? 'dmg' : '');
      });

      $('btn-roll-atk').addEventListener('click', () => {
        const max = Math.max(1, Number($('dice-atk-max').value) || 6);
        const roll = Math.floor(Math.random() * max) + 1;
        $('dice-result').innerHTML = `
          <div class="dice-num" style="color:#ffd000">${roll}</div>
          <div class="dice-grade">攻击力投点 1d${max} = ${roll}</div>
          <div style="font-size:10.5px;color:var(--text-muted);margin-top:3px;">乘以判定「段」后减去目标护甲/法抗</div>
        `;
        this.app.log(`攻击力基数投点 1d${max} = ${roll}`, 'warn');
      });
    }

    _bindGeneralModals() {
      document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.close;
          $(targetId).classList.add('hidden');
          if (targetId === 'modal-damage') {
            this.pendingAttack = null;
            this.pendingDefense = null;
            this.pendingAttackResult = null;
            this.pendingDefMeta = null;
            this.app.canvas.attackFocusTargetId = null;
          }
          if (targetId === 'modal-unsaved') { this.pendingUnsavedCallback = null; }
        });
      });

      document.querySelectorAll('.modal-backdrop').forEach((bg) => {
        bg.addEventListener('mousedown', (e) => {
          if (e.target === bg) {
            bg.classList.add('hidden');
            if (bg.id === 'modal-damage') {
              this.pendingAttack = null;
              this.pendingDefense = null;
              this.pendingAttackResult = null;
              this.pendingDefMeta = null;
              this.app.canvas.attackFocusTargetId = null;
            }
            if (bg.id === 'modal-unsaved') { this.pendingUnsavedCallback = null; }
          }
        });
      });
    }

    _escape(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  }

  global.PRTSUI = PRTSUI;
})(window);
