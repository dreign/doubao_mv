/**
 * Pika 导演台：人物姿态锁定 / 背景锁定 / 场景预设细化 回归。
 *
 * 规则：
 *  1) 两个锁定都关：提示词原样返回，不加任何句；
 *  2) 姿态锁定只加 POSE_LOCK_LINE（坐姿/盘腿 + 自带麦克风、吉他 保留）；
 *  3) 背景锁定只加 BG_LOCK_LINE；两条都开时两句都在，且姿态句在前；
 *  4) 幂等：同一提示词跑两次、跑三次，长度与内容完全一致；
 *  5) 关掉之后不残留（先摘旧句再加新的）；
 *  6) 场景预设 18 条都有细化英文句，且每条都写到 空间/占比/材质/天气/光影/色调/镜头/机位/光圈/景深；
 *  7) 场景文本命中预设时 scenePromptText 返回英文细化句，自定义文本原样返回。
 */
import { applyPikaLocks, POSE_LOCK_LINE, BG_LOCK_LINE } from '../src/stagecanvas';
import { SCENE_PRESETS, scenePromptText, matchScenePreset } from '../src/scenes';

let bad = 0;
const fails: string[] = [];
const ok = (cond: boolean, msg: string) => { if (!cond) { bad++; fails.push('✗ ' + msg); } };

const base = '图1中的人物（严格保持参考图的脸型），正在张嘴唱歌，{scene}，{motion}，电影级柔光';

// 1. 两条都关：原样
const none = applyPikaLocks(base, false, false);
ok(none === base.replace(/\s{2,}/g, ' ').trim(), '两条都关却改了提示词');
ok(!none.includes(POSE_LOCK_LINE) && !none.includes(BG_LOCK_LINE), '两条都关却插进了锁定句');

// 2. 只开姿态
const poseOnly = applyPikaLocks(base, true, false);
ok(poseOnly.includes(POSE_LOCK_LINE), '姿态锁定没插进去');
ok(!poseOnly.includes(BG_LOCK_LINE), '只开姿态却带上了背景锁句');
ok(poseOnly.startsWith(base), '锁定句应接在原文后面，不能改写原文');
ok(poseOnly.includes('seated') && poseOnly.includes('folded legs'), '姿态句没提坐姿/盘腿');
ok(poseOnly.includes('microphone stand') && poseOnly.includes('guitar'), '姿态句没提自带麦克风/吉他');

// 3. 两条都开：姿态在前、背景在后
const both = applyPikaLocks(base, true, true);
ok(both.includes(POSE_LOCK_LINE), '两条都开缺姿态句');
ok(both.includes(BG_LOCK_LINE), '两条都开缺背景句');
ok(both.indexOf(POSE_LOCK_LINE) < both.indexOf(BG_LOCK_LINE), '姿态句应排在背景句之前');

// 4. 幂等
ok(applyPikaLocks(both, true, true) === both, '两条都开跑第二遍变了');
ok(applyPikaLocks(applyPikaLocks(both, true, true), true, true) === both, '两条都开跑第三遍变了');

// 5. 关掉不残留
const off = applyPikaLocks(both, false, false);
ok(!off.includes(POSE_LOCK_LINE) && !off.includes(BG_LOCK_LINE), '关掉后锁定句残留');
ok(off === applyPikaLocks(applyPikaLocks(both, true, false), false, false), '反复换档后结果不稳定');

// 6. 场景预设细化：18 条都要有完整英文句
ok(SCENE_PRESETS.length === 18, `场景预设数量变了：${SCENE_PRESETS.length}`);
for (const p of SCENE_PRESETS) {
  const en = p.en || '';
  ok(!!en, `预设 ${p.id} 缺细化英文句`);
  ok(/lens/i.test(en), `预设 ${p.id} 没写镜头`);
  ok(/f\/\d/.test(en), `预设 ${p.id} 没写光圈`);
  ok(/depth of field/i.test(en), `预设 ${p.id} 没写景深`);
  ok(/light/i.test(en), `预设 ${p.id} 没写光影`);
  ok(/(material|texture|tile|concrete|wood|stone|granite|asphalt|bark|moss|fabric|metal|lacquer|flagstone|grass|sand|snow|oak|brick|timber|ceramic|chrome)/i.test(en), `预设 ${p.id} 没写材质`);
  ok(/(air|rain|drizzle|snow|sky|fog|clear|overcast|haze|mist|wind)/i.test(en), `预设 ${p.id} 没写天气/空气`);
  ok(/(palette|grade|tones)/i.test(en), `预设 ${p.id} 没写色调`);
  ok(/frame height|lower third|lower centre|lower quarter/i.test(en), `预设 ${p.id} 没写人物占比`);
  ok(/camera at/i.test(en), `预设 ${p.id} 没写机位高度`);
  ok(/(%|percent|third|quarter|half)/i.test(en), `预设 ${p.id} 人物占比没给具体比例`);
}

// 7. 场景句替换
const p0 = SCENE_PRESETS[0];
ok(scenePromptText(p0.desc) === p0.en, '命中预设没用细化英文句');
ok(scenePromptText('自定义场景，海边的旧码头') === '自定义场景，海边的旧码头', '自定义场景被改写');
ok(scenePromptText('') === '', '空场景应返回空串');

// 高亮匹配仍按中文 desc 走（不能因为加了 en 就匹配不上）
ok(matchScenePreset(p0.desc)?.id === p0.id, 'chips 匹配失效');
ok(matchScenePreset(p0.en || '') === undefined, '英文句不该被当成预设文本');

if (bad) { console.error(`\n${bad} 条断言失败：\n` + fails.join('\n')); process.exit(1); }
console.log('Pika 姿态/背景锁定 + 场景细化：全部断言通过');
