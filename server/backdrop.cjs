// backdrop.cjs — 「巨物仙境」：先用文生图拼出一张空的巨型场景背景图，再把人物合成进去。
//
// 为什么不用 H3 直接描述场景：巨物的「体量 + 透视」靠 ref2v 的文字描述撑不住（实测会缩成
// 一堵山墙），而落成一张像素图之后，H3 只要「照着这张图动」就行，体量就稳了。
//
// 用的工作流：Qwen2.1-Turbo-生图（Qwen-Image 2.1 Turbo）。
// 该工作流里带一个「提示词改写」LLM 分支，但 ComfySwitchNode 开关是 false，走的是原始 brief，
// 所以这里只改 #536（brief）就够了，不去碰 #533 里的改写指令。
// 另外 #534 TextGenerate 的 mtp 参数写死在旧值 20，当前节点版本只认 auto/off/2..5，必须改成 auto，
// 否则整个 prompt 校验不过（节点没被使用也会被校验）。
//
// 产物按 (场景句 + 画幅) 哈希缓存：同一镜重跑不会再烧一次生图。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  listWorkflows, objectInfo, toApiPrompt, comfyJson, extractOutputs, COMFY_OUTPUT,
} = require('./workflow_lib.cjs');

const T2I_WF = 'Qwen2.1-Turbo-生图';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function nodeIdOf(apiPrompt, cls, hint) {
  const ids = Object.keys(apiPrompt).filter((id) => apiPrompt[id] && apiPrompt[id].class_type === cls);
  if (!ids.length) return null;
  if (!hint) return ids[0];
  return ids.find((id) => JSON.stringify(apiPrompt[id].inputs).includes(hint)) || ids[0];
}

/** 按画幅挑一个 Qwen ResolutionSelector 支持的宽高比（舞台/口播基本都是竖版） */
function aspectFor(w, h) {
  const r = w / h;
  if (r > 1.55) return '16:9 (Widescreen)';
  if (r > 1.1) return '4:3 (Standard)';
  if (r > 0.9) return '1:1 (Square)';
  if (r > 0.62) return '3:4 (Portrait Standard)';
  return '9:16 (Portrait Widescreen)';
}

/**
 * 生成一张「巨物仙境」背景图。
 * @returns {Promise<{path:string,url:string,cached:boolean,file:string}>}
 */
async function generateBackdrop({ prompt, negative, width, height, seed, outputsDir, mediaBase = '/media/outputs' }) {
  if (!prompt || !prompt.trim()) throw new Error('缺少背景场景描述');
  const W = Math.max(256, Math.round(Number(width) || 768));
  const H = Math.max(256, Math.round(Number(height) || 1344));
  const tag = crypto.createHash('sha1')
    .update(`${prompt}|${negative || ''}|${W}x${H}`)
    .digest('hex').slice(0, 10);
  const name = `juwubg_${tag}.png`;
  const outPath = path.join(outputsDir, name);
  const url = `${mediaBase}/${encodeURIComponent(name)}`;
  if (fs.existsSync(outPath)) return { path: outPath, url, cached: true, file: name };

  const wf = listWorkflows().find((w) => w.id === T2I_WF);
  if (!wf) throw new Error(`找不到文生图工作流：${T2I_WF}`);

  const ui = JSON.parse(fs.readFileSync(wf.file, 'utf8'));
  const oi = await objectInfo();
  const first = toApiPrompt(ui, oi, {}).prompt;

  const patch = {};
  const put = (id, inputs) => { if (id) patch[id] = { ...(patch[id] || {}), ...inputs }; };

  // #536：用户 brief（原始文字进编码器）。
  // 这个工作流里有多个 PrimitiveStringMultiline，其中 #533 装的是「改写指令」（以 # 开头的那一大段），
  // 不能碰；brief 是那个不以 # 开头的短文本节点。
  const multiIds = Object.keys(first).filter((id) => first[id] && first[id].class_type === 'PrimitiveStringMultiline');
  const briefId = multiIds.find((id) => !String(first[id].inputs.value || '').trimStart().startsWith('#')) || multiIds[multiIds.length - 1] || null;
  if (briefId) put(briefId, { value: prompt });
  // 备用：万一图里没有 PrimitiveStringMultiline，直接把文本塞进编码节点
  const encId = nodeIdOf(first, 'TextEncodeQwenImage21');
  if (encId && !briefId) put(encId, { prompt, negative_prompt: negative || '' });
  if (encId && briefId && negative) put(encId, { negative_prompt: negative });
  // #534 TextGenerate：版本不兼容的 mtp 默认值
  const tgId = nodeIdOf(first, 'TextGenerate');
  if (tgId) put(tgId, { mtp: 'auto', max_length: 2048 });
  // 画幅 + 种子
  const rsId = nodeIdOf(first, 'ResolutionSelector');
  if (rsId) put(rsId, { aspect_ratio: aspectFor(W, H), megapixels: 1 });
  const noiseId = nodeIdOf(first, 'RandomNoise');
  if (noiseId) put(noiseId, { noise_seed: Math.floor(seed) || 1 });
  const seedNodeId = nodeIdOf(first, 'Seed (rgthree)');
  if (seedNodeId) put(seedNodeId, { seed: Math.floor(seed) || 1 });
  const saveId = nodeIdOf(first, 'SaveImage');
  if (saveId) put(saveId, { filename_prefix: `juwu/${tag}` });

  const { prompt: apiPrompt, missing } = toApiPrompt(ui, oi, patch);
  if (missing && missing.length) {
    throw new Error(`文生图工作流缺少节点类：${missing.join(', ')}`);
  }
  const sub = await comfyJson('/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: apiPrompt, client_id: `mvcanvas_juwu_${tag}` }),
  });
  if (sub.node_errors && Object.keys(sub.node_errors).length) {
    throw new Error('生图节点校验失败：' + JSON.stringify(sub.node_errors).slice(0, 400));
  }
  const promptId = sub.prompt_id;
  const deadline = Date.now() + 6 * 60 * 1000;
  while (Date.now() < deadline) {
    await sleep(2000);
    let hist = {};
    try { hist = await comfyJson(`/history/${promptId}`); } catch { /* transient */ }
    const entry = hist[promptId];
    if (!entry) continue;
    if (entry.status && entry.status.status_str === 'error') {
      throw new Error('生图执行失败：' + JSON.stringify(entry.status.messages || '').slice(0, 300));
    }
    if (!entry.outputs) continue;
    const outs = extractOutputs(entry);
    const img = outs.find((f) => /\.(png|jpg|jpeg|webp)$/i.test(f.filename) && f.type !== 'temp');
    if (!img) continue;
    const src = path.join(COMFY_OUTPUT, img.subfolder || '', img.filename);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(outputsDir, { recursive: true });
    fs.copyFileSync(src, outPath);
    return { path: outPath, url, cached: false, file: name };
  }
  throw new Error('生图超时（6 分钟没有出图，ComfyUI 可能被别的项目占着）');
}

module.exports = { generateBackdrop };
