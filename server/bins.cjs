// bins.cjs — 解释器 / 外部二进制的解析。
// 为什么需要：8788 这个服务是从某个终端启动的，PATH 跟着那个终端走。
// 换一个 shell、或者启动时 PATH 里没有 python/ffmpeg，合成链就会静默退回 ffmpeg 朴素 overlay
// （或者直接 spawnSync ENOENT 报错），而日志里只看得到「python 链失败」。
// 这里把「能用 numpy+PIL 的 python」和「真的存在的 ffmpeg」显式找出来，结果缓存，不做重复探测。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PY_CANDIDATES = [
  'C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python311\\python.exe',
  'C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python314\\python.exe',
  'python',
  'python3',
  'py',
];

const FF_CANDIDATES = [
  'D:\\github\\localminidrama\\backend-node\\tools\\ffmpeg\\ffmpeg.exe',
  'C:\\ffmpeg\\bin\\ffmpeg.exe',
  'ffmpeg',
];

/** imageio_ffmpeg 会在 site-packages 里塞一份自带的 ffmpeg，没有系统 PATH 时它就够用 */
function imageioFfmpeg() {
  const roots = [
    'C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python311\\Lib\\site-packages\\imageio_ffmpeg\\binaries',
    'C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python314\\Lib\\site-packages\\imageio_ffmpeg\\binaries',
  ];
  for (const dir of roots) {
    try {
      if (!fs.existsSync(dir)) continue;
      const f = fs.readdirSync(dir).find((n) => /^ffmpeg.*\.exe$/i.test(n));
      if (f) return path.join(dir, f);
    } catch { /* 找不到就继续 */ }
  }
  return null;
}

let _py = null;
function pythonBin() {
  if (_py) return _py;
  const env = process.env.PYTHON_BIN;
  if (env && fs.existsSync(env)) return (_py = env);
  for (const c of PY_CANDIDATES) {
    try {
      execFileSync(c, ['-c', 'import numpy, PIL'], { stdio: 'ignore', timeout: 30000 });
      return (_py = c);
    } catch { /* 下一个 */ }
  }
  return (_py = env || 'python');
}

let _ff = null;
function ffmpegBin() {
  if (_ff) return _ff;
  const env = process.env.FFMPEG_BIN;
  if (env && fs.existsSync(env)) return (_ff = env);
  for (const c of FF_CANDIDATES) {
    if (c.includes(path.sep) && !fs.existsSync(c)) continue;
    return (_ff = c);
  }
  return (_ff = imageioFfmpeg() || 'ffmpeg');
}

module.exports = { pythonBin, ffmpegBin, imageioFfmpeg };
