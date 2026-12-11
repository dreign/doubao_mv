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
const { comfyJson, COMFY_INPUT, COMFY_OUTPUT, COMFY_URL, copyToComfyInput } = require('./workflow_lib.cjs');
const { relightComposite } = require('./relight.cjs');

const { pythonBin, ffmpegBin } = require('./bins.cjs');

const FFMPEG = ffmpegBin();
const PY = pythonBin();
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

/** 抠图模型：BEN2 > Inspyrenet > RMBG-2.0 > RMBG-1.4。
 *  BEN2 是发丝级（白纱、碎发、耳饰细边都能留住），RMBG-1.4 明显偏二值、边缘是刀切的，
 *  实测同一个素材换 BEN2，边缘彩边和断发少一截；节点不支持时按顺序退回。 */
const REMBG_MODELS = (process.env.COMFY_REMBG_MODEL || 'BEN2,Inspyrenet,RMBG-2.0,RMBG-1.4')
  .split(',').map((s) => s.trim()).filter(Boolean);

/**
 * 抠图：人物图先走 HTTP /upload/image 进 ComfyUI 真正的 input 目录，再提交。
 * 以前是直接 copyFileSync 到 COMFY_INPUT 这个本地常量路径——ComfyUI 换了启动参数（本机现在是 F:\comfyui）之后，
 * 那份拷贝落在旧目录，LoadImage 校验直接 400「Invalid image file: mvc_p_…」，整镜退回普通参考图（实测镜4）。
 * 返回 ComfyUI 侧的产物标识 {filename, subfolder}，由调用方用 /view 取回，不再猜 output 目录。
 */
async function cutout(personPath, tag, model = REMBG_MODELS[0]) {
  const upName = await copyToComfyInput(personPath);
  const graph = {
    1: { class_type: 'LoadImage', inputs: { image: upName } },
    2: {
      class_type: 'easy imageRemBg',
      inputs: { images: ['1', 0], rem_mode: model, image_output: 'Hide', save_prefix: 'mvc' },
    },
    3: { class_type: 'SaveImage', inputs: { images: ['2', 0], filename_prefix: `mvc_cut/comp_${tag}` } },
  };
  const sub = await comfyJson('/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: graph, client_id: `mvc_comp_${tag}` }),
  });
  if (sub && sub.node_errors && Object.keys(sub.node_errors).length) {
    const err = new Error('抠图节点校验失败：' + JSON.stringify(sub.node_errors).slice(0, 300));
    err.nodeErrors = true;
    throw err;
  }
  const promptId = sub.prompt_id;
  // 1080x1920 的大图 + BEN2 发丝级模型实测能跑到 170s 以上，180s 会卡在“刚好超时”这条线上反复失败；
  // 抠像结果按人物图哈希落盘（见 compositeStage），正常只会掏一次，放宽到 420s 更划算。
  const deadline = Date.now() + 420 * 1000;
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
      if (png) return { filename: png.filename, subfolder: png.subfolder || '' };
      throw new Error('抠图没有产出 PNG');
    }
  }
  throw new Error('抠图超时（180s）');
}

/** 定妆照改光：只改光，不动人。后面全片都从这张抠，所以光向统一、脸也统一。 */
const PERSON_RELIGHT_PROMPT =
  '保持<image1>中人物的脸型、五官、妆容、发型与发饰、服装、姿态完全不变，只重新打光：'
  + '改成一盏暖金色侧逆光从她左后方打来，沿着发丝边缘、肩线与白色衣料勾出一道暖边；'
  + '正面留一点柔和天光补亮面部，暗部染上淡淡的环境暖灰；'
  + '人物与背景的颗粒和锐度保持一致，轮廓边缘自然过渡。背景保持干净的中性灰，不增加任何元素，不改变构图与人物大小。';

async function relightPerson(person, outputsDir) {
  const st = fs.statSync(person);
  const ptag = crypto.createHash('sha1')
    .update(`${path.basename(person)}:${st.size}:${Math.round(st.mtimeMs)}`)
    .digest('hex').slice(0, 10);
  const name = `relitp_${ptag}.png`;
  const outPath = path.join(outputsDir, name);
  if (fs.existsSync(outPath)) return outPath;
  const r = await relightComposite({
    image: person, prompt: PERSON_RELIGHT_PROMPT, outputsDir, prefix: 'relitp', megapixels: 1.6,
  });
  return r.path;
}

/** 按 REMBG_MODELS 顺序试：只有「节点校验失败（模型没装）」才换下一个，运行期错误直接抛。 */
async function cutoutWithFallback(personName, tag) {
  let lastErr = null;
  for (const m of REMBG_MODELS) {
    try {
      return await cutout(personName, tag, m);
    } catch (e) {
      lastErr = e;
      if (!e.nodeErrors) throw e;
      console.warn('[composite] 抠图模型不可用，换下一个：', m);
    }
  }
  throw lastErr || new Error('抠图失败：没有可用的抠图模型');
}

/**
 * 合成一帧「人物站在背景舞台」的图。
 * @returns {Promise<{path:string,url:string,cached:boolean}>}
 */async function compositeStage({ person, bg, width, height, outputsDir, mediaBase = '/media/outputs', fgScale, relight, xoff = 0, keepProps = false }) {
  if (!person || !bg) throw new Error('缺少人物图或背景图');
  if (!fs.existsSync(person)) throw new Error('人物图文件不存在');
  if (!fs.existsSync(bg)) throw new Error('背景图文件不存在');

  const W = Math.max(256, Math.round(Number(width) || 1280));
  const H = Math.max(256, Math.round(Number(height) || 720));
  // 人物占画面高度的比例：舞台默认 0.9（演唱要看清脸）；巨物仙境给 0.7（人小、巨物大，才有压迫感）
  const SCALE = Math.min(0.95, Math.max(0.4, Number(fgScale) || 0.9));
  // 水平偏移（占画幅宽度比例）：故事画布的首帧/尾帧用它表达「走位」，
  // 首帧 -0.16、尾帧 +0.16 之类，同背景同人只挪位置 → 视频模型才有平滑位移可插值
  const XOFF = Math.max(-0.5, Math.min(0.5, Number(xoff) || 0));
  // 舞台光重打光默认开（STAGE_RELIGHT=0 或请求参数可关）：
  // 改的是「人物定妆照」这一张，按人缓存一次，全片所有镜共用同一张重打光后的人像——
  // 这样光向对上了，而且全片的脸是同一张，不会一镜一个样。每镜只多一次抠图，不再多跑改图。
  const wantRelight = relight === undefined ? String(process.env.STAGE_RELIGHT || '') === '1' : !!relight;
  const tag = cacheTag([person, bg], W, H) + `_${Math.round(SCALE * 100)}` + (XOFF ? `x${Math.round(XOFF * 100)}` : '') + (keepProps ? '_kp' : '');
  const outName = `stage_base_${tag}_${wantRelight ? 'v3' : 'v2'}.png`;
  const outPath = path.join(outputsDir, outName);
  const maskPath = path.join(outputsDir, `stage_base_${tag}_${wantRelight ? 'v3' : 'v2'}.mask.png`);
  if (fs.existsSync(outPath)) return { path: outPath, url: `${mediaBase}/${encodeURIComponent(outName)}`, cached: true };

  let personFile = person;
  if (wantRelight) {
    try {
      const relitPerson = await relightPerson(person, outputsDir);
      if (relitPerson && fs.existsSync(relitPerson)) personFile = relitPerson;
    } catch (e) {
      console.warn('[composite] 定妆照重打光失败，用原图继续：', String(e && e.message || e).slice(0, 200));
    }
  }

  fs.mkdirSync(outputsDir, { recursive: true });
  fs.mkdirSync(COMFY_INPUT, { recursive: true });
  // 抠像只跟「人物图本身」有关，与画幅/占比/偏移无关：以前这里用的是合成 tag（含 W/H/scale/kp），
  // 结果切一次 720P→1080P 就把抠像缓存全废掉，重抠一张大图直接顶到 180s 超时（实测）。
  // 现在输入名与抠像产物都只按人物图哈希命名，全片所有画幅共用一张抠像图。
  const pst = fs.statSync(personFile);
  const ptag = crypto.createHash('sha1')
    .update(`${path.basename(personFile)}:${pst.size}:${Math.round(pst.mtimeMs)}`)
    .digest('hex').slice(0, 10);
  // 不再往本地 COMFY_INPUT 常量路径拷图：cutout 会走 HTTP 上传，ComfyUI 的 input 目录由它自己决定。
  // 「保留原图道具」：素材是棚拍纯色底时改用「纯色底键控」整图抠（立杆/支架不会被判成背景），
  // 非纯色底（真实场景照）键控不可靠，Python 那边会自动退回这张抠像图。
  // 所以两条路都要先抠一次——抠像命中缓存时不会再跑模型。
  const cutCache = path.join(outputsDir, `cut_${ptag}.png`);
  let cut = cutCache;
  if (!fs.existsSync(cutCache)) {
    const png = await cutoutWithFallback(personFile, ptag);
    const qs = new URLSearchParams({ filename: png.filename, subfolder: png.subfolder || '', type: 'output' });
    const r = await fetch(`${COMFY_URL}/view?${qs}`, { signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error(`取抠图产物失败：HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 1024) throw new Error(`抠图产物太小：${buf.length}B`);
    fs.writeFileSync(cutCache, buf);
  }
  if (!fs.existsSync(cut)) throw new Error('抠图产物找不到：' + cut);

  const fgH = Math.round(H * SCALE);
  const yOff = 8;
  // 合成走 Python 的哑光精修链（预乘缩放、腐蚀羽化、边缘去污、环境光/落影/颗粒）；
  // Python 不在或脚本报错时退回 ffmpeg 的朴素 overlay，保证出图不中断。
  let done = false;
  try {
    const pyArgs = [
      path.join(__dirname, 'composite.py'),
      '--bg', bg, '--out', outPath,
      '--width', String(W), '--height', String(H),
      '--scale', String(SCALE), '--yoff', String(yOff), '--xoff', String(XOFF),
      '--mask', maskPath,
    ];
    if (keepProps) pyArgs.push('--whole', personFile, '--cut', cut);
    else pyArgs.push('--cut', cut);
    execFileSync(PY, pyArgs, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 150 * 1000 });
    done = fs.existsSync(outPath);
  } catch (e) {
    // 带上 python 的 stderr 末行：只留 200 字会被 traceback 头占满，看不到真正的报错行
    const err = e && e.stderr ? String(e.stderr) : String((e && e.message) || e);
    const tail = err.trim().split('\n').slice(-3).join(' | ').slice(-400);
    console.warn('[composite] python 链失败，退回 ffmpeg：', tail);
  }
  if (!done) {
    const xoffPx = Math.round(XOFF * W);
    const filter =
      `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}[bgd];`
      + `[1:v]scale=-1:${fgH}[fg];`
      + `[bgd][fg]overlay=(W-w)/2+${xoffPx}:H-h+${yOff}:format=auto`;
    execFileSync(FFMPEG, ['-y', '-i', bg, '-i', cut, '-filter_complex', filter, '-frames:v', '1', outPath], {
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 90 * 1000,
    });
  }
  if (!fs.existsSync(outPath)) throw new Error('ffmpeg 合成失败');
  return { path: outPath, url: `${mediaBase}/${encodeURIComponent(outName)}`, cached: false };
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
  // cutout 自己会上传（HTTP），产物也从 /view 取回来落到本地，不再依赖 COMFY_INPUT/OUTPUT 的本地路径
  const png = await cutout(person, `${tag}_g`);
  const cutPath = path.join(outputsDir, `cut_${tag}.png`);
  const qs = new URLSearchParams({ filename: png.filename, subfolder: png.subfolder || '', type: 'output' });
  const r = await fetch(`${COMFY_URL}/view?${qs}`, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`取抠图产物失败：HTTP ${r.status}`);
  fs.writeFileSync(cutPath, Buffer.from(await r.arrayBuffer()));
  const cut = cutPath;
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
