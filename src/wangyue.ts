/**
 * 🌙 望月仙境（舞台画布的第二套背景来源）。
 *
 * 只取《望月仙境》设定里的三条场景世界观：
 *   1) 人间古境·奇幻秘境线  2) 天宫仙阙·云海龙境线  3) 星河宇宙·上古神坛线
 * 每条线拆成 8 层子元素（主结构 / 纵深引导 / 奇幻奇观 / 光源 / 天象大气 / 色板 / 建筑细节 / 灵植浮物），
 * 每层给 4~5 个同世界观的写法。生成时按「时间因子」的种子逐镜随机抽一层，
 * 于是同一个世界观下每镜的构图、奇观、光线、天气都不同，但不会跑出设定。
 *
 * 全英文：H3 把中文当台词念（见 docs 02 §0），所以场景词一律英文。
 */

import { motionRand } from './motion';
import { JUWU_DETAIL } from './juwu';

export type WangyueLayer = { key: string; name: string; opts: string[] };

export type WangyueScene = {
  id: string;
  cn: string;
  /** 场景体系的英文锚句：进提示词时永远放在最前面，保证世界观不跑 */
  anchor: string;
  layers: WangyueLayer[];
};

export const WANGYUE_SCENES: WangyueScene[] = [
  {
    id: 'gujing',
    cn: '人间古境·奇幻秘境',
    anchor: 'an ancient mist-drowned Chinese town suspended in a supernatural mountain hollow, no modern city, no street traffic',
    layers: [
      {
        key: 'main', name: '主结构',
        opts: [
          'dark timber houses stacked in tiers along a black stone canal, their eaves almost touching overhead',
          'a curved wooden bridge arching over slow black water, its planks worn smooth and wet',
          'a narrow lantern alley winding between grey brick walls that lean slightly inward',
          'a waterside pavilion on stilts above the mist, silk curtains hanging still in the damp air',
          'a stone terrace of a ruined temple cut into the cliff, broken columns still standing',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'a rain-polished stone path running from the bottom of the frame into the fog, its slabs receding smaller and smaller',
          'a stairway of floating stone slabs rising step by step into the haze',
          'a line of floating stone lanterns receding into the distance, each one dimmer than the last',
          'a long covered corridor of red pillars pulling the eye toward a single bright doorway far away',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'ancient luminous vines wrapping the eaves and pulsing faintly blue with each breath of wind',
          'moss that lights up turquoise under every footstep and fades behind',
          'a spirit waterfall pouring upward out of a broken well, its water rising into the sky',
          'a colossal ancient tree with red-maple leaves, its branches threaded with glowing vines',
          'paper lanterns drifting upward on their own, hundreds of them, into the low cloud',
        ],
      },
      {
        key: 'light', name: '光源',
        opts: [
          'cold lantern light pooling on wet stone, one warm window glowing far down the alley',
          'soft moonlight filtered through drifting rain, silver on every wet surface',
          'a pale shaft of light breaking through the mist behind the rooftops, rimming the tiles',
          'faint bioluminescent glow rising from the ground itself, blue-green and low',
        ],
      },
      {
        key: 'air', name: '天象大气',
        opts: [
          'fine drizzle hanging in the air, visible only where it crosses a light',
          'low fog crawling along the ground and sliding over the water',
          'floating embers and drifting spores of light turning slowly in the draft',
          'thin rain mist softening everything more than thirty paces away',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'ink-grey and deep teal, one stroke of vermilion from the lanterns',
          'desaturated blue-green with warm amber accents and clean black shadows',
          'almost monochrome slate, a single gold light source doing all the colour work',
          'cold jade green over wet black stone, faint rose highlights on the tiles',
        ],
      },
      {
        key: 'detail', name: '建筑细节',
        opts: [
          'carved wooden lattice windows, wet glazed tiles, paper lanterns swaying on their cords',
          'weathered stone lions, faded calligraphy plaques above the doors, moss in every joint',
          'reed mats, clay jars and strings of dried herbs hanging under the eaves',
          'bronze door rings, worn stone steps hollowed in the middle by centuries of feet',
        ],
      },
      {
        key: 'growth', name: '灵植浮物',
        opts: [
          'glowing spirit grass growing between the paving stones, swaying without wind',
          'floating rock fragments the size of fists orbiting slowly around the old tree',
          'hanging wisteria dripping pale luminous blossoms into the alley',
          'a shallow pond of black water reflecting a sky that is not the sky above',
        ],
      },
    ],
  },
  {
    id: 'tianqiong',
    cn: '天宫仙阙·云海龙境',
    anchor: 'an immortal palace realm floating ten thousand metres above an endless cloud sea, mythological Chinese heaven, no ground below',
    layers: [
      {
        key: 'main', name: '主结构',
        opts: [
          'terraces of white jade floating in tiers above a bottomless cloud sea, their edges dissolving into vapour',
          'layered sky pavilions with red pillars and gold-tiled roofs rising straight out of the clouds',
          'a floating immortal island ringed by a carved marble balustrade, pines growing at its rim',
          'a cliff walkway of white stone suspended in mid-air, its supports lost in the cloud',
          'a vast open altar platform of pale stone, ringed by bronze braziers, hanging in the sky',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'a long carved spirit path of white stone leading out over the clouds toward a distant gate',
          'a stairway of floating stone steps ascending into golden haze',
          'a bridge of white jade arching from the terrace into the cloud bank',
          'a colonnade of red pillars receding into the mist, each bay brighter than the last',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'an enormous dragon-shaped cloud waterfall coiling through the sky, its scales made of lit vapour',
          'a colossal ancient tree of red maple and gold pine growing from a floating island, its roots hanging in the air',
          'sun and moon hanging together in the same sky, one warm gold one cold blue',
          'floating stone islands drifting slowly past the terraces, waterfalls pouring off their edges into nothing',
          'a ring of giant bronze bells hanging in the open sky, tolling without being struck',
        ],
      },
      {
        key: 'light', name: '光源',
        opts: [
          'warm gold rim light from a low sun behind the clouds, every edge gilded',
          'cold blue moonlight mixed with gold cloud glow, two directions crossing',
          'light welling up from the cloud sea itself, soft and diffuse from below',
          'hard shafts of god-light cutting down through gaps in the cloud ceiling',
        ],
      },
      {
        key: 'air', name: '天象大气',
        opts: [
          'clouds rolling like cotton, thick and slow, breaking over the terrace edge',
          'immortal mist threading between the pavilions in long horizontal ribbons',
          'gold dust suspended in the air, drifting upward',
          'a high thin cirrus sky above the cloud layer, cold and enormous',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'ivory, gold and cloud-white with cold blue shadows',
          'warm amber and jade green over a bright cloud sea',
          'pale gold and celadon, deep blue only in the far distance',
          'white jade, vermilion pillars, one band of burning gold at the horizon',
        ],
      },
      {
        key: 'detail', name: '建筑细节',
        opts: [
          'carved dragon reliefs on white marble railings, bronze bells at every eave',
          'silk banners, incense burners trailing smoke, gold leaf worked into the beams',
          'upturned eaves with rows of small guardian figures, stone steps polished by cloud moisture',
          'lattice screens of pale wood, hanging scrolls moving slightly in the high wind',
        ],
      },
      {
        key: 'growth', name: '灵植浮物',
        opts: [
          'ancient pines bent by centuries of wind, their needles catching the light',
          'lotus flowers the size of boats floating on the cloud surface',
          'glowing seed pods drifting upward from the gardens below',
          'floating lanterns carried on the cloud current, hundreds of them, in silence',
        ],
      },
    ],
  },
  {
    id: 'xinghe',
    cn: '星河宇宙·上古神坛',
    anchor: 'an ancient cosmic altar drifting in deep space, Chinese mythological science-fantasy, airless and silent',
    layers: [
      {
        key: 'main', name: '主结构',
        opts: [
          'a red-pillared star corridor open to deep space on both sides, its floor a mirror of black glass',
          'an ancient stone altar floating in the void, its surface engraved with glowing sigils',
          'a broken colonnade drifting among stars, columns snapped and hanging motionless',
          'a vast ring-shaped platform suspended above a planet, its rim lost in shadow',
          'a shattered temple gate standing alone in space, its arch still intact',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'a bridge of star-trails running from the foreground into the heart of the galaxy',
          'floating stone steps rising toward a distant star gate, each step lit from beneath',
          'a corridor of light beams receding into the dark, evenly spaced',
          'a line of floating monoliths shrinking into the distance toward a single bright point',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'a giant alien planet with ancient carvings on its surface filling half the sky, its terminator line glowing',
          'pillars of spirit light erupting from the void in the distance, silent and enormous',
          'the Milky Way arcing overhead in full detail, dense with dust lanes',
          'Earth seen far away, small and blue, hanging below the platform',
          'a slow ring of debris orbiting the altar, catching starlight as it turns',
        ],
      },
      {
        key: 'light', name: '光源',
        opts: [
          'cold starlight rimming every edge, one warm core light on the altar itself',
          'glowing star dust lighting the stone from below, blue-white and soft',
          'light pulsing slowly out of the engraved sigils, gold against black',
          'a distant sun flaring at the edge of frame, hard rim light and long shadows',
        ],
      },
      {
        key: 'air', name: '天象大气',
        opts: [
          'weightless dust and drifting sparks, no atmosphere, absolute stillness',
          'slow nebula haze glowing faintly behind the structure, magenta and teal',
          'fine ice crystals drifting past the lens, catching the light once',
          'a thin veil of cosmic dust crossing the frame diagonally',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'deep space black with ice blue and one red accent',
          'indigo and silver with gold sigils, no mid-greys',
          'cold cyan starfield, warm bronze structure, near-black shadows',
          'violet nebula light over black stone and pale jade',
        ],
      },
      {
        key: 'detail', name: '建筑细节',
        opts: [
          'worn stone carvings of constellations, bronze rings set into the floor, floating fragments of broken pillars',
          'sigils cut deep into black stone, their edges still sharp after ages',
          'a low stone railing carved with cloud patterns, its surface frosted with starlight',
          'chains of dark metal hanging from the arch, motionless in vacuum',
        ],
      },
      {
        key: 'growth', name: '灵植浮物',
        opts: [
          'a single ancient tree growing impossibly from the altar stone, its leaves lit from within',
          'spirit vines crawling along the colonnade, glowing where they touch the sigils',
          'floating lotus of pure light opening and closing slowly in the dark',
          'crystal formations growing out of the broken columns, refracting the starfield',
        ],
      },
    ],
  },
];

/** 每条线的英文画风锚句：与场景绑定，避免三条线被渲染成同一种片子 */
export const WANGYUE_STYLE: Record<string, string> = {
  gujing: 'Chinese ink-wash and classical oil painting hybrid, cold humid atmosphere, fine rain detail, cinematic depth',
  tianqiong: 'Chinese ink-wash and classical oil painting hybrid, mythological scale, gilded cloud light, epic wide vista',
  xinghe: 'Chinese ink-wash and classical oil painting hybrid, hard sci-fi lighting, cosmic scale, airless silence',
};

/** 单镜场景：把 8 层各抽一条，拼成一句可直接进提示词的英文场景描述 */
export function buildWangyueScene(seed: number): { scene: WangyueScene; text: string } {
  const rand = motionRand(seed);
  // 场景体系用取模轮转（不用 rand）：相邻镜号的种子差固定，取模能把三条线均匀铺开，不会连着好几镜同一片天
  const idx = Math.abs(Math.floor(seed)) % WANGYUE_SCENES.length;
  const scene = WANGYUE_SCENES[idx];
  const parts = scene.layers.map((l) => l.opts[Math.floor(rand() * l.opts.length) % l.opts.length]);
  const style = WANGYUE_STYLE[scene.id] || '';
  const text = `${scene.anchor}. ${parts.join(', ')}. ${style}.`;
  return { scene, text };
}

/** 随机但避开「上一镜用过的场景体系」，让整片三条线轮着来 */
export function buildWangyueSceneAvoid(seed: number, avoidSceneId?: string): { scene: WangyueScene; text: string } {
  let out = buildWangyueScene(seed);
  if (avoidSceneId && out.scene.id === avoidSceneId) {
    const others = WANGYUE_SCENES.filter((s) => s.id !== avoidSceneId);
    if (others.length) {
      const rand = motionRand(seed + 37);
      const scene = others[Math.floor(rand() * others.length) % others.length];
      const parts = scene.layers.map((l) => l.opts[Math.floor(rand() * l.opts.length) % l.opts.length]);
      out = { scene, text: `${scene.anchor}. ${parts.join(', ')}. ${WANGYUE_STYLE[scene.id] || ''}.` };
    }
  }
  return out;
}

/**
 * 望月仙境「文生图」版：把同一套场景句拼成一条可直接喂 Qwen2.1-Turbo 的背景图提示词。
 * 和纯文字进视频的差别就在这层像素锚点——出来是一张 1080P 的空景图，人物后面再合成。
 * 复用巨物的材质/尺度/光影补强句与负面词，避免两套仙境长成两种画风。
 */
export function buildWangyueBackdrop(seed: number, avoidSceneId?: string): { scene: WangyueScene; text: string } {
  const { scene, text } = buildWangyueSceneAvoid(seed, avoidSceneId);
  const prompt = `Vertical nine-by-sixteen establishing view of an empty stage, no people anywhere in frame. `
    + `${text} ${JUWU_DETAIL} `
    + 'photoreal PBR materials, cinematic epic scale, 8K detail, deep depth of field, '
    + 'Chinese mythic fantasy, empty stage with no people and no characters and no text and no watermark.';
  return { scene, text: prompt };
}

/**
 * 望月仙境的舞台提示词模板。
 * 与「背景参考图」模式的差别：
 *  - 场地完全不来自参考图，而是 {scene} 现拼；
 *  - 仍锁图1 的脸、仍现场演唱（这是 MV，不是纯氛围片）；
 *  - 人物在宏大场景里占比偏小（设定是 1/5~1/6 的锚点），但脸必须清楚可读。
 */
export const DEFAULT_STAGE_PROMPT_WANGYUE =
  'Reference image 1 is the only singer in this shot: keep the same face shape, brows, eyes, nose and lips, '
  + 'the face fully visible, clearly lit and turned toward the camera the whole time, never turning its back. '
  + 'Keep her hairstyle, her outfit and her overall silhouette exactly as in Reference image 1 — '
  + 'only the setting, the light and the camera are new, never redesign her clothes or hair. '
  + 'The environment is NOT taken from any reference image — build exactly this setting and nothing else: {scene} '
  + 'Place her inside that setting as the nearest subject, sharp in the foreground, small against its scale, '
  + 'standing on the ground or platform that the setting provides, with correct perspective and contact shadow. '
  // 空间比例：三层景深 + 明确的尺度参照（望月此前「空间感弱」就是缺这一层）
  + 'Compose the frame in three clearly separated planes: a real foreground element close to the lens at the bottom or side of frame, '
  + 'her platform and her body in the middle plane, and the setting rising away behind her through several receding planes. '
  + 'The architecture and the giant elements tower far above her head, their tops running out of frame, '
  + 'so she reads as small inside a very large space, never flattened against a painted backdrop. '
  // 材质：只作用于环境，绝不能波及她的衣服（写「heavy brocade」时模型会把她的裙子换成织锦）
  + 'Every surface of the setting, and only the setting, has readable physical material: chipped lacquer and wet weathered stone, '
  + 'hand-laid slate with visible joints, hammered bronze and cast iron with patina, carved wood with open grain, '
  + 'beaded water on stone, fine grit where surfaces meet the ground. '
  + 'Her clothing, its colour, its pattern and her jewellery stay exactly as in Reference image 1, never restyled into new fabric. '
  // 光影：单一主光方向 + 硬阴影 + 明确的高光落点，杜绝平光糊成一片
  + 'Lighting: one dominant light direction with a clear source visible or implied in frame, hard directional key with crisp shadow edges, '
  + 'a bright rim along her shoulders and hair, deep readable shadows that keep detail instead of flat ambient fill, '
  + 'practical accent lights only where the setting would actually have them. '
  + 'High micro-contrast, crisp local detail in stone, metal, wood and fabric; clear air in the near and middle distance, '
  + 'atmospheric haze kept in the far background only, never a soft wash over the whole frame. '
  + 'She sings live into a handheld mic, mouth opening clearly on the lyrics, weight and head moving with the beat, '
  + 'hair, sleeves and hem lifting in the moving air. '
  + 'Camera: slow low-angle wide lens, extreme depth, the environment reading huge behind her, '
  + 'gentle push-in, no whip pans, no dutch angle. '
  + '{story} '
  + '{motion} '
  + 'One continuous take, a single shot with no cut, the whole action staying inside this frame. '
  + 'Surreal Chinese fantasy rendering, cinematic grading, 8K detail, physical materials, '
  + 'no text, no watermark, no modern objects, no crowded clutter.';
