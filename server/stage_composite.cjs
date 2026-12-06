// stage_composite.cjs — 「背景合成」：把人物从原图抠出来，按舞台比例贴进用户给的背景图里，
// 得到一张「人已经站在这个场地里」的合成图，再交给视频模型。
// 为什么必须这么做：H3 ref2v 的 ref_images 只当「参考对象」，没有场景权重参数，
// 单靠 ref_image_1 传背景，模型会自己编一个舞台（实测过）。只有把场地写进像素里才真的用得上。
//
// 流程：ComfyUI(easy imageRemBg / RMBG-1.4 本地模型) → 抠图 PNG → ffmpeg 缩放+贴底居中 → 输出 PNG
// 产物按 (人物图 + 背景图 + 画幅) 哈希缓存，同一套素材重跑不重复合成。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { comfyJson, COMFY_INPUT, COMFY_OUTPUT } = require('./workflow_lib.cjs');

const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';
const PY = process.env.PYTHON_BIN || 'python';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cacheTag(files, w, h) {
  const h1 = crypto.createHash('sha1');
  for (const f of files) {
    try {
      const st = fs.statSync(f);
      h1.update(`${path.basename(f)}:${st.size}:${Math.round(st.mtimeMs)};`);
    } catch {
      h1.update(`${f};`);
    }
  }
  h1.update(`${w}x${h}`);
  return h1.digest('hex').slice(0, 10);
}

async function cutout(personName, tag) {
  const graph = {
    1: { class_type: 'LoadImage', inputs: { image: personName } },
    2: {
      class_type: 'easy imageRemBg',
      inputs: { images: ['1', 0], rem_mode: 'RMBG-1.4', image_output: 'Hide', save_prefix: 'mvc' },
    },
    3: { class_type: 'SaveImage', inputs: { images: ['2', 0], filename_prefix: `mvc_cut/comp_${tag}` } },
  };
  const sub = await comfyJson('/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: graph, client_id: `mvc_comp_${tag}` }),
  });
  if (sub && sub.node_errors && Object.keys(sub.node_errors).length) {
    throw new Error('抠图节点校验失败：' + JSON.stringify(sub.node_errors).slice(0, 300));
  }
  const promptId = sub.prompt_id;
  const deadline = Date.now() + 180 * 1000;
  while (Date.now() < deadline) {
    await sleep(1500);
    let hist = {};
    try {
      hist = await comfyJson(`/history/${promptId}`);
    } catch {
      /* transient */
    }
    const entry = hist[promptId];
    if (!entry || !entry.status) continue;
    if (entry.status.status_str === 'error') {
      const msg = (entry.status.messages || [])
        .map((m) => (Array.isArray(m) ? m[1] : m))
        .find((d) => d && d.exception_message);
      throw new Error('抠图失败：' + String(msg?.exception_message || '未知错误').slice(0, 300));
    }
    if (entry.status.completed || entry.status.status_str === 'success') {
      const found = [];
      const walk = (v) => {
        if (!v || typeof v !== 'object') return;
        if (Array.isArray(v)) return v.forEach(walk);
        if (typeof v.filename === 'string') found.push(v);
        else Object.values(v).forEach(walk);
      };
      walk(entry.outputs || {});
      const png = found.find((f) => /\.png$/i.test(f.filename));
      if (png) return path.join(COMFY_OUTPUT, png.subfolder || '', png.filename);
      throw new Error('抠图没有产出 PNG');
    }
  }
  throw new Error('抠图超时（180s）');
}

/**
 * 合成一帧「人物站在背景舞台」的图。
 * @returns {Promise<{path:string,url:string,cached:boolean}>}
 */
async function compositeStage({ person, bg, width, height, outputsDir, mediaBase = '/media/outputs', fgScale }) {
  if (!person || !bg) throw new Error('缺少人物图或背景图');
  if (!fs.existsSync(person)) throw new Error('人物图文件不存在');
  if (!fs.existsSync(bg)) throw new Error('背景图文件不存在');

  const W = Math.max(256, Math.round(Number(width) || 1280));
  const H = Math.max(256, Math.round(Number(height) || 720));
  // 人物占画面高度的比例：舞台默认 0.9（演唱要看清脸）；巨物仙境给 0.7（人小、巨物大，才有压迫感）
  const SCALE = Math.min(0.95, Math.max(0.4, Number(fgScale) || 0.9));
  const tag = cacheTag([person, bg], W, H) + `_${Math.round(SCALE * 100)}`;
  const name = `stage_base_${tag}_v2.png`;
  const outPath = path.join(outputsDir, name);
  if (fs.existsSync(outPath)) return { path: outPath, url: `${mediaBase}/${encodeURIComponent(name)}`, cached: true };

  fs.mkdirSync(outputsDir, { recursive: true });
  fs.mkdirSync(COMFY_INPUT, { recursive: true });
  const pName = `mvc_${tag}_p${path.extname(person) || '.png'}`;
  fs.copyFileSync(person, path.join(COMFY_INPUT, pName));

  const cut = await cutout(pName, tag);
  if (!fs.existsSync(cut)) throw new Error('抠图产物找不到：' + cut);

  const fgH = Math.round(H * SCALE);
  const yOff = 8;
  // 合成走 Python 的哑光精修链（预乘缩放、腐蚀羽化、边缘去污、环境光/落影/颗粒）；
  // Python 不在或脚本报错时退回 ffmpeg 的朴素 overlay，保证出图不中断。
  let done = false;
  try {
    execFileSync(PY, [
      path.join(__dirname, 'composite.py'),
      '--cut', cut, '--bg', bg, '--out', outPath,
      '--width', String(W), '--height', String(H),
      '--scale', String(SCALE), '--yoff', String(yOff),
    ], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 150 * 1000 });
    done = fs.existsSync(outPath);
  } catch (e) {
    console.warn('[composite] python 链失败，退回 ffmpeg：', String(e && e.message || e).slice(0, 200));
  }
  if (!done) {
    const filter =
      `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}[bgd];`
      + `[1:v]scale=-1:${fgH}[fg];`
      + `[bgd][fg]overlay=(W-w)/2:H-h+${yOff}:format=auto`;
    execFileSync(FFMPEG, ['-y', '-i', bg, '-i', cut, '-filter_complex', filter, '-frames:v', '1', outPath], {
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 90 * 1000,
    });
  }
  if (!fs.existsSync(outPath)) throw new Error('ffmpeg 合成失败');
  return { path: outPath, url: `${mediaBase}/${encodeURIComponent(name)}`, cached: false };
}

/**
 * 只抠人物、贴到纯灰底上（口播画布「随机换背景」用）。
 *
 * 为什么要垫一层灰底而不是直接给透明 PNG：
 *  1. LoadImage → VAE 拿到的其实是 RGB，透明区会被当成黑块，模型很容易顺着黑块画出一间黑房；
 *  2. 纯灰是「无场景信息」的中性底，提示词里的场景描述才不会被参考图里的墙、桌、灯带跑；
 *  3. 灰底也让景别判断稳定（半身/全身都只有人，没有原图构图在拉镜头）。
 * 产物按人物图 + 画幅哈希缓存，同一个人只抠一次。
 * @returns {Promise<{path:string,url:string,cached:boolean}>}
 */
async function cutoutOnGray({ person, width, height, outputsDir, mediaBase = '/media/outputs', gray = '0x6e6e6e' }) {
  if (!person) throw new Error('缺少人物图');
  if (!fs.existsSync(person)) throw new Error('人物图文件不存在');
  const W = Math.max(256, Math.round(Number(width) || 608));
  const H = Math.max(256, Math.round(Number(height) || 1056));
  const tag = cacheTag([person], W, H);
  const name = `vocut_${tag}.png`;
  const outPath = path.join(outputsDir, name);
  if (fs.existsSync(outPath)) return { path: outPath, url: `${mediaBase}/${encodeURIComponent(name)}`, cached: true };

  fs.mkdirSync(outputsDir, { recursive: true });
  fs.mkdirSync(COMFY_INPUT, { recursive: true });
  const pName = `mvc_${tag}_p${path.extname(person) || '.png'}`;
  fs.copyFileSync(person, path.join(COMFY_INPUT, pName));

  const cut = await cutout(pName, `${tag}_g`);
  if (!fs.existsSync(cut)) throw new Error('抠图产物找不到：' + cut);

  const fgH = Math.round(H * 0.94);
  const filter =
    `color=c=${gray}:s=${W}x${H}[bgd];`
    + `[0:v]scale=-1:${fgH}:force_original_aspect_ratio=decrease[fg];`
    + `[bgd][fg]overlay=(W-w)/2:H-h:format=auto,format=rgb24`;
  execFileSync(FFMPEG, ['-y', '-i', cut, '-filter_complex', filter, '-frames:v', '1', outPath], {
    stdio: ['ignore', 'ignore', 'pipe'],
    timeout: 90 * 1000,
  });
  if (!fs.existsSync(outPath)) throw new Error('ffmpeg 灰底合成失败');
  return { path: outPath, url: `${mediaBase}/${encodeURIComponent(name)}`, cached: false };
}

module.exports = { compositeStage, cutoutOnGray };
