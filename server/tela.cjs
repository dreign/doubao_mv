// tela.cjs — tela 引擎适配层（serve HTTP 模式）
//
// tela 是本机二进制，没有云端、没有 key。`tela serve` 在回环地址上开一个 OpenAI 兼容服务
// （默认 127.0.0.1:8765），所以这里走 HTTP，不再每镜 spawn 一个 `tela render` 进程：
// 常驻能省掉每镜 38~67s 的权重加载，而且 POST /free 能在 473ms 内把显存还回来。
//
// 关键约束（都是实测踩出来的）：
//   1. 边长必须 32 倍数，帧数必须落在 17k+5 网格（73/124/209…），否则 tela 直接拒。
//   2. 视频是异步的：POST /v1/videos 返回 202 + id，GET /v1/videos/{id} 轮询 status/progress，
//      到 completed 再 GET /v1/videos/{id}/content 拉 mp4 字节流。
//   3. 参考素材走 JSON 的 "refs":[...] 数组，不是 CLI 的 --ref 一个个传。
//   4. 单卡串行队列：并发提交不撞显存，但会排队（/health 里有队列数）。
//   5. tela 与 ComfyUI 抢同一张卡：tela 768 档峰值约 13.6GB，ComfyUI 不释放就会 OOM
//      （实测 ComfyUI 占 15.1/15.9GiB 时 tela 只剩 0.5GiB，preflight 直接失败）。

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const { randomBytes, createHash } = require('node:crypto');

const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const TELA_BIN = process.env.TELA_BIN || path.join(LOCALAPPDATA, 'tela', 'bin', 'tela.exe');
const TELA_ROOT = path.dirname(path.dirname(TELA_BIN));
const TELA_MODELS = process.env.TELA_MODELS || 'F:\\tela\\models';
const COMFY_MODELS = process.env.COMFYUI_MODELS || 'D:\\ai\\models';
const SPILL = process.env.TELA_SPILL || 'F:\\tela\\spill';
const FFMPEG_DIR = process.env.FFMPEG_DIR || 'D:\\ai\\ffmpeg\\bin';
const BASE = (process.env.TELA_BASE_URL || 'http://127.0.0.1:8765').replace(/\/+$/, '');
const HOSTPORT = BASE.replace(/^https?:\/\//, '');
const COMFY = (process.env.COMFY_URL || 'http://127.0.0.1:8188').replace(/\/+$/, '');
const SELF = (process.env.MV_SELF_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');

// 引擎档位：serve 的 checkpoint / LoRA / 采样器 / 步数是启动时固定的，请求改不了，
// 所以「跑哪一档」只能靠这里决定。
// ⚠ 口型这件事分两条通路，别搞混（2026-12 实测）：
//   · fl2va（首帧→视频）：没有「音频→画面」的条件层。body.audio=forced 只决定**音轨**是不是原曲，
//     嘴形仍按提示词自己开合，所以「嘴不动/不同步」——这就是原来 pika6 档的现象。
//   · ref2va（参考图 + 参考音频）：音频 ref 进模型条件，口型跟着原曲走。tela 自带 default preset 就是这一对。
// 但 ref2va 在这台 16G 卡 + 主机内存紧张时要走 nvme 流式，
// 本机实测：736×1280 / 73 帧 / 6 步 **600s 硬超时都跑不完**（进度长期停在 34%），
// 而 ComfyUI 的 bot+Pika6（AudioDrive 节点）同镜 107–219s、音轨包络相关 r=1.000。
// 所以默认留 fl2va（出得快、能当画质对照），ref2va 单独一档，要有空闲显存时自选。
const PROFILES = {
  pika6: {
    checkpoint: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
    lora: 'pika_h3_flex_fl2va_v1_bf16.safetensors:1.0',
    sampler: 'lcm',
    knots: '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0',
    steps: 6,
    note: 'pika flex 6 步 · fl2va（快，画质对照；音轨 forced 但**不驱动口型**）',
  },
  // 口型通路：ref2va 基础 + ref2va 版 Pika LoRA（基础与 LoRA 必须同 arch，混用不生效）
  pika6ref: {
    checkpoint: 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
    lora: 'pika_h3_flex_ref2va_v1_bf16.safetensors:1.0',
    sampler: 'lcm',
    knots: '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0',
    steps: 6,
    note: 'pika flex 6 步 · ref2va（音频 ref 驱动口型；本机很慢，短镜/空闲时用）',
  },
  turbo4: {
    checkpoint: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
    lora: 'minimax_h3_fl2v_lightx2v_turbo_4step_v0.1_comfy.safetensors:1.0:branch',
    sampler: 'lcm',
    knots: '',
    steps: 4,
    note: 'lightx2v 4 步 turbo（快，细节弱；fl2va 通路同样不驱动口型）',
  },
};
const PROFILE_NAME = (process.env.TELA_PROFILE || 'pika6').toLowerCase() in PROFILES
  ? (process.env.TELA_PROFILE || 'pika6').toLowerCase() : 'pika6';
const PROFILE = PROFILES[PROFILE_NAME];

// 本机实测：480p/12gb 峰值 2.8GB，768p/12gb 峰值 13.6GB
const DEFAULTS = {
  checkpoint: PROFILE.checkpoint,
  lora: PROFILE.lora,
  sampler: PROFILE.sampler,
  knots: PROFILE.knots,
  steps: PROFILE.steps,
  profile: PROFILE_NAME,
  vram: '12gb',
  ram: '24gb',
  needMb: { hi: 13600, lo: 3000 },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * tela 的 refs 只收 data URI（base64 内联）字符串。
 * 实测（workspace/tela_probe.mjs 逐个试过）：http URL、绝对路径、相对路径全部被拒，
 * 同一个错误文案 "local file paths are not allowed over HTTP for 'refs'"；
 * 传对象 {url:...} 也不行（"refs entries must be strings"）。只有 data:image/png;base64,… 通过。
 */
function dataUri(file) {
  const ext = (path.extname(file) || '.png').toLowerCase();
  const mimeTable = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.ogg': 'audio/ogg',
  };
  const mime = mimeTable[ext] || 'image/png';
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}

const FFMPEG = path.join(FFMPEG_DIR, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');

/**
 * 切出本镜的原曲音频段（mp3）。tela 的「音频参考」是一个 ref，不是 body.audio：
 * body.audio 只接受 forced/generate/none（它是「音频轨策略」开关），真正的音频素材走 refs。
 * 有了这 1 条独立音频 ref + audio=forced，输出音轨就是这一段原曲的逐字复制，口型按它走
 * （实测 8 秒片段：输出音轨与源片段逐样本差 0.19%，aac 重编码误差范围内）。
 */
function cutAudioSegment(src, startSec, seconds, cacheDir) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const tag = createHash('sha1').update(`${src}|${startSec}|${seconds}`).digest('hex').slice(0, 10);
  const out = path.join(cacheDir, `seg_${tag}.mp3`);
  if (fs.existsSync(out) && fs.statSync(out).size > 1024) return out;
  const r = spawnSync(FFMPEG, [
    '-y', '-v', 'error',
    '-ss', String(Math.max(0, startSec)),
    '-t', String(Math.max(0.5, seconds)),
    '-i', src,
    '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    out,
  ], { timeout: 60000, windowsHide: true });
  if (r.status !== 0 || !fs.existsSync(out)) {
    throw new Error(`切音频段失败（${src} @${startSec}s +${seconds}s）：${(r.stderr || '').toString().slice(0, 200)}`);
  }
  return out;
}

/** 段是否几乎无声（纯伴奏间隙/静音段），这种情况下 forced 会被 tela 拒绝，改用 generate */
function meanVolumeDb(file) {
  const r = spawnSync(FFMPEG, ['-v', 'info', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], {
    timeout: 60000, windowsHide: true,
  });
  const m = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec((r.stderr || '').toString());
  return m ? Number(m[1]) : null;
}

function telaEnv() {
  const PATH = [path.join(TELA_ROOT, 'bin'), FFMPEG_DIR, process.env.PATH || ''].join(';');
  return {
    ...process.env,
    PATH,
    TELA_MODELS,
    COMFYUI_MODELS: COMFY_MODELS,
    TELA_OUTPUT_DIR: path.join(TELA_ROOT, 'output'),
  };
}

/** 宽高必须是 32 的倍数，tela 会直接拒绝非对齐尺寸 */
function align32(n, fallback = 864) {
  const v = Math.round(Number(n) || 0);
  if (!v || v < 64) return fallback;
  return Math.max(64, Math.round(v / 32) * 32);
}

/** H3 的 latent 网格是 17k+5，帧数必须落在 5,22,39,56,…,124,141 上 */
function snapFrames(n) {
  const v = Math.round(Number(n) || 0);
  if (!v || v < 5) return 124;
  const k = Math.max(0, Math.round((v - 5) / 17));
  return 5 + 17 * k;
}

function framesToSeconds(frames, fps = 24) {
  return +(frames / fps).toFixed(2);
}

/** 带超时的 JSON 请求。注意：/v1/videos/{id}/content 是字节流，不走这里。 */
async function json(pathname, o = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), o.timeout || 15000);
  try {
    const res = await fetch(BASE + pathname, {
      method: o.method || 'GET',
      signal: ctl.signal,
      headers: o.body ? { 'Content-Type': 'application/json' } : undefined,
      body: o.body ? JSON.stringify(o.body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`tela ${pathname} HTTP ${res.status}: ${text.slice(0, 200)}`);
    try { return text ? JSON.parse(text) : {}; } catch { return { raw: text }; }
  } finally {
    clearTimeout(t);
  }
}

function version() {
  if (!fs.existsSync(TELA_BIN)) return { ok: false, error: `找不到 ${TELA_BIN}` };
  const r = spawnSync(TELA_BIN, ['--version'], { encoding: 'utf8', env: telaEnv(), timeout: 10000 });
  const line = (r.stdout || '').trim().split(/\r?\n/)[0] || '';
  const m = line.match(/tela\s+(\d+\.\d+\.\d+)\s+\(abi v(\d+)\)/i);
  return { ok: !!m, version: m ? m[1] : line, abi: m ? Number(m[2]) : null };
}

/** 立刻问一次 /health，不通就返回 null（不抛） */
async function healthOnce() {
  try { return await json('/health', { timeout: 4000 }); } catch { return null; }
}

let servePromise = null;

/** serve 的 stdout/stderr 落文件，起不来时能直接看原因（detached 进程的报错不会回到本进程） */
function logFd() {
  const dir = process.env.TELA_LOG_DIR || path.join(TELA_ROOT, 'logs');
  try {
    fs.mkdirSync(dir, { recursive: true });
    return fs.openSync(path.join(dir, 'serve.log'), 'a');
  } catch {
    return fs.openSync(path.join(os.tmpdir(), 'tela_serve.log'), 'a');
  }
}

/** 确保 serve 在跑：不通就拉起一个常驻进程（detached，不占本进程生命周期）。 */
function ensureServe(onStage = () => {}) {
  if (servePromise) return servePromise;
  servePromise = (async () => {
    const h = await healthOnce();
    if (h) return h;
    if (!fs.existsSync(TELA_BIN)) throw new Error(`找不到 ${TELA_BIN}`);
    onStage({ stage: '启动 tela serve', progress: 0.05 });
    const args = [
      'serve',
      '--checkpoint', DEFAULTS.checkpoint,
      '--quant', 'dit=int8',
      '--quant', 'vae-video-dec=int8',
      '--lora', DEFAULTS.lora,
      '--sampler', DEFAULTS.sampler,
      ...(DEFAULTS.knots ? ['--knots', DEFAULTS.knots] : []),
      '--vram-budget', DEFAULTS.vram,
      '--ram-budget', DEFAULTS.ram,
      '--spill-dir', SPILL,
      '--listen', HOSTPORT,
    ];
    const child = spawn(TELA_BIN, args, { env: telaEnv(), detached: true, windowsHide: true,
      stdio: ['ignore', logFd(), logFd()] });
    child.unref();
    // 首载要几十秒，最多等 120s
    for (let i = 0; i < 80; i++) {
      await sleep(1500);
      const h2 = await healthOnce();
      if (h2) return h2;
    }
    throw new Error(`tela serve 没起来（${HOSTPORT}）。手动起一次看报错：tela serve --checkpoint … --listen ${HOSTPORT}`);
  })().catch((e) => { servePromise = null; throw e; });
  return servePromise;
}

function vramNow() {
  const smi = spawnSync('nvidia-smi', ['--query-gpu=memory.used,memory.total', '--format=csv,noheader'], {
    encoding: 'utf8', timeout: 8000,
  });
  if (smi.status !== 0 || !smi.stdout) return null;
  const [usedMb, totalMb] = smi.stdout.trim().split(',').map((s) => parseInt(s, 10));
  if (!Number.isFinite(usedMb) || !Number.isFinite(totalMb)) return null;
  return { usedMb, totalMb, freeMb: totalMb - usedMb };
}

/** 让 ComfyUI 交还显存（unload_models + free_memory）。ComfyUI 不在就当已释放。 */
async function freeComfy() {
  try {
    await fetch(`${COMFY}/free`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
    });
    return true;
  } catch {
    return false;
  }
}

/** 让 tela 自己回收显存（POST /free，实测 473ms 恢复）。 */
async function freeTela() {
  try { await json('/free', { method: 'POST', timeout: 30000 }); return true; } catch { return false; }
}

/**
 * 跑一镜前把显存腾出来。
 * 顺序：够 → 直接跑；不够 → 先让 ComfyUI 卸载 → 还不相等 → tela /free → 最多等 30s。
 * 这里的顺序不能反：tela /free 会把已加载的权重吐掉，之后每镜都要重新加载（38~67s）。
 */
async function ensureVram(needMb, onStage = () => {}) {
  let v = vramNow();
  if (!v || v.freeMb >= needMb) return v;
  onStage({ stage: `显存不足，让 ComfyUI 卸载（剩 ${(v.freeMb / 1024).toFixed(1)}G）`, progress: 0.08 });
  await freeComfy();
  for (let i = 0; i < 12; i++) {
    await sleep(1000);
    v = vramNow();
    if (v && v.freeMb >= needMb) return v;
  }
  onStage({ stage: '还在不够，回收 tela 侧显存', progress: 0.1 });
  await freeTela();
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    v = vramNow();
    if (v && v.freeMb >= needMb) return v;
  }
  const free = v ? (v.freeMb / 1024).toFixed(1) : '未知';
  throw new Error(`显存不足：只剩 ${free}GB，tela 这一档需要约 ${(needMb / 1024).toFixed(1)}GB。关掉 ComfyUI 或降到 480p 档再跑。`);
}

/** 引擎状态：/health 优先，tela 没起时退回本机版本 + nvidia-smi。 */
function status() {
  const v = version();
  const vram = vramNow();
  const st = { ok: v.ok, bin: TELA_BIN, version: v.version || null, abi: v.abi ?? null, base: BASE,
    models: TELA_MODELS, comfyModels: COMFY_MODELS, spill: SPILL, vram, serve: null };
  return st;
}

async function statusAsync() {
  const st = status();
  st.profile = DEFAULTS.profile;
  st.profileNote = PROFILE.note;
  st.steps = DEFAULTS.steps;
  st.lora = DEFAULTS.lora;
  const h = await healthOnce();
  if (h) st.serve = {
    up: true, version: h.version || null, gpu: h.gpu || null, vram: h.vram || null,
    // 右侧面板要能看出「有一镜在跑 / 后面排了几镜」：tela /health 的字段名是 jobs_*
    busy: h.jobs_in_progress ?? null, queue: h.jobs_queued ?? null,
  };
  else st.serve = { up: false };
  return st;
}

function runStore(baseDir) {
  fs.mkdirSync(baseDir, { recursive: true });
  const file = (id) => path.join(baseDir, `${id}.json`);
  return {
    create(init) {
      const id = `tela_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
      const state = { id, status: 'running', stage: '排队', progress: 0, logs: [], ...init };
      fs.writeFileSync(file(id), JSON.stringify(state, null, 1), 'utf8');
      return state;
    },
    read(id) {
      const f = file(String(id).replace(/[^\w.-]/g, ''));
      if (!fs.existsSync(f)) return null;
      try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
    },
    update(id, patch) {
      const f = file(String(id).replace(/[^\w.-]/g, ''));
      let s = {};
      if (fs.existsSync(f)) { try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { s = {}; } }
      Object.assign(s, patch);
      if (patch.log) { s.logs = [...(s.logs || []), patch.log].slice(-200); delete s.patchLog; }
      fs.writeFileSync(f, JSON.stringify(s, null, 1), 'utf8');
      return s;
    },
  };
}

/**
 * 跑一镜（serve 模式）。
 * opts: { prompt, image, image2, width, height, frames, fps, seed, outDir, name, audio }
 * hooks: { onStage({stage, progress}), onProgress(p0to1) }
 * 返回 { file, jobId, width, height, frames, seconds, elapsed }
 */
async function renderShot(opts = {}, hooks = {}) {
  const onStage = hooks.onStage || (() => {});
  const prompt = String(opts.prompt || '').trim();
  if (!prompt) throw new Error('prompt 为空');

  // serve 已经 ready 时，权重已经在卡上/在它自己的 vram-budget 里，这一镜只多一次推理的增量，
  // 不能再按「整机峰值 13.6GB」去要求物理显存——那会把常驻的 serve 误判成显存不足，
  // 白等 20 秒还顺手调一次 /free 把权重吐掉（实测 480 档就这么卡了 21s 才开跑）。
  const pre = await healthOnce();
  const warm = !!pre && pre.ready !== false;
  await ensureServe(onStage);
  const width = align32(opts.width, 864);
  const height = align32(opts.height, 480);
  const frames = snapFrames(opts.frames);
  const needMb = warm ? 1500 : (height >= 1000 ? DEFAULTS.needMb.hi : DEFAULTS.needMb.lo);
  const vram = await ensureVram(needMb, onStage);
  onStage({ stage: `显存就绪（剩 ${(vram.freeMb / 1024).toFixed(1)}G），提交任务`, progress: 0.12 });

  const refs = [];
  for (const f of [opts.image, opts.image2]) {
    if (!f) continue;
    if (!fs.existsSync(f)) throw new Error(`参考图不存在：${f}`);
    refs.push(dataUri(f));
  }

  // 原曲口型：把本镜对应的音频段作为一条独立音频 ref 传进去，body.audio 设 forced →
  // 输出音轨＝这段原曲的逐字复制，嘴型按它走。若不传音频，就退回模型自己出声/静音。
  let audioRef = null;
  if (opts.audioPath) {
    if (!fs.existsSync(opts.audioPath)) throw new Error(`音频文件不存在：${opts.audioPath}`);
    const sec = Number(opts.audioSeconds) || framesToSeconds(frames, opts.fps || 24);
    onStage({ stage: '切出本镜音频段', progress: 0.1 });
    const mp3 = cutAudioSegment(
      opts.audioPath, Number(opts.audioStart) || 0, sec,
      path.join(path.dirname(opts.outDir || TELA_ROOT), 'audio'),
    );
    const db = meanVolumeDb(mp3);
    if (db !== null && db < -50) {
      onStage({ stage: `本镜音频几乎无声（${db.toFixed(1)}dB），交给模型自己出声`, progress: 0.11 });
    } else {
      refs.push(dataUri(mp3));
      audioRef = mp3;
    }
  }

  const body = {
    prompt,
    size: `${width}x${height}`,
    frames,
    seed: Number(opts.seed ?? 42),
    // forced 只能配「恰好 1 条独立音频 ref」；没有音频 ref 就不能 forced（tela 会直接拒）
    audio: audioRef ? 'forced' : (opts.audio === 'forced' ? 'none' : (opts.audio || 'none')),
    ...(refs.length ? { refs } : {}),
  };

  const started = Date.now();
  let sub;
  try {
    sub = await json('/v1/videos', { method: 'POST', body, timeout: 30000 });
  } catch (e) {
    throw new Error(`提交失败：${e.message}`);
  }
  const jobId = sub.id || sub.job_id;
  if (!jobId) throw new Error(`tela 没返回任务 id：${JSON.stringify(sub).slice(0, 200)}`);

  // 轮询：2s 一次足够细；总超时 600s；progress 连续 120s 不动判卡死
  const HARD_MS = 600 * 1000;
  const STALL_MS = 120 * 1000;
  let lastP = -1;
  let lastChange = Date.now();
  let lastStage = '';

  while (true) {
    await sleep(2000);
    if (Date.now() - started > HARD_MS) throw new Error(`超过 ${HARD_MS / 1000}s 还没出片（job ${jobId}）`);
    let s;
    try {
      s = await json(`/v1/videos/${encodeURIComponent(jobId)}`, { timeout: 15000 });
    } catch (e) {
      // 单次查询失败不立刻判死，连续失败靠上面的硬超时兜底
      continue;
    }
    const stt = String(s.status || '');
    const p = Number(s.progress ?? 0);
    if (stt === 'failed' || stt === 'error' || stt === 'cancelled') {
      throw new Error(`tela 任务失败：${(s.error || stt).toString().slice(0, 300)}`);
    }
    if (p !== lastP) { lastP = p; lastChange = Date.now(); }
    if (Date.now() - lastChange > STALL_MS) {
      throw new Error(`进度停在 ${p}% 超过 ${STALL_MS / 1000}s，判卡死（job ${jobId}）`);
    }
    const stage = stt === 'queued' ? '排队中' : `生成中 ${p}%`;
    if (stage !== lastStage) { lastStage = stage; onStage({ stage, progress: 0.15 + (p / 100) * 0.8 }); }
    if (hooks.onProgress) hooks.onProgress(p / 100);
    if (stt === 'completed' || p >= 100) break;
  }

  onStage({ stage: '拉取成片', progress: 0.97 });
  const outDir = opts.outDir || path.join(TELA_ROOT, 'output');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
  const baseName = (opts.name || `mv_${stamp}_${frames}f`).replace(/[^\w.-]+/g, '_');
  const outFile = path.join(outDir, `${baseName}.mp4`);

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 120 * 1000);
  try {
    const res = await fetch(`${BASE}/v1/videos/${encodeURIComponent(jobId)}/content`, { signal: ctl.signal });
    if (!res.ok) throw new Error(`拉取成片 HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024) throw new Error(`成片只有 ${buf.length} 字节，疑似空文件`);
    fs.writeFileSync(outFile, buf);
  } finally {
    clearTimeout(timer);
  }

  return {
    file: outFile, jobId, width, height, frames,
    seconds: framesToSeconds(frames, opts.fps || 24),
    elapsed: +((Date.now() - started) / 1000).toFixed(1),
    vramFreeMb: vram.freeMb,
    audioRef,
  };
}

module.exports = {
  status, statusAsync, version, renderShot, align32, snapFrames, framesToSeconds, dataUri, cutAudioSegment, meanVolumeDb,
  PROFILES, PROFILE_NAME,
  runStore, ensureServe, ensureVram, freeComfy, freeTela, healthOnce, DEFAULTS, TELA_BIN, BASE,
};
