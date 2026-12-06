/**
 * 🏔 巨物仙境（舞台画布的第三套背景来源）。
 *
 * 来自用户给的《巨物仙侠国风 7 张》反解析稿，但做了三件事：
 *   1) 全部改英文、删掉「人物模块」（舞台画布的人物由参考图给，背景里一个人都不能有：
 *      画面里只要多一个人，H3 就会把那个「路人」当成参考图里的人，脸会串；
 *      Qwen 生图也会把空场画成有人，所以每一条拼出来的句子都以 empty stage 开头）；
 *   2) 拆成「6 条世界观 × 8 层子元素」的组件库（主巨物 / 平台地面 / 纵深引导 / 奇幻奇观 /
 *      天体远景 / 云与大气 / 光影 / 材质植被），每层 4 个写法；
 *   3) 时间因子（Date.now() + 镜号 + 序号）逐镜抽一层，于是同一世界观下每镜的
 *      巨物、地面、天象、光线都不同 —— 这是「模块化重组」，不是「7 张定稿」。
 *
 * 与望月仙境的差别（重要）：
 *   望月是「把场景词写进视频提示词，让 H3 自己搭」；
 *   巨物仙境是「先用 8 层组件拼出一张背景图（Qwen2.1-Turbo），再把人物合成进去」。
 *   因为巨物要的是「体量」和「透视」，光靠 H3 的 ref2v 描述撑不住，落到像素上才稳。
 *
 * 另：不写「占画面 1/7」「四十五度」这类数字 —— H3 会把数字画成伪字幕（项目里有先例）。
 */

import { motionRand } from './motion';

export type JuwuLayer = { key: string; name: string; opts: string[] };

export type JuwuScene = {
  id: string;
  cn: string;
  /** 世界观锚句：永远打头，保证不跑出「东方玄幻仙侠 + 巨物」这个大基调 */
  anchor: string;
  layers: JuwuLayer[];
};

export const JUWU_SCENES: JuwuScene[] = [
  {
    id: 'pubu',
    cn: '通天巨瀑·云海观景台',
    anchor: 'an empty vertical world where a sky-high waterfall falls into a sea of clouds, Chinese mythic scale, no people, no characters, no figures',
    layers: [
      {
        key: 'main', name: '主巨物',
        opts: [
          'a colossal waterfall dropping out of the sky in several tiers, its water white and translucent, spray exploding where it meets the cloud',
          'two immense waterfall curtains flanking a central column of falling water, the wet black rock behind them glistening',
          'one unbroken sheet of water falling from a hole in the cloud ceiling, backlit, its base lost in mist',
          'a giant waterfall pouring down a cliff that fills the entire background, splitting into braided white streams over dark rock',
        ],
      },
      {
        key: 'ground', name: '平台地面',
        opts: [
          'an ancient timber viewing deck cantilevered out over the void, dark brown planks worn smooth, carved wooden railings',
          'a stone terrace on the cliff lip, cracked slabs and weathered carvings along its edge',
          'a plank walkway running along the cliff face, its supports disappearing into the cloud',
          'a cluster of mossy wet boulders at the cliff edge, dark and rain-polished',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'the timber deck running from the bottom of the frame toward the waterfall, its planks receding smaller and smaller',
          'a stairway of wet stone steps descending into the cloud',
          'a line of carved stone posts receding along the cliff edge',
          'a narrow path of flat stones winding through pines toward the falls',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'a faint circular rainbow hanging in the spray at the base of the falls',
          'a column of glowing mist rising from the water and drifting upward on its own',
          'floating rock fragments drifting slowly past the falls, wet and dripping',
          'a second smaller waterfall pouring upward out of the cloud toward the sky',
        ],
      },
      {
        key: 'celestial', name: '天体远景',
        opts: [
          'pale blue distant peaks layered in atmospheric haze',
          'a huge pale moon hanging low behind the falling water, half dissolved in mist',
          'a distant cliff-top pavilion with a single lit window',
          'the cold enormous sky above the cloud layer, faint high cirrus',
        ],
      },
      {
        key: 'cloud', name: '云与大气',
        opts: [
          'thick cotton cumulus filling the gorge below the deck, lit from above, heavy shadow in its folds',
          'cloud pouring over the cliff edge like slow water',
          'a flat cloud sea extending to the horizon, the falls disappearing into it',
          'thin mist sliding along the rock face and hanging in the air',
        ],
      },
      {
        key: 'light', name: '光影',
        opts: [
          'cold blue overcast daylight, soft and even, the water the brightest thing in the frame',
          'low sun breaking through the cloud behind the falls, hard rim light on every spray droplet',
          'pale morning light raking across the cliff, long blue shadows',
          'a single shaft of god-light falling through the cloud onto the deck',
        ],
      },
      {
        key: 'material', name: '材质植被',
        opts: [
          'water beading on the planks, moss in every joint, iron rings rusted into the stone',
          'gnarled ancient pines with dark green needles framing both sides of the terrace',
          'thin bamboo and ferns growing out of a crack in the cliff',
          'carved dragon heads at the ends of the railing, their mouths worn blunt by weather',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'cold blue and wet black stone with pale white water and dark pine green',
          'silver-grey mist, deep teal shadow, one warm gold light at the horizon',
          'desaturated slate and bone white, ink-black rock',
          'cool jade water, warm amber lantern accents, near-black foreground',
        ],
      },
    ],
  },
  {
    id: 'juyue',
    cn: '峡谷巨冰月',
    anchor: 'an empty canyon carved by a dead civilisation with a giant ice-blue planet hanging at its end, Chinese mythic scale, no people, no characters, no figures',
    layers: [
      {
        key: 'main', name: '主巨物',
        opts: [
          'a gigantic ice-blue planet filling the canyon opening, its surface cratered and fissured, matte with a cold sheen',
          'a colossal frozen moon lodged between the canyon walls, its terminator line glowing faintly',
          'a vast ice sphere suspended above the canyon floor, half lit, ice cliffs visible on its surface',
          'an enormous pale planet with a thin ring of debris, hanging low and enormous at the end of the gorge',
        ],
      },
      {
        key: 'ground', name: '平台地面',
        opts: [
          'a great cracked sandstone road, huge grey slabs split by dry yellow earth and wind-scoured fissures',
          'a stone causeway between two rock walls, its paving stones tilted and broken',
          'a plateau of bare rock at the canyon mouth, polished by wind',
          'a dry riverbed of pale gravel and shattered stone running toward the planet',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'the cracked road running straight from the bottom of the frame to the base of the planet, strong perspective convergence',
          'a stairway cut into the canyon wall descending toward the gorge floor',
          'a line of broken stone pillars receding into the haze',
          'a long empty colonnade of rock arches pulling the eye to the planet',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'ancient cave temples carved in stacked tiers into both canyon cliffs, their roofs emerging from the rock',
          'a giant stone gate half buried in the gorge floor, its lintel cracked but standing',
          'ice-blue light spilling from the planet across the ground, cold and directional',
          'mist venting upward out of a fissure in the canyon floor',
        ],
      },
      {
        key: 'celestial', name: '天体远景',
        opts: [
          'a clear hard blue sky above the canyon rim',
          'a second smaller moon behind the great planet, pale and thin',
          'a slow ring of ice debris orbiting the planet, catching the light',
          'distant mountains beyond the canyon, flattened by haze',
        ],
      },
      {
        key: 'cloud', name: '云与大气',
        opts: [
          'cloud rolling along the canyon floor and climbing the rock walls',
          'thin cloud wrapping the bases of the carved temples',
          'a long haze layer cutting the canyon into near and far',
          'dust and fine ice crystals drifting in the cold air',
        ],
      },
      {
        key: 'light', name: '光影',
        opts: [
          'hard clear daylight, cold blue over tan stone, crisp building shadows',
          'the planet casting a soft cold fill across the gorge while the sun rakes the walls',
          'low warm sunlight on the rim, the canyon floor in deep blue shadow',
          'overcast silver light, no hard shadows, enormous scale reading through haze',
        ],
      },
      {
        key: 'material', name: '材质植被',
        opts: [
          'coarse sandstone grain, dry earth in the cracks, lichen stains on the slabs',
          'dead thorn bushes and dry grass at the canyon rim',
          'frost crystals on the shaded rock, ice sheen on the road',
          'carved reliefs worn almost smooth, their edges soft with age',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'cold ice blue against warm tan and rust-brown stone',
          'slate grey and pale sand, one band of glowing cyan at the planet',
          'deep blue shadow, bone-white highlights, muted olive scrub',
          'monochrome rock with a single cold blue light source',
        ],
      },
    ],
  },
  {
    id: 'xinggong',
    cn: '星空浮空天宫',
    anchor: 'an empty immortal palace floating above an ocean of cloud with deep space above it, Chinese mythological science-fantasy, no people, no characters, no figures',
    layers: [
      {
        key: 'main', name: '主巨物',
        opts: [
          'tiered sky pavilions with red pillars and dark glazed roofs stacked in layers, their windows glowing warm from inside',
          'a vast white jade terrace floating in the air, ringed by carved jade balustrades, its edges dissolving into vapour',
          'a floating immortal island ringed by marble rails, ancient pines growing at its rim',
          'a towering square star gate of black stone and bronze, half lost in the cloud',
        ],
      },
      {
        key: 'ground', name: '平台地面',
        opts: [
          'a white jade platform engraved with a vast ritual sigil, its surface polished and cold',
          'a stone causeway of pale slabs leading out over the cloud',
          'a low altar of stacked jade blocks with bronze braziers at its corners',
          'a cliff walkway of white stone suspended in mid-air',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'a long carved spirit path of white stone leading over the clouds toward a distant gate',
          'a stairway of floating stone steps ascending into golden haze',
          'a colonnade of red pillars receding into mist, each bay brighter than the last',
          'a bridge of white jade arching from the terrace into the cloud bank',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'a colossal dragon-shaped cloud waterfall coiling through the sky, its scales made of lit vapour',
          'sun and moon hanging together in the same sky, one warm gold, one cold blue',
          'floating stone islands drifting slowly past the terraces, waterfalls pouring off their edges into nothing',
          'a ring of giant bronze bells hanging in the open sky, motionless',
        ],
      },
      {
        key: 'celestial', name: '天体远景',
        opts: [
          'a huge blue-white planet suspended above the cloud sea, its atmosphere banded with cloud',
          'the Milky Way arcing overhead in full detail, dense with dust lanes',
          'a giant square framework of ancient metal standing in orbit, stars visible beyond it',
          'a distant nebula glowing faintly magenta and teal behind the palace',
        ],
      },
      {
        key: 'cloud', name: '云与大气',
        opts: [
          'a thick cloud sea like an ocean under the palace, its surface rolling in slow swells',
          'immortal mist threading between the pavilions in long horizontal ribbons',
          'gold dust suspended in the air, drifting upward',
          'cold thin air above the cloud layer, stars sharp through it',
        ],
      },
      {
        key: 'light', name: '光影',
        opts: [
          'the boundary between day and night, cold blue starlight outside and warm gold light from the windows',
          'warm gold rim light from a low sun behind the clouds, every edge gilded',
          'cold moonlight mixed with gold cloud glow, two directions crossing',
          'hard shafts of god-light cutting down through gaps in the cloud ceiling',
        ],
      },
      {
        key: 'material', name: '材质植被',
        opts: [
          'carved dragon reliefs on white marble railings, bronze bells at every eave',
          'ancient pines bent by centuries of wind, their needles catching the light',
          'lotus flowers the size of boats floating on the cloud surface',
          'lattice screens of pale wood, silk banners lifting in the high wind',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'ivory, gold and cloud white with cold blue shadows',
          'deep indigo sky, warm amber architecture, one band of cyan at the horizon',
          'pale celadon and white jade, deep blue only in the far distance',
          'warm gold interior light against cold starfield blue',
        ],
      },
    ],
  },
  {
    id: 'panlong',
    cn: '白玉盘龙巨柱·红巨星',
    anchor: 'an empty frozen plain beneath a colossal white jade dragon pillar and a red giant star, Chinese mythic scale, no people, no characters, no figures',
    layers: [
      {
        key: 'main', name: '主巨物',
        opts: [
          'a colossal white jade pillar carved with a coiling dragon in deep relief, standing from ground to sky and cutting the frame vertically',
          'a giant jade column cracked open at mid-height, dragon scales still sharp on the surviving half',
          'a colossal bronze-capped jade pillar joined to the eave of an enormous ancient hall',
          'two enormous jade pillars flanking the frame, each carved with a dragon rising from base to capital',
        ],
      },
      {
        key: 'ground', name: '平台地面',
        opts: [
          'a wide flat ice plain, pale grey, with a faint watery reflection',
          'a frozen lake surface cracked into huge plates, cold and smooth',
          'a field of wind-polished ice with thin snow drifting across it',
          'a stone causeway half buried in ice, its slabs visible through the frost',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'the ice plain receding to a small cluster of ancient buildings far away',
          'a line of small stone markers disappearing into the haze',
          'a frozen channel of broken ice leading toward the pillar',
          'a low ridge of snow and rock dividing the plain',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'a huge red giant star hanging on the opposite side of the frame, its molten surface banded with darker rock',
          'a red star low over the horizon, its light staining the ice orange',
          'a broken ring of ancient jade discs floating above the plain',
          'aurora ribbons of gold light rising from behind the pillar into the sky',
        ],
      },
      {
        key: 'celestial', name: '天体远景',
        opts: [
          'the red giant star as the dominant light source in the sky',
          'a pale distant moon beside the red star, small and cold',
          'a dust belt of stars visible in the gap between pillar and horizon',
          'a dark sky with a single burning band along the horizon',
        ],
      },
      {
        key: 'cloud', name: '云与大气',
        opts: [
          'heavy stratocumulus cloud wrapping the lower half of the pillar, blocks big and edges hard',
          'thin high cloud streaked across the red star',
          'ground fog sliding across the ice in low sheets',
          'ice crystals glittering in the air, catching the low light',
        ],
      },
      {
        key: 'light', name: '光影',
        opts: [
          'low dusk side light, warm orange from the red star, hard shadows, strong relief on the jade carving',
          'golden backlight rimming the pillar, the plain in cold shadow',
          'double light: warm orange from the star, cold blue from the ice',
          'dusk afterglow, soft and even, the relief reading through value alone',
        ],
      },
      {
        key: 'material', name: '材质植被',
        opts: [
          'smooth warm jade with fine relief edges, frost in the carved lines',
          'dry frozen grass at the ice edge, dead reeds bent flat',
          'bronze fittings green with age where the pillar meets the hall',
          'ice sheen on stone, wind-cut snow ridges like small dunes',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'warm orange and jade white against cold grey ice',
          'rust red, pale ivory, deep slate shadow',
          'amber dusk light with a single cold blue reflection on the ice',
          'bone white, rust, and a burning orange band at the horizon',
        ],
      },
    ],
  },
  {
    id: 'shangong',
    cn: '山嵌仙宫云海',
    anchor: 'an empty mountain with an immortal palace grown into its rock face, wrapped in towering cumulus, Chinese mythic scale, no people, no characters, no figures',
    layers: [
      {
        key: 'main', name: '主巨物',
        opts: [
          'a gigantic mountain whose rock face is carved into stacked palace halls, red-brown timber and stone fused together',
          'an immense cliff split by tiers of temple roofs climbing out of the rock in layers',
          'a towering karst peak crowned with halls and long red banners hanging down its face',
          'a mountain whose summit is a single enormous hall, the rock carved into stairs beneath it',
        ],
      },
      {
        key: 'ground', name: '平台地面',
        opts: [
          'the flat top of a cloud layer, mist solid enough to stand on',
          'a stone platform at the mountain base, wet with spray from the cloud',
          'a ridge of dark rock above the cloud, wind-scoured and bare',
          'a stone bridge connecting two shoulders of the mountain',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'a stairway carved into the cliff climbing up into the palace tiers',
          'a line of temple roofs stepping upward and inward toward the summit hall',
          'a stone path switching back and forth up the rock face',
          'a row of hanging red banners receding upward along the cliff',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'halls growing directly out of the living rock, columns continuous with the stone',
          'a waterfall bursting out of the palace wall and falling into the cloud',
          'floating stone stairs circling the peak, disconnected and drifting',
          'an enormous bronze bell hanging from the mountain overhang',
        ],
      },
      {
        key: 'celestial', name: '天体远景',
        opts: [
          'pale clear blue sky with a few scattered clouds',
          'a thin line of distant cloud above the peak, soft and high',
          'a distant second mountain with its own tiered halls',
          'low sun behind the summit, its light breaking around the roof ridge',
        ],
      },
      {
        key: 'cloud', name: '云与大气',
        opts: [
          'huge explosive cumulus wrapping the middle of the mountain, half hiding the halls',
          'cloud boiling upward along the rock face',
          'a flat sea of cloud at the base with the peak rising out of it',
          'thin spray drifting off the palace waterfall',
        ],
      },
      {
        key: 'light', name: '光影',
        opts: [
          'bright daylight raking the eaves, warm gold on the roof tiles, deep shadow in the rock',
          'late afternoon sun, long shadows down the cliff, warm highlight on the banners',
          'soft overcast light, the scale reading through haze and layering',
          'low angle sun from behind the peak, backlit cloud edges glowing',
        ],
      },
      {
        key: 'material', name: '材质植被',
        opts: [
          'coarse granite grain, weathered timber, thin silk banners hanging limp',
          'pine trees clinging to the rock face in small dark clusters',
          'moss and lichen staining the carved stairs',
          'bronze door fittings dark with age, stone steps hollowed by weather',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'warm gold roof light against cold grey rock and white cloud',
          'vermillion banners, red-brown timber, pale cloud, slate shadow',
          'soft blue haze with warm amber accents on the eaves',
          'monochrome grey rock with one band of gold at the summit',
        ],
      },
    ],
  },
  {
    id: 'fenghuang',
    cn: '凤凰彩壁·青铜巨鼎',
    anchor: 'an empty ceremonial hall of a phoenix cult, a giant painted phoenix wall and floating bronze cauldrons, Chinese mythic scale, no people, no characters, no figures',
    layers: [
      {
        key: 'main', name: '主巨物',
        opts: [
          'a colossal painted wall bearing a giant phoenix, its plumage blue, gold, red and teal, feather textures fine and dense',
          'a giant phoenix mural column rising through the frame, a single feather painted several metres tall',
          'an enormous carved phoenix relief wall in low light, its wings spread across the whole background',
          'a huge phoenix banner hanging down a stone wall, painted silk lifting slightly in the air',
        ],
      },
      {
        key: 'ground', name: '平台地面',
        opts: [
          'a white jade square altar with carved ritual patterns, cold and polished',
          'a stepped jade platform rising out of the cloud, bronze braziers at its corners',
          'a stone floor of pale slabs inlaid with bronze lines',
          'a circular altar ring engraved in the stone, its grooves dark with age',
        ],
      },
      {
        key: 'depth', name: '纵深引导',
        opts: [
          'upturned eaves above and below forming a natural frame around the phoenix wall',
          'a long carpet of pale stone running from the altar to the wall',
          'a colonnade of red pillars on both sides, receding toward the mural',
          'a stairway of jade steps descending into the cloud below the altar',
        ],
      },
      {
        key: 'wonder', name: '奇幻奇观',
        opts: [
          'two gigantic bronze cauldrons floating in the air, one above the other, their surfaces matte with patina',
          'a vertical column of holy white light falling from the top of the wall into the altar',
          'a huge bronze ding cauldron standing beside the altar, its reliefs dense and heavy',
          'phoenix feathers of painted light drifting loose from the wall and floating upward',
        ],
      },
      {
        key: 'celestial', name: '天体远景',
        opts: [
          'a vast immortal city spread across the cloud in the far distance, its roofs fading with haze',
          'tiered floating halls on both sides beyond the wall',
          'dusk sky beyond the eaves, warm and enormous',
          'a distant line of cloud with the roofs of a city emerging from it',
        ],
      },
      {
        key: 'cloud', name: '云与大气',
        opts: [
          'continuous cloud sea filling the lower frame, volume and shadow in every fold',
          'fine incense smoke drifting in slow vertical ribbons',
          'golden dust particles suspended in the air and glittering',
          'thin mist lying across the altar surface',
        ],
      },
      {
        key: 'light', name: '光影',
        opts: [
          'golden hour backlight, warm orange rimming everything, deep shadow in the folds',
          'dusk pink-orange wash, soft diffusion, holy light beam from the wall',
          'low warm side light across the altar, hard shadow lines on the jade',
          'two lights crossing: warm dusk from behind the wall, cold fill from the cloud below',
        ],
      },
      {
        key: 'material', name: '材质植被',
        opts: [
          'matte bronze with patina, thick cast relief, heavy and cold',
          'painted wall pigment with visible brush texture and slight cracking',
          'warm jade with carved lines, frost of dust in the grooves',
          'embroidered silk banners hanging stiff with gold thread',
        ],
      },
      {
        key: 'palette', name: '色板',
        opts: [
          'phoenix blue, teal, vermilion and gold against pale jade',
          'warm amber dusk with cold bronze and bone-white stone',
          'deep red and gold, cloud white at the base',
          'muted stone grey with one blazing band of orange at the horizon',
        ],
      },
    ],
  },
];

/** 每条线固定的收尾画风句：写实 PBR，明确「空场」「无人物」，压掉插画感 */
export const JUWU_STYLE =
  'photoreal PBR materials, cinematic epic scale, 8K detail, '
  + 'deep depth of field, Chinese mythic fantasy, empty stage with no people and no characters and no text and no watermark';

/**
 * 共享的「材质 + 空间比例 + 光影」补强句。
 * 巨物仙境的旧版收尾反复写 atmospheric haze / volumetric light through mist，
 * 模型会把整幅统一糊一层雾，微反差被压平，观感就是「结构对但画质虚」。
 * 这里改成：雾只留在远景，近中景必须硬、必须有可读材质和明确尺度。
 */
export const JUWU_DETAIL =
  'Readable physical materials on every surface: wet basalt and cracked stone joints, weathered bronze with patina, '
  + 'carved pale jade with visible tool marks, glazed roof tile, coarse rock grain, standing water with sharp reflections. '
  + 'Strong spatial proportion: the main giant structure enters from the bottom edge and runs out of the top of frame, '
  + 'the ground plane foreshortens steeply, mid-ground and far-ground separated by real occlusion and scale steps. '
  + 'One dominant light direction with crisp shadow edges and bright hard highlights; '
  + 'volumetric haze only in the far distance, near and middle ground hold high micro-contrast and sharp local detail.';

/** 单镜：8+1 层各抽一条，拼成一段可直接喂文生图的英文场景句 */
export function buildJuwuScene(seed: number): { scene: JuwuScene; text: string } {
  const rand = motionRand(seed);
  // 世界观用取模轮转：相邻镜号种子差固定，取模能把六条线均匀铺开，不会连着几镜同一座山
  const idx = Math.abs(Math.floor(seed)) % JUWU_SCENES.length;
  const scene = JUWU_SCENES[idx];
  const parts = scene.layers
    .filter((l) => l.key !== 'palette')
    .map((l) => l.opts[Math.floor(rand() * l.opts.length) % l.opts.length]);
  const palette = scene.layers.find((l) => l.key === 'palette');
  const color = palette ? palette.opts[Math.floor(rand() * palette.opts.length) % palette.opts.length] : '';
  const text = `Vertical nine-by-sixteen establishing view of an empty stage, no people anywhere in frame. `
    + `${scene.anchor}. ${parts.join('. ')}. Colour palette: ${color}. ${JUWU_DETAIL} ${JUWU_STYLE}.`;
  return { scene, text };
}

/** 随机但避开上一镜用过的世界观，让六条线轮着来 */
export function buildJuwuSceneAvoid(seed: number, avoidSceneId?: string): { scene: JuwuScene; text: string } {
  let out = buildJuwuScene(seed);
  if (avoidSceneId && out.scene.id === avoidSceneId) {
    const others = JUWU_SCENES.filter((s) => s.id !== avoidSceneId);
    if (others.length) {
      const rand = motionRand(seed + 37);
      const scene = others[Math.floor(rand() * others.length) % others.length];
      const parts = scene.layers.filter((l) => l.key !== 'palette')
        .map((l) => l.opts[Math.floor(rand() * l.opts.length) % l.opts.length]);
      const palette = scene.layers.find((l) => l.key === 'palette');
      const color = palette ? palette.opts[Math.floor(rand() * palette.opts.length) % palette.opts.length] : '';
      out = {
        scene,
        text: `Vertical nine-by-sixteen establishing view of an empty stage, no people anywhere in frame. `
          + `${scene.anchor}. ${parts.join('. ')}. Colour palette: ${color}. ${JUWU_DETAIL} ${JUWU_STYLE}.`,
      };
    }
  }
  return out;
}

/** 背景图要求的负面词：把「人」和「字」都堵死 */
export const JUWU_NEGATIVE =
  'people, person, human, character, figure, silhouette of a person, crowd, hands, face, portrait, text, letters, watermark, logo, cartoon, illustration, painting, sketch, q-version, distorted architecture, low resolution, blurry, hazy, fog wash, washed out, low micro-contrast, soft focus';

/**
 * 巨物仙境的舞台提示词：与「背景合成」同一条路 ——
 * 场地已经在参考图 1 的像素里（人物是后面合成的），所以这里只锁人、锁唱、锁运镜。
 */
export const DEFAULT_STAGE_PROMPT_JUWU =
  'Reference image 1 is the only singer in this shot, already standing inside the environment shown in it: '
  + 'keep the same face shape, brows, eyes, nose and lips, the face fully visible, clearly lit and turned toward the camera the whole time, never turning its back. '
  + 'Keep her hairstyle, her outfit and her overall silhouette exactly as in Reference image 1 — only the camera moves, never redesign her clothes, hair or body. '
  + 'The environment is the one already in Reference image 1: the same mountain, the same water, the same sky, the same light, seen from the same place. '
  + 'Do not replace it, do not add new buildings, do not change the time of day. '
  + 'She sings live into a handheld mic, mouth opening clearly on the lyrics, weight and head moving with the beat, '
  + 'hair and hem lifting in the moving air, correct contact shadow where she meets the ground. '
  + 'Camera: cinematic wide lens with extreme depth, the environment reading huge behind her, '
  + '{motion} '
  + '{story} '
  + 'Photoreal PBR rendering, crisp micro-detail, sharp local contrast, 8K detail, no text, no watermark, '
  + 'no extra people, no crowd, no modern objects.';
