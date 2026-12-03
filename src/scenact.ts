/**
 * 🎬 场景 × 动作模板库（「场景×动作画布」专用）。
 *
 * 两条独立的模板池：
 *  - SCENE_TEMPLATES：背景场景（环境实体 + 光线 + 氛围），只写「看得见的东西」，
 *    不写「字幕 / 水印 / XX入画」这类会被 H3 画成文字的词（沿用 motion.ts 的实测结论）。
 *  - ACTION_TEMPLATES：80 个「有脸」的动作。每个动作都是一次完成的单发决意动作
 *    （一记劈、一次跳、一招开大），不在一条镜头里塞多个攻防——实测多动作会让模型糊成一团。
 *
 * 分镜规则：随机组合场景与动作，同一批镜头里先把两个池各洗一遍再配对，
 * 保证一轮以内每个场景、每个动作都只出现一次，且相邻两镜不撞场景/动作；
 * 超过一轮镜数时换一个错位重新洗，组合结果与上一轮不同（尽量不重复）。
 *
 * 提示词里人物永远是「参考图里的人」：动作描述只写身体怎么动、气劲怎么走，
 * 不写长相与服装，脸由参考图决定（模板里另有「脸部清晰完整并始终朝向镜头」的硬约束，
 * 因为动作幅度大时模型很容易把人转身背对镜头，正片就看不到脸了）。
 */

import { motionRand, shuffle, MOTION_SIZE, type Motion } from './motion';

export type SceneTemplate = {
  id: string;
  /** 界面 chip 上的短名 */
  name: string;
  /** 写进提示词的场景描述（中文，可被 H3 直接理解） */
  text: string;
  /** 地标类场景的景别下限：太近会把地标裁掉，只剩一堵墙或塔身 */
  sizeHint?: '中景' | '中全景' | '全景' | '大全景';
};

export type ActionTemplate = {
  id: string;
  name: string;
  /** 写进提示词的动作描述：单发动作 + 气劲/残影等视觉反馈 */
  text: string;
};

export const SCENE_TEMPLATES: SceneTemplate[] = [
  { id: 'space-station', name: '太空舱', text: '空间站的弧形舷窗外是深蓝色的地球与漫天星海，舱内是冷白色的仪表灯与金属骨架，微光在面罩上反出细线' },
  { id: 'stadium-concert', name: '万人演唱会', text: '巨型体育场演唱会现场，层层叠叠的观众举着荧光棒形成一片光海，头顶扫过交叉的追光，舞台边缘喷出干冰与金色纸屑' },
  { id: 'desert-dune', name: '沙漠沙丘', text: '黄昏的沙漠沙丘，起伏的沙脊拉出长长的影子，风把细沙吹成薄薄的金色烟雾，天边是一整片橘红到紫的渐变' },
  { id: 'starry-grass', name: '草原星夜', text: '无边的草原在深夜里铺开，银河横过天际，远处一圈低矮的帐篷亮着暖灯，草尖被夜风吹得层层伏倒' },
  { id: 'cyber-street', name: '赛博雨街', text: '赛博朋克风格的雨夜街道，密集的霓虹招牌把积水染成粉紫与青色，全息广告在半空浮动，路面积水映出被拉长的人影' },
  { id: 'palace-hall', name: '宫殿大殿', text: '古代宫殿的宏伟大殿，朱红立柱与鎏金斗拱一直延伸到殿顶，两侧长明灯排成两列，地面金砖反射出温润的烛光' },
  { id: 'snow-summit', name: '雪山之巅', text: '雪山之巅的冰脊，脚下是翻涌的云海，凛冽的雪粒被强风横向吹过，天空是极干净的深蓝' },
  { id: 'lava-crater', name: '火山口', text: '火山口边缘的黑色玄武岩地面，裂缝里透出橙红色的岩浆光，上升的热浪让远处景物轻微扭曲，空气里飘着火星' },
  { id: 'underwater', name: '海底', text: '幽蓝的海底世界，成群的鱼从身边掠过，珊瑚与海草随水流轻轻摆动，上方是摇晃的水面光斑与一道道光柱' },
  { id: 'rain-forest', name: '雨林瀑布', text: '热带雨林的瀑布下方，水雾在阳光里散成白色薄纱，巨大的蕨叶与藤蔓垂在四周，湿滑的岩石上长满青苔' },
  { id: 'ruins-factory', name: '废墟工厂', text: '废弃的重工业厂房，断裂的钢梁与生锈的管道交错，天窗漏下几束斜光，空气里悬着细小的灰尘' },
  { id: 'future-lab', name: '未来实验室', text: '未来感实验室的环形大厅，墙面是流动的蓝色数据光带，悬浮的全息模型缓慢旋转，地面光洁得像镜面' },
  { id: 'sakura-yard', name: '樱庭', text: '日式庭院里的樱花树，满树花枝垂到石阶上，落花在微风中飘过纸灯与木廊，池塘映出淡粉的天光' },
  { id: 'wheat-field', name: '金色麦田', text: '一望无际的金色麦田，麦穗被风吹成一层层波浪，低空的太阳把麦芒照成透明的金色，远处有一道深色的田埂' },
  { id: 'rooftop-night', name: '城市天台', text: '城市高楼的屋顶天台，脚下是成片亮起的楼宇灯火与车流，夜风吹动围栏边的铁链，远处是微微发亮的城市天际线' },
  { id: 'subway-car', name: '末班地铁', text: '末班地铁的车厢内部，头顶灯管忽明忽暗，空座位一排排向后退去，车窗外是飞速掠过的隧道灯光' },
  { id: 'library-dome', name: '藏书穹顶', text: '古老图书馆的圆形穹顶大厅，书架沿墙盘旋而上，穹顶彩绘玻璃漏下彩色光斑，空气里有细小的浮尘' },
  { id: 'bamboo-mist', name: '竹林雾', text: '清晨的竹林深处，浓白雾气在竹节之间流动，地上铺着湿润的落叶，斜射的晨光被竹叶切成细条' },
  { id: 'old-street-rain', name: '雨夜老街', text: '雨夜的老街，两侧是斑驳的木楼与挑出的灯笼，湿石板路映出暖黄灯影，雨丝在光里拉成密密的斜线' },
  { id: 'airport-runway', name: '机场跑道', text: '深夜机场的跑道，一排排跑道灯向远处收束成透视点，起降的机身灯在低空划过，地面反着细长的白光' },
  { id: 'frozen-lake', name: '冰湖极光', text: '冰封的高原湖面，冰层里嵌着层层气泡与裂纹，天上是缓慢流动的绿色极光，雪地被照成淡青色' },
  { id: 'cloud-city', name: '云端浮岛', text: '云端之上的浮空岛屿，断裂的岩块悬在半空，瀑布从岛缘垂落进云海，远处有另一座岛在阳光里发亮' },
  { id: 'glass-tower', name: '玻璃塔顶', text: '超高层玻璃塔的观光层，四周是悬空的城市全景，玻璃上反射出另一重天际线，室内只剩一圈冷白的间接光' },
  { id: 'underground-ring', name: '地下拳场', text: '地下拳场，四周围着铁丝网与成排的观众，头顶射灯打出一束束锥形光，地面是磨得发亮的旧木板' },
  { id: 'lotus-pond', name: '荷塘', text: '盛夏的荷塘，荷叶层层铺到天边，水面上立着零星的荷花，傍晚的低光把水面染成暖金色，蜻蜓掠过水面' },
  { id: 'cathedral', name: '神殿光柱', text: '哥特式神殿的中殿，高窗把阳光切成一根根巨大的光柱落在石地上，两侧烛台排成长列，空气里的尘粒清晰可见' },
  { id: 'gobi-yardang', name: '戈壁雅丹', text: '戈壁里的风蚀雅丹地貌，一座座土台像被削过的船，风卷着沙粒贴地奔流，天空是低饱和的土黄' },
  { id: 'neon-club', name: '霓虹舞池', text: '夜店的霓虹舞池，激光从头顶扫过形成一片流动的网格，烟雾在光里翻卷，四周是随节拍亮灭的灯墙' },
  { id: 'vintage-train', name: '古董车厢', text: '复古列车的包厢车厢，木质墙板与黄铜扶手被灯光镀上一层暖色，窗帘随震动轻晃，窗外是流动的田野' },
  { id: 'spaceship-cabin', name: '星舰驾驶舱', text: '星际飞船的驾驶舱内部，前方是铺满星空的全景窗，仪表板上跳动着橙色数据流，冷光从下方打在舱壁上' },
  // ── 第二批：现实里看不到的场景（宇宙/仙界/微观/超现实/巨构） ──
  { id: 'alien-twinmoon', name: '双月外星城邦', text: '两轮巨大月亮低垂在地平线上，尖塔状建筑群层层叠起，悬浮平台之间连着细长的光桥，空气里浮着细密的尘埃光' },
  { id: 'alien-jungle', name: '发光外星丛林', text: '外星丛林里长着蓝紫色的发光植物，巨大的孢子在空中缓慢漂浮，地面覆盖着会发亮的苔藓' },
  { id: 'asteroid-mine', name: '小行星采矿站', text: '碎石带中的采矿站，环形结构缓慢旋转，矿料在管道里流动，远处是翻涌的星尘' },
  { id: 'blackhole', name: '黑洞吸积盘', text: '黑洞边缘的橙色吸积盘，星光被拉成环形的细线，空间出现轻微的弯曲，尘埃在高速旋转' },
  { id: 'gas-giant', name: '气态巨行星', text: '气态巨行星的云顶，琥珀色云海一层层翻滚，云中划过紫色闪电，下方是深不见底的云沟' },
  { id: 'immortal-palace', name: '仙界云海仙宫', text: '白玉与鎏金的楼阁浮在云海之上，长廊顺着云势延伸，仙鹤成群掠过，天光是淡青与浅金' },
  { id: 'heaven-gate', name: '南天门天梯', text: '千级白玉台阶直入云中，两侧各立一排金甲身影，云在阶前翻涌，顶上是厚重天门的轮廓' },
  { id: 'underworld-ferry', name: '黄泉渡口', text: '黑水缓缓流动，岸边开满成片的彼岸花，河上漂着纸灯，远处是一艘无人的渡船与灰白的雾' },
  { id: 'heaven-light-gate', name: '天堂光门', text: '纯白的穹顶与柱廊，尽头是一扇巨大的光之门，光尘从门里向上飘散，地面反着柔和的白光' },
  { id: 'storm-olympus', name: '雷云神山', text: '云层之上的巨柱神殿，紫色雷云在柱间缠绕，闪电在远处劈落，石阶被雨水打得发亮' },
  { id: 'cell-cosmos', name: '细胞宇宙', text: '人物身后是悬浮的巨型细胞膜，半透明的膜面上流动着发光的脉络，菌丝在四周缓慢游动，背景呈深紫与青色' },
  { id: 'neuron-dome', name: '神经元穹顶', text: '发光的神经元网络像星云一样铺满穹顶，突触之间的光点沿细线流动，空间呈深蓝与荧绿' },
  { id: 'crystal-inside', name: '晶体内部', text: '棱镜般的晶体内部，无数重人影被折射到四壁，光线在棱面上折成彩虹的细线' },
  { id: 'dna-hall', name: 'DNA 长廊', text: '双螺旋结构横贯画面，链上的碱基发出蓝绿色的光点，长廊向远处收束，空气里有微弱的光雾' },
  { id: 'upside-waterfall', name: '倒悬瀑布', text: '瀑布的水流逆着重力向天上流成一柱，水花停在半空，下方是被水雾笼罩的岩壁' },
  { id: 'mirror-saltlake', name: '天空之镜', text: '薄薄的水层铺在盐湖上，把天空与人影连成一体，远处的地平线消失，云在脚下也有倒影' },
  { id: 'mirror-maze', name: '无尽镜面迷宫', text: '由镜面墙组成的迷宫，同一个人影在无数个反射里重复，光在棱角处形成锐利的高光' },
  { id: 'dyson-ring', name: '戴森球边缘', text: '恒星外围的巨型环带缓缓转动，环带的缝隙里能看到下方燃烧的恒星表面，光被切成一条条' },
  { id: 'antigrav-city', name: '反重力都市', text: '楼宇倒挂在头顶，车流沿着天花板上的轨道流动，地面上浮着被重力甩下的碎片' },
  { id: 'warp-gate', name: '星际跃迁门', text: '巨大的环形门框立在荒漠上，门内是旋转的星云与拉长的星光，门框边缘跳动着能量火花' },
  { id: 'glow-mushroom', name: '荧光蘑菇林', text: '巨型荧光蘑菇高过人头，菌盖下不断落下发光孢子，地面像铺了一层蓝色的雾' },
  { id: 'sky-rift', name: '天空裂缝', text: '天穹裂开一道发光的缝，光柱与碎片从裂缝里落下，周围的云被撕成条状' },
  { id: 'world-tree', name: '世界树冠', text: '巨树的主干穿过云层，枝叶之间挂着石台与藤桥，叶隙漏下成片的光斑' },
  { id: 'bone-waste', name: '巨兽骸骨荒原', text: '白色巨型骨架横卧在荒原上，肋骨像拱门一样立起，风把沙吹过骨缝' },
  { id: 'frozen-city', name: '时间静止之城', text: '雨滴与纸片停在空中，行人的动作被定格，整座城市没有一丝流动，只有光在缓慢移动' },
  { id: 'steampunk-city', name: '蒸汽朋克机械城', text: '黄铜齿轮与蒸汽管道堆叠成城，白色蒸汽从管道口喷出，巨大的指针在塔楼上转动' },
  { id: 'moon-base', name: '月球基地', text: '灰白的环形山之间立着圆顶基地，地球悬在天边，地面布满车辙与太阳能板' },
  { id: 'cloud-tsunami', name: '云中海啸', text: '水墙在云层之上推进，浪头被定格成翻卷的形状，水花悬在空中，云被压成沟槽' },
  { id: 'lava-city', name: '熔岩地下城', text: '黑曜石桥跨过岩浆瀑布，热气把远处的景物扭曲，桥下是流淌的橙红色熔岩' },
  { id: 'glacier-cave', name: '冰川蓝洞', text: '冰川内部的蓝洞，冰壁透出幽蓝的光，冰柱从顶部垂落，地面是光滑的冰面' },
  // ── 第三批：世界地标（白天/黄昏/剪影为主，避开有版权争议的夜间灯光秀） ──
  { id: 'fuji-sakura', name: '富士山樱花', sizeHint: '中全景', text: '樱花的粉色树冠铺在前景，远处是富士山锥形的雪顶，湖面映出一整座山的倒影，天光是淡青' },
  { id: 'tokyo-tower', name: '东京塔', sizeHint: '全景', text: '橙红色的钢铁塔身由四根支脚撑起，塔尖刺进夜色，塔下是成片亮起的城市灯海与车流' },
  { id: 'great-wall', name: '长城烽火台', sizeHint: '中全景', text: '砖石城墙顺着山脊蜿蜒起伏，方形烽火台立在最高处，山风把旗子吹得笔直，远山层层叠向天际' },
  { id: 'lujiazui', name: '陆家嘴夜色', sizeHint: '全景', text: '三座超高层塔楼立在江边：一座螺旋上升、一座顶部带方形孔洞、一座尖顶直插夜空，江面反出对岸的灯带' },
  { id: 'taj-mahal', name: '泰姬陵', sizeHint: '中全景', text: '白色大理石陵殿与四座宣礼塔对称展开，前方长条倒影池把人影与穹顶映成两半，晨光很淡' },
  { id: 'angkor', name: '吴哥窟', sizeHint: '中全景', text: '高棉石殿的塔尖被巨大的树根缠住，回廊的石柱排向深处，苔藓与光斑落在浮雕上' },
  { id: 'santorini', name: '圣托里尼', sizeHint: '中全景', text: '白墙蓝顶的教堂沿崖壁层层叠下，台阶被刷成白色，脚下的爱琴海蓝得发亮，风把三角梅吹得摇晃' },
  { id: 'seine', name: '塞纳河畔', sizeHint: '中全景', text: '石拱桥横跨塞纳河，岸边是旧书摊与梧桐，远处一座钢铁塔的剪影立在黄昏的天光里' },
  { id: 'colosseum', name: '罗马斗兽场', sizeHint: '中全景', text: '圆形斗兽场的三层拱券环廊层层叠起，残缺的墙面被夕阳照成暖黄，石缝里长出草' },
  { id: 'neuschwanstein', name: '新天鹅堡', sizeHint: '全景', text: '白色的城堡立在山脊上，尖塔成群，山雾从谷底升上来绕住堡脚，远处是深绿的林海' },
  { id: 'venice', name: '威尼斯水巷', sizeHint: '中全景', text: '窄水巷两侧是湿漉漉的旧墙与百叶窗，一座石拱桥跨过水面，贡多拉的船头贴着墙划过，水光在墙上晃' },
  { id: 'sagrada', name: '圣家堂', sizeHint: '中全景', text: '成片的石头尖塔彼此错落着向上收拢，塔间的窗洞透出光，石面被日光晒得很白，脚下一排鸽群' },
  { id: 'times-square', name: '时代广场', sizeHint: '中全景', text: '密集的霓虹广告牌把街面照成彩色，黄色出租车排成长队，井盖冒着白汽，远处的人群只作虚化的背景' },
  { id: 'golden-gate', name: '金门大桥', sizeHint: '全景', text: '橙红色的悬索桥跨过海湾，桥塔从低垂的雾里露出来，缆索在风里绷成弧线' },
  { id: 'machu-picchu', name: '马丘比丘', sizeHint: '全景', text: '梯田沿着山脊一层层叠下去，石城的屋墙贴着崖边，云雾从谷底漫上来' },
  { id: 'giza', name: '吉萨金字塔', sizeHint: '全景', text: '三座金字塔立在沙原上，最大的那座棱线被夕阳切出明暗，驼队的剪影从远处走过，沙尘压得很低' },
  { id: 'niagara', name: '尼亚加拉瀑布', sizeHint: '全景', text: '弧形水幕从崖口整片砸下，水雾升到半空把光散成白纱，雾里能看到一道彩虹' },
  { id: 'sydney-opera', name: '悉尼歌剧院', sizeHint: '全景', text: '白色的帆形屋顶层层叠向海湾，屋顶下的基座贴着水面，港湾里停着游艇' },
  { id: 'black-sand', name: '冰岛黑沙滩', sizeHint: '中全景', text: '黑色沙岸上立着一排玄武岩柱，浪把白沙推上来又拉回去，天色阴沉，风把水雾吹成横线' },
  { id: 'burj-khalifa', name: '哈利法塔', sizeHint: '全景', text: '镜面般的超高层塔身一层层向上收细，塔尖消失在低云里，塔下是喷泉与成排的棕榈' },
];

export const ACTION_TEMPLATES: ActionTemplate[] = [
  { id: 'kpop-wave', name: 'K-pop 律动', text: '踩着节拍做出 K-pop 舞蹈律动，肩膀与手臂一浪接一浪地向上推开，最后定格在单臂举高、下巴微抬的收势，视线对着镜头' },
  { id: 'breaking-freeze', name: '霹雳舞定格', text: '做一段霹雳舞，先以肩背着地快速旋转，再撑地弹起，结束时定格成一个单臂张开、身体侧倾的造型，回头看向镜头' },
  { id: 'kungfu-kick', name: '武术旋踢', text: '一记武术旋身踢，腰胯先拧出一个大弧线，腿影带着破空的残影横扫出去，收腿落地时重心稳稳压住，上身挺直看向前方' },
  { id: 'twin-blade', name: '双刃挥斩', text: '双手各持一柄短刃，一个转身把两道刃光交叉斩出，刃尖带出细长的光弧，斩完顺势低身回眸' },
  { id: 'seal-burst', name: '结印发阵', text: '双手在胸前快速结印，掌心之间浮起旋转的金色法阵，法阵猛地向外扩散成光环，人物在光环中心抬眼直视前方' },
  { id: 'sword-fly', name: '御剑悬停', text: '脚下踏着一柄发光的剑悬在半空，衣摆与发丝被上升的气流整片扬起，身体极稳地停住，低头俯视前方' },
  { id: 'super-takeoff', name: '超人起飞', text: '身体微微下沉蓄力，随后整个人笔直拔地而起，脚下炸开一圈向外扩散的气浪与碎石，头部抬起正对前方' },
  { id: 'hero-landing', name: '英雄落地', text: '从高处急速坠落，单膝砸地着陆，落点炸开一圈白灰色的冲击环与飞溅的碎石，随即抬起头，眼神笔直看向前方' },
  { id: 'aerial-flip', name: '空中翻身', text: '腾空完成一周半的空中翻身，四肢在最高点完全展开，落地时轻巧地屈膝卸力，随即抬头看向镜头' },
  { id: 'backflip-break', name: '后空翻落地', text: '原地起跳做一个后空翻，双脚落地时重重踏出两道沙尘，上身随惯性微微前倾，抬起眼看向前方' },
  { id: 'cape-turn', name: '甩披风转身', text: '手臂大幅横甩，身后的长披风被带起一整片弧面，身体只转半圈便停住，侧脸回望前方' },
  { id: 'sword-point', name: '拔剑斜指', text: '一把握住剑柄向外抽出，剑身斜指地面，剑尖垂下处扩散出一圈细碎的剑气与地面尘光，人物持剑半侧身抬头' },
  { id: 'palm-clash', name: '掌风对轰', text: '双掌向前推出，掌心凝出一层可见的气浪，气浪脱手后炸成向外扩散的冲击波，人物的头发被反向气流掀起，脸正对前方' },
  { id: 'dash-stop', name: '冲刺急停', text: '从画面深处全力冲向镜头，身后拖出一长串残影与沙尘，在近处急停侧身，鞋底擦出火星，抬头直视前方' },
  { id: 'robot-pop', name: '机械舞定格', text: '做一段机械舞，关节一节一节地卡点顿住，身体像被电流串起似的一路抖到指尖，最后定在一个歪头的造型上看向镜头' },
  { id: 'taichi-push', name: '太极推掌', text: '以云手带动身体缓慢划出一个大圆周，最后一步沉胯推掌，掌风把空气推出一道浅浅的波纹，目光平稳向前' },
  { id: 'spin-up', name: '撑地旋起', text: '单手撑地，把整个身体带着惯性旋起一圈半，双腿在空中剪开又收拢，落定时站直并看向前方' },
  { id: 'lightning-call', name: '召唤闪电', text: '单臂高举向天空，一道分叉的闪电从上方劈落缠在手臂与肩线上，电弧沿身体游走，人物仰头再转正看向镜头' },
  { id: 'glow-burst', name: '光柱爆发', text: '双臂向两侧张开，胸口与背后同时升起一道向上的光柱，气流把地面上的碎屑整片托起，人物在光里抬头' },
  { id: 'kneel-touch', name: '半跪抚地', text: '单膝落地，一只手按在地面，掌心向外扩散出一圈低伏的能量涟漪，随后慢慢抬起头看向前方' },
  { id: 'opera-flare', name: '云手亮相', text: '走出一个戏曲亮相的定点，转身甩开水袖，袖面在空中翻成一整条弧线，收袖时立定亮相看向前方' },
  { id: 'flying-kick', name: '空中飞踢', text: '助跑两步腾空，一记飞踢把腿笔直送出，脚背带出一道弧形的气流，落地时重心前压，抬眼看向前方' },
  { id: 'bow-arrow', name: '拉弓光矢', text: '侧身拉开一把长弓，弓弦被拉到满，弦上凝出一支发光的光矢，松弦时长发被后座力掀起，脸始终朝向前方' },
  { id: 'ground-shock', name: '震地重拳', text: '双拳收在身侧蓄力，随后一拳砸向地面，地面以拳头为圆心裂开一圈放射状的裂纹与扬尘，人物在尘雾里抬眼' },
  { id: 'whirl-kick', name: '旋风连踢', text: '原地接一记旋风腿，第二腿借第一腿的惯性再抽出去，腿影形成一条连续的圆弧，收势时单脚点地看向前方' },
  { id: 'drunken-fist', name: '醉拳出招', text: '身形摇晃着走出两步醉步，忽然整个人前倾一拳打出，拳到中途又拐了一个角度，收势时歪着头看向镜头' },
  { id: 'float-meditate', name: '悬浮打坐', text: '盘膝悬在半空，双手在膝上结印，身周浮起缓慢旋转的光尘，衣摆与发丝在无重力的气流里轻轻飘动，双眼平视前方' },
  { id: 'sky-thunder', name: '引雷天罚', text: '单指指向天空，天际压下一层滚动的雷云，雷光顺着手指灌下照亮整张脸，随后低下头直视前方' },
  { id: 'guitar-shred', name: '甩头弹奏', text: '抱着一把电吉他猛地甩头拨弦，音箱炸出一圈可见的声浪，全员跟着节拍甩动，抬头时正对前方' },
  { id: 'slide-freeze', name: '滑步抓镜', text: '低身滑步向前，最后一步急停并单手抓向前方，指尖几乎贴到镜头，身后扬起一道弧形尘雾，脸正对前方' },
  // ── 第二批：大招 / 空战 / 近身 / 表演 / 情绪，全部保持「脸朝镜头」 ──
  { id: 'glyph-paper', name: '凌空画符', text: '以指为笔在空气里画出符纹，金色符纸一张张成型并绕身成一圈，最后并指一点全部压向地面，人抬眼看向前方' },
  { id: 'palm-star', name: '掌心聚星', text: '掌心向上凝聚出一颗旋转的微型星体，光从指缝漏出，随后单手向前推出，星体拖着长尾飞出' },
  { id: 'iai-cross', name: '居合十字斩', text: '刀在鞘中蓄势，一步前冲拔刀横斩，刀光在身前交叉成十字，收刀时侧身回望前方' },
  { id: 'roar-wave', name: '仰天长啸', text: '仰头长啸，声浪以胸口为中心推出一圈圈可见的环形波纹，气浪把地面碎屑卷起，随后低头看向前方' },
  { id: 'stone-spikes', name: '拍地升石林', text: '双掌重重拍地，地面顺着裂纹升起一整排冰刺与石柱，碎冰四散，人物在石林前站直看向前方' },
  { id: 'glide-dive', name: '滑翔俯冲', text: '双臂张开借着风向前俯冲，衣摆与披风被气流扯成一条直线，贴近地面时拉起，脸朝向前方' },
  { id: 'blink-steps', name: '三段瞬移', text: '身形一散又一聚，连续三次闪现留下三段渐淡的残影，最后一次停在镜头前，正脸对着前方' },
  { id: 'light-rail', name: '光轨滑行', text: '脚下踩出一条发光的光轨，顺着弧线滑出，轨尾拖着火星与光屑，滑到尽头转身定格看向前方' },
  { id: 'inverted-walk', name: '倒悬行走', text: '身体倒挂在半空向前行走，重力像是反了过来，发丝与衣摆向上飘起，最后翻身站正看向前方' },
  { id: 'updraft-spin', name: '气流旋升', text: '被上升的气旋托着整个人升起，身体在原地慢慢旋转，衣摆展开成一朵，升到高处停住俯视前方' },
  { id: 'dodge-elbow', name: '侧闪肘击', text: '侧身闪过来势，顺势反手一记肘击砸出，肘尖带出一圈气浪，收势时站定看向前方' },
  { id: 'shoulder-charge', name: '铁山靠', text: '侧身沉肩，一记铁山靠撞出，肩背落点炸开一圈气浪，碎屑向两侧散开，撞完站定看向前方' },
  { id: 'nunchaku', name: '双截棍连挥', text: '双截棍在手里转成一整片光轮，棍影连成圆弧，最后一记上撩收棍定势看向前方' },
  { id: 'dagger-flip', name: '反手匕首', text: '反手持匕首翻腕划出一道细细的光线，刀身在指间转过半圈再停住，人物抬眼看向前方' },
  { id: 'combo-freeze', name: '三连击定势', text: '连续打出拳、肘、膝三下连击，每一击都带出一道短促的气浪，最后定格在一个前压的姿势上看向前方' },
  { id: 'spear-sweep', name: '长枪旋扫', text: '双手握住长枪横扫出一整圈，枪尖划出银色的圆弧，收枪时枪尾点地，抬头看向前方' },
  { id: 'fan-dance', name: '扇舞开屏', text: '折扇猛然展开，扇骨之间飞出一片光羽，随手臂划出半圆，收扇时侧身亮相看向前方' },
  { id: 'whip-crack', name: '长鞭抽裂', text: '长鞭整条甩出，鞭梢在空中炸开一圈白色的气环，鞭身回弹绕身一圈，收势时看向前方' },
  { id: 'tear-smile', name: '泪眼苦笑', text: '眼眶泛红，抬眼时一滴泪滑下，嘴角却牵起一个笑，脸正对前方不动' },
  { id: 'eyes-open-light', name: '迎光睁眼', text: '闭眼仰头迎向光，随后睁眼直视前方，光粒子沿着脸侧向上浮起' },
  { id: 'light-wings', name: '展开光翼', text: '双臂向两侧大张，背后展开一对由光构成的长翼，气流把碎屑向外推开，人物悬停看向前方' },
  { id: 'slide-corner', name: '滑铲过弯', text: '低身滑铲过弯，膝侧擦出一长串火花，滑到弯心处撑地起身看向前方' },
  { id: 'lift-boulder', name: '单手托举巨岩', text: '单手把一块巨岩举过头顶，岩石边缘不断掉落碎屑，手臂筋络绷起，托举时正脸朝向前方' },
  { id: 'hair-arc', name: '旋身甩发', text: '旋身半圈把长发甩成一整片弧面，发丝在空中的轨迹清晰可见，转回来时看向前方' },
  { id: 'sky-circle', name: '指天画圆', text: '手指在空中画出一个发光的圆环，圆环内映出另一片景象，画满一圈时手指停住看向前方' },
  { id: 'break-wall', name: '破墙而出', text: '侧肩撞穿一面砖墙，碎砖与灰尘向四周炸开，人物从破口里走出来看向前方' },
  { id: 'break-water', name: '破水而出', text: '从水面下破水而出，水花在身周炸成一圈水幕，水珠挂在发梢，破水后抬眼看向前方' },
  { id: 'sword-summon', name: '单手引剑', text: '并指一引，剑自行出鞘悬在身侧，剑身微微震颤并发光，人物让剑转半圈后看向前方' },
  { id: 'gather-power', name: '双手合十蓄力', text: '双掌在胸前合十，身周的气流向内收拢成一圈，光从掌缝里透出，随后缓缓抬头看向前方' },
  { id: 'wall-run', name: '蹬墙折返翻', text: '蹬着墙面向上跑几步，随后折返一个空翻落回地面，落地时屈膝卸力看向前方' },
  // ── 第三批：影视经典动作原型（只写动作类型，不写具体片名与角色） ──
  { id: 'dual-gun-walk', name: '双枪走位连射', text: '双手持枪一边前进一边连续射击，枪口火焰一下一下照亮脸侧，弹壳向两侧跳出，走到镜头前停住看向前方' },
  { id: 'reload-wall', name: '墙角换弹', text: '背贴墙角快速卸下弹匣换上新的，拉栓时抬眼确认前方，枪身在手里转半圈' },
  { id: 'blast-walk', name: '火光中走来', text: '背后爆开一团橙红的火光与飞散的碎片，人物从火光里转身走向镜头，脸上有火光闪动' },
  { id: 'sniper-scope', name: '狙击抬眼', text: '俯身在掩体后从瞄准镜上抬眼，手指拉动枪栓退出一枚弹壳，随后起身看向前方' },
  { id: 'pistol-faceoff', name: '抵近对峙', text: '手枪上膛后向前抵近一步，枪口压低，眼神直视前方不动' },
  { id: 'roof-leap', name: '檐上跃落', text: '在瓦檐上连踏几步，随后纵身跃下，瓦片被踩得碎起，落地时衣摆还没定住' },
  { id: 'bamboo-draw', name: '竹林拔剑', text: '竹林里侧身站定，缓缓抽出长剑，剑尖垂下一滴水，竹叶在风里斜斜落下' },
  { id: 'sleeve-sword', name: '广袖拂剑', text: '广袖横扫带出一整片弧面，顺势收剑入鞘，袖口在风里翻卷' },
  { id: 'darts-return', name: '飞镖回旋', text: '三枚飞镖从指间掷出，在空中绕出一个回旋的弧线再飞回手上，人物抬手接住看向前方' },
  { id: 'water-step', name: '点水而起', text: '一脚点在水面，涟漪向四周荡开一圈，借力整个人跃起，发梢带起水珠' },
  { id: 'suit-walk', name: '西装慢摇', text: '西装下摆随步伐摆动，人物不紧不慢地走向镜头，肩线稳，眼神不躲' },
  { id: 'kick-door', name: '踹门而入', text: '一脚踹开门板，门框向里塌下，人物踏着门槛走进来看向前方' },
  { id: 'rain-neon', name: '雨里抬头', text: '站在雨里抬头看向霓虹灯，雨水顺着脸侧滑下，光在眼底闪动' },
  { id: 'trunk-out', name: '后备箱翻出', text: '从汽车后备箱里翻出来落地，屈膝卸力，站起时抖了抖衣领看向前方' },
  { id: 'faceoff-turn', name: '对峙转身', text: '正面站定对峙片刻，随后侧身半转，只把侧脸留给镜头，眼神仍看向前方' },
  { id: 'armor-assemble', name: '护甲合体', text: '一块块机械护甲从四面飞回身上扣合，关节处亮起蓝光，最后胸甲扣死，抬头看向前方' },
  { id: 'energy-blade', name: '能量剑对峙', text: '手里一柄由能量构成的长剑亮起，刃缘有电流跳动，剑尖斜指，抬头看向前方' },
  { id: 'rift-dumped', name: '裂隙甩出', text: '被一道发光的裂隙甩出来，落地时向前滑出一段距离，碎光在身后拖成一条带' },
  { id: 'mech-cockpit', name: '机甲推杆', text: '坐在机甲驾驶舱里把推杆推到底，舱内灯光一片片扫过脸，抬头看向前方' },
  { id: 'cable-catch', name: '坠落抓缆', text: '从高处坠落中单手抓住一根缆绳，身体摆荡半圈，缆绳绷紧，抬头看向前方' },
];

/** 单镜命中的一对模板（场景 + 动作） */
export type SceneActionPair = {
  n: number;
  sceneId: string;
  sceneName: string;
  sceneText: string;
  actionId: string;
  actionName: string;
  actionText: string;
  /** 地标类场景的景别下限，拆镜时用来把镜头拉远 */
  sceneSize?: SceneTemplate['sizeHint'];
  /** 写进提示词 {story} 的整段：场景在前、动作在后 */
  text: string;
  /** 镜头列表上的短标签 */
  label: string;
};

/**
 * 排 n 镜的「场景 × 动作」组合。
 *
 * 规则（尽量不重复）：
 *  1. 两个池各自洗牌，按位置配对：一轮以内每个场景、每个动作各用一次，不会出现两个场景抢同一个动作；
 *  2. 每轮换池时把动作池错开一个步长（7），第二轮起的配对结果与上一轮不同；
 *  3. 相邻两镜不撞场景、不撞动作；真撞上了就和后一项互换位置；
 *  4. 同一对组合在整条片子里不重复出现。
 * 同一个 seed 排出同一套组合，便于复现和断点续跑。
 */
export function planSceneActions(n: number, seed: number): SceneActionPair[] {
  const count = Math.max(1, Math.floor(n) || 1);
  const rand = motionRand(seed + 44017);
  const scenes = SCENE_TEMPLATES;
  const actions = ACTION_TEMPLATES;
  const out: Omit<SceneActionPair, 'n' | 'text' | 'label'>[] = [];
  const used = new Set<string>();
  let prevScene = '';
  let prevAction = '';
  let round = 0;

  while (out.length < count) {
    const sceneDeck = shuffle(scenes, rand);
    const actionDeck = shuffle(actions, rand);
    const offset = (round * 7) % actions.length;
    const size = Math.max(scenes.length, actions.length);
    for (let k = 0; k < size && out.length < count; k++) {
      let s = sceneDeck[k % sceneDeck.length];
      // 相邻镜不撞场景：和后面一个换位（换不到就顺着往后找）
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
      while (used.has(`${s.id}|${a.id}`) && guard < actions.length * 2) {
        a = actionDeck[(k + offset + ++guard) % actionDeck.length];
      }
      used.add(`${s.id}|${a.id}`);
      out.push({
        sceneId: s.id, sceneName: s.name, sceneText: s.text, sceneSize: s.sizeHint,
        actionId: a.id, actionName: a.name, actionText: a.text,
      });
      prevScene = s.id;
      prevAction = a.id;
    }
    round += 1;
    // 池子都比镜数小很多时（镜数远超场景池）不再强行不重复，避免死循环
    if (round > 40) break;
  }

  return out.slice(0, count).map((p, i) => ({
    n: i + 1,
    ...p,
    text: `${p.sceneText}，${p.actionText}`,
    label: `${p.sceneName} × ${p.actionName}`,
  }));
}

/** 抽一对新的（只重抽某一镜用）：尽量避开已经排过的组合 */
export function rerollPair(seed: number, usedKeys: string[], avoidScene: string, avoidAction: string): Omit<SceneActionPair, 'n' | 'text' | 'label'> {
  const rand = motionRand(seed);
  const pool = 30 * 30;
  for (let k = 0; k < pool; k++) {
    const s = SCENE_TEMPLATES[Math.floor(rand() * SCENE_TEMPLATES.length) % SCENE_TEMPLATES.length];
    const a = ACTION_TEMPLATES[Math.floor(rand() * ACTION_TEMPLATES.length) % ACTION_TEMPLATES.length];
    if (usedKeys.includes(`${s.id}|${a.id}`)) continue;
    if (s.id === avoidScene || a.id === avoidAction) continue;
    return {
      sceneId: s.id, sceneName: s.name, sceneText: s.text, sceneSize: s.sizeHint,
      actionId: a.id, actionName: a.name, actionText: a.text,
    };
  }
  // 兜底：全组合都用过就随便给一组
  const s = SCENE_TEMPLATES[Math.floor(rand() * SCENE_TEMPLATES.length) % SCENE_TEMPLATES.length];
  const a = ACTION_TEMPLATES[Math.floor(rand() * ACTION_TEMPLATES.length) % ACTION_TEMPLATES.length];
  return {
    sceneId: s.id, sceneName: s.name, sceneText: s.text, sceneSize: s.sizeHint,
    actionId: a.id, actionName: a.name, actionText: a.text,
  };
}

/** 把一对模板拼成写进 {story} 的整段文字 */
export const pairText = (p: { sceneText: string; actionText: string }) => `${p.sceneText}，${p.actionText}`;

const SIZE_ORDER = MOTION_SIZE.map((p) => p.name);

/**
 * 场景×动作画布专用的景别下限。
 *
 * 两个理由叠在一起：
 *  1. 每一镜都有大动作，脸占满画面时手臂与武器全在画外，只剩一张表情脸在动；
 *  2. 地标类场景（sizeHint）用近景拍，地标会被裁成一堵墙或一段塔身，认不出来。
 * 所以按场景的 sizeHint 定下限（地标 中全景 / 全景），没设的地标兜底到「半身中景」——
 * 脸仍清晰、环境还在、动作有空间。只改景别及其文字，机位与运动不动；已经够远就原样返回。
 */
export function sceneMotion(m: Motion, sceneId?: string): Motion {
  const hint = SCENE_TEMPLATES.find((s) => s.id === sceneId)?.sizeHint || '半身中景';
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

/** 场景×动作画布的默认提示词。
 *  顺序沿用实测结论：人物 → 演唱 → 构图三件套 → 本镜场景与动作 → 画质/景深 → 一镜到底。
 *  脸部约束写死在人物描述里（动作幅度大时模型最容易把人转身背对镜头）。 */
export const DEFAULT_SCENEACT_PROMPT =
  '图1中的人物（严格保持参考图的脸型、眉形、眼睛、鼻梁与唇形不变，脸部清晰完整并始终朝向镜头，动作再大也不背对镜头），'
  + '正在张嘴唱歌，嘴巴随歌词明显开合，画面主体始终是图1中的人物，'
  + '{motion}，{story}，背景里的建筑、地面与人群都清晰可辨，环境与人物同等重要，'
  + '动作一次完成、中途不换人也不切镜，主体周围有气劲与残影的视觉反馈，电影级柔光，{dof}，镜内一个连续长镜头不切换，构图完整';

/** 组合总数（界面提示用） */
export const SCENE_ACTION_COMBOS = SCENE_TEMPLATES.length * ACTION_TEMPLATES.length;
