#!/usr/bin/env python
"""合成升级：抠像 → 哑光精修 → 环境光/落影/颗粒 → 贴回背景。

为什么不能只靠 ffmpeg overlay：
  1. RMBG 出来的 alpha 是硬边，发丝被切断，白纱边呈刀切；
  2. 直接对 RGBA 做 lanczos 下采样没有预乘 alpha，边缘会混进原图背景色，形成一圈描边；
  3. 人物是平光冷白、背景是暖金侧逆光，中间没有光交互，一眼贴纸；
  4. 脚底没有落影、颗粒不一致，边缘线更显眼。

这里做的事（全部确定性，不依赖模型）：
  - 预乘 alpha 缩放（去掉缩小时的黑边/彩边）；
  - alpha 腐蚀 1px + 羽化 1.2px + 低值归零（去掉残余浅雾）；
  - 边缘去污：用 blur(c*a)/blur(a) 把内侧颜色往外延，替掉边缘沾到的旧背景色；
  - 环境光匹配：人物整体向背景的色偏靠拢 60%，亮侧加一道边缘光；
  - 脚底椭圆落影；
  - 全图统一颗粒（1.5/255），边缘再柔 0.5px。

用法：
  python composite.py --cut cut.png --bg bg.png --out out.png --width 720 --height 1280 --scale 0.7
"""
import argparse
import numpy as np
from PIL import Image, ImageFilter


def load_rgba(path):
    im = Image.open(path)
    return im.convert('RGBA')


def premul_resize(im, w, h):
    a = np.asarray(im).astype(np.float32) / 255.0
    rgb, al = a[..., :3], a[..., 3:4]
    pre = np.concatenate([rgb * al, al], axis=2)
    pi = Image.fromarray((np.clip(pre, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')
    pi = pi.resize((w, h), Image.LANCZOS)
    q = np.asarray(pi).astype(np.float32) / 255.0
    rgb2, al2 = q[..., :3], q[..., 3:4]
    rgb2 = rgb2 / np.maximum(al2, 1e-4)
    return np.clip(rgb2, 0, 1), np.clip(al2[..., 0], 0, 1)


def blur(arr, r):
    if r <= 0:
        return arr
    if arr.ndim == 2:
        return np.asarray(Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8))
                          .filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255.0
    chans = [blur(arr[..., i], r) for i in range(arr.shape[2])]
    return np.stack(chans, axis=2)


def cover_resize(im, w, h):
    sw, sh = im.size
    k = max(w / sw, h / sh)
    nw, nh = int(round(sw * k)), int(round(sh * k))
    im2 = im.convert('RGB').resize((nw, nh), Image.LANCZOS)
    x, y = (nw - w) // 2, (nh - h) // 2
    return np.asarray(im2.crop((x, y, x + w, y + h))).astype(np.float32) / 255.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cut', default='', help='已抠好的人像 RGBA；与 --whole 二选一')
    ap.add_argument('--whole', default='', help='不抠图，整张贴入（素材自带麦架/支架/乐器时用：抠像模型会把独立立杆当背景剔掉）')
    ap.add_argument('--bg', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--width', type=int, default=720)
    ap.add_argument('--height', type=int, default=1280)
    ap.add_argument('--scale', type=float, default=0.9, help='人物占画面高度比例')
    ap.add_argument('--yoff', type=int, default=0, help='脚底离画面底的像素')
    ap.add_argument('--xoff', type=float, default=0.0, help='人物水平偏移（占画幅宽度的比例，-0.5~0.5）：首尾帧用它做走位')
    ap.add_argument('--rim', type=float, default=0.55)
    ap.add_argument('--shadow', type=float, default=0.38)
    ap.add_argument('--grain', type=float, default=1.5)
    ap.add_argument('--mask', default='', help='可选：把人物 alpha 存成一张灰度图，供重打光后回贴用')
    args = ap.parse_args()
    if not args.cut and not args.whole:
        ap.error('--cut 与 --whole 必须给一个')

    W, H = max(256, args.width), max(256, args.height)
    scale = min(0.95, max(0.4, args.scale))
    fg_h = int(round(H * scale))

    # ---- 前置：抠像人像，或整图（保留原图里与人物一起出现的立杆/支架）----
    whole = bool(args.whole)
    if whole:
        src = Image.open(args.whole).convert('RGB')
        sw, sh = src.size
        fg_w = max(2, int(round(sw * fg_h / sh)))
        max_w = int(round(W * 0.92))
        if fg_w > max_w:
            fg_w = max(2, max_w)
            fg_h = max(2, int(round(sh * fg_w / sw)))
        arr = np.asarray(src.resize((fg_w, fg_h), Image.LANCZOS)).astype(np.float32) / 255.0
        # 整图模式不是「整块矩形贴上去」——那会把棚拍灰底带进画面，像一块贴纸（实测很难看）。
        # 先做一次「纯色底键控」：拿四边环带估背景色，颜色距离远的留下（人物 + 立杆/支架都留），
        # 距离近的按软阈值透明。环带本身不够均匀（真实场景照）时，键控不可靠，退回抠像。
        # 环带只取上、左、右三边：底部 5% 通常有脚下阴影，样本一纳进来噪声就虚高，
        # 纯灰底棚拍照会被误判成「真实场景」而退回抠像（实测 noise 0.19）。
        m = max(2, int(round(min(fg_w, fg_h) * 0.05)))
        ring = np.concatenate([
            arr[:m].reshape(-1, 3),
            arr[:, :m].reshape(-1, 3), arr[:, -m:].reshape(-1, 3),
        ], axis=0)
        bgc = np.median(ring, axis=0)
        d = np.sqrt(((arr - bgc) ** 2).sum(axis=2))
        # 用「标准差」而不是高分位：棚拍灰底会有轻微渐变和 JPG 噪声（标准差 0.03~0.08），
        # 高分位会被边缘/发丝附近的像素拉高到 0.15+，导致纯色底也被判成真实场景。
        noise = float(np.sqrt(((ring - bgc) ** 2).sum(axis=1)).std())
        flat = noise < 0.12
        print('whole: ring std %.3f → %s' % (noise, 'key' if flat else 'cutout'))
        if flat:
            t0 = max(0.04, noise * 1.8)
            t1 = min(1.0, t0 * 2.4)
            a = np.clip((d - t0) / max(1e-3, (t1 - t0)), 0, 1.0).astype(np.float32)
            # 细杆保护：键控容易把支架这类「颜色接近底色的细长物」咬断，
            # 用 1px 的膨胀把边缘补回来（MinFilter 的反向），再羽化 0.8px。
            a_img = Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3))
            a = np.asarray(a_img).astype(np.float32) / 255.0
            a = blur(a, 0.8)
            a = np.clip(a, 0, 1)
            rgb = arr
        else:
            # 底不纯（真实场景照）→ 键控会把墙、窗、桌面一起当主体，比整块贴还难看。
            # 直接放弃整图，改走抠像图（有 --cut 时）。宁可丢支架，也不要贴一块照片。
            print('whole: background not flat (noise %.3f) → fallback to cutout' % noise)
            whole = False
    if not whole:
        cut = load_rgba(args.cut)
        fg_w = max(2, int(round(cut.size[0] * fg_h / cut.size[1])))
        # 前景比画幅还宽（双人并排、横躺主体、超宽站位）时，先按高度缩放会把人物挤出画面，
        # 并且下面 bg_patch 的负坐标切片会直接 IndexError（之前静默退回 ffmpeg，哑光精修全丢）。
        # 这里改成「宽度优先」：宽超画幅就等比缩到画幅的 92%（左右各留 4% 呼吸），仍底部对齐。
        max_w = int(round(W * 0.92))
        if fg_w > max_w:
            fg_w = max(2, max_w)
            fg_h = max(2, int(round(cut.size[1] * fg_w / cut.size[0])))
        rgb, a = premul_resize(cut, fg_w, fg_h)

    # ---- 1. 哑光精修：腐蚀 1px（吃掉旧背景色的薄边）+ 羽化 ----
    #    整图模式跳过：羽化已经把边缘做掉了，再腐蚀会把支架这类细杆咬断。
    if not whole:
        a_img = Image.fromarray((a * 255).astype(np.uint8))
        a_img = a_img.filter(ImageFilter.MinFilter(3))
        a_img = a_img.filter(ImageFilter.GaussianBlur(1.2))
        a = np.asarray(a_img).astype(np.float32) / 255.0
        a = np.clip((a - 0.16) / (1.0 - 0.16), 0, 1)  # 低值归零，去掉一圈浅雾
        a = np.clip(a, 0, 1) ** 0.92

    # ---- 2. 边缘去污：blur(c*a)/blur(a) 让内侧颜色向外延，替换掉沾在边上的原背景色 ----
    r = 2
    num = blur(rgb * a[..., None], r)
    den = blur(a, r)
    dec = num / np.maximum(den[..., None], 1e-3)
    band = ((a > 0.02) & (a < 0.85)).astype(np.float32)
    band = blur(band, 1.5)[..., None]
    rgb = rgb * (1 - band) + np.clip(dec, 0, 1) * band

    # ---- 3. 合成到背景 ----
    bg = cover_resize(Image.open(args.bg), W, H)
    xoff_px = int(round(max(-0.5, min(0.5, args.xoff)) * W))
    x0 = max(0, min(W - fg_w, (W - fg_w) // 2 + xoff_px))
    y0 = H - fg_h - max(0, args.yoff)
    y0 = max(0, min(H - fg_h, y0))

    # 背景里人物背后的颜色（用来把人物往场景色偏上拉）
    bg_patch = bg[y0:y0 + fg_h, x0:x0 + fg_w]
    if bg_patch.shape[:2] != a.shape[:2]:
        # 兜底：任何几何意外都不许静默出错，裁/补齐到 alpha 的形状
        hh = min(bg_patch.shape[0], a.shape[0])
        ww = min(bg_patch.shape[1], a.shape[1])
        bg_patch = bg_patch[:hh, :ww]
        rgb, a = rgb[:hh, :ww], a[:hh, :ww]
        fg_h, fg_w = hh, ww
        x0 = max(0, min(W - fg_w, (W - fg_w) // 2 + xoff_px))
        y0 = max(0, min(H - fg_h, H - fg_h - max(0, args.yoff)))
        bg_patch = bg[y0:y0 + fg_h, x0:x0 + fg_w]
    outside = a < 0.02

    # ---- 2.5 主体分簇：并排双人时，光与影必须各算一份 ----
    # 只用列方向的 alpha 质量做一维聚类：人物之间那道空隙就是谷值，天然把左右分开。
    # 单人素材只会得到 1 簇，行为与之前完全一致。
    colmass = a.sum(axis=0)
    if colmass.max() > 0:
        on = colmass > max(1e-3, float(colmass.max()) * 0.02)
        runs, start = [], None
        for x in range(fg_w):
            if on[x] and start is None:
                start = x
            elif not on[x] and start is not None:
                runs.append((start, x))
                start = None
        if start is not None:
            runs.append((start, fg_w))
        gap = max(2, int(round(fg_w * 0.02)))
        merged = []
        for r in runs:
            if merged and r[0] - merged[-1][1] <= gap:
                merged[-1] = (merged[-1][0], r[1])
            else:
                merged.append(r)
        clusters = [r for r in merged if r[1] - r[0] >= max(4, int(round(fg_w * 0.06)))]
    else:
        clusters = []
    if not clusters:
        clusters = [(0, fg_w)]

    if outside.sum() > 100:
        # 环境色偏仍按整块算：两个人同处一个场景，整体色温必须一起走
        bg_mean = bg_patch[outside].mean(axis=0)
        bg_gray = float(bg_mean.mean()) + 1e-4
        gain = (bg_mean / bg_gray) ** 0.45
        rgb = np.clip(rgb * (1 + 0.6 * (gain - 1)), 0, 1)
        # 亮侧边缘光：逐簇算方向。整块算会把「左边人背光、右边人受光」压成同一个方向，
        # 双人片里就会出现一人亮边一人没边、像两个光源打出来的。
        rim_core = a * (1 - blur(a, 9))
        for (cx1, cx2) in clusters:
            sub_bg = bg_patch[:, cx1:cx2]
            sub_o = outside[:, cx1:cx2]
            if sub_o.sum() < 50:
                continue
            lum = sub_bg[sub_o].mean(axis=1)
            bright = sub_bg[sub_o][lum >= np.quantile(lum, 0.98)].mean(axis=0)
            half = max(1, len(lum) // 2)
            side_l = float(sub_bg[sub_o][:half].mean())
            side_r = float(sub_bg[sub_o][half:].mean())
            n = cx2 - cx1
            ramp = (np.linspace(1.0, 0.0, n) if side_l >= side_r else np.linspace(0.0, 1.0, n)).astype(np.float32)[None, :, None]
            rgb[:, cx1:cx2] = np.clip(
                rgb[:, cx1:cx2] + rim_core[:, cx1:cx2, None] * ramp * np.clip(bright, 0, 1) * args.rim, 0, 1)

    # 边缘再柔 0.5px：刀切感主要来自这里
    rgb_soft = blur(rgb, 0.6)
    a_soft = blur(a, 0.4)
    soft_w = ((a > 0.05) & (a < 0.95)).astype(np.float32)
    soft_w = blur(soft_w, 0.8)[..., None]
    rgb = rgb * (1 - soft_w) + rgb_soft * soft_w
    a = np.clip(a * (1 - soft_w[..., 0]) + a_soft * soft_w[..., 0], 0, 1)

    # ---- 4. 脚底落影（逐簇一枚椭圆：两人并排时各有一份接触影，而不是中间一团无主暗块）----
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    for (cx1, cx2) in clusters:
        band = a[:, cx1:cx2] > 0.3
        rows = np.where(band.any(axis=1))[0]
        if len(rows) == 0:
            continue
        bottom = int(rows.max())
        cw = float(cx2 - cx1)
        c_cx = x0 + (cx1 + cx2) / 2.0
        c_cy = y0 + bottom - 2
        rx, ry = max(8.0, cw * 0.34), max(6.0, fg_h * 0.035)
        # 整图模式下 alpha 铺满整框，按框宽算影会变成一条横贯画面的黑带，收窄到人物躯干尺度
        if whole:
            rx, ry = max(8.0, cw * 0.18), max(6.0, fg_h * 0.03)
        sh = np.exp(-(((xx - c_cx) / rx) ** 2 + ((yy - c_cy) / ry) ** 2) * 2.2)
        sh = blur(sh, max(2.0, cw * 0.02))
        bg = bg * (1 - (args.shadow * (0.6 if whole else 1.0)) * sh[..., None])

    # ---- 5. 合成 ----
    a3 = a[..., None]
    canvas = bg.copy()
    canvas[y0:y0 + fg_h, x0:x0 + fg_w] = (
        canvas[y0:y0 + fg_h, x0:x0 + fg_w] * (1 - a3) + np.clip(rgb, 0, 1) * a3
    )

    # ---- 6. 统一颗粒：两边颗粒一致，边界才藏得住 ----
    if args.grain > 0:
        rng = np.random.default_rng(20261207)
        canvas = np.clip(canvas + rng.normal(0, args.grain / 255.0, canvas.shape).astype(np.float32), 0, 1)

    out = Image.fromarray((canvas * 255 + 0.5).astype(np.uint8), 'RGB')
    out.save(args.out)

    # 人物遮罩：重打光之后只把「人」贴回来，背景保持原来那张清晰的（不然改图模型会把整张背景重画软）
    if args.mask:
        full = np.zeros((H, W), dtype=np.float32)
        full[y0:y0 + fg_h, x0:x0 + fg_w] = a
        Image.fromarray((np.clip(full, 0, 1) * 255 + 0.5).astype(np.uint8), 'L').save(args.mask)

    print('ok', args.out, out.size)


if __name__ == '__main__':
    main()
