/**
 * 歌曲 × 分镜 出片索引（song index）
 *
 * 目的：同一首歌（哪怕重新导入、换了文件名）只要内容一样，就算同一首。
 * 用它记住「这首歌的第 N 镜已经出过片」，重新拆镜/重开画布时直接把那几镜标成绿色已完成、可预览，
 * 不必再白跑一遍 GPU；界面上留一个「断开关联」按钮，需要重新出片时把这份记录清掉。
 *
 * 指纹取文件内容的 md5 前 12 位：实测同一首歌的多个副本（audio_1796…xxx.mp3 与 audio_1796…yyy.mp3）
 * 字节完全一致，md5 相同，天然归成同一首。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/** 文件内容指纹（按 size+mtime 缓存，避免每次请求都读一遍 9MB 的 mp3） */
function fingerprint(file, cache) {
  const st = fs.statSync(file);
  const tag = `${st.size}|${st.mtimeMs}`;
  const hit = cache.get(file);
  if (hit && hit.tag === tag) return hit.key;
  const h = crypto.createHash('md5');
  h.update(fs.readFileSync(file));
  const key = h.digest('hex').slice(0, 12).toUpperCase();
  cache.set(file, { tag, key });
  return key;
}

function createSongIndex(storeFile) {
  const cache = new Map();
  let data = null;
  let stamp = -1;

  const load = () => {
    let mtime = -1;
    try { mtime = fs.statSync(storeFile).mtimeMs; } catch { mtime = -1; }
    if (data && mtime === stamp) return data;
    try {
      data = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
    } catch {
      if (!data || mtime === -1) data = { version: 1, songs: {} };
    }
    if (!data.songs) data.songs = {};
    stamp = mtime;
    return data;
  };

  const persist = () => {
    const tmp = `${storeFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, storeFile);
    try { stamp = fs.statSync(storeFile).mtimeMs; } catch { stamp = -1; }
  };

  /** 歌曲文件 → 指纹；文件不在就抛错 */
  const keyOf = (file) => fingerprint(file, cache);

  /** 读某首歌已有的出片记录：{ songKey, songs: { 镜号: {url,name,sceneId,actionId,at} } } */
  const get = (file) => {
    const songKey = keyOf(file);
    const d = load();
    const rec = d.songs[songKey] || {};
    return {
      songKey,
      songName: rec.name || path.basename(file),
      updatedAt: rec.updatedAt || 0,
      shots: rec.shots || {},
    };
  };

  /** 写入/更新若干镜的出片记录（同一镜重跑会覆盖成最新那条） */
  const put = (file, shots) => {
    const songKey = keyOf(file);
    const d = load();
    const rec = d.songs[songKey] || { name: path.basename(file), shots: {} };
    if (!rec.shots) rec.shots = {};
    let changed = 0;
    for (const s of Array.isArray(shots) ? shots : []) {
      const n = Number(s && s.n);
      if (!Number.isFinite(n) || n <= 0 || !s.url) continue;
      rec.shots[String(n)] = {
        url: String(s.url),
        name: String(s.name || ''),
        start: String(s.start || ''),
        end: String(s.end || ''),
        sceneId: s.sceneId || '',
        actionId: s.actionId || '',
        at: Date.now(),
      };
      changed += 1;
    }
    rec.name = path.basename(file);
    rec.updatedAt = Date.now();
    d.songs[songKey] = rec;
    persist();
    return { songKey, count: Object.keys(rec.shots).length, changed };
  };

  /** 断开某首歌的全部关联（不动 outputs 里已生成的视频文件） */
  const clear = (file) => {
    const songKey = keyOf(file);
    const d = load();
    const n = d.songs[songKey] ? Object.keys(d.songs[songKey].shots || {}).length : 0;
    delete d.songs[songKey];
    persist();
    return { songKey, removed: n };
  };

  const list = () => {
    const d = load();
    return Object.entries(d.songs).map(([k, v]) => ({
      songKey: k, name: v.name || '', updatedAt: v.updatedAt || 0,
      count: Object.keys(v.shots || {}).length,
    })).sort((a, b) => b.updatedAt - a.updatedAt);
  };

  return { keyOf, get, put, clear, list };
}

module.exports = { createSongIndex };
