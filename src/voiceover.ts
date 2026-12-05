/** 口播画布的镜头规划：不再走「场景×动作」模板库，只做三件事——
 *  ① 中景半身（默认主镜，脸清楚、口型最重要）
 *  ② 全景全身（交代人、衣服、场地，身体带一点动作）
 *  ③ 产品特写（只拍手和产品，脸出画，做带货 B-roll）
 *
 *  规则：第 1 镜一定是半身（黄金三秒必须先给脸）；前 3 镜尽量三种都来一次；
 *  之后按 50% 半身 / 25% 全身 / 25% 产品特写加权，且相邻两镜不撞同一类。
 *  机位角度与摄影机运动由时间种子逐镜随机，保证同一条片子里机位不重复。
 *  没有产品参考图时产品特写降级成全身/半身（模型不会凭空编一个能对上口播的产品）。
 */
import type { Motion } from './motion';
import { SCENE_TEMPLATES, scenesOf } from './scenact';
import type { SceneTemplate } from './scenact';
import { WANGYUE_SCENES } from './wangyue';

export type VoKind = 'half' | 'full' | 'product';

export const VO_KIND_CN: Record<VoKind, string> = {
  half: '中景半身',
  full: '全景全身',
  product: '产品特写',
};

export const VO_KIND_TIP: Record<VoKind, string> = {
  half: '胸口以上，脸和口型占主体，口播主镜',
  full: '全身入画，交代人、服装与场地',
  product: '只拍手与产品，脸出画，盖口播 B-roll',
};

/** 口播画布默认提示词（全英文）。{story}=本镜镜头类型描述，{motion}=景别/角度/运动 */
export const DEFAULT_VOICE_PROMPT =
  'Reference image 1 is the only person in this shot: keep the exact same face shape, eyebrows, eyes, nose, lips and hairstyle, '
  + 'the face clearly lit and turned toward the camera, never turning away and never replaced by another person. '
  + 'The person is speaking directly to the camera as a host, lips moving in sync with the speech on the audio track, '
  + 'natural blinking, small head nods and one or two restrained hand gestures. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single locked shot with no cut and no scene change, '
  + 'the background stays the same room the whole time, clean frame with no subtitles, no logos, no overlay graphics. '
  + 'Photoreal cinematic, soft key light from the front, gentle falloff, subtle shallow depth of field.';

/** 勾了「随机换背景」时的主模板（全英文）。
 *  参考图是「只留人、贴纯灰底」的抠像图，所以灰底必须被明确宣布为占位、要被场景替换，
 *  否则模型会顺着灰底画出一间灰房；同时要写明落地、透视、接触阴影，避免人像贴纸一样浮在场景里。 */
export const DEFAULT_VOICE_PROMPT_SCENE =
  'Reference image 1 is the only person in this shot: keep the exact same face shape, eyebrows, eyes, nose, lips and hairstyle, '
  + 'the face clearly lit and turned toward the camera, never turning away and never replaced by another person. '
  + 'The flat grey backdrop behind the person is only a placeholder and must be completely replaced by the location described below: '
  + 'rebuild that whole location around the host, the person standing or seated inside it with correct scale, perspective and floor contact, '
  + 'a soft contact shadow under the body, the location readable on both sides of the frame and behind the person, '
  + 'no trace of the grey backdrop left anywhere in the frame. '
  + 'The person is speaking directly to the camera as a host, lips moving in sync with the speech on the audio track, '
  + 'natural blinking, small head nods and one or two restrained hand gestures. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single locked shot with no cut and no scene change; the location stays the same for the whole shot. '
  + 'Clean frame with no subtitles, no logos, no overlay graphics. '
  + 'Photoreal cinematic, key light motivated by the location itself, gentle falloff, subtle shallow depth of field.';

export const DEFAULT_VOICE_PROMPT_PRODUCT =
  'Reference image 2 is the product in this shot: keep its exact shape, colour, label text and material. '
  + 'This is a product insert with no face in frame — only the hands of the host from Reference image 1 enter from the side, '
  + 'turning the product so the label faces the camera, fingers relaxed and natural. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, no cut, no extra props, no on-screen text besides what is printed on the product itself. '
  + 'Photoreal commercial product cinematography, soft gradient background, controlled specular highlight, high detail.';

const HALF_SIZE = 'Medium close-up, framed from mid-chest up, shoulders filling the lower frame';
const FULL_SIZE = 'Full-body wide shot, whole body and feet inside the frame, some headroom and side space';
const PROD_SIZE = 'Macro close-up of the product, filling the frame, shallow depth of field';

/** 「产品入画」：半身/全身镜里也要带上产品（Reference image 2），而不是只在产品特写镜出现。
 *  刻意给出两个落位（手握 / 摆在身前台面），模型挑更像当前景别的一个；
 *  并强调「一个、真实比例、不重复、不悬空」——不写这几句它会贴两张标签或把产品做成道具板。 */
export const VOICE_PRODUCT_BEAT = 'Product placement: the product shown in Reference image 2 is physically present in this shot with the host — '
  + 'either held in one hand at chest height with the label turned toward the lens, or standing on the surface right in front of the host at correct real-world scale. '
  + 'Exactly one unit of it, sharp and readable, resting on something or gripped by fingers, never floating, never duplicated, never used as a graphic overlay.';

const ANGLES = [
  'eye level, straight-on to the face',
  'eye level, turned three-quarters toward the camera',
  'slightly low angle, looking a little up at the person',
  'slightly high angle, looking a little down',
  'eye level, off-centre framing with air on one side',
];

const MOVES = [
  'Locked-off tripod, no camera movement at all.',
  'Very slow push-in toward the person, no more than a few centimetres.',
  'Gentle handheld drift, tiny breathing movement.',
  'Slow lateral slide to the side, keeping the face centred.',
];

const PROD_MOVES = [
  'Locked-off macro shot, only the hands move.',
  'Slow arc around the product, keeping the label readable.',
  'Slow rack focus from the hands to the label, then hold.',
];

/** 确定性随机（同一时间种子复现同一套机位） */
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 口播画布「随机换背景」用的一条场景（只取场景模板，不搭动作） */
export interface VoScene {
  id: string;
  name: string;
  text: string;
  en: string;
  cat: string;
}

/**
 * 排 n 镜的背景：从 180 条场景里按**时间种子**洗牌逐镜发。
 *
 * 规则与场景×动作画布同口径：一轮以内每个场景只用一次；相邻两镜不撞同一场景；
 * 池子用完才回环（重新洗牌，并且保证新一轮第一镜不与上一镜重复）。
 * 传 cat 就只在这一类里抽（界面上的子类），不传＝全池 180 条。
 */
/** 望月仙境＝舞台画布那套三条场景线，作为口播背景的第 7 个选项（不走 180 条场景池） */
export const VOICE_SCENE_WANGYUE = 'wangyue';
export const WANGYUE_LINE_COUNT = WANGYUE_SCENES.length;

/** 望月仙境的场景句：一条线锚句 + 8 层子元素各抽一个（不含「水墨画」画风句，
 *  口播成品是写实人物，画风锚句会把人带成插画）。 */
function wangyueSceneAt(seed: number, avoid?: string) {
  let scene = WANGYUE_SCENES[Math.abs(Math.floor(seed)) % WANGYUE_SCENES.length];
  if (avoid && scene.id === avoid) {
    const others = WANGYUE_SCENES.filter((s) => s.id !== avoid);
    if (others.length) {
      const rand = mulberry32((seed ^ 0x27d4eb2f) >>> 0);
      scene = others[Math.floor(rand() * others.length) % others.length];
    }
  }
  const rand = mulberry32((seed ^ 0x85ebca6b) >>> 0);
  const parts = scene.layers.map((l) => l.opts[Math.floor(rand() * l.opts.length) % l.opts.length]);
  const en = `${scene.anchor}. ${parts.join(', ')}. `
    + 'Surreal Chinese mythological production design, colossal man-made and natural structures, '
    + 'cinematic volumetric light through mist, epic scale, no modern objects, no crowd.';
  return { scene, en };
}

function planWangyueScenes(n: number, seed: number): VoScene[] {
  const out: VoScene[] = [];
  let prev = '';
  for (let i = 0; i < n; i += 1) {
    const { scene, en } = wangyueSceneAt((seed + i * 7919) >>> 0, prev || undefined);
    prev = scene.id;
    out.push({ id: `wy_${scene.id}_${i}`, name: `望月仙境 · ${scene.cn}`, text: scene.cn, en, cat: VOICE_SCENE_WANGYUE });
  }
  return out;
}

export function planVoiceScenes(n: number, seed: number, cat?: string): VoScene[] {
  const count = Math.max(0, Math.floor(n) || 0);
  if (!count) return [];
  if (cat === VOICE_SCENE_WANGYUE) return planWangyueScenes(count, seed);
  const pool: SceneTemplate[] = cat ? scenesOf(cat) : SCENE_TEMPLATES;
  if (!pool.length) return [];
  const rand = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const out: VoScene[] = [];
  let prev = '';
  let round = 0;
  while (out.length < count && round < 60) {
    const deck = pool.slice();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    // 新一轮如果第一项和上一镜撞了，和后面换一下
    if (deck.length > 1 && deck[0].id === prev) [deck[0], deck[1]] = [deck[1], deck[0]];
    for (const s of deck) {
      if (out.length >= count) break;
      out.push({ id: s.id, name: s.name, text: s.text, en: s.en, cat: s.cat });
      prev = s.id;
    }
    round += 1;
  }
  return out;
}

/** 场景前缀（写进 {story} 的那一句，全英文） */
export const voSceneEn = (s?: VoScene | null) => (s ? `Setting: ${s.en}.` : '');

export interface VoShotPlan {
  kind: VoKind;
  cn: string;
  /** 写进提示词 {story} 的镜头类型描述（英文） */
  en: string;
  /** 写进 {motion} 的景别/角度/运动 */
  motion: Motion;
}

function motionFor(kind: VoKind, rand: () => number, n: number): Motion {
  const pick = (arr: string[]) => arr[Math.floor(rand() * arr.length) % arr.length];
  if (kind === 'product') {
    const move = pick(PROD_MOVES);
    return {
      label: `产品特写 · ${move.split(',')[0].replace(/\.$/, '')}`,
      text: `${PROD_SIZE}, ${pick(['top-down looking at the product', 'eye level with the product', 'slightly low angle'])}. ${move}`,
      size: PROD_SIZE, angle: '', move,
    };
  }
  const size = kind === 'full' ? FULL_SIZE : HALF_SIZE;
  const angle = pick(ANGLES);
  const move = pick(MOVES);
  const cn = kind === 'full' ? '全身' : '半身';
  return {
    label: `${cn} · 机位${n % 2 ? 'A' : 'B'}`,
    text: `${size}, ${angle}. ${move}`,
    size, angle, move,
  };
}

function enFor(kind: VoKind, sceneOn = false): string {
  if (kind === 'product') {
    return 'The shot cuts to a product insert: the product sits on a clean surface, the host hands enter and turn it so the label reads toward the camera, '
      + 'the host keeps talking off-screen, no face and no eyes in this frame.';
  }
  if (kind === 'full') {
    return `The camera pulls back to the whole body: the host stands ${sceneOn ? 'inside this location' : 'in the same room'}, weight on one leg, one hand moving with the sentence while the other stays at the waist, `
      + `clothes and shoes fully visible, ${sceneOn ? 'the location fully readable behind and on both sides' : 'the room readable behind'}.`;
  }
  return 'The camera stays on a medium close-up of the host speaking: shoulders and chest in frame, eyes on the lens, '
    + 'small nods on stressed words, one hand rising into the lower part of the frame for emphasis.';
}

/** 单镜换机位（口播画布）：镜头类型不变，只重掷角度与摄影机运动 */
export function voiceMotionFor(kind: VoKind, seed: number): Motion {
  return motionFor(kind, mulberry32(seed >>> 0), (seed >>> 0) % 7 + 1);
}

/** 镜头类型模式：auto＝三档加权随机（默认）；half/full/product＝整条统一一种景别 */
export type VoKindMode = 'auto' | VoKind;

/** n 镜的口播镜头表：auto 时第 1 镜必半身、前 3 镜尽量不重样、之后加权轮换；
 *  选了固定档位就整条统一（产品特写但没接产品图时降级成半身）。
 *  sceneOn=true 时（随机换背景）全身镜的措辞改成「在这个场景里」而不是「在同一个房间」。 */
export function planVoiceShots(n: number, seed: number, hasProduct: boolean, sceneOn = false, mode: VoKindMode = 'auto'): VoShotPlan[] {
  const rand = mulberry32(seed >>> 0);

  if (mode !== 'auto') {
    const forced: VoKind = mode === 'product' && !hasProduct ? 'half' : mode;
    const fixed: VoKind[] = Array.from({ length: n }, () => forced);
    return fixed.map((kind, i) => ({
      kind,
      cn: VO_KIND_CN[kind],
      en: enFor(kind, sceneOn),
      motion: motionFor(kind, rand, i + 1),
    }));
  }

  const types: VoKind[] = hasProduct ? ['half', 'full', 'product'] : ['half', 'full'];
  const pool: VoKind[] = hasProduct ? ['half', 'half', 'full', 'product'] : ['half', 'half', 'half', 'full'];

  // 前 3 镜：半身开场，其余类型洗牌后依次补上（不重样）
  const opening: VoKind[] = ['half'];
  const rest = types.filter((k) => k !== 'half');
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  opening.push(...rest);

  const kinds: VoKind[] = [];
  for (let i = 0; i < n; i++) {
    if (i < opening.length) { kinds.push(opening[i]); continue; }
    let k = pool[Math.floor(rand() * pool.length) % pool.length];
    if (k === kinds[i - 1]) k = 'half';           // 相邻不撞同一类
    kinds.push(k);
  }

  return kinds.map((kind, i) => ({
    kind,
    cn: VO_KIND_CN[kind],
    en: enFor(kind, sceneOn),
    motion: motionFor(kind, rand, i + 1),
  }));
}
