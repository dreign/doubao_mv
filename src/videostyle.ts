/**
 * 🎞 视频风格（场景×动作画布 / 舞台画布共用）。
 *
 * 选中风格后，人物与背景同时转成同一套视觉语言——不是给画面加个滤镜，
 * 而是把「皮肤/衣料/建筑/光」的渲染规则整体换掉（所以每个 en 都同时约束人物与环境）。
 *
 * 随机模式用时间戳种子：每次拆镜都是新的一套；
 * 前三镜强制三种不同风格（避免开头三镜长一个样），之后随机但相邻不撞。
 */

import { motionRand, shuffle } from './motion';

export type VideoStyle = { id: string; cn: string; en: string };

export const VIDEO_STYLES: VideoStyle[] = [
  {
    id: 'cinema', cn: '院线电影写实',
    en: 'Shot as a theatrical live-action feature: photoreal skin with visible pores and fine vellus hair, real fabric weave and stitching, physically accurate bounce light, anamorphic lens flare, shallow depth of field, film grain, no stylisation and no illustration.',
  },
  {
    id: 'papercut', cn: '国风剪纸动画',
    en: 'Rendered as Chinese paper-cut animation in the spirit of "Yao-Chinese Folktales": every figure and every building built from flat layered paper shapes with visible fibre edges and hand-cut contours, translucent rice-paper texture, limited palette of vermilion, ink black and old gold, stop-motion jitter and paper shadow.',
  },
  {
    id: 'inkwash', cn: '水墨写意动画',
    en: 'Rendered as Chinese ink-wash animation: figures and scenery described with wet brush strokes and ink bleed on xuan paper, edges dissolving into wash, minimal colour apart from one or two vermilion or indigo accents, large areas of unpainted paper as negative space, animated brush texture.',
  },
  {
    id: 'gongbi', cn: '工笔国风动画',
    en: 'Rendered as Chinese gongbi fine-line animation: ultra-thin even ink outlines, mineral pigments layered flat and translucent (azurite, malachite, cinnabar), silk-ground texture, every hair and every tile drawn individually, decorative precision rather than painterly looseness.',
  },
  {
    id: 'shadow', cn: '皮影动画',
    en: 'Rendered as Chinese shadow-puppet animation: figures and architecture reduced to jointed leather silhouettes seen against a lit screen, translucent dyed hide in amber and deep red, visible rivets and cut-out patterns, warm backlight blooming through the material, slight mechanical articulation.',
  },
  {
    id: 'ghibli', cn: '吉卜力手绘水彩',
    en: 'Rendered as hand-painted watercolour animation in the Studio Ghibli tradition: soft gouache backgrounds with visible paper tooth, gentle cel-shaded characters with warm skin tones, natural greens and sky blues, fluffy cumulus clouds, nostalgic diffused daylight, no hard digital edges.',
  },
  {
    id: 'cel', cn: '赛璐璐日系动画',
    en: 'Rendered as 1990s Japanese cel animation: crisp black line art, flat cel paint with hard two-tone shadows, saturated but slightly faded colour, painted background art with soft airbrush gradients, occasional registration flicker of film, anime key-light highlights in the hair.',
  },
  {
    id: 'hkfilm', cn: '港风复古胶片',
    en: 'Rendered as a 1990s Hong Kong film print: heavy 35mm grain, halation around highlights, pushed warm-magenta shadows and cyan highlights, slightly soft lenses, neon signs blooming, smoke and dust in the beam, printed-in contrast and gate weave.',
  },
  {
    id: 'noir', cn: '黑色电影',
    en: 'Rendered as film-noir black and white: hard single-source key light, deep black shadows cutting the frame into shapes, venetian-blind and railing patterns, wet reflective ground, smoke in the beam, silver-gelatin tonality, almost no colour at all.',
  },
  {
    id: 'vhs', cn: 'VHS 复古录像',
    en: 'Rendered as an 1980s VHS recording: soft low-resolution scanlines, chroma bleed and colour fringing on edges, tape noise and dropout lines, timestamp-free but with tracking wobble, blown highlights, slightly washed contrast, interlaced motion.',
  },
  {
    id: 'clay', cn: '黏土定格动画',
    en: 'Rendered as clay stop-motion: everything sculpted from plasticine with visible thumbprints and tool marks, matte waxy surfaces, slight fingerprints in the paint, tiny frame-to-frame jitter, miniature practical lighting, shallow tabletop depth of field.',
  },
  {
    id: 'pixar', cn: '皮克斯 3D 卡通',
    en: 'Rendered as a modern 3D animated feature: appealing stylised proportions, subsurface-scattered skin with soft rim light, physically based cloth and hair groom, cinematic global illumination, expressive but believable faces, clean family-film colour grade.',
  },
  {
    id: 'lowpoly', cn: 'Low Poly 低多边形',
    en: 'Rendered as low-polygon 3D art: visible flat triangular facets across skin, cloth and architecture, hard-edged shading with no smoothing, limited colour palette per facet, geometric abstraction of mountains and clouds, minimal texture detail.',
  },
  {
    id: 'pixel', cn: '像素动画',
    en: 'Rendered as pixel art: a strict low-resolution grid with hand-placed pixels, limited indexed palette, dithering gradients, sprite-style characters and tile-based scenery, crisp edges and no anti-aliasing, 16-bit era animation timing.',
  },
  {
    id: 'steampunk', cn: '蒸汽朋克',
    en: 'Rendered in steampunk language: brass, copper and riveted iron everywhere, exposed gears and pressure gauges, steam venting from joints, leather and canvas clothing with buckles and goggles, warm gaslight and amber glow, soot-darkened metal, Victorian industrial ornament on every surface.',
  },
  {
    id: 'cyberpunk', cn: '赛博朋克',
    en: 'Rendered as cyberpunk: wet reflective surfaces, dense neon signage in magenta and cyan, volumetric haze and rain, chrome and carbon-fibre implants, holographic interfaces, harsh practical light sources, deep blacks with clipped neon highlights, anamorphic streaks.',
  },
  {
    id: 'ukiyoe', cn: '浮世绘版画',
    en: 'Rendered as Japanese ukiyo-e woodblock print: bold carved outlines, flat areas of indigo, Prussian blue and vermilion, visible woodgrain and paper fibre, bokashi gradient skies, decorative cloud and wave patterns, slight misregistration between colour blocks.',
  },
  {
    id: 'oilpaint', cn: '油画笔触动画',
    en: 'Rendered as animated oil painting: thick impasto brush strokes visible in skin, fabric and sky, wet-on-wet blending, canvas weave showing through thin passages, rich glazed shadows, edges that smear and re-form between frames.',
  },
  {
    id: 'dali', cn: '超现实达利',
    en: 'Rendered as Dalí-esque surrealism: melting and elongated forms, objects draped over impossible supports, dreamlike empty plains with a low horizon, hyper-detailed rendering of impossible anatomy, cold luminous sky, long impossible shadows.',
  },
  {
    id: 'comic', cn: '美式漫画分镜',
    en: 'Rendered as American comic-book art: heavy black ink contours, cross-hatched shadows, halftone dot shading in the mid-tones, flat superhero palette with one dominant accent colour, dynamic foreshortening, ink-splatter texture.',
  },
  {
    id: 'mg', cn: 'MG 动态图形',
    en: 'Rendered as motion-graphics design: flat vector shapes and clean geometric solids, bold limited palette on a solid ground, no texture or grain, precise easing and rhythmic motion, infographic clarity, shapes wiping and scaling in on the beat.',
  },
  {
    id: 'docu', cn: '纪录片纪实',
    en: 'Rendered as observational documentary footage: available light only, handheld micro-shake, natural imperfect framing, honest skin texture and sweat, muted realistic colour, no stylised grading, slight lens breathing, real-world clutter left in frame.',
  },
  {
    id: 'studio', cn: '商业广告影棚',
    en: 'Rendered as a high-end commercial studio shoot: seamless controlled backdrop, large soft key with clean rim separation, flawless retouched skin and fabric, glossy specular highlights, immaculate set dressing, saturated brand-friendly colour, zero grain.',
  },
  {
    id: 'toon3d', cn: '三渲二动画',
    en: 'Rendered as 3D-to-2D toon shading: cel-banded lighting on 3D geometry, crisp inverted-hull outlines, flat albedo with hand-painted shadow maps, anime-style eyes and hair highlights, clean graphic background art with painted clouds.',
  },
  {
    id: 'pastel', cn: '粉彩手绘',
    en: 'Rendered as soft pastel drawing: chalky pigment on toned paper, visible tooth and smudging, feathered edges, low-saturation milky palette of rose, sage and powder blue, gentle bloom of light, no hard lines anywhere.',
  },
  {
    id: 'glass', cn: '琉璃光雕',
    en: 'Rendered as illuminated glass sculpture: translucent cast glass and crystal forming figures and architecture, internal caustics and refracted colour, edge-lit fibre glow, frosted and polished surfaces, dark void background with light travelling inside the material.',
  },
  {
    id: 'bio', cn: '生物共生概念艺术',
    en: 'Rendered as bio-symbiotic concept art: organic grown architecture of bone, shell and mycelium fused with the human figure, bioluminescent veins and spore clouds, wet membrane surfaces, soft internal glow, muted earth palette with cyan and amber light, plausible alien biology.',
  },
];

export const STYLE_MARK = 'Rendering style:';

export function styleById(id?: string): VideoStyle | undefined {
  if (!id) return undefined;
  return VIDEO_STYLES.find((s) => s.id === id);
}

/** 去掉提示词里已有的风格句（改风格/关风格时先剥再拼，避免叠加好几条） */
export function stripStyle(prompt: string): string {
  return String(prompt || '')
    .replace(/\n?Rendering style:[^\n]*/g, '')
    .replace(/\n?Style lock:[^\n]*/g, '')
    .trimEnd();
}

/** 开风格前先拆掉基础提示词里和风格打架的词（实测：「photoreal / 电影级 / 8K 细节」会把剪纸、像素压回写实） */
function neutralise(base: string): string {
  return base
    .replace(/Photoreal concert film/gi, 'Concert film')
    .replace(/\bphotoreal\b/gi, '')
    .replace(/cinematic grading/gi, '')
    .replace(/cinematic/gi, '')
    .replace(/8K detail/gi, 'fine detail')
    .replace(/Surreal Chinese fantasy rendering/gi, 'Chinese fantasy rendering')
    .replace(/volumetric light through mist/gi, 'light through mist')
    // 望月仙境自带的画风锚句会和风格打架（"ink-wash / oil painting" 压在皮影、像素上会直接滑回写实）
    .replace(/Chinese ink-wash and classical oil painting hybrid/gi, '')
    .replace(/ink-wash/gi, '')
    .replace(/oil painting/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .trim();
}

/** 把风格句拼到提示词里：放在最前面（H3 对开头权重最高），末尾再压一条 Style lock 防止滑回写实 */
export function applyStyle(prompt: string, styleId?: string): string {
  const s = styleById(styleId);
  if (!s) return stripStyle(prompt);
  const base = neutralise(stripStyle(prompt));
  return `${STYLE_MARK} ${s.en}\n${base}\nStyle lock: every surface in this frame — the singer's skin, hair and clothing, the architecture, the sky and the light — is rendered in that medium and nothing else, overriding any photoreal or generic CG wording above; no mixed styles, no photoreal fallback.`;
}

/**
 * 排 n 镜的风格。
 *  - forcedId 指定了具体风格：整片统一用它（写实默认）；
 *  - forcedId 为空 = 随机模式：前三镜抽三种不同风格，之后随机但避免与前一镜重复；
 *  - 种子由调用方给（拆镜时用时间戳），所以每次「拆镜」都是一套新风格组合。
 */
export function planVideoStyles(n: number, seed: number, forcedId = ''): VideoStyle[] {
  const count = Math.max(1, Math.floor(n) || 1);
  if (forcedId) {
    const one = styleById(forcedId);
    return Array.from({ length: count }, () => one || VIDEO_STYLES[0]);
  }
  const rand = motionRand(seed);
  const out: VideoStyle[] = [];
  const head = shuffle(VIDEO_STYLES, rand); // 前 3 镜先拿三种不同风格
  for (let i = 0; i < count; i++) {
    if (i < 3) { out.push(head[i]); continue; }
    const prev = out[i - 1]?.id;
    const prev2 = out[i - 2]?.id;
    const cand = VIDEO_STYLES.filter((s) => s.id !== prev && s.id !== prev2);
    out.push(cand[Math.floor(rand() * cand.length) % cand.length]);
  }
  return out;
}
