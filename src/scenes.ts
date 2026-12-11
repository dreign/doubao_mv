/** MV 主题场景预设。
 *  desc 用中文逗号分隔的词组：
 *   - 分镜台交给后端 auto_mv.py 的 SCENE_EN 词典逐行翻译成英文写进每镜提示词；
 *   - 导演台直接把中文拼进提示词模板。
 *  因此这里选用的词都落在后端词典里，避免翻译时被丢弃。
 *  en 是给导演台 / Pika 画布直接用的完整英文场景句：一条写完
 *  空间 · 人物占比 · 材质 · 天气 · 光影 · 色调 · 镜头 · 机位 · 光圈 · 景深。
 *  命中预设时优先用 en（比三个中文词更稳），没写 en 的预设退回 desc。
 *  每个预设一行 = 一个场景；分镜台里用户可自行加行做多场景轮换。 */
export type ScenePreset = { id: string; name: string; desc: string; en?: string };

export const SCENE_PRESETS: ScenePreset[] = [
  {
    id: 'modern-stage', name: '现代舞台', desc: '现代舞台，聚光灯，乐队背景',
    en: 'a wide proscenium stage with a deep charcoal backdrop and a low band platform behind, '
      + 'the singer standing at lower centre and filling about one third of the frame height, '
      + 'polished dark wood deck with soft matte reflections and brushed-metal rigging, '
      + 'dry indoor air with faint haze, '
      + 'a hard white top light plus a warm amber side wash from the left, '
      + 'cool teal shadows against warm highlights, a cool-to-warm concert palette, '
      + '35mm lens, camera at chest height slightly below the eye line, f/2.0, '
      + 'shallow depth of field with the band falling into soft bokeh',
  },
  {
    id: 'big-concert', name: '大型演唱会', desc: '演唱会，体育馆，观众，烟火',
    en: 'a stadium-scale arena with tiered seating full of audience silhouettes and a wide LED wall behind, '
      + 'the singer small in the lower third while the crowd fills the upper half, '
      + 'glossy black metal stage deck with mirror-like reflections, light sticks and confetti in the air, '
      + 'dry night air with heavy beam haze, '
      + 'sweeping magenta and cyan spotlights crossing above, '
      + 'saturated concert grade with crushed blacks, '
      + '24mm wide lens, camera at low stage-edge height, f/2.8, '
      + 'deep depth of field across the stage with the audience softened',
  },
  {
    id: 'live-band', name: '乐队现场', desc: '舞台，乐队背景，霓虹，夜晚',
    en: 'an intimate club stage with brick walls, a drum kit and stacked amps behind, '
      + 'the singer at lower centre filling about forty percent of the frame height, '
      + 'worn wooden floor with scuff marks and a sticky sheen, '
      + 'damp cellar air, neon signs glowing from off-frame, '
      + 'dim tungsten key with magenta neon rim light, '
      + 'warm amber shadows with magenta accents, a cramped club palette, '
      + '50mm lens, camera at waist height, f/1.8, '
      + 'very shallow depth of field with the amps melting into bokeh',
  },
  {
    id: 'landscape', name: '山水景色', desc: '山，湖，雾，水墨',
    en: 'a misty mountain lake with layered karst peaks receding into fog and a low stone ledge in the foreground, '
      + 'the singer seated small in the lower quarter of the frame, '
      + 'wet granite and pale sand textures, '
      + 'overcast drizzle with drifting mist, '
      + 'cool diffuse daylight with no hard shadow, '
      + 'desaturated ink-wash palette of grey-green and bone white, '
      + '35mm lens, camera at knee height near the water, f/4, '
      + 'deep depth of field with the peaks fading into haze',
  },
  {
    id: 'rainy-overpass', name: '雨夜天桥', desc: '雨夜天桥，霓虹，孤独',
    en: 'a narrow city overpass at night with wet railings and a blurred skyline behind, '
      + 'the singer standing at lower centre filling about one third of the frame height, '
      + 'wet asphalt with long neon reflections, '
      + 'steady rain and dripping water, '
      + 'sodium street lamps plus pink and blue neon spill, '
      + 'cold blue shadows with warm sodium highlights, a wet night palette, '
      + '50mm lens, camera at shoulder height under the awning, f/1.8, '
      + 'shallow depth of field with raindrops sparkling as bokeh',
  },
  {
    id: 'seaside-sunset', name: '海边日落', desc: '海边日落，温暖',
    en: 'an open beach at golden hour with a calm sea and a low sun on the horizon, '
      + 'the singer standing at lower third with wind-blown hair and about one third of the frame height, '
      + 'wet sand with a thin film of water and soft foam, '
      + 'clear sky with a light breeze, '
      + 'backlit warm sun flare with a soft bounce fill from the sand, '
      + 'golden amber and coral tones, '
      + '35mm lens, camera at chest height facing into the sun, f/2.2, '
      + 'shallow depth of field with the waves turning into golden bokeh',
  },
  {
    id: 'ancient-corridor', name: '古风夜廊', desc: '古风街道，月光，夜晚',
    en: 'a wooden corridor of an ancient courtyard at night, red lacquered pillars and lattice windows receding in perspective, '
      + 'the singer at lower centre filling about one third of the frame height, '
      + 'aged timber grain, grey stone paving and hanging silk lanterns, '
      + 'still dry night air, '
      + 'warm lantern glow from the right with cool moonlight rim from above, '
      + 'deep crimson and ink-black palette, '
      + '50mm lens, camera at chest height on the corridor axis, f/2.0, '
      + 'shallow depth of field with the lanterns blooming softly',
  },
  {
    id: 'cyber-city', name: '赛博都市', desc: '赛博朋克，霓虹街道，夜晚',
    en: 'a rain-soaked cyberpunk street with stacked signage, holographic billboards and steam vents, '
      + 'the singer at lower centre filling about one third of the frame height, '
      + 'wet concrete and chrome with mirror reflections, '
      + 'night drizzle and rising steam, '
      + 'hard cyan and magenta neon from both sides, '
      + 'high-contrast teal-and-magenta grade with glowing highlights, '
      + '24mm lens, camera at hip height in the middle of the street, f/2.0, '
      + 'medium depth of field with distant signs turning into glow',
  },
  {
    id: 'campus-rooftop', name: '校园天台', desc: '校园天台，黄昏',
    en: 'a school rooftop at dusk with low parapet walls, water tanks and a hazy city skyline, '
      + 'the singer standing at lower centre filling about one third of the frame height, '
      + 'weathered concrete with chalk marks and a rusty railing, '
      + 'clear sky with a light evening breeze, '
      + 'low warm sun from behind the buildings plus cool sky fill, '
      + 'peach and dusty blue palette, '
      + '35mm lens, camera at chest height near the railing, f/2.8, '
      + 'medium depth of field with the city softened',
  },
  {
    id: 'desert-highway', name: '沙漠公路', desc: '沙漠，公路，日落',
    en: 'an empty desert highway running to a flat horizon with heat shimmer and distant mesas, '
      + 'the singer standing on the asphalt at lower third filling about one third of the frame height, '
      + 'cracked asphalt with sand drifts and bleached rock, '
      + 'dry clear sky with fine dust in the air, '
      + 'hard low sunlight casting a long shadow to the left, '
      + 'burnt orange and pale sand tones, '
      + '35mm lens, camera at waist height on the centre line, f/4, '
      + 'deep depth of field all the way to the horizon',
  },
  {
    id: 'snow-mountain', name: '雪山孤影', desc: '雪山，冬天，孤独',
    en: 'a snow-covered mountain slope with wind-carved ridges and a lone pine, '
      + 'the singer standing small at lower centre filling about a quarter of the frame height, '
      + 'powder snow with blue-grey ice crust, '
      + 'light snowfall with drifting spindrift, '
      + 'overcast cold daylight with a faint warm sun break, '
      + 'icy blue and white palette, '
      + '50mm lens, camera at chest height in the snow, f/2.8, '
      + 'medium depth of field with the peaks fading into white',
  },
  {
    id: 'forest', name: '森林秘境', desc: '森林，清晨，雾，魔法',
    en: 'a deep mossy forest at dawn with tall trunks, hanging vines and a soft clearing, '
      + 'the singer standing at lower centre filling about one third of the frame height, '
      + 'wet bark, moss carpet and scattered ferns, '
      + 'light ground fog with dew, '
      + 'god rays breaking through the canopy from the upper left, '
      + 'cool green shadows with warm shaft highlights, a mossy green palette, '
      + '35mm lens, camera at chest height among the ferns, f/2.0, '
      + 'shallow depth of field with the trunks layering into bokeh',
  },
  {
    id: 'flower-field', name: '花海晴日', desc: '花海，春天，晴天，浪漫',
    en: 'an open flower field under a bright spring sky with rolling hills behind, '
      + 'the singer standing at lower centre filling about one third of the frame height, '
      + 'soft grass and dense blossom heads in the foreground, '
      + 'clear sky with a gentle breeze, '
      + 'warm high sun with a soft bounce from the petals, '
      + 'fresh pink, white and light green palette, '
      + '50mm lens, camera at waist height inside the flowers, f/1.8, '
      + 'very shallow depth of field with the foreground petals blurred',
  },
  {
    id: 'music-festival', name: '音乐节', desc: '音乐节，人群，烟火，夜晚',
    en: 'an outdoor festival ground at night with a ferris wheel, crowd silhouettes and stage scaffolding, '
      + 'the singer at lower centre filling about one third of the frame height, '
      + 'trampled grass and muddy ground with scattered cups, '
      + 'light summer rain with drifting smoke, '
      + 'laser beams and a warm stage wash from the right, '
      + 'saturated purple and orange grade, '
      + '24mm lens, camera at chest height inside the crowd, f/2.8, '
      + 'medium depth of field with the crowd lights as bokeh',
  },
  {
    id: 'cafe', name: '咖啡馆', desc: '咖啡馆，雨天，温暖，安静',
    en: 'a quiet corner cafe on a rainy afternoon, a window with streaked raindrops and a wooden counter behind, '
      + 'the singer seated at lower centre filling about one third of the frame height, '
      + 'worn oak table, ceramic cup and linen textures, '
      + 'steady rain outside, '
      + 'soft window daylight from the left plus a warm pendant lamp, '
      + 'muted cream and walnut tones, '
      + '50mm lens, camera at eye level across the table, f/1.8, '
      + 'very shallow depth of field with the street melting outside the glass',
  },
  {
    id: 'subway', name: '地铁站', desc: '地铁站，夜晚，人群',
    en: 'an underground metro platform at night with tiled walls, a departing train and waiting silhouettes, '
      + 'the singer at lower centre filling about one third of the frame height, '
      + 'glazed ceramic tiles, steel rails and polished concrete, '
      + 'dry tunnel air with faint dust, '
      + 'cold fluorescent strips overhead plus warm train light, '
      + 'cool cyan-grey palette with amber accents, '
      + '35mm lens, camera at chest height on the platform edge, f/2.2, '
      + 'medium depth of field with the tunnel falling dark',
  },
  {
    id: 'ancient-town', name: '古镇雨巷', desc: '古镇，雨天，水墨',
    en: 'a narrow stone alley in a water town during light rain, whitewashed walls and tiled eaves closing in, '
      + 'the singer at lower centre filling about one third of the frame height, '
      + 'wet flagstones with moss in the joints and weathered wooden shutters, '
      + 'steady drizzle with mist over the canal, '
      + 'overcast diffuse light with a warm lantern glow far down the alley, '
      + 'muted ink-grey and jade palette, '
      + '35mm lens, camera at chest height on the alley axis, f/2.8, '
      + 'deep depth of field down the alley with the far end in haze',
  },
  {
    id: 'starry-grassland', name: '星空旷野', desc: '星空，草原，夜晚',
    en: 'an open grassland under a clear starry night with the Milky Way overhead and low hills on the horizon, '
      + 'the singer standing at lower centre filling about one third of the frame height, '
      + 'dry grass with dew and bare earth, '
      + 'clear cold air with no cloud, '
      + 'faint moonlight from above plus a warm practical lamp at the left, '
      + 'deep indigo and silver palette, '
      + '24mm lens, camera at chest height tilted slightly up, f/1.8, '
      + 'deep depth of field with the horizon and stars sharp',
  },
];

/** 随机抽一个场景描述（直接可填进 textarea / params.scene） */
export function pickRandomScene(): string {
  return SCENE_PRESETS[Math.floor(Math.random() * SCENE_PRESETS.length)].desc;
}

/** 按 id 取预设（画布里存的是 desc 文本，id 只用于 UI 高亮匹配） */
export function sceneById(id: string): ScenePreset | undefined {
  return SCENE_PRESETS.find((p) => p.id === id);
}

/** 当前文本命中哪个预设（用于 chip 高亮）；自定义文本返回 undefined */
export function matchScenePreset(desc: string): ScenePreset | undefined {
  const key = (desc || '').trim();
  return SCENE_PRESETS.find((p) => p.desc === key);
}

/** 提示词里真正要用的场景句：命中预设且写了 en 就用 en（一条写完空间/占比/材质/天气/光影/色调/镜头/机位/光圈/景深），否则用原文 */
export function scenePromptText(desc: string): string {
  const key = (desc || '').trim();
  if (!key) return '';
  return matchScenePreset(key)?.en || key;
}
