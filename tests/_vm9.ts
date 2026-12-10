/**
 * 乐器档位（guitar and mic stand）回归。
 *
 * 规则：
 *  1) 默认 inherit 不提乐器，模板占位符不动；
 *  2) 三个吉他档各插一句、在 {story} 前、只插一次、幂等、换档不残留；
 *  3) 乐器档生效时麦克风形态句被摘掉（手在琴上，麦由支架句自带）；
 *  4) 手部句要换成演奏版：填过槽的 HANDS_LINE 与未填槽的 {hands} 两种都要换；
 *  5) 双人改写后演奏句换成「两人各一把琴」版，不留单数「Both hands」。
 */
import {
  applyInstrument, INSTRUMENT_LINES, INSTRUMENT_HANDS_LINE, INSTRUMENT_HANDS_LINE_DUET,
  applyMic, MIC_LINES, applyDuet, HANDS_LINE, DUET_HANDS_LINE, DEFAULT_STAGE_PROMPT,
} from '../src/stagecanvas';

let bad = 0;
const ok = (cond: boolean, msg: string) => { if (!cond) { bad++; console.log('✗ ' + msg); } };
const fill = (tpl: string, kv: Record<string, string>) =>
  tpl.replace(/\{(\w+)\}/g, (m, k) => (k in kv ? kv[k] : m));

const tpl = DEFAULT_STAGE_PROMPT;

// 1. 默认档：不出现任何乐器句，占位符不动
const inherited = applyInstrument(tpl, 'inherit');
for (const line of Object.values(INSTRUMENT_LINES)) {
  ok(!inherited.includes(line), 'inherit 档位插进了乐器句');
}
ok(inherited.includes('{story}') && inherited.includes('{hands}'), 'inherit 档位把占位符弄丢了');

// 2. 三个吉他档：插入位置、单次、幂等、换档不残留
const ids = ['guitar-stand', 'guitar', 'eguitar-stand'] as const;
for (const id of ids) {
  const once = applyInstrument(tpl, id);
  const line = INSTRUMENT_LINES[id];
  ok(once.includes(line), `${id} 档位没有插入乐器句`);
  ok(once.split(line).length === 2, `${id} 档位乐器句被插了多次`);
  ok(once.indexOf(line) < once.indexOf('{story}'), `${id} 档位乐器句没插在 {story} 前`);
  ok(applyInstrument(once, id).split(line).length === 2, `${id} 档位不幂等`);
  for (const other of ids) {
    if (other === id) continue;
    ok(!applyInstrument(once, other).includes(line), `${id} → ${other} 残留了上一档的句子`);
  }
  ok(!applyInstrument(once, 'inherit').includes(line), `${id} → inherit 没能清掉乐器句`);
}

// 3. 乐器档摘掉麦克风形态句
const withMic = applyMic(tpl, 'stand');
ok(withMic.includes(MIC_LINES.stand), '（前置）麦克风档位插句失败，后续断言无意义');
const guitarOverMic = applyInstrument(withMic, 'guitar-stand');
ok(!guitarOverMic.includes(MIC_LINES.stand), '乐器档没摘掉麦克风形态句（会同时要求支架麦与吉他）');
ok(guitarOverMic.includes(INSTRUMENT_LINES['guitar-stand']), '乐器档没插入吉他句');

// 4. 手部句两种形态都要换成演奏版
const filled = fill(tpl, { hands: HANDS_LINE });
const handsReplaced = applyInstrument(filled, 'guitar');
ok(!handsReplaced.includes(HANDS_LINE), '已填充的 HANDS_LINE 没被换成演奏句');
ok(handsReplaced.includes(INSTRUMENT_HANDS_LINE), '演奏句没写进去');
ok(!applyInstrument(tpl, 'guitar').includes('{hands}'), '未填槽的 {hands} 没被换成演奏句');

// 5. 双人改写：演奏句换双人版，单数「Both hands」不残留
const duo = applyDuet(applyInstrument(fill(tpl, { story: 'She sings.', motion: 'Static push in' }), 'guitar-stand'));
ok(duo.includes(INSTRUMENT_HANDS_LINE_DUET), '双人版没换成「两人各一把琴」的演奏句');
ok(!duo.includes(INSTRUMENT_HANDS_LINE), '双人版残留了单数演奏句');
ok(!duo.includes(DUET_HANDS_LINE), '双人版同时留着「保持原手位」的手部句（与演奏冲突）');

if (bad === 0) console.log('✓ applyInstrument 全部通过');
process.exitCode = bad ? 1 : 0;
