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

/** ffprobe 从来不是必需的：系统 PATH 里没有时，优先用「ffmpeg 同目录的 ffprobe」，
 *  再退到机器上其它装过的副本（remotion 的 compositor 带一份）。都没有就走 ffmpeg 兜底解析。 */
const FFPROBE_CANDIDATES = [
  'D:\\AAA\\browser\\node_modules\\@remotion\\compositor-win32-x64-msvc\\ffprobe.exe',
  'C:\\ffmpeg\\bin\\ffprobe.exe',
];

let _fp = null;
function ffprobeBin() {
  if (_fp !== null) return _fp;
  const env = process.env.FFPROBE_BIN;
  if (env && fs.existsSync(env)) return (_fp = env);
  // ffmpeg 同目录一般配着 ffprobe
  try {
    const beside = path.join(path.dirname(ffmpegBin()), 'ffprobe.exe');
    if (fs.existsSync(beside)) return (_fp = beside);
  } catch { /* ignore */ }
  for (const c of FFPROBE_CANDIDATES) if (fs.existsSync(c)) return (_fp = c);
  // 最后才试 PATH 里的（找不到会在下面 probeMedia 里被兜底吞掉）
  try {
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore', timeout: 15000 });
    return (_fp = 'ffprobe');
  } catch { /* 没有 */ }
  return (_fp = '');
}

function hms(t) {
  const m = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec((t || '').trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

/** 用 ffmpeg -i 的 stderr 兜底解析（没有 ffprobe 时用）。
 *  ffmpeg 这条命令本来就会以 1 退出，所以不能靠 exitCode 判断成败。 */
function probeWithFfmpeg(file) {
  let err = '';
  try {
    execFileSync(ffmpegBin(), ['-hide_banner', '-i', file], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: 60000 });
  } catch (e) {
    err = String((e && e.stderr) || '');
  }
  if (!err) throw new Error('ffmpeg 没读到媒体信息');
  const dur = /Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)/.exec(err);
  const vid = /Stream #\S+.*?: Video: (\w+)[^\n]*?(\d{2,5})x(\d{2,5})/.exec(err);
  const fps = /,\s*([\d.]+)\s*fps/.exec(err);
  const aud = /Stream #\S+.*?: Audio: (\w+)/.exec(err);
  let size = 0;
  try { size = fs.statSync(file).size; } catch { /* ignore */ }
  return {
    duration: dur ? hms(dur[1]) : 0,
    size,
    video: vid ? { codec: vid[1], width: Number(vid[2]), height: Number(vid[3]), fps: fps ? `${fps[1]}/1` : null } : null,
    audio: aud ? { codec: aud[1] } : null,
  };
}

/** 媒体探测统一入口：先 ffprobe（json），失败或没有就 ffmpeg 兜底。
 *  返回的字段跟 /api/probe 一一对应，调用方不用关心走的是哪条。 */
function probeMedia(file) {
  const fp = ffprobeBin();
  if (fp) {
    try {
      const out = execFileSync(fp, [
        '-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate',
        '-of', 'json', file,
      ], { encoding: 'utf8', timeout: 60000 });
      const j = JSON.parse(out || '{}');
      const v = (j.streams || []).find((s) => s.codec_type === 'video') || {};
      const a = (j.streams || []).find((s) => s.codec_type === 'audio') || {};
      return {
        duration: Number(j.format && j.format.duration) || 0,
        size: Number(j.format && j.format.size) || 0,
        video: v.codec_name ? { codec: v.codec_name, width: v.width, height: v.height, fps: v.r_frame_rate } : null,
        audio: a.codec_name ? { codec: a.codec_name } : null,
      };
    } catch { /* 掉到 ffmpeg 兜底 */ }
  }
  return probeWithFfmpeg(file);
}

module.exports = { pythonBin, ffmpegBin, ffprobeBin, probeMedia, probeWithFfmpeg, imageioFfmpeg };

