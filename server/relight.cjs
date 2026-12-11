// relight.cjs — 「舞台光重打光」：抠图合成完的那张图，再用 Qwen2.1-Turbo-改图 重做一次光影，
// 把「平光人像贴在场景里」变成「她在现场光里」。
//
// 为什么必须走改图模型而不是只在合成里调色：
//  合成只能给全身上一个统一色偏 + 一道固定方向的轮廓光；真正让贴纸感消失的是
//  「侧逆光贴着头发的走向、肩膀有亮边、白袍暗部带环境色、脚底有接触影」这一整套方向性光。
//  Qwen-Image-Edit 2511 带一致性 LoRA，脸部只被轻微重绘，所以用「只改光、不动人」的指令做。
//
// 注意：这个工作流里 TextGenerate（提示词改写）虽然开关是 false，但节点仍会被校验，
//  它的 mtp 旧值会让整个 prompt 400，所以统一 patch 成 auto（和 backdrop.cjs 同一个坑）。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  listWorkflows, objectInfo, toApiPrompt, comfyJson, extractOutputs, COMFY_OUTPUT, COMFY_URL, copyToComfyInput,
} = require('./workflow_lib.cjs');

const EDIT_WF = 'Qwen2.1-Turbo-改图';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 改图工作流默认的 9 步曲线；起始值越低改动越小（0.7 左右只动光，1.0 会重画更多）
const SIGMAS_9 = '1.0, 0.978453, 0.954180, 0.926626, 0.895080, 0.845148, 0.704534, 0.414568, 0.15, 0';

const DEFAULT_PROMPT =
  '保持<image1>中人物的脸型、五官、妆容、发型与发饰、服装、姿态、位置和大小完全不变，只重新做光影：'
  + '按场景主光的方向给人物打光，左后方一道暖金色轮廓光勾出头发边缘与肩线，正面保留柔和天光补光，'
  + '白袍的暗部染上环境暖灰；人物脚底与地面接触的位置加深自然落影，'
  + '人物与背景的颗粒、景深、锐度统一，轮廓边缘自然过渡、不要贴纸感。不改变构图，不增减画面元素。';

function nodeIdOf(apiPrompt, cls, hint) {
  const ids = Object.keys(apiPrompt).filter((id) => apiPrompt[id] && apiPrompt[id].class_type === cls);
  if (!ids.length) return null;
  if (!hint) return ids[0];
  return ids.find((id) => JSON.stringify(apiPrompt[id].inputs).includes(hint)) || ids[0];
}

/**
 * 给合成图重打光。
 * @returns {Promise<{path:string,url:string,cached:boolean,file:string}>}
 */
async function relightComposite({ image, prompt, width, height, seed, outputsDir, mediaBase = '/media/outputs', megapixels, sigmas, prefix = 'relit' }) {
  if (!image) throw new Error('缺少待重打光的合成图');
  if (!fs.existsSync(image)) throw new Error('合成图文件不存在：' + image);
  const W = Math.max(256, Math.round(Number(width) || 720));
  const H = Math.max(256, Math.round(Number(height) || 1280));
  const MP = Math.min(2.5, Math.max(0.6, Number(megapixels) || 1.0));
  const text = (prompt && String(prompt).trim()) || DEFAULT_PROMPT;
  const sig = (typeof sigmas === 'string' && sigmas.trim()) || SIGMAS_9;

  const st = fs.statSync(image);
  const tag = crypto.createHash('sha1')
    .update(`${path.basename(image)}:${st.size}:${Math.round(st.mtimeMs)}|${text}|${MP}|${sig}`)
    .digest('hex').slice(0, 10);
  const name = `${prefix}_${tag}.png`;
  const outPath = path.join(outputsDir, name);
  const url = `${mediaBase}/${encodeURIComponent(name)}`;
  if (fs.existsSync(outPath)) return { path: outPath, url, cached: true, file: name };

  const wf = listWorkflows().find((w) => w.id === EDIT_WF);
  if (!wf) throw new Error(`找不到改图工作流：${EDIT_WF}`);

  const ui = JSON.parse(fs.readFileSync(wf.file, 'utf8'));
  const oi = await objectInfo();
  const first = toApiPrompt(ui, oi, {}).prompt;

  // 图片进 ComfyUI：走 HTTP 上传，input 目录由 ComfyUI 自己的启动参数决定。
  // 以前直接拷到本机 COMFY_INPUT 常量路径，ComfyUI 换过启动参数后那份拷贝它看不见，LoadImage 会 400。
  const inName = await copyToComfyInput(image);

  const patch = {};
  const put = (id, inputs) => { if (id) patch[id] = { ...(patch[id] || {}), ...inputs }; };

  // 三个 LoadImage 全都指向同一张合成图：主图进编码器，另两张只喂给被绕过的改写分支，
  // 让它们保持在合法文件上，避免「图片不存在」把整个 prompt 校验掉。
  Object.keys(first)
    .filter((id) => first[id] && first[id].class_type === 'LoadImage')
    .forEach((id) => put(id, { image: inName }));

  // 提示词：取「不以 # 开头的 PrimitiveStringMultiline」（#557 是系统提示词）
  const multiIds = Object.keys(first).filter((id) => first[id] && first[id].class_type === 'PrimitiveStringMultiline');
  const promptIdNode = multiIds.find((id) => !String(first[id].inputs.value || '').trimStart().startsWith('#')) || null;
  if (promptIdNode) put(promptIdNode, { value: text });
  const encId = nodeIdOf(first, 'TextEncodeQwenImage21');
  if (encId && !promptIdNode) put(encId, { prompt: text });
  // 原工作流把编码器的 vae 连到了「最终提示词预览」的输出（UI 里能跑，转 API 后 vae 会变成一段字符串，
  // 报 encode() argument 'encoding' must be str, not Tensor）。这里直接改接 VAELoader。
  const vaeId = nodeIdOf(first, 'VAELoader');
  if (encId && vaeId) patch[encId] = { ...(patch[encId] || {}), vae: [vaeId, 0] };

  const tgId = nodeIdOf(first, 'TextGenerate');
  if (tgId) put(tgId, { mtp: 'auto', max_length: 2048 });

  // 输出面积：跟目标画幅对齐（默认 1MP ≈ 750×1333，够 720P 视频）
  const scaleId = nodeIdOf(first, 'ImageScaleToTotalPixels');
  if (scaleId) put(scaleId, { megapixels: MP, multiple: 32 });
  const sigId = nodeIdOf(first, 'ManualSigmas');
  if (sigId) put(sigId, { sigmas: sig });
  const noiseId = nodeIdOf(first, 'RandomNoise');
  if (noiseId) put(noiseId, { noise_seed: Math.floor(seed) || 1 });
  const saveId = nodeIdOf(first, 'SaveImage');
  if (saveId) put(saveId, { filename_prefix: `stage_relit/${tag}` });

  const { prompt: apiPrompt, missing } = toApiPrompt(ui, oi, patch);
  if (missing && missing.length) throw new Error(`改图工作流缺少节点类：${missing.join(', ')}`);

  const sub = await comfyJson('/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: apiPrompt, client_id: `mvcanvas_relit_${tag}` }),
  });
  if (sub.node_errors && Object.keys(sub.node_errors).length) {
    throw new Error('重打光节点校验失败：' + JSON.stringify(sub.node_errors).slice(0, 400));
  }
  const promptId = sub.prompt_id;
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    await sleep(2000);
    let hist = {};
    try { hist = await comfyJson(`/history/${promptId}`); } catch { /* transient */ }
    const entry = hist[promptId];
    if (!entry) continue;
    if (entry.status && entry.status.status_str === 'error') {
      throw new Error('重打光执行失败：' + JSON.stringify(entry.status.messages || '').slice(0, 300));
    }
    if (!entry.outputs) continue;
    const outs = extractOutputs(entry);
    const img = outs.find((f) => /\.(png|jpg|jpeg|webp)$/i.test(f.filename) && f.type !== 'temp');
    if (!img) continue;
    const qs = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder || '', type: img.type || 'output' });
    let buf = null;
    try {
      const r = await fetch(`${COMFY_URL}/view?${qs}`, { signal: AbortSignal.timeout(120000) });
      if (r.ok) buf = Buffer.from(await r.arrayBuffer());
    } catch { /* 退回本地 output 目录 */ }
    if (!buf || buf.length < 1024) {
      const src = path.join(COMFY_OUTPUT, img.subfolder || '', img.filename);
      if (!fs.existsSync(src)) continue;
      buf = fs.readFileSync(src);
    }
    fs.mkdirSync(outputsDir, { recursive: true });
    fs.writeFileSync(outPath, buf);
    return { path: outPath, url, cached: false, file: name };
  }
  throw new Error('重打光超时（8 分钟没有出图）');
}

module.exports = { relightComposite, DEFAULT_PROMPT };
