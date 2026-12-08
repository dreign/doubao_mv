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

// 工作流里写死的 8 步 turbo 曲线（1.0 → 0）在大画幅上明显吃不够：实测把同一场景换成 16 步，
// 降采样到 608×1088 后高频细节（梯度>10 的像素占比）从 4.9% 提到 8.6%，观感就是「不虚了」。
// 默认就带这条 16 步曲线；需要更狠的可以再传更密的 sigmas。
const SIGMAS_16 =
  '1.0, 0.99, 0.978, 0.966, 0.954, 0.94, 0.926, 0.91, 0.895, 0.87, 0.845, 0.78, 0.704, 0.56, 0.414, 0.2, 0';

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
 * 生成一张空背景图（望月仙境 / 巨物仙境共用这条 Qwen2.1-Turbo 通道）。
 * @param megapixels 出图面积：默认 2.07 ≈ 1080P（实测出 1120×1952）。背景图按 1080P 出、
 *                   合成时再降采样到视频尺寸——细节是先攒下来的，降采样不会像放大那样糊。
 * @param sigmas     自定义采样曲线（不传用默认 16 步曲线；工作流自带的是 8 步，偏虚）
 * @param prefix     产物文件名前缀（便于区分两套仙境）
 * @returns {Promise<{path:string,url:string,cached:boolean,file:string}>}
 */
async function generateBackdrop({ prompt, negative, width, height, seed, outputsDir, mediaBase = '/media/outputs', megapixels, sigmas, prefix = 'bg' }) {
  if (!prompt || !prompt.trim()) throw new Error('缺少背景场景描述');
  const W = Math.max(256, Math.round(Number(width) || 720));
  const H = Math.max(256, Math.round(Number(height) || 1280));
  const MP = Math.min(3, Math.max(1, Number(megapixels) || 2.07));
  const sig = typeof sigmas === 'string' && sigmas.trim() ? sigmas.trim() : SIGMAS_16;
  const tag = crypto.createHash('sha1')
    .update(`${prompt}|${negative || ''}|${W}x${H}|mp${MP}|${sig}`)
    .digest('hex').slice(0, 10);
  const name = `${prefix}_${tag}.png`;  const outPath = path.join(outputsDir, name);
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
  // 编码节点直连 brief：工作流里那个「提示词改写」LLM 分支（#534 TextGenerate，thinking 开、2048 token）
  // 本来就被 ComfySwitchNode 关掉了，但它的输出还挂在 on_true 上，ComfyUI 照样会整个跑一遍 ——
  // 16G 卡上能白烧十几分钟。把编码节点的 prompt 直接指到 brief 节点，改写分支整支不再被引用，
  // 既省掉这段等待，也不改变语义（switch=false 时送进编码器的本来就是 brief）。
  if (encId && briefId) put(encId, { prompt: [briefId, 0] });
  // #534 TextGenerate：版本不兼容的 mtp 默认值
  const tgId = nodeIdOf(first, 'TextGenerate');
  if (tgId) put(tgId, { mtp: 'auto', max_length: 2048 });
  // 画幅 + 种子
  const rsId = nodeIdOf(first, 'ResolutionSelector');
  if (rsId) put(rsId, { aspect_ratio: aspectFor(W, H), megapixels: MP });
  // 步数曲线：turbo 8 步在大画幅上会发虚，给一档更密的曲线能补回材质细节
  const sigId = nodeIdOf(first, 'ManualSigmas');
  if (sigId && sig) put(sigId, { sigmas: sig });
  const noiseId = nodeIdOf(first, 'RandomNoise');
  if (noiseId) put(noiseId, { noise_seed: Math.floor(seed) || 1 });
  const seedNodeId = nodeIdOf(first, 'Seed (rgthree)');
  if (seedNodeId) put(seedNodeId, { seed: Math.floor(seed) || 1 });
  const saveId = nodeIdOf(first, 'SaveImage');
  if (saveId) put(saveId, { filename_prefix: `stagebg/${tag}` });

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
