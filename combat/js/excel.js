/**
 * PRTS 零依赖离线 Excel (.xlsm / .xlsx / .csv) 导入解析与模板生成器
 * 1) 深度原生适配《星版泰拉源石纪元也许是全自动卡 (.xlsm/.xlsx)》单人角色卡：
 *    - 自动读取 人物卡 工作表的姓名/代号/种族/社会职业/感染值/幸运
 *    - 自动提取基础四项、心智四项（含魅力细分）、战斗衍生面板、招架反击与闪避最终值
 *    - 自动提取源石技艺三词条、5 个专精战技栏位、专精/补充技能列表、武器 DLC 与档案笔记
 *    - 自动提取玩家嵌入在头像框(X2:AP21)中的图片（同时兼容 Excel 浮动图 & WPS DISPIMG 单元格嵌图）
 *    - 根据干员专精技能/武器/源石适应性自动推断推荐攻击范围（近战/远程格数）
 * 2) 同时兼容多行批量表 (.xlsx / .csv，支持 UTF-8 与中文 GBK)
 * 3) 支持一次多选多个 .xlsm 人物卡批量导入！
 */
(function (global) {
  'use strict';

  // ======================== CRC-32 表 ========================
  const CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  // ======================== ZIP 解析 (.xlsm / .xlsx) ========================
  async function inflateRaw(uint8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器版本过旧，不支持原生 .xlsx/.xlsm 解压，请升级 Edge/Chrome');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([uint8]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function readZipEntries(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    const len = bytes.length;

    let eocdOffset = -1;
    const minPos = Math.max(0, len - 65558);
    for (let i = len - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) throw new Error('无效的 Excel (.xlsm/.xlsx) 文件结构');

    const cdCount = view.getUint16(eocdOffset + 10, true);
    let cdOffset = view.getUint32(eocdOffset + 16, true);
    const entries = new Map();
    const entriesLower = new Map();
    const decoder = new TextDecoder('utf-8');

    for (let i = 0; i < cdCount; i++) {
      if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
      const method = view.getUint16(cdOffset + 10, true);
      const compSize = view.getUint32(cdOffset + 20, true);
      const nameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localOffset = view.getUint32(cdOffset + 42, true);

      const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
      const meta = { method, compSize, localOffset };
      entries.set(name, meta);
      entriesLower.set(name.toLowerCase(), meta);
      cdOffset += 46 + nameLen + extraLen + commentLen;
    }

    async function readBytes(path) {
      const norm = path.replace(/^\/+/, '');
      const info = entries.get(norm) || entriesLower.get(norm.toLowerCase());
      if (!info) return null;
      const lh = info.localOffset;
      const lNameLen = view.getUint16(lh + 26, true);
      const lExtraLen = view.getUint16(lh + 28, true);
      const dataStart = lh + 30 + lNameLen + lExtraLen;
      const rawSlice = bytes.subarray(dataStart, dataStart + info.compSize);
      if (info.method === 0) return rawSlice;
      if (info.method === 8) return await inflateRaw(rawSlice);
      throw new Error(`不支持的压缩算法 (${info.method})`);
    }

    async function readText(path) {
      const outBytes = await readBytes(path);
      return outBytes ? decoder.decode(outBytes) : null;
    }

    return { entries, readBytes, readText };
  }

  function colLettersToIndex(letters) {
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
      idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function bytesToDataUrl(uint8, ext) {
    let mime = 'image/png';
    const e = (ext || '').toLowerCase();
    if (e === 'jpg' || e === 'jpeg') mime = 'image/jpeg';
    else if (e === 'webp') mime = 'image/webp';
    else if (e === 'gif') mime = 'image/gif';
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < uint8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, uint8.subarray(i, i + chunk));
    }
    return `data:${mime};base64,${btoa(bin)}`;
  }

  function shrinkAvatarDataUrl(rawUrl, maxEdge) {
    return new Promise((resolve) => {
      if (!rawUrl) { resolve(null); return; }
      const img = new Image();
      img.onload = () => {
        const edge = maxEdge || 256;
        if (img.naturalWidth <= edge && img.naturalHeight <= edge && rawUrl.length < 90000) {
          resolve(rawUrl);
          return;
        }
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > edge || h > edge) {
          const ratio = Math.min(edge / w, edge / h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL('image/webp', 0.88));
      };
      img.onerror = () => resolve(rawUrl);
      img.src = rawUrl;
    });
  }

  function resolveRelPath(baseFile, target) {
    if (!target) return '';
    if (target.startsWith('/')) return target.slice(1);
    const parts = baseFile.split('/');
    parts.pop();
    for (const seg of target.split('/')) {
      if (seg === '..') parts.pop();
      else if (seg && seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  }

  // ======================== 单元格 Map 解析器 ========================
  function parseSheetCellMap(sheetXml, sharedStrings, parser) {
    const doc = parser.parseFromString(sheetXml, 'application/xml');
    const cells = new Map(); // 'E4' -> { v: string, f: string }
    const matrix = [];

    const rowEls = doc.getElementsByTagName('row');
    for (let r = 0; r < rowEls.length; r++) {
      const cEls = rowEls[r].getElementsByTagName('c');
      const rowArr = [];
      for (let c = 0; c < cEls.length; c++) {
        const cell = cEls[c];
        const ref = (cell.getAttribute('r') || '').toUpperCase();
        const colMatch = ref.match(/^([A-Z]+)/);
        const colIdx = colMatch ? colLettersToIndex(colMatch[1]) : c;
        const type = cell.getAttribute('t');
        const fEl = cell.getElementsByTagName('f')[0];
        const fStr = fEl ? (fEl.textContent || '') : '';
        let val = '';

        if (type === 'e') {
          val = '';
        } else if (type === 's') {
          const vEl = cell.getElementsByTagName('v')[0];
          const idx = vEl ? Number(vEl.textContent) : -1;
          val = sharedStrings[idx] ?? '';
        } else if (type === 'inlineStr') {
          const ts = cell.getElementsByTagName('t');
          for (let k = 0; k < ts.length; k++) val += ts[k].textContent || '';
        } else {
          const vEl = cell.getElementsByTagName('v')[0];
          val = vEl ? (vEl.textContent || '') : '';
        }

        const trimmed = String(val).trim();
        if (ref) cells.set(ref, { v: trimmed, f: fStr });
        rowArr[colIdx] = trimmed;
      }
      if (rowArr.some((x) => x && x.length > 0)) {
        matrix.push(rowArr);
      }
    }

    return { cells, matrix };
  }

  // ======================== 提取《人物卡》头像图片（兼容浮动图 & WPS DISPIMG） ========================
  async function extractCharacterAvatar(zip, parser, sheetPath, cells) {
    try {
      // 1) 优先检查 X2:AP21 区域的 WPS 单元格嵌图 =DISPIMG("ID_xxx",1)
      let dispMatch = null;
      const checkOrder = ['X2', 'X3', 'Y2', 'Z2'];
      for (const ref of checkOrder) {
        const cell = cells.get(ref);
        const raw = (cell?.f || cell?.v || '');
        const m = raw.match(/DISPIMG\(\s*"([^"]+)"/i);
        if (m) { dispMatch = m; break; }
      }
      if (!dispMatch) {
        for (const [ref, cell] of cells.entries()) {
          const rm = ref.match(/^([A-Z]+)(\d+)$/);
          if (!rm) continue;
          const col = colLettersToIndex(rm[1]);
          const row = Number(rm[2]);
          if (col >= 22 && col <= 41 && row >= 2 && row <= 21) {
            const raw = (cell?.f || cell?.v || '');
            const m = raw.match(/DISPIMG\(\s*"([^"]+)"/i);
            if (m) { dispMatch = m; break; }
          }
        }
      }
      if (dispMatch) {
        const imgId = dispMatch[1];
        const ciXml = await zip.readText('xl/cellimages.xml');
        const ciRels = await zip.readText('xl/_rels/cellimages.xml.rels');
        if (ciXml && ciRels) {
          const relDoc = parser.parseFromString(ciRels, 'application/xml');
          const relMap = new Map();
          const relEls = relDoc.getElementsByTagName('Relationship');
          for (let i = 0; i < relEls.length; i++) {
            relMap.set(relEls[i].getAttribute('Id'), relEls[i].getAttribute('Target'));
          }
          const ciDoc = parser.parseFromString(ciXml, 'application/xml');
          const pics = ciDoc.getElementsByTagName('*');
          for (let i = 0; i < pics.length; i++) {
            const el = pics[i];
            if (el.localName === 'pic') {
              const nv = el.getElementsByTagName('*');
              let matched = false;
              let embedId = null;
              for (let j = 0; j < nv.length; j++) {
                if (nv[j].localName === 'cNvPr' && nv[j].getAttribute('name') === imgId) matched = true;
                if (nv[j].localName === 'blip') {
                  embedId = nv[j].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')
                    || nv[j].getAttribute('r:embed')
                    || nv[j].getAttribute('embed');
                }
              }
              if (matched && embedId && relMap.has(embedId)) {
                const mediaPath = resolveRelPath('xl/cellimages.xml', relMap.get(embedId));
                const bin = await zip.readBytes(mediaPath);
                if (bin && bin.length > 100) {
                  const ext = mediaPath.split('.').pop();
                  return await shrinkAvatarDataUrl(bytesToDataUrl(bin, ext), 256);
                }
              }
            }
          }
        }
      }

      // 2) 检查 sheet 关联的 drawing 中的浮动图片（自动跳过 CommandButton 宏按钮图）
      const slashIdx = sheetPath.lastIndexOf('/');
      const sheetDir = slashIdx >= 0 ? sheetPath.slice(0, slashIdx) : '';
      const sheetFileName = slashIdx >= 0 ? sheetPath.slice(slashIdx + 1) : sheetPath;
      const sheetRelsPath = sheetDir ? `${sheetDir}/_rels/${sheetFileName}.rels` : `_rels/${sheetFileName}.rels`;
      const sheetRelsXml = await zip.readText(sheetRelsPath);
      if (!sheetRelsXml) return null;

      const sRelDoc = parser.parseFromString(sheetRelsXml, 'application/xml');
      let drawingTarget = null;
      const sRels = sRelDoc.getElementsByTagName('Relationship');
      for (let i = 0; i < sRels.length; i++) {
        if ((sRels[i].getAttribute('Type') || '').includes('drawing')) {
          drawingTarget = sRels[i].getAttribute('Target');
          break;
        }
      }
      if (!drawingTarget) return null;

      const drawingPath = resolveRelPath(sheetPath, drawingTarget);
      const dSlash = drawingPath.lastIndexOf('/');
      const dDir = dSlash >= 0 ? drawingPath.slice(0, dSlash) : '';
      const drawingFileName = dSlash >= 0 ? drawingPath.slice(dSlash + 1) : drawingPath;
      const drawingRelsPath = dDir ? `${dDir}/_rels/${drawingFileName}.rels` : `_rels/${drawingFileName}.rels`;
      const drawingXml = await zip.readText(drawingPath);
      const drawingRelsXml = await zip.readText(drawingRelsPath);
      if (!drawingXml || !drawingRelsXml) return null;

      const dRelDoc = parser.parseFromString(drawingRelsXml, 'application/xml');
      const dRelMap = new Map();
      const dRels = dRelDoc.getElementsByTagName('Relationship');
      for (let i = 0; i < dRels.length; i++) {
        dRelMap.set(dRels[i].getAttribute('Id'), dRels[i].getAttribute('Target'));
      }

      const dDoc = parser.parseFromString(drawingXml, 'application/xml');
      const anchors = [...dDoc.getElementsByTagName('*')].filter(
        (el) => el.localName === 'twoCellAnchor' || el.localName === 'oneCellAnchor' || el.localName === 'absoluteAnchor'
      );

      let bestCandidate = null;
      for (const anc of anchors) {
        const allKids = anc.getElementsByTagName('*');
        let picName = '';
        let embedId = '';
        let fromCol = 0;
        let fromRow = 0;
        let hasPic = false;

        for (let i = 0; i < allKids.length; i++) {
          const el = allKids[i];
          if (el.localName === 'pic') hasPic = true;
          if (el.localName === 'cNvPr' && !picName) picName = el.getAttribute('name') || '';
          if (el.localName === 'blip' && !embedId) {
            embedId = el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')
              || el.getAttribute('r:embed')
              || el.getAttribute('embed')
              || '';
          }
          if (el.localName === 'from') {
            for (let j = 0; j < el.children.length; j++) {
              if (el.children[j].localName === 'col') fromCol = Number(el.children[j].textContent) || 0;
              if (el.children[j].localName === 'row') fromRow = Number(el.children[j].textContent) || 0;
            }
          }
        }

        if (!hasPic || !embedId || !dRelMap.has(embedId)) continue;
        // 跳过原模板里的宏按钮图片 CommandButton1 (col 16..20, row 1..2)
        if (/CommandButton/i.test(picName)) continue;

        const inAvatarBox = (fromCol >= 21 && fromCol <= 43 && fromRow >= 0 && fromRow <= 23);
        const mediaPath = resolveRelPath(drawingPath, dRelMap.get(embedId));
        if (inAvatarBox) {
          bestCandidate = mediaPath;
          break;
        }
        if (!bestCandidate) bestCandidate = mediaPath;
      }

      if (bestCandidate) {
        const bin = await zip.readBytes(bestCandidate);
        if (bin && bin.length > 200) {
          return await shrinkAvatarDataUrl(bytesToDataUrl(bin, bestCandidate.split('.').pop()), 256);
        }
      }
    } catch (err) {
      console.warn('Avatar extraction skipped:', err);
    }
    return null;
  }

  // ======================== 专精解析：《星版泰拉源石纪元全自动卡》 ========================
  function isStarCardSheet(cells) {
    const b2 = cells.get('B2')?.v || '';
    const ar6 = cells.get('AR6')?.v || '';
    const bw2 = cells.get('BW2')?.v || '';
    const cw16 = cells.get('CW16')?.v || '';
    return (b2.includes('干员基础信息') && ar6.includes('生理耐受')) ||
           (ar6.includes('生理耐受') && bw2.includes('源石技艺') && cw16.includes('战技'));
  }

  function cellStr(cells, ref) {
    const v = cells.get(ref)?.v || '';
    return v === '0' ? '' : v;
  }

  function cellNum(cells, ref, fallback) {
    const raw = cells.get(ref)?.v;
    if (raw === undefined || raw === '' || raw === null) return fallback;
    const n = Number(String(raw).replace(/[^\d.-]/g, ''));
    return Number.isFinite(n) ? n : fallback;
  }

  async function parseStarCharacterCard(zip, parser, sheetPath, cells, fileName, overrideAvatarDataUrl) {
    const realName = cellStr(cells, 'E4');
    const codeName = cellStr(cells, 'O4');
    const fallbackFileName = (fileName || '未命名干员').replace(/\.(xlsm|xlsx|xls|csv)$/i, '');
    const name = codeName || realName || fallbackFileName;

    const race = cellStr(cells, 'O8');
    const profession = cellStr(cells, 'O12');
    const factionText = cellStr(cells, 'O10');
    const gender = cellStr(cells, 'O6');
    const age = cellStr(cells, 'E8');
    const origin = cellStr(cells, 'E10');
    const playerOwner = cellStr(cells, 'E6');
    const appearance = cellStr(cells, 'E14');
    const personality = cellStr(cells, 'E21');
    const dossierText = cellStr(cells, 'B43');

    // 自动识别敌我阵营（若势力含整合运动/敌方/雇佣兵敌人等可默认干员，常规人物卡默认为友方干员）
    const isEnemy = /敌方|敌对|反派|boss|整合运动/i.test(factionText);
    const faction = isEnemy ? 'enemy' : 'player';

    const tagParts = [];
    if (race) tagParts.push(race);
    if (profession) tagParts.push(profession);
    if (!tagParts.length && factionText) tagParts.push(factionText);
    const tag = tagParts.join(' · ') || '罗德岛干员';

    // 读取是否已填属性：若其他属性已填写，源石适应性为 0 则真实保留 0（如人类/海嗣/阿戈尔）
    const cardHasCoreAttrs = (
      cellNum(cells, 'AU6', 0) + cellNum(cells, 'AU9', 0) +
      cellNum(cells, 'BD6', 0) + cellNum(cells, 'BD9', 0) +
      cellNum(cells, 'BJ6', 0) + cellNum(cells, 'BS6', 0)
    ) > 0;
    const readFinalAttr = (finalRef, baseRef, adjRef, raceRef, defVal) => {
      const f = cellNum(cells, finalRef, 0);
      if (f > 0) return Math.round(f);
      const sum = cellNum(cells, baseRef, 0) + cellNum(cells, adjRef, 0) + cellNum(cells, raceRef, 0);
      if (sum > 0) return Math.round(sum);
      return cardHasCoreAttrs ? 0 : defVal;
    };

    const endurance = readFinalAttr('BD6', 'AU6', 'AX6', 'BA6', 60);
    const strength = readFinalAttr('BD9', 'AU9', 'AX9', 'BA9', 60);
    const mobility = readFinalAttr('BD12', 'AU12', 'AX12', 'BA12', 60);
    const will = readFinalAttr('BD15', 'AU15', 'AX15', 'BA15', 60);

    // 提取心智四项（注意该表格 Row6=智商, Row9=教育, Row12=源石技艺适应性, Row15=个人魅力）
    const iq = readFinalAttr('BS6', 'BJ6', 'BM6', 'BP6', 60);
    const edu = readFinalAttr('BS9', 'BJ9', 'BM9', 'BP9', 60);
    const artsFallback = /人类|海嗣|阿戈尔/.test(race) ? 0 : 55;
    const arts = readFinalAttr('BS12', 'BJ12', 'BM12', 'BP12', artsFallback);
    const charm = readFinalAttr('BS15', 'BJ15', 'BM15', 'BP15', 60);

    const charmLead = cellNum(cells, 'BJ19', 0);
    const charmWealth = cellNum(cells, 'BM19', 0);
    const charmLook = cellNum(cells, 'BP19', 0);

    // 特殊属性：幸运 AU19，感染值 BC19
    const luck = cellNum(cells, 'AU19', 55) || 55;
    const infection = Math.max(0, Math.min(100, cellNum(cells, 'BC19', 10)));

    // 战斗衍生数值（Row 32 优先读缓存，0 或空时按 V2.0 规则自动补算）
    const derived = global.PRTSRules.calcDerivedFromBase(endurance, strength, mobility, will, arts);
    const maxHp = cellNum(cells, 'AR32', 0) || derived.maxHp;
    const atk = cellNum(cells, 'AW32', 0) || (race === '萨科塔' ? derived.atk + 3 : derived.atk);
    const artsAtk = cellNum(cells, 'BB32', 0) || derived.artsAtk;
    const maxSp = cellNum(cells, 'BG32', 0) || derived.maxSp;
    const maxAp = cellNum(cells, 'BL32', 0) || derived.maxAp;
    const res = cellNum(cells, 'BV32', 0) || derived.res;
    const armorRaw = cellNum(cells, 'CF32', 0);
    const armorType = cellStr(cells, 'CA33');
    let armor = armorRaw;
    if (armor === 0 && armorType) {
      if (armorType.includes('重')) armor = 4 + (endurance >= 75 ? 1 : 0);
      else if (armorType.includes('标准') || armorType.includes('作战')) armor = 2 + (endurance >= 75 ? 1 : 0);
    }

    // 读取技能表：招架反击 BC41，闪避 BC63，以及所有高于默认值的专精/补充技能
    const parry = cellNum(cells, 'BC41', 15) || 15;
    const dodgeCached = cellNum(cells, 'BC63', 0);
    const dodge = dodgeCached > 0 ? dodgeCached : Math.floor(mobility / 2);

    const skillCols = [
      { nameCol: 'AT', valCol: 'BC' },
      { nameCol: 'BH', valCol: 'BQ' },
      { nameCol: 'BV', valCol: 'CE' },
      { nameCol: 'CJ', valCol: 'CS' }
    ];
    const allSkills = [];
    const notableSkills = [];
    const skillValueMap = {};
    for (let row = 39; row <= 63; row += 2) {
      for (const sc of skillCols) {
        const sName = cellStr(cells, `${sc.nameCol}${row}`);
        if (!sName) continue;
        const sVal = cellNum(cells, `${sc.valCol}${row}`, 0);
        skillValueMap[sName] = sVal;
        allSkills.push({ name: sName, val: sVal });
        const isDodgeDefault = sName === '闪避' && sVal <= Math.floor(mobility / 2);
        if (sVal > 15 && !isDodgeDefault) {
          notableSkills.push({ name: sName, val: sVal });
        }
      }
    }
    allSkills.sort((a, b) => b.val - a.val);
    notableSkills.sort((a, b) => b.val - a.val);

    // 源石技艺三词条
    const artsObj = {
      name: cellStr(cells, 'BZ4'),
      premise: cellStr(cells, 'CH4'),
      effect: cellStr(cells, 'BZ7'),
      overload: cellStr(cells, 'BZ12')
    };

    // 5 个专精战技栏位
    const skillSlotRows = [
      { skillRef: 'CZ18', nameRef: 'DI18', effRef: 'CZ20' },
      { skillRef: 'CZ25', nameRef: 'DI25', effRef: 'CZ27' },
      { skillRef: 'CZ32', nameRef: 'DI32', effRef: 'CZ34' },
      { skillRef: 'CZ39', nameRef: 'DI39', effRef: 'CZ41' },
      { skillRef: 'CZ46', nameRef: 'DI46', effRef: 'CZ48' }
    ];
    const skills = [];
    for (const sl of skillSlotRows) {
      const skBase = cellStr(cells, sl.skillRef);
      const skTitle = cellStr(cells, sl.nameRef);
      const skEff = cellStr(cells, sl.effRef);
      if (skTitle || skEff || skBase) {
        const head = skTitle ? `【${skTitle}】` : '';
        const via = skBase ? `(${skBase})` : '';
        const sep = (head || via) && skEff ? '：' : '';
        skills.push(`${head}${via}${sep}${skEff}`);
      }
    }

    // 武器 DLC 信息（若玩家填写了）
    const weaponName = cellStr(cells, 'DX6');
    const weaponType = cellStr(cells, 'EE6');

    // 根据专精技能、武器类型、防具持盾与源石适应性，智能推荐攻击范围 (V2.0 5档标准)
    let range = 1.5;
    let rangeType = 'melee';
    const shootVal = skillValueMap['战术射击'] || 15;
    const throwVal = skillValueMap['投掷'] || 15;
    const actualMeleeSkill = Math.max(skillValueMap['剑术'] || 15, skillValueMap['刀术'] || 15, skillValueMap['拳法'] || 15);
    const meleeMax = Math.max(actualMeleeSkill, parry);
    const hasShield = /盾/.test(armorType || '');
    const hasCombatArts = Boolean(artsObj.name || artsObj.effect) && arts >= 50;

    if (/狙|长铳|步枪|重火/i.test(weaponType)) {
      range = 10; rangeType = 'ranged';
    } else if (/长柄|枪|戟|鞭/i.test(weaponType)) {
      range = 2; rangeType = 'melee';
    } else if (/铳|弓|弩|法杖|施术/i.test(weaponType)) {
      range = 6; rangeType = 'ranged';
    } else if (/手枪|霰弹|投掷/i.test(weaponType)) {
      range = 4; rangeType = 'ranged';
    } else if ((actualMeleeSkill >= shootVal && actualMeleeSkill >= 40) || (hasShield && meleeMax >= shootVal && shootVal < 70)) {
      range = 1.5; rangeType = 'melee';
    } else if (shootVal >= 60 && shootVal > actualMeleeSkill) {
      range = 10; rangeType = 'ranged';
    } else if ((hasCombatArts && artsAtk > atk && !hasShield) || (hasCombatArts && artsAtk >= atk && actualMeleeSkill < 45 && shootVal < 45)) {
      range = 6; rangeType = 'ranged';
    } else if (throwVal >= 50) {
      range = 4; rangeType = 'ranged';
    } else if (shootVal >= 45) {
      range = 6; rangeType = 'ranged';
    } else if (meleeMax >= 35) {
      range = 1.5; rangeType = 'melee';
    } else if (arts >= 65 && artsAtk >= atk) {
      range = 6; rangeType = 'ranged';
    }

    // 提取嵌入的干员头像（支持 OOXML 与 OLE2 BIFF8 直接传入）
    const extractedAvatar = overrideAvatarDataUrl || (zip ? await extractCharacterAvatar(zip, parser, sheetPath, cells) : null);
    const avatar = extractedAvatar || global.PRTSRules.DEFAULT_AVATARS[faction][0];

    // 整理丰富但干净的档案备注（保留人物卡里的姓名、玩家、专精技能、武器、魅力细分、背景档案）
    const noteLines = [];
    const profileMeta = [];
    if (realName && codeName && realName !== codeName) profileMeta.push(`本名:${realName}`);
    if (playerOwner) profileMeta.push(`玩家:${playerOwner}`);
    if (gender) profileMeta.push(gender);
    if (age) profileMeta.push(`${age}岁`);
    if (origin) profileMeta.push(`故乡:${origin}`);
    if (factionText) profileMeta.push(`势力:${factionText}`);
    if (profileMeta.length) noteLines.push(profileMeta.join(' · '));

    if (weaponName || weaponType) {
      noteLines.push(`武器：${weaponName || '未命名'}${weaponType ? ` (${weaponType})` : ''}`);
    }
    if (charmLead || charmWealth || charmLook) {
      noteLines.push(`魅力细分：号召 ${charmLead} / 财富地位 ${charmWealth} / 颜值 ${charmLook}`);
    }
    if (notableSkills.length > 0) {
      noteLines.push(`主要技能：${notableSkills.slice(0, 10).map((s) => `${s.name} ${s.val}`).join('、')}`);
    }
    if (appearance) noteLines.push(`外貌：${appearance}`);
    if (personality) noteLines.push(`性格：${personality}`);
    if (dossierText && !dossierText.startsWith('档案一：使用Alt+Enter换行')) {
      noteLines.push(dossierText);
    }

    return {
      id: global.PRTSRules.createId(isEnemy ? 'ros_en' : 'ros_op'),
      name,
      tag,
      faction,
      avatar,
      sourceCardType: 'star_v141',
      baseStats: { endurance, strength, mobility, will, edu, iq, charm, arts },
      maxHp: Math.round(maxHp),
      maxSp: Math.round(maxSp),
      maxAp: Math.round(maxAp),
      mobility: Math.round(mobility),
      atk: Math.round(atk),
      artsAtk: Math.round(artsAtk),
      armor: Math.round(armor),
      res: Math.round(res),
      dodge: Math.round(dodge),
      parry: Math.round(parry),
      luck: Math.round(luck),
      infection: Math.round(infection),
      range,
      rangeType,
      arts: artsObj,
      skills,
      notableSkills: notableSkills.slice(0, 12),
      allSkills,
      notes: noteLines.join('\n')
    };
  }

  // ======================== 通用多行 Excel / CSV 解析 ========================
  async function parseExcelWorkbook(file) {
    const buf = await file.arrayBuffer();
    const zip = await readZipEntries(buf);
    const parser = new DOMParser();

    // 1. 共享字符串表
    const sharedStrings = [];
    const ssXml = await zip.readText('xl/sharedStrings.xml');
    if (ssXml) {
      const doc = parser.parseFromString(ssXml, 'application/xml');
      const sis = doc.getElementsByTagName('si');
      for (let i = 0; i < sis.length; i++) {
        const ts = sis[i].getElementsByTagName('t');
        let str = '';
        for (let j = 0; j < ts.length; j++) {
          if (ts[j].parentNode && ts[j].parentNode.localName === 'rPh') continue;
          str += ts[j].textContent || '';
        }
        sharedStrings.push(str);
      }
    }

    // 2. 读取 workbook.xml 与 rels 获取工作表名称与精确路径
    const sheetMetaList = [];
    const wbXml = await zip.readText('xl/workbook.xml');
    const relsXml = await zip.readText('xl/_rels/workbook.xml.rels');
    if (wbXml && relsXml) {
      const wbDoc = parser.parseFromString(wbXml, 'application/xml');
      const relDoc = parser.parseFromString(relsXml, 'application/xml');
      const relMap = new Map();
      const relEls = relDoc.getElementsByTagName('Relationship');
      for (let i = 0; i < relEls.length; i++) {
        relMap.set(relEls[i].getAttribute('Id'), relEls[i].getAttribute('Target'));
      }
      const shEls = wbDoc.getElementsByTagName('sheet');
      for (let i = 0; i < shEls.length; i++) {
        const shName = shEls[i].getAttribute('name') || '';
        const rId = shEls[i].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
          || shEls[i].getAttribute('r:id')
          || shEls[i].getAttribute('id')
          || '';
        const target = relMap.get(rId);
        if (target) {
          const full = resolveRelPath('xl/workbook.xml', target);
          sheetMetaList.push({ name: shName, path: full });
        }
      }
    }

    if (sheetMetaList.length === 0) {
      [...zip.entries.keys()]
        .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
        .sort()
        .forEach((p, idx) => sheetMetaList.push({ name: `Sheet${idx + 1}`, path: p }));
    }

    // 3. 优先检查是否为《星版泰拉源石纪元全自动人物卡》格式
    const starCandidate = sheetMetaList.find((s) => s.name.includes('人物卡')) || sheetMetaList[0];
    if (starCandidate) {
      const sXml = await zip.readText(starCandidate.path);
      if (sXml) {
        const parsed = parseSheetCellMap(sXml, sharedStrings, parser);
        if (isStarCardSheet(parsed.cells)) {
          const entry = await parseStarCharacterCard(zip, parser, starCandidate.path, parsed.cells, file.name);
          return [entry];
        }
      }
    }

    // 4. 否则按通用多行表解析全部工作表
    const allRowObjects = [];
    for (const sm of sheetMetaList) {
      const sXml = await zip.readText(sm.path);
      if (!sXml) continue;
      const { matrix } = parseSheetCellMap(sXml, sharedStrings, parser);
      if (matrix.length >= 2) {
        const headers = matrix[0];
        for (let i = 1; i < matrix.length; i++) {
          const obj = {};
          for (let h = 0; h < headers.length; h++) {
            const key = (headers[h] || '').trim();
            if (key) obj[key] = (matrix[i][h] || '').trim();
          }
          allRowObjects.push(obj);
        }
      }
    }

    const entries = [];
    allRowObjects.forEach((row, idx) => {
      const item = rowToRosterEntry(row, idx);
      if (item) entries.push(item);
    });
    return entries;
  }

  async function parseCsvFile(file) {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    if (text.includes('\uFFFD')) {
      try { text = new TextDecoder('gbk').decode(buf); } catch (_) {}
    }
    text = text.replace(/^\uFEFF/, '');

    const rows = [];
    let curRow = [];
    let curVal = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') { curVal += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else curVal += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { curRow.push(curVal.trim()); curVal = ''; }
        else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          curRow.push(curVal.trim());
          if (curRow.some((x) => x.length > 0)) rows.push(curRow);
          curRow = []; curVal = '';
        } else {
          curVal += ch;
        }
      }
    }
    if (curVal.length > 0 || curRow.length > 0) {
      curRow.push(curVal.trim());
      if (curRow.some((x) => x.length > 0)) rows.push(curRow);
    }

    if (rows.length < 2) return [];
    const headers = rows[0];
    const out = [];
    for (let i = 1; i < rows.length; i++) {
      const obj = {};
      for (let h = 0; h < headers.length; h++) {
        const key = (headers[h] || '').trim();
        if (key) obj[key] = (rows[i][h] || '').trim();
      }
      const item = rowToRosterEntry(obj, i - 1);
      if (item) out.push(item);
    }
    return out;
  }

  function pickField(row, aliases) {
    const keys = Object.keys(row);
    for (const a of aliases) {
      if (row[a] !== undefined && row[a] !== '') return row[a];
    }
    for (const k of keys) {
      const norm = k.toLowerCase().replace(/[\s（）()_/-]/g, '');
      for (const a of aliases) {
        if (norm.includes(a.toLowerCase().replace(/[\s（）()_/-]/g, '')) && row[k] !== '') {
          return row[k];
        }
      }
    }
    return '';
  }

  function toNum(val, fallback) {
    if (val === '' || val === undefined || val === null) return fallback;
    const n = Number(String(val).replace(/[^\d.-]/g, ''));
    return Number.isFinite(n) ? n : fallback;
  }

  function rowToRosterEntry(row, index) {
    const name = pickField(row, ['名称', '代号', '姓名', '单位名', '干员名', 'name']);
    if (!name) return null;

    const factionRaw = pickField(row, ['阵营', '类型', '敌我', 'faction']);
    const isEnemy = /敌|enemy|怪|boss|头目|整合|暴徒/i.test(factionRaw);
    const faction = isEnemy ? 'enemy' : 'player';
    const tag = pickField(row, ['种族定位', '种族', '定位', '职业', 'tag']) || (isEnemy ? '敌方单位' : '罗德岛干员');

    const baseEndurance = toNum(pickField(row, ['生理耐受', '耐受', 'endurance']), null);
    const baseStrength = toNum(pickField(row, ['物理强度', '力量', 'strength']), null);
    const baseMobility = toNum(pickField(row, ['战场机动', '先攻', '机动', 'mobility']), null);
    const baseWill = toNum(pickField(row, ['精神意志', '意志', 'will']), null);
    const baseEdu = toNum(pickField(row, ['教育', 'edu', 'education']), null);
    const baseIq = toNum(pickField(row, ['智商', '智力', 'iq']), null);
    const baseCharm = toNum(pickField(row, ['个人魅力', '魅力', 'charm']), null);
    const baseArts = toNum(pickField(row, ['源石技艺适应性', '源石适应性', '适应性', '权能亲和度', 'arts']), null);

    const derived = global.PRTSRules.calcDerivedFromBase(
      baseEndurance ?? 60,
      baseStrength ?? 60,
      baseMobility ?? 60,
      baseWill ?? 60,
      baseArts ?? (isEnemy ? 0 : 55)
    );

    const maxHp = Math.max(1, toNum(pickField(row, ['血量', '生命', '最大血量', 'hp', 'maxhp']), derived.maxHp));
    const maxSp = Math.max(0, toNum(pickField(row, ['技力', '蓝条', '最大技力', 'sp', 'maxsp']), baseArts !== null ? derived.maxSp : (isEnemy ? 0 : derived.maxSp)));
    const mobility = Math.max(1, toNum(pickField(row, ['先攻', '战场机动', '机动', 'mobility']), baseMobility ?? 60));
    const maxAp = Math.max(1, toNum(pickField(row, ['行动点', 'ap', 'maxap']), mobility >= 80 ? 4 : mobility >= 60 ? 3 : 2));
    const atk = Math.max(0, toNum(pickField(row, ['物理攻击上限', '物理攻击', '攻击力', '攻击', 'atk']), derived.atk));
    const artsAtk = Math.max(0, toNum(pickField(row, ['术式攻击上限', '术式攻击', '法术攻击', '术攻', 'artsatk']), derived.artsAtk));
    const armor = Math.max(0, toNum(pickField(row, ['基础护甲', '护甲', '物防', 'armor']), derived.armor));
    const res = Math.max(0, toNum(pickField(row, ['法术抗性', '法抗', '魔抗', 'res']), derived.res));
    const dodge = Math.max(0, toNum(pickField(row, ['闪避', 'dodge']), Math.floor(mobility / 2)));
    const parry = Math.max(0, toNum(pickField(row, ['招架反击', '招架', '格挡', 'parry']), 15));
    const luck = Math.max(0, toNum(pickField(row, ['幸运值', '幸运', 'luck']), 55));
    const infection = Math.max(0, Math.min(100, toNum(pickField(row, ['体内源石含量', '源石含量', '感染值', '矿石病', 'infection']), 15)));

    const range = Math.max(1, toNum(pickField(row, ['攻击范围', '战斗范围', '射程', '范围', 'range']), isEnemy ? 3.5 : (artsAtk >= atk ? 6 : 1.5)));
    const rtRaw = pickField(row, ['攻击类型', '射程类型', '近远程', 'rangetype']);
    const rangeType = /近|melee/i.test(rtRaw) ? 'melee' : (/远|术|ranged/i.test(rtRaw) ? 'ranged' : (range <= 2.2 ? 'melee' : 'ranged'));

    const artsName = pickField(row, ['源石技艺名', '源石技艺名称', '法术名', '技艺名']);
    const artsPremise = pickField(row, ['前提词条', '前提']);
    const artsEffect = pickField(row, ['效果词条', '效果']);
    const artsOverload = pickField(row, ['强化词条', '超载词条', '强化', '超载']);

    const skills = [];
    for (let k = 1; k <= 5; k++) {
      const sk = pickField(row, [`战技${k}`, `战技 ${k}`, `技能${k}`, `skill${k}`]);
      if (sk) skills.push(sk);
    }
    if (skills.length === 0) {
      const mergedSk = pickField(row, ['战技', '专精战技', 'skills']);
      if (mergedSk) {
        mergedSk.split(/[;；\n|｜]+/).map((s) => s.trim()).filter(Boolean).slice(0, 5).forEach((s) => skills.push(s));
      }
    }

    const notes = pickField(row, ['备注', '特性', '说明', 'notes']);
    const pool = global.PRTSRules.DEFAULT_AVATARS[faction];

    return {
      id: global.PRTSRules.createId(isEnemy ? 'ros_en' : 'ros_op'),
      name, tag, faction,
      avatar: pool[index % pool.length],
      baseStats: {
        endurance: baseEndurance ?? Math.min(93, maxHp * 2),
        strength: baseStrength ?? Math.min(93, Math.max(40, atk * 10 + 5)),
        mobility,
        will: baseWill ?? Math.min(93, Math.max(40, res * 15 + 10)),
        edu: baseEdu ?? 60,
        iq: baseIq ?? 60,
        charm: baseCharm ?? 60,
        arts: baseArts ?? Math.min(93, maxSp * 5)
      },
      maxHp, maxSp, maxAp, mobility,
      atk, artsAtk, armor, res,
      dodge, parry, luck, infection,
      range, rangeType,
      arts: {
        name: artsName || '',
        premise: artsPremise || '',
        effect: artsEffect || '',
        overload: artsOverload || ''
      },
      skills,
      notes: notes || ''
    };
  }

  // ======================== 纯 JS OLE2 / BIFF8 (.xls) 解析与立绘提取 ========================
  function readOle2WorkbookStream(buf) {
    const bytes = new Uint8Array(buf);
    if (bytes.length < 512) throw new Error('无效的 .xls 文件（文件过小）');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, false) !== 0xD0CF11E0 || dv.getUint32(4, false) !== 0xA1B11AE1) {
      throw new Error('并非有效的 OLE2 复合文档 (.xls)');
    }

    const secSize = 1 << (dv.getUint16(0x1E, true) || 9);
    const miniSecSize = 1 << (dv.getUint16(0x20, true) || 6);
    const numFatSecs = dv.getInt32(0x2C, true);
    const firstDirSec = dv.getUint32(0x30, true);
    const miniCutoff = dv.getUint32(0x38, true) || 4096;
    const firstMiniFatSec = dv.getUint32(0x3C, true);
    const firstDifatSec = dv.getUint32(0x44, true);
    const numDifatSecs = dv.getUint32(0x48, true);

    const secOffset = (secId) => (secId + 1) * secSize;

    const fatSecs = [];
    for (let i = 0; i < 109 && fatSecs.length < numFatSecs; i++) {
      const s = dv.getUint32(0x4C + i * 4, true);
      if (s < 0xFFFFFFFC) fatSecs.push(s);
    }
    let difatSec = firstDifatSec;
    for (let d = 0; d < numDifatSecs && difatSec < 0xFFFFFFFC && fatSecs.length < numFatSecs; d++) {
      const off = secOffset(difatSec);
      const perSec = Math.floor(secSize / 4) - 1;
      for (let i = 0; i < perSec && fatSecs.length < numFatSecs; i++) {
        const s = dv.getUint32(off + i * 4, true);
        if (s < 0xFFFFFFFC) fatSecs.push(s);
      }
      difatSec = dv.getUint32(off + perSec * 4, true);
    }

    const fat = [];
    const perFat = Math.floor(secSize / 4);
    for (const fs of fatSecs) {
      const off = secOffset(fs);
      if (off + secSize > bytes.length) continue;
      for (let i = 0; i < perFat; i++) {
        fat.push(dv.getUint32(off + i * 4, true));
      }
    }

    const readChain = (startSec, maxLen) => {
      const chunks = [];
      let total = 0;
      let cur = startSec;
      const limit = Math.max(fat.length + 2, 4096);
      let steps = 0;
      while (cur < 0xFFFFFFFC && steps++ < limit) {
        const off = secOffset(cur);
        if (off < 512 || off >= bytes.length) break;
        const end = Math.min(off + secSize, bytes.length);
        chunks.push(bytes.subarray(off, end));
        total += (end - off);
        if (maxLen && total >= maxLen) break;
        cur = fat[cur] ?? 0xFFFFFFFE;
      }
      const targetLen = maxLen ? Math.min(total, maxLen) : total;
      const out = new Uint8Array(targetLen);
      let ptr = 0;
      for (const c of chunks) {
        const take = Math.min(c.length, targetLen - ptr);
        if (take <= 0) break;
        out.set(c.subarray(0, take), ptr);
        ptr += take;
      }
      return out;
    };

    const dirBytes = readChain(firstDirSec, 0);
    const dirDv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
    let rootEntry = null;
    let wbEntry = null;

    for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
      const objType = dirBytes[off + 0x42];
      if (objType !== 5 && objType !== 2) continue;
      const nameLen = dirDv.getUint16(off + 0x40, true);
      const rawChars = dirBytes.subarray(off, off + Math.max(0, Math.min(64, nameLen - 2)));
      const entryName = new TextDecoder('utf-16le').decode(rawChars);
      const startSec = dirDv.getUint32(off + 0x74, true);
      const size = dirDv.getUint32(off + 0x78, true);
      if (objType === 5 && !rootEntry) {
        rootEntry = { startSec, size };
      } else if (objType === 2 && /^(workbook|book)$/i.test(entryName)) {
        wbEntry = { startSec, size };
      }
    }

    if (!wbEntry) throw new Error('未能从 .xls 中定位 Workbook 工作簿数据流');
    if (wbEntry.size >= miniCutoff || !rootEntry || firstMiniFatSec >= 0xFFFFFFFC) {
      return readChain(wbEntry.startSec, wbEntry.size);
    }

    const miniStream = readChain(rootEntry.startSec, rootEntry.size);
    const miniFatBytes = readChain(firstMiniFatSec, 0);
    const mfDv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    const miniFat = [];
    for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(mfDv.getUint32(i, true));

    const out = new Uint8Array(wbEntry.size);
    let ptr = 0;
    let cur = wbEntry.startSec;
    let steps = 0;
    while (cur < 0xFFFFFFFC && ptr < wbEntry.size && steps++ < 65536) {
      const off = cur * miniSecSize;
      const take = Math.min(miniSecSize, wbEntry.size - ptr, Math.max(0, miniStream.length - off));
      if (take <= 0) break;
      out.set(miniStream.subarray(off, off + take), ptr);
      ptr += take;
      cur = miniFat[cur] ?? 0xFFFFFFFE;
    }
    return out;
  }

  function decodeBiffShortStr(bytes, offset, cchLenBytes) {
    const cch = cchLenBytes === 1 ? bytes[offset] : (bytes[offset] | (bytes[offset + 1] << 8));
    const flags = bytes[offset + cchLenBytes];
    const isUtf16 = (flags & 0x01) !== 0;
    const strStart = offset + cchLenBytes + 1;
    if (cch <= 0 || strStart >= bytes.length) return '';
    if (isUtf16) {
      const byteLen = Math.min(cch * 2, bytes.length - strStart);
      return new TextDecoder('utf-16le').decode(bytes.subarray(strStart, strStart + byteLen));
    }
    const byteLen = Math.min(cch, bytes.length - strStart);
    let s = '';
    for (let i = 0; i < byteLen; i++) s += String.fromCharCode(bytes[strStart + i]);
    return s;
  }

  function decodeBiffSst(chunks) {
    if (!chunks || chunks.length === 0) return [];
    let cIdx = 0;
    let pos = 8; // skip totalStrings(4) + uniqueStrings(4)
    const ensure = () => {
      while (cIdx < chunks.length && pos >= chunks[cIdx].length) {
        cIdx++;
        pos = 0;
      }
      return cIdx < chunks.length;
    };
    const readU8 = () => {
      if (!ensure()) return 0;
      return chunks[cIdx][pos++];
    };
    const readU16 = () => {
      const b0 = readU8();
      const b1 = readU8();
      return b0 | (b1 << 8);
    };
    const readU32 = () => {
      const w0 = readU16();
      const w1 = readU16();
      return (w0 | (w1 << 16)) >>> 0;
    };
    const skipRaw = (n) => {
      let rem = n;
      while (rem > 0 && ensure()) {
        const avail = chunks[cIdx].length - pos;
        const step = Math.min(rem, avail);
        pos += step;
        rem -= step;
      }
    };
    const readChars = (cch, initUtf16) => {
      let isUtf16 = initUtf16;
      let rem = cch;
      let out = '';
      while (rem > 0) {
        if (!ensure()) break;
        if (pos === 0 && cIdx > 0 && out.length > 0) {
          // BIFF8 在 CONTINUE 边界若处于字符串字符途中，首字节为新片段编码标志
          isUtf16 = (chunks[cIdx][pos++] & 0x01) !== 0;
          if (!ensure()) break;
        }
        const availBytes = chunks[cIdx].length - pos;
        const charsHere = Math.min(rem, isUtf16 ? Math.floor(availBytes / 2) : availBytes);
        if (charsHere <= 0) {
          cIdx++;
          pos = 0;
          continue;
        }
        if (isUtf16) {
          const byteLen = charsHere * 2;
          out += new TextDecoder('utf-16le').decode(chunks[cIdx].subarray(pos, pos + byteLen));
          pos += byteLen;
        } else {
          for (let i = 0; i < charsHere; i++) out += String.fromCharCode(chunks[cIdx][pos++]);
        }
        rem -= charsHere;
      }
      return out;
    };

    const dv0 = new DataView(chunks[0].buffer, chunks[0].byteOffset, chunks[0].byteLength);
    const uniqueCount = chunks[0].length >= 8 ? dv0.getUint32(4, true) : 0;
    const strings = [];
    for (let i = 0; i < uniqueCount; i++) {
      if (!ensure()) break;
      const cch = readU16();
      const flags = readU8();
      const isUtf16 = (flags & 0x01) !== 0;
      const hasExt = (flags & 0x04) !== 0;
      const hasRich = (flags & 0x08) !== 0;
      const rt = hasRich ? readU16() : 0;
      const sz = hasExt ? readU32() : 0;
      const str = readChars(cch, isUtf16);
      if (rt > 0 || sz > 0) skipRaw(rt * 4 + sz);
      strings.push(str);
    }
    return strings;
  }

  function decodeBiffRk(rk) {
    const div100 = (rk & 1) !== 0;
    const isInt = (rk & 2) !== 0;
    let val = 0;
    if (isInt) {
      val = (rk | 0) >> 2;
    } else {
      const ab = new ArrayBuffer(8);
      const dv = new DataView(ab);
      dv.setUint32(0, 0, true);
      dv.setUint32(4, rk & 0xFFFFFFFC, true);
      val = dv.getFloat64(0, true);
    }
    if (div100) val /= 100;
    return Number.isInteger(val) ? val : Math.round(val * 1e6) / 1e6;
  }

  async function extractBiffPortrait(drawingBytes) {
    if (!drawingBytes || drawingBytes.length < 256) return null;
    try {
      const candidates = [];
      // 1) 优先按 Escher BLIP 结构查找内嵌 PNG(0xF01E) / JPEG(0xF01D)
      for (let i = 0; i + 8 < drawingBytes.length; i++) {
        const verInst = drawingBytes[i] | (drawingBytes[i + 1] << 8);
        const recType = drawingBytes[i + 2] | (drawingBytes[i + 3] << 8);
        const recLen = (drawingBytes[i + 4] | (drawingBytes[i + 5] << 8) | (drawingBytes[i + 6] << 16) | (drawingBytes[i + 7] << 24)) >>> 0;
        if ((recType === 0xF01E || recType === 0xF01D) && (verInst & 0x0F) === 0 && recLen > 4096 && i + 8 + recLen <= drawingBytes.length) {
          const inst = verInst >> 4;
          const isPng = recType === 0xF01E;
          const hasUid2 = isPng ? (inst === 0x6E1) : (inst === 0x46B);
          const hdrSkip = 16 + (hasUid2 ? 16 : 0) + 1;
          const imgStart = i + 8 + hdrSkip;
          const imgEnd = i + 8 + recLen;
          if (imgStart < imgEnd) {
            const slice = drawingBytes.subarray(imgStart, imgEnd);
            candidates.push({ bytes: slice, ext: isPng ? 'png' : 'jpg' });
          }
        }
      }

      // 2) 兜底直接扫描嵌入流中的 PNG 头与 IEND 尾（跳过小图标宏按钮）
      if (candidates.length === 0) {
        for (let i = 0; i + 32 < drawingBytes.length; i++) {
          if (drawingBytes[i] === 0x89 && drawingBytes[i + 1] === 0x50 && drawingBytes[i + 2] === 0x4E && drawingBytes[i + 3] === 0x47 &&
              drawingBytes[i + 4] === 0x0D && drawingBytes[i + 5] === 0x0A && drawingBytes[i + 6] === 0x1A && drawingBytes[i + 7] === 0x0A) {
            for (let j = i + 16; j + 8 <= drawingBytes.length; j++) {
              if (drawingBytes[j] === 0x49 && drawingBytes[j + 1] === 0x45 && drawingBytes[j + 2] === 0x4E && drawingBytes[j + 3] === 0x44 &&
                  drawingBytes[j + 4] === 0xAE && drawingBytes[j + 5] === 0x42 && drawingBytes[j + 6] === 0x60 && drawingBytes[j + 7] === 0x82) {
                const len = (j + 8) - i;
                if (len > 4096) candidates.push({ bytes: drawingBytes.subarray(i, j + 8), ext: 'png' });
                i = j + 7;
                break;
              }
            }
          }
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => b.bytes.length - a.bytes.length);
        const best = candidates[0];
        return await shrinkAvatarDataUrl(bytesToDataUrl(best.bytes, best.ext), 256);
      }
    } catch (err) {
      console.warn('BIFF8 portrait extraction skipped:', err);
    }
    return null;
  }

  function parseBiffWorksheetCells(wbBytes, bofOffset, sst) {
    const dv = new DataView(wbBytes.buffer, wbBytes.byteOffset, wbBytes.byteLength);
    const cells = new Map();
    const rowCols = [];
    let maxRow = -1;
    let maxCol = -1;
    let bofDepth = 0;
    let pendingFormula = null;

    const putVal = (row, col, rawVal) => {
      const text = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();
      if (!text) return;
      const colName = indexToColLetters(col);
      const ref = `${colName}${row + 1}`;
      cells.set(ref, { v: text, t: typeof rawVal === 'number' ? 'n' : 's', row, col });
      if (!rowCols[row]) rowCols[row] = [];
      rowCols[row][col] = text;
      if (row > maxRow) maxRow = row;
      if (col > maxCol) maxCol = col;
    };

    let pos = bofOffset;
    while (pos + 4 <= wbBytes.length) {
      const recType = dv.getUint16(pos, true);
      const recLen = dv.getUint16(pos + 2, true);
      const bodyStart = pos + 4;
      const bodyEnd = Math.min(wbBytes.length, bodyStart + recLen);

      if (recType === 0x0809) {
        bofDepth++;
      } else if (recType === 0x000A) {
        bofDepth--;
        if (bofDepth <= 0) break;
      } else if (bofDepth === 1) {
        if (recType === 0x00FD && recLen >= 10) {
          // LABELSST
          const row = dv.getUint16(bodyStart, true);
          const col = dv.getUint16(bodyStart + 2, true);
          const sstIdx = dv.getUint32(bodyStart + 6, true);
          putVal(row, col, sst[sstIdx] ?? '');
          pendingFormula = null;
        } else if (recType === 0x0204 && recLen >= 9) {
          // LABEL
          const row = dv.getUint16(bodyStart, true);
          const col = dv.getUint16(bodyStart + 2, true);
          putVal(row, col, decodeBiffShortStr(wbBytes, bodyStart + 6, 2));
          pendingFormula = null;
        } else if (recType === 0x0203 && recLen >= 14) {
          // NUMBER
          const row = dv.getUint16(bodyStart, true);
          const col = dv.getUint16(bodyStart + 2, true);
          const v = dv.getFloat64(bodyStart + 6, true);
          putVal(row, col, Number.isInteger(v) ? v : Math.round(v * 1e6) / 1e6);
          pendingFormula = null;
        } else if (recType === 0x027E && recLen >= 10) {
          // RK
          const row = dv.getUint16(bodyStart, true);
          const col = dv.getUint16(bodyStart + 2, true);
          putVal(row, col, decodeBiffRk(dv.getUint32(bodyStart + 6, true)));
          pendingFormula = null;
        } else if (recType === 0x00BD && recLen >= 10) {
          // MULRK
          const row = dv.getUint16(bodyStart, true);
          const colFirst = dv.getUint16(bodyStart + 2, true);
          let curCol = colFirst;
          for (let off = bodyStart + 4; off + 6 <= bodyEnd - 2; off += 6) {
            putVal(row, curCol++, decodeBiffRk(dv.getUint32(off + 2, true)));
          }
          pendingFormula = null;
        } else if (recType === 0x0205 && recLen >= 8) {
          // BOOLERR
          const row = dv.getUint16(bodyStart, true);
          const col = dv.getUint16(bodyStart + 2, true);
          if (wbBytes[bodyStart + 7] === 0) {
            putVal(row, col, wbBytes[bodyStart + 6] ? 'TRUE' : 'FALSE');
          }
          pendingFormula = null;
        } else if (recType === 0x0006 && recLen >= 14) {
          // FORMULA
          const row = dv.getUint16(bodyStart, true);
          const col = dv.getUint16(bodyStart + 2, true);
          const flagWord = dv.getUint16(bodyStart + 12, true);
          if (flagWord !== 0xFFFF) {
            const v = dv.getFloat64(bodyStart + 6, true);
            putVal(row, col, Number.isInteger(v) ? v : Math.round(v * 1e6) / 1e6);
            pendingFormula = null;
          } else {
            const fKind = wbBytes[bodyStart + 6];
            if (fKind === 0x00) {
              pendingFormula = { row, col };
            } else if (fKind === 0x01) {
              putVal(row, col, wbBytes[bodyStart + 8] ? 'TRUE' : 'FALSE');
              pendingFormula = null;
            } else {
              pendingFormula = null;
            }
          }
        } else if (recType === 0x0207 && pendingFormula && recLen >= 3) {
          // STRING (cached result of previous formula)
          putVal(pendingFormula.row, pendingFormula.col, decodeBiffShortStr(wbBytes, bodyStart, 2));
          pendingFormula = null;
        } else if (recType !== 0x04BC && recType !== 0x0221) {
          pendingFormula = null;
        }
      }

      pos = bodyStart + recLen;
    }

    const matrix = [];
    for (let r = 0; r <= maxRow; r++) {
      const src = rowCols[r];
      if (!src) continue;
      const arr = [];
      for (let c = 0; c <= maxCol; c++) arr.push(src[c] || '');
      if (arr.some((x) => x.length > 0)) matrix.push(arr);
    }
    return { cells, matrix };
  }

  async function parseBiffXlsWorkbook(file, buf) {
    const wbBytes = readOle2WorkbookStream(buf);
    const dv = new DataView(wbBytes.buffer, wbBytes.byteOffset, wbBytes.byteLength);

    const sstChunks = [];
    const drawingChunks = [];
    const boundSheets = [];
    let pos = 0;
    let inGlobals = false;
    let lastMainRec = 0;

    while (pos + 4 <= wbBytes.length) {
      const recType = dv.getUint16(pos, true);
      const recLen = dv.getUint16(pos + 2, true);
      const bodyStart = pos + 4;
      const bodyEnd = Math.min(wbBytes.length, bodyStart + recLen);

      if (recType === 0x0809 && !inGlobals) {
        inGlobals = true;
      } else if (recType === 0x000A && inGlobals) {
        break;
      } else if (inGlobals) {
        if (recType === 0x00FC) {
          sstChunks.push(wbBytes.subarray(bodyStart, bodyEnd));
          lastMainRec = 0x00FC;
        } else if (recType === 0x00EB) {
          drawingChunks.push(wbBytes.subarray(bodyStart, bodyEnd));
          lastMainRec = 0x00EB;
        } else if (recType === 0x003C) {
          if (lastMainRec === 0x00FC) sstChunks.push(wbBytes.subarray(bodyStart, bodyEnd));
          else if (lastMainRec === 0x00EB) drawingChunks.push(wbBytes.subarray(bodyStart, bodyEnd));
        } else {
          lastMainRec = recType;
          if (recType === 0x0085 && recLen >= 8) {
            const bofOff = dv.getUint32(bodyStart, true);
            const dt = wbBytes[bodyStart + 5];
            const shName = decodeBiffShortStr(wbBytes, bodyStart + 6, 1);
            if (dt === 0) boundSheets.push({ name: shName, bofOffset: bofOff });
          }
        }
      }

      pos = bodyStart + recLen;
    }

    const sst = decodeBiffSst(sstChunks);
    let totalDrawLen = 0;
    drawingChunks.forEach((c) => { totalDrawLen += c.length; });
    const drawingBytes = new Uint8Array(totalDrawLen);
    let dPtr = 0;
    drawingChunks.forEach((c) => { drawingBytes.set(c, dPtr); dPtr += c.length; });

    const starSheet = boundSheets.find((s) => s.name.includes('人物卡')) || boundSheets[0];
    if (starSheet) {
      const parsed = parseBiffWorksheetCells(wbBytes, starSheet.bofOffset, sst);
      if (isStarCardSheet(parsed.cells)) {
        const avatarData = await extractBiffPortrait(drawingBytes);
        const entry = await parseStarCharacterCard(null, null, null, parsed.cells, file.name, avatarData);
        return [entry];
      }
    }

    const allRowObjects = [];
    for (const bs of boundSheets) {
      const { matrix } = parseBiffWorksheetCells(wbBytes, bs.bofOffset, sst);
      if (matrix.length >= 2) {
        const headers = matrix[0];
        for (let i = 1; i < matrix.length; i++) {
          const obj = {};
          for (let h = 0; h < headers.length; h++) {
            const key = (headers[h] || '').trim();
            if (key) obj[key] = (matrix[i][h] || '').trim();
          }
          allRowObjects.push(obj);
        }
      }
    }

    const entries = [];
    allRowObjects.forEach((row, idx) => {
      const item = rowToRosterEntry(row, idx);
      if (item) entries.push(item);
    });
    return entries;
  }

  async function importFileToRoster(file) {
    const lower = (file.name || '').toLowerCase();
    if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
      return await parseCsvFile(file);
    }
    const buf = await file.arrayBuffer();
    const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    const isOle2 = head.length === 4 && head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0;
    if (isOle2 || lower.endsWith('.xls')) {
      return await parseBiffXlsWorkbook(file, buf);
    }
    if (lower.endsWith('.xlsm') || lower.endsWith('.xlsx')) {
      return await parseExcelWorkbook(file);
    }
    throw new Error('请上传 .xlsm、.xlsx、.xls 或 .csv 格式的 Excel 文件');
  }

  async function importFilesToRoster(fileList) {
    const all = [];
    for (const file of fileList) {
      const items = await importFileToRoster(file);
      all.push(...items);
    }
    return all;
  }

  // ======================== 批量导入模板生成器 (.xlsx) ========================
  function xmlEsc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function indexToColLetters(idx) {
    let s = '';
    let n = idx + 1;
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function buildStoredZip(files) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const f of files) {
      const nameBytes = encoder.encode(f.name);
      const dataBytes = encoder.encode(f.content);
      const crc = crc32(dataBytes);

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lh.set(nameBytes, 30);
      localParts.push(lh, dataBytes);

      const cd = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      centralParts.push(cd);
      offset += lh.length + dataBytes.length;
    }

    const cdSize = centralParts.reduce((sum, p) => sum + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    return new Blob([...localParts, ...centralParts, eocd], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  function downloadExcelTemplate() {
    const headers = [
      '名称', '阵营', '种族定位',
      '生理耐受', '物理强度', '战场机动', '精神意志',
      '教育', '智商', '个人魅力', '源石适应性',
      '血量', '技力', '行动点', '物理攻击', '术式攻击', '护甲', '法抗',
      '闪避', '招架反击', '幸运', '源石含量', '攻击范围', '攻击类型',
      '源石技艺名', '前提词条', '效果词条', '强化词条',
      '战技1', '战技2', '战技3', '战技4', '战技5', '备注'
    ];
    const sampleRows = [
      [
        '能天使', '干员', '萨科塔 · 狙击',
        58, 62, 78, 65, 62, 68, 76, 45,
        29, 9, 3, 9, 4, 2, 4, 48, 25, 72, 8, 10, '远程',
        '律法微光', '扣动守护铳扳机并默念祝词', '子弹附带微弱致盲闪光，命中附加1回合压制', '同时锁定近距至多2名目标倾泻火力',
        '过载连射(2AP)：对近/中距目标倾泻火力并施加压制3回合', '战术点射(2AP)：配合瞄准无视一半护甲', '', '', '',
        '萨科塔特性：守护铳攻击力+3'
      ],
      [
        '萨卡兹百夫长', '敌人', '精英战士 · 大剑',
        72, 78, 62, 60, 50, 56, 42, 50,
        38, 10, 3, 8, 5, 3, 3, 35, 68, 45, 52, 2, '近战',
        '沸血斩击', '双手紧握大剑激发体内源石结晶', '剑刃燃起暗红源石烈焰，攻击附加流血(2回合)', '斩击范围扩大至前方贴身2格扇形',
        '横扫千军(2AP)：对贴身至多2名干员同时造成2段伤害', '破甲重劈(2AP)：蓄力造成真实伤害', '', '', '',
        '中期感染者，无杖激发源石技艺'
      ]
    ];

    const allRows = [headers, ...sampleRows];
    const rowsXml = allRows.map((row, rIdx) => {
      const rNum = rIdx + 1;
      const cells = row.map((val, cIdx) => {
        const ref = `${indexToColLetters(cIdx)}${rNum}`;
        if (typeof val === 'number') return `<c r="${ref}"><v>${val}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(val)}</t></is></c>`;
      }).join('');
      return `<row r="${rNum}">${cells}</row>`;
    }).join('');

    const files = [
      {
        name: '[Content_Types].xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
      },
      {
        name: '_rels/.rels',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
      },
      {
        name: 'xl/workbook.xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="PRTS批量导入表" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowsXml}</sheetData>
</worksheet>`
      }
    ];

    const blob = buildStoredZip(files);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'PRTS干员与敌人批量导入模板.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  global.PRTSExcel = {
    importFileToRoster,
    importFilesToRoster,
    downloadExcelTemplate
  };
})(window);
