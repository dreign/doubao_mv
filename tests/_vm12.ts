/**
 * ComfyUI 取图 / 上传链路回归（镜4「背景合成没成功 + Invalid image file: mvc_p_」的根因）。
 *
 * 事故：抠像与改光把人物图 copyFileSync 到本地常量 COMFY_INPUT，而 ComfyUI 换过启动参数后
 * input 目录是另一处（本机 F:\comfyui\input），LoadImage 校验不到 → /prompt 400。
 * 修法：一律走 HTTP /upload/image 上传，产物一律走 /view 取回，绝不猜 ComfyUI 的本地目录。
 *
 * 断言（源码契约，避免以后又加回本地拷贝）：
 *  1) stage_composite 的 cutout 用 copyToComfyInput 上传；
 *  2) stage_composite 不再把人物图拷进 COMFY_INPUT；抠像产物走 /view 下载；
 *  3) relight 同样走上传 + /view；
 *  4) workflow_lib 导出 copyToComfyInput。
 */
import fs from 'node:fs';
import path from 'node:path';

let bad = 0;
const fails: string[] = [];
const ok = (cond: boolean, msg: string) => { if (!cond) { bad++; fails.push('✗ ' + msg); } };
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

const sc = read('server/stage_composite.cjs');
const rl = read('server/relight.cjs');
const wl = read('server/workflow_lib.cjs');

ok(/copyToComfyInput\(personPath\)/.test(sc), '抠像没用 HTTP 上传（copyToComfyInput）');
ok(!/fs\.copyFileSync\(personFile, path\.join\(COMFY_INPUT/.test(sc), '抠像又退回本地拷进 COMFY_INPUT');
ok(!/const pName = `mvc_p_/.test(sc), '抠像还在用本地路径拼 LoadImage 名字');
ok(/returns? \{ filename: png\.filename/.test(sc), '抠像没有返回 ComfyUI 产物标识（filename/subfolder）');
ok(/COMFY_URL\}/.test(sc) && /\/view\?/.test(sc), '抠像产物没用 /view 取回');
ok(/copyToComfyInput\(image\)/.test(rl), '改光没用 HTTP 上传');
ok(!/copyFileSync\(image, path\.join\(COMFY_INPUT/.test(rl), '改光又退回本地拷进 COMFY_INPUT');
ok(/\/view\?/.test(rl), '改光产物没用 /view 取回');
ok(/objectInfo, copyToComfyInput,/.test(wl), 'workflow_lib 没导出 copyToComfyInput');

if (bad) { console.error(`\n${bad} 条断言失败：\n${fails.join('\n')}`); process.exit(1); }
console.log('ComfyUI 上传/取回链路：全部断言通过');
