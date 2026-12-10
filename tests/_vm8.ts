/**
 * 麦克风形态档位回归。
 *
 * 规则：
 *  1) 默认档 inherit 一个字都不提麦（模板原样）；
 *  2) 其余四档各插一句，位置在 {story} 前（人物/场地之后、动作之前），只插一次；
 *  3) 幂等：同一段提示词跑两遍不会叠加，换档不残留上一档的句子；
 *  4) 老模板残留的 handheld mic 句要被清掉；
 *  5) 非手持档位要把「举麦」这类动作从池里剔掉（手里没麦可举）。
 */
import { applyMic, MIC_LINES, actionsForStage, lockHands, DEFAULT_STAGE_PROMPT } from '../src/stagecanvas';

let bad = 0;
const ok = (cond: boolean, msg: string) => { if (!cond) { bad++; console.log('✗ ' + msg); } };

const tpl = DEFAULT_STAGE_PROMPT;

// 1. 默认档：模板原样，不许出现任何 mic 字样，占位符不能丢
const inherited = applyMic(tpl, 'inherit');
ok(!/\bmic(rophone)?\b/i.test(inherited), 'inherit 档位仍出现 mic 字样');
ok(inherited.includes('{story}'), 'inherit 档位把 {story} 占位符弄丢了');
ok(inherited.includes('{motion}'), 'inherit 档位把 {motion} 占位符弄丢了');

// 2. 四档各插一句，且在 {story} 之前
const ids = ['handheld', 'stand', 'lavalier', 'headset'] as const;
for (const id of ids) {
  const once = applyMic(tpl, id);
  const line = MIC_LINES[id];
  ok(once.includes(line), `${id} 档位没有插入自己的句子`);
  ok(once.split(line).length === 2, `${id} 档位句子被插了多次`);
  ok(once.indexOf(line) < once.indexOf('{story}'), `${id} 档位句子没插在 {story} 前`);
  ok(once.includes('{story}') && once.includes('{motion}'), `${id} 档位把占位符弄丢了`);

  // 3. 幂等 + 换档不残留
  const twice = applyMic(once, id);
  ok(twice.split(line).length === 2, `${id} 档位不幂等（跑两遍叠加了）`);
  for (const other of ids) {
    if (other === id) continue;
    const swapped = applyMic(once, other);
    ok(!swapped.includes(line), `${id} → ${other} 残留了上一档的句子`);
    ok(swapped.split(MIC_LINES[other]).length === 2, `${id} → ${other} 换档后新句不是一句`);
  }
  // 换回 inherit 也要彻底清掉
  ok(!applyMic(once, 'inherit').includes(line), `${id} → inherit 没能清掉句子`);
}

// 4. 老模板里写死过 handheld mic 句：旧句由 lockHands 统一清掉（applyMic 只负责新档位句）
const legacy = 'She sings live into a handheld mic, mouth opening clearly on the lyrics, weight and head moving with the beat, {story}';
ok(!/She sings live into a handheld mic/i.test(lockHands(legacy)), '老模板的 handheld mic 句没被 lockHands 清掉');
// 清完之后再上档位句，也要能插进去（不能因为旧句被清就没地方插）
ok(applyMic(lockHands(legacy), 'stand').includes(MIC_LINES.stand), '清掉旧句后支架档位插不进去');

// 5. 非手持档位剔掉「举麦」，手持与默认保留
const stagePool = actionsForStage('stage', 'inherit');
const handheldPool = actionsForStage('stage', 'handheld');
const standPool = actionsForStage('stage', 'stand');
const micActs = stagePool.filter((a) => /\bmic\b|举麦|拿麦|握麦/i.test(`${a.id} ${a.name} ${a.en}`));
if (micActs.length) {
  ok(handheldPool.length === stagePool.length, '手持档位把举麦动作也剔掉了（应该保留）');
  ok(standPool.length === stagePool.length - micActs.length, `支架档位应剔掉 ${micActs.length} 条举麦动作，实际 ${stagePool.length - standPool.length} 条`);
} else {
  ok(true, '（stage 池里当前没有举麦动作，这条只做空跑占位）');
}

// 6. vocal 池在支架/头戴档位下也要过一遍同一个过滤器，且不能把池子剃空
for (const id of ['stand', 'lavalier', 'headset'] as const) {
  ok(actionsForStage('vocal', id).length > 0, `vocal 池在 ${id} 档位下被剃空了`);
}

if (bad === 0) console.log('✓ applyMic / actionsForStage 全部通过');
process.exitCode = bad ? 1 : 0;
