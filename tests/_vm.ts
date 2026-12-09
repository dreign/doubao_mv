import {
  STAGE_PLAIN_SCENE, stageSceneTextOf, DEFAULT_STAGE_PROMPT_SCENE,
  DEFAULT_SCENEACT_PROMPT_COMP, applyDuet, applyChorus, stageBeatEnChorus,
  stageBeatEnDuet, lockHands,
} from '../src/stagecanvas';
import { fillSceneActPrompt, DEFAULT_SCENEACT_PROMPT } from '../src/scenact';

const log = (t: string, v: any) => console.log(`\n===== ${t} =====\n`, typeof v === 'string' ? v : JSON.stringify(v, null, 1));

log('stageSceneTextOf ref → 通用舞台句', stageSceneTextOf('ref', '').slice(0, 90));
log('stageSceneTextOf juwu → 用传入场景句', stageSceneTextOf('juwu', 'A column of jade').slice(0, 60));

const scene = 'a wide live concert stage at night, a long LED wall behind the singer showing abstract bars of light, a dark arena audience ring holding light sticks';
const base = DEFAULT_STAGE_PROMPT_SCENE
  .replace(/\{scene\}/g, scene)
  .replace(/\{story\}/g, 'She sings the first line of the verse.')
  .replace(/\{motion\}/g, 'Slow push in, medium shot, front three-quarter.');
const withHands = lockHands(base);
log('舞台造景 · 单人（片段）', withHands.slice(0, 620));
log('舞台造景 · 残留占位符', (withHands.match(/\{[a-z]+\}/g) || []).join(',') || 'none');

const duet = applyDuet(withHands);
log('舞台造景 · 对唱（开场+句尾）', duet.slice(0, 200) + '\n...\n' + duet.slice(-520));
log('对唱 残留单数', ['the only singer', 'Place her', 'Behind her', 'under her feet'].filter((k) => duet.includes(k)).join(',') || 'none');

const chorus = applyChorus(withHands);
log('舞台造景 · 合唱（句尾）', chorus.slice(-700));
log('合唱 是否含对唱句尾', chorus.includes('The two singers share this frame for the whole shot'));
log('合唱 重复调用幂等', applyChorus(chorus) === chorus);

log('舞台对唱 beat', stageBeatEnDuet({ id: 'a', name: '闭眼收声', en: 'closes her eyes on the last word', text: '', cat: 'vocal' } as any,
  { id: 'b', name: '抬眼', en: 'lifts her eyes to the lens', text: '', cat: 'vocal' } as any, null));
log('舞台合唱 beat', stageBeatEnChorus({ id: 'a', name: '闭眼收声', en: 'closes her eyes on the last word', text: '', cat: 'vocal' } as any, null));

const sc = fillSceneActPrompt(DEFAULT_SCENEACT_PROMPT_COMP,
  { text: 'Slow push in, medium wide, front.', size: '中全景', angle: '平视', move: '缓推' } as any,
  'Setting: a quiet old study with scattered papers. Action: she turns a page slowly.');
log('场景锁景 · 提示词', sc);
log('场景锁景 · 残留占位符', (sc.match(/\{[a-z]+\}/g) || []).join(',') || 'none');
log('场景锁景 · 对唱版', applyDuet(sc).slice(0, 260));
log('场景造景默认模板 · 对照（应有 Setting 段）', fillSceneActPrompt(DEFAULT_SCENEACT_PROMPT,
  { text: 'Slow push in, medium wide, front.', size: '中全景', angle: '平视', move: '缓推' } as any,
  'Setting: a quiet old study. Action: she turns a page slowly.').slice(0, 180));
