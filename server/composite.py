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
    ap.add_argument('--cut', required=True)
    ap.add_argument('--bg', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--width', type=int, default=720)
    ap.add_argument('--height', type=int, default=1280)
    ap.add_argument('--scale', type=float, default=0.9, help='人物占画面高度比例')
    ap.add_argument('--yoff', type=int, default=0, help='脚底离画面底的像素')
    ap.add_argument('--rim', type=float, default=0.55)
    ap.add_argument('--shadow', type=float, default=0.38)
    ap.add_argument('--grain', type=float, default=1.5)
    ap.add_argument('--mask', default='', help='可选：把人物 alpha 存成一张灰度图，供重打光后回贴用')
    args = ap.parse_args()

    W, H = max(256, args.width), max(256, args.height)
    scale = min(0.95, max(0.4, args.scale))
    fg_h = int(round(H * scale))

    cut = load_rgba(args.cut)
    fg_w = max(2, int(round(cut.size[0] * fg_h / cut.size[1])))
    # 前景比画幅还宽（双人并排、横躺主体、超宽站位）时，先按高度缩放会把人物挤出画面，
    # 并且下面 bg_patch 的负坐标切片会直接 IndexError（之前静默退回 ffmpeg，哑光精修全丢）。
    # 这里改成「宽度优先」：宽超画幅就等比缩到画幅内，宁可人物矮一点，也不裁人、不崩。
    if fg_w > W:
        fg_w = W
        fg_h = max(2, int(round(cut.size[1] * fg_w / cut.size[0])))
    rgb, a = premul_resize(cut, fg_w, fg_h)

    # ---- 1. 哑光精修：腐蚀 1px（吃掉旧背景色的薄边）+ 羽化 ----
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
    x0 = max(0, (W - fg_w) // 2)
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
        x0 = max(0, (W - fg_w) // 2)
        y0 = max(0, min(H - fg_h, H - fg_h - max(0, args.yoff)))
        bg_patch = bg[y0:y0 + fg_h, x0:x0 + fg_w]
    outside = a < 0.02
    if outside.sum() > 100:
        bg_mean = bg_patch[outside].mean(axis=0)
        bg_gray = float(bg_mean.mean()) + 1e-4
        gain = (bg_mean / bg_gray) ** 0.45
        rgb = np.clip(rgb * (1 + 0.6 * (gain - 1)), 0, 1)
        # 亮侧边缘光：取背景最亮的 2% 颜色做 rim 色
        lum = bg_patch[outside].mean(axis=1)
        bright = bg_patch[outside][lum >= np.quantile(lum, 0.98)].mean(axis=0)
        side_l = float(bg_patch[outside][: len(lum) // 2].mean())
        side_r = float(bg_patch[outside][len(lum) // 2:].mean())
        ramp = np.linspace(1.0, 0.0, fg_w)[None, :, None] if side_l >= side_r else np.linspace(0.0, 1.0, fg_w)[None, :, None]
        rim_band = (a * (1 - blur(a, 9)))[..., None]
        rgb = np.clip(rgb + rim_band * ramp * np.clip(bright, 0, 1) * args.rim, 0, 1)

    # 边缘再柔 0.5px：刀切感主要来自这里
    rgb_soft = blur(rgb, 0.6)
    a_soft = blur(a, 0.4)
    soft_w = ((a > 0.05) & (a < 0.95)).astype(np.float32)
    soft_w = blur(soft_w, 0.8)[..., None]
    rgb = rgb * (1 - soft_w) + rgb_soft * soft_w
    a = np.clip(a * (1 - soft_w[..., 0]) + a_soft * soft_w[..., 0], 0, 1)

    # ---- 4. 脚底落影（椭圆软阴影，压暗背景而不是画灰块）----
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    cx, cy = W / 2.0, y0 + fg_h - 2
    rx, ry = max(8.0, fg_w * 0.34), max(6.0, fg_h * 0.035)
    sh = np.exp(-(((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2) * 2.2)
    sh = blur(sh, max(2.0, fg_w * 0.02))
    bg = bg * (1 - args.shadow * sh[..., None])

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
