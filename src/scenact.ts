/**
 * 🎬 场景 × 动作模板库（「场景×动作画布」专用）。
 *
 * 两套独立的模板池，各 6 个类别、每类 30 条：
 *  - 场景：只写「看得见的东西」（3 个空间锚点 + 材质 + 光位方向），
 *    按 01 §2.5 不写时段光，按 motion.ts 的实测结论不写「字幕/水印/入画」这类会被画成文字的词。
 *  - 动作：每条只有一次决意动作（一记劈、一次跳、一次开大），
 *    按 04 §2/§3 写清「起手 → 力/能量的路径 → 身体或环境的反作用」，不在一条镜头里塞两个攻防。
 *
 * 抽取规则（尽量不重复）：
 *  1. 可以在**某一个类别里**随机（sceneCat / actionCat），也可以**全池**随机；
 *  2. 一轮以内每个场景、每个动作各用一次，相邻两镜不撞场景、不撞动作；
 *  3. 同一对组合整片不重复，组合用尽才允许回环；
 *  4. 同一个 seed 排出同一套组合，便于复现与断点续跑。
 *
 * 提示词口径（`豆包短剧工厂/docs/规范`）：交给 H3 的文本**全英文**（02 §0 铁律：中文会被当台词念出来），
 * 中文只用于界面浏览。英文模板见 DEFAULT_SCENEACT_PROMPT。
 */

import { motionRand, shuffle, MOTION_SIZE, MOTION_ANGLE, MOTION_MOVE, type Motion } from './motion';
import type { ActionTemplate, Category, SceneTemplate, SizeHint } from './scenact/meta';
import { SCENES_SPACE } from './scenact/scenes.space';
import { SCENES_MYTH } from './scenact/scenes.myth';
import { SCENES_SURREAL } from './scenact/scenes.surreal';
import { SCENES_EARTH } from './scenact/scenes.earth';
import { SCENES_LANDMARK } from './scenact/scenes.landmark';
import { SCENES_URBAN } from './scenact/scenes.urban';
import { ACTIONS_DANCE } from './scenact/actions.dance';
import { ACTIONS_VOCAL } from './scenact/actions.vocal';
import { ACTIONS_FACE } from './scenact/actions.face';
import { ACTIONS_MARTIAL } from './scenact/actions.martial';
import { ACTIONS_XIANXIA } from './scenact/actions.xianxia';
import { ACTIONS_HERO } from './scenact/actions.hero';
import { ACTIONS_CINEMA } from './scenact/actions.cinema';
import { ACTIONS_STAGE } from './scenact/actions.stage';

export { SCENE_CATEGORIES, ACTION_CATEGORIES } from './scenact/meta';
export type { SceneTemplate, ActionTemplate, Category } from './scenact/meta';

export const SCENE_TEMPLATES: SceneTemplate[] = [
  ...SCENES_SPACE, ...SCENES_MYTH, ...SCENES_SURREAL,
  ...SCENES_EARTH, ...SCENES_LANDMARK, ...SCENES_URBAN,
];

export const ACTION_TEMPLATES: ActionTemplate[] = [
  ...ACTIONS_VOCAL, ...ACTIONS_FACE, ...ACTIONS_DANCE, ...ACTIONS_MARTIAL, ...ACTIONS_XIANXIA,
  ...ACTIONS_HERO, ...ACTIONS_CINEMA, ...ACTIONS_STAGE,
];

/** 抽取池：不传类别＝全池 */
export const scenesOf = (cat?: string): SceneTemplate[] =>
  cat ? SCENE_TEMPLATES.filter((s) => s.cat === cat) : SCENE_TEMPLATES;
/** 抽取池：不传类别＝全池；'vocal+dance'＝只抽「歌手身段 + 舞蹈律动」（双人对唱的默认池，
 *  对唱是同框演唱，抽到擒拿/拔枪/霹雳舞定格这类单人大动作会各自对着空气打） */
export const actionsOf = (cat?: string): ActionTemplate[] =>
  cat === 'vocal+dance' ? [...ACTIONS_VOCAL, ...ACTIONS_DANCE]
    : cat ? ACTION_TEMPLATES.filter((a) => a.cat === cat) : ACTION_TEMPLATES;

/** 某一类里有几条（界面 chip 上的计数） */
export const countScenes = (cat?: string) => scenesOf(cat).length;
export const countActions = (cat?: string) => actionsOf(cat).length;

/** 时间戳种子：取毫秒时间截的末 9 位。
 *  写死的常量种子会让每次拆镜都抽出同一套顺序（模板库再大也只看得到开头那几组），
 *  所以拆镜、重抽一律现取一个时间种子；末 9 位落在 1e9 以内，ComfyUI 的 noise_seed 直接吃。 */
export const freshSeed = (): number => Number(String(Date.now()).slice(-9));

export type PickOptions = {
  /** 只在这个场景类别里随机；空＝全池 */
  sceneCat?: string;
  /** 只在这个动作类别里随机；空＝全池 */
  actionCat?: string;
};

/** 单镜命中的一对模板（场景 + 动作） */
export type SceneActionPair = {
  n: number;
  sceneId: string;
  sceneName: string;
  sceneText: string;
  sceneEn: string;
  actionId: string;
  actionName: string;
  actionText: string;
  actionEn: string;
  sceneCat: string;
  actionCat: string;
  /** 地标类场景的景别下限，拆镜时用来把镜头拉远 */
  sceneSize?: SceneTemplate['sizeHint'];
  /** 写进提示词的整段（英文，带 Setting / Action 两个标签） */
  text: string;
  /** 界面用的中文短标签 */
  label: string;
};

/** 一条记录（还没编号、还没拼文本） */
type RawPair = Omit<SceneActionPair, 'n' | 'text' | 'label'>;

const raw = (s: SceneTemplate, a: ActionTemplate): RawPair => ({
  sceneId: s.id, sceneName: s.name, sceneText: s.text, sceneEn: s.en, sceneCat: s.cat,
  actionId: a.id, actionName: a.name, actionText: a.text, actionEn: a.en, actionCat: a.cat,
  sceneSize: s.sizeHint,
});

/** 写进提示词的英文整段：Setting / Action 两个标签，回填模板时不必再拆 */
export const pairEnText = (p: { sceneEn: string; actionEn: string }) =>
  `Setting: ${p.sceneEn}. Action: ${p.actionEn}.`;

/** 中文整段（只给界面提示条看） */
export const pairText = (p: { sceneText: string; actionText: string }) => `${p.sceneText}，${p.actionText}`;

/**
 * 排 n 镜的「场景 × 动作」组合。
 *
 * 规则：
 *  1. 两个池各自洗牌，按位置配对：一轮以内每个场景、每个动作各用一次；
 *  2. 每轮换池时把动作池错开一个步长（7），第二轮起的配对结果与上一轮不同；
 *  3. 相邻两镜不撞场景、不撞动作；真撞上了就往后找一项换位；
 *  4. 同一对组合在整条片子里不重复。
 * 同一个 seed 排出同一套组合，便于复现和断点续跑。
 */
export function planSceneActions(n: number, seed: number, opt: PickOptions = {}): SceneActionPair[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const rand = motionRand(seed + 44017);
  const scenes = scenesOf(opt.sceneCat);
  const actions = actionsOf(opt.actionCat);
  if (!scenes.length || !actions.length) return [];
  const out: RawPair[] = [];
  const used = new Set<string>();
  let prevScene = '';
  let prevAction = '';
  let round = 0;

  while (out.length < count) {
    const sceneDeck = shuffle(scenes, rand);
    const actionDeck = shuffle(actions, rand);
    const offset = (round * 7) % actionDeck.length;
    const size = Math.max(sceneDeck.length, actionDeck.length);
    for (let k = 0; k < size && out.length < count; k++) {
      let s = sceneDeck[k % sceneDeck.length];
      // 相邻镜不撞场景：和后面一项换位（换不到就顺着往后找）
      if (s.id === prevScene) {
        for (let m = 1; m < sceneDeck.length; m++) {
          const cand = sceneDeck[(k + m) % sceneDeck.length];
          if (cand.id !== prevScene) { s = cand; break; }
        }
      }
      let a = actionDeck[(k + offset) % actionDeck.length];
      if (a.id === prevAction) {
        for (let m = 1; m < actionDeck.length; m++) {
          const cand = actionDeck[(k + offset + m) % actionDeck.length];
          if (cand.id !== prevAction) { a = cand; break; }
        }
      }
      // 这一轮里组合撞了：把动作往后挪，直到出现没排过的组合
      let guard = 0;
      while (used.has(`${s.id}|${a.id}`) && guard < actionDeck.length * 2) {
        a = actionDeck[(k + offset + ++guard) % actionDeck.length];
      }
      used.add(`${s.id}|${a.id}`);
      out.push(raw(s, a));
      prevScene = s.id;
      prevAction = a.id;
    }
    round += 1;
    // 组合池被用尽时不再强行不重复，避免死循环
    if (round > 40) break;
  }

  return out.slice(0, count).map((p, i) => ({
    n: i + 1,
    ...p,
    text: pairEnText(p),
    label: `${p.sceneName} × ${p.actionName}`,
  }));
}

/** 抽一对新的（单镜重抽用）：避开已经排过的组合，也避开当前这一镜 */
export function rerollPair(
  seed: number,
  usedKeys: string[],
  avoidScene: string,
  avoidAction: string,
  opt: PickOptions = {},
): RawPair | null {
  const scenes = scenesOf(opt.sceneCat);
  const actions = actionsOf(opt.actionCat);
  if (!scenes.length || !actions.length) return null;
  const rand = motionRand(seed);
  for (let k = 0; k < 240; k++) {
    const s = scenes[Math.floor(rand() * scenes.length) % scenes.length];
    const a = actions[Math.floor(rand() * actions.length) % actions.length];
    if (usedKeys.includes(`${s.id}|${a.id}`)) continue;
    if (s.id === avoidScene || a.id === avoidAction) continue;
    return raw(s, a);
  }
  // 兜底：这一类里的组合都用过就随便给一组
  return raw(
    scenes[Math.floor(rand() * scenes.length) % scenes.length],
    actions[Math.floor(rand() * actions.length) % actions.length],
  );
}

const SIZE_ORDER = MOTION_SIZE.map((p) => p.name);

/**
 * 场景×动作画布专用的景别下限。
 *
 * 两个理由叠在一起：
 *  1. 每一镜都有大动作，脸占满画面时手臂与武器全在画外，只剩一张表情脸在动；
 *  2. 地标 / 巨构场景（sizeHint）用近景拍，主体会被裁成一堵墙或一段塔身，认不出来。
 * 所以按场景的 sizeHint 定下限（地标 中全景 / 全景），没设的兜底到「半身中景」——
 * 脸仍清晰、环境还在、动作有空间。只改景别及其文字，机位与运动不动；已经够远就原样返回。
 */
export function sceneMotion(m: Motion, sceneId?: string, opt?: { ignoreHint?: boolean; cap?: SizeHint }): Motion {
  // 舞台风格：脸优先，不认场景下限。以前这里会把「近景/半身」按场景 hint 一律抬成全景，
  // 结果选了「🏛 舞台」反而满屏全景、脸糊成一片（180 个场景里 176 个带 hint，其中 123 个 ≥ 全景）。
  if (opt?.ignoreHint) return m;
  let hint = SCENE_TEMPLATES.find((s) => s.id === sceneId)?.sizeHint || '半身中景';
  // cap：只压上限，别让 hint 把镜头推得比 cap 更远；cap 比当前景别还近时等于不抬
  if (opt?.cap && SIZE_ORDER.indexOf(hint) > SIZE_ORDER.indexOf(opt.cap)) hint = opt.cap;
  const cur = MOTION_SIZE.find((p) => p.text === m.size);
  const want = MOTION_SIZE.find((p) => p.name === hint);
  if (!cur || !want) return m;
  if (SIZE_ORDER.indexOf(cur.name) >= SIZE_ORDER.indexOf(want.name)) return m;
  return {
    ...m,
    size: want.text,
    label: m.label.replace(cur.name, want.name),
    text: m.text.replace(cur.text, want.text),
  };
}

/** 不给场景时的保守版（旧调用点用）：只保证不是大特写 */
export const faceFriendlyMotion = (m: Motion) => sceneMotion(m);

/* ───────────── 运镜英文（02 §2.1：类型 + 幅度 + 速度，写成句子） ───────────── */

const SIZE_EN: Record<string, string> = {
  大特写: 'extreme close-up',
  面部特写: 'close-up',
  近景: 'medium close-up',
  半身中景: 'medium shot',
  中景: 'medium shot',
  中全景: 'medium wide shot',
  全景: 'wide shot',
  大全景: 'extreme wide shot',
};

const ANGLE_EN: Record<string, string> = {
  正面平视: 'framed straight on at eye level',
  三四侧: 'framed from a three-quarter angle',
  正侧: 'framed from the side',
  过肩: 'over-the-shoulder framing with a soft foreground shoulder',
  背后侧: 'framed from behind and slightly to the side',
  观众席仰角: 'framed from the audience level slightly below the stage',
  台口侧后: 'framed from behind the stage lip with the band in soft foreground',
  台口侧前: 'framed from the front side of the stage lip, slightly below deck level, the performer kept in three-quarter view toward the lens, band silhouettes soft in the foreground',
};

const MOVE_EN: Record<string, string> = {
  静止微浮: 'The camera holds almost still with only a faint breathing drift.',
  缓推: 'The camera pushes in with small amplitude at slow speed, tightening the frame.',
  缓拉: 'The camera pulls out with small amplitude at slow speed, opening more of the space.',
  缓横移: 'The camera trucks right with small amplitude at slow speed.',
  缓左移: 'The camera trucks left with small amplitude at slow speed, letting the subject drift to frame right.',
  焦点呼吸: 'The camera stays locked off while focus breathes slightly between the subject and the background.',
  极缓变焦: 'The camera zooms out with small amplitude at slow speed.',
  缓摇: 'The camera pans with small amplitude at slow speed across the space, then settles on the subject.',
  弧线环绕: 'The camera arcs around the subject with small amplitude at slow speed.',
  跟随: 'The camera tracks the subject with small amplitude, keeping the face centred.',
  变焦压缩: 'The camera zooms in with small amplitude at slow speed, compressing the background.',
  手持轻晃: 'The camera is handheld with a light natural shake at small amplitude.',
  快推: 'The camera pushes in with large amplitude at fast speed toward the face.',
  半圈环绕: 'The camera trucks left while panning right, arcing half a circle around the subject at slow speed.',
  快速横移: 'The camera trucks right with large amplitude at fast speed, the background streaking past.',
  摇臂横掠: 'The crane sweeps across the stage from one side to the other, passing over the band before settling on the subject.',
  台口环绕: 'The camera arcs along the stage lip, holding the subject, the band and the audience in the same frame.',
  追光跟随: 'The follow spot travels with the subject while the camera tracks it at slow speed, keeping the face inside the beam.',
  观众推进: 'The camera pushes slowly toward the stage from audience height while heads and shoulders in the crowd slip past the foreground.',
  甩镜落拍: 'The camera whips toward the subject and lands dead on the beat.',
  跳切: 'JUMP CUT, two setups in one clip of the same stage: it opens on the wider framing described above and holds it, '
    + 'then at the midpoint the image cuts hard, one frame to the next, to a tight close framing of the performer — '
    + 'no fade, no dissolve, no whip, no blended frames; the same stage light and the same wardrobe on both sides of the cut, '
    + 'the lyric running on unbroken. Exactly one cut in the whole clip.',
  荷兰倾斜: 'The frame holds a Dutch tilt for the first part of the shot, the horizon slanting across the image at a clear angle, '
    + 'then the horizon eases back to level on the final beat; the performer stays upright and centred toward the lens throughout, '
    + 'and the tilt itself never shakes.',
  // 演唱主力四镜（英文）：只做「让脸被看清 / 让背景被看见」，幅度都在中档以内
  缓拉揭示: 'The camera pulls back from a medium close-up at slow speed, revealing the whole stage and the space behind the performer, '
    + 'the performer staying centred and slightly low in frame.',
  半弧环绕: 'The camera arcs about thirty degrees around the performer at slow speed, the background sliding into parallax while the body barely turns.',
  平行横移: 'The camera trucks laterally at slow speed and keeps the same distance, the performer pinned on a third of the frame while the background scrolls past like a handscroll.',
  摇臂上升: 'The camera cranes up slowly from waist height and tilts slightly upward, the performer going from filling the frame to standing inside a vast space.',
  后拉带升: 'The camera pulls back and cranes up at the same time at slow speed, the performer growing smaller as the surrounding space and the overhead rig come in, settling on the last beat.',
  静止凝视: 'The camera is locked off completely: nothing moves but the performer’s breath, one blink and drifting strands of hair, particles falling slowly through the light.',
  前景掠过: 'The camera barely moves while a foreground element — a rail, a gauze curtain, heads and shoulders in the crowd — slides slowly across the frame, adding depth and a live feel.',
  环绕缓推: 'The camera pushes in slowly while arcing a little, the performer staying dead centre as the face grows in frame.',
};

/** 把中文运镜对象翻成英文（按景别/机位/运动的原文反查 name）。
 *  找不到说明这条运镜被手改过，原样返回——此时提示词里会混进中文，需要人工处理。 */
export function toEnglishMotion(m: Motion): Motion {
  const size = MOTION_SIZE.find((p) => p.text === m.size);
  const angle = MOTION_ANGLE.find((p) => p.text === m.angle);
  const move = MOTION_MOVE.find((p) => p.text === m.move);
  if (!size || !angle || !move) return m;
  const sizeEn = SIZE_EN[size.name] || m.size;
  const angleEn = ANGLE_EN[angle.name] || m.angle;
  const moveEn = MOVE_EN[move.name] || m.move;
  return { label: m.label, text: `${sizeEn}, ${angleEn}. ${moveEn}`, size: sizeEn, angle: angleEn, move: moveEn };
}

/** 场景×动作画布默认提示词（全英文）。
 *  顺序按 02 §1 与 05 §2.1 的三段公式：参考素材说明 → 核心创意 → 画面过程说明；
 *  脸部约束写死在人物句里（动作幅度大时模型最容易把人转身背对镜头）。 */
export const DEFAULT_SCENEACT_PROMPT =
  'Reference image 1 is the only person in this shot: keep the same face shape, eyebrows, eyes, nose and lips, '
  + 'the face fully visible and turned toward the camera the whole time, never turning its back. '
  + 'The person is singing on camera, mouth opening clearly on the lyrics. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Photoreal cinematic, soft key light, clean frame with no overlay graphics and no extra elements.';

/** 跳切/荷兰倾斜与模板里写死的约束（「单镜不切」「不要倾斜」）是矛盾的，
 *  拼提示词时统一改写，避免同一段里既要求切又不许切。
 *  split、重抽运镜、runOnce 三处都会经过这里。 */
export function fitMotionConstraints(tpl: string, m?: Motion | string): string {
  const raw = typeof m === 'string' ? m : `${m?.move || ''} ${m?.text || ''}`;
  const isJump = raw.includes('跳切') || /jump cut/i.test(raw);
  const isDutch = raw.includes('荷兰倾斜') || raw.includes('荷兰式') || /dutch tilt/i.test(raw);
  let t = tpl;
  if (isJump) {
    t = t.replace(
      /One continuous take, a single shot with no cut, the whole action staying inside this frame\./gi,
      'Apart from that one cut the action stays inside this frame, with no other transition anywhere in the clip.',
    );
    t = t.replace(/One continuous take, a single shot with no cut, the whole action staying inside this frame/gi,
      'Apart from that one cut the action stays inside this frame, with no other transition');
    t = t.replace(/a single shot with no cut/gi, 'a clip with exactly one hard cut inside it');
    t = t.replace(/One continuous take, no cut/gi, 'One clip with exactly one hard cut inside it, no other transition');
    t = t.replace(/镜内一个连续长镜头不切换/g, '镜内做一次硬跳切后保持同轴取景');
  }
  if (isDutch) {
    t = t.replace(/no whip pans, no dutch angle\./gi, 'no whip pans, the frame holds the tilt described above.');
    t = t.replace(/no dutch angle/gi, 'the frame tilts as described');
  }
  return t;
}

/** 回填场景×动作模板：{story} 本镜英文场景+动作、{motion}/{size}/{angle}/{move} 运镜。 */
export function fillSceneActPrompt(tpl: string, m: Motion, story: string): string {
  const mEn = toEnglishMotion(m);
  let t = tpl;
  if (t.includes('{story}')) t = t.replace(/\{story\}/g, story);
  else if (story) t = `${story} ${t}`;
  if (!/\{(motion|size|angle|move)\}/.test(t)) t = `${t} ${mEn.text}`;
  return fitMotionConstraints(t
    .replace(/\{motion\}/g, mEn.text)
    .replace(/\{size\}/g, mEn.size)
    .replace(/\{angle\}/g, mEn.angle)
    .replace(/\{move\}/g, mEn.move)
    .replace(/\{scene\}/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim(), m);
}

/** 组合总数（界面提示用） */
export const SCENE_ACTION_COMBOS = SCENE_TEMPLATES.length * ACTION_TEMPLATES.length;

/** 双人：右边那位的动作。
 *  纯函数——同一个 seed + 镜号 + 左动作，必得同一条，所以拆镜、重抽、重拼提示词三处各自算一次也对得上。
 *  第一目标是「同镜左右不撞招」（左动作 id 强制排除），相邻镜撞同一右动作可以接受。 */
export function duetRightFor(
  seed: number, idx: number, leftId?: string, cat?: string,
): ActionTemplate | null {
  // 没指定类别时只在「歌手身段 + 舞蹈律动」里抽：对唱是同框演唱，
  // 抽到擒拿、拔枪、霹雳舞定格这类单人大动作会各自对着空气打，MV 里不成样子。
  const base = cat ? actionsOf(cat) : [...ACTIONS_VOCAL, ...ACTIONS_DANCE];
  const pool = base.filter((a) => a.id !== leftId);
  if (!pool.length) return null;
  const rand = motionRand(((seed ^ ((idx + 1) * 7919)) >>> 0));
  return pool[Math.floor(rand() * pool.length) % pool.length];
}
