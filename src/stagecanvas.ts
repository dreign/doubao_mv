/**
 * 🎤 舞台画布引擎（「舞台画布」专用）。
 *
 * 与「场景×动作画布」的区别：
 *  - 背景不再从 180 个模板场景里抽，而是由上游「🎨 背景参考图」节点定死（图2）；
 *  - 没有故事概要，每镜由「运镜 + 一个舞台动作 + 偶尔一件道具」组成；
 *  - 人物永远是图1的脸，站在图2那座舞台上唱，身后乐队一直在演奏。
 *
 * 道具按「隔几镜才有一个」排：默认 2~3 镜一次，绝不连续两镜都有，
 * 这样观众荧光棒、舞台烟雾、冷焰火之类的元素才会成为点缀，而不是每镜都堆满。
 */

import { motionRand, shuffle } from './motion';
import { actionsOf } from './scenact';
import type { ActionTemplate } from './scenact/meta';

export type StageProp = { id: string; name: string; en: string };

/** 舞台道具池：全部写成「看得见、在动」的现场细节，英文直接进提示词 */
export const STAGE_PROPS: StageProp[] = [
  { id: 'light-sticks', name: '观众荧光棒', en: 'a packed audience behind the front barrier, hundreds of light sticks swaying in time with the beat' },
  { id: 'phone-lights', name: '手机灯海', en: 'a row of phone flashlights lifted in the dark behind the barrier, swinging slowly side to side' },
  { id: 'hands-up', name: '观众举手', en: 'the front rows reaching up with both hands, their arms silhouetted against the stage glow' },
  { id: 'smoke', name: '舞台烟雾', en: 'stage smoke drifting across the deck, thick enough to hold the beams' },
  { id: 'dry-ice', name: '干冰贴地', en: 'dry ice spilling over the stage lip and crawling down the steps into the pit' },
  { id: 'confetti', name: '彩纸雨', en: 'a burst of confetti falling through the light above the stage, turning as it drops' },
  { id: 'streamers', name: '银色飘带', en: 'silver streamers unspooling from the rig and drifting down across the frame' },
  { id: 'pyro', name: '冷焰火', en: 'two pyro fountains firing up from the stage edge, sparks arcing back down' },
  { id: 'laser-fan', name: '激光扇', en: 'a fan of laser lines cutting through the haze above the crowd' },
  { id: 'follow-spots', name: '双追光', en: 'twin follow spots sweeping across the stage, their beams visible in the haze' },
  { id: 'led-wall', name: 'LED 大屏', en: 'the LED wall behind the band pulsing in blocks of colour, its light washing the deck' },
  { id: 'mirror-ball', name: '镜面球', en: 'a mirror ball overhead scattering small points of light across the whole stage' },
  { id: 'drum-riser', name: '鼓台', en: 'the drum riser lit from below, the kit shaking on its stands' },
  { id: 'amp-stack', name: '音箱墙', en: 'a stack of amps glowing at the backline, grilles flexing with the low end' },
  { id: 'cables', name: '线缆', en: 'coils of cable and gaffer tape on the deck, one cable looping across the front' },
  { id: 'setlist', name: '歌单纸', en: 'a setlist taped to the stage floor, one corner lifting in the draft from the monitors' },
  { id: 'monitors', name: '返送音箱', en: 'two monitor wedges at the stage lip, their cones flexing on the low notes' },
  { id: 'glitter', name: '金粉', en: 'glitter drifting slowly in the light above the audience' },
  { id: 'barrier', name: '前排护栏', en: 'the front barrier bowed slightly by the weight of the crowd, hands wrapped over the rail' },
  { id: 'flag', name: '应援旗', en: 'a hand-held banner waving above the crowd, its fabric snapping in the draft' },
];

/** 道具间隔：2~3 镜一次，且第一件不会出现在镜1（开场先干净地立住人物） */
export function planStageProps(n: number, seed: number): (StageProp | null)[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const rand = motionRand(seed + 9137);
  const out: (StageProp | null)[] = Array.from({ length: count }, () => null);
  let deck: StageProp[] = [];
  let di = 0;
  // 第一件放在第 2 或第 3 镜
  let next = 1 + Math.floor(rand() * 2);
  for (let i = 0; i < count; i++) {
    if (i !== next) continue;
    if (!deck.length || di >= deck.length) { deck = shuffle(STAGE_PROPS, rand); di = 0; }
    out[i] = deck[di++];
    next = i + 2 + Math.floor(rand() * 2); // 隔 2~3 镜再来一件
  }
  return out;
}

/** 排 n 镜的动作：一轮内每个动作用一次，相邻两镜不撞招（与场景×动作画布同一套规则） */
export function planStageActions(n: number, seed: number, actionCat = 'dance'): ActionTemplate[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const pool = actionsOf(actionCat);
  if (!pool.length) return [];
  if (pool.length === 1) return Array.from({ length: count }, () => pool[0]);
  const rand = motionRand(seed + 5813);
  const out: ActionTemplate[] = [];
  let prev = '';
  let guard = 0;
  while (out.length < count && guard < count * 4 + 40) {
    guard += 1;
    const deck = shuffle(pool, rand);
    for (const a of deck) {
      if (out.length >= count) break;
      if (a.id === prev) continue;
      out.push(a);
      prev = a.id;
    }
  }
  return out;
}

/** 单镜重抽动作：避开本镜原动作，也尽量避开同片已用过的 */
export function rerollStageAction(
  seed: number,
  usedIds: string[],
  avoidId: string,
  actionCat = 'dance',
): ActionTemplate | null {
  const pool = actionsOf(actionCat);
  if (!pool.length) return null;
  const rand = motionRand(seed);
  const fresh = pool.filter((a) => a.id !== avoidId && !usedIds.includes(a.id));
  const cand = fresh.length ? fresh : pool.filter((a) => a.id !== avoidId);
  const use = cand.length ? cand : pool;
  return use[Math.floor(rand() * use.length) % use.length];
}

/** 本镜舞台段落（英文）：一个动作 + 可选的现场道具 */
export function stageBeatEn(act: ActionTemplate | undefined, prop: StageProp | null): string {
  const a = act ? `Action on stage: ${act.en}` : '';
  const p = prop ? ` Live detail: ${prop.en}.` : '';
  return `${a}${p}`.trim();
}

/** 舞台画布默认提示词（全英文，按 02 §0：中文会被 H3 当台词念出来）。
 *  人物句写死脸，图2 句写死场地；乐队的演奏写进每一镜，避免背景变成静止的布景板。 */
export const DEFAULT_STAGE_PROMPT =
  'Reference image 1 is the only lead singer here: keep the same face shape, brows, eyes, nose and lips, '
  + 'the face fully visible and turned toward the camera the whole time, never turning its back. '
  + 'Reference image 2 is the stage: keep its structure, backdrop, lighting rig and palette exactly, do not change the venue. '
  + 'The singer performs live into a handheld mic, mouth opening clearly on the lyrics, weight shifting with the beat. '
  + 'Behind the singer the live band is clearly playing on the same stage: the drummer striking the kit with both arms, '
  + 'the guitarist strumming, bass and keys moving with the tempo, their bodies working while their faces stay soft and angled away from the lens so only the singer reads sharp. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Photoreal concert film, hard stage key light with a cool back rim, deep clean blacks, no overlay graphics and no extra elements.';
