// server.js — MV 无限画布本地后端（Node.js 内置模块，零依赖 Web 层）
// 负责：静态托管、素材上传、任务调度、进度查询、视频流（支持 Range）
// AI 生成与 ffmpeg 由 server/pipeline_bridge.py 调用已验证的 auto_mv.py 完成。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const wfLib = require_('./workflow_lib.cjs');

// ── 工作流种子 ──────────────────────────────────────────────────────────────
// server/workflows_seed/*.json 就是这几张画布用到的标准 ComfyUI 工作流（UI 格式，可直接在
// ComfyUI 里打开改）。换机或重装后 workflows 目录可能空，启动时补一份；只补缺，
// 不覆盖你已经在 ComfyUI 里改过的同名文件（要覆盖走 POST /api/workflows/seed {force:true}）。
const SEED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'workflows_seed');
function seedWorkflows(force = false) {
  const target = (wfLib.workflowDirs && wfLib.workflowDirs()[0]) || '';
  const seeded = [];
  const skipped = [];
  if (!SEED_DIR || !target || !fs.existsSync(SEED_DIR) || !fs.existsSync(target)) return { target, seeded, skipped };
  for (const f of fs.readdirSync(SEED_DIR).filter((x) => x.toLowerCase().endsWith('.json'))) {
    const dst = path.join(target, f);
    if (!force && fs.existsSync(dst)) { skipped.push(f); continue; }
    try { fs.copyFileSync(path.join(SEED_DIR, f), dst); seeded.push(f); } catch { skipped.push(f); }
  }
  return { target, seeded, skipped };
}

const presets = require_('./presets.cjs');
const { stitch } = require_('./stitch.cjs');
const { compositeStage, cutoutOnGray } = require_('./stage_composite.cjs');
const { relightComposite } = require_('./relight.cjs');
const { generateBackdrop } = require_('./backdrop.cjs');
const { probeMedia } = require_('./bins.cjs');
const { createSongIndex } = require_('./songindex.cjs');
const tela = require_('./tela.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const WORKSPACE = path.join(ROOT, 'workspace');
const ASSETS = path.join(WORKSPACE, 'assets');
const JOBS = path.join(WORKSPACE, 'jobs');
const OUTPUTS = path.join(WORKSPACE, 'outputs');
const WORKFLOW_RUNS = path.join(WORKSPACE, 'workflow_runs');
const BRIDGE = path.join(__dirname, 'pipeline_bridge.py');
const PORT = 8788;
const PY = process.env.PYTHON_BIN || 'python';

for (const d of [WORKSPACE, ASSETS, JOBS, OUTPUTS, WORKFLOW_RUNS]) fs.mkdirSync(d, { recursive: true });

const wfRuns = wfLib.createRunStore(WORKFLOW_RUNS);
const TELA_RUNS = path.join(WORKSPACE, 'tela_runs');
const telaStore = tela.runStore(TELA_RUNS);
/** 同曲出片索引：按音频内容指纹记住「哪首歌的第几镜已经出过片」 */
const songIdx = createSongIndex(path.join(WORKSPACE, 'song_shots.json'));
let wfScanCache = { at: 0, data: null };

/** 扫描 ComfyUI 工作流目录，补上节点数与可绑定槽位；结果缓存 30s */
async function listWorkflowOptions(force = false) {
  if (!force && wfScanCache.data && Date.now() - wfScanCache.at < 30000) return wfScanCache.data;
  const list = wfLib.listWorkflows();
  let oi = null;
  try { oi = await wfLib.objectInfo(); } catch { /* ComfyUI 未启动时只返回文件信息 */ }
  const items = list.map((w) => {
    const base = {
      id: w.id, name: w.name, file: w.file, dir: w.dir,
      mtime: w.mtime, size: w.size, nodes: 0, classes: [], missing: [],
      slots: { image: [], audio: [], prompt: [], seed: [], width: [], height: [], frames: [] },
      readable: true, error: '',
    };
    try {
      const ui = JSON.parse(fs.readFileSync(w.file, 'utf8'));
      base.nodes = (ui.nodes || []).length;
      if (oi) {
        const det = wfLib.detectSlots(ui, oi);
        base.slots = det.slots;
        base.missing = det.missing;
      }
    } catch (e) { base.readable = false; base.error = 'JSON 解析失败'; }
    return base;
  });
  wfScanCache = { at: Date.now(), data: { dirs: wfLib.workflowDirs(), workflows: items, comfy: !!oi } };
  return wfScanCache.data;
}


const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.ass': 'text/plain; charset=utf-8', '.lrc': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};

function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
const ok = (res, data) => send(res, 200, data);
const fail = (res, msg, code = 500) => send(res, code, { error: String(msg) });

function readBody(req, max = 80 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(new Error('请求体过大')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (e) { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}

const safeName = (name) => String(name).replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_').slice(-120);

function readState(jobDir) {
  // 优先读最近写入的阶段状态文件，反映当前所处阶段
  const candidates = ['compose_state.json', 'state.json', 'keyframes_state.json'];
  const file = candidates.map((n) => path.join(jobDir, n)).find((f) => fs.existsSync(f));
  if (!file) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const result = raw.result || {};
    // 桥接脚本写入的是工作区相对路径（如 outputs/xxx_MV.mp4），
    // 前端 <video>/<a download> 需要走 /media 静态路由，否则会请求到 index.html。
    if (typeof result.output === 'string' && result.output && !/^https?:\/\//i.test(result.output)) {
      const rel = result.output.replace(/\\/g, '/').replace(/^\/+/, '');
      result.output = rel.startsWith('media/') ? '/' + rel
        : rel.startsWith('outputs/') ? '/media/' + rel
        : '/media/jobs/' + encodeURIComponent(path.basename(jobDir)) + '/' + rel;
    }
    return {
      id: path.basename(jobDir), status: raw.status || 'pending', stage: raw.stage || '',
      progress: raw.progress || 0, logs: raw.logs || [], result,
      error: raw.error || '',
    };
  } catch { return null; }
}

function serveFile(res, file, rangeHeader) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  const stat = fs.statSync(file);
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (rangeHeader) {
    const m = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : Math.max(0, stat.size - parseInt(m[2] || '0', 10));
      const end = m[2] && m[1] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
      if (start < stat.size && end >= start) {
        res.writeHead(206, {
          ...headers,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': end - start + 1,
        });
        fs.createReadStream(file, { start, end }).pipe(res);
        return true;
      }
    }
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  fs.createReadStream(file).pipe(res);
  return true;
}

function spawnBridge(config, stateFile) {
  const cfgPath = path.join(WORKSPACE, `cfg_${Date.now()}_${randomBytes(3).toString('hex')}.json`);
  fs.writeFileSync(cfgPath, JSON.stringify({ ...config, stateFile }, null, 2));
  if (stateFile && !fs.existsSync(stateFile)) {
    fs.writeFileSync(stateFile, JSON.stringify({ status: 'pending', stage: '排队中', progress: 0, logs: [] }));
  }
  const child = spawn(PY, [BRIDGE, cfgPath], { cwd: ROOT, detached: true, stdio: 'ignore' });
  child.on('error', (e) => console.error('[bridge]', e));
  child.unref();
}

async function api(req, res, url) {
  const p = url.pathname;

  if (p === '/api/uploads' && req.method === 'GET') {
    // 列出已上传素材，供「工作流」节点直接挑选参考图/音频
    const files = fs.readdirSync(ASSETS).map((f) => ({
      name: f, path: path.join(ASSETS, f), url: `/media/assets/${encodeURIComponent(f)}`,
      kind: f.startsWith('image_') ? 'image' : f.startsWith('audio_') ? 'audio' : 'other',
      mtime: fs.statSync(path.join(ASSETS, f)).mtimeMs,
    })).sort((a, b) => b.mtime - a.mtime).slice(0, 80);
    return ok(res, { files });
  }

  // 可用工作流列表：自动扫描 ComfyUI workflows 目录
  if (p === '/api/workflows' && req.method === 'GET') {
    try {
      const data = await listWorkflowOptions(url.searchParams.get('refresh') === '1');
      return ok(res, data);
    } catch (e) { return fail(res, e.message); }
  }

  // 把手里的标准工作流（server/workflows_seed）铺到 ComfyUI 的 workflows 目录：
  // 默认只补缺，body.force=true 时才覆盖同名文件（用于把线上改坏的版本拉回基准）
  if (p === '/api/workflows/seed' && req.method === 'POST') {
    try {
      const body = await readBody(req).catch(() => ({}));
      const r = seedWorkflows(!!(body && body.force));
      wfScanCache = { at: 0, data: null }; // 作废扫描缓存（别把对象置 null，下游会读 .data）
      return ok(res, r);
    } catch (e) { return fail(res, e.message); }
  }

  // 运行指定工作流（后台执行，立即返回 runId）
  if (p === '/api/stage/composite' && req.method === 'POST') {
    const b = await readBody(req);
    try {
      const r = await compositeStage({
        person: b.person, bg: b.bg,
        width: Number(b.width) || 1280, height: Number(b.height) || 720,
        fgScale: b.fgScale,
        relight: b.relight,
        xoff: b.xoff,
        keepProps: b.keepProps,
        outputsDir: OUTPUTS,
      });
      return ok(res, r);
    } catch (e) { return fail(res, e.message); }
  }

  // 舞台画布「舞台光重打光」：把抠图合成图再过一遍 Qwen 改图，让光向与场景对上
  if (p === '/api/stage/relight' && req.method === 'POST') {
    const b = await readBody(req);
    try {
      const r = await relightComposite({
        image: b.image, prompt: b.prompt,
        width: Number(b.width) || 720, height: Number(b.height) || 1280,
        seed: Number(b.seed) || 1,
        megapixels: Number(b.megapixels) || 1.0,
        sigmas: b.sigmas,
        outputsDir: OUTPUTS,
      });
      return ok(res, r);
    } catch (e) { return fail(res, e.message); }
  }

  // 舞台画布「巨物仙境」：先按组件描述生一张空背景图（Qwen2.1-Turbo），再把人物合成进去
  if (p === '/api/stage/backdrop' && req.method === 'POST') {
    const b = await readBody(req);
    try {
      const r = await generateBackdrop({
        prompt: b.prompt, negative: b.negative,
        width: Number(b.width) || 768, height: Number(b.height) || 1344,
        seed: Number(b.seed) || 1,
        megapixels: Number(b.megapixels) || 2.07,
        sigmas: b.sigmas,
        prefix: typeof b.prefix === 'string' && b.prefix ? b.prefix : 'bg',
        outputsDir: OUTPUTS,
      });
      return ok(res, r);
    } catch (e) { return fail(res, e.message); }
  }

  // 口播画布「随机换背景」：只抠人物、贴纯灰底（去掉原图背景，场景交给提示词）
  if (p === '/api/stage/cutout' && req.method === 'POST') {
    const b = await readBody(req);
    try {
      const r = await cutoutOnGray({
        person: b.person,
        width: Number(b.width) || 608, height: Number(b.height) || 1056,
        outputsDir: OUTPUTS,
      });
      return ok(res, r);
    } catch (e) { return fail(res, e.message); }
  }

  if (p === '/api/workflows/run' && req.method === 'POST') {
    const b = await readBody(req);
    try {
      const { workflows } = await listWorkflowOptions();
      // 默认链 bot+Pika6 的 VRGDG_AudioDrive 必须有音频喂进去；这一镜没音频就落到同权重的
      // 无音频快链，否则 AudioCrop 会裁出 0 长度音频、H3 报 cannot reshape tensor of 0 elements
      let wfId = b.workflowId;
      if (!b.audio && /^Minimax\+H3\+bot\+Pika6$/i.test(String(wfId))) {
        wfId = 'video_pika_h3_fl2va_pika6';
        console.log(`[wf] ${b.workflowId} 需要音频，本镜无音频 → 回落 ${wfId}`);
      }
      const runId = wfLib.startRun({
        workflows, runStore: wfRuns, outputsDir: OUTPUTS,
        workflowId: wfId,
        image: b.image || null, image2: b.image2 || null, audio: b.audio || null, video: b.video || null,
        prompt: b.prompt || '', seed: Number(b.seed),
        width: Number(b.width) || 0, height: Number(b.height) || 0, frames: Number(b.frames) || 0,
        patch: b.patch || null, outputName: b.outputName || '',
        image2Twice: !!b.image2Twice, refImageSize: b.refImageSize || null,
        audioStart: Number(b.audioStart) || 0, audioSeconds: Number(b.audioSeconds) || 0,
      });
      return ok(res, { runId });
    } catch (e) { return fail(res, e.message); }
  }

  if (p.startsWith('/api/workflows/run/') && req.method === 'GET') {
    const id = decodeURIComponent(p.slice('/api/workflows/run/'.length));
    const state = wfRuns.read(id);
    return state ? ok(res, state) : fail(res, '运行记录不存在', 404);
  }

  // 单个工作流的节点参数清单（可视化参数表单）
  if (p.startsWith('/api/workflows/') && p.endsWith('/nodes') && req.method === 'GET') {
    const id = decodeURIComponent(p.slice('/api/workflows/'.length, p.length - '/nodes'.length));
    try {
      const { workflows } = await listWorkflowOptions();
      const w = workflows.find((x) => x.id === id);
      if (!w) return fail(res, '工作流不存在', 404);
      const ui = JSON.parse(fs.readFileSync(w.file, 'utf8'));
      const oi = await wfLib.objectInfo();
      const nodes = wfLib.describeNodes(ui, oi);
      const total = nodes.reduce((a, n) => a + n.params.length, 0);
      return ok(res, { id, name: w.name, nodes, total });
    } catch (e) {
      return fail(res, `读取节点参数失败：${e.message || e}（ComfyUI 需在线才能读取节点定义）`);
    }
  }

  if (p.startsWith('/api/workflows/') && req.method === 'GET') {
    // 读取单个工作流的详情（含 UI 原始 JSON，便于前端展示节点清单）
    const id = decodeURIComponent(p.slice('/api/workflows/'.length));
    if (id && id !== 'run') {
      const { workflows } = await listWorkflowOptions();
      const w = workflows.find((x) => x.id === id);
      if (!w) return fail(res, '工作流不存在', 404);
      return ok(res, w);
    }
  }

  // ── tela 引擎（本机 serve，OpenAI 兼容；替代 ComfyUI 出片）──
  if (p === '/api/tela/status' && req.method === 'GET') {
    try { return ok(res, await tela.statusAsync()); } catch (e) { return fail(res, e.message); }
  }

  // 确保 serve 在跑（常驻，首载几十秒）。前端进画布时点一次即可。
  if (p === '/api/tela/ensure' && req.method === 'POST') {
    try {
      const h = await tela.ensureServe();
      return ok(res, { up: true, health: h, status: await tela.statusAsync() });
    } catch (e) { return fail(res, e.message); }
  }

  // 让 ComfyUI 交还显存：tela 与 ComfyUI 不能同时占卡
  if (p === '/api/tela/free-comfy' && req.method === 'POST') {
    try {
      const freed = await tela.freeComfy();
      return ok(res, { freed, ...(await tela.statusAsync()) });
    } catch (e) { return fail(res, `ComfyUI 未运行或无法释放：${e.message}`); }
  }

  // 让 tela 自己回收显存（POST /free）。注意回收后下一镜要重新加载权重。
  if (p === '/api/tela/free' && req.method === 'POST') {
    try {
      const freed = await tela.freeTela();
      return ok(res, { freed, ...(await tela.statusAsync()) });
    } catch (e) { return fail(res, e.message); }
  }

  // 跑一镜（后台执行，立即返回 runId；前端轮询 /api/tela/run/:id）
  if (p === '/api/tela/render' && req.method === 'POST') {
    const b = await readBody(req);
    const width = tela.align32(b.width, 864);
    const height = tela.align32(b.height, 480);
    const frames = tela.snapFrames(b.frames);
    const name = safeName(b.name || `tela_${Date.now()}`);
    const run = telaStore.create({
      engine: 'tela', stage: '准备', progress: 0.02,
      spec: { width, height, frames, mode: b.mode || 'auto', seed: b.seed ?? 42 },
    });
    const jobDir = b.jobDir ? path.join(JOBS, safeName(b.jobDir)) : null;
    if (jobDir) fs.mkdirSync(path.join(jobDir, 'shots'), { recursive: true });
    tela.renderShot({
      prompt: b.prompt, image: b.image, image2: b.image2,
      width, height, frames, fps: Number(b.fps) || 24,
      seed: b.seed, audio: b.audio || 'none',
      // 原曲口型：本镜音频段（path + 起点 + 时长）→ refs 里多一条音频 ref，audio 自动 forced
      audioPath: b.audioPath || null,
      audioStart: Number(b.audioStart) || 0,
      audioSeconds: Number(b.audioSeconds) || 0,
      outDir: OUTPUTS, name,
    }, {
      onStage: ({ stage, progress }) => telaStore.update(run.id, {
        stage, progress: Number(progress) || 0.1, log: stage,
      }),
    }).then((r) => {
      if (jobDir) {
        try { fs.copyFileSync(r.file, path.join(jobDir, 'shots', `${name}.mp4`)); } catch { /* 落份失败不影响主结果 */ }
      }
      telaStore.update(run.id, {
        status: 'done', stage: '完成', progress: 1,
        result: {
          file: r.file, url: `/media/outputs/${encodeURIComponent(path.basename(r.file))}`,
          frames: r.frames, seconds: r.seconds, width: r.width, height: r.height,
          elapsed: r.elapsed, jobId: r.jobId,
          // audioRef＝这一镜真的把原曲片段喂进去了（forced 口型）；空＝模型自己出声
          audioRef: r.audioRef || null,
        },
      });
    }).catch((e) => telaStore.update(run.id, { status: 'error', stage: '失败', error: String(e.message || e) }));
    return ok(res, { runId: run.id, width, height, frames });
  }

  if (p.startsWith('/api/tela/run/') && req.method === 'GET') {
    const id = decodeURIComponent(p.slice('/api/tela/run/'.length));
    const st = telaStore.read(id);
    return st ? ok(res, st) : fail(res, '运行记录不存在', 404);
  }

  if (p === '/api/presets' && req.method === 'GET') {
    const list = [
      presets.storyboardFlow({ workspace: WORKSPACE }),
      presets.botMvCanvas({ workspace: WORKSPACE }),
      presets.botMvAuto({ workspace: WORKSPACE }),
      presets.botDuo({ workspace: WORKSPACE }),
      presets.botPika6({ workspace: WORKSPACE }),
      presets.motionTransfer({ workspace: WORKSPACE }),
      presets.storyPikaBot({ workspace: WORKSPACE }),
      presets.sceneActCanvas({ workspace: WORKSPACE }),
      presets.voiceoverCanvas({ workspace: WORKSPACE }),
      presets.stageCanvas({ workspace: WORKSPACE }),
      presets.storyBot({ workspace: WORKSPACE }),
    ];
    return ok(res, { presets: list.map((one) => ({ id: one.id, name: one.name, note: one.note, missing: one.missing })) });
  }

  // 画布预设：返回带真实素材路径的节点/连线，前端 applyPreset 即可
  if (p.startsWith('/api/presets/') && req.method === 'GET') {
    const id = decodeURIComponent(p.slice('/api/presets/'.length));
    if (id === 'storyboard') return ok(res, presets.storyboardFlow({ workspace: WORKSPACE }));
    if (id === 'bot-mv') return ok(res, presets.botMvCanvas({ workspace: WORKSPACE }));
    if (id === 'bot-mv-auto') return ok(res, presets.botMvAuto({ workspace: WORKSPACE }));
    if (id === 'bot-duo') return ok(res, presets.botDuo({ workspace: WORKSPACE }));
    if (id === 'bot-pika6') return ok(res, presets.botPika6({ workspace: WORKSPACE }));
    if (id === 'motion-transfer') return ok(res, presets.motionTransfer({ workspace: WORKSPACE }));
    if (id === 'story-pika') return ok(res, presets.storyPikaBot({ workspace: WORKSPACE }));
    if (id === 'scene-act') return ok(res, presets.sceneActCanvas({ workspace: WORKSPACE }));
    if (id === 'voiceover-canvas') return ok(res, presets.voiceoverCanvas({ workspace: WORKSPACE }));
    if (id === 'stage-canvas') return ok(res, presets.stageCanvas({ workspace: WORKSPACE }));
    // 旧入口兼容：原「故事 pi 画布」已改造为舞台画布
    if (id === 'story-pi') return ok(res, presets.stageCanvas({ workspace: WORKSPACE }));
    if (id === 'story-bot') return ok(res, presets.storyBot({ workspace: WORKSPACE }));
    return fail(res, '预设不存在', 404);
  }

  // 拼接成片：多段镜头 concat + 铺原曲起点 + 可选片名/淡入淡出（同步执行，几秒到几十秒）
  if (p === '/api/stitch' && req.method === 'POST') {
    const b = await readBody(req);
    try {
      const out = stitch({
        clips: b.clips, audio: b.audio, start: b.start, fade: b.fade, title: b.title,
        outputName: b.outputName, workspace: WORKSPACE, outputsDir: OUTPUTS,
      });
      return ok(res, out);
    } catch (e) {
      const msg = e.stderr ? String(e.stderr).slice(-1200) : e.message;
      return fail(res, `拼接失败：${msg}`);
    }
  }

  // 媒体探测：导演台按 MP3 真实时长拆分镜（绝对路径或 /media/ 均可）
  if (p === '/api/probe' && req.method === 'GET') {
    const raw = url.searchParams.get('path') || '';
    const file = raw.startsWith('/media/')
      ? path.join(WORKSPACE, decodeURIComponent(raw.slice('/media/'.length)))
      : raw;
    if (!file || !fs.existsSync(file)) return fail(res, `文件不存在：${raw}`, 404);
    try {
      // ffprobe 在 PATH 里经常没有（这机器就没有），bins.cjs 会先找 ffprobe，
      // 找不到就用 ffmpeg -i 的 stderr 解析，字段口径一致
      const j = probeMedia(file);
      return ok(res, {
        file, name: path.basename(file),
        duration: j.duration || 0,
        size: j.size || 0,
        video: j.video,
        audio: j.audio,
      });
    } catch (e) {
      return fail(res, `探测失败：${String(e.stderr || e.message).slice(-400)}`);
    }
  }

  // 同曲出片索引：GET 读（?song=音频路径）、POST 写（{audio, shots:[{n,url,name,sceneId,actionId}]）、
  // DELETE 断开（?song=音频路径）。指纹按文件内容算，同一首歌的副本/改名文件算作同一首。
  if (p === '/api/song-shots') {
    const raw = url.searchParams.get('song') || '';
    const file = raw.startsWith('/media/')
      ? path.join(WORKSPACE, decodeURIComponent(raw.slice('/media/'.length)))
      : raw;
    if (req.method === 'POST') {
      const b = await readBody(req);
      const audio = String(b.audio || '');
      if (!audio || !fs.existsSync(audio)) return fail(res, `音频不存在：${audio}`, 404);
      try {
        const r = songIdx.put(audio, b.shots || []);
        return ok(res, { ...r, songKey: r.songKey, saved: true });
      } catch (e) { return fail(res, `写索引失败：${e.message}`); }
    }
    if (!file || !fs.existsSync(file)) return fail(res, `音频不存在：${raw || '(空)'}`, 404);
    if (req.method === 'DELETE') {
      try { return ok(res, songIdx.clear(file)); } catch (e) { return fail(res, `断开失败：${e.message}`); }
    }
    try { return ok(res, songIdx.get(file)); } catch (e) { return fail(res, `读索引失败：${e.message}`); }
  }

  if (p === '/api/health' && req.method === 'GET') {    let comfy = false;
    try {
      const r = await fetch('http://127.0.0.1:8188/system_stats', { signal: AbortSignal.timeout(2500) });
      comfy = r.ok;
    } catch {}
    let ffmpeg = false;
    try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 4000 }); ffmpeg = true; } catch {}
    return ok(res, { comfy, ffmpeg, outputDir: OUTPUTS, workspace: WORKSPACE });
  }

  if (p === '/api/upload' && req.method === 'POST') {
    const b = await readBody(req);
    const kind = ['image', 'audio', 'lyrics', 'video'].includes(b.kind) ? b.kind : 'asset';
    const name = safeName(b.name || 'upload');
    const file = path.join(ASSETS, `${kind}_${Date.now()}_${name}`);
    fs.writeFileSync(file, Buffer.from(b.data || '', 'base64'));
    return ok(res, { name, path: file, url: `/media/assets/${path.basename(file)}` });
  }

  if (p === '/api/save-text' && req.method === 'POST') {
    const b = await readBody(req);
    const isLrc = /\[\d{1,3}:\d{2}/.test(b.text || '');
    const name = `lyrics_pasted_${Date.now()}${isLrc ? '.lrc' : '.txt'}`;
    const file = path.join(ASSETS, name);
    fs.writeFileSync(file, b.text || '', 'utf8');
    return ok(res, { name, path: file, url: `/media/assets/${name}` });
  }

  // 校验已持久化素材的文件是否仍在磁盘上，前端据此清除失效记录
  if (p === '/api/assets/verify' && req.method === 'POST') {
    const b = await readBody(req);
    const result = {};
    for (const kind of ['image', 'audio', 'lyrics']) {
      const a = b.assets?.[kind];
      result[kind] = !!(a && typeof a.path === 'string' && fs.existsSync(a.path) && fs.statSync(a.path).isFile());
    }
    return ok(res, result);
  }

  if (p === '/api/analyze' && req.method === 'POST') {
    const b = await readBody(req);
    const cfg = {
      command: 'analyze', audio: b.audio, lyrics: b.lyrics, image: b.image,
      duration: b.duration, maxShots: b.maxShots, shotSeconds: b.shotSeconds,
      scene: b.scene || '', useLyrics: b.useLyrics !== false,
      seed: Number(b.seed) || 0,
    };
    try {
      const cfgPath = path.join(WORKSPACE, `analyze_${Date.now()}.json`);
      fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
      const out = execFileSync(PY, [BRIDGE, cfgPath], {
        cwd: ROOT, encoding: 'utf8', maxBuffer: 40 * 1024 * 1024, timeout: 15 * 60 * 1000,
      });
      const line = out.split('\n').find((x) => x.startsWith('RESULT '));
      if (!line) throw new Error(out.slice(-800) || '分析无输出');
      return ok(res, JSON.parse(line.slice(7)));
    } catch (e) { return fail(res, e.stderr?.toString().slice(-1500) || e.message); }
  }

  if (p === '/api/generate' && req.method === 'POST') {
    const b = await readBody(req);
    // 复用首帧图任务的 jobId，以便读取 keyframes_meta.json 走 i2v
    let jobId = b.jobId;
    let jobDir;
    if (jobId && fs.existsSync(path.join(JOBS, jobId))) {
      jobDir = path.join(JOBS, jobId);
    } else {
      jobId = `job_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}_${randomBytes(2).toString('hex')}`;
      jobDir = path.join(JOBS, jobId);
      fs.mkdirSync(path.join(jobDir, 'shots'), { recursive: true });
    }
    fs.mkdirSync(path.join(jobDir, 'shots'), { recursive: true });
    const stateFile = path.join(jobDir, 'state.json');
    spawnBridge({
      command: 'generate', jobId, jobDir,
      image: b.image, audio: b.audio, lyrics: b.lyrics,
      duration: b.params?.duration, shots: b.shots, params: b.params, lyricsData: b.lyricsData,
      scene: b.scene || '', useLyrics: b.useLyrics !== false,
      // 断点续跑：复用 jobDir/shots 里已生成的镜头，只补缺失的
      resume: !!b.resume,
    }, stateFile);
    return ok(res, { jobId });
  }

  // 逐镜生成首帧图（H3 Image），独立任务，完成后写 keyframes_meta.json
  if (p === '/api/keyframes' && req.method === 'POST') {
    const b = await readBody(req);
    let jobId = b.jobId;
    let jobDir;
    if (jobId && fs.existsSync(path.join(JOBS, jobId))) {
      jobDir = path.join(JOBS, jobId);
    } else {
      jobId = `job_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}_${randomBytes(2).toString('hex')}`;
      jobDir = path.join(JOBS, jobId);
      fs.mkdirSync(path.join(jobDir, 'shots'), { recursive: true });
    }
    const stateFile = path.join(jobDir, 'keyframes_state.json');
    // H3 Image 出图尺寸：既留在 params 里（桥接层优先读），也显式写到配置顶层便于排查
    const kfSize = {
      keyframeSizeMode: b.params?.keyframeSizeMode || 'follow',
      keyframeWidth: Number(b.params?.keyframeWidth) || 0,
      keyframeHeight: Number(b.params?.keyframeHeight) || 0,
    };
    spawnBridge({
      command: 'keyframes', jobId, jobDir,
      image: b.image, shots: b.shots, params: b.params, ...kfSize,
      // 断点续跑：复用 jobDir/keyframes 里已生成的首帧图
      resume: !!b.resume,
    }, stateFile);
    return ok(res, { jobId });
  }

  if (p === '/api/compose' && req.method === 'POST') {
    const b = await readBody(req);
    const jobId = b.jobId;
    const jobDir = path.join(JOBS, jobId);
    if (!fs.existsSync(jobDir)) return fail(res, '任务不存在');
    const stateFile = path.join(jobDir, 'compose_state.json');
    spawnBridge({
      command: 'compose', jobId, jobDir,
      audio: b.audio, lyrics: b.lyrics, lyricsData: b.lyricsData, params: b.params,
      useLyrics: b.useLyrics !== false,
    }, stateFile);
    return ok(res, { jobId });
  }

  if (p.startsWith('/api/job/') && req.method === 'GET') {
    const id = decodeURIComponent(p.slice('/api/job/'.length));
    const job = readState(path.join(JOBS, id));
    return job ? ok(res, job) : fail(res, '任务不存在', 404);
  }

  // 读取某任务的首帧图结果
  if (p.startsWith('/api/keyframes/') && req.method === 'GET') {
    const id = decodeURIComponent(p.slice('/api/keyframes/'.length));
    const meta = path.join(JOBS, id, 'keyframes_meta.json');
    if (!fs.existsSync(meta)) return fail(res, '尚未生成首帧图', 404);
    return ok(res, JSON.parse(fs.readFileSync(meta, 'utf8')));
  }

  if (p === '/api/jobs' && req.method === 'GET') {
    const jobs = fs.readdirSync(JOBS).map((id) => readState(path.join(JOBS, id))).filter(Boolean);
    return ok(res, { jobs });
  }

  if (p === '/api/outputs' && req.method === 'GET') {
    const files = fs.readdirSync(OUTPUTS).filter((f) => /\.(mp4|webm|mov)$/i.test(f)).map((f) => ({
      name: f, url: `/media/outputs/${encodeURIComponent(f)}`, size: fs.statSync(path.join(OUTPUTS, f)).size,
    }));
    return ok(res, { files });
  }

  return fail(res, '未知接口', 404);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/media/')) {
      const rel = decodeURIComponent(url.pathname.slice('/media/'.length));
      const file = path.resolve(WORKSPACE, rel);
      if (!file.startsWith(WORKSPACE)) return fail(res, '禁止访问', 403);
      if (serveFile(res, file, req.headers.range)) return;
      return fail(res, '文件不存在', 404);
    }
    // static SPA
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    let file = path.resolve(DIST, rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file)) file = path.join(DIST, 'index.html');
    if (!fs.existsSync(file)) return fail(res, '前端未构建，请先运行 npm run build', 404);
    serveFile(res, file);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) fail(res, e.message);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`MV Canvas running at http://127.0.0.1:${PORT}`);
  console.log(`workspace: ${WORKSPACE}`);
  try {
    const s = seedWorkflows();
    console.log(`工作流种子 → ${s.target}：新增 ${s.seeded.length}，已存在 ${s.skipped.length}`);
  } catch (e) { console.log(`工作流种子失败：${e.message}`); }
});
