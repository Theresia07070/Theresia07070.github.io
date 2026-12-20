/**
 * PRTS V2.0 规则数据、敌人 AI 自动判定与工具函数
 * 对齐《罗德岛干员入职档案 V2.0（已整合PRTS战斗系统）》
 * - 重创规则：首次血量清零触发重创生理耐受检定（非半血）
 * - 敌人自动判定：按当前战场态势自主选择应对(招架/闪避/硬吃)与行动(施法/攻击/推进/起身/濒死检定)
 */
(function (global) {
  'use strict';

  const TERRAIN_TYPES = {
    obstacle: {
      id: 'obstacle',
      name: '障碍物',
      short: '障碍',
      elevation: 0,
      desc: '实体障碍/墙体，阻挡常规移动与视线'
    },
    high1: {
      id: 'high1',
      name: '高台 Lv.1',
      short: 'H+1',
      elevation: 1,
      desc: '高一级：远程/投掷伤害 +2；上高台多花 1 AP'
    },
    high2: {
      id: 'high2',
      name: '高台 Lv.2',
      short: 'H+2',
      elevation: 2,
      desc: '高两级：自动获奖励骰且远程伤害 +3；可触发高处推落'
    },
    catastrophe: {
      id: 'catastrophe',
      name: '天灾区',
      short: '天灾',
      elevation: 0,
      desc: '活性源石风暴/高浓粉尘/持续环境危害区域'
    },
    cover: {
      id: 'cover',
      name: '临时掩体',
      short: '掩体',
      elevation: 0,
      desc: '提供视野遮蔽或远程防护掩体'
    },
    water: {
      id: 'water',
      name: '水域',
      short: '水域',
      elevation: 0,
      desc: '复杂地形，阿达克利斯/海嗣拥有水域加成'
    }
  };

  const STATUS_LIST = [
    { id: 'stun', name: '眩晕', short: '晕', level: 'danger', tip: '少 1 AP、无法应对，持续至下回合结束' },
    { id: 'prone', name: '倒地', short: '倒', level: 'warn', tip: '移动减半(1格)、无法闪避、近战对其获奖励骰，起身需1 AP' },
    { id: 'bleed', name: '流血', short: '血', level: 'danger', tip: '回合末扣最大血量10%(向上取整，无视护甲)' },
    { id: 'suppressed', name: '压制', short: '压', level: 'warn', tip: '攻击与施法判定承受不利(惩罚骰)' },
    { id: 'heavyWound', name: '重创承压', short: '重', level: 'warn', tip: '首次血量清零过生理耐受后进入；稳定前再受打击立刻进入濒死' },
    { id: 'dying', name: '濒死', short: '濒', level: 'danger', tip: '倒地失能，每回合末须过精神意志生死检定' }
  ];

  // V2.0 第十节：敌人简易模板
  const ENEMY_TEMPLATES = {
    grunt: {
      name: '整合暴徒',
      tag: '普通敌兵 · 轻兵',
      baseStats: { endurance: 36, strength: 52, mobility: 45, will: 38, edu: 40, iq: 42, charm: 35, arts: 10 },
      maxHp: 18,
      maxSp: 0,
      maxAp: 2,
      mobility: 45,
      atk: 5,
      artsAtk: 0,
      armor: 1,
      res: 0,
      dodge: 25,
      parry: 15,
      luck: 35,
      infection: 28,
      range: 2,
      rangeType: 'melee',
      arts: { name: '', premise: '', effect: '', overload: '' },
      skills: [],
      notes: 'V2.0 普通敌兵模板：2 AP，无专精战技，适合成群出现。'
    },
    elite: {
      name: '精锐佣兵',
      tag: '精英战士 · 刀术',
      baseStats: { endurance: 64, strength: 72, mobility: 65, will: 54, edu: 52, iq: 58, charm: 48, arts: 20 },
      maxHp: 32,
      maxSp: 0,
      maxAp: 3,
      mobility: 65,
      atk: 7,
      artsAtk: 0,
      armor: 3,
      res: 2,
      dodge: 45,
      parry: 65,
      luck: 50,
      infection: 32,
      range: 3.5,
      rangeType: 'melee',
      arts: { name: '', premise: '', effect: '', overload: '' },
      skills: [
        '斩切流血(被动)：刀术困难成功以上额外施加2回合流血',
        '疾风拔刀(2AP)：突进并发动高精准2段斩击'
      ],
      notes: 'V2.0 精英战士模板：3 AP，刀术困难成功附带流血(2回合)，持有专属战技。'
    },
    heavy: {
      name: '重装铁砧',
      tag: '盾卫 · 机甲',
      baseStats: { endurance: 86, strength: 68, mobility: 40, will: 58, edu: 48, iq: 50, charm: 42, arts: 0 },
      maxHp: 45,
      maxSp: 0,
      maxAp: 2,
      mobility: 40,
      atk: 6,
      artsAtk: 0,
      armor: 5,
      res: 2,
      dodge: 20,
      parry: 60,
      luck: 40,
      infection: 15,
      range: 2,
      rangeType: 'melee',
      arts: { name: '', premise: '', effect: '', overload: '' },
      skills: [
        '双重架盾(被动)：每回合可格挡2次(不闪避)',
        '铁砧冲击(2AP)：盾击冲撞，对抗胜出令目标击退2格并倒地'
      ],
      notes: 'V2.0 重装铁砧模板：每回合可格挡2次(不闪避)，适合以绊摔、地形推落或法术破解。'
    },
    boss: {
      name: '敌方术师头目',
      tag: '术师 · 头目',
      baseStats: { endurance: 76, strength: 60, mobility: 70, will: 74, edu: 68, iq: 72, charm: 65, arts: 82 },
      maxHp: 48,
      maxSp: 16,
      maxAp: 3,
      mobility: 70,
      atk: 6,
      artsAtk: 8,
      armor: 2,
      res: 4,
      dodge: 45,
      parry: 40,
      luck: 65,
      infection: 58,
      range: 6,
      rangeType: 'ranged',
      arts: {
        name: '赤红源石火雨',
        premise: '手背源石结晶泛红，挥手引燃空气中的源石粉尘',
        effect: '对6格内目标降下灼热火柱，造成术式伤害',
        overload: '在目标脚下生成持续2回合的灼烧天灾格并附加压制'
      },
      skills: [
        '源石障壁(2AP)：为自身施加 12 点临时护盾并免疫本回合压制',
        '阶段转场(被动)：首次血量归零重创后立即恢复4点技力并进入狂暴'
      ],
      notes: 'V2.0 头目模板：技力16点，持有三句话源石技艺与2项战技，中期感染无杖施法。'
    }
  };

  function svgToDataUrl(svg) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.trim());
  }

  const DEFAULT_AVATARS = {
    player: [
      svgToDataUrl(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
          <defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#13263a"/><stop offset="100%" stop-color="#0a0f16"/></linearGradient></defs>
          <rect width="120" height="120" fill="url(#g1)"/>
          <polygon points="60,14 104,60 60,106 16,60" fill="none" stroke="#22bbff" stroke-width="2" opacity="0.45"/>
          <path d="M40 94 C40 72 80 72 80 94" fill="#1e293b" stroke="#22bbff" stroke-width="2"/>
          <circle cx="60" cy="48" r="17" fill="#f1f5f9"/>
          <path d="M46 32 L41 14 L54 27 Z M74 32 L79 14 L66 27 Z" fill="#22bbff"/>
          <rect x="48" y="45" width="24" height="5" rx="1" fill="#0f172a"/>
          <rect x="52" y="46.5" width="16" height="2" fill="#22bbff"/>
        </svg>`),
      svgToDataUrl(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
          <defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1d2430"/><stop offset="100%" stop-color="#0b0e14"/></linearGradient></defs>
          <rect width="120" height="120" fill="url(#g2)"/>
          <circle cx="60" cy="60" r="46" fill="none" stroke="#ffd000" stroke-width="1.5" stroke-dasharray="6 4" opacity="0.5"/>
          <path d="M38 96 L46 68 L74 68 L82 96 Z" fill="#1e242e" stroke="#cbd5e1" stroke-width="2"/>
          <polygon points="60,26 78,46 72,66 48,66 42,46" fill="#f8fafc"/>
          <line x1="46" y1="47" x2="74" y2="47" stroke="#0c0f14" stroke-width="5"/>
          <line x1="50" y1="47" x2="70" y2="47" stroke="#ffd000" stroke-width="2"/>
        </svg>`),
      svgToDataUrl(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
          <rect width="120" height="120" fill="#11161f"/>
          <polygon points="60,16 98,60 60,104 22,60" fill="rgba(34,187,255,0.10)" stroke="#f8fafc" stroke-width="2"/>
          <path d="M56 38 H64 V56 H82 V64 H64 V82 H56 V64 H38 V56 H56 Z" fill="#f8fafc"/>
        </svg>`)
    ],
    enemy: [
      svgToDataUrl(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
          <defs><linearGradient id="e1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3b0d14"/><stop offset="100%" stop-color="#12070a"/></linearGradient></defs>
          <rect width="120" height="120" fill="url(#e1)"/>
          <polygon points="60,14 104,60 60,106 16,60" fill="none" stroke="#dc2626" stroke-width="2" opacity="0.6"/>
          <path d="M36 96 C38 72 82 72 84 96" fill="#291216" stroke="#ef4444" stroke-width="2"/>
          <polygon points="60,24 80,44 74,68 46,68 40,44" fill="#1f2937" stroke="#f87171" stroke-width="2"/>
          <polygon points="48,46 58,50 48,53" fill="#ef4444"/>
          <polygon points="72,46 62,50 72,53" fill="#ef4444"/>
        </svg>`),
      svgToDataUrl(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
          <rect width="120" height="120" fill="#1e080c"/>
          <circle cx="60" cy="60" r="44" fill="none" stroke="#991b1b" stroke-width="2" stroke-dasharray="8 4"/>
          <path d="M36 92 L46 38 L60 24 L74 38 L84 92 Z" fill="#18181b" stroke="#dc2626" stroke-width="2"/>
          <circle cx="60" cy="52" r="10" fill="#dc2626" opacity="0.9"/>
          <circle cx="60" cy="52" r="4" fill="#fef2f2"/>
        </svg>`),
      svgToDataUrl(`
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
          <rect width="120" height="120" fill="#1a090d"/>
          <polygon points="60,18 96,42 86,94 34,94 24,42" fill="#271216" stroke="#ef4444" stroke-width="2"/>
          <line x1="38" y1="48" x2="82" y2="48" stroke="#ef4444" stroke-width="4"/>
          <line x1="60" y1="48" x2="60" y2="82" stroke="#991b1b" stroke-width="3"/>
        </svg>`)
    ]
  };

  function getInfectionStage(val) {
    const v = Number(val) || 0;
    if (v <= 20) return { stage: 1, label: '未感染', cls: 'stage-1' };
    if (v <= 40) return { stage: 2, label: '感染初期', cls: 'stage-2' };
    if (v <= 70) return { stage: 3, label: '感染中期', cls: 'stage-3' };
    return { stage: 4, label: '感染晚期', cls: 'stage-4' };
  }

  function calcDerivedFromBase(endurance, strength, mobility, will, arts) {
    const maxHp = Math.max(1, Math.floor(endurance / 2));
    const maxSp = Math.max(0, Math.floor(arts / 5));
    const maxAp = mobility >= 80 ? 4 : mobility >= 60 ? 3 : 2;
    const atk = Math.floor(strength / 10);
    const artsAtk = Math.floor(arts / 10);
    const res = Math.floor(will / 15);
    const dodge = Math.floor(mobility / 2);
    const armor = endurance >= 75 ? 3 : 2;
    return { maxHp, maxSp, maxAp, mobility, atk, artsAtk, armor, res, dodge };
  }

  function getDistanceBand(cells) {
    if (cells <= 1.5) return { id: 'melee', label: '贴身 (0–1格)', hint: '近战正常；长远程承受不利(惩罚骰)' };
    if (cells <= 6.5) return { id: 'close', label: '近距 (2–6格)', hint: '远程与常规源石技艺标准射程' };
    if (cells <= 20.5) return { id: 'mid', label: '中距 (7–20格)', hint: '常规远程承受不利(战术射击/瞄准可抵消)' };
    return { id: 'far', label: '远距 (21+格)', hint: '仅狙击/重火器/超远术式可及，承受不利' };
  }

  // 干员 / 单位攻击范围 V2.0 标准档位预设
  const RANGE_PRESETS = [
    { id: 'melee', label: '近战 1.5格', range: 1.5, rangeType: 'melee' },
    { id: 'reach', label: '长柄 2格', range: 2, rangeType: 'melee' },
    { id: 'short', label: '短距/手枪 4格', range: 4, rangeType: 'ranged' },
    { id: 'standard', label: '术师/步铳 6格', range: 6, rangeType: 'ranged' },
    { id: 'sniper', label: '狙击 10格', range: 10, rangeType: 'ranged' }
  ];

  function getEffectiveRangeType(unit) {
    if (unit && (unit.rangeType === 'melee' || unit.rangeType === 'ranged')) {
      return unit.rangeType;
    }
    const r = Number(unit?.range) || 1.5;
    return r <= 2.2 ? 'melee' : 'ranged';
  }

  function evaluateAttackRange(src, distCells) {
    const r = Math.max(1, Number(src?.range) || 1.5);
    const type = getEffectiveRangeType(src);

    if (type === 'melee') {
      if (distCells <= r + 0.15) {
        return { status: 'ok', rangeType: type, range: r, maxRange: r, label: '近战可及', detail: `在近战范围(${r}格)内，正常判定` };
      }
      return {
        status: 'out',
        rangeType: type,
        range: r,
        maxRange: r,
        label: '✖ 超出近战范围',
        detail: `目标距 ${distCells.toFixed(1)} 格，超出近战范围 ${r} 格（需先花 AP 移动接敌或改用投掷）`
      };
    }

    // 远程 / 源石技艺
    const maxR = Math.min(24, r * 2);
    if (distCells <= 1.5 && r >= 6) {
      return {
        status: 'penalty',
        rangeType: type,
        range: r,
        maxRange: maxR,
        label: '⚠ 贴身干扰(不利)',
        detail: '长远程/常规远程处于贴身(0–1格)时受近身干扰，攻击承受不利(惩罚骰)'
      };
    }
    if (distCells <= r + 0.15) {
      return {
        status: 'ok',
        rangeType: type,
        range: r,
        maxRange: maxR,
        label: '标准射程内',
        detail: `在标准射程(${r}格)内，正常结算`
      };
    }
    if (distCells <= maxR + 0.15) {
      return {
        status: 'penalty',
        rangeType: type,
        range: r,
        maxRange: maxR,
        label: '⚠ 超距射击(不利)',
        detail: `超出标准射程 ${r} 格，强行越距攻击承受不利(惩罚骰；瞄准/战术射击可抵消)`
      };
    }
    return {
      status: 'out',
      rangeType: type,
      range: r,
      maxRange: maxR,
      label: '✖ 超出最大射程',
      detail: `目标距 ${distCells.toFixed(1)} 格，已超过极限延伸(${maxR.toFixed(0)}格)，常规无法命中`
    };
  }

  /**
   * V2.0 移动 AP 消耗计算：
   * - 常规 1 AP 移动 3 格 (1格 = 5m)；倒地状态下 1 AP 仅走 1 格
   * - 上高台 (目标高度 > 起点高度) 或进入水域复杂地形，额外多花 +1 AP
   */
  function calcMoveApCost(unit, fromPos, toPos, state) {
    const fx = Number(fromPos?.x) || 0;
    const fy = Number(fromPos?.y) || 0;
    const tx = Number(toPos?.x) || 0;
    const ty = Number(toPos?.y) || 0;
    const dist = Math.hypot(tx - fx, ty - fy);
    const currentAp = Math.max(0, Number(unit?.ap) || 0);
    if (dist < 0.25) {
      return {
        dist,
        meters: 0,
        cellsPerAp: 3,
        moveStepsAp: 0,
        extraAp: 0,
        totalAp: 0,
        currentAp,
        remainAfter: currentAp,
        canAfford: true,
        notes: []
      };
    }

    const statuses = unit?.statuses || [];
    const isProne = statuses.includes('prone');
    const cellsPerAp = isProne ? 1 : 3;
    const moveStepsAp = Math.max(1, Math.ceil(Math.max(0.01, dist - 0.12) / cellsPerAp));

    const terrains = (state && state.terrains) || {};
    const fromKey = `${Math.floor(fx)},${Math.floor(fy)}`;
    const toKey = `${Math.floor(tx)},${Math.floor(ty)}`;
    const fromType = terrains[fromKey];
    const toType = terrains[toKey];
    const fromElev = TERRAIN_TYPES[fromType]?.elevation || 0;
    const toElev = TERRAIN_TYPES[toType]?.elevation || 0;

    let extraAp = 0;
    const notes = [];
    if (isProne) notes.push('倒地(1格/AP)');
    if (toElev > fromElev) {
      extraAp += 1;
      notes.push('上高台+1AP');
    }
    if (toType === 'water') {
      extraAp += 1;
      notes.push('水域+1AP');
    }
    if (statuses.includes('dying')) {
      notes.push('濒死失能');
    }

    const totalAp = moveStepsAp + extraAp;
    return {
      dist,
      meters: Math.round(dist * 5 * 10) / 10,
      cellsPerAp,
      moveStepsAp,
      extraAp,
      totalAp,
      currentAp,
      remainAfter: currentAp - totalAp,
      canAfford: currentAp >= totalAp,
      notes
    };
  }

  function formatRollGrade(finalRoll, target, extraDetail, modCount) {
    const t = Math.max(1, Math.min(100, Number(target) || 50));
    const detail = extraDetail || String(finalRoll);
    const mc = Number(modCount) || 0;
    const mode = mc > 0 ? 'bonus' : mc < 0 ? 'penalty' : 'normal';

    let grade = '失败';
    let tier = 0;
    let color = '#94a3b8';
    let note = '未生效（可积攒 1 点源能点/战意点）';

    if (finalRoll >= 96) {
      grade = '大失败';
      tier = -1;
      color = '#ef4444';
      note = '触发意外，不可用幸运值挽救';
    } else if (finalRoll <= 5 && finalRoll <= t) {
      grade = '大成功 · 4段';
      tier = 4;
      color = '#22bbff';
      note = '无视一半护甲/法抗，并另选一项余韵';
    } else if (finalRoll <= Math.floor(t / 3)) {
      grade = '极难成功 · 3段';
      tier = 3;
      color = '#38bdf8';
      note = '伤害类无视一半护甲/法抗';
    } else if (finalRoll <= Math.floor(t / 2)) {
      grade = '困难成功 · 2段';
      tier = 2;
      color = '#4ade80';
      note = '触发多数技能进阶特性 / 格挡免费反击';
    } else if (finalRoll <= t) {
      grade = '成功 · 1段';
      tier = 1;
      color = '#f8fafc';
      note = '标准命中或生效';
    } else if (finalRoll - t <= 8) {
      note = `差 ${finalRoll - t} 点，可消耗 ${finalRoll - t} 幸运值挽救`;
    }

    return { roll: finalRoll, target: t, mode, modCount: mc, detail, grade, tier, color, note };
  }

  function rollD100(target, modeOrCount) {
    const t = Math.max(1, Math.min(100, Number(target) || 50));
    let modCount = 0;
    if (typeof modeOrCount === 'number' && Number.isFinite(modeOrCount)) {
      modCount = Math.max(-4, Math.min(4, Math.round(modeOrCount)));
    } else if (modeOrCount === 'bonus') {
      modCount = 1;
    } else if (modeOrCount === 'penalty') {
      modCount = -1;
    }

    const r1 = Math.floor(Math.random() * 100) + 1;
    let finalRoll = r1;
    let detail = String(r1);

    if (modCount !== 0) {
      const ones = r1 % 10;
      const alts = [r1];
      const count = Math.abs(modCount);
      for (let i = 0; i < count; i++) {
        const extraTens = Math.floor(Math.random() * 10);
        const alt = (extraTens === 0 && ones === 0) ? 100 : (extraTens * 10 + ones);
        alts.push(alt);
      }
      finalRoll = modCount > 0 ? Math.min(...alts) : Math.max(...alts);
      detail = `${alts.join(' / ')} → ${finalRoll}`;
    }

    return formatRollGrade(finalRoll, t, detail, modCount);
  }

  function formatModCount(mc) {
    const n = Number(mc) || 0;
    if (n > 0) return `奖励骰 ×${n}`;
    if (n < 0) return `惩罚骰 ×${Math.abs(n)}`;
    return '常规 1d100';
  }

  /**
   * 列出干员/单位全部可选检定基准（全部导入技能 + 基础四项 + 心智四项 + 幸运）并智能推选默认值
   */
  function getUnitCheckOptions(unit, modeHint, hintText) {
    const opts = [];
    const seen = new Set();
    const bs = unit?.baseStats || {};

    const combatPriority = ['拳法', '剑术', '刀术', '战术射击', '招架反击', '投掷', '偷袭特化', '缴械', '战时急救', '临时护盾', '危险感知', '敌我识别', '肾上腺素冲锋', '闪避', '潜行'];
    const prioMap = new Map(combatPriority.map((n, i) => [n, i]));

    const rawSkills = [];
    if (Array.isArray(unit?.allSkills) && unit.allSkills.length > 0) {
      unit.allSkills.forEach((s) => rawSkills.push(s));
    }
    if (Array.isArray(unit?.notableSkills)) {
      unit.notableSkills.forEach((s) => {
        if (!rawSkills.some((x) => x.name === s.name)) rawSkills.push(s);
      });
    }

    // 排序：已投点战斗技能 > 专精生活技能 > 其余基础 15 战斗技能 > 其他基础 15 技能
    rawSkills.sort((a, b) => {
      const aCombat = prioMap.has(a.name) ? 1 : 0;
      const bCombat = prioMap.has(b.name) ? 1 : 0;
      const aRaised = (a.val || 0) > 15 ? 1 : 0;
      const bRaised = (b.val || 0) > 15 ? 1 : 0;
      if (aCombat !== bCombat) return bCombat - aCombat;
      if (aRaised !== bRaised) return bRaised - aRaised;
      if ((b.val || 0) !== (a.val || 0)) return (b.val || 0) - (a.val || 0);
      return (prioMap.get(a.name) ?? 999) - (prioMap.get(b.name) ?? 999);
    });

    rawSkills.forEach((sk) => {
      if (!sk || !sk.name || seen.has(sk.name)) return;
      seen.add(sk.name);
      opts.push({ id: `skill:${sk.name}`, group: '技能', label: sk.name, val: Math.max(1, Math.min(100, Number(sk.val) || 15)) });
    });

    // 确保核心防卫与常备面板值始终可选
    const parryVal = Math.max(1, Number(unit?.parry) || 15);
    const dodgeVal = Math.max(1, Number(unit?.dodge) || 20);
    if (!seen.has('招架反击')) {
      seen.add('招架反击');
      opts.push({ id: 'skill:招架反击', group: '技能', label: '招架反击', val: parryVal });
    }
    if (!seen.has('闪避')) {
      seen.add('闪避');
      opts.push({ id: 'skill:闪避', group: '技能', label: '闪避', val: dodgeVal });
    }

    const attrs = [
      ['strength', '物理强度', bs.strength ?? Math.min(93, Math.max(40, (Number(unit?.atk) || 5) * 10))],
      ['arts', '源石技艺适应性', bs.arts ?? Math.min(93, (Number(unit?.maxSp) || 0) * 5)],
      ['mobility', '战场机动', bs.mobility ?? (Number(unit?.mobility) || 50)],
      ['endurance', '生理耐受', bs.endurance ?? Math.min(93, (Number(unit?.maxHp) || 20) * 2)],
      ['will', '精神意志', bs.will ?? Math.min(93, Math.max(40, (Number(unit?.res) || 2) * 15 + 15))],
      ['iq', '智商', bs.iq ?? 60],
      ['edu', '教育', bs.edu ?? 60],
      ['charm', '个人魅力', bs.charm ?? 60],
      ['luck', '幸运值', Number(unit?.luck) || 55]
    ];
    attrs.forEach(([k, label, v]) => {
      const num = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
      opts.push({ id: `attr:${k}`, group: '属性', label, val: num });
    });

    // 智能推断最合理的默认检定项
    let defaultId = 'attr:strength';
    const byId = new Map(opts.map((o) => [o.id, o]));

    if (modeHint === 'arts') {
      defaultId = 'attr:arts';
    } else if (modeHint === 'parry') {
      defaultId = 'skill:招架反击';
    } else if (modeHint === 'dodge') {
      defaultId = 'skill:闪避';
    } else {
      let matchedHint = null;
      if (hintText) {
        for (const o of opts) {
          if (o.group === '技能' && hintText.includes(o.label)) {
            if (!matchedHint || o.val > matchedHint.val) matchedHint = o;
          }
        }
      }
      if (matchedHint) {
        defaultId = matchedHint.id;
      } else {
        const rType = getEffectiveRangeType(unit);
        const meleeSkills = ['拳法', '剑术', '刀术', '招架反击', '缴械', '投掷', '偷袭特化'];
        const rangedSkills = ['战术射击', '投掷'];
        const pool = rType === 'melee' ? meleeSkills : rangedSkills;
        let best = null;
        for (const name of pool) {
          const item = byId.get(`skill:${name}`);
          if (item && item.val > 15) {
            if (!best || item.val > best.val) best = item;
          }
        }
        if (best) {
          defaultId = best.id;
        } else if (rType === 'ranged' && (Number(unit?.artsAtk) || 0) > (Number(unit?.atk) || 0) && (byId.get('attr:arts')?.val || 0) >= 40) {
          defaultId = 'attr:arts';
        } else {
          defaultId = 'attr:strength';
        }
      }
    }

    return { options: opts, defaultId };
  }

  function computeAttackAutoMod(src, dst, distCells, actionType, state) {
    const tDefs = TERRAIN_TYPES;
    const srcElev = tDefs[state.terrains[`${Math.floor(src.x)},${Math.floor(src.y)}`]]?.elevation || 0;
    const dstElev = tDefs[state.terrains[`${Math.floor(dst.x)},${Math.floor(dst.y)}`]]?.elevation || 0;
    const elevDiff = srcElev - dstElev;
    const rangeEval = evaluateAttackRange(src, distCells);
    const isArts = actionType === 'arts_basic' || actionType === 'arts_full';

    let autoMod = 0;
    const modNotes = [];
    if ((src.statuses || []).includes('suppressed')) {
      autoMod -= 1;
      modNotes.push('自身压制(惩罚骰)');
    }
    if ((dst.statuses || []).includes('prone') && distCells <= 1.8 && !isArts) {
      autoMod += 1;
      modNotes.push('目标倒地(近战奖励骰)');
    }
    if (elevDiff >= 2 && distCells > 1.5) {
      autoMod += 1;
      modNotes.push('高两级高台(奖励骰)');
    }
    if (rangeEval.status === 'penalty') {
      autoMod -= 1;
      modNotes.push(`${rangeEval.label}(惩罚骰)`);
    }
    const elevBonus = (distCells > 1.5 && elevDiff >= 1) ? (elevDiff >= 2 ? 3 : 2) : 0;
    return { autoMod, modNotes, elevBonus, elevDiff, rangeEval };
  }

  /**
   * 结算一次「招架反击」或「闪避」应对检定（干员与敌人通用，支持自定义基准与多奖惩骰）
   */
  function resolveDefenseCheck(unit, choice, distCells, opts) {
    const o = opts || {};
    const modCount = Math.max(-4, Math.min(4, Number(o.modCount) || 0));
    const statuses = unit.statuses || [];
    if (choice === 'tank') {
      return {
        choice: 'tank',
        choiceLabel: '硬吃承伤',
        reason: '保留应对位，直接按护甲/法抗减伤结算',
        rollResult: null,
        fullNegate: false,
        blockValue: 0,
        counterText: '',
        gainSpiritPts: 0,
        gainOriginiumPts: 0,
        summary: `${unit.name} 选择【硬吃】，直接按护甲(${unit.armor})/法抗(${unit.res})结算。`
      };
    }

    if (statuses.includes('stun') || statuses.includes('dying')) {
      return {
        choice: 'tank',
        choiceLabel: '无法应对（强制硬吃）',
        reason: `当前处于「${statuses.includes('dying') ? '濒死' : '眩晕'}」状态，按 V2.0 规则无法闪避或格挡`,
        rollResult: null,
        fullNegate: false,
        blockValue: 0,
        counterText: '',
        gainSpiritPts: 0,
        gainOriginiumPts: 0,
        summary: `${unit.name} 处于失能状态无法应对，只能硬吃伤害！`
      };
    }

    if (choice === 'dodge') {
      if (statuses.includes('prone')) {
        return {
          choice: 'tank',
          choiceLabel: '倒地不可闪避',
          reason: '按 V2.0 第六节：倒地状态不可闪避，建议改为招架格挡或硬吃',
          rollResult: null,
          fullNegate: false,
          blockValue: 0,
          counterText: '',
          gainSpiritPts: 0,
          gainOriginiumPts: 0,
          summary: `${unit.name} 处于「倒地」状态，不可闪避！`
        };
      }
      const dodgeVal = Number(o.checkTarget) || Number(unit.dodge) || 20;
      const checkLabel = o.checkLabel || '闪避';
      const r = rollD100(dodgeVal, modCount);
      const success = r.tier >= 1;
      const modTag = modCount !== 0 ? ` [${formatModCount(modCount)}]` : '';
      return {
        choice: 'dodge',
        choiceLabel: '闪避',
        checkLabel,
        reason: `检定${checkLabel} ${dodgeVal}${modTag}`,
        rollResult: r,
        fullNegate: success,
        blockValue: 0,
        counterText: '',
        gainSpiritPts: 0,
        gainOriginiumPts: 0,
        summary: success
          ? `${unit.name} ${checkLabel}判定 ${r.roll}/${dodgeVal}【${r.grade}】${modTag}→ 完全规避本次伤害（0 伤）！`
          : `${unit.name} ${checkLabel}判定 ${r.roll}/${dodgeVal}【${r.grade}】${modTag}→ 闪避失败，吃满全额伤害！`
      };
    }

    // 招架反击 / 格挡
    const parryVal = Number(o.checkTarget) || Number(unit.parry) || 15;
    const checkLabel = o.checkLabel || '招架反击';
    const learned = (Number(unit.parry) || 15) > 15 || parryVal > 15;
    const r = rollD100(parryVal, modCount);
    const atkBase = Number(unit.atk) || 5;
    const inCounterRange = distCells == null || distCells <= Math.max(1.8, Number(unit.range) || 1.8);
    const modTag = modCount !== 0 ? ` [${formatModCount(modCount)}]` : '';

    if (r.tier >= 3) {
      const counterStr = learned && inCounterRange
        ? `立刻免费【强力反击】（2段伤害${r.tier === 4 ? '+大成功余韵' : ''}），且不消耗本回合应对位！`
        : '完全挡住全部伤害且不消耗本回合应对位！';
      return {
        choice: 'parry',
        choiceLabel: '招架反击',
        checkLabel,
        atkBase,
        inCounterRange,
        learned,
        reason: `检定${checkLabel} ${parryVal}${modTag}`,
        rollResult: r,
        fullNegate: true,
        blockValue: 999,
        counterText: counterStr,
        gainSpiritPts: 0,
        gainOriginiumPts: 0,
        summary: `${unit.name} ${checkLabel}判定 ${r.roll}/${parryVal}【${r.grade}】${modTag}→ 完美全挡！${counterStr}`
      };
    }

    if (r.tier === 2) {
      const blockValue = atkBase + 2 * 2;
      const counterStr = learned && inCounterRange
        ? '抵伤后立刻免费触发 1 次【反击】（1段物理伤害，不耗 AP）！'
        : '';
      return {
        choice: 'parry',
        choiceLabel: '招架反击',
        checkLabel,
        atkBase,
        inCounterRange,
        learned,
        reason: `检定${checkLabel} ${parryVal}${modTag}`,
        rollResult: r,
        fullNegate: false,
        blockValue,
        counterText: counterStr,
        gainSpiritPts: 0,
        gainOriginiumPts: 0,
        summary: `${unit.name} ${checkLabel}判定 ${r.roll}/${parryVal}【${r.grade}】${modTag}→ 格挡抵消 ${blockValue} 点伤害！${counterStr}`
      };
    }

    if (r.tier === 1) {
      const blockValue = atkBase + 2 * 1;
      return {
        choice: 'parry',
        choiceLabel: '招架反击',
        checkLabel,
        atkBase,
        inCounterRange,
        learned,
        reason: `检定${checkLabel} ${parryVal}${modTag}`,
        rollResult: r,
        fullNegate: false,
        blockValue,
        counterText: '',
        gainSpiritPts: 0,
        gainOriginiumPts: 0,
        summary: `${unit.name} ${checkLabel}判定 ${r.roll}/${parryVal}【${r.grade}】${modTag}→ 格挡抵消 ${blockValue} 点伤害，余伤再扣护甲。`
      };
    }

    return {
      choice: 'parry',
      choiceLabel: '招架反击',
      checkLabel,
      atkBase,
      inCounterRange,
      learned,
      reason: `检定${checkLabel} ${parryVal}${modTag}`,
      rollResult: r,
      fullNegate: false,
      blockValue: 0,
      counterText: '',
      gainSpiritPts: 1,
      gainOriginiumPts: 0,
      summary: `${unit.name} ${checkLabel}判定 ${r.roll}/${parryVal}【${r.grade}】${modTag}→ 格挡失败（+1 战意点），直接承伤。`
    };
  }

  /**
   * 受击时触发反应式源石技艺（如锐蚀棱镜《折射屏障MKⅡ》：受击前提触发 + 优势招架/反击/强化必成）
   */
  function resolveReactiveArtsDefense(unit, artsMode, distCells, opts) {
    const o = opts || {};
    const modCount = Math.max(-4, Math.min(4, Number(o.modCount) || 0));
    const isFull = artsMode === 'arts_full';
    const clauses = isFull ? ['前提词条', '效果词条', '强化词条'] : ['前提词条', '效果词条'];
    const spNeed = isFull ? 4 : 2;
    const bs = unit.baseStats || {};
    const artsSkill = Math.max(10, Math.min(98, Number(o.artsCheckTarget) || Number(bs.arts) || ((Number(unit.artsAtk) || 6) * 10)));
    const artsObj = unit.arts || {};
    const artsName = artsObj.name || '受击源石技艺';
    const modTag = modCount !== 0 ? ` [${formatModCount(modCount)}]` : '';

    const rolls = [];
    let allSuccess = true;
    for (let i = 0; i < clauses.length; i++) {
      const r = rollD100(artsSkill, modCount);
      rolls.push({ label: clauses[i], result: r });
      if (r.tier < 1) {
        allSuccess = false;
        break;
      }
    }

    const spCost = allSuccess ? spNeed : Math.max(1, Math.floor(spNeed / 2));
    const gainOriginiumPts = allSuccess ? 0 : 1;
    const rollStr = rolls.map((x) => `${x.label}:${x.result.roll}/${artsSkill}(${x.result.grade})`).join(' → ');

    let linkedParry = null;
    let fullNegate = false;
    let blockValue = 0;
    let gainSpiritPts = 0;
    const effectText = artsObj.effect || '';
    const overloadText = artsObj.overload || '';
    const grantsAdv = /优势|奖励骰/.test(effectText);
    const forcesSuccess = isFull && /强制.*成功|必定成功/.test(overloadText);
    const counterHintMatch = (isFull ? `${overloadText} ${effectText}` : effectText).match(/([^\n。；;]*?(?:反击|额外.*攻击|1d[\d~～+＋]+)[^\n。；;]*)/i);
    let counterText = '';

    if (allSuccess) {
      if (forcesSuccess) {
        fullNegate = true;
        blockValue = 999;
        counterText = counterHintMatch ? `强化生效（防御强制成功，0伤）！${counterHintMatch[1]}` : '强化词条生效：本次防御强制成功，0 伤！';
      } else if (o.linkParry) {
        const parryMod = modCount + (grantsAdv ? 1 : 0);
        linkedParry = resolveDefenseCheck(unit, 'parry', distCells, {
          modCount: parryMod,
          checkTarget: o.parryTarget,
          checkLabel: o.parryLabel || '招架反击'
        });
        fullNegate = linkedParry.fullNegate;
        blockValue = linkedParry.blockValue;
        gainSpiritPts = linkedParry.gainSpiritPts || 0;
        const extra = counterHintMatch ? ` ｜ 技艺效应：${counterHintMatch[1]}` : '';
        counterText = `${linkedParry.counterText || ''}${extra}`.replace(/^ ｜ /, '');
      } else if (counterHintMatch) {
        counterText = `技艺效应：${counterHintMatch[1]}`;
      }
    }

    const activeFailRoll = allSuccess ? null : rolls[rolls.length - 1].result;
    const summaryParts = [
      allSuccess
        ? `${unit.name} 触发受击源石技艺「${artsName}·${isFull ? '强化' : '基础'}」成功！${rollStr}${modTag}（耗 ${spCost} SP）`
        : `${unit.name} 受击施放「${artsName}」中断！${rollStr}${modTag}（耗 ${spCost} SP，+1 源能点）`
    ];
    if (linkedParry) summaryParts.push(linkedParry.summary);

    return {
      choice: 'reactive_arts',
      artsMode,
      artsName,
      artsObj,
      artsSkill,
      clauses,
      rolls,
      allSuccess,
      spNeed,
      spCost,
      modCount,
      linkParry: Boolean(o.linkParry),
      grantsAdv,
      forcesSuccess,
      linkedParry,
      choiceLabel: `受击源石技艺 · ${artsName}`,
      reason: `前提/效果检定 ${artsSkill}${modTag}${grantsAdv ? '（效果含优势招架 +1奖励骰）' : ''}`,
      rollResult: linkedParry ? linkedParry.rollResult : activeFailRoll,
      artsFailRoll: activeFailRoll,
      fullNegate,
      blockValue,
      counterText,
      gainOriginiumPts,
      gainSpiritPts,
      summary: summaryParts.join(' ｜ ')
    };
  }

  /**
   * 敌人 AI 自主防御判定（按自身状态与招架/闪避权重【随机】自主选择格挡或闪避并掷骰）
   */
  function decideEnemyDefense(enemy, distCells) {
    const statuses = enemy.statuses || [];
    const parry = Number(enemy.parry) || 15;
    const dodge = Number(enemy.dodge) || 20;
    const isHeavy = (enemy.tag || '').includes('重装') || (enemy.armor || 0) >= 5;

    let chosen = 'dodge';
    let aiReason = '';

    if (statuses.includes('stun') || statuses.includes('dying')) {
      chosen = 'tank';
      aiReason = '陷入眩晕/濒死无法应对，被迫硬吃';
    } else if (statuses.includes('prone')) {
      if (parry >= 25) {
        chosen = Math.random() < 0.85 ? 'parry' : 'tank';
        aiReason = chosen === 'parry'
          ? '倒地不可闪避，AI 随机自主选择【招架格挡】'
          : '倒地不可闪避，AI 决定保留应对位硬吃';
      } else {
        chosen = 'tank';
        aiReason = '倒地不可闪避且未习得招架，被迫硬吃';
      }
    } else if (isHeavy) {
      // 重装铁砧规则上不闪避，主要架盾格挡（极小概率硬吃保位）
      chosen = Math.random() < 0.9 ? 'parry' : 'tank';
      aiReason = chosen === 'parry'
        ? '重装铁砧特性（不闪避），AI 自主选择【架盾格挡】'
        : '重装高甲血厚，AI 自主选择【硬吃】';
    } else {
      // 按招架与闪避数值权重随机抉择（兼顾随机性与角色倾向，绝不死板）
      const wParry = Math.max(18, parry);
      const wDodge = Math.max(18, dodge);
      const parryProb = wParry / (wParry + wDodge);
      const rollRand = Math.random();
      chosen = rollRand < parryProb ? 'parry' : 'dodge';
      const pct = Math.round((chosen === 'parry' ? parryProb : (1 - parryProb)) * 100);
      aiReason = chosen === 'parry'
        ? `AI 在格挡(${parry})与闪避(${dodge})间随机抉择（权重 ${pct}%）→ 自主选择【招架反击】`
        : `AI 在闪避(${dodge})与格挡(${parry})间随机抉择（权重 ${pct}%）→ 自主选择【闪避】`;
    }

    const res = resolveDefenseCheck(enemy, chosen, distCells);
    res.aiReason = aiReason;
    return res;
  }

  /**
   * 干员主动攻击 / 源石技艺 / 专精战技 综合判定引擎
   * action: { type: 'basic' | 'arts_basic' | 'arts_full' | 'skill', skillIndex?, skillText?, checkVal?, checkLabel?, userModDelta? }
   */
  function resolveOperatorAttack(src, dst, action, state) {
    const distCells = Math.hypot(dst.x - src.x, dst.y - src.y);
    const { autoMod, modNotes: baseModNotes, elevBonus } = computeAttackAutoMod(src, dst, distCells, action.type, state);
    const userDelta = Math.max(-4, Math.min(4, Number(action.userModDelta) || 0));
    const totalMod = Math.max(-4, Math.min(4, autoMod + userDelta));
    const modNotes = [...baseModNotes];
    if (userDelta !== 0) {
      modNotes.push(`手动修正(${userDelta > 0 ? `奖励骰 +${userDelta}` : `惩罚骰 ${userDelta}`})`);
    }
    const modTag = totalMod !== 0 ? ` [${formatModCount(totalMod)}]` : '';

    // 获取明确的目标技能/属性值（优先采用玩家下拉框选择的基准）
    const resolveCheckTarget = (modeHint, hintText) => {
      if (Number(action.checkVal) > 0 && action.checkLabel) {
        return { skillName: action.checkLabel, val: Math.max(1, Math.min(100, Number(action.checkVal))) };
      }
      const { options, defaultId } = getUnitCheckOptions(src, modeHint, hintText);
      const picked = options.find((o) => o.id === defaultId) || options[0];
      return { skillName: picked ? picked.label : '物理强度', val: picked ? picked.val : 60 };
    };

    // ---------- 1) 源石技艺（基础施法 2词条 / 完全施法 3词条） ----------
    if (action.type === 'arts_basic' || action.type === 'arts_full') {
      const isFull = action.type === 'arts_full';
      const clauses = isFull ? ['前提词条', '效果词条', '强化词条'] : ['前提词条', '效果词条'];
      const apCost = isFull ? 3 : 2;
      const spNeed = isFull ? 4 : 2;
      const bs = src.baseStats || {};
      const artsSkill = Number(action.checkVal) > 0
        ? Math.max(1, Math.min(100, Number(action.checkVal)))
        : Math.max(10, Math.min(98, Number(bs.arts) || ((Number(src.artsAtk) || 6) * 10)));
      const artsName = (src.arts && src.arts.name) ? src.arts.name : '源石技艺';

      const rolls = [];
      let allSuccess = true;
      let failCount = 0;
      let effectTier = 0;

      for (let i = 0; i < clauses.length; i++) {
        const r = rollD100(artsSkill, totalMod);
        rolls.push({ label: clauses[i], result: r });
        if (r.tier < 1) {
          allSuccess = false;
          failCount++;
          break; // 任一词条失败即中断（V2.0 规则）
        }
        if (i === 1) effectTier = r.tier; // 以效果词条段数为主段数
      }

      const spCost = allSuccess ? spNeed : Math.max(1, Math.floor(spNeed / 2));
      const baseCap = Math.max(1, Number(src.artsAtk) || Math.floor(artsSkill / 10) || 5);
      const baseRoll = allSuccess ? (Math.floor(Math.random() * baseCap) + 1) : 0;
      const finalTier = allSuccess ? Math.max(1, effectTier) : 0;
      const rawDmg = allSuccess ? (baseRoll * finalTier + elevBonus) : 0;

      const rollStr = rolls.map((x) => `${x.label}:${x.result.roll}/${artsSkill}(${x.result.grade})`).join(' → ');
      const title = `${artsName}·${isFull ? '完全施法' : '基础施法'}`;
      return {
        actionType: action.type,
        actionTitle: title,
        dmgMode: 'arts',
        clauses,
        checkTarget: artsSkill,
        totalMod,
        apCost,
        spNeed,
        spCost,
        gainOriginiumPts: failCount,
        gainSpiritPts: 0,
        rolls,
        hit: allSuccess,
        tier: finalTier,
        pierceHalf: finalTier >= 3,
        baseRoll,
        baseCap,
        elevBonus,
        rawDmg,
        modNotes,
        summary: allSuccess
          ? `【${src.name}】施放「${title}」成功！${rollStr}${modTag} ｜ 术式伤害基数 ${baseRoll}×${finalTier}段${elevBonus ? `+${elevBonus}高台` : ''} = ${rawDmg}（耗 ${spCost} SP）`
          : `【${src.name}】施放「${title}」中断！${rollStr}${modTag}（耗 ${spCost} SP，+1 源能点）`
      };
    }

    // ---------- 2) 专精战技（2 AP，不耗技力，只过 1 次对应技能判定） ----------
    if (action.type === 'skill') {
      const fullText = action.skillText || '专精战技';
      const shortName = fullText.split(/[:：]/)[0].slice(0, 18);
      const matched = resolveCheckTarget('skill', fullText);
      const targetVal = matched.val;
      const r = rollD100(targetVal, totalMod);
      const hit = r.tier >= 1;
      const baseCap = Math.max(1, Number(src.atk) || 6);
      const baseRoll = hit ? (Math.floor(Math.random() * baseCap) + 1) : 0;
      const rawDmg = hit ? (baseRoll * r.tier + elevBonus) : 0;

      return {
        actionType: 'skill',
        actionTitle: `战技 · ${shortName}`,
        skillDetail: fullText,
        dmgMode: 'phys',
        checkLabel: matched.skillName,
        checkTarget: targetVal,
        totalMod,
        apCost: 2,
        spNeed: 0,
        spCost: 0,
        gainOriginiumPts: 0,
        gainSpiritPts: hit ? 0 : 1,
        rolls: [{ label: `${matched.skillName}判定`, result: r }],
        hit,
        tier: Math.max(0, r.tier),
        pierceHalf: r.tier >= 3,
        baseRoll,
        baseCap,
        elevBonus,
        rawDmg,
        modNotes,
        summary: hit
          ? `【${src.name}】以「${matched.skillName}」发动「${shortName}」${r.roll}/${targetVal}【${r.grade}】${modTag}！伤害基数 ${baseRoll}×${r.tier}段${elevBonus ? `+${elevBonus}高台` : ''} = ${rawDmg}`
          : `【${src.name}】以「${matched.skillName}」发动「${shortName}」${r.roll}/${targetVal}【${r.grade}】${modTag}，未能生效（+1 战意点）`
      };
    }

    // ---------- 3) 常规攻击（1 AP，按玩家选定的技能/属性判定） ----------
    const matched = resolveCheckTarget('basic', '');
    const r = rollD100(matched.val, totalMod);
    const hit = r.tier >= 1;
    const baseCap = Math.max(1, Number(src.atk) || 5);
    const baseRoll = hit ? (Math.floor(Math.random() * baseCap) + 1) : 0;
    const rawDmg = hit ? (baseRoll * r.tier + elevBonus) : 0;

    return {
      actionType: 'basic',
      actionTitle: `常规攻击 (${matched.skillName})`,
      dmgMode: 'phys',
      checkLabel: matched.skillName,
      checkTarget: matched.val,
      totalMod,
      apCost: 1,
      spNeed: 0,
      spCost: 0,
      gainOriginiumPts: 0,
      gainSpiritPts: hit ? 0 : 1,
      rolls: [{ label: `${matched.skillName}判定`, result: r }],
      hit,
      tier: Math.max(0, r.tier),
      pierceHalf: r.tier >= 3,
      baseRoll,
      baseCap,
      elevBonus,
      rawDmg,
      modNotes,
      summary: hit
        ? `【${src.name}】常规攻击（${matched.skillName}）${r.roll}/${matched.val}【${r.grade}】${modTag}！伤害基数 ${baseRoll}×${r.tier}段${elevBonus ? `+${elevBonus}高台` : ''} = ${rawDmg}`
        : `【${src.name}】常规攻击（${matched.skillName}）${r.roll}/${matched.val}【${r.grade}】${modTag}，未命中（+1 战意点）`
    };
  }

  function getOriginiumOverrideCost(unit) {
    const tagRace = `${unit?.race || ''} ${unit?.tag || ''}`;
    return /巨兽/.test(tagRace) ? 2 : 3;
  }

  function canUsePointOverride(rollRes, unit, ptType, preFailBonus) {
    if (!rollRes || rollRes.tier >= 1 || !unit) {
      return { ok: false, cost: 0, available: 0, reason: '' };
    }
    const avail = Math.max(0, (Number(unit[ptType]) || 0) - (Number(preFailBonus) || 0));
    if (ptType === 'luck') {
      if (rollRes.roll >= 96) {
        return { ok: false, cost: 0, available: avail, reason: '大失败(≥96)不可用幸运值挽救' };
      }
      const diff = rollRes.roll - rollRes.target;
      if (diff < 1 || diff > 8) {
        return { ok: false, cost: diff, available: avail, reason: `差 ${diff} 点，超出幸运挽救上限(最多 8 点)` };
      }
      return {
        ok: avail >= diff,
        cost: diff,
        available: avail,
        label: `耗 ${diff} 幸运挽救`,
        reason: avail >= diff ? '' : `幸运值不足（需 ${diff}，当前 ${avail}）`
      };
    }
    if (ptType === 'spiritPts') {
      const cost = 3;
      return {
        ok: avail >= cost,
        cost,
        available: avail,
        label: `耗 ${cost} 战意改判`,
        reason: avail >= cost ? '' : `战意点不足（需 ${cost}，当前 ${avail}）`
      };
    }
    if (ptType === 'originiumPts') {
      const cost = getOriginiumOverrideCost(unit);
      return {
        ok: avail >= cost,
        cost,
        available: avail,
        label: `耗 ${cost} 源能改判`,
        reason: avail >= cost ? '' : `源能点不足（需 ${cost}，当前 ${avail}）`
      };
    }
    return { ok: false, cost: 0, available: avail, reason: '' };
  }

  function _markRollOverridden(origRoll, tagText, noteText) {
    return {
      roll: origRoll.roll,
      target: origRoll.target,
      mode: origRoll.mode,
      modCount: origRoll.modCount || 0,
      detail: origRoll.detail,
      grade: `成功 · 1段 (${tagText})`,
      tier: 1,
      color: '#fbbf24',
      note: noteText,
      overridden: true,
      origGrade: origRoll.grade
    };
  }

  /**
   * 消耗 幸运值(1:1差值, ≤8且非大失败) / 战意点(3) / 源能点(3或巨兽2) 改判失败的进攻/施法检定
   */
  function applyRollOverrideToAttack(src, dst, atkRes, ptType, state) {
    if (!atkRes || atkRes.hit || !Array.isArray(atkRes.rolls)) {
      return { ok: false, reason: '当前判定已成功' };
    }
    const failIdx = atkRes.rolls.findIndex((x) => x.result && x.result.tier < 1);
    if (failIdx < 0) return { ok: false, reason: '未找到失败词条' };

    const isArts = atkRes.actionType === 'arts_basic' || atkRes.actionType === 'arts_full';
    if (ptType === 'spiritPts' && isArts) return { ok: false, reason: '源石技艺检定应使用源能点或幸运值' };
    if (ptType === 'originiumPts' && !isArts) return { ok: false, reason: '常规/战技检定应使用战意点或幸运值' };

    const preFailBonus = ptType === 'spiritPts'
      ? (atkRes.gainSpiritPts || 0)
      : ptType === 'originiumPts' ? (atkRes.gainOriginiumPts || 0) : 0;

    const failEntry = atkRes.rolls[failIdx];
    const chk = canUsePointOverride(failEntry.result, src, ptType, preFailBonus);
    if (!chk.ok) return { ok: false, reason: chk.reason || '点数不足，无法改判' };

    const tagText = ptType === 'luck' ? '幸运挽救' : ptType === 'originiumPts' ? '源能改判' : '战意改判';
    const noteText = `已消耗 ${chk.cost} 点${ptType === 'luck' ? '幸运值' : ptType === 'originiumPts' ? '源能点' : '战意点'}强行改为成功`;
    const nextRolls = atkRes.rolls.map((item, idx) => (
      idx === failIdx
        ? { label: item.label, result: _markRollOverridden(item.result, tagText, noteText) }
        : { label: item.label, result: { ...item.result } }
    ));

    const prevSpCost = atkRes.spCost || 0;
    const prevSpiritGain = atkRes.gainSpiritPts || 0;
    const prevOrigGain = atkRes.gainOriginiumPts || 0;
    const modCount = atkRes.totalMod || 0;
    const modTag = modCount !== 0 ? ` [${formatModCount(modCount)}]` : '';
    const distCells = dst ? Math.hypot(dst.x - src.x, dst.y - src.y) : 1;

    if (isArts) {
      const clauses = atkRes.clauses || ['前提词条', '效果词条'];
      const artsSkill = Number(atkRes.checkTarget) || 55;
      let allSuccess = nextRolls.every((x) => x.result.tier >= 1);
      if (allSuccess) {
        for (let i = nextRolls.length; i < clauses.length; i++) {
          const r = rollD100(artsSkill, modCount);
          nextRolls.push({ label: clauses[i], result: r });
          if (r.tier < 1) {
            allSuccess = false;
            break;
          }
        }
      }

      const spNeed = atkRes.spNeed || (atkRes.actionType === 'arts_full' ? 4 : 2);
      const spCost = allSuccess ? spNeed : Math.max(1, Math.floor(spNeed / 2));
      const effectTier = (nextRolls[1] && nextRolls[1].result) ? Math.max(1, nextRolls[1].result.tier) : 1;
      const finalTier = allSuccess ? effectTier : 0;
      const baseCap = Math.max(1, Number(atkRes.baseCap) || Number(src.artsAtk) || Math.floor(artsSkill / 10) || 5);
      const baseRoll = allSuccess ? (Math.floor(Math.random() * baseCap) + 1) : 0;
      const elevBonus = Number(atkRes.elevBonus) || 0;
      const rawDmg = allSuccess ? (baseRoll * finalTier + elevBonus) : 0;
      const rollStr = nextRolls.map((x) => `${x.label}:${x.result.roll}/${artsSkill}(${x.result.grade})`).join(' → ');

      const nextAtk = {
        ...atkRes,
        rolls: nextRolls,
        hit: allSuccess,
        tier: finalTier,
        pierceHalf: finalTier >= 3,
        baseRoll,
        rawDmg,
        spCost,
        gainOriginiumPts: allSuccess ? 0 : 1,
        gainSpiritPts: 0,
        summary: allSuccess
          ? `【${src.name}】「${atkRes.actionTitle}」经${tagText}生效！${rollStr}${modTag} ｜ 术式伤害基数 ${baseRoll}×${finalTier}段${elevBonus ? `+${elevBonus}高台` : ''} = ${rawDmg}（共耗 ${spCost} SP）`
          : `【${src.name}】「${atkRes.actionTitle}」前序${tagText}，但后续词条中断！${rollStr}${modTag}（+1 源能点）`
      };
      const enemyDefRes = (allSuccess && dst && dst.faction === 'enemy') ? decideEnemyDefense(dst, distCells) : null;
      return {
        ok: true,
        atkRes: nextAtk,
        enemyDefRes,
        costType: ptType,
        costAmount: chk.cost,
        spDelta: spCost - prevSpCost,
        gainSpiritDelta: -prevSpiritGain,
        gainOriginiumDelta: nextAtk.gainOriginiumPts - prevOrigGain
      };
    }

    // 常规攻击 / 专精战技
    const r = nextRolls[0].result;
    const baseCap = Math.max(1, Number(atkRes.baseCap) || Number(src.atk) || 5);
    const baseRoll = Math.floor(Math.random() * baseCap) + 1;
    const elevBonus = Number(atkRes.elevBonus) || 0;
    const rawDmg = baseRoll * r.tier + elevBonus;
    const nextAtk = {
      ...atkRes,
      rolls: nextRolls,
      hit: true,
      tier: r.tier,
      pierceHalf: false,
      baseRoll,
      rawDmg,
      gainSpiritPts: 0,
      gainOriginiumPts: 0,
      summary: `【${src.name}】「${atkRes.actionTitle}」${tagText}成功！${r.roll}/${r.target}【${r.grade}】${modTag} ｜ 伤害基数 ${baseRoll}×1段${elevBonus ? `+${elevBonus}高台` : ''} = ${rawDmg}`
    };
    const enemyDefRes = (dst && dst.faction === 'enemy') ? decideEnemyDefense(dst, distCells) : null;
    return {
      ok: true,
      atkRes: nextAtk,
      enemyDefRes,
      costType: ptType,
      costAmount: chk.cost,
      spDelta: 0,
      gainSpiritDelta: -prevSpiritGain,
      gainOriginiumDelta: -prevOrigGain
    };
  }

  /**
   * 消耗 幸运值 / 战意点 / 源能点 改判受击防御或受击触发源石技艺检定
   */
  function applyRollOverrideToDefense(dst, defRes, ptType, distCells, opts) {
    if (!defRes || defRes.fullNegate || !dst) {
      return { ok: false, reason: '当前防卫已完全规避伤害' };
    }
    const o = opts || {};
    const prevSpCost = defRes.spCost || 0;
    const prevSpiritGain = defRes.gainSpiritPts || 0;
    const prevOrigGain = defRes.gainOriginiumPts || 0;
    const tagText = ptType === 'luck' ? '幸运挽救' : ptType === 'originiumPts' ? '源能改判' : '战意改判';
    const noteText = `已消耗对应点数${tagText}`;

    // 1) 受击源石技艺
    if (defRes.choice === 'reactive_arts') {
      if (!defRes.allSuccess && Array.isArray(defRes.rolls)) {
        if (ptType === 'spiritPts') return { ok: false, reason: '源石技艺词条须用源能点或幸运值改判' };
        const failIdx = defRes.rolls.findIndex((x) => x.result && x.result.tier < 1);
        if (failIdx < 0) return { ok: false, reason: '未找到失败的施法词条' };
        const preFailBonus = ptType === 'originiumPts' ? prevOrigGain : 0;
        const chk = canUsePointOverride(defRes.rolls[failIdx].result, dst, ptType, preFailBonus);
        if (!chk.ok) return { ok: false, reason: chk.reason };

        const nextRolls = defRes.rolls.map((item, idx) => (
          idx === failIdx
            ? { label: item.label, result: _markRollOverridden(item.result, tagText, noteText) }
            : { label: item.label, result: { ...item.result } }
        ));
        const clauses = defRes.clauses || ['前提词条', '效果词条'];
        const modCount = defRes.modCount || 0;
        const modTag = modCount !== 0 ? ` [${formatModCount(modCount)}]` : '';
        let allSuccess = nextRolls.every((x) => x.result.tier >= 1);
        if (allSuccess) {
          for (let i = nextRolls.length; i < clauses.length; i++) {
            const r = rollD100(defRes.artsSkill, modCount);
            nextRolls.push({ label: clauses[i], result: r });
            if (r.tier < 1) {
              allSuccess = false;
              break;
            }
          }
        }
        const spNeed = defRes.spNeed || (defRes.artsMode === 'arts_full' ? 4 : 2);
        const spCost = allSuccess ? spNeed : Math.max(1, Math.floor(spNeed / 2));
        const gainOriginiumPts = allSuccess ? 0 : 1;
        let linkedParry = null;
        let fullNegate = false;
        let blockValue = 0;
        let gainSpiritPts = 0;
        let counterText = '';
        const effectText = (defRes.artsObj && defRes.artsObj.effect) || '';
        const overloadText = (defRes.artsObj && defRes.artsObj.overload) || '';
        const counterHintMatch = (defRes.artsMode === 'arts_full' ? `${overloadText} ${effectText}` : effectText)
          .match(/([^\n。；;]*?(?:反击|额外.*攻击|1d[\d~～+＋]+)[^\n。；;]*)/i);

        if (allSuccess) {
          if (defRes.forcesSuccess) {
            fullNegate = true;
            blockValue = 999;
            counterText = counterHintMatch ? `强化生效（防御强制成功，0伤）！${counterHintMatch[1]}` : '强化词条生效：本次防御强制成功，0 伤！';
          } else if (defRes.linkParry) {
            const parryMod = modCount + (defRes.grantsAdv ? 1 : 0);
            linkedParry = resolveDefenseCheck(dst, 'parry', distCells, {
              modCount: parryMod,
              checkTarget: o.parryTarget,
              checkLabel: o.parryLabel || '招架反击'
            });
            fullNegate = linkedParry.fullNegate;
            blockValue = linkedParry.blockValue;
            gainSpiritPts = linkedParry.gainSpiritPts || 0;
            const extra = counterHintMatch ? ` ｜ 技艺效应：${counterHintMatch[1]}` : '';
            counterText = `${linkedParry.counterText || ''}${extra}`.replace(/^ ｜ /, '');
          } else if (counterHintMatch) {
            counterText = `技艺效应：${counterHintMatch[1]}`;
          }
        }

        const rollStr = nextRolls.map((x) => `${x.label}:${x.result.roll}/${defRes.artsSkill}(${x.result.grade})`).join(' → ');
        const activeFailRoll = allSuccess ? null : nextRolls[nextRolls.length - 1].result;
        const summaryParts = [
          allSuccess
            ? `${dst.name} 受击源石技艺「${defRes.artsName}」经${tagText}成功！${rollStr}${modTag}（共耗 ${spCost} SP）`
            : `${dst.name} 受击施放「${defRes.artsName}」经${tagText}后仍中断！${rollStr}${modTag}（+1 源能点）`
        ];
        if (linkedParry) summaryParts.push(linkedParry.summary);

        const nextDef = {
          ...defRes,
          rolls: nextRolls,
          allSuccess,
          spCost,
          gainOriginiumPts,
          gainSpiritPts,
          linkedParry,
          fullNegate,
          blockValue,
          counterText,
          rollResult: linkedParry ? linkedParry.rollResult : activeFailRoll,
          artsFailRoll: activeFailRoll,
          summary: summaryParts.join(' ｜ ')
        };
        return {
          ok: true,
          defRes: nextDef,
          costType: ptType,
          costAmount: chk.cost,
          spDelta: spCost - prevSpCost,
          gainSpiritDelta: gainSpiritPts - prevSpiritGain,
          gainOriginiumDelta: gainOriginiumPts - prevOrigGain
        };
      }

      // 若源石技艺已成功，联动招架反击失败 -> 可用 幸运 / 战意 改判招架
      if (defRes.linkedParry && defRes.linkedParry.rollResult && defRes.linkedParry.rollResult.tier < 1) {
        if (ptType === 'originiumPts') return { ok: false, reason: '联动招架检定须用战意点或幸运值改判' };
        const preFailBonus = ptType === 'spiritPts' ? prevSpiritGain : 0;
        const chk = canUsePointOverride(defRes.linkedParry.rollResult, dst, ptType, preFailBonus);
        if (!chk.ok) return { ok: false, reason: chk.reason };
        const overRoll = _markRollOverridden(defRes.linkedParry.rollResult, tagText, noteText);
        const atkBase = defRes.linkedParry.atkBase || Number(dst.atk) || 5;
        const blockValue = atkBase + 2;
        const nextLinked = {
          ...defRes.linkedParry,
          rollResult: overRoll,
          blockValue,
          gainSpiritPts: 0,
          summary: `${dst.name} ${defRes.linkedParry.checkLabel || '招架反击'}${tagText}成功 ${overRoll.roll}/${overRoll.target}→ 格挡抵消 ${blockValue} 点伤害！`
        };
        const nextDef = {
          ...defRes,
          linkedParry: nextLinked,
          rollResult: overRoll,
          blockValue,
          gainSpiritPts: 0,
          summary: `${dst.name}「${defRes.artsName}」联动招架${tagText}成功！抵消 ${blockValue} 点伤害`
        };
        return {
          ok: true,
          defRes: nextDef,
          costType: ptType,
          costAmount: chk.cost,
          spDelta: 0,
          gainSpiritDelta: -prevSpiritGain,
          gainOriginiumDelta: 0
        };
      }
      return { ok: false, reason: '当前防卫检定未处于可改判的失败状态' };
    }

    // 2) 常规 闪避 / 招架反击 失败改判
    if (!defRes.rollResult || defRes.rollResult.tier >= 1) {
      return { ok: false, reason: '当前防卫检定无需改判' };
    }
    if (ptType === 'originiumPts') return { ok: false, reason: '物理闪避/招架检定须使用战意点或幸运值' };

    const preFailBonus = ptType === 'spiritPts' ? prevSpiritGain : 0;
    const chk = canUsePointOverride(defRes.rollResult, dst, ptType, preFailBonus);
    if (!chk.ok) return { ok: false, reason: chk.reason };

    const overRoll = _markRollOverridden(defRes.rollResult, tagText, noteText);
    const isDodge = defRes.choice === 'dodge';
    const atkBase = defRes.atkBase || Number(dst.atk) || 5;
    const blockValue = isDodge ? 0 : (atkBase + 2);
    const fullNegate = isDodge;
    const nextDef = {
      ...defRes,
      rollResult: overRoll,
      fullNegate,
      blockValue,
      gainSpiritPts: 0,
      summary: isDodge
        ? `${dst.name} ${defRes.checkLabel || '闪避'}${tagText}成功（${overRoll.roll}/${overRoll.target}）→ 完全规避本次伤害（0 伤）！`
        : `${dst.name} ${defRes.checkLabel || '招架反击'}${tagText}成功（${overRoll.roll}/${overRoll.target}）→ 格挡抵消 ${blockValue} 点伤害！`
    };
    return {
      ok: true,
      defRes: nextDef,
      costType: ptType,
      costAmount: chk.cost,
      spDelta: 0,
      gainSpiritDelta: -prevSpiritGain,
      gainOriginiumDelta: -prevOrigGain
    };
  }

  /**
   * 敌人 AI 自主行动判定：根据当前战场态势自主决定检定项目并执行 1d100 投点
   */
  function decideEnemyAction(enemy, state) {
    const statuses = enemy.statuses || [];
    const tDefs = TERRAIN_TYPES;

    // 1. 濒死状态 -> 自动过精神意志生死检定
    if (statuses.includes('dying')) {
      const willTarget = Math.max(40, Math.min(80, (Number(enemy.res) || 2) * 15 + 15));
      const r = rollD100(willTarget, 'normal');
      return {
        actionName: '濒死意志检定',
        category: 'survival',
        targetUnit: null,
        reason: '处于「濒死」状态，回合末须立刻通过精神意志生死检定',
        rollResult: r,
        suggestedDamage: null,
        apCost: 0,
        summary: r.tier >= 1
          ? `【${enemy.name}】濒死意志 ${r.roll}/${willTarget} 成功！强撑一口气未亡。`
          : `【${enemy.name}】濒死意志 ${r.roll}/${willTarget} 失败！意识消散，正式阵亡。`
      };
    }

    // 2. 倒地状态 -> 优先起身（消耗 1 AP），并校验剩余 AP 是否足够出招
    const needStandUp = statuses.includes('prone');
    const curAp = Number(enemy.ap) || 0;
    const usableAp = Math.max(0, curAp - (needStandUp ? 1 : 0));

    if (curAp <= 0) {
      return {
        actionName: '行动点耗尽 · 原地待命',
        category: 'idle',
        targetUnit: null,
        reason: '当前剩余 AP 为 0，无法继续移动或攻击（可点击先攻条推进回合重置 AP）',
        rollResult: null,
        suggestedDamage: null,
        apCost: 0,
        summary: `【${enemy.name}】本回合 AP 已耗尽，保持警戒等待下回合重置。`
      };
    }

    if (needStandUp && usableAp <= 0) {
      return {
        actionName: '消耗 1 AP 起身整备',
        category: 'move',
        targetUnit: null,
        clearsProne: true,
        reason: '当前处于「倒地」状态且仅余 1 AP，先行耗尽 1 AP 起身恢复站姿',
        rollResult: null,
        suggestedDamage: null,
        apCost: 1,
        summary: `【${enemy.name}】花费剩余 1 AP 起身站立，结束倒地惩罚。`
      };
    }

    // 寻找最近的存活友方干员
    const players = (state.units || []).filter((u) => u.faction === 'player' && u.hp > 0 && !(u.statuses || []).includes('dying'));
    if (players.length === 0) {
      return {
        actionName: '待命警戒',
        category: 'idle',
        targetUnit: null,
        reason: '场上暂无可锁定的存活干员目标',
        rollResult: null,
        suggestedDamage: null,
        apCost: 0,
        summary: `【${enemy.name}】保持警戒，暂无可攻击目标。`
      };
    }

    let nearest = players[0];
    let minDist = Math.hypot(nearest.x - enemy.x, nearest.y - enemy.y);
    for (const p of players) {
      const d = Math.hypot(p.x - enemy.x, p.y - enemy.y);
      if (d < minDist) {
        minDist = d;
        nearest = p;
      }
    }

    const effRange = Math.max(1.6, Number(enemy.range) || 2);
    const isCaster = (Number(enemy.maxSp) || 0) > 0 && (Number(enemy.sp) || 0) >= 2 && (Number(enemy.artsAtk) || 0) >= (Number(enemy.atk) || 0);
    const isSuppressed = statuses.includes('suppressed');
    const targetProne = (nearest.statuses || []).includes('prone');

    // 检查高台差
    const srcElev = tDefs[state.terrains[`${Math.floor(enemy.x)},${Math.floor(enemy.y)}`]]?.elevation || 0;
    const dstElev = tDefs[state.terrains[`${Math.floor(nearest.x)},${Math.floor(nearest.y)}`]]?.elevation || 0;
    const elevDiff = srcElev - dstElev;

    // 3. 目标超出有效范围 -> 推进接近或调息
    if (minDist > effRange + 0.35) {
      const moveNeed = Math.max(1, Math.ceil((minDist - effRange) / 3));
      if (isCaster && enemy.sp < enemy.maxSp * 0.4) {
        return {
          actionName: '调息回蓝 + 推进',
          category: 'move',
          targetUnit: nearest,
          clearsProne: needStandUp,
          reason: `距最近目标【${nearest.name}】${minDist.toFixed(1)} 格（超出范围 ${effRange} 格），且技力偏低`,
          rollResult: null,
          suggestedDamage: null,
          apCost: 1 + (needStandUp ? 1 : 0),
          summary: `【${enemy.name}】建议花 1 AP 调息回复 2 技力，并向【${nearest.name}】移动 3 格逼近。`
        };
      }
      return {
        actionName: needStandUp ? '起身并推进接敌' : '战术推进接敌',
        category: 'move',
        targetUnit: nearest,
        clearsProne: needStandUp,
        reason: `距最近目标【${nearest.name}】${minDist.toFixed(1)} 格，超出当前战斗范围（${effRange} 格）`,
        rollResult: null,
        suggestedDamage: null,
        apCost: 1 + (needStandUp ? 1 : 0),
        summary: `【${enemy.name}】${needStandUp ? '先耗 1 AP 起身，再' : ''}耗 1 AP 向【${nearest.name}】推进 3 格（约需 ${moveNeed} 次移动进入范围）。`
      };
    }

    // 4. 在射程内：术师优先源石技艺，物理系优先攻击/战技
    if (isCaster && usableAp >= 2) {
      const artsSkill = Math.max(55, Math.min(85, (Number(enemy.artsAtk) || 6) * 10 - 5));
      let mod = 'normal';
      if (isSuppressed) mod = 'penalty';
      else if (elevDiff >= 2) mod = 'bonus';

      const r = rollD100(artsSkill, mod);
      const dmgRoll = Math.floor(Math.random() * Math.max(1, Number(enemy.artsAtk) || 6)) + 1;
      const rawDmg = r.tier >= 1 ? dmgRoll * r.tier : 0;
      const effRes = r.tier >= 3 ? Math.ceil((nearest.res || 0) / 2) : (nearest.res || 0);
      const estFinal = r.tier >= 1 ? Math.max(1, rawDmg - effRes) : 0;

      return {
        actionName: '施放源石技艺（基础施法）',
        category: 'arts',
        targetUnit: nearest,
        clearsProne: needStandUp,
        reason: `${needStandUp ? '起身(1AP)后，' : ''}目标【${nearest.name}】位于 ${minDist.toFixed(1)} 格内且技力充足(${enemy.sp}/${enemy.maxSp})，自主选择术式攻击`,
        rollResult: r,
        suggestedDamage: r.tier >= 1 ? { type: 'arts', raw: rawDmg, estFinal, baseRoll: dmgRoll, tier: r.tier } : null,
        apCost: 2 + (needStandUp ? 1 : 0),
        spCost: r.tier >= 1 ? 2 : 1,
        summary: r.tier >= 1
          ? `【${enemy.name}】对【${nearest.name}】施放源石技艺 ${r.roll}/${artsSkill}【${r.grade}】，投点 ${dmgRoll}×${r.tier}=${rawDmg}（预计穿抗伤 ${estFinal}，耗 2 SP）`
          : `【${enemy.name}】施法检定 ${r.roll}/${artsSkill}【${r.grade}】，施法失败（耗 1 SP，+1 源能点）`
      };
    }

    // 物理攻击判定
    const combatSkill = Math.max(45, Math.min(80, Math.max(Number(enemy.parry) || 45, (Number(enemy.mobility) || 50) + 5)));
    let advantage = 0;
    const modNotes = [];
    if (isSuppressed) { advantage -= 1; modNotes.push('自身压制(不利)'); }
    if (targetProne && minDist <= 1.8) { advantage += 1; modNotes.push('目标倒地(近战有利)'); }
    if (elevDiff >= 2 && minDist > 1.5) { advantage += 1; modNotes.push('高两级高台(有利)'); }
    if (minDist > 6.5) { advantage -= 1; modNotes.push('中远距(不利)'); }

    const mod = advantage > 0 ? 'bonus' : advantage < 0 ? 'penalty' : 'normal';
    const r = rollD100(combatSkill, mod);
    const atkCap = Math.max(1, Number(enemy.atk) || 5);
    const dmgRoll = Math.floor(Math.random() * atkCap) + 1;
    const elevBonus = (minDist > 1.5 && elevDiff >= 1) ? (elevDiff >= 2 ? 3 : 2) : 0;
    const rawDmg = r.tier >= 1 ? (dmgRoll * r.tier + elevBonus) : 0;
    const effArmor = r.tier >= 3 ? Math.ceil((nearest.armor || 0) / 2) : (nearest.armor || 0);
    const estFinal = r.tier >= 1 ? Math.max(1, rawDmg - effArmor) : 0;

    return {
      actionName: minDist <= 1.6 ? '近身武器攻击' : '中近距火力打击',
      category: 'attack',
      targetUnit: nearest,
      clearsProne: needStandUp,
      reason: `${needStandUp ? '先耗 1 AP 起身，' : ''}目标【${nearest.name}】位于 ${minDist.toFixed(1)} 格射程内${modNotes.length ? '（' + modNotes.join('、') + '）' : ''}`,
      rollResult: r,
      suggestedDamage: r.tier >= 1 ? { type: 'phys', raw: rawDmg, estFinal, baseRoll: dmgRoll, tier: r.tier, elevBonus } : null,
      apCost: 1 + (needStandUp ? 1 : 0),
      summary: r.tier >= 1
        ? `【${enemy.name}】攻击【${nearest.name}】${r.roll}/${combatSkill}【${r.grade}】，投点 ${dmgRoll}×${r.tier}${elevBonus ? `+${elevBonus}高台` : ''}=${rawDmg}（预计穿甲伤 ${estFinal}）`
        : `【${enemy.name}】攻击【${nearest.name}】${r.roll}/${combatSkill}【${r.grade}】，未能命中（+1 战意点）`
    };
  }

  function createId(prefix) {
    return (prefix || 'u') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  }

  function createBlankBattleState(bgImage) {
    return {
      uiRev: 3,
      round: 1,
      activeTurnIndex: 0,
      gridSize: 64,
      snapToGrid: true,
      showGrid: true,
      enforceMoveAp: true,
      enemyRangeMode: 'focus',
      backgroundImage: bgImage || null,
      terrains: {},
      units: [],
      logs: [
        { time: 'PRTS', type: 'sys', text: '新战术地图已初始化 · 可在左侧绘制地形或右上部署干员与敌人。' }
      ]
    };
  }

  function createDemoState() {
    return {
      uiRev: 3,
      round: 1,
      activeTurnIndex: 0,
      gridSize: 64,
      snapToGrid: true,
      showGrid: true,
      enforceMoveAp: true,
      enemyRangeMode: 'focus',
      backgroundImage: null,
      terrains: {
        '4,2': 'high1',
        '5,2': 'high1',
        '5,3': 'high2',
        '6,3': 'high2',
        '7,5': 'obstacle',
        '7,6': 'obstacle',
        '8,5': 'cover',
        '10,3': 'catastrophe',
        '11,3': 'catastrophe',
        '11,4': 'catastrophe',
        '6,7': 'water',
        '7,7': 'water'
      },
      units: [
        {
          id: 'demo_op_1',
          name: '阿米娅',
          tag: '卡特斯 · 术师',
          faction: 'player',
          avatar: DEFAULT_AVATARS.player[0],
          x: 5.5,
          y: 3.5,
          hp: 26,
          maxHp: 26,
          shield: 4,
          sp: 14,
          maxSp: 14,
          ap: 3,
          maxAp: 3,
          mobility: 66,
          atk: 4,
          artsAtk: 7,
          armor: 2,
          res: 5,
          dodge: 33,
          parry: 15,
          luck: 65,
          originiumPts: 0,
          spiritPts: 0,
          infection: 46,
          range: 6,
          rangeType: 'ranged',
          showRange: false,
          baseStats: { endurance: 52, strength: 45, mobility: 66, will: 78, edu: 70, iq: 72, charm: 76, arts: 74 },
          arts: {
            name: '精神爆发 · 奇美拉',
            premise: '抬起右手凝聚黑色源石结晶丝线并锁定目标',
            effect: '向近距目标发射高能情绪源石冲击，造成高额术式伤害',
            overload: '本次施法无视目标2点法抗，且命中后施加1回合压制'
          },
          skills: [
            '战术咏唱(2AP)：本回合立即回复 4 点技力并令下一次施法获得奖励骰',
            '共情震慑(2AP)：对视野内1名敌方进行精神意志对抗，胜出使其眩晕1回合'
          ],
          statuses: [],
          notes: '【前提】抬手凝聚黑色源石丝线 【效果】精神爆发造成术式伤害 【强化】无视目标2点法抗'
        },
        {
          id: 'demo_op_2',
          name: '杜宾',
          tag: '佩洛 · 教官',
          faction: 'player',
          avatar: DEFAULT_AVATARS.player[1],
          x: 6.5,
          y: 5.5,
          hp: 34,
          maxHp: 34,
          shield: 0,
          sp: 8,
          maxSp: 8,
          ap: 3,
          maxAp: 3,
          mobility: 72,
          atk: 7,
          artsAtk: 4,
          armor: 3,
          res: 4,
          dodge: 45,
          parry: 65,
          luck: 55,
          originiumPts: 0,
          spiritPts: 1,
          infection: 14,
          range: 2,
          rangeType: 'melee',
          showRange: false,
          baseStats: { endurance: 68, strength: 72, mobility: 72, will: 64, edu: 68, iq: 66, charm: 68, arts: 42 },
          arts: { name: '', premise: '', effect: '', overload: '' },
          skills: [
            '横扫千军(剑术/2AP)：挥鞭对贴身至多2名敌人同时造成2段伤害（困难附带击退）',
            '教官指令(敌我识别/1AP)：标记1名敌人，令友方对其下一次攻击获得奖励骰',
            '穿甲重击(拳法/2AP)：蓄力破甲一击，本次攻击造成真实伤害'
          ],
          notableSkills: [
            { name: '剑术', val: 80 },
            { name: '招架反击', val: 65 },
            { name: '敌我识别', val: 72 },
            { name: '拳法', val: 68 }
          ],
          statuses: [],
          notes: '【战技】横扫千军(2 AP)：对贴身至多2名敌人造成2段伤害；招架反击≥50解锁紧急再格挡。'
        },
        {
          id: 'demo_en_1',
          name: '精锐佣兵',
          tag: '精英战士 · 刀术',
          faction: 'enemy',
          avatar: DEFAULT_AVATARS.enemy[0],
          x: 9.5,
          y: 5.5,
          hp: 32,
          maxHp: 32,
          shield: 0,
          sp: 0,
          maxSp: 0,
          ap: 3,
          maxAp: 3,
          mobility: 65,
          atk: 7,
          artsAtk: 0,
          armor: 3,
          res: 2,
          dodge: 45,
          parry: 65,
          luck: 50,
          infection: 32,
          range: 3.5,
          rangeType: 'melee',
          showRange: true,
          statuses: [],
          notes: 'V2.0 精英战士模板：刀术困难成功施加流血(2回合)。'
        },
        {
          id: 'demo_en_2',
          name: '整合术师头目',
          tag: '术师 · 头目',
          faction: 'enemy',
          avatar: DEFAULT_AVATARS.enemy[1],
          x: 11.5,
          y: 4.5,
          hp: 44,
          maxHp: 48,
          shield: 0,
          sp: 14,
          maxSp: 16,
          ap: 3,
          maxAp: 3,
          mobility: 70,
          atk: 6,
          artsAtk: 8,
          armor: 2,
          res: 4,
          dodge: 45,
          parry: 40,
          luck: 60,
          infection: 58,
          range: 6,
          showRange: true,
          statuses: [],
          notes: 'V2.0 头目模板：身处天灾源石区，射程覆盖近距6格。'
        }
      ],
      logs: [
        { time: 'PRTS', type: 'sys', text: '罗德岛战术终端 V2.0 已上线 · 指向攻击靠近目标立即弹出「招架/闪避」选择。' }
      ]
    };
  }

  function createDefaultRoster() {
    return [
      {
        id: 'ros_amiya',
        name: '阿米娅',
        tag: '卡特斯 · 术师',
        faction: 'player',
        avatar: DEFAULT_AVATARS.player[0],
        baseStats: { endurance: 52, strength: 45, mobility: 66, will: 78, edu: 70, iq: 72, charm: 76, arts: 74 },
        maxHp: 26, maxSp: 14, maxAp: 3, mobility: 66,
        atk: 4, artsAtk: 7, armor: 2, res: 5,
        dodge: 33, parry: 15, luck: 65, infection: 46,
        range: 6, rangeType: 'ranged',
        arts: {
          name: '精神爆发 · 奇美拉',
          premise: '抬起右手凝聚黑色源石结晶丝线并锁定目标',
          effect: '向近距目标发射高能情绪源石冲击，造成高额术式伤害',
          overload: '本次施法无视目标2点法抗，且命中后施加1回合压制'
        },
        skills: [
          '战术咏唱(2AP)：本回合立即回复 4 点技力并令下一次施法获得奖励骰',
          '共情震慑(2AP)：对视野内1名敌方进行精神意志对抗，胜出使其眩晕1回合'
        ],
        notes: '中期感染者，可无杖施法；卡特斯特性：聆听熟练度高。'
      },
      {
        id: 'ros_dobermann',
        name: '杜宾',
        tag: '佩洛 · 教官',
        faction: 'player',
        avatar: DEFAULT_AVATARS.player[1],
        baseStats: { endurance: 68, strength: 72, mobility: 72, will: 64, edu: 68, iq: 66, charm: 68, arts: 42 },
        maxHp: 34, maxSp: 8, maxAp: 3, mobility: 72,
        atk: 7, artsAtk: 4, armor: 3, res: 4,
        dodge: 45, parry: 65, luck: 55, infection: 14,
        range: 2, rangeType: 'melee',
        arts: {
          name: '',
          premise: '',
          effect: '',
          overload: ''
        },
        skills: [
          '横扫千军(2AP)：挥鞭对贴身至多2名敌人同时造成2段伤害（困难附带击退）',
          '教官指令(1AP)：标记1名敌人，令友方对其下一次攻击获得奖励骰',
          '紧急连架(被动)：招架反击≥50，本回合可发动第2次紧急格挡(惩罚骰)'
        ],
        notes: '前线教官，长柄鞭刃覆盖2格压制范围，攻守兼备。'
      },
      {
        id: 'ros_medic',
        name: '安赛尔',
        tag: '卡特斯 · 医疗',
        faction: 'player',
        avatar: DEFAULT_AVATARS.player[2],
        baseStats: { endurance: 54, strength: 46, mobility: 62, will: 68, edu: 74, iq: 70, charm: 62, arts: 64 },
        maxHp: 27, maxSp: 12, maxAp: 3, mobility: 62,
        atk: 4, artsAtk: 6, armor: 2, res: 4,
        dodge: 31, parry: 15, luck: 62, infection: 10,
        range: 4, rangeType: 'ranged',
        arts: {
          name: '精准医疗活化',
          premise: '展开罗德岛便携法杖并校准生命体征仪',
          effect: '为4格内1名友方修复创口，回复 6+2×段 血量并止血',
          overload: '额外附加 4 点临时护盾，并同时稳定濒死状态'
        },
        skills: [
          '战地应急干预(2AP)：贴身立刻回复 6+2×段 血量并清除流血/压制',
          '战前预制止血针(1AP)：免掷骰立刻回复6点血量并止血'
        ],
        notes: '后排核心医疗干员，擅长战时急救与专业手术。'
      },
      {
        id: 'ros_en_grunt',
        name: '整合暴徒',
        tag: '普通敌兵 · 轻兵',
        faction: 'enemy',
        avatar: DEFAULT_AVATARS.enemy[0],
        baseStats: { endurance: 36, strength: 52, mobility: 45, will: 38, edu: 40, iq: 42, charm: 35, arts: 10 },
        maxHp: 18, maxSp: 0, maxAp: 2, mobility: 45,
        atk: 5, artsAtk: 0, armor: 1, res: 0,
        dodge: 25, parry: 15, luck: 35, infection: 28,
        range: 2, rangeType: 'melee',
        arts: { name: '', premise: '', effect: '', overload: '' },
        skills: [],
        notes: 'V2.0 普通敌兵模板：2 AP，适合成群出现。'
      },
      {
        id: 'ros_en_elite',
        name: '精锐佣兵',
        tag: '精英战士 · 刀术',
        faction: 'enemy',
        avatar: DEFAULT_AVATARS.enemy[0],
        baseStats: { endurance: 64, strength: 72, mobility: 65, will: 54, edu: 52, iq: 58, charm: 48, arts: 20 },
        maxHp: 32, maxSp: 0, maxAp: 3, mobility: 65,
        atk: 7, artsAtk: 0, armor: 3, res: 2,
        dodge: 45, parry: 65, luck: 50, infection: 32,
        range: 3.5, rangeType: 'melee',
        arts: { name: '', premise: '', effect: '', overload: '' },
        skills: [
          '斩切流血(被动)：刀术困难成功以上额外施加2回合流血',
          '疾风拔刀(2AP)：突进并发动高精准2段斩击'
        ],
        notes: 'V2.0 精英战士模板：高机动高招架，威胁圈3.5格。'
      },
      {
        id: 'ros_en_heavy',
        name: '重装铁砧',
        tag: '盾卫 · 机甲',
        faction: 'enemy',
        avatar: DEFAULT_AVATARS.enemy[2],
        baseStats: { endurance: 86, strength: 68, mobility: 40, will: 58, edu: 48, iq: 50, charm: 42, arts: 0 },
        maxHp: 45, maxSp: 0, maxAp: 2, mobility: 40,
        atk: 6, artsAtk: 0, armor: 5, res: 2,
        dodge: 20, parry: 60, luck: 40, infection: 15,
        range: 2, rangeType: 'melee',
        arts: { name: '', premise: '', effect: '', overload: '' },
        skills: [
          '双重架盾(被动)：每回合可格挡2次(不闪避)',
          '铁砧冲击(2AP)：盾击冲撞，对抗胜出令目标击退2格并倒地'
        ],
        notes: 'V2.0 重装铁砧模板：高护甲，适合以绊摔倒地、高台推落或法术破解。'
      },
      {
        id: 'ros_en_boss',
        name: '整合术师头目',
        tag: '术师 · 头目',
        faction: 'enemy',
        avatar: DEFAULT_AVATARS.enemy[1],
        baseStats: { endurance: 76, strength: 60, mobility: 70, will: 74, edu: 68, iq: 72, charm: 65, arts: 82 },
        maxHp: 48, maxSp: 16, maxAp: 3, mobility: 70,
        atk: 6, artsAtk: 8, armor: 2, res: 4,
        dodge: 45, parry: 40, luck: 60, infection: 58,
        range: 6, rangeType: 'ranged',
        arts: {
          name: '赤红源石火雨',
          premise: '手背源石结晶泛红，挥手引燃空气中的源石粉尘',
          effect: '对6格内目标降下灼热火柱，造成术式伤害',
          overload: '在目标脚下生成持续2回合的灼烧天灾格并附加压制'
        },
        skills: [
          '源石障壁(2AP)：为自身施加 12 点临时护盾并免疫本回合压制',
          '阶段转场(被动)：首次血量归零重创后立即恢复4点技力并进入狂暴'
        ],
        notes: 'V2.0 头目模板：中期感染无杖施法，射程覆盖近距6格。'
      }
    ];
  }

  function createDefaultWorkspace() {
    const now = Date.now();
    return {
      version: 4,
      folders: [
        { id: 'fld_demo', name: '演示战区 · 切尔诺伯格', createdAt: now },
        { id: 'fld_custom', name: '自定义战役地图', createdAt: now + 1 }
      ],
      roster: createDefaultRoster(),
      maps: [
        {
          id: 'map_demo_street',
          folderId: 'fld_demo',
          name: '01 · 街道阻击战（演示）',
          updatedAt: now,
          state: createDemoState()
        },
        {
          id: 'map_demo_blank',
          folderId: 'fld_custom',
          name: '02 · 空白罗德岛战术蓝图',
          updatedAt: now,
          state: createBlankBattleState(null)
        }
      ]
    };
  }

  global.PRTSRules = {
    TERRAIN_TYPES,
    STATUS_LIST,
    ENEMY_TEMPLATES,
    RANGE_PRESETS,
    DEFAULT_AVATARS,
    getInfectionStage,
    calcDerivedFromBase,
    getDistanceBand,
    getEffectiveRangeType,
    evaluateAttackRange,
    calcMoveApCost,
    formatRollGrade,
    formatModCount,
    rollD100,
    getUnitCheckOptions,
    computeAttackAutoMod,
    resolveDefenseCheck,
    resolveReactiveArtsDefense,
    resolveOperatorAttack,
    getOriginiumOverrideCost,
    canUsePointOverride,
    applyRollOverrideToAttack,
    applyRollOverrideToDefense,
    decideEnemyDefense,
    decideEnemyAction,
    createId,
    createBlankBattleState,
    createDemoState,
    createDefaultRoster,
    createDefaultWorkspace
  };
})(window);
