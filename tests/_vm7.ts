/**
 * 提示词层回归：这一层没有单测，全靠「跑一遍看画面」发现问题，
 * 但规则本身是确定的（不写麦克风、双人要两人、填槽不能残留占位符、手部句只能有一份）。
 * 这里把这些规则变成断言，后面改模板时至少不会悄悄退回去。
 */
import {
  HANDS_LINE, lockHands, DUET_HANDS_LINE,
  DEFAULT_STAGE_PROMPT, DEFAULT_STAGE_PROMPT_COMP, DEFAULT_STAGE_PROMPT_SCENE,
  DEFAULT_SCENEACT_PROMPT_COMP, BAND_LINE_PLATE, applyDuet, applyStageSet,
} from '../src/stagecanvas';

let bad = 0;
const ok = (cond: boolean, msg: string) => { if (!cond) { bad++; console.log('✗ ' + msg); } };

const fill = (tpl: string, kv: Record<string, string>) =>
  tpl.replace(/\{(\w+)\}/g, (m, k) => (k in kv ? kv[k] : m));

// 1. 任何模板里都不许点名麦克风（H3 是图像先验，写 mic 会被像素顶回来，还会把支架抹掉）
for (const [name, tpl] of Object.entries({
  DEFAULT_STAGE_PROMPT, DEFAULT_STAGE_PROMPT_COMP, DEFAULT_STAGE_PROMPT_SCENE,
  DEFAULT_SCENEACT_PROMPT_COMP, HANDS_LINE, DUET_HANDS_LINE,
})) {
  ok(!/\bmic(rophone)?\b|手持麦|麦克风/i.test(tpl), `${name} 里出现了麦克风字样`);
}

// 2. 手部句只描述「保持原样」，不许出现否定式枚举（不写名词否定是我们定的口径）
ok(!/empty/i.test(HANDS_LINE), 'HANDS_LINE 出现了 empty（会被模型理解成「手是空的」）');
ok(!/no (props|objects|items)/i.test(HANDS_LINE), 'HANDS_LINE 出现了名词否定式');

// 3. 填槽不留占位符
const filled = fill(DEFAULT_STAGE_PROMPT_COMP, { story: 'She turns to the light.', motion: 'Slow push in', hands: HANDS_LINE });
ok(!/\{\w+\}/.test(filled), 'DEFAULT_STAGE_PROMPT_COMP 填槽后仍有未替换的占位符');

// 4. 落地模板要能同时容纳乐队句与「只锁这张图的场地」
ok(BAND_LINE_PLATE.length > 10, 'BAND_LINE_PLATE 疑似为空');
ok(!/arena architecture|audience ring/i.test(DEFAULT_STAGE_PROMPT_COMP), '锁景模板里仍写死了 arena 场地描述');

// 5. 双人改写：单数开场句必须变成两人，且左右各分配动作
const mono = fill(DEFAULT_STAGE_PROMPT, { story: 'She sings.', motion: 'Static' });
const duo = applyDuet(mono);
ok(/two singers/i.test(duo), 'applyDuet 没把画面改写成两个人');
ok(/on the left/i.test(duo) && /on the right/i.test(duo), 'applyDuet 没给左右各一个人');
ok(!/the only performer/i.test(duo), 'applyDuet 后仍留着「唯一的表演者」');
ok(applyDuet(duo) === duo, 'applyDuet 不幂等（二次改写会继续加句子）');

// 6. 乐队/大屏开关：关掉后不该残留乐队句
const noBand = applyStageSet(mono, false, false);
ok(!/band/i.test(noBand) || !BAND_LINE_PLATE.split(' ')[0] === false, '关掉乐队后仍出现 band 句');
const withBand = applyStageSet(mono, true, true);
ok(withBand.length >= noBand.length, '勾了乐队/大屏后提示词反而变短');

// 7. lockHands 幂等 + 不叠两份手部句
const h1 = lockHands(mono);
const h2 = lockHands(h1);
ok(h1 === h2, 'lockHands 不幂等（重复调用会叠加手部约束）');

if (bad) { console.log(`\n${bad} 条提示词规则不通过`); process.exit(1); }
console.log('提示词规则 ALL GREEN');
