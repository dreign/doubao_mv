// workflow_lib.cjs — 通用 ComfyUI 工作流支持（扫描 / UI-JSON→API / 提交执行）
// 被 server.js 以 createRequire 载入；纯 Node 内置模块，无第三方依赖。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { randomBytes } = require('crypto');

const HOME = os.homedir();
const COMFY_URL = process.env.COMFY_URL || 'http://127.0.0.1:8188';
const COMFY_INPUT = process.env.COMFY_INPUT || path.join(HOME, 'ComfyUI-Shared', 'input');
const COMFY_OUTPUT = process.env.COMFY_OUTPUT || path.join(HOME, 'ComfyUI-Shared', 'output');
const FFMPEG_BIN = process.env.FFMPEG_BIN
  || path.join(process.env.FFMPEG_DIR || 'D:\\ai\\ffmpeg\\bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');

/**
 * 默认扫描目录：ComfyUI 用户工作流目录。
 * 优先级：COMFY_WORKFLOW_DIRS（分号分隔，最高）> COMFY_USER_DIR/user/* > ~/ComfyUI-Installs/ComfyUI/ComfyUI/user/*。
 */
function workflowDirs() {
  if (process.env.COMFY_WORKFLOW_DIRS) {
    return process.env.COMFY_WORKFLOW_DIRS.split(';').map((s) => s.trim()).filter(Boolean);
  }
  const base = process.env.COMFY_USER_DIR || path.join(HOME, 'ComfyUI-Installs', 'ComfyUI', 'ComfyUI', 'user');
  return [path.join(base, 'default', 'workflows'), path.join(base, 'workflows')];
}

const SKIP_TYPES = new Set([
  'Label (rgthree)', 'MarkdownNote', 'Note', 'Reroute', 'PrimitiveNode',
  'PreviewAny', 'Label', 'Fast Groups Bypasser (rgthree)', 'Fast Groups Muter (rgthree)',
]);
const SEED_CONTROL = new Set(['fixed', 'increment', 'decrement', 'randomize']);
const WIDGET_TYPES = new Set(['INT', 'FLOAT', 'STRING', 'BOOLEAN', 'COMBO']);
// 新版节点的下拉框类型（SaveVideo 的 format/codec 就是这种），本质仍是 widget，不能当“必须连线”的插槽跳过
const DYNAMIC_COMBO = /^COMFY_(DYNAMIC)?COMBO/i;
const IMAGE_LOADERS = new Set(['LoadImage', 'LoadImageMask', 'ImageLoad']);
const AUDIO_LOADERS = new Set(['LoadAudio']);
/** 动作迁移用的视频加载器：VHS_LoadVideo 的 video 是动态 COMBO（列出 input 目录里的视频） */
const VIDEO_LOADERS = new Set(['VHS_LoadVideo', 'LoadVideo', 'VideoLoad']);
const TEXT_WIDGET_NAMES = new Set(['text', 'prompt', 'value', 'string', 'positive', 'negative', 'prompt_text']);

// ---------------------------------------------------------------- 扫描

function listWorkflows() {
  const out = [];
  const seen = new Set();
  for (const dir of workflowDirs()) {
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!f.toLowerCase().endsWith('.json')) continue;
      const full = path.join(dir, f);
      const id = path.basename(f, '.json');
      if (seen.has(id)) continue;
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024) continue;
      seen.add(id);
      out.push({ id, name: id, file: full, dir, mtime: stat.mtimeMs, size: stat.size });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

/**
 * 从 /object_info 里取某个节点类的输入规格。
 * 只保留"能用 widget 填"的输入，socketOnly 表示必须连线（或本身就是 socket 类型）。
 */
function specsFor(cls, oi) {
  const def = oi[cls];
  if (!def) return null;
  const specs = [];
  for (const group of ['required', 'optional']) {
    for (const [name, spec] of Object.entries((def.input || {})[group] || {})) {
      const t = spec[0];
      const opts = spec[1] || {};
      const isCombo = Array.isArray(t) || t === 'COMBO' || DYNAMIC_COMBO.test(String(t));
      specs.push({
        name,
        type: isCombo ? 'COMBO' : t,
        required: group === 'required',
        options: Array.isArray(t) ? t : undefined,
        socketOnly: opts.forceInput === true || (!isCombo && !WIDGET_TYPES.has(t)),
        default: opts.default,
        min: opts.min, max: opts.max, step: opts.step,
        multiline: !!opts.multiline,
      });
    }
  }
  return specs;
}

/**
 * 从节点的 widgets_values 里读出各 widget 的实际取值。
 * ComfyUI 有两种写法：数组（按 widget 顺序）和字典（按输入名）。
 * 数组里 seed 后面会多一个 control_after_generate（fixed/randomize…），需要跳过。
 */
function readWidgets(node, specs) {
  const out = {};
  const widgets = node.widgets_values;
  if (widgets && !Array.isArray(widgets) && typeof widgets === 'object') {
    for (const s of specs) if (!s.socketOnly && widgets[s.name] !== undefined) out[s.name] = widgets[s.name];
    return out;
  }
  const arr = Array.isArray(widgets) ? widgets.slice() : [];
  let i = 0;
  for (const s of specs) {
    if (s.socketOnly) continue;
    if (i >= arr.length) break;
    if (typeof arr[i] === 'string' && SEED_CONTROL.has(arr[i]) && !('control_after_generate' in out)) {
      i++; if (i >= arr.length) break;
    }
    out[s.name] = arr[i++];
  }
  return out;
}

/** 从 UI 工作流 JSON 里识别可绑定的槽位（图片/音频/视频/提示词/种子/宽高） */
function detectSlots(wf, oi) {
  const slots = { image: [], audio: [], video: [], prompt: [], seed: [], width: [], height: [], frames: [], classes: [], missing: new Set() };
  const links = new Map();
  for (const l of wf.links || []) links.set(l[0], [l[1], l[2]]);
  const nodeById = new Map((wf.nodes || []).map((x) => [String(x.id), x]));
  // 宽/高/帧数常被接成「Primitive → 生成节点」或「Primitive(秒) → 数学表达式 → 帧数」的链，
  // 直接改生成节点的 widget 是无效的，要顺着连线找到那个纯数值节点改它的 value。
  const traceNum = (selfNode, inputName) => {
    const inp = (selfNode.inputs || []).find((i) => i.name === inputName);
    if (!inp || (!inp.link && inp.link !== 0)) return null;
    let src = links.get(inp.link);
    let viaMath = false;
    for (let hop = 0; hop < 3 && src; hop++) {
      const nd = nodeById.get(String(src[0]));
      if (!nd) return null;
      if (/Primitive(Int|Float|Number|String)/.test(nd.type)) return { node: String(nd.id), viaMath };
      if (/MathExpression|Calculate|ComfyMath/i.test(nd.type)) viaMath = true;
      const next = (nd.inputs || []).find((i) => i.link || i.link === 0);
      src = next ? links.get(next.link) : null;
    }
    return null;
  };
  const pad = (kind, selfNode, inputName) => {
    const hit = traceNum(selfNode, inputName);
    if (hit) slots[kind].push({ node: hit.node, input: 'value', viaMath: hit.viaMath, via: `${selfNode.id}.${inputName}` });
    else slots[kind].push({ node: String(selfNode.id), input: inputName });
  };
  for (const n of wf.nodes || []) {
    if (SKIP_TYPES.has(n.type)) continue;
    if (n.mode === 4 || n.mode === 2) continue;
    slots.classes.push(n.type);
    const specs = specsFor(n.type, oi);
    if (!specs) { slots.missing.add(n.type); continue; }
    // 已经连了线的输入不是「可填槽」：值由上游节点决定，写进去只会和连线打架
    const wired = new Set();
    for (const inp of n.inputs || []) if (inp.link || inp.link === 0) wired.add(inp.name);
    for (const s of specs) {
      if (s.socketOnly) continue;
      if (wired.has(s.name)) {
        if (s.name === 'width') pad('width', n, 'width');
        else if (s.name === 'height') pad('height', n, 'height');
        else if (s.name === 'length') pad('frames', n, 'length');
        continue;
      }
      if (IMAGE_LOADERS.has(n.type) && s.name === 'image') slots.image.push({ node: String(n.id), input: 'image' });
      else if (AUDIO_LOADERS.has(n.type) && (s.name === 'audio' || s.name === 'file')) slots.audio.push({ node: String(n.id), input: s.name });
      else if (VIDEO_LOADERS.has(n.type) && (s.name === 'video' || s.name === 'file')) slots.video.push({ node: String(n.id), input: s.name });
      else if (TEXT_WIDGET_NAMES.has(s.name) && s.type === 'STRING') slots.prompt.push({ node: String(n.id), input: s.name });
      else if (s.name === 'seed' || s.name === 'noise_seed') slots.seed.push({ node: String(n.id), input: s.name });
      else if (s.name === 'width') slots.width.push({ node: String(n.id), input: 'width' });
      else if (s.name === 'height') slots.height.push({ node: String(n.id), input: 'height' });
      else if (s.name === 'length') slots.frames.push({ node: String(n.id), input: 'length' });
    }
  }
  return {
    slots: {
      image: slots.image, audio: slots.audio, video: slots.video, prompt: slots.prompt,
      seed: slots.seed, width: slots.width, height: slots.height, frames: slots.frames,
    },
    classes: [...new Set(slots.classes)],
    missing: [...slots.missing],
  };
}

/**
 * 把工作流拆成"每节点可编辑参数"清单，供前端渲染可视化表单。
 * - 跳过连线驱动的输入（由上游节点决定，改了也不生效）
 * - 跳过已被槽位（图/音/提示词/种子/宽高）接管的输入，避免和上方控件打架
 * - 按分组框（groups）给节点归类，方便折叠
 */
function describeNodes(wf, oi) {
  const links = new Map();
  for (const l of wf.links || []) links.set(l[0], [l[1], l[2]]);

  const detected = detectSlots(wf, oi);
  const slotMap = {};
  for (const [kind, list] of Object.entries(detected.slots)) {
    for (const s of list) (slotMap[s.node] = slotMap[s.node] || {})[s.input] = kind;
  }

  const GENERIC_GROUP = /^(group|组|分组|节点组)\s*\d*$/i;
  const groups = (wf.groups || [])
    .filter((g) => Array.isArray(g.bounding) && g.bounding.length >= 4)
    .filter((g) => String(g.title || '').trim() && !GENERIC_GROUP.test(String(g.title).trim()));
  const groupOf = (pos) => {
    if (!Array.isArray(pos)) return '';
    for (const g of groups) {
      const [x, y, w, h] = g.bounding;
      if (pos[0] >= x && pos[0] <= x + w && pos[1] >= y && pos[1] <= y + h) return g.title || '';
    }
    return '';
  };

  const nodes = [];
  for (const n of wf.nodes || []) {
    if (SKIP_TYPES.has(n.type)) continue;
    if (n.mode === 4 || n.mode === 2) continue;
    const specs = specsFor(n.type, oi);
    if (!specs) continue;

    const linked = new Set();
    for (const inp of n.inputs || []) if (inp.link || inp.link === 0) linked.add(inp.name);

    const values = readWidgets(n, specs);
    const own = slotMap[String(n.id)] || {};
    const params = [];
    let slotParams = 0;
    for (const s of specs) {
      if (s.socketOnly || linked.has(s.name)) continue;
      if (!(s.name in values)) continue;
      if (own[s.name]) { slotParams++; continue; }
      const p = { name: s.name, type: s.type, value: values[s.name] };
      if (s.type === 'COMBO') {
        p.options = (s.options || []).slice(0, 400);
        if (p.value == null) p.value = '';
        else if (typeof p.value !== 'string') p.value = String(p.value);
        if (s.default !== undefined) p.default = s.default;
      } else if (s.type === 'INT' || s.type === 'FLOAT') {
        if (s.min !== undefined) p.min = s.min;
        if (s.max !== undefined) p.max = s.max;
        if (s.step !== undefined) p.step = s.step;
        if (s.default !== undefined) p.default = s.default;
      } else if (s.type === 'BOOLEAN') {
        if (s.default !== undefined) p.default = s.default;
      } else if (s.type === 'STRING') {
        p.multiline = !!s.multiline;
        if (s.default !== undefined) p.default = s.default;
      }
      params.push(p);
    }
    if (!params.length) continue;
    nodes.push({
      id: String(n.id), type: n.type, title: n.title || n.type,
      group: groupOf(n.pos), slotParams, params,
    });
  }
  return nodes;
}

// ---------------------------------------------------------------- 转换

/**
 * UI 工作流 → API prompt。
 * @param wf  UI 格式工作流 JSON
 * @param oi  ComfyUI /object_info
 * @param patch { nodeId: { inputName: value } } 直接覆盖 API 侧输入
 */
function toApiPrompt(wf, oi, patch = {}, opts = {}) {
  const links = new Map();
  for (const l of wf.links || []) links.set(l[0], [l[1], l[2]]);

  const prompt = {};
  const skipped = [];
  const missing = new Set();
  const filled = [];
  // 被扔掉（未安装类 / 静音 / 旁路）的节点：它们下游的连线必须一起摘掉，
  // 否则 API prompt 里留着一个指向不存在节点的 link，ComfyUI 会在校验阶段直接 400。
  const dropped = [];

  for (const n of wf.nodes || []) {
    if (SKIP_TYPES.has(n.type)) continue;
    // 没传音频：工作流里加载音频的节点就是死的（默认文件名多半不在 input 目录里，会卡校验）
    if (opts.noAudio && /^VHS_LoadAudio|^VHS_LoadAudioUpload|^LoadAudio$|^LoadAudioUpload$/i.test(n.type)) {
      dropped.push({ id: String(n.id), type: n.type });
      continue;
    }
    if (n.mode === 4 || n.mode === 2) { skipped.push(`${n.id}:${n.type}`); dropped.push({ id: String(n.id), type: n.type }); continue; }
    const specs = specsFor(n.type, oi);
    if (!specs) { missing.add(n.type); dropped.push({ id: String(n.id), type: n.type }); continue; }

    const inputs = readWidgets(n, specs);

    for (const inp of n.inputs || []) {
      if (!inp.link && inp.link !== 0) continue;
      const src = links.get(inp.link);
      if (src) inputs[inp.name] = [String(src[0]), src[1]];
    }

    // 必选 widget 没读到值就补默认：前端保存的工作流常常少存几个值，
    // 缺一个 format/codec 就会让整次提交在最后一步崩掉。
    for (const s of specs) {
      if (s.socketOnly || (s.name in inputs) || !s.required) continue;
      if (s.default !== undefined) inputs[s.name] = s.default;
      else if (Array.isArray(s.options) && s.options.length) inputs[s.name] = s.options[0];
      else continue;
      filled.push(`#${n.id}.${s.name}`);
    }

    if (patch[String(n.id)]) Object.assign(inputs, patch[String(n.id)]);
    prompt[String(n.id)] = { class_type: n.type, inputs, _meta: { title: n.title || n.type } };
  }

  // 级联摘除：必选输入的来源节点已经被摘 → 这个节点也跑不起来（典型是音频链 LoadAudio→AudioCrop→GetLength）
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of wf.nodes || []) {
      const id = String(n.id);
      if (!prompt[id]) continue;
      const specs = specsFor(n.type, oi) || [];
      const dead = (n.inputs || []).some((inp) => {
        if (!(inp.link || inp.link === 0)) return false;
        const spec = specs.find((s) => s.name === inp.name);
        if (!spec || !spec.required) return false;
        const src = links.get(inp.link);
        return !src || !prompt[String(src[0])];
      });
      if (dead) { dropped.push({ id, type: n.type }); delete prompt[id]; grew = true; }
    }
  }

  // 摘掉悬空输入：凡是指向「已不在 prompt 里」的节点，一律删除该输入（可选输入会退回默认值）
  const cutFrom = [];
  for (const [id, node] of Object.entries(prompt)) {
    for (const [name, v] of Object.entries(node.inputs || {})) {
      if (!Array.isArray(v) || v.length !== 2) continue;
      const src = String(v[0]);
      if (prompt[src]) continue;
      delete node.inputs[name];
      cutFrom.push(`#${id}.${name}←#${src}`);
    }
  }

  return { prompt, skipped, missing: [...missing], dropped, cutFrom, filled };
}

// ---------------------------------------------------------------- ComfyUI HTTP

async function comfyJson(p, init) {
  const r = await fetch(COMFY_URL + p, { ...init, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`ComfyUI ${p} HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

let oiCache = { at: 0, data: null };
async function objectInfo(force = false) {
  if (!force && oiCache.data && Date.now() - oiCache.at < 5 * 60 * 1000) return oiCache.data;
  const data = await comfyJson('/object_info');
  oiCache = { at: Date.now(), data };
  return data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 把本地文件送进 ComfyUI 的 input 目录。
 * 优先走 /upload/image（由 ComfyUI 自己写盘，input 目录可以是任意启动参数指定的位置）；
 * 只有接口失败才退回本地拷贝。
 */
async function copyToComfyInput(srcPath) {
  const base = path.basename(srcPath).replace(/[^a-zA-Z0-9._-]/g, '_');
  const name = `wf_${Date.now().toString(36)}_${base}`;
  try {
    const buf = fs.readFileSync(srcPath);
    const form = new FormData();
    form.append('image', new Blob([buf]), name);
    form.append('overwrite', 'true');
    form.append('type', 'input');
    const r = await fetch(COMFY_URL + '/upload/image', {
      method: 'POST', body: form, signal: AbortSignal.timeout(60000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    if (j && j.name) return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
    throw new Error('返回里没有 name');
  } catch (e) {
    console.warn(`[workflow] 上传到 ComfyUI 失败（${e.message}），改为本地拷贝到 ${COMFY_INPUT}`);
    const dest = path.join(COMFY_INPUT, name);
    fs.copyFileSync(srcPath, dest);
    return path.basename(dest);
  }
}

/**
 * 第二张参考图：工作流里只有一个 LoadImage 时，图没有地方落。
 * 这时找带 ref_images 多图端口的节点（MiniMaxH3ReferenceToVideo 等），
 * 临时补一个 LoadImage 接到下一个 ref_image_N —— 同样只改这一次请求。
 */
function attachExtraRefImage(prompt, oi, imageName) {
  const targets = Object.entries(prompt).filter(([, n]) => {
    const specs = specsFor(n.class_type, oi) || [];
    return specs.some((s) => /^ref_images$/i.test(s.name));
  });
  if (!targets.length) {
    return { ok: false, reason: '该工作流的模型节点没有 ref_images 多图端口，第二张图用不上' };
  }

  const [targetId, target] = targets[0];
  const used = Object.keys(target.inputs || {})
    .map((k) => /^ref_images\.ref_image_(\d+)$/.exec(k))
    .filter(Boolean)
    .map((m) => Number(m[1]));
  const slot = `ref_images.ref_image_${used.length ? Math.max(...used) + 1 : 0}`;

  const id = String(Math.max(0, ...Object.keys(prompt).map((k) => Number(k) || 0)) + 1);
  prompt[id] = { class_type: 'LoadImage', inputs: { image: imageName }, _meta: { title: '参考图2' } };
  target.inputs[slot] = [id, 0];
  return { ok: true, nodeId: id, targetId, slot };
}

/** 从 history 条目里提取输出文件（视频优先），返回 [{filename, subfolder, type}] */
function extractOutputs(entry) {
  const files = [];
  const push = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(push);
    if (typeof v.filename === 'string') files.push({ filename: v.filename, subfolder: v.subfolder || '', type: v.type || 'output' });
  };
  for (const out of Object.values(entry.outputs || {})) {
    for (const v of Object.values(out || {})) push(v);
  }
  const video = files.filter((f) => /\.(mp4|webm|mov|mkv)$/i.test(f.filename));
  return video.length ? video : files;
}

// ---------------------------------------------------------------- 运行

function createRunStore(baseDir) {
  return {
    dirFor(runId) { return path.join(baseDir, runId); },
    stateFile(runId) { return path.join(baseDir, runId, 'state.json'); },
    read(runId) {
      try { return JSON.parse(fs.readFileSync(this.stateFile(runId), 'utf8')); } catch { return null; }
    },
    write(runId, state) {
      const dir = this.dirFor(runId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.stateFile(runId), JSON.stringify(state, null, 1), 'utf8');
    },
  };
}

/** 从音频里切一段（毫秒级 seek + mp3 重编码，ComfyUI 的 LoadAudio 认 mp3/wav） */
function clipAudio(src, startSec, durSec, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const dur = Math.max(1, Math.min(15, Number(durSec) || 5));
  const st = Math.max(0, Number(startSec) || 0);
  const out = path.join(outDir, `clip_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}.mp3`);
  execFileSync(FFMPEG_BIN, [
    '-y', '-v', 'error',
    '-ss', String(st), '-t', String(dur),
    '-i', src,
    '-vn', '-c:a', 'libmp3lame', '-ar', '44100', '-ac', '2',
    out,
  ], { timeout: 120000 });
  if (!fs.existsSync(out) || fs.statSync(out).size < 1024) throw new Error('切出来的音频是空的');
  return out;
}

/**
 * 启动一次工作流运行（立即返回 runId，后台异步执行并持续写 state.json）。
 * @param opts { workflows, runStore, outputsDir, mediaBase, workflowId, image, image2, audio, video,
 *               prompt, seed, width, height, patch, outputName, ttlSeconds }
 */
function startRun(opts) {
  const {
    workflows, runStore, outputsDir, workflowId,
    image, image2, image2Twice, audio, video, prompt, seed, width, height, frames, patch, outputName, refImageSize, ttlSeconds = 3600,
    audioStart, audioSeconds,
  } = opts;

  const wf = workflows.find((w) => w.id === workflowId);
  if (!wf) throw new Error(`未找到工作流：${workflowId}`);

  const runId = `wf_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
  const startedAt = Date.now();
  const state = {
    id: runId, workflowId, workflowName: wf.name, status: 'running',
    stage: '准备工作流', progress: 0.02, logs: [], createdAt: startedAt,
  };
  runStore.write(runId, state);

  const log = (msg) => {
    state.logs = [...state.logs, msg].slice(-200);
    runStore.write(runId, state);
  };
  const setStage = (stage, progress) => {
    state.stage = stage;
    if (typeof progress === 'number') state.progress = Math.min(0.99, Math.max(0, progress));
    runStore.write(runId, state);
  };

  (async () => {
    try {
      const ui = JSON.parse(fs.readFileSync(wf.file, 'utf8'));
      let oi = await objectInfo();
      const detected = detectSlots(ui, oi);
      if (detected.missing.length) {
        log(`⚠ 有节点类未安装：${detected.missing.join(', ')}（相关节点会被跳过）`);
      }

      // 绑定：图片/音频先拷进 ComfyUI 输入目录
      const overrides = {};
      const put = (node, input, value) => {
        overrides[node] = { ...(overrides[node] || {}), [input]: value };
      };
      // 参考图：按槽位顺序分配（不再把同一张图填满所有 LoadImage）
      // 参考图：按槽位顺序分配；图比槽位少时，多出来的槽位用第一张图占位
      // （工作流自带的默认图多半不在 ComfyUI 的 input 目录里，留着就会整条提交被 400 打回）
      const pics = [image, image2, image2Twice ? image2 : null].filter((p) => typeof p === 'string' && p && fs.existsSync(p));
      const picNames = await Promise.all(pics.map(copyToComfyInput));
      detected.slots.image.forEach((s, i) => {
        const name = picNames[i] || picNames[0];
        if (name) put(s.node, s.input, name);
      });
      if (picNames.length) {
        log(`参考图 → ${picNames.join(', ')}`);
        const spare = detected.slots.image.length - picNames.length;
        if (spare > 0) log(`另有 ${spare} 个 LoadImage 槽位用第 1 张图占位（工作流默认图不保证存在）`);
      }
      // 图比槽位多：多出来的图在 API prompt 生成后接到 ref_images 端口（同一张图可重复注入以加权）
      const extraPics = picNames.length > detected.slots.image.length
        ? picNames.slice(detected.slots.image.length)
        : [];
      // 原曲驱动口型：只把本镜要用的那一段切出来（H3 的音频条件要求 2~15 秒，
      // 整首歌喂进去会被 reject；同时切片长度＝本镜时长，音画才对得上）
      let audioPath = audio;
      if (audio && fs.existsSync(audio) && Number(audioSeconds) > 0) {
        try {
          audioPath = clipAudio(audio, audioStart, audioSeconds, path.join(outputsDir, 'audio_clips'));
          log(`原曲切片 ${Number(audioStart) || 0}s → +${Number(audioSeconds)}s（${path.basename(audioPath)}）`);
        } catch (e) {
          log(`⚠ 切音频失败，退回整段：${e.message}`);
        }
      }
      if (audioPath && detected.slots.audio.length && fs.existsSync(audioPath)) {
        const name = await copyToComfyInput(audioPath);
        detected.slots.audio.forEach((s) => put(s.node, s.input, name));
        log(`音频 → ${name}（驱动口型）`);
      }
      if (video && detected.slots.video.length && fs.existsSync(video)) {
        const name = await copyToComfyInput(video);
        // VHS_LoadVideo 的 video 是列出 input 目录的动态 COMBO，新拷进去的文件要刷新定义
        oi = await objectInfo(true);
        detected.slots.video.forEach((s) => put(s.node, s.input, name));
        log(`动作参考视频 → ${name}`);
      }
      if (prompt && detected.slots.prompt.length) {
        detected.slots.prompt.forEach((s) => put(s.node, s.input, prompt));
        log(`提示词 → ${detected.slots.prompt.map((s) => '#' + s.node).join(', ')}`);
      }
      if (Number.isFinite(seed) && detected.slots.seed.length) {
        detected.slots.seed.forEach((s) => put(s.node, s.input, Math.floor(seed)));
        log(`种子 → ${Math.floor(seed)}`);
      }
      for (const [k, list] of [['width', detected.slots.width], ['height', detected.slots.height]]) {
        const v = Number(k === 'width' ? width : height);
        if (Number.isFinite(v) && v > 0 && list.length) {
          // H3 全体节点的硬约束：边长必须 32 的倍数（720 这种会被节点直接 reject）
          const av = Math.round(v / 32) * 32;
          if (av !== Math.round(v)) log(`${k} ${Math.round(v)} → ${av}（对齐 32 的倍数）`);
          list.forEach((s) => put(s.node, s.input, av));
        }
      }
      if (Number.isFinite(Number(frames)) && Number(frames) > 0 && detected.slots.frames && detected.slots.frames.length) {
        const want = Math.floor(Number(frames));
        let wrote = 0;
        detected.slots.frames.forEach((s) => {
          // 帧数如果是从「秒数 → 数学表达式」算出来的，就只能写秒，写帧会被再乘一次 24
          const v = s.viaMath ? Math.round((want / 24) * 100) / 100 : want;
          put(s.node, s.input, s.viaMath ? v : Math.floor(v));
          wrote++;
        });
        if (wrote) log(`帧数 → ${want}${detected.slots.frames.some((s) => s.viaMath) ? '（按秒数写入上游）' : ''}`);
      }
      if (patch && typeof patch === 'object') {
        for (const [node, inputs] of Object.entries(patch)) {
          if (inputs && typeof inputs === 'object') overrides[node] = { ...(overrides[node] || {}), ...inputs };
        }
        const items = Object.values(patch).reduce((a, v) => a + Object.keys(v || {}).length, 0);
        log(`自定义参数 ${items} 项（${Object.keys(patch).length} 个节点）`);
      }

      setStage('转换工作流', 0.08);
      const { prompt: apiPrompt, missing, dropped, cutFrom, filled } = toApiPrompt(ui, oi, overrides, { noAudio: !audioPath });
      const nodeCount = Object.keys(apiPrompt).length;
      if (!nodeCount) throw new Error('工作流转换后没有可执行节点');
      log(`已转换 ${nodeCount} 个节点${missing.length ? `，跳过未安装类：${missing.join(',')}` : ''}`);
      if (filled.length) log(`补默认值 ${filled.length} 项：${filled.slice(0, 6).join('，')}${filled.length > 6 ? ' …' : ''}`);
      // bot 系工作流内置 VRGDG_AudioCrop，默认取段 0:11~0:21；喂进去的已经是「本镜切好的片段」，
      // 不同步改区间就会裁出 0 长度音频（H3 侧报 cannot reshape tensor of 0 elements）
      const clipSec = Number(audioSeconds) > 0 ? Number(audioSeconds) : 0;
      if (clipSec > 0) {
        const mmss = (v) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`;
        const aligned = [];
        for (const [id, n] of Object.entries(apiPrompt)) {
          if (!/AudioCrop$/i.test(n.class_type) || !n.inputs) continue;
          if (!('start_time' in n.inputs) && !('end_time' in n.inputs)) continue;
          n.inputs.start_time = '0:00';
          n.inputs.end_time = mmss(clipSec + 0.5); // 留半秒余量，别让末帧音频差一点点
          aligned.push(`#${id} → 0:00~${n.inputs.end_time}`);
        }
        if (aligned.length) log(`AudioCrop 取段对齐本镜：${aligned.join('、')}`);
      }
      if (cutFrom.length) {
        log(`✂ 断开悬空连线 ${cutFrom.length} 处：${cutFrom.slice(0, 6).join('，')}${cutFrom.length > 6 ? ' …' : ''}`);
      }
      const realDropped = dropped.filter((d) => !/^Label \(|^Note$|^MarkdownNote$|^Reroute$/i.test(d.type));
      if (realDropped.length) {
        const kinds = realDropped.map((d) => `#${d.id} ${d.type}`).join('、');
        log(`⚠ 这些节点本机没装，已连同下游一起摘除：${kinds}（相关功能会降级，例如没有音轨/口型）`);
      }
      // 摘完之后一个输出节点都不剩 = 这条工作流的生成链断在本机没装的节点上，
      // 提前把话说清楚，别等 ComfyUI 回一句 "Prompt has no outputs"
      const OUT_TYPES = /^(SaveImage|PreviewImage|VHS_VideoCombine|SaveVideo|SaveWEBM|SaveAnimatedWEBP|SaveAudio|SaveAudioMP3|H3SaveVideo|MiniMaxH3EasyOutput|VHS_VideoCombine)$/;
      const hasOut = Object.values(apiPrompt).some((n) => OUT_TYPES.test(n.class_type));
      if (!hasOut) {
        const why = missing.length
          ? `缺未安装的节点：${missing.join('、')}`
          : `这类工作流的画面 latent 是从 ${[...new Set(realDropped.map((d) => d.type))].slice(0, 4).join('、')} 这一串节点里长出来的，本次没有可用的音频参考，整条链被摘空了`;
        throw new Error(`这条工作流在本机跑不起来：${why}。换一条能跑的工作流，例如 video_pika_h3_flex_ref2va（参考图）或 minimax_img_flf_video（首尾帧）；需要口型就改走 tela。`);
      }

      // 参考图保真档位：H3 ref2v 的 ref_image_size 只有 match / max（max 短边 2048，更保真但更慢）
      if ((refImageSize === 'max' || refImageSize === 'match')) {
        let hit = 0;
        for (const node of Object.values(apiPrompt)) {
          if (node && node.class_type === 'MiniMaxH3ReferenceToVideo' && node.inputs && 'ref_image_size' in node.inputs) {
            node.inputs.ref_image_size = refImageSize; hit++;
          }
        }
        if (hit) log(`参考图保真 → ref_image_size=${refImageSize}`);
        else log(`⚠ 该工作流没有 ref_image_size 参数，保真档位未生效`);
      }

      // 第二/三张参考图：工作流只有一个 LoadImage 时临时补节点接 ref_images.ref_image_N
      for (const extraPic of extraPics) {
        const r = attachExtraRefImage(apiPrompt, oi, extraPic);
        if (r.ok) log(`额外参考图 → #${r.targetId} 的 ${r.slot}（补 LoadImage #${r.nodeId}）`);
        else log(`⚠ 额外参考图未用上：${r.reason}`);
        if (!r.ok) break;
      }

      setStage('提交到 ComfyUI', 0.12);
      const clientId = `mvcanvas_${randomBytes(4).toString('hex')}`;
      const sub = await comfyJson('/prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: apiPrompt, client_id: clientId }),
      });
      if (sub.node_errors && Object.keys(sub.node_errors).length) {
        throw new Error('ComfyUI 校验失败：' + JSON.stringify(sub.node_errors).slice(0, 600));
      }
      const promptId = sub.prompt_id;
      log(`已提交，prompt_id=${promptId.slice(0, 8)}`);

      const deadline = Date.now() + ttlSeconds * 1000;
      let entry = null;
      while (Date.now() < deadline) {
        await sleep(1500);
        let hist = {};
        try { hist = await comfyJson(`/history/${promptId}`); } catch { /* transient */ }
        entry = hist[promptId];
        if (entry && entry.status) {
          const done = entry.status.completed || entry.status.status_str === 'success';
          if (done) break;
          if (entry.status.status_str === 'error') {
            const msgs = entry.status.messages || [];
            const err = msgs.map((m) => (Array.isArray(m) ? { type: m[0], data: m[1] || {} } : m))
              .find((m) => m && m.type === 'execution_error');
            if (err) {
              const d = err.data || {};
              throw new Error(`${d.node_type || '节点'}#${d.node_id || '?'} 报错：${String(d.exception_message || '').trim() || '未知错误'}`);
            }
            throw new Error('ComfyUI 执行失败：' + JSON.stringify(msgs).slice(0, 500));
          }
        }
        if (!entry) {
          // 还在队列里：按已用时间做个温和的进度估计
          const t = (Date.now() - startedAt) / 1000;
          setStage(`ComfyUI 生成中（${Math.round(t)}s）`, 0.2 + Math.min(0.6, t / 600));
        } else {
          setStage('解码输出', 0.85);
        }
      }
      if (!entry) throw new Error(`等待超时（${ttlSeconds}s）`);

      setStage('收集输出', 0.9);
      const files = extractOutputs(entry);
      if (!files.length) throw new Error('工作流执行完成但没有输出文件（请确认有 SaveImage / VHS_VideoCombine 节点）');

      fs.mkdirSync(outputsDir, { recursive: true });
      const saved = [];
      for (const f of files) {
        const ext = path.extname(f.filename) || '.png';
        const base = (outputName || wf.name).replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, '_').slice(0, 60) || 'workflow';
        const dest = path.join(outputsDir, `${base}_${runId.slice(-6)}${ext}`);
        // 优先让 ComfyUI 自己把文件吐出来（输出目录可以是任意启动参数指定的位置），
        // 拉取失败才退回本地 output 目录拷贝。
        let got = false;
        try {
          const qs = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder || '', type: f.type || 'output' });
          const r = await fetch(`${COMFY_URL}/view?${qs}`, { signal: AbortSignal.timeout(180000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length < 1024) throw new Error(`文件太小 ${buf.length}B`);
          fs.writeFileSync(dest, buf);
          got = true;
        } catch (e) {
          const src = path.join(COMFY_OUTPUT, f.subfolder || '', f.filename);
          if (!fs.existsSync(src)) {
            log(`⚠ 取不到输出文件：${f.filename}（/view ${e.message}；本地 ${src} 也不存在）`);
            continue;
          }
          fs.copyFileSync(src, dest);
          got = true;
        }
        if (!got) continue;
        saved.push({ name: path.basename(dest), url: `/media/outputs/${encodeURIComponent(path.basename(dest))}` });
        log(`输出 → ${path.basename(dest)}`);
      }
      if (!saved.length) throw new Error('输出文件复制失败');

      state.status = 'done';
      state.progress = 1;
      state.stage = '完成';
      state.elapsed = Math.round((Date.now() - startedAt) / 1000);
      state.result = { files: saved, primary: saved.find((s) => /\.(mp4|webm|mov)$/i.test(s.name)) || saved[0] };
      state.promptId = promptId;
      runStore.write(runId, state);
    } catch (e) {
      state.status = 'error';
      state.stage = '失败';
      state.error = e.message || String(e);
      state.progress = 1;
      state.logs = [...(state.logs || []), `✗ ${state.error}`].slice(-200);
      runStore.write(runId, state);
    }
  })();

  return runId;
}

module.exports = {
  workflowDirs, listWorkflows, detectSlots, describeNodes, specsFor, readWidgets,
  toApiPrompt, objectInfo, copyToComfyInput,
  createRunStore, startRun, extractOutputs, comfyJson, clipAudio, COMFY_INPUT, COMFY_OUTPUT, COMFY_URL,
};
