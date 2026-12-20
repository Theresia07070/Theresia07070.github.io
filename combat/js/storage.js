/**
 * PRTS 多文件夹地图库存储引擎 (IndexedDB + JSON 导出/导入)
 * 支持：多文件夹、地图增删改、保存/另存为、大容量底图与头像
 */
(function (global) {
  'use strict';

  const DB_NAME = 'PRTS_Tactical_V2_DB';
  const STORE_NAME = 'battle_state';
  const WORKSPACE_KEY = 'prts_workspace_v3';
  const LEGACY_KEY = 'current_scene';

  function openDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('IndexedDB open timeout'));
        }
      }, 1600);

      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onblocked = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error('IndexedDB blocked'));
          }
        };
        req.onsuccess = () => {
          if (settled) {
            try { req.result.close(); } catch (_) {}
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(req.result);
        };
        req.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(req.error || new Error('IndexedDB error'));
          }
        };
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      }
    });
  }

  async function idbGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (ok, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { db.close(); } catch (_) {}
        if (ok) resolve(val);
        else reject(val);
      };
      const timer = setTimeout(() => done(false, new Error('IndexedDB read timeout')), 2400);
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        tx.onabort = () => done(false, tx.error || new Error('IndexedDB read aborted'));
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => done(true, req.result || null);
        req.onerror = () => done(false, req.error || new Error('IndexedDB read error'));
      } catch (err) {
        done(false, err);
      }
    });
  }

  async function idbPut(key, val) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (ok, err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { db.close(); } catch (_) {}
        if (ok) resolve(true);
        else reject(err);
      };
      const timer = setTimeout(() => done(false, new Error('IndexedDB write timeout')), 2400);
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(val, key);
        tx.oncomplete = () => done(true);
        tx.onerror = () => done(false, tx.error || new Error('IndexedDB write error'));
        tx.onabort = () => done(false, tx.error || new Error('IndexedDB write aborted'));
      } catch (err) {
        done(false, err);
      }
    });
  }

  let _saveQueue = Promise.resolve();
  function saveWorkspace(workspace) {
    const snapshot = deepClone(workspace);
    const task = _saveQueue.then(async () => {
      try {
        await idbPut(WORKSPACE_KEY, snapshot);
        return true;
      } catch (err) {
        try {
          localStorage.setItem(WORKSPACE_KEY, JSON.stringify(snapshot));
          return true;
        } catch (_) {
          console.warn('PRTSStorage saveWorkspace failed:', err);
          return false;
        }
      }
    });
    _saveQueue = task.catch(() => false);
    return task;
  }

  async function loadWorkspace() {
    try {
      const ws = await idbGet(WORKSPACE_KEY);
      if (ws && Array.isArray(ws.folders) && Array.isArray(ws.maps)) {
        if (!Array.isArray(ws.roster) || ws.roster.length === 0) {
          ws.roster = global.PRTSRules.createDefaultRoster();
          await saveWorkspace(ws);
        }
        return ws;
      }
      // 尝试迁移旧版单场景数据
      const legacy = await idbGet(LEGACY_KEY);
      if (legacy && Array.isArray(legacy.units)) {
        const wsNew = global.PRTSRules.createDefaultWorkspace();
        legacy.enemyRangeMode = 'focus';
        wsNew.maps.unshift({
          id: global.PRTSRules.createId('map'),
          folderId: wsNew.folders[0].id,
          name: '历史自动保存战局',
          updatedAt: Date.now(),
          state: legacy
        });
        await saveWorkspace(wsNew);
        return wsNew;
      }
      return null;
    } catch (err) {
      try {
        const raw = localStorage.getItem(WORKSPACE_KEY);
        if (!raw) return null;
        const ws = JSON.parse(raw);
        if (ws && Array.isArray(ws.folders) && Array.isArray(ws.maps)) {
          if (!Array.isArray(ws.roster) || ws.roster.length === 0) {
            ws.roster = global.PRTSRules.createDefaultRoster();
          }
          return ws;
        }
        return null;
      } catch (_) {
        console.warn('PRTSStorage loadWorkspace failed:', err);
        return null;
      }
    }
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function exportMapToFile(mapName, state) {
    const payload = {
      app: 'PRTS_TACTICAL_V2',
      mapName: mapName || 'PRTS战局',
      exportedAt: new Date().toISOString(),
      state
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (mapName || 'PRTS战局').replace(/[\\/:*?"<>|]/g, '_');
    const stamp = new Date().toISOString().slice(0, 10);
    a.download = `${safeName}-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function readImageAsDataURL(file, maxEdge) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (!maxEdge) {
          resolve(reader.result);
          return;
        }
        const img = new Image();
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > maxEdge || h > maxEdge) {
            const ratio = Math.min(maxEdge / w, maxEdge / h);
            w = Math.round(w * ratio);
            h = Math.round(h * ratio);
          }
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          resolve(c.toDataURL('image/webp', 0.88));
        };
        img.onerror = () => resolve(reader.result);
        img.src = reader.result;
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  global.PRTSStorage = {
    saveWorkspace,
    loadWorkspace,
    deepClone,
    exportMapToFile,
    readImageAsDataURL
  };
})(window);
