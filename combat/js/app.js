/**
 * PRTS // 罗德岛战术战斗终端 V2.0 主控逻辑
 * 整合：多文件夹地图档案馆、显式保存/另存为、未保存自动弹窗与关闭提醒、
 * 修正首次清零重创逻辑、敌人 AI 自动判定、攻击指向即时防卫浮窗
 */
(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);

  class PRTSApp {
    constructor() {
      this.workspace = null;
      this.activeMapId = null;
      this.state = global.PRTSRules.createDemoState();
      this.isDirty = false;
      this.view = 'file-manager'; // 'file-manager' | 'battle'

      this.canvas = new global.TacticalCanvas($('tactical-canvas'), {
        getState: () => this.state,
        getActiveTurnUnit: () => this.getActiveTurnUnit(),
        getUnitInitRank: (unitId) => this.getUnitInitRank(unitId),
        onCanvasInteract: () => this.ui.closeCellMenu(),
        onUnitSelect: () => {},
        onUnitRightClick: (unit, cx, cy) => {
          this.ui.closeCellMenu();
          this.ui.openInspector(unit, cx, cy);
        },
        onCellRightClick: (cx, cy, clientX, clientY) => {
          this.ui.openCellMenu(cx, cy, clientX, clientY);
        },
        onUnitMoved: (unit, dist, fromPos, toPos, shiftBypass) => {
          const g = this.state.gridSize;
          const info = global.PRTSRules.calcMoveApCost(unit, fromPos || unit, toPos || unit, this.state);
          const bypass = (this.state.enforceMoveAp === false) || Boolean(shiftBypass);
          if (bypass) {
            this.log(`${unit.name} 自由移动 ${dist.toFixed(1)} 格 (${(dist * 5).toFixed(1)}m) [不耗 AP]`, '');
            this.markDirty();
            return true;
          }
          if (!info.canAfford) {
            const fx = (fromPos ? fromPos.x : unit.x) * g;
            const fy = (fromPos ? fromPos.y : unit.y) * g - g * 0.45;
            this.canvas.addFloater(fx, fy, `AP不足(${info.currentAp}/${info.totalAp})`, '#ef4444');
            this.ui.toast(`【${unit.name}】AP 不足（需 ${info.totalAp} AP，当前仅余 ${info.currentAp} AP）！按住 Shift 拖动或取消左下角「耗AP」可自由摆位`, 'warn');
            this.log(`[移动受阻] ${unit.name} 尝试移动 ${dist.toFixed(1)} 格 (${info.meters}m)，需 ${info.totalAp} AP 但仅余 ${info.currentAp} AP`, 'warn');
            return false;
          }
          unit.ap = Math.max(0, info.currentAp - info.totalAp);
          const tx = (toPos ? toPos.x : unit.x) * g;
          const ty = (toPos ? toPos.y : unit.y) * g - g * 0.45;
          this.canvas.addFloater(tx, ty, `-${info.totalAp} AP`, '#38bdf8');
          const noteTxt = info.notes.length ? `（${info.notes.join(' · ')}）` : '';
          this.log(`${unit.name} 移动了 ${dist.toFixed(1)} 格 (${info.meters}m)，消耗 ${info.totalAp} AP${noteTxt}（余 ${unit.ap}/${unit.maxAp} AP）`, 'sys');
          this.ui.renderInitiative();
          this.ui.syncInspectorValues();
          this.markDirty();
          return true;
        },
        onAttackTargetHover: (src, dst, anchor, pinned) => {
          this.ui.showDefensePopover(src, dst, anchor, pinned);
        },
        isDefensePopoverLocked: () => {
          return this.ui.pointerOverDefPop || Boolean(this.ui.defPopState && this.ui.defPopState.pinned);
        },
        onDefensePopoverReposition: () => {
          this.ui.repositionDefensePopover();
        },
        onAttackPointerMove: (cx, cy) => {
          this.ui.checkDefensePopoverDismiss(cx, cy);
        },
        onAttackTargetClear: () => {
          this.ui.hideDefensePopover();
        },
        onModeChanged: () => this._syncToolUI(),
        onStateMutated: () => this.markDirty(),
        onZoomChange: (z) => {
          $('lbl-zoom').textContent = `${Math.round(z * 100)}%`;
        }
      });

      this.ui = new global.PRTSUI(this);
      this.rosterUI = new global.PRTSRosterUI(this);

      this._bindControls();
      this._bindShortcuts();
      this._bindUnloadGuard();
      this._bootstrap();
    }

    async _bootstrap() {
      let loaded = null;
      try {
        loaded = await global.PRTSStorage.loadWorkspace();
      } catch (err) {
        console.warn('Workspace load fallback:', err);
      }
      this.workspace = loaded || global.PRTSRules.createDefaultWorkspace();

      // 启动后先进入「罗德岛战术地图文件管理器」首页，而不是直接进战斗
      this.view = 'file-manager';
      this.ui.showFileManager();
      this.ui.playIntro();

      if (!loaded) {
        global.PRTSStorage.saveWorkspace(this.workspace);
      }
    }

    // ========================================================================
    // 文件管理器 CRUD 与 保存 / 另存为 / 未保存检测
    // ========================================================================
    getActiveMapRecord() {
      if (!this.workspace || !this.activeMapId) return null;
      return this.workspace.maps.find((m) => m.id === this.activeMapId) || null;
    }

    createFolder(name) {
      const fld = { id: global.PRTSRules.createId('fld'), name, createdAt: Date.now() };
      this.workspace.folders.push(fld);
      global.PRTSStorage.saveWorkspace(this.workspace);
      this.ui.toast(`已创建文件夹【${name}】`, 'success');
      return fld;
    }

    renameFolder(folderId, newName) {
      const fld = this.workspace.folders.find((f) => f.id === folderId);
      if (!fld) return;
      fld.name = newName;
      global.PRTSStorage.saveWorkspace(this.workspace);
      this.ui.renderFileManager();
      this.ui.toast('文件夹已重命名', 'info');
    }

    deleteFolder(folderId) {
      if (this.workspace.folders.length <= 1) {
        this.ui.toast('至少保留一个文件夹', 'warn');
        return false;
      }
      const fld = this.workspace.folders.find((f) => f.id === folderId);
      if (!fld) return false;
      const mapsIn = this.workspace.maps.filter((m) => m.folderId === folderId);
      const msg = mapsIn.length > 0
        ? `删除文件夹【${fld.name}】后，其下的 ${mapsIn.length} 份地图将移入第一个文件夹。确认删除？`
        : `确认删除空文件夹【${fld.name}】？`;
      if (!confirm(msg)) return false;

      this.workspace.folders = this.workspace.folders.filter((f) => f.id !== folderId);
      const fallbackId = this.workspace.folders[0].id;
      mapsIn.forEach((m) => { m.folderId = fallbackId; });
      global.PRTSStorage.saveWorkspace(this.workspace);
      this.ui.toast(`已删除文件夹【${fld.name}】`, 'warn');
      return true;
    }

    createMapRecord(name, folderId, battleState) {
      const rec = {
        id: global.PRTSRules.createId('map'),
        folderId,
        name,
        updatedAt: Date.now(),
        state: global.PRTSStorage.deepClone(battleState)
      };
      this.workspace.maps.unshift(rec);
      global.PRTSStorage.saveWorkspace(this.workspace);
      return rec;
    }

    renameMap(mapId, newName) {
      const m = this.workspace.maps.find((x) => x.id === mapId);
      if (!m) return;
      m.name = newName;
      m.updatedAt = Date.now();
      global.PRTSStorage.saveWorkspace(this.workspace);
      this.ui.renderFileManager();
    }

    deleteMap(mapId) {
      this.workspace.maps = this.workspace.maps.filter((x) => x.id !== mapId);
      global.PRTSStorage.saveWorkspace(this.workspace);
      this.ui.renderFileManager();
      this.ui.toast('地图已删除', 'warn');
    }

    openMap(mapId) {
      const rec = this.workspace.maps.find((m) => m.id === mapId);
      if (!rec) return;
      this.activeMapId = rec.id;
      this.state = global.PRTSStorage.deepClone(rec.state);
      if (!this.state.enemyRangeMode || this.state.enemyRangeMode === 'selected') {
        this.state.enemyRangeMode = 'focus';
      }
      // 兼容旧版演示存档：若场上单位尚无结构化源石技艺/战技，自动从同名档案库补全
      const roster = this.workspace.roster || [];
      (this.state.units || []).forEach((u) => {
        const matched = roster.find((r) => r.name === u.name);
        if (!matched) return;
        if ((!u.skills || u.skills.length === 0) && (!u.arts || !u.arts.name)) {
          if (matched.arts) u.arts = global.PRTSStorage.deepClone(matched.arts);
          if (matched.skills) u.skills = [...matched.skills];
          if (matched.notableSkills) u.notableSkills = global.PRTSStorage.deepClone(matched.notableSkills);
          if (!u.baseStats && matched.baseStats) u.baseStats = global.PRTSStorage.deepClone(matched.baseStats);
        }
        if ((!u.allSkills || u.allSkills.length === 0) && Array.isArray(matched.allSkills)) {
          u.allSkills = global.PRTSStorage.deepClone(matched.allSkills);
        }
      });
      this.isDirty = false;
      this.view = 'battle';

      this.ui.showBattleView();
      this._syncControlsFromState();
      this.ui.renderInitiative(true);
      this.ui.renderLogs();
      this.canvas.selectedUnitId = null;
      this.canvas.cancelAttack();
      this.canvas.setTool('select');
      this._syncToolUI();
      this.canvas.bgSrcLoaded = '__force_reload__';
      this.canvas.syncBackgroundImage();
      setTimeout(() => {
        this.canvas._resize();
        this.canvas.resetView();
      }, 20);
    }

    markDirty() {
      if (this.view !== 'battle') return;
      if (!this.isDirty) {
        this.isDirty = true;
        this.ui.updateBattleDocHeader();
      }
    }

    async saveCurrentMap() {
      const rec = this.getActiveMapRecord();
      if (!rec) return;
      rec.state = global.PRTSStorage.deepClone(this.state);
      rec.updatedAt = Date.now();
      await global.PRTSStorage.saveWorkspace(this.workspace);
      this.isDirty = false;
      this.ui.updateBattleDocHeader();
      this.ui.toast(`已保存【${rec.name}】`, 'success');
    }

    async saveAsMap(newName, folderId) {
      const rec = this.createMapRecord(newName, folderId, this.state);
      this.activeMapId = rec.id;
      this.isDirty = false;
      this.ui.updateBattleDocHeader();
      this.ui.toast(`已另存为【${newName}】`, 'success');
    }

    requestReturnToFileManager() {
      const goBack = () => {
        this.view = 'file-manager';
        this.activeMapId = null;
        this.isDirty = false;
        this.ui.showFileManager();
      };
      if (this.isDirty) {
        this.ui.openUnsavedModal(goBack);
      } else {
        goBack();
      }
    }

    _bindUnloadGuard() {
      window.addEventListener('beforeunload', (e) => {
        if (this.view === 'battle' && this.isDirty) {
          e.preventDefault();
          e.returnValue = '当前战术地图有未保存的更改，确定要离开吗？';
          return e.returnValue;
        }
      });
    }

    // ========================================================================
    // 战斗日志与先攻顺序
    // ========================================================================
    log(text, type) {
      const now = new Date();
      const time = now.toTimeString().slice(0, 5);
      this.state.logs = this.state.logs || [];
      this.state.logs.push({ time, type: type || '', text });
      if (this.state.logs.length > 80) this.state.logs.shift();
      this.ui.renderLogs();
    }

    getOrderedUnits() {
      return [...(this.state.units || [])].sort((a, b) => {
        if ((b.mobility || 0) !== (a.mobility || 0)) return (b.mobility || 0) - (a.mobility || 0);
        if (a.faction !== b.faction) return a.faction === 'player' ? -1 : 1;
        return (a.name || '').localeCompare(b.name || '');
      });
    }

    getActiveTurnUnit() {
      const ordered = this.getOrderedUnits();
      if (ordered.length === 0) return null;
      return ordered[this.state.activeTurnIndex % ordered.length];
    }

    getUnitInitRank(unitId) {
      const ordered = this.getOrderedUnits();
      const idx = ordered.findIndex((u) => u.id === unitId);
      return idx >= 0 ? idx + 1 : null;
    }

    // ========================================================================
    // 干员与敌人档案库管理 & 从库中现选部署
    // ========================================================================
    saveRosterEntry(id, data, silent) {
      this.workspace.roster = this.workspace.roster || [];
      if (id) {
        const idx = this.workspace.roster.findIndex((x) => x.id === id);
        if (idx >= 0) {
          this.workspace.roster[idx] = Object.assign({}, this.workspace.roster[idx], data, { id });
        }
        if (!silent) this.ui.toast(`已更新档案【${data.name}】`, 'success');
      } else {
        const entry = Object.assign({
          id: global.PRTSRules.createId(data.faction === 'enemy' ? 'ros_en' : 'ros_op')
        }, global.PRTSStorage.deepClone(data));
        this.workspace.roster.unshift(entry);
        if (this.rosterUI) this.rosterUI.selectedId = entry.id;
        if (!silent) this.ui.toast(`已加入干员/敌人库【${data.name}】`, 'success');
      }
      global.PRTSStorage.saveWorkspace(this.workspace);
      if (this.rosterUI && !$('modal-roster').classList.contains('hidden')) {
        this.rosterUI.renderLibrary(false);
      }
    }

    addRosterEntries(entries) {
      this.workspace.roster = this.workspace.roster || [];
      for (let i = entries.length - 1; i >= 0; i--) {
        this.workspace.roster.unshift(entries[i]);
      }
      global.PRTSStorage.saveWorkspace(this.workspace);
    }

    deleteRosterEntry(id) {
      this.workspace.roster = (this.workspace.roster || []).filter((x) => x.id !== id);
      global.PRTSStorage.saveWorkspace(this.workspace);
      this.ui.toast('已从档案库删除', 'warn');
    }

    deployFromRoster(entry) {
      if (this.view !== 'battle') {
        this.ui.toast('请先打开一张战术地图再部署单位', 'warn');
        return;
      }
      // 将结构化源石技艺与战技拼成易读备注，同时保留原始结构方便编辑
      const noteParts = [];
      if (entry.arts && (entry.arts.name || entry.arts.effect)) {
        const a = entry.arts;
        noteParts.push(`【源石技艺·${a.name || '未命名'}】${a.premise ? '前提:' + a.premise + ' / ' : ''}${a.effect ? '效果:' + a.effect : ''}${a.overload ? ' / 强化:' + a.overload : ''}`);
      }
      if (Array.isArray(entry.skills) && entry.skills.length > 0) {
        noteParts.push(`【战技】${entry.skills.join('；')}`);
      }
      if (entry.notes) noteParts.push(entry.notes);

      // 若同名敌人多次部署，自动加编号方便区分
      let deployName = entry.name;
      if (entry.faction === 'enemy') {
        const sameCount = this.state.units.filter((u) => u.name === entry.name || u.name.startsWith(entry.name + '#')).length;
        if (sameCount > 0) deployName = `${entry.name}#${sameCount + 1}`;
      }

      const cloned = global.PRTSStorage.deepClone(entry);
      cloned.name = deployName;
      cloned.notes = noteParts.join('\n');
      this.createUnit(cloned);
    }

    // ========================================================================
    // 单位增删改 & 战斗结算（重创 = 第一次血量清零，非半血）
    // ========================================================================
    createUnit(data) {
      const g = this.state.gridSize;
      const rect = $('tactical-canvas').getBoundingClientRect();
      const centerWorld = this.canvas.screenToWorld(rect.width / 2, rect.height / 2);
      let gx = Math.floor(centerWorld.x / g) + 0.5;
      let gy = Math.floor(centerWorld.y / g) + 0.5;

      for (let i = 0; i < 12; i++) {
        const occupied = this.state.units.some((u) => Math.hypot(u.x - gx, u.y - gy) < 0.6);
        if (!occupied) break;
        gx += 1;
      }

      const unit = {
        id: global.PRTSRules.createId(data.faction === 'enemy' ? 'en' : 'op'),
        name: data.name,
        tag: data.tag,
        faction: data.faction,
        avatar: data.avatar,
        x: gx, y: gy,
        hp: data.maxHp, maxHp: data.maxHp,
        shield: 0,
        sp: data.maxSp, maxSp: data.maxSp,
        ap: data.maxAp, maxAp: data.maxAp,
        mobility: data.mobility,
        atk: data.atk, artsAtk: data.artsAtk,
        armor: data.armor, res: data.res,
        dodge: data.dodge, parry: data.parry,
        luck: data.luck,
        originiumPts: 0, spiritPts: 0,
        infection: data.infection,
        range: data.range || 3,
        rangeType: data.rangeType || global.PRTSRules.getEffectiveRangeType(data),
        showRange: data.faction === 'enemy',
        baseStats: data.baseStats ? global.PRTSStorage.deepClone(data.baseStats) : null,
        arts: data.arts ? global.PRTSStorage.deepClone(data.arts) : null,
        skills: Array.isArray(data.skills) ? [...data.skills] : [],
        notableSkills: Array.isArray(data.notableSkills) ? global.PRTSStorage.deepClone(data.notableSkills) : [],
        allSkills: Array.isArray(data.allSkills) ? global.PRTSStorage.deepClone(data.allSkills) : [],
        statuses: [],
        notes: data.notes || ''
      };

      this.state.units.push(unit);
      this.canvas.selectedUnitId = unit.id;
      this.ui.renderInitiative();
      this.log(`部署${unit.faction === 'enemy' ? '敌方' : '干员'}【${unit.name}】(HP ${unit.maxHp}${unit.maxSp > 0 ? ' / SP ' + unit.maxSp : ''})`, 'sys');
      this.ui.toast(`已部署【${unit.name}】`, 'success');
      this.markDirty();
    }

    updateUnit(id, data) {
      const u = this.state.units.find((x) => x.id === id);
      if (!u) return;
      Object.assign(u, data);
      u.hp = Math.min(u.hp, u.maxHp);
      u.sp = Math.min(u.sp, u.maxSp);
      u.ap = Math.min(u.ap, u.maxAp);
      this.ui.renderInitiative();
      this.ui.syncInspectorValues();
      this.log(`更新了【${u.name}】的档案信息`, 'sys');
      this.markDirty();
    }

    deleteUnit(id) {
      const idx = this.state.units.findIndex((x) => x.id === id);
      if (idx < 0) return;
      const [removed] = this.state.units.splice(idx, 1);
      if (this.canvas.selectedUnitId === id) this.canvas.selectedUnitId = null;
      if (this.canvas.hoveredUnitId === id) this.canvas.hoveredUnitId = null;
      if (this.canvas.attackFocusTargetId === id) this.canvas.attackFocusTargetId = null;
      if (this.canvas.attackSourceId === id) this.canvas.cancelAttack();
      if (this.ui.defPopState && (this.ui.defPopState.src?.id === id || this.ui.defPopState.dst?.id === id)) {
        this.ui.hideDefensePopover();
      }
      if (this.ui.pendingAIAttack && (this.ui.pendingAIAttack.enemyId === id || this.ui.pendingAIAttack.targetId === id)) {
        this.ui.pendingAIAttack = null;
      }
      this.ui.renderInitiative();
      this.log(`移除了单位【${removed.name}】`, 'warn');
      this.markDirty();
    }

    activateAttackFrom(unitId) {
      this.canvas.startAttackFrom(unitId);
      this._syncToolUI();
    }

    applyCombatResult(src, dst, mode, calc) {
      const g = this.state.gridSize;
      const wx = dst.x * g;
      const wy = dst.y * g - g * 0.4;

      if (mode === 'heal') {
        const before = dst.hp;
        dst.hp = Math.min(dst.maxHp, dst.hp + calc.final);
        const realHeal = dst.hp - before;
        this.canvas.addFloater(wx, wy, `+${realHeal} HP`, '#4ade80');
        this.log(`${src.name} 治疗了 ${dst.name}，回复 ${realHeal} 点血量（${dst.hp}/${dst.maxHp}）`, 'heal');
      } else {
        const wasAboveZero = dst.hp > 0;
        const hadHeavyWound = dst.statuses && dst.statuses.includes('heavyWound');

        dst.shield = Math.max(0, (dst.shield || 0) - (calc.shieldAbsorb || 0));
        dst.hp = Math.max(0, dst.hp - (calc.hpLoss || 0));

        const floaterTxt = calc.final === 0
          ? '0 伤'
          : (calc.shieldAbsorb > 0 && calc.hpLoss === 0 ? `护盾 -${calc.shieldAbsorb}` : `-${calc.final}`);
        this.canvas.addFloater(wx, wy, floaterTxt, calc.final === 0 ? '#94a3b8' : '#ef4444');
        this.log(
          `${src.name} → ${dst.name} 造成 ${calc.final} 点伤害` +
          `${calc.shieldAbsorb > 0 ? `(护盾吸收${calc.shieldAbsorb})` : ''}，剩余 HP ${dst.hp}/${dst.maxHp}`,
          calc.final > 0 ? 'dmg' : 'sys'
        );

        // ★ 修正后的重创规则：重创是【第一次血量清零】，不是半血！
        if (hadHeavyWound && calc.hpLoss > 0) {
          const dyingMsg = `⚠ 【${dst.name}】处于「重创承压」期间再次受击！立刻进入「濒死」状态（每回合末过精神意志检定）。`;
          this.log(dyingMsg, 'dmg');
          this.ui.toast(dyingMsg, 'danger');
        } else if (wasAboveZero && dst.hp <= 0) {
          const hwMsg = `⚠ 【${dst.name}】首次血量清零，触发「重创」！请立刻过「生理耐受」检定（成功进入重创承压，失败立刻进入濒死）。`;
          this.log(hwMsg, 'dmg');
          this.ui.toast(hwMsg, 'danger');
        }
      }

      this.canvas.cancelAttack();
      this._syncToolUI();
      this.ui.syncInspectorValues();
      this.markDirty();
    }

    // ========================================================================
    // 回合推进与敌方 AI 快捷入口
    // ========================================================================
    advanceTurn() {
      const ordered = this.getOrderedUnits();
      if (ordered.length === 0) return;
      this.state.activeTurnIndex = (this.state.activeTurnIndex + 1) % ordered.length;
      if (this.state.activeTurnIndex === 0) {
        this.advanceRound(true);
      } else {
        const u = ordered[this.state.activeTurnIndex];
        this.canvas.focusUnit(u);
        this.ui.renderInitiative(true);
        this.log(`轮到【${u.name}】行动 (AP ${u.ap}/${u.maxAp})`, 'sys');
        this.markDirty();
      }
    }

    advanceRound(fromTurnWrap) {
      this.state.round += 1;
      this.state.activeTurnIndex = 0;

      const reminders = [];
      this.state.units.forEach((u) => {
        u.ap = u.maxAp;
        if (u.statuses && u.statuses.includes('bleed')) {
          const bleedDmg = Math.ceil(u.maxHp * 0.1);
          reminders.push(`${u.name}流血(-${bleedDmg})`);
        }
        if (u.statuses && u.statuses.includes('dying')) {
          reminders.push(`${u.name}须过濒死意志检定`);
        }
      });

      this.ui.renderInitiative(true);
      this.ui.syncInspectorValues();
      this.log(`=== 进入第 ${this.state.round} 回合 · 全员行动点 AP 已重置 ===`, 'sys');
      if (reminders.length > 0) {
        this.ui.toast(`回合末提醒：${reminders.join('；')}`, 'warn');
      } else if (!fromTurnWrap) {
        this.ui.toast(`已进入第 ${this.state.round} 回合，全员 AP 已重置`, 'info');
      }
      this.markDirty();
    }

    triggerEnemyAIQuick() {
      // 优先选择：当前行动的敌人 -> 当前选中的敌人 -> 场上第一个存活敌人
      const active = this.getActiveTurnUnit();
      const selected = this.state.units.find((u) => u.id === this.canvas.selectedUnitId);
      let enemy = null;
      if (active && active.faction === 'enemy') enemy = active;
      else if (selected && selected.faction === 'enemy') enemy = selected;
      else enemy = this.state.units.find((u) => u.faction === 'enemy');

      if (!enemy) {
        this.ui.toast('当前地图没有敌方单位可供 AI 判定', 'warn');
        return;
      }
      this.canvas.focusUnit(enemy);
      this.ui.showEnemyAIModal(enemy);
    }

    // ========================================================================
    // 控件绑定与快捷键
    // ========================================================================
    _syncControlsFromState() {
      $('range-grid-size').value = this.state.gridSize;
      $('lbl-grid-size').textContent = `${this.state.gridSize}px`;
      $('chk-snap-grid').checked = this.state.snapToGrid;
      $('chk-show-grid').checked = this.state.showGrid;
      $('chk-move-ap').checked = this.state.enforceMoveAp !== false;
      $('btn-clear-bg').style.display = this.state.backgroundImage ? '' : 'none';
      this._updateRangeModeBtn();
    }

    _updateRangeModeBtn() {
      const map = { focus: '范围: 聚焦', all: '范围: 全部', off: '范围: 隐藏' };
      $('btn-enemy-range-mode').textContent = map[this.state.enemyRangeMode] || '范围: 聚焦';
    }

    _syncToolUI() {
      const tool = this.canvas.tool;
      document.querySelectorAll('.left-dock .dock-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tool === tool);
      });
      this.ui.updateModeBanner();
    }

    _bindControls() {
      $('btn-skip-intro').addEventListener('click', () => this.ui.dismissIntro());
      $('btn-replay-intro').addEventListener('click', () => this.ui.playIntro());

      // 返回地图库 / 保存 / 另存为
      $('btn-back-fm').addEventListener('click', () => this.requestReturnToFileManager());
      $('btn-save-map').addEventListener('click', () => this.saveCurrentMap());
      $('btn-save-as-map').addEventListener('click', () => this.ui.openSaveAsModal());

      // 回合与敌方 AI
      $('btn-next-turn').addEventListener('click', () => this.advanceTurn());
      $('btn-next-round').addEventListener('click', () => this.advanceRound(false));
      $('btn-enemy-ai').addEventListener('click', () => this.triggerEnemyAIQuick());

      // 导入地图底图
      $('input-map-bg').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const dataUrl = await global.PRTSStorage.readImageAsDataURL(file, 2600);
          this.state.backgroundImage = dataUrl;
          $('btn-clear-bg').style.display = '';
          this.canvas.syncBackgroundImage();
          this.log(`已导入自定义地图底图：${file.name}`, 'sys');
          this.ui.toast('地图底图已导入，记得点击顶部「保存」', 'success');
          this.markDirty();
        } catch (_) {
          this.ui.toast('底图加载失败', 'danger');
        }
        e.target.value = '';
      });

      $('btn-clear-bg').addEventListener('click', () => {
        this.state.backgroundImage = null;
        $('btn-clear-bg').style.display = 'none';
        this.canvas.syncBackgroundImage();
        this.canvas.resetView();
        this.log('已恢复默认罗德岛战术蓝图底图', 'sys');
        this.markDirty();
      });

      $('btn-add-unit').addEventListener('click', () => this.ui.openUnitModal(null));

      $('btn-enemy-range-mode').addEventListener('click', () => {
        const order = ['focus', 'all', 'off'];
        const cur = order.indexOf(this.state.enemyRangeMode);
        this.state.enemyRangeMode = order[(cur + 1) % order.length];
        this._updateRangeModeBtn();
        this.markDirty();
      });

      document.querySelectorAll('.left-dock .dock-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const t = btn.dataset.tool;
          if (t === 'attack' && this.canvas.selectedUnitId) {
            this.canvas.startAttackFrom(this.canvas.selectedUnitId);
          } else {
            this.canvas.setTool(t);
          }
          this._syncToolUI();
        });
      });

      $('btn-cancel-mode').addEventListener('click', () => {
        this.canvas.cancelAttack();
        this.canvas.setTool('select');
        this._syncToolUI();
      });

      $('range-grid-size').addEventListener('input', (e) => {
        this.state.gridSize = Number(e.target.value);
        $('lbl-grid-size').textContent = `${this.state.gridSize}px`;
        this.markDirty();
      });

      $('chk-snap-grid').addEventListener('change', (e) => {
        this.state.snapToGrid = e.target.checked;
        this.markDirty();
      });

      $('chk-show-grid').addEventListener('change', (e) => {
        this.state.showGrid = e.target.checked;
        this.markDirty();
      });

      $('chk-move-ap').addEventListener('change', (e) => {
        this.state.enforceMoveAp = e.target.checked;
        this.ui.toast(e.target.checked ? '已开启【移动扣减 AP】' : '已切换为【自由摆位】（移动不耗 AP）', 'info');
        this.markDirty();
      });

      $('btn-reset-view').addEventListener('click', () => this.canvas.resetView());
      $('btn-toggle-log').addEventListener('click', () => $('log-panel').classList.toggle('collapsed'));

      const menu = $('scene-dropdown');
      $('btn-scene-menu').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.toggle('hidden');
      });
      document.addEventListener('click', (e) => {
        menu.classList.add('hidden');
        if (!e.target.closest('#cell-context-menu')) this.ui.closeCellMenu();
      });

      $('btn-export-json').addEventListener('click', () => {
        const rec = this.getActiveMapRecord();
        global.PRTSStorage.exportMapToFile(rec ? rec.name : 'PRTS战局', this.state);
        this.ui.toast('战局已导出为 .json 文件', 'success');
      });

      $('btn-clear-terrain').addEventListener('click', () => {
        this.state.terrains = {};
        this.log('已清空全部地图要素', 'warn');
        this.markDirty();
      });

      $('btn-clear-all').addEventListener('click', () => {
        if (!confirm('确认清空当前地图的全部单位与要素？')) return;
        this.state.units = [];
        this.state.terrains = {};
        this.state.round = 1;
        this.state.activeTurnIndex = 0;
        this.ui.closeInspector();
        this.ui.renderInitiative();
        this.log('战场已清空', 'warn');
        this.markDirty();
      });

      $('btn-help').addEventListener('click', () => $('modal-help').classList.remove('hidden'));
    }

    _bindShortcuts() {
      window.addEventListener('keydown', (e) => {
        // Ctrl + S 快捷保存当前地图
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          if (this.view === 'battle') {
            e.preventDefault();
            this.saveCurrentMap();
          }
          return;
        }

        if (!$('intro-overlay').classList.contains('hidden')) {
          if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape') {
            e.preventDefault();
            this.ui.dismissIntro();
          }
          return;
        }

        if (this.view !== 'battle') {
          if (e.code === 'Escape') {
            $('modal-new-map').classList.add('hidden');
            if (!$('modal-unit').classList.contains('hidden')) $('modal-unit').classList.add('hidden');
            else this.rosterUI.closeLibrary();
          }
          return;
        }

        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
          if (e.code === 'Escape') document.activeElement.blur();
          return;
        }

        const hasOpenModal = Boolean(document.querySelector('.modal-backdrop:not(.hidden)'));

        if (e.code === 'Space') {
          if (hasOpenModal) return;
          e.preventDefault();
          this.canvas.spaceDown = true;
          this.canvas._updateCursor();
          return;
        }

        if (e.code === 'Escape') {
          this.ui.closeInspector();
          this.ui.closeCellMenu();
          this.ui.hideDefensePopover();
          if (!$('modal-unit').classList.contains('hidden')) {
            $('modal-unit').classList.add('hidden');
            return;
          }
          if (!$('modal-roster').classList.contains('hidden')) {
            this.rosterUI.closeLibrary();
            return;
          }
          this.ui.pendingAttack = null;
          this.ui.pendingDefense = null;
          this.ui.pendingAIAttack = null;
          $('modal-damage').classList.add('hidden');
          $('modal-save-as').classList.add('hidden');
          $('modal-unsaved').classList.add('hidden');
          $('modal-ai-result').classList.add('hidden');
          $('modal-help').classList.add('hidden');
          this.canvas.cancelAttack();
          this.canvas.setTool('select');
          this._syncToolUI();
          return;
        }

        const key = e.key.toLowerCase();
        if (key === 'v') { this.canvas.setTool('select'); this._syncToolUI(); }
        else if (key === 'a') {
          if (this.canvas.selectedUnitId) this.canvas.startAttackFrom(this.canvas.selectedUnitId);
          else this.canvas.setTool('attack');
          this._syncToolUI();
        } else if (key === '1') { this.canvas.setTool('terrain:obstacle'); this._syncToolUI(); }
        else if (key === '2') { this.canvas.setTool('terrain:high1'); this._syncToolUI(); }
        else if (key === '3') { this.canvas.setTool('terrain:high2'); this._syncToolUI(); }
        else if (key === '4') { this.canvas.setTool('terrain:catastrophe'); this._syncToolUI(); }
        else if (key === '5') { this.canvas.setTool('terrain:cover'); this._syncToolUI(); }
        else if (key === '6') { this.canvas.setTool('terrain:water'); this._syncToolUI(); }
        else if (key === 'e') { this.canvas.setTool('terrain:erase'); this._syncToolUI(); }
      });

      window.addEventListener('keyup', (e) => {
        if (e.code === 'Space') {
          this.canvas.spaceDown = false;
          this.canvas._updateCursor();
        }
      });
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    global.prtsApp = new PRTSApp();
  });
})(window);
