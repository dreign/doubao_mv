/**
 * 场景 / 动作模板的类型与分类。
 *
 * 分类是「抽取池」的单位：拆镜时可以只在一个类别里随机，也可以全池随机。
 * 文案口径按 `豆包短剧工厂/docs/规范`：
 *  - 01 §2.5：场景描述只写空间与材质，**不写时段光**（"黄昏/夜/阴天"一律不写，光位只给方向）；
 *  - 04 §4.1：场景要有 **3 个可验证空间锚点 + 1 个明确光照方向 + 1 个材质描述**；
 *  - 04 §2 / §3：动作只写**一次**决意动作 + 力的路径 + 反作用，不在一条镜头里塞多个攻防；
 *  - 02 §0：写进提示词的必须是英文（中文进 H3 会被当成台词念出来），中文只做界面显示。
 */

export type SizeHint = '中景' | '中全景' | '全景' | '大全景';

export type SceneTemplate = {
  /** 稳定 id：配对去重、断点续跑都靠它，不要随手改 */
  id: string;
  /** 所属类别 id，见 SCENE_CATEGORIES */
  cat: string;
  /** 界面 chip 上的短名 */
  name: string;
  /** 中文一句话（只给人看，不进提示词） */
  text: string;
  /** 写进提示词的英文场景句：空间锚点 ×3 + 材质 + 光位方向 */
  en: string;
  /** 地标 / 巨构类场景的景别下限：太近会把主体裁掉，只剩一堵墙或一段塔身 */
  sizeHint?: SizeHint;
};

export type ActionTemplate = {
  id: string;
  cat: string;
  name: string;
  /** 中文一句话（只给人看，不进提示词） */
  text: string;
  /** 写进提示词的英文动作句：单发动作 + 力的路径 + 身体或环境的反作用 */
  en: string;
};

export type Category = { id: string; name: string; emoji: string; tip: string };

export const SCENE_CATEGORIES: Category[] = [
  { id: 'space', name: '宇宙异星', emoji: '🌌', tip: '轨道站、异星城邦、黑洞与巨构天体：现实里拍不到的尺度' },
  { id: 'myth', name: '神话仙域', emoji: '🏯', tip: '仙界楼阁、黄泉渡口、神殿天梯：神话与宗教空间的实体化' },
  { id: 'surreal', name: '超现实奇观', emoji: '🌀', tip: '天空之镜、倒悬瀑布、细胞与神经元：空间规则本身被改写' },
  { id: 'earth', name: '极致地貌', emoji: '🏔', tip: '沙丘、冰川、火山、峡谷、珊瑚礁：真实世界里最极端的地表' },
  { id: 'landmark', name: '世界地标', emoji: '🗼', tip: '各国最著名的建筑与景点，全部用结构特征描述，不靠名字' },
  { id: 'urban', name: '都市舞台', emoji: '🌆', tip: '演唱会、赛博雨街、天台、擂台、T 台：人造的表演型空间' },
];

export const ACTION_CATEGORIES: Category[] = [
  { id: 'vocal', name: '歌手身段', emoji: '🎙', tip: '只做身段微动作：脚不离地、手在腰线以上，一个手势定住整镜，8 秒里最不容易崩（50 条，与表情库不重复，可同镜叠用）' },
  { id: 'face', name: '表情控制', emoji: '😶', tip: '只管一张脸：眉眼、嘴唇、鼻息、喉头、下巴与颈线，不做任何身体调度（50 条，可叠在歌手身段同一镜里）' },
  { id: 'dance', name: '舞蹈律动', emoji: '💃', tip: '街舞、机械舞、芭蕾、水袖、探戈：靠身体节奏撑满一镜（大动作，容易崩手崩腿，适合副歌短促切入）' },
  { id: 'martial', name: '武术近战', emoji: '🥋', tip: '旋踢、肘击、棍花、擒拿：一击一收，带破空与扬尘' },
  { id: 'xianxia', name: '仙侠法术', emoji: '🗡', tip: '结印发阵、御剑、引雷、万剑归宗：能量链要看得见来源与反作用' },
  { id: 'hero', name: '超能科幻', emoji: '🦸', tip: '起飞、落地、瞬移、裂空：超级英雄与机甲的动作原型' },
  { id: 'cinema', name: '影视经典', emoji: '🎬', tip: '双枪走位、踹门、索降、雨中抬头：只写动作类型，不写片名与角色' },
  { id: 'stage', name: '舞台表演', emoji: '🎤', tip: '戏曲亮相、甩头弹奏、谢幕、泪眼：一个表情或一个手势定住整镜' },
];
