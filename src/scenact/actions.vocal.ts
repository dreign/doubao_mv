import type { ActionTemplate } from './meta';

/** 🎙 歌手身段：为「站在台上唱」写的动作，不是舞蹈比赛动作。
 *  铁律：脚不离地、手不离麦、不做位移、不做地板动作、不转身背对镜头；
 *  一镜只做「一个微动作 + 一个表情变化」，8 秒里模型才画得住。
 *  写法沿用六段式：起势 → 蓄力 → 发力 → 顶点 → 反作用 → 收势（脸始终朝镜头）。 */
export const ACTIONS_VOCAL: ActionTemplate[] = [
  // ── 表情 8 条：只动脸、呼吸与一点肩线 ──
  { id: 'vo-close-eyes', cat: 'vocal', name: '闭眼收声', text: '副歌尾音闭眼把字收圆，下颌微收',
    en: 'starts with the eyes half closed and the chin slightly lifted, hands loose at her sides; the chest fills and the jaw settles lower as the phrase lands; the eyes close fully and the lips round out the last vowel; the brow relaxes and the shoulders drop a fraction; a strand of hair moves at the temple and the hem settles; holds the closed-eye stillness a beat, then the lids lift to camera, feet planted the whole time' },
  { id: 'vo-eyes-up', cat: 'vocal', name: '抬眼直视', text: '先低头，再缓缓抬眼盯住镜头',
    en: 'starts with the head lowered and the eyes down, hands low at her sides; the breath draws in and the neck begins to lift; the chin rises last as the eyes come up through the lashes; the gaze locks onto the lens and stops there; the jaw loosens and one shoulder settles back; holds the direct stare with the mouth still on the lyric, feet planted, no step taken' },
  { id: 'vo-cheek-low', cat: 'vocal', name: '侧脸低唱', text: '下颌转三分之四侧，视线斜下，颈线拉长',
    en: 'starts facing camera with the shoulders square; the head turns a quarter to a three-quarter side and the neck lengthens; the eyes drop to a point just off the floor while the mouth keeps shaping the words; the jaw line reads sharp against the background; the earring and hair swing slightly and settle; turns the face back to the lens on the last line, feet never moving' },
  { id: 'vo-bite', cat: 'vocal', name: '咬字用力', text: '眉心微蹙，鼻翼张开，字咬得很实',
    en: 'starts with the mouth half open and the eyes level; the brow draws in a little and the nostrils flare as the consonant loads; the jaw works each syllable hard, the lips cutting clean shapes; the tendon at the neck stands and one hand tightens at her side; the shoulder takes a small recoil on the accent; releases into a plain open mouth, face to camera, feet planted' },
  { id: 'vo-smile-rise', cat: 'vocal', name: '笑意上浮', text: '眼睛先弯，嘴角后到',
    en: 'starts neutral with the mouth on the lyric and the eyes steady; the lower lids tighten first as the smile begins in the eyes; the corners of the mouth lift a half beat later and the cheeks round; the chin dips once and the head tilts slightly; the light catches the wet line of the lower lid; holds the small smile into the lens, shoulders loose, feet planted' },
  { id: 'vo-breath', cat: 'vocal', name: '深呼吸换气', text: '肩微起，胸口打开，一口气吸满',
    en: 'starts from the tail of a phrase with the shoulders low; the ribs lift and the chest opens as the breath comes in through the nose; the collarbones rise a fraction and the throat lengthens; the free hand eases out an inch from the body; the exhale softens the shoulder line again; comes back onto the next line, face to camera, no step taken' },
  { id: 'vo-tears', cat: 'vocal', name: '忍泪', text: '下唇内收，眼球上浮，只眨一次眼',
    en: 'starts with the gaze lowered and the mouth still; the lower lip tucks in and the eyes begin to shine; the eyeballs lift as the tears gather without falling; one slow blink clears the lashes; the jaw holds steady while the throat works once; the wet line catches the key light and the breath evens out; lifts the eyes to camera and holds, feet planted' },
  { id: 'vo-smirk', cat: 'vocal', name: '挑衅冷笑', text: '单侧嘴角上扬，下巴微抬，眼睑压低',
    en: 'starts straight-faced with the chin level and the eyes on lens; one corner of the mouth begins to pull while the eyes narrow slightly; the chin lifts a fraction and the head tilts a few degrees off axis; the smile stays on one side and never reaches the eyes fully; a shoulder rolls back and the collar shifts; holds the cold look into camera, feet planted' },

  // ── 肢体 10 条：脚不离地、手不离麦，最多一只手动 ──
  { id: 'vo-weight', cat: 'vocal', name: '重心左右换', text: '一拍一换重心，髋部小幅摆动',
    en: 'starts with the weight split evenly and the hands loose; the hips shift onto one leg as the beat lands and the shoulder line stays level; the weight crosses to the other leg a bar later, the knee softening on the unloaded side; the hem swings a little with each shift and her hands follow the body; stays inside the same footprint the whole time, face to camera' },
  { id: 'vo-finger-beat', cat: 'vocal', name: '手指打拍', text: '食指轻点身侧，跟着拍子数',
    en: 'starts with the free hand hanging at her side and the eyes on lens; the index finger lifts off the thigh and taps once on each beat, small and precise; the wrist stays still so only the finger works; the taps soften on the held note and stop; the hand settles back against the hip; eyes stay on the lens, feet planted' },
  { id: 'vo-arm-lift', cat: 'vocal', name: '单臂缓抬', text: '空手从腰侧抬到胸线，掌心向上',
    en: 'starts with both hands at her sides and one arm hanging; the free hand turns palm up as it begins to rise from the hip; the arm draws up slowly to chest height and stops there, elbow soft; the jacket front opens with the lift and the sleeve falls back; the hand turns over and settles; holds the open palm at chest height, face to camera, no step taken' },
  { id: 'vo-heart', cat: 'vocal', name: '抚胸', text: '空手按在锁骨，随呼吸起伏',
    en: 'starts with the hands loose and both shoulders low; the hand comes up slowly and the palm settles flat on the collarbone; the fingers spread a little and the chest rises under the hand with the breath; the hand stays put through the line and the shoulder drops; the hand slides back down to the side; eyes stay on the lens, feet planted' },
  { id: 'vo-hair', cat: 'vocal', name: '拨发', text: '把耳侧发丝慢慢拨到胸前',
    en: 'starts with both hands relaxed at her sides; the free hand rises to the ear and the fingertips catch the strand at the temple; the strand is drawn slowly forward across the cheek and released onto the shoulder; the hair falls into place over the collarbone and settles; the hand returns to her side; the head tilts a few degrees, face to camera, feet planted' },
  { id: 'vo-cuff', cat: 'vocal', name: '整衣', text: '低头理一下袖口或衣领，再抬头唱',
    en: 'starts with both hands lowered to the chest and the eyes down; the free hand finds the cuff and tugs it once straight, then moves to the collar; the fabric settles and the shoulder squares; the head comes up on the next line with the mouth already open; the hands settle back at the chest; ends on the lyric, face to camera, feet planted' },
  { id: 'vo-half-turn', cat: 'vocal', name: '半转回望', text: '肩带一点侧转，脸始终朝着镜头',
    en: 'starts facing camera with the hands loose; the shoulders ease a short way to one side while the hips stay put, the chest opening toward the lens; the head never leaves the camera, only the chin drops a few degrees as the shoulder leads; the body line reads side-on for a beat while the face stays square; the hair swings across the collarbone and settles; the shoulders return square, feet never moving, eyes on the lens throughout' },
  { id: 'vo-lean', cat: 'vocal', name: '微微前倾', text: '上身向镜头压近一点，像对着人唱',
    en: 'starts upright with the hands loose and the weight even; the chest eases forward a short distance as the phrase opens, the hips staying back over the feet; the face comes closer to the lens and the eyes hold it; the hands stay where they are; the torso eases back on the next line; no actual step is taken, feet planted throughout' },
  { id: 'vo-toe-tap', cat: 'vocal', name: '单脚点地', text: '脚尖点地打拍，重心不挪',
    en: 'starts with the weight on one leg and the hands loose; the free foot lifts at the toe and taps the floor once per beat, the heel staying up; the knee flexes slightly with each tap and the hem swings; the upper body stays calm and the shoulder line level; the foot sets down flat at the end of the phrase; face stays on camera the whole time' },
  { id: 'vo-stand-touch', cat: 'vocal', needsMic: true, name: '扶麦架', text: '一手扶住麦架，侧身对着架唱',
    en: 'starts side-on to a floor mic stand with the mic clipped at mouth height; the near hand comes up and wraps the stand just under the clip; the body leans a half step in against the stand and the head turns to camera; the stand stays planted and does not slide; the hand slides down the pole and lets go at the end of the line; turns square to the lens, feet inside the same spot' },
];
