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
async function compositeStage({ person, bg, width, height, outputsDir, mediaBase = '/media/outputs' }) {
  if (!person || !bg) throw new Error('缺少人物图或背景图');
  if (!fs.existsSync(person)) throw new Error('人物图文件不存在');
  if (!fs.existsSync(bg)) throw new Error('背景图文件不存在');

  const W = Math.max(256, Math.round(Number(width) || 1280));
  const H = Math.max(256, Math.round(Number(height) || 720));
  const tag = cacheTag([person, bg], W, H);
  const name = `stage_base_${tag}.png`;
  const outPath = path.join(outputsDir, name);
  if (fs.existsSync(outPath)) return { path: outPath, url: `${mediaBase}/${encodeURIComponent(name)}`, cached: true };

  fs.mkdirSync(outputsDir, { recursive: true });
  fs.mkdirSync(COMFY_INPUT, { recursive: true });
  const pName = `mvc_${tag}_p${path.extname(person) || '.png'}`;
  fs.copyFileSync(person, path.join(COMFY_INPUT, pName));

  const cut = await cutout(pName, tag);
  if (!fs.existsSync(cut)) throw new Error('抠图产物找不到：' + cut);

  const fgH = Math.round(H * 0.9);
  const yOff = Math.round(H * 0.01);
  const filter =
    `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}[bgd];`
    + `[1:v]scale=-1:${fgH}[fg];`
    + `[bgd][fg]overlay=(W-w)/2:H-h+${yOff}:format=auto`;
  execFileSync(FFMPEG, ['-y', '-i', bg, '-i', cut, '-filter_complex', filter, '-frames:v', '1', outPath], {
    stdio: ['ignore', 'ignore', 'pipe'],
    timeout: 90 * 1000,
  });
  if (!fs.existsSync(outPath)) throw new Error('ffmpeg 合成失败');
  return { path: outPath, url: `${mediaBase}/${encodeURIComponent(name)}`, cached: false };
}

module.exports = { compositeStage };
