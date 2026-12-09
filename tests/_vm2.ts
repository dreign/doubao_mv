import {
  DEFAULT_STAGE_PROMPT, DEFAULT_STAGE_PROMPT_SCENE, STAGE_PLAIN_SCENE, applyStageSet, applyDuet, applyChorus, lockHands,
} from '../src/stagecanvas';

const show = (t: string, v: any) => console.log(`\n===== ${t} =====\n`, v);
const has = (t: string, k: string) => (t.includes(k) ? 'YES' : 'no');

// 造景模板：单人
const sc = lockHands(DEFAULT_STAGE_PROMPT_SCENE
  .replace(/\{scene\}/g, STAGE_PLAIN_SCENE)
  .replace(/\{story\}/g, 'She sings the verse.')
  .replace(/\{motion\}/g, 'Slow push in, medium shot.'));

show('造景 · 全开（乐队/大屏）', {
  乐队句: has(sc, 'the live band is clearly playing'),
  大屏: has(sc, 'LED wall'),
  长度: sc.length,
});

const noBand = applyStageSet(sc, false, true);
show('造景 · 关乐队', {
  乐队句: has(noBand, 'live band'),
  空舞台句: has(noBand, 'The back of the stage stands open and bare'),
  挂着的单数尾巴: has(noBand, 'reads sharp'),
  长度: noBand.length,
});

const noScreen = applyStageSet(sc, true, false);
show('造景 · 关大屏', {
  LED: has(noScreen, 'LED'),
  哑光布景: has(noScreen, 'matte fabric backdrop'),
  片段: (noScreen.match(/The truss rig[^.]*\./) || [''])[0],
});

const both = applyStageSet(sc, false, false);
show('造景 · 都关', {
  乐队: has(both, 'live band'),
  LED: has(both, 'LED'),
  残留句号错乱: /\.\s*\./.test(both),
});

// 图2 场地模板
const plate = lockHands(DEFAULT_STAGE_PROMPT
  .replace(/\{story\}/g, 'She sings.')
  .replace(/\{motion\}/g, 'Slow push in, medium shot.'));
show('图2 模板 · 关乐队关屏', {
  乐队: has(applyStageSet(plate, false, true), 'live band'),
  空舞台句: has(applyStageSet(plate, false, true), 'open and bare'),
  LED: has(applyStageSet(plate, true, false), 'LED'),
  复制句: (applyStageSet(plate, true, false).match(/copy its architecture[^.]*\./) || [''])[0],
});

// 双人：先摘句再改写
const duetSet = applyDuet(applyStageSet(sc, false, false));
show('造景 · 双人 + 都关', {
  乐队: has(duetSet, 'live band'),
  LED: has(duetSet, 'LED'),
  'her 残留空舞台句': has(duetSet, 'Behind her the stage'),
  合唱: applyChorus(applyStageSet(sc, false, false)).includes('shoulder to shoulder'),
});

// 幂等
show('幂等（连跑两次结果一致）', {
  band: applyStageSet(applyStageSet(sc, false, true), false, true) === applyStageSet(sc, false, true),
  screen: applyStageSet(applyStageSet(sc, true, false), true, false) === applyStageSet(sc, true, false),
});
