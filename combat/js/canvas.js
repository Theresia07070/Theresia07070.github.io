/**
 * PRTS 战术地图画布渲染与交互引擎 (V2.0 工业极简升级版)
 * - 地形支持：画笔左键涂抹 / 同类单击擦除 / 画笔右键直接擦除 / 选择模式下右键格子菜单删除
 * - 敌人范围：聚焦模式默认极简轮廓，悬停/选中展开暗红向心圆，多敌不凌乱
 * - 先攻显性：地图棋子自带 #1/#2 顺位角标 + 当前行动者明黄旋转锁定框与 ACTING 标志
 */
(function (global) {
  'use strict';

  class TacticalCanvas {
    constructor(canvasEl, callbacks) {
      this.canvas = canvasEl;
      this.ctx = canvasEl.getContext('2d');
      this.cb = callbacks || {};

      this.zoom = 1;
      this.offsetX = 110;
      this.offsetY = 128;

      this.bgImage = null;
      this.bgSrcLoaded = null;
      this.avatarCache = new Map();

      this.tool = 'select'; // 'select' | 'attack' | 'pan' | 'terrain:*'
      this.selectedUnitId = null;
      this.hoveredUnitId = null;
      this.hoveredCell = null;

      this.draggingUnit = null;
      this.dragStartPos = null;
      this.dragStartScreen = null;
      this.dragOffsetWorld = null;
      this.dragMoved = false;

      this.isPanning = false;
      this.spaceDown = false;
      this.shiftDown = false;
      this.panStart = null;

      // 地形绘制与右键擦除状态
      this.isPainting = false;
      this.paintMode = 'draw'; // 'draw' | 'erase'
      this.paintStrokeCells = new Set();

      this.attackSourceId = null;
      this.attackFocusTargetId = null;
      this.mouseWorld = { x: 0, y: 0 };
      this.mouseScreen = { x: 0, y: 0 };
      this._lastClientX = 0;
      this._lastClientY = 0;
      this._anyStackAnimating = false;

      this.floaters = [];
      this.animTime = 0;
      this.lastFrameTime = 0;

      // 单位视觉布局缓存 & 同格多单位花瓣展开动画状态
      this.unitLayouts = new Map();
      this.stackGroups = new Map();
      this.stackExpandState = new Map();
      this.pointerInCanvas = false;

      this._bindEvents();
      this._resize();
      this._loop();
    }

    getState() { return this.cb.getState(); }

    setTool(tool) {
      this.tool = tool;
      if (tool !== 'attack') {
        this.attackSourceId = null;
        this.attackFocusTargetId = null;
        if (this.cb.onAttackTargetClear) this.cb.onAttackTargetClear();
      }
      this._updateCursor();
    }

    startAttackFrom(unitId) {
      this.tool = 'attack';
      this.attackSourceId = unitId;
      this.attackFocusTargetId = null;
      this.selectedUnitId = unitId;
      if (this.cb.onAttackTargetClear) this.cb.onAttackTargetClear();
      this._updateCursor();
    }

    cancelAttack() {
      this.attackSourceId = null;
      this.attackFocusTargetId = null;
      if (this.cb.onAttackTargetClear) this.cb.onAttackTargetClear();
      if (this.tool === 'attack') this.tool = 'select';
      this._updateCursor();
    }

    addFloater(worldX, worldY, text, color) {
      this.floaters.push({
        x: worldX,
        y: worldY,
        text,
        color: color || '#ef4444',
        born: performance.now(),
        duration: 1350
      });
    }

    focusUnit(unit) {
      if (!unit) return;
      const g = this.getState().gridSize;
      const rect = this.canvas.getBoundingClientRect();
      this.offsetX = rect.width / 2 - unit.x * g * this.zoom;
      this.offsetY = (rect.height + 64) / 2 - unit.y * g * this.zoom;
      this.selectedUnitId = unit.id;
    }

    resetView() {
      const state = this.getState();
      const g = state.gridSize;
      const rect = this.canvas.getBoundingClientRect();
      this.zoom = 1;
      let mapW = 16 * g;
      let mapH = 10 * g;
      if (this.bgImage && this.bgImage.complete && this.bgImage.naturalWidth > 0) {
        mapW = this.bgImage.naturalWidth;
        mapH = this.bgImage.naturalHeight;
        const fitZoom = Math.min((rect.width - 150) / mapW, (rect.height - 190) / mapH, 1.2);
        this.zoom = Math.max(0.35, Math.min(1.5, Number(fitZoom.toFixed(2))));
      }
      this.offsetX = Math.round((rect.width - mapW * this.zoom) / 2) + 18;
      this.offsetY = Math.round((rect.height - mapH * this.zoom) / 2) + 38;
      if (this.cb.onZoomChange) this.cb.onZoomChange(this.zoom);
    }

    syncBackgroundImage() {
      const src = this.getState().backgroundImage;
      if (src === this.bgSrcLoaded) return;
      this.bgSrcLoaded = src;
      if (!src) {
        this.bgImage = null;
        return;
      }
      const expectedSrc = src;
      const img = new Image();
      img.onload = () => {
        if (this.bgSrcLoaded === expectedSrc) {
          this.bgImage = img;
          this.resetView();
        }
      };
      img.src = src;
    }

    _getAvatarImg(src) {
      if (!src) return null;
      let img = this.avatarCache.get(src);
      if (!img) {
        img = new Image();
        img.src = src;
        this.avatarCache.set(src, img);
      }
      return img.complete && img.naturalWidth > 0 ? img : null;
    }

    screenToWorld(sx, sy) {
      return {
        x: (sx - this.offsetX) / this.zoom,
        y: (sy - this.offsetY) / this.zoom
      };
    }

    worldToScreen(wx, wy) {
      return {
        x: wx * this.zoom + this.offsetX,
        y: wy * this.zoom + this.offsetY
      };
    }

    getUnitVisualLayout(unit) {
      if (!unit) return null;
      const cached = this.unitLayouts.get(unit.id);
      if (cached) return cached;
      const g = this.getState().gridSize;
      const r = Math.max(12, Math.min(34, g * 0.305));
      return {
        cx: unit.x * g,
        cy: unit.y * g - g * 0.035,
        r,
        scale: 1,
        stackKey: null,
        stackCount: 1,
        stackIndex: 0,
        expandT: 0
      };
    }

    getUnitScreenAnchor(unit) {
      const rect = this.canvas.getBoundingClientRect();
      const lay = this.getUnitVisualLayout(unit);
      const s = this.worldToScreen(lay.cx, lay.cy);
      const anchor = {
        x: rect.left + s.x,
        y: rect.top + s.y,
        r: (lay.r + 6) * this.zoom,
        preferSide: 'right',
        clearLeftX: null,
        clearRightX: null
      };
      if (lay.stackKey && this.stackGroups.has(lay.stackKey)) {
        const grp = this.stackGroups.get(lay.stackKey);
        const gs = this.worldToScreen(grp.centerX, grp.centerY);
        const dx = lay.cx - grp.centerX;
        const outerR = (grp.fanRadius + lay.r + 8) * this.zoom;
        anchor.clearLeftX = rect.left + gs.x - outerR;
        anchor.clearRightX = rect.left + gs.x + outerR;
        if (dx < -3) anchor.preferSide = 'left';
        else if (dx > 3) anchor.preferSide = 'right';
        else anchor.preferSide = 'outer-right';
      }
      return anchor;
    }

    worldToCell(wx, wy) {
      const g = this.getState().gridSize;
      return { cx: Math.floor(wx / g), cy: Math.floor(wy / g) };
    }

    hitTestUnit(wx, wy) {
      const state = this.getState();
      const g = state.gridSize;
      const ordered = this._getRenderOrderedUnits(state);
      for (let i = ordered.length - 1; i >= 0; i--) {
        const u = ordered[i];
        const lay = this.getUnitVisualLayout(u);
        const hitR = lay.r + Math.max(4, lay.r * 0.28);
        const dx = wx - lay.cx;
        const dy = wy - lay.cy;
        if (dx * dx + dy * dy <= hitR * hitR) return u;
      }
      return null;
    }

    _updateCursor() {
      if (this.isPanning || this.spaceDown || this.tool === 'pan') {
        this.canvas.style.cursor = this.isPanning ? 'grabbing' : 'grab';
      } else if (this.tool === 'attack') {
        this.canvas.style.cursor = 'crosshair';
      } else if (this.tool.startsWith('terrain:')) {
        this.canvas.style.cursor = 'cell';
      } else if (this.draggingUnit) {
        this.canvas.style.cursor = 'grabbing';
      } else if (this.hoveredUnitId) {
        this.canvas.style.cursor = 'pointer';
      } else {
        this.canvas.style.cursor = 'default';
      }
    }

    _resize() {
      const dpr = window.devicePixelRatio || 1;
      const rect = this.canvas.getBoundingClientRect();
      this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    _bindEvents() {
      window.addEventListener('resize', () => this._resize());

      this.canvas.addEventListener('mouseenter', () => {
        this.pointerInCanvas = true;
      });
      this.canvas.addEventListener('mouseleave', () => {
        this.pointerInCanvas = false;
        if (!this.draggingUnit && !(this.cb.isDefensePopoverLocked && this.cb.isDefensePopoverLocked())) {
          this.hoveredUnitId = null;
        }
      });

      this.canvas.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        // 地形画笔模式下，右键用于直接擦除（已在 mousedown 处理），不弹出菜单
        if (this.tool.startsWith('terrain:')) return;

        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const w = this.screenToWorld(sx, sy);
        const unit = this.hitTestUnit(w.x, w.y);

        if (unit) {
          this.selectedUnitId = unit.id;
          if (this.cb.onUnitRightClick) this.cb.onUnitRightClick(unit, e.clientX, e.clientY);
        } else if (this.tool === 'attack') {
          this.cancelAttack();
          if (this.cb.onModeChanged) this.cb.onModeChanged();
        } else {
          // 右键地图格子 -> 打开地形快捷删除/编辑菜单
          const { cx, cy } = this.worldToCell(w.x, w.y);
          if (this.cb.onCellRightClick) this.cb.onCellRightClick(cx, cy, e.clientX, e.clientY);
        }
      });

      this.canvas.addEventListener('mousedown', (e) => {
        if (this.cb.onCanvasInteract) this.cb.onCanvasInteract();
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const w = this.screenToWorld(sx, sy);
        this.mouseScreen = { x: sx, y: sy };
        this.mouseWorld = w;

        // 中键 或 Space+左键 或 平移工具 => 拖动画布
        if (e.button === 1 || (e.button === 0 && (this.spaceDown || this.tool === 'pan'))) {
          e.preventDefault();
          this.isPanning = true;
          this.panStart = { x: sx, y: sy, ox: this.offsetX, oy: this.offsetY };
          this._updateCursor();
          return;
        }

        // 地形画笔模式：左键绘制（同种单击切换删除），右键直接擦除！
        if (this.tool.startsWith('terrain:')) {
          const { cx, cy } = this.worldToCell(w.x, w.y);
          const key = `${cx},${cy}`;
          const brushType = this.tool.split(':')[1];
          this.paintStrokeCells.clear();

          if (e.button === 2 || brushType === 'erase') {
            this.isPainting = true;
            this.paintMode = 'erase';
            this._applyTerrainCell(cx, cy, 'erase');
            this.paintStrokeCells.add(key);
            return;
          }
          if (e.button === 0) {
            this.isPainting = true;
            // 单击已有同类地形直接切换为擦除，体验非常丝滑
            if (this.getState().terrains[key] === brushType) {
              this.paintMode = 'erase';
              this._applyTerrainCell(cx, cy, 'erase');
            } else {
              this.paintMode = 'draw';
              this._applyTerrainCell(cx, cy, brushType);
            }
            this.paintStrokeCells.add(key);
            return;
          }
        }

        if (e.button !== 0) return;

        // 攻击指向模式
        if (this.tool === 'attack') {
          const hit = this.hitTestUnit(w.x, w.y);
          if (!this.attackSourceId) {
            if (hit) {
              const hitLay = this.getUnitVisualLayout(hit);
              // 若点击在尚未完全展开的多人格上，直接选中该单位并让其展开；展开后可直接选任意花瓣
              this.attackSourceId = hit.id;
              this.selectedUnitId = hit.id;
              if (this.cb.onModeChanged) this.cb.onModeChanged();
            }
          } else {
            if (hit && hit.id !== this.attackSourceId) {
              const src = this.getState().units.find((u) => u.id === this.attackSourceId);
              this.attackFocusTargetId = hit.id;
              if (src && this.cb.onAttackTargetHover) {
                const anchor = this.getUnitScreenAnchor(hit);
                this.cb.onAttackTargetHover(src, hit, anchor, true);
              }
            } else if (!hit) {
              if (this.attackFocusTargetId) {
                // 已锁定目标浮窗时点击空白：先关闭当前浮窗，保留攻击发起者方便另选目标
                this.attackFocusTargetId = null;
                if (this.cb.onAttackTargetClear) this.cb.onAttackTargetClear();
              } else {
                this.attackSourceId = null;
                this.attackFocusTargetId = null;
                if (this.cb.onAttackTargetClear) this.cb.onAttackTargetClear();
                if (this.cb.onModeChanged) this.cb.onModeChanged();
              }
            }
          }
          return;
        }

        // 选择 / 拖动棋子模式
        const hit = this.hitTestUnit(w.x, w.y);
        if (hit) {
          const hitLay = this.getUnitVisualLayout(hit);
          this.selectedUnitId = hit.id;
          this.draggingUnit = hit;
          this.dragStartPos = { x: hit.x, y: hit.y };
          this.dragStartScreen = { x: sx, y: sy };
          this.dragOffsetWorld = { dx: w.x - hitLay.cx, dy: w.y - hitLay.cy };
          this.dragMoved = false;
          this._updateCursor();
          if (this.cb.onUnitSelect) this.cb.onUnitSelect(hit);
        } else {
          this.selectedUnitId = null;
          if (this.cb.onUnitSelect) this.cb.onUnitSelect(null);
          this.isPanning = true;
          this.panStart = { x: sx, y: sy, ox: this.offsetX, oy: this.offsetY };
          this._updateCursor();
        }
      });

      window.addEventListener('mousemove', (e) => {
        this.shiftDown = Boolean(e.shiftKey);
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const w = this.screenToWorld(sx, sy);
        this.mouseScreen = { x: sx, y: sy };
        this._lastClientX = e.clientX;
        this._lastClientY = e.clientY;
        this.mouseWorld = w;
        this.hoveredCell = this.worldToCell(w.x, w.y);

        if (this.isPanning && this.panStart) {
          this.offsetX = this.panStart.ox + (sx - this.panStart.x);
          this.offsetY = this.panStart.oy + (sy - this.panStart.y);
          if (this.cb.onDefensePopoverReposition) this.cb.onDefensePopoverReposition();
          return;
        }

        if (this.isPainting && this.tool.startsWith('terrain:')) {
          const { cx, cy } = this.hoveredCell;
          const key = `${cx},${cy}`;
          if (!this.paintStrokeCells.has(key)) {
            const targetType = this.paintMode === 'erase' ? 'erase' : this.tool.split(':')[1];
            this._applyTerrainCell(cx, cy, targetType);
            this.paintStrokeCells.add(key);
          }
          return;
        }

        if (this.draggingUnit) {
          const g = this.getState().gridSize;
          if (!this.dragMoved && this.dragStartScreen) {
            if (Math.hypot(sx - this.dragStartScreen.x, sy - this.dragStartScreen.y) <= 6) {
              return;
            }
            this.dragMoved = true;
          }
          const off = this.dragOffsetWorld || { dx: 0, dy: 0 };
          this.draggingUnit.x = (w.x - off.dx) / g;
          this.draggingUnit.y = (w.y - off.dy) / g;
          return;
        }

        // ★ 关键修复：当鼠标位于防卫选择浮窗、右键面板、顶栏等 DOM 图层之上时，
        // 绝不穿透命中底层的其他干员/敌人，防止按钮被抢占焦点导致点不到！
        if (e.target !== this.canvas) {
          this.pointerInCanvas = false;
          return;
        }
        this.pointerInCanvas = true;

        const hit = this.hitTestUnit(w.x, w.y);
        const newHoverId = hit ? hit.id : null;
        if (newHoverId !== this.hoveredUnitId) {
          this.hoveredUnitId = newHoverId;
          this._updateCursor();
        }

        // 指向攻击模式下：虚线指向目标后立即弹出浮窗（多人格待花瓣展开至清晰位置后再弹出，防止盖住同格队友/敌人）
        if (this.tool === 'attack' && this.attackSourceId) {
          this._evaluateAttackHover(hit, e.clientX, e.clientY);
        }
      });

      window.addEventListener('mouseup', (e) => {
        this.shiftDown = Boolean(e && e.shiftKey);
        if (this.isPanning) {
          this.isPanning = false;
          this.panStart = null;
          this._updateCursor();
        }
        if (this.isPainting) {
          this.isPainting = false;
          this.paintStrokeCells.clear();
          if (this.cb.onStateMutated) this.cb.onStateMutated(false);
        }
        if (this.draggingUnit) {
          const u = this.draggingUnit;
          const start = this.dragStartPos;
          const moved = this.dragMoved;
          const state = this.getState();

          if (moved && state.snapToGrid) {
            u.x = Math.floor(u.x) + 0.5;
            u.y = Math.floor(u.y) + 0.5;
          }

          this.draggingUnit = null;
          this.dragStartPos = null;
          this.dragStartScreen = null;
          this.dragOffsetWorld = null;
          this.dragMoved = false;
          this._updateCursor();

          if (moved) {
            const dist = Math.hypot(u.x - start.x, u.y - start.y);
            if (dist >= 0.25 && this.cb.onUnitMoved) {
              const allowed = this.cb.onUnitMoved(u, dist, start, { x: u.x, y: u.y }, Boolean(e && e.shiftKey));
              if (allowed === false) {
                u.x = start.x;
                u.y = start.y;
              }
            }
          }
        }
      });

      window.addEventListener('blur', () => {
        this.spaceDown = false;
        this.shiftDown = false;
        this.isPanning = false;
        this.panStart = null;
        this.isPainting = false;
        this.paintStrokeCells.clear();
        if (this.draggingUnit && this.dragStartPos && !this.dragMoved) {
          this.draggingUnit.x = this.dragStartPos.x;
          this.draggingUnit.y = this.dragStartPos.y;
        }
        this.draggingUnit = null;
        this.dragStartPos = null;
        this.dragStartScreen = null;
        this.dragOffsetWorld = null;
        this.dragMoved = false;
        this._updateCursor();
      });

      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        const newZoom = Math.max(0.3, Math.min(2.6, this.zoom * factor));
        const wx = (sx - this.offsetX) / this.zoom;
        const wy = (sy - this.offsetY) / this.zoom;
        this.zoom = newZoom;
        this.offsetX = sx - wx * this.zoom;
        this.offsetY = sy - wy * this.zoom;
        if (this.cb.onZoomChange) this.cb.onZoomChange(this.zoom);
        if (this.cb.onDefensePopoverReposition) this.cb.onDefensePopoverReposition();
      }, { passive: false });

      // 移动端画布触控支持：单指拖拽单位(含V2.0移动AP校验回弹)/视野/画地形、长按唤出单位档案或格子菜单、双指捏合缩放平移
      let pinchState = null;
      let longPressTimer = null;
      let longPressTriggered = false;
      let touchStartClient = null;

      const clearLongPress = () => {
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      };

      const finishSingleTouch = () => {
        clearLongPress();
        if (this.isPanning) {
          this.isPanning = false;
          this.panStart = null;
        }
        if (this.isPainting) {
          this.isPainting = false;
          this.paintStrokeCells.clear();
          if (this.cb.onStateMutated) this.cb.onStateMutated(false);
        }
        if (this.draggingUnit) {
          const u = this.draggingUnit;
          const start = this.dragStartPos;
          const moved = this.dragMoved;
          const state = this.getState();
          if (moved && state.snapToGrid) {
            u.x = Math.floor(u.x) + 0.5;
            u.y = Math.floor(u.y) + 0.5;
          }
          this.draggingUnit = null;
          this.dragStartPos = null;
          this.dragStartScreen = null;
          this.dragOffsetWorld = null;
          this.dragMoved = false;
          if (moved && start) {
            const dist = Math.hypot(u.x - start.x, u.y - start.y);
            if (dist >= 0.25 && this.cb.onUnitMoved) {
              const allowed = this.cb.onUnitMoved(u, dist, start, { x: u.x, y: u.y }, false);
              if (allowed === false) {
                u.x = start.x;
                u.y = start.y;
              }
            }
          }
        }
        this._updateCursor();
      };

      this.canvas.addEventListener('touchstart', (e) => {
        e.preventDefault();
        if (this.cb.onCanvasInteract) this.cb.onCanvasInteract();
        const rect = this.canvas.getBoundingClientRect();

        if (e.touches.length === 2) {
          finishSingleTouch();
          const t1 = e.touches[0];
          const t2 = e.touches[1];
          const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
          const midY = (t1.clientY + t2.clientY) / 2 - rect.top;
          pinchState = {
            dist: Math.max(10, Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY)),
            zoom: this.zoom,
            worldMidX: (midX - this.offsetX) / this.zoom,
            worldMidY: (midY - this.offsetY) / this.zoom
          };
          return;
        }

        if (e.touches.length !== 1) return;
        pinchState = null;
        longPressTriggered = false;

        const t = e.touches[0];
        const sx = t.clientX - rect.left;
        const sy = t.clientY - rect.top;
        const w = this.screenToWorld(sx, sy);
        this.mouseScreen = { x: sx, y: sy };
        this.mouseWorld = w;
        this._lastClientX = t.clientX;
        this._lastClientY = t.clientY;
        this.pointerInCanvas = true;
        touchStartClient = { x: t.clientX, y: t.clientY };

        if (this.tool === 'pan') {
          this.isPanning = true;
          this.panStart = { x: sx, y: sy, ox: this.offsetX, oy: this.offsetY };
          return;
        }

        if (this.tool.startsWith('terrain:')) {
          const { cx, cy } = this.worldToCell(w.x, w.y);
          const key = `${cx},${cy}`;
          const brushType = this.tool.split(':')[1];
          this.paintStrokeCells.clear();
          this.isPainting = true;
          if (brushType === 'erase' || this.getState().terrains[key] === brushType) {
            this.paintMode = 'erase';
            this._applyTerrainCell(cx, cy, 'erase');
          } else {
            this.paintMode = 'draw';
            this._applyTerrainCell(cx, cy, brushType);
          }
          this.paintStrokeCells.add(key);
          return;
        }

        const hit = this.hitTestUnit(w.x, w.y);

        if (this.tool === 'attack') {
          if (!this.attackSourceId) {
            if (hit) {
              this.attackSourceId = hit.id;
              this.selectedUnitId = hit.id;
              if (this.cb.onModeChanged) this.cb.onModeChanged();
            }
          } else if (hit && hit.id !== this.attackSourceId) {
            const src = this.getState().units.find((u) => u.id === this.attackSourceId);
            this.attackFocusTargetId = hit.id;
            if (src && this.cb.onAttackTargetHover) {
              const anchor = this.getUnitScreenAnchor(hit);
              this.cb.onAttackTargetHover(src, hit, anchor, true);
            }
          } else if (!hit) {
            if (this.attackFocusTargetId) {
              this.attackFocusTargetId = null;
              if (this.cb.onAttackTargetClear) this.cb.onAttackTargetClear();
            } else {
              this.attackSourceId = null;
              this.attackFocusTargetId = null;
              if (this.cb.onAttackTargetClear) this.cb.onAttackTargetClear();
              if (this.cb.onModeChanged) this.cb.onModeChanged();
            }
          }
          return;
        }

        // 选择/拖动模式 + 长按 520ms 唤出单位数值面板或地形菜单
        clearLongPress();
        longPressTimer = setTimeout(() => {
          longPressTriggered = true;
          this.draggingUnit = null;
          this.isPanning = false;
          this.panStart = null;
          if (hit) {
            this.selectedUnitId = hit.id;
            if (this.cb.onUnitRightClick) this.cb.onUnitRightClick(hit, t.clientX, t.clientY);
          } else {
            const { cx, cy } = this.worldToCell(w.x, w.y);
            if (this.cb.onCellRightClick) this.cb.onCellRightClick(cx, cy, t.clientX, t.clientY);
          }
        }, 520);

        if (hit) {
          const hitLay = this.getUnitVisualLayout(hit);
          this.selectedUnitId = hit.id;
          this.draggingUnit = hit;
          this.dragStartPos = { x: hit.x, y: hit.y };
          this.dragStartScreen = { x: sx, y: sy };
          this.dragOffsetWorld = { dx: w.x - hitLay.cx, dy: w.y - hitLay.cy };
          this.dragMoved = false;
          if (this.cb.onUnitSelect) this.cb.onUnitSelect(hit);
        } else {
          this.selectedUnitId = null;
          if (this.cb.onUnitSelect) this.cb.onUnitSelect(null);
          this.isPanning = true;
          this.panStart = { x: sx, y: sy, ox: this.offsetX, oy: this.offsetY };
        }
      }, { passive: false });

      this.canvas.addEventListener('touchmove', (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();

        if (e.touches.length === 2 && pinchState) {
          const t1 = e.touches[0];
          const t2 = e.touches[1];
          const dist = Math.max(10, Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY));
          const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
          const midY = (t1.clientY + t2.clientY) / 2 - rect.top;
          const newZoom = Math.max(0.3, Math.min(2.6, pinchState.zoom * (dist / pinchState.dist)));
          this.zoom = newZoom;
          this.offsetX = midX - pinchState.worldMidX * newZoom;
          this.offsetY = midY - pinchState.worldMidY * newZoom;
          if (this.cb.onZoomChange) this.cb.onZoomChange(this.zoom);
          if (this.cb.onDefensePopoverReposition) this.cb.onDefensePopoverReposition();
          return;
        }

        if (e.touches.length !== 1 || longPressTriggered) return;
        const t = e.touches[0];
        if (touchStartClient && Math.hypot(t.clientX - touchStartClient.x, t.clientY - touchStartClient.y) > 8) {
          clearLongPress();
        }

        const sx = t.clientX - rect.left;
        const sy = t.clientY - rect.top;
        const w = this.screenToWorld(sx, sy);
        this.mouseScreen = { x: sx, y: sy };
        this.mouseWorld = w;
        this.hoveredCell = this.worldToCell(w.x, w.y);

        if (this.isPanning && this.panStart) {
          this.offsetX = this.panStart.ox + (sx - this.panStart.x);
          this.offsetY = this.panStart.oy + (sy - this.panStart.y);
          if (this.cb.onDefensePopoverReposition) this.cb.onDefensePopoverReposition();
          return;
        }

        if (this.isPainting && this.tool.startsWith('terrain:')) {
          const { cx, cy } = this.hoveredCell;
          const key = `${cx},${cy}`;
          if (!this.paintStrokeCells.has(key)) {
            const targetType = this.paintMode === 'erase' ? 'erase' : this.tool.split(':')[1];
            this._applyTerrainCell(cx, cy, targetType);
            this.paintStrokeCells.add(key);
          }
          return;
        }

        if (this.draggingUnit) {
          const g = this.getState().gridSize;
          if (!this.dragMoved && this.dragStartScreen) {
            if (Math.hypot(sx - this.dragStartScreen.x, sy - this.dragStartScreen.y) <= 8) return;
            this.dragMoved = true;
          }
          const off = this.dragOffsetWorld || { dx: 0, dy: 0 };
          this.draggingUnit.x = (w.x - off.dx) / g;
          this.draggingUnit.y = (w.y - off.dy) / g;
        }
      }, { passive: false });

      const onTouchEnd = (e) => {
        if (e.touches.length < 2) pinchState = null;
        if (e.touches.length === 0) {
          finishSingleTouch();
          this.pointerInCanvas = false;
        }
      };
      this.canvas.addEventListener('touchend', onTouchEnd);
      this.canvas.addEventListener('touchcancel', onTouchEnd);
    }

    _evaluateAttackHover(hit, clientX, clientY) {
      if (this.tool !== 'attack' || !this.attackSourceId) return;
      const src = this.getState().units.find((u) => u.id === this.attackSourceId);
      if (!src) return;
      const locked = Boolean(this.cb.isDefensePopoverLocked && this.cb.isDefensePopoverLocked());
      if (locked) return;

      if (hit && hit.id !== this.attackSourceId) {
        const hitLay = this.getUnitVisualLayout(hit);
        // 多人格在花瓣展开过程中（< 72%）暂不提前弹出浮窗，等展开到位后再在花瓣外侧精准弹出
        if (hitLay && hitLay.stackCount > 1 && hitLay.expandT < 0.72) {
          if (this.attackFocusTargetId && this.attackFocusTargetId !== hit.id && this.cb.onAttackPointerMove) {
            this.cb.onAttackPointerMove(clientX, clientY);
          }
          return;
        }
        const distCells = Math.hypot(hit.x - src.x, hit.y - src.y);
        const rangeEval = global.PRTSRules.evaluateAttackRange(src, distCells);
        if (rangeEval.status !== 'out' || (src.faction === 'player' && hit.faction === 'player')) {
          this.attackFocusTargetId = hit.id;
          if (this.cb.onAttackTargetHover) {
            const anchor = this.getUnitScreenAnchor(hit);
            this.cb.onAttackTargetHover(src, hit, anchor, false);
          }
          return;
        }
      }
      if (this.attackFocusTargetId && this.cb.onAttackPointerMove) {
        this.cb.onAttackPointerMove(clientX, clientY);
      }
    }

    _applyTerrainCell(cx, cy, type) {
      const state = this.getState();
      const key = `${cx},${cy}`;
      if (type === 'erase') {
        if (state.terrains[key]) delete state.terrains[key];
      } else {
        state.terrains[key] = type;
      }
    }

    _loop() {
      const step = (now) => {
        requestAnimationFrame(step);
        const dt = this.lastFrameTime ? Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000)) : 0.016;
        this.lastFrameTime = now;
        this.animTime = now;
        try {
          this.render(dt);
        } catch (err) {
          console.error('PRTS Canvas render error:', err);
        }
      };
      requestAnimationFrame(step);
    }

    /**
     * 计算所有单位的视觉排布：
     * - 单人占格：格内自包含，绝不越界遮挡邻格
     * - 同格多人：默认格内自动微缩分位，鼠标靠近或指向锁定时平滑「花瓣展开」
     */
    _updateUnitLayouts(state, g, dt) {
      this.unitLayouts.clear();
      this.stackGroups.clear();

      const baseR = Math.max(12, Math.min(34, g * 0.305));
      const groups = new Map();

      for (const u of state.units) {
        if (this.draggingUnit && u.id === this.draggingUnit.id) continue;
        const cx = Math.floor(u.x);
        const cy = Math.floor(u.y);
        const key = `${cx},${cy}`;
        if (!groups.has(key)) groups.set(key, { key, cellX: cx, cellY: cy, units: [] });
        groups.get(key).units.push(u);
      }

      // 判定哪个多人格触发展开（同时最多展开 1 个聚焦多人格，避免相邻多人格互撞）
      // 优先锁定 attackFocusTargetId 所在格，防止源单位多人格抢占目标多人格展开
      const canHoverExpand = !this.draggingUnit && !this.isPanning && !this.isPainting && !this.tool.startsWith('terrain:');
      const lockedPop = Boolean(this.cb.isDefensePopoverLocked && this.cb.isDefensePopoverLocked());
      let targetExpandKey = null;
      let bestInCellDistSq = Infinity;
      let bestKeepDistSq = Infinity;
      this._anyStackAnimating = false;

      for (const grp of groups.values()) {
        if (grp.units.length < 2) continue;
        const gcx = (grp.cellX + 0.5) * g;
        const gcy = (grp.cellY + 0.5) * g;
        const n = grp.units.length;
        const expScale = n <= 4 ? 0.94 : Math.max(0.76, 0.92 - (n - 4) * 0.04);
        const fanRadiusCells = n === 2 ? 0.54 : n === 3 ? 0.65 : n === 4 ? 0.68 : Math.max(0.68, (n * 0.94) / (Math.PI * 2));
        grp.centerX = gcx;
        grp.centerY = gcy;
        grp.fanRadius = fanRadiusCells * g;
        grp.expScale = expScale;

        if (this.attackFocusTargetId && grp.units.some((u) => u.id === this.attackFocusTargetId)) {
          targetExpandKey = grp.key;
          break;
        }
      }

      if (!targetExpandKey && canHoverExpand && this.pointerInCanvas) {
        const mx = this.mouseWorld.x;
        const my = this.mouseWorld.y;
        let keepKey = null;

        for (const grp of groups.values()) {
          if (grp.units.length < 2) continue;
          const gcx = grp.centerX;
          const gcy = grp.centerY;
          const prevT = this.stackExpandState.get(grp.key) || 0;
          const inCell = mx >= grp.cellX * g - 3 && mx <= (grp.cellX + 1) * g + 3 &&
                         my >= grp.cellY * g - 3 && my <= (grp.cellY + 1) * g + 3;
          const dSq = (mx - gcx) * (mx - gcx) + (my - gcy) * (my - gcy);
          const keepR = grp.fanRadius + baseR * grp.expScale + 14;

          if (inCell && dSq < bestInCellDistSq) {
            bestInCellDistSq = dSq;
            targetExpandKey = grp.key;
          } else if (prevT >= 0.05 && dSq <= keepR * keepR && dSq < bestKeepDistSq) {
            bestKeepDistSq = dSq;
            keepKey = grp.key;
          }
        }
        if (!targetExpandKey) targetExpandKey = keepKey;
      }

      // 清理已消失的多人格动画状态
      for (const k of this.stackExpandState.keys()) {
        const gObj = groups.get(k);
        if (!gObj || gObj.units.length < 2) this.stackExpandState.delete(k);
      }

      // 为每个单位写入布局
      for (const grp of groups.values()) {
        const n = grp.units.length;
        if (n === 1) {
          const u = grp.units[0];
          this.unitLayouts.set(u.id, {
            cx: u.x * g,
            cy: u.y * g - g * 0.035,
            r: baseR,
            scale: 1,
            stackKey: null,
            stackCount: 1,
            stackIndex: 0,
            expandT: 0
          });
          continue;
        }

        const want = grp.key === targetExpandKey ? 1 : 0;
        const prevT = this.stackExpandState.get(grp.key) || 0;
        let t = prevT;
        const speed = want ? 15 : 13;
        t += (want - t) * Math.min(1, dt * speed);
        if (Math.abs(want - t) < 0.004) t = want;
        if (Math.abs(t - prevT) > 0.0005) this._anyStackAnimating = true;
        this.stackExpandState.set(grp.key, t);

        // 平滑缓动曲线用于位置与缩放插值
        const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        grp.expandT = t;
        this.stackGroups.set(grp.key, grp);

        const colScale = n === 2 ? 0.65 : n === 3 ? 0.55 : n === 4 ? 0.50 : Math.max(0.40, 0.52 - (n - 4) * 0.035);
        const expScale = grp.expScale;
        const fanRCells = grp.fanRadius / g;

        grp.units.forEach((u, idx) => {
          let colDx = 0, colDy = 0, expDx = 0, expDy = 0;

          if (n === 2) {
            colDx = idx === 0 ? -0.21 : 0.21;
            colDy = idx === 0 ? -0.14 : 0.14;
            expDx = idx === 0 ? -fanRCells : fanRCells;
            expDy = 0;
          } else if (n === 3) {
            const colPos = [[0, -0.21], [-0.22, 0.17], [0.22, 0.17]][idx];
            colDx = colPos[0]; colDy = colPos[1];
            const ang = -Math.PI / 2 + (idx * Math.PI * 2) / 3;
            expDx = Math.cos(ang) * fanRCells;
            expDy = Math.sin(ang) * fanRCells;
          } else if (n === 4) {
            const colPos = [[-0.22, -0.20], [0.22, -0.20], [0.22, 0.20], [-0.22, 0.20]][idx];
            colDx = colPos[0]; colDy = colPos[1];
            const ang = -Math.PI * 0.75 + (idx * Math.PI) / 2;
            expDx = Math.cos(ang) * fanRCells;
            expDy = Math.sin(ang) * fanRCells;
          } else {
            const ang = -Math.PI / 2 + (idx * Math.PI * 2) / n;
            colDx = Math.cos(ang) * 0.24;
            colDy = Math.sin(ang) * 0.24;
            expDx = Math.cos(ang) * fanRCells;
            expDy = Math.sin(ang) * fanRCells;
          }

          const scale = colScale + (expScale - colScale) * ease;
          const cx = grp.centerX + (colDx + (expDx - colDx) * ease) * g;
          const cy = grp.centerY + (colDy + (expDy - colDy) * ease) * g;
          this.unitLayouts.set(u.id, {
            cx,
            cy,
            r: baseR * scale,
            scale,
            stackKey: grp.key,
            stackCount: n,
            stackIndex: idx,
            expandT: t
          });
        });
      }

      // 拖动中的单位单独悬浮在鼠标处
      if (this.draggingUnit) {
        const u = this.draggingUnit;
        this.unitLayouts.set(u.id, {
          cx: u.x * g,
          cy: u.y * g,
          r: baseR,
          scale: 1,
          stackKey: null,
          stackCount: 1,
          stackIndex: 0,
          expandT: 0
        });
      }
    }

    /**
     * 智能 Z-Order 排序：确保聚焦单位、已展开的多人格、拖动单位永远处于上层
     */
    _getRenderOrderedUnits(state) {
      const activeUnit = this.cb.getActiveTurnUnit ? this.cb.getActiveTurnUnit() : null;
      const activeId = activeUnit ? activeUnit.id : null;

      const priorityOf = (u) => {
        if (this.draggingUnit && u.id === this.draggingUnit.id) return 500;
        const lay = this.unitLayouts.get(u.id);
        const inExpanded = lay && lay.expandT > 0.02;
        const isFocus = u.id === this.hoveredUnitId || u.id === this.attackFocusTargetId;
        if (inExpanded && isFocus) return 420;
        if (inExpanded) return 350 + (lay.stackIndex || 0);
        if (isFocus) return 260;
        if (u.id === this.selectedUnitId || u.id === this.attackSourceId) return 210;
        if (u.id === activeId) return 150;
        return 10;
      };

      return [...state.units].sort((a, b) => priorityOf(a) - priorityOf(b));
    }

    render(dt) {
      const state = this.getState();
      if (!state) return;
      this.syncBackgroundImage();

      const ctx = this.ctx;
      const rect = this.canvas.getBoundingClientRect();
      const W = rect.width;
      const H = rect.height;
      const g = state.gridSize;

      // 更新单位格内排布与同格花瓣展开动画
      this._updateUnitLayouts(state, g, dt || 0.016);

      // 哑光深石墨工业底色
      ctx.fillStyle = '#0b0d11';
      ctx.fillRect(0, 0, W, H);

      ctx.save();
      ctx.translate(this.offsetX, this.offsetY);
      ctx.scale(this.zoom, this.zoom);

      this._drawBackground(ctx, state, W, H, g);
      if (state.showGrid) this._drawGrid(ctx, W, H, g);
      this._drawTerrains(ctx, state, g);
      if (this.tool.startsWith('terrain:') && this.hoveredCell) this._drawBrushPreview(ctx, g);

      const activeUnit = this.cb.getActiveTurnUnit ? this.cb.getActiveTurnUnit() : null;
      this._drawEnemyConcentricRanges(ctx, state, g, activeUnit);

      // 当干员发起攻击指向时，绘制该干员专属的罗德岛战术青色射程圈
      if (this.tool === 'attack' && this.attackSourceId) {
        this._drawAttackerRangeRing(ctx, state, g);
      }

      if (this.draggingUnit && this.dragMoved && this.dragStartPos) this._drawDragPath(ctx, g);

      // 分层绘制：普通/聚焦单位 -> 展开多人格底盘 -> 展开单位 -> 拖动单位
      const orderedUnits = this._getRenderOrderedUnits(state);
      const baseLayer = [];
      const expandedLayer = [];
      const dragLayer = [];

      for (const u of orderedUnits) {
        if (this.draggingUnit && u.id === this.draggingUnit.id) {
          dragLayer.push(u);
        } else {
          const lay = this.unitLayouts.get(u.id);
          if (lay && lay.expandT > 0.02) expandedLayer.push(u);
          else baseLayer.push(u);
        }
      }

      for (const unit of baseLayer) {
        const rank = this.cb.getUnitInitRank ? this.cb.getUnitInitRank(unit.id) : null;
        this._drawUnit(ctx, unit, g, activeUnit && activeUnit.id === unit.id, rank);
      }

      // 收拢态多人格的 ×N 角标
      for (const grp of this.stackGroups.values()) {
        if (grp.expandT < 0.45) {
          this._drawStackCountBadge(ctx, grp, g);
        }
      }

      // 展开态多人格的战术底盘光环与导引线
      for (const grp of this.stackGroups.values()) {
        if (grp.expandT > 0.02) {
          this._drawStackBackdrop(ctx, grp, g);
        }
      }

      for (const unit of expandedLayer) {
        const rank = this.cb.getUnitInitRank ? this.cb.getUnitInitRank(unit.id) : null;
        this._drawUnit(ctx, unit, g, activeUnit && activeUnit.id === unit.id, rank);
      }

      for (const unit of dragLayer) {
        const rank = this.cb.getUnitInitRank ? this.cb.getUnitInitRank(unit.id) : null;
        this._drawUnit(ctx, unit, g, activeUnit && activeUnit.id === unit.id, rank);
      }

      // 最顶层：悬停 / 选中 / 攻击目标单位的精确数值胶囊（永远不被任何邻格盖住）
      const tipIds = new Set();
      if (this.selectedUnitId) tipIds.add(this.selectedUnitId);
      if (this.hoveredUnitId) tipIds.add(this.hoveredUnitId);
      if (this.attackFocusTargetId) tipIds.add(this.attackFocusTargetId);
      for (const id of tipIds) {
        if (this.draggingUnit && this.draggingUnit.id === id) continue;
        const u = state.units.find((x) => x.id === id);
        if (u) this._drawUnitStatTooltip(ctx, u, g);
      }

      if (this.tool === 'attack' && this.attackSourceId) this._drawAttackVector(ctx, state, g);
      this._drawFloaters(ctx);

      ctx.restore();

      // 若花瓣正在展开/收缩动画中，实时刷新攻击悬停命中与已打开的浮窗锚点，无需用户额外晃动鼠标
      if (this._anyStackAnimating) {
        if (this.tool === 'attack' && this.attackSourceId && this.pointerInCanvas && !this.draggingUnit) {
          const hit = this.hitTestUnit(this.mouseWorld.x, this.mouseWorld.y);
          const newHoverId = hit ? hit.id : null;
          if (newHoverId !== this.hoveredUnitId) {
            this.hoveredUnitId = newHoverId;
            this._updateCursor();
          }
          this._evaluateAttackHover(hit, this._lastClientX, this._lastClientY);
        }
        if (this.cb.onDefensePopoverReposition) {
          this.cb.onDefensePopoverReposition();
        }
      }
    }

    _drawBackground(ctx, state, W, H, g) {
      if (this.bgImage && this.bgImage.complete && this.bgImage.naturalWidth > 0) {
        ctx.drawImage(this.bgImage, 0, 0);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.lineWidth = 1.5 / this.zoom;
        ctx.strokeRect(0, 0, this.bgImage.naturalWidth, this.bgImage.naturalHeight);
        return;
      }

      // 明日方舟 PRTS 工业哑光沙盘底板 (16 × 10 格)
      const arenaW = 16 * g;
      const arenaH = 10 * g;

      ctx.fillStyle = '#12151c';
      ctx.fillRect(0, 0, arenaW, arenaH);

      // 细微外框
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(0, 0, arenaW, arenaH);

      // 四角工业明黄/纯白直角标
      const corner = 18;
      ctx.lineWidth = 2.4;
      const corners = [
        [0, 0, 1, 1, '#ffd000'],
        [arenaW, 0, -1, 1, '#f8fafc'],
        [0, arenaH, 1, -1, '#f8fafc'],
        [arenaW, arenaH, -1, -1, '#ffd000']
      ];
      for (const [x, y, dx, dy, col] of corners) {
        ctx.strokeStyle = col;
        ctx.beginPath();
        ctx.moveTo(x + dx * corner, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + dy * corner);
        ctx.stroke();
      }

      // 克制的居中罗德岛工业暗纹
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.font = '700 46px "Cascadia Code", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('RHODES ISLAND', arenaW / 2, arenaH / 2 - 12);
      ctx.font = '600 12px "Cascadia Code", Consolas, monospace';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.fillText('PRTS TACTICAL SANDBOX // 1 GRID = 5M', arenaW / 2, arenaH / 2 + 24);
      ctx.restore();
    }

    _drawGrid(ctx, W, H, g) {
      const topLeft = this.screenToWorld(0, 0);
      const bottomRight = this.screenToWorld(W, H);

      const startX = Math.floor(topLeft.x / g) * g;
      const endX = Math.ceil(bottomRight.x / g) * g;
      const startY = Math.floor(topLeft.y / g) * g;
      const endY = Math.ceil(bottomRight.y / g) * g;

      ctx.save();
      ctx.lineWidth = 1 / this.zoom;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.075)';
      ctx.beginPath();
      for (let x = startX; x <= endX; x += g) {
        ctx.moveTo(x, startY);
        ctx.lineTo(x, endY);
      }
      for (let y = startY; y <= endY; y += g) {
        ctx.moveTo(startX, y);
        ctx.lineTo(endX, y);
      }
      ctx.stroke();

      // 网格交点微细十字准星 (+) 提升方舟战术图质感
      if (this.zoom >= 0.72) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
        const cross = 3;
        ctx.beginPath();
        for (let x = startX; x <= endX; x += g) {
          for (let y = startY; y <= endY; y += g) {
            ctx.moveTo(x - cross, y); ctx.lineTo(x + cross, y);
            ctx.moveTo(x, y - cross); ctx.lineTo(x, y + cross);
          }
        }
        ctx.stroke();
      }

      if (this.zoom >= 0.6) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.font = `${Math.round(10 / Math.min(1.2, this.zoom))}px Consolas, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        for (let col = 0; col < 24; col++) {
          const x = col * g + g / 2;
          if (x >= topLeft.x && x <= bottomRight.x) {
            ctx.fillText(String(col + 1).padStart(2, '0'), x, -6);
          }
        }
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let row = 0; row < 20; row++) {
          const y = row * g + g / 2;
          if (y >= topLeft.y && y <= bottomRight.y) {
            ctx.fillText(String.fromCharCode(65 + (row % 26)), -7, y);
          }
        }
      }
      ctx.restore();
    }

    _drawTerrains(ctx, state, g) {
      const pulse = 0.5 + 0.5 * Math.sin(this.animTime * 0.004);

      for (const [key, type] of Object.entries(state.terrains)) {
        const parts = key.split(',');
        const x = Number(parts[0]) * g;
        const y = Number(parts[1]) * g;

        ctx.save();
        if (type === 'obstacle') {
          ctx.fillStyle = 'rgba(34, 39, 49, 0.92)';
          ctx.fillRect(x + 2, y + 2, g - 4, g - 4);
          ctx.beginPath();
          ctx.rect(x + 2, y + 2, g - 4, g - 4);
          ctx.clip();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
          ctx.lineWidth = 2;
          for (let d = -g; d < g * 2; d += 12) {
            ctx.moveTo(x + d, y);
            ctx.lineTo(x + d + g, y + g);
          }
          ctx.stroke();
          ctx.strokeStyle = 'rgba(203, 213, 225, 0.5)';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(x + 2, y + 2, g - 4, g - 4);
          this._drawTileLabel(ctx, x, y, g, '障碍', '#d1d5db');
        } else if (type === 'high1') {
          // 明日方舟高台块质感：微亮石板+立体底沿+明黄细框
          ctx.fillStyle = 'rgba(255, 208, 0, 0.10)';
          ctx.fillRect(x + 2, y + 2, g - 4, g - 4);
          ctx.fillStyle = 'rgba(255, 208, 0, 0.22)';
          ctx.fillRect(x + 2, y + g - 6, g - 4, 4);
          ctx.strokeStyle = 'rgba(255, 208, 0, 0.68)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x + 2, y + 2, g - 4, g - 4);
          this._drawTileLabel(ctx, x, y, g, 'H+1', '#fde047');
        } else if (type === 'high2') {
          ctx.fillStyle = 'rgba(249, 115, 22, 0.18)';
          ctx.fillRect(x + 2, y + 2, g - 4, g - 4);
          ctx.fillStyle = 'rgba(251, 146, 60, 0.34)';
          ctx.fillRect(x + 2, y + g - 8, g - 4, 6);
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.85)';
          ctx.lineWidth = 1.8;
          ctx.strokeRect(x + 2, y + 2, g - 4, g - 4);
          ctx.strokeStyle = 'rgba(255, 237, 213, 0.35)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 6, y + 6, g - 12, g - 14);
          this._drawTileLabel(ctx, x, y, g, 'H+2', '#ffedd5');
        } else if (type === 'catastrophe') {
          ctx.fillStyle = `rgba(153, 27, 27, ${0.18 + pulse * 0.12})`;
          ctx.fillRect(x + 2, y + 2, g - 4, g - 4);
          ctx.beginPath();
          ctx.rect(x + 2, y + 2, g - 4, g - 4);
          ctx.clip();
          ctx.strokeStyle = `rgba(255, 208, 0, ${0.18 + pulse * 0.16})`;
          ctx.lineWidth = 2;
          for (let d = -g; d < g * 2; d += 14) {
            ctx.moveTo(x + d, y + g);
            ctx.lineTo(x + d + g, y);
          }
          ctx.stroke();
          ctx.strokeStyle = `rgba(220, 38, 38, ${0.55 + pulse * 0.3})`;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x + 2, y + 2, g - 4, g - 4);
          this._drawTileLabel(ctx, x, y, g, '⚠天灾', '#fca5a5');
        } else if (type === 'cover') {
          ctx.fillStyle = 'rgba(34, 187, 255, 0.10)';
          ctx.fillRect(x + 3, y + 3, g - 6, g - 6);
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = 'rgba(34, 187, 255, 0.65)';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(x + 3, y + 3, g - 6, g - 6);
          ctx.setLineDash([]);
          this._drawTileLabel(ctx, x, y, g, '掩体', '#7dd3fc');
        } else if (type === 'water') {
          ctx.fillStyle = 'rgba(14, 116, 144, 0.28)';
          ctx.fillRect(x + 2, y + 2, g - 4, g - 4);
          ctx.strokeStyle = 'rgba(34, 211, 238, 0.42)';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(x + 2, y + 2, g - 4, g - 4);
          const waveShift = (this.animTime * 0.015) % 14;
          ctx.strokeStyle = 'rgba(103, 232, 249, 0.24)';
          for (let wy = y + 15; wy < y + g - 10; wy += 14) {
            ctx.beginPath();
            ctx.moveTo(x + 8, wy);
            ctx.quadraticCurveTo(x + g * 0.3 + waveShift * 0.35, wy - 3, x + g * 0.55, wy);
            ctx.quadraticCurveTo(x + g * 0.78, wy + 3, x + g - 8, wy);
            ctx.stroke();
          }
          this._drawTileLabel(ctx, x, y, g, '水域', '#67e8f9');
        }
        ctx.restore();
      }
    }

    _drawTileLabel(ctx, x, y, g, text, color) {
      if (g * this.zoom < 30) return;
      ctx.fillStyle = color;
      ctx.font = '600 9.5px "Cascadia Code", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(text, x + 6, y + 5);
    }

    _drawBrushPreview(ctx, g) {
      const { cx, cy } = this.hoveredCell;
      const x = cx * g;
      const y = cy * g;
      const isErase = this.tool === 'terrain:erase';
      ctx.save();
      ctx.fillStyle = isErase ? 'rgba(239, 68, 68, 0.16)' : 'rgba(255, 208, 0, 0.14)';
      ctx.strokeStyle = isErase ? '#ef4444' : '#ffd000';
      ctx.lineWidth = 1.8 / this.zoom;
      ctx.fillRect(x + 1, y + 1, g - 2, g - 2);
      ctx.strokeRect(x + 1, y + 1, g - 2, g - 2);
      ctx.restore();
    }

    /**
     * 敌人暗红色向心圆战斗范围（防凌乱分层设计）
     * - focus 模式（默认）：非焦点敌人仅显极淡暗红外轮廓；悬停/选中敌人展开完整暗红向心圆
     * - all 模式：全部展开暗红向心圆，且采用克制低透明度与不重叠标签
     */
    _drawEnemyConcentricRanges(ctx, state, g, activeUnit) {
      const mode = state.enemyRangeMode;
      if (mode === 'off') return;

      const enemies = state.units.filter((u) => u.faction === 'enemy' && u.showRange !== false);
      if (enemies.length === 0) return;

      // 判定当前“焦点敌人”
      const isFocused = (u) =>
        u.id === this.hoveredUnitId ||
        u.id === this.selectedUnitId ||
        (activeUnit && activeUnit.id === u.id && !this.hoveredUnitId);

      // 第一遍：先画非焦点敌人的极简范围（在底层）
      for (const u of enemies) {
        if (isFocused(u)) continue;
        if (mode === 'focus') {
          this._drawSubtleEnemyOutline(ctx, u, g);
        } else if (mode === 'all') {
          this._drawFullConcentricRange(ctx, u, g, false);
        }
      }

      // 第二遍：在最上层清晰绘制焦点敌人的完整暗红向心圆
      for (const u of enemies) {
        if (isFocused(u)) {
          this._drawFullConcentricRange(ctx, u, g, true);
        }
      }
    }

    // 极简低干扰暗红轮廓（防多敌重叠凌乱）
    _drawSubtleEnemyOutline(ctx, u, g) {
      const radiusCells = Math.max(0.5, Number(u.range) || 2);
      const R = radiusCells * g;
      const cx = u.x * g;
      const cy = u.y * g;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(127, 29, 29, 0.045)';
      ctx.fill();

      ctx.strokeStyle = 'rgba(185, 28, 28, 0.34)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 完整的暗红色向心圆（聚焦态更鲜明，全局态更克制）
    _drawFullConcentricRange(ctx, u, g, highlighted) {
      const radiusCells = Math.max(0.5, Number(u.range) || 2);
      const R = radiusCells * g;
      const cx = u.x * g;
      const cy = u.y * g;
      const intensity = highlighted ? 1 : 0.45;

      ctx.save();

      // 1) 克制的暗红径向底晕
      const grad = ctx.createRadialGradient(cx, cy, g * 0.3, cx, cy, R);
      grad.addColorStop(0, `rgba(127, 29, 29, ${(0.03 * intensity).toFixed(3)})`);
      grad.addColorStop(0.68, `rgba(127, 29, 29, ${(0.10 * intensity).toFixed(3)})`);
      grad.addColorStop(1, `rgba(153, 27, 27, ${(0.24 * intensity).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      // 2) 细密静态同心辅助圈
      for (const frac of [0.38, 0.7]) {
        ctx.beginPath();
        ctx.arc(cx, cy, R * frac, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(153, 27, 27, ${(0.38 * intensity).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 6]);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 3) 向中心收束的暗红向心圆波纹
      const waveCount = highlighted ? 2 : 1;
      for (let k = 0; k < waveCount; k++) {
        const phase = ((this.animTime * 0.00026) + k * 0.5) % 1;
        const rNow = R * (1 - phase * 0.8);
        const alpha = Math.sin(phase * Math.PI) * 0.56 * intensity;
        ctx.beginPath();
        ctx.arc(cx, cy, rNow, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(220, 38, 38, ${alpha.toFixed(3)})`;
        ctx.lineWidth = highlighted ? 1.5 : 1.1;
        ctx.stroke();
      }

      // 4) 外圈暗红实线 + 8 向向心刻度
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(185, 28, 28, ${(0.78 * intensity).toFixed(3)})`;
      ctx.lineWidth = highlighted ? 1.8 : 1.2;
      ctx.stroke();

      if (highlighted) {
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.62)';
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 8; i++) {
          const ang = (i * Math.PI) / 4;
          const x1 = cx + Math.cos(ang) * R;
          const y1 = cy + Math.sin(ang) * R;
          const tickLen = Math.min(10, R * 0.12);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(cx + Math.cos(ang) * (R - tickLen), cy + Math.sin(ang) * (R - tickLen));
          ctx.stroke();
        }

        // 仅聚焦敌人显示清晰射程标签，绝不叠字
        if (this.zoom >= 0.55) {
          const label = `警戒 ${radiusCells}格 · ${(radiusCells * 5).toFixed(0)}m`;
          ctx.font = '600 10px "Cascadia Code", "Microsoft YaHei", sans-serif';
          const tw = ctx.measureText(label).width + 12;
          ctx.fillStyle = 'rgba(18, 9, 11, 0.9)';
          ctx.fillRect(cx - tw / 2, cy - R - 11, tw, 16);
          ctx.strokeStyle = 'rgba(220, 38, 38, 0.72)';
          ctx.lineWidth = 1;
          ctx.strokeRect(cx - tw / 2, cy - R - 11, tw, 16);
          ctx.fillStyle = '#fecaca';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, cx, cy - R - 3);
        }
      }

      ctx.restore();
    }

    _drawDragPath(ctx, g) {
      const u = this.draggingUnit;
      const state = this.getState();
      const sx = this.dragStartPos.x * g;
      const sy = this.dragStartPos.y * g;
      const px = state.snapToGrid ? (Math.floor(u.x) + 0.5) : u.x;
      const py = state.snapToGrid ? (Math.floor(u.y) + 0.5) : u.y;
      const ex = u.x * g;
      const ey = u.y * g;

      const cost = global.PRTSRules.calcMoveApCost(u, this.dragStartPos, { x: px, y: py }, state);
      const bypass = (state.enforceMoveAp === false) || this.shiftDown;
      const cells = cost.dist;
      const meters = cost.meters.toFixed(1);
      const blocked = !bypass && cost.totalAp > 0 && !cost.canAfford;

      ctx.save();
      // 围绕起点绘制 1 AP 与当前剩余 AP 最大平地可达圈
      if (!bypass && cost.currentAp > 0) {
        const oneApR = cost.cellsPerAp * g;
        ctx.beginPath();
        ctx.arc(sx, sy, oneApR, 0, Math.PI * 2);
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = 'rgba(255, 208, 0, 0.34)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        if (cost.currentAp > 1) {
          ctx.beginPath();
          ctx.arc(sx, sy, oneApR * cost.currentAp, 0, Math.PI * 2);
          ctx.setLineDash([3, 6]);
          ctx.strokeStyle = 'rgba(34, 187, 255, 0.28)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      ctx.beginPath();
      ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = blocked ? '#ef4444' : bypass ? '#22bbff' : '#ffd000';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = blocked ? '#ef4444' : bypass ? '#22bbff' : '#ffd000';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);

      const mx = (sx + ex) / 2;
      const my = (sy + ey) / 2 - 14;
      const noteTag = cost.notes.length ? ` [${cost.notes.join('·')}]` : '';
      let txt = `${cells.toFixed(1)} 格 (${meters}m)`;
      if (bypass) {
        txt += ' · 自由移动(不耗AP)';
      } else if (cost.totalAp === 0) {
        txt += ` · 0 AP${noteTag}`;
      } else if (blocked) {
        txt += ` · 需 ${cost.totalAp} AP (余 ${cost.currentAp} 不足${noteTag})`;
      } else {
        txt += ` · 耗 ${cost.totalAp} AP${noteTag}`;
      }

      ctx.font = '600 11px "Cascadia Code", "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(txt).width + 16;
      ctx.fillStyle = 'rgba(12, 14, 18, 0.94)';
      ctx.fillRect(mx - tw / 2, my - 10, tw, 20);
      ctx.strokeStyle = blocked ? '#ef4444' : bypass ? '#22bbff' : '#ffd000';
      ctx.lineWidth = 1;
      ctx.strokeRect(mx - tw / 2, my - 10, tw, 20);
      ctx.fillStyle = blocked ? '#fecaca' : bypass ? '#bae6fd' : '#fef08a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, mx, my);
      ctx.restore();
    }

    _drawStackCountBadge(ctx, grp, g) {
      const alpha = Math.max(0, 1 - grp.expandT / 0.45);
      if (alpha <= 0.02) return;
      const countTxt = `×${grp.units.length}`;
      const bx = (grp.cellX + 1) * g - 16;
      const by = grp.cellY * g + 4;

      ctx.save();
      ctx.globalAlpha = alpha;
      // 格角高亮框提示可悬停花瓣展开
      ctx.strokeStyle = 'rgba(255, 208, 0, 0.42)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(grp.cellX * g + 2, grp.cellY * g + 2, g - 4, g - 4);
      ctx.setLineDash([]);

      ctx.font = '800 10px "Cascadia Code", Consolas, monospace';
      const w = Math.max(20, ctx.measureText(countTxt).width + 8);
      ctx.fillStyle = '#ffd000';
      ctx.fillRect((grp.cellX + 1) * g - w - 3, by, w, 14);
      ctx.fillStyle = '#090b0f';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(countTxt, (grp.cellX + 1) * g - w / 2 - 3, by + 7.2);
      ctx.restore();
    }

    _drawStackBackdrop(ctx, grp, g) {
      const t = grp.expandT || 0;
      if (t <= 0.02) return;
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const haloR = (grp.fanRadius + g * 0.34) * (0.45 + 0.55 * ease);

      ctx.save();
      ctx.globalAlpha = ease;

      // 花瓣展开暗色战术底盘
      const grad = ctx.createRadialGradient(grp.centerX, grp.centerY, 4, grp.centerX, grp.centerY, haloR);
      grad.addColorStop(0, 'rgba(13, 17, 24, 0.86)');
      grad.addColorStop(0.75, 'rgba(13, 17, 24, 0.72)');
      grad.addColorStop(1, 'rgba(13, 17, 24, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(grp.centerX, grp.centerY, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 虚线定位圈
      ctx.beginPath();
      ctx.arc(grp.centerX, grp.centerY, grp.fanRadius * ease, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 208, 0, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      // 连接晶心到每个展开棋子的导引线
      ctx.strokeStyle = 'rgba(34, 187, 255, 0.4)';
      ctx.lineWidth = 1.1;
      for (const u of grp.units) {
        const lay = this.unitLayouts.get(u.id);
        if (!lay) continue;
        ctx.beginPath();
        ctx.moveTo(grp.centerX, grp.centerY);
        ctx.lineTo(lay.cx, lay.cy);
        ctx.stroke();
      }

      // 中心锚点
      ctx.beginPath();
      ctx.arc(grp.centerX, grp.centerY, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd000';
      ctx.fill();

      ctx.restore();
    }

    _drawUnitStatTooltip(ctx, u, g) {
      const lay = this.getUnitVisualLayout(u);
      const cx = lay.cx;
      const cy = lay.cy;
      const r = lay.r;
      const s = Math.max(0.7, lay.scale || 1);
      const hasSp = (Number(u.maxSp) || 0) > 0;
      const shield = Number(u.shield) || 0;
      const compactPlate = lay.stackCount > 1 && lay.expandT < 0.35;
      const plateH = compactPlate ? (hasSp ? 9 : 6) : ((hasSp ? 23 : 16) * s);
      const plateY = cy + r + Math.max(2, 3 * s);

      const parts = [`HP ${u.hp}/${u.maxHp}${shield > 0 ? `+${shield}` : ''}`];
      if (hasSp) parts.push(`SP ${u.sp}/${u.maxSp}`);
      parts.push(`AP ${u.ap}/${u.maxAp}`);
      const statStr = (compactPlate ? `${u.name} · ` : '') + parts.join('  ');

      ctx.save();
      ctx.font = '600 10px "Cascadia Code", Consolas, "Microsoft YaHei", sans-serif';
      const sw = ctx.measureText(statStr).width + 12;
      const sy = plateY + plateH + 4;
      ctx.fillStyle = 'rgba(9, 11, 16, 0.95)';
      ctx.fillRect(cx - sw / 2, sy, sw, 16);
      ctx.strokeStyle = u.faction === 'enemy' ? 'rgba(220, 38, 38, 0.72)' : 'rgba(34, 187, 255, 0.65)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - sw / 2, sy, sw, 16);
      ctx.fillStyle = '#f1f5f9';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(statStr, cx, sy + 8.5);
      ctx.restore();
    }

    _drawUnit(ctx, u, g, isActiveTurn, initRank) {
      const lay = this.getUnitVisualLayout(u);
      const cx = lay.cx;
      const cy = lay.cy;
      const r = lay.r;
      const s = lay.scale || 1;
      const uiScale = Math.max(0.68, s);
      const compactStacked = lay.stackCount > 1 && lay.expandT < 0.35;

      const isEnemy = u.faction === 'enemy';
      const isSelected = u.id === this.selectedUnitId;
      const isHovered = u.id === this.hoveredUnitId;
      const isAttackTarget = this.tool === 'attack' && this.attackSourceId && this.attackSourceId !== u.id && (isHovered || u.id === this.attackFocusTargetId);
      const isDying = u.hp <= 0 || (u.statuses && u.statuses.includes('dying'));

      ctx.save();

      // 当前先攻行动者：醒目的方舟明黄旋转锁定环 + 头顶 ACTING 徽标
      if (isActiveTurn) {
        const rot = this.animTime * 0.0011;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.arc(0, 0, r + Math.max(4, 6 * uiScale), 0, Math.PI * 2);
        ctx.strokeStyle = '#ffd000';
        ctx.lineWidth = 2.1;
        ctx.setLineDash([10, 7]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        if (!compactStacked) {
          const tagW = Math.round(52 * Math.min(1, uiScale + 0.1));
          const tagH = 13;
          const tagY = cy - r - 18;
          ctx.fillStyle = '#ffd000';
          ctx.fillRect(cx - tagW / 2, tagY, tagW, tagH);
          ctx.fillStyle = '#090b0f';
          ctx.font = '800 8.5px "Cascadia Code", Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('▶ ACTING', cx, tagY + tagH / 2 + 0.4);
        }
      }

      // 选中 / 攻击锁定外框
      if (isSelected || isAttackTarget) {
        ctx.beginPath();
        ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = isAttackTarget ? '#ef4444' : '#f8fafc';
        ctx.lineWidth = isAttackTarget ? 2.4 : 1.5;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 棋子柔和底影
      ctx.beginPath();
      ctx.arc(cx, cy + 2.5, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
      ctx.fill();

      // 圆形裁剪头像
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();

      ctx.fillStyle = isEnemy ? '#230b10' : '#111924';
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

      const img = this._getAvatarImg(u.avatar);
      if (img) {
        const scale = Math.max((r * 2) / img.naturalWidth, (r * 2) / img.naturalHeight);
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
      } else {
        ctx.fillStyle = '#f8fafc';
        ctx.font = `700 ${Math.max(9, Math.round(r * 0.72))}px "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText((u.name || '?').slice(0, 2), cx, cy);
      }

      if (isDying) {
        ctx.fillStyle = 'rgba(127, 29, 29, 0.58)';
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      ctx.restore();

      // 头像阵营环
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = isActiveTurn ? '#ffd000' : (isEnemy ? '#dc2626' : '#22bbff');
      ctx.lineWidth = isActiveTurn || isSelected || isHovered ? 2.5 : 1.8;
      ctx.stroke();

      // 左下角醒目先攻顺位编号 (#1, #2, #3...)
      if (initRank && !compactStacked) {
        const badgeText = `#${initRank}`;
        const bw = 18;
        const bh = 12;
        const bx = cx - r - 3;
        const by = cy + r - 10;
        ctx.fillStyle = isActiveTurn ? '#ffd000' : '#0f1218';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = isActiveTurn ? '#ffd000' : 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, bw, bh);
        ctx.fillStyle = isActiveTurn ? '#090b0f' : '#f8fafc';
        ctx.font = '700 8.5px "Cascadia Code", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + bw / 2, by + bh / 2 + 0.4);
      }

      // 右上角 AP 点
      if (!compactStacked) {
        const maxAp = Math.max(1, Number(u.maxAp) || 2);
        const curAp = Math.max(0, Number(u.ap) || 0);
        for (let i = 0; i < Math.min(maxAp, 5); i++) {
          const px = cx + r + 4;
          const py = cy - r + 4 + i * 6.2;
          ctx.beginPath();
          ctx.arc(px, py, 2.2, 0, Math.PI * 2);
          ctx.fillStyle = i < curAp ? '#ffd000' : 'rgba(255, 255, 255, 0.16)';
          ctx.fill();
        }
      }

      // 左上角状态小徽章
      if (!compactStacked && u.statuses && u.statuses.length > 0) {
        const list = global.PRTSRules.STATUS_LIST;
        u.statuses.slice(0, 3).forEach((stId, idx) => {
          const def = list.find((sObj) => sObj.id === stId);
          if (!def) return;
          const bx = cx - r - 10;
          const by = cy - r + idx * 13;
          ctx.fillStyle = def.level === 'danger' ? 'rgba(185, 28, 28, 0.94)' : 'rgba(180, 120, 0, 0.94)';
          ctx.fillRect(bx, by, 13, 12);
          ctx.fillStyle = '#fff';
          ctx.font = '700 8.5px "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(def.short, bx + 6.5, by + 6.2);
        });
      }

      // 底部极简信息底板：收拢多单位时仅显示微缩血/蓝条，单人或展开态显示代号 + 血/蓝条
      const hasSp = (Number(u.maxSp) || 0) > 0;
      const plateY = cy + r + Math.max(2, 3 * uiScale);
      const hpRatio = Math.max(0, Math.min(1, (Number(u.hp) || 0) / Math.max(1, Number(u.maxHp) || 1)));
      const shield = Number(u.shield) || 0;

      if (compactStacked) {
        const miniW = Math.max(18, r * 2.0);
        const miniX = cx - miniW / 2;
        ctx.fillStyle = 'rgba(11, 13, 17, 0.9)';
        ctx.fillRect(miniX - 1, plateY - 1, miniW + 2, hasSp ? 9 : 6);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.fillRect(miniX, plateY, miniW, 3.5);
        ctx.fillStyle = hpRatio <= 0.3 ? '#dc2626' : '#e53945';
        ctx.fillRect(miniX, plateY, miniW * hpRatio, 3.5);
        if (hasSp) {
          const spRatio = Math.max(0, Math.min(1, (Number(u.sp) || 0) / Math.max(1, Number(u.maxSp) || 1)));
          ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
          ctx.fillRect(miniX, plateY + 4.5, miniW, 2.5);
          ctx.fillStyle = '#22bbff';
          ctx.fillRect(miniX, plateY + 4.5, miniW * spRatio, 2.5);
        }
      } else {
        const barW = Math.max(40, Math.min(g - 8, r * 2.35));
        const barX = cx - barW / 2;
        const plateH = (hasSp ? 23 : 17) * uiScale;
        const padX = Math.max(3, 4 * uiScale);

        ctx.fillStyle = 'rgba(11, 13, 17, 0.90)';
        ctx.fillRect(barX - padX, plateY - 1, barW + padX * 2, plateH);
        ctx.strokeStyle = isActiveTurn
          ? 'rgba(255, 208, 0, 0.68)'
          : (isEnemy ? 'rgba(220, 38, 38, 0.45)' : 'rgba(255, 255, 255, 0.18)');
        ctx.lineWidth = 0.9;
        ctx.strokeRect(barX - padX, plateY - 1, barW + padX * 2, plateH);

        ctx.fillStyle = '#f8fafc';
        ctx.font = `600 ${Math.max(8.5, Math.round(10 * uiScale))}px "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText((u.name || '未命名').slice(0, 6), cx, plateY + 0.5);

        const hpY = plateY + Math.round(11 * uiScale);
        const hpH = Math.max(3, 4.2 * uiScale);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.fillRect(barX, hpY, barW, hpH);
        ctx.fillStyle = hpRatio <= 0.3 ? '#dc2626' : '#e53945';
        ctx.fillRect(barX, hpY, barW * hpRatio, hpH);

        if (shield > 0) {
          const shRatio = Math.min(1, shield / Math.max(1, Number(u.maxHp) || 1));
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(barX, hpY, barW * shRatio, Math.max(1.5, hpH * 0.4));
        }

        if (hasSp) {
          const spY = hpY + hpH + 1.5;
          const spH = Math.max(2.5, 3.2 * uiScale);
          const spRatio = Math.max(0, Math.min(1, (Number(u.sp) || 0) / Math.max(1, Number(u.maxSp) || 1)));
          ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
          ctx.fillRect(barX, spY, barW, spH);
          ctx.fillStyle = '#22bbff';
          ctx.fillRect(barX, spY, barW * spRatio, spH);
        }
      }

      ctx.restore();
    }

    /**
     * 干员发起攻击指向时绘制罗德岛战术青色攻击范围圈（标准射程 + 远程超距虚线）
     */
    _drawAttackerRangeRing(ctx, state, g) {
      const src = state.units.find((u) => u.id === this.attackSourceId);
      if (!src || src.faction === 'enemy') return;

      const rCells = Math.max(1, Number(src.range) || 1.5);
      const rType = global.PRTSRules.getEffectiveRangeType(src);
      const R = rCells * g;
      const cx = src.x * g;
      const cy = src.y * g;

      ctx.save();

      // 远程单位：绘制极淡的外延超距圈 (2x 射程，提示可强打但吃惩罚骰)
      if (rType === 'ranged') {
        const maxR = Math.min(24, rCells * 2) * g;
        ctx.beginPath();
        ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 208, 0, 0.28)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 7]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 标准射程内青色微晕
      const grad = ctx.createRadialGradient(cx, cy, g * 0.25, cx, cy, R);
      grad.addColorStop(0, 'rgba(34, 187, 255, 0.03)');
      grad.addColorStop(0.75, 'rgba(34, 187, 255, 0.08)');
      grad.addColorStop(1, 'rgba(34, 187, 255, 0.20)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      // 标准射程外环（罗德岛战术青）
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(34, 187, 255, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([8, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // 顶弧清晰射程标注
      if (this.zoom >= 0.5) {
        const typeTxt = rType === 'melee' ? '近战范围' : '标准射程';
        const label = `${typeTxt} ${rCells}格 (${(rCells * 5).toFixed(0)}m)`;
        ctx.font = '600 10px "Cascadia Code", "Microsoft YaHei", sans-serif';
        const tw = ctx.measureText(label).width + 12;
        ctx.fillStyle = 'rgba(10, 16, 24, 0.92)';
        ctx.fillRect(cx - tw / 2, cy - R - 11, tw, 16);
        ctx.strokeStyle = 'rgba(34, 187, 255, 0.78)';
        ctx.lineWidth = 1;
        ctx.strokeRect(cx - tw / 2, cy - R - 11, tw, 16);
        ctx.fillStyle = '#bae6fd';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy - R - 3);
      }

      ctx.restore();
    }

    _drawAttackVector(ctx, state, g) {
      const src = state.units.find((u) => u.id === this.attackSourceId);
      if (!src) return;

      const focusId = this.attackFocusTargetId || this.hoveredUnitId;
      const hoveredTarget = focusId && focusId !== src.id
        ? state.units.find((u) => u.id === focusId)
        : null;

      const srcLay = this.getUnitVisualLayout(src);
      const dstLay = hoveredTarget ? this.getUnitVisualLayout(hoveredTarget) : null;
      const sx = srcLay.cx;
      const sy = srcLay.cy;
      const tx = dstLay ? dstLay.cx : this.mouseWorld.x;
      const ty = dstLay ? dstLay.cy : this.mouseWorld.y;

      const dx = tx - sx;
      const dy = ty - sy;
      const distPx = Math.hypot(dx, dy);
      if (distPx < 6) return;

      const angle = Math.atan2(dy, dx);
      const cells = hoveredTarget ? Math.hypot(hoveredTarget.x - src.x, hoveredTarget.y - src.y) : (distPx / g);
      const meters = (cells * 5).toFixed(1);
      const band = global.PRTSRules.getDistanceBand(cells);
      const rangeEval = global.PRTSRules.evaluateAttackRange(src, cells);

      const lineColor = (hoveredTarget && src.faction === 'player' && hoveredTarget.faction === 'player')
        ? '#22c55e'
        : rangeEval.status === 'out'
          ? '#94a3b8'
          : rangeEval.status === 'penalty'
            ? '#ffd000'
            : (hoveredTarget ? '#ef4444' : 'rgba(248, 113, 113, 0.88)');

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = hoveredTarget ? 2.6 : 2;
      ctx.setLineDash([10, 6]);
      ctx.lineDashOffset = -(this.animTime * 0.045);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      const headLen = 13;
      const hitPad = dstLay ? Math.max(16, dstLay.r + 6) : 0;
      const tipX = hoveredTarget ? tx - Math.cos(angle) * hitPad : tx;
      const tipY = hoveredTarget ? ty - Math.sin(angle) * hitPad : ty;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - headLen * Math.cos(angle - Math.PI / 6), tipY - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(tipX - headLen * Math.cos(angle + Math.PI / 6), tipY - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fillStyle = lineColor;
      ctx.fill();

      if (hoveredTarget && dstLay) {
        const lr = dstLay.r + 6;
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(tx - lr - 6, ty); ctx.lineTo(tx - lr + 4, ty);
        ctx.moveTo(tx + lr - 4, ty); ctx.lineTo(tx + lr + 6, ty);
        ctx.moveTo(tx, ty - lr - 6); ctx.lineTo(tx, ty - lr + 4);
        ctx.moveTo(tx, ty + lr - 4); ctx.lineTo(tx, ty + lr + 6);
        ctx.stroke();
      }

      const mx = (sx + tx) / 2;
      const my = (sy + ty) / 2 - 16;
      let elevNote = '';
      const srcCell = `${Math.floor(src.x)},${Math.floor(src.y)}`;
      const dstCell = hoveredTarget
        ? `${Math.floor(hoveredTarget.x)},${Math.floor(hoveredTarget.y)}`
        : `${Math.floor(tx / g)},${Math.floor(ty / g)}`;
      const tDefs = global.PRTSRules.TERRAIN_TYPES;
      const srcElev = state.terrains[srcCell] ? (tDefs[state.terrains[srcCell]]?.elevation || 0) : 0;
      const dstElev = state.terrains[dstCell] ? (tDefs[state.terrains[dstCell]]?.elevation || 0) : 0;
      const diff = srcElev - dstElev;
      if (diff === 1) elevNote = ' · 高一级(+2)';
      else if (diff >= 2) elevNote = ' · 高两级(奖励骰+3)';

      const isFriendSupport = hoveredTarget && src.faction === 'player' && hoveredTarget.faction === 'player';
      const statusSuffix = (!isFriendSupport && rangeEval.status !== 'ok') ? ` · ${rangeEval.label}` : '';
      const info = `${cells.toFixed(1)}格 (${meters}m) · ${band.label}${elevNote}${statusSuffix}`;
      ctx.font = '600 11px "Cascadia Code", "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(info).width + 16;
      const outWarn = !isFriendSupport && rangeEval.status === 'out';
      ctx.fillStyle = outWarn ? 'rgba(30, 12, 16, 0.96)' : 'rgba(13, 16, 22, 0.94)';
      ctx.fillRect(mx - tw / 2, my - 11, tw, 22);
      ctx.strokeStyle = outWarn ? '#ef4444' : lineColor;
      ctx.lineWidth = 1.3;
      ctx.strokeRect(mx - tw / 2, my - 11, tw, 22);
      ctx.fillStyle = outWarn ? '#fca5a5' : ((!isFriendSupport && rangeEval.status === 'penalty') ? '#fef08a' : '#f8fafc');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(info, mx, my);
      ctx.restore();
    }

    _drawFloaters(ctx) {
      const now = performance.now();
      this.floaters = this.floaters.filter((f) => now - f.born < f.duration);
      for (const f of this.floaters) {
        const p = (now - f.born) / f.duration;
        const alpha = p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
        const y = f.y - p * 44;
        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.font = '700 18px "Cascadia Code", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(9, 11, 15, 0.92)';
        ctx.lineWidth = 4;
        ctx.strokeText(f.text, f.x, y);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, f.x, y);
        ctx.restore();
      }
    }
  }

  global.TacticalCanvas = TacticalCanvas;
})(window);
