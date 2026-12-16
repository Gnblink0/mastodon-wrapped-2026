// 本机存档：拉到的嘟文和 AI 结果存在浏览器的 IndexedDB 里，刷新后不必重新拉取。
// 只在这台设备、这个浏览器里；「清空本机数据」会把它删掉。

const DB = 'timeline-rewind', STORE = 'kv', KEY = 'archive';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

// 读写失败（隐私模式、存储被禁用等）时不影响主流程，只是不保存
export async function loadArchive() {
  try { return await run('readonly', s => s.get(KEY)) || null; } catch { return null; }
}
export async function saveArchive(archive) {
  try { await run('readwrite', s => s.put(archive, KEY)); return true; } catch { return false; }
}
export async function clearArchive() {
  try { await run('readwrite', s => s.delete(KEY)); } catch {}
}
