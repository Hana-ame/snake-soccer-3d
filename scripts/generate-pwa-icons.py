#!/usr/bin/env python3
"""Generate PWA + Android launcher icons for Snake Soccer 3D (matches the Tauri desktop app icon style).

Usage: python scripts/generate-pwa-icons.py
Outputs:
- icons/icon-192.png, icons/icon-512.png, icons/icon-maskable-512.png, icons/apple-touch-icon.png
- icons/android/mipmap-*/ic_launcher.png, ic_launcher_round.png, ic_launcher_foreground.png
  (committed assets copied into the generated Capacitor Android project by scripts/configure-android.mjs)
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "icons"
ANDROID_OUT_DIR = OUT_DIR / "android"
ANDROID_ICON_DENSITIES = {
    "mdpi": (48, 108),
    "hdpi": (72, 162),
    "xhdpi": (96, 216),
    "xxhdpi": (144, 324),
    "xxxhdpi": (192, 432),
}
SS = 4  # supersampling factor for crisp anti-aliased edges

NAVY = (11, 19, 32)
SKY_TOP = (125, 211, 252)
SKY_BOTTOM = (41, 182, 246)
GREEN_TOP = (34, 197, 94)
GREEN_BOTTOM = (21, 128, 61)
BLUE = (56, 189, 248)
RED = (244, 63, 94)
WHITE = (248, 250, 252)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def vertical_gradient(size, top, bottom):
    img = Image.new("RGB", (size, size))
    d = ImageDraw.Draw(img)
    for y in range(size):
        d.line([(0, y), (size, y)], fill=lerp(top, bottom, y / max(1, size - 1)))
    return img


def paste_rounded(base, box, radius, image):
    mask = Image.new("L", base.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=255)
    base.paste(image, (0, 0), mask)


def draw_ball(d, cx, cy, r):
    outline_w = max(1, round(r * 0.20))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=WHITE, outline=NAVY, width=outline_w)
    dot = r * 0.44
    d.ellipse([cx - dot, cy - dot, cx + dot, cy + dot], fill=NAVY)


def draw_teams(d, cx, cy, base):
    bw = base * 0.115
    bh = base * 0.155
    offset = base * 0.205
    ring = max(1, round(base * 0.022))
    # left = blue team, right = red team
    d.ellipse([cx - offset - bw, cy - bh, cx - offset + bw, cy + bh],
              fill=BLUE, outline=WHITE, width=ring)
    d.ellipse([cx + offset - bw, cy - bh, cx + offset + bw, cy + bh],
              fill=RED, outline=WHITE, width=ring)


def make_standard(size):
    s = size * SS
    img = vertical_gradient(s, SKY_TOP, SKY_BOTTOM)

    # navy frame + green pitch
    frame_box = [s * 0.055, s * 0.055, s * 0.945, s * 0.945]
    ImageDraw.Draw(img).rounded_rectangle(frame_box, radius=s * 0.20, fill=NAVY)
    pitch_box = [s * 0.09, s * 0.09, s * 0.91, s * 0.91]
    pitch_img = vertical_gradient(s, GREEN_TOP, GREEN_BOTTOM)
    paste_rounded(img, pitch_box, s * 0.16, pitch_img)

    d = ImageDraw.Draw(img)
    # halfway line
    lw = max(1, round(s * 0.028))
    d.rectangle([s / 2 - lw / 2, s * 0.115, s / 2 + lw / 2, s * 0.885], fill=WHITE)

    draw_teams(d, s / 2, s / 2, s)
    draw_ball(d, s / 2, s / 2, s * 0.165)

    return img.resize((size, size), Image.LANCZOS)


def make_maskable(size):
    s = size * SS
    img = vertical_gradient(s, GREEN_TOP, GREEN_BOTTOM)
    d = ImageDraw.Draw(img)

    # subtle mowed-grass stripes (kept inside the 80% safe zone)
    stripe_w = s / 8
    for i in range(1, 8, 2):
        overlay = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        ImageDraw.Draw(overlay).rectangle([i * stripe_w, 0, (i + 1) * stripe_w, s], fill=(255, 255, 255, 14))
        img.paste(overlay, (0, 0), overlay)

    lw = max(1, round(s * 0.024))
    d.rectangle([s / 2 - lw / 2, 0, s / 2 + lw / 2, s], fill=WHITE)

    draw_teams(d, s / 2, s / 2, s)
    draw_ball(d, s / 2, s / 2, s * 0.155)

    return img.resize((size, size), Image.LANCZOS)


def circular_crop(image):
    size = image.width
    ss = 4
    big = size * ss
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, big - 1, big - 1], fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(image.convert("RGBA"), (0, 0), mask)
    return out


def make_adaptive_foreground(layer_size):
    """Android 108dp adaptive foreground: transparent layer with logo inside the central 72dp visible box."""
    s = layer_size * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    base = s * (72 / 108)
    cx = cy = s / 2
    lw = max(1, round(base * 0.024))
    d.rectangle([cx - lw / 2, 0, cx + lw / 2, s], fill=WHITE)
    draw_teams(d, cx, cy, base)
    draw_ball(d, cx, cy, base * 0.155)
    return img.resize((layer_size, layer_size), Image.LANCZOS)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    targets = {
        "icon-192.png": make_standard(192),
        "icon-512.png": make_standard(512),
        "icon-maskable-512.png": make_maskable(512),
        "apple-touch-icon.png": make_standard(180),
    }
    for name, image in targets.items():
        path = OUT_DIR / name
        image.save(path, format="PNG", optimize=True)
        print(f"generated {path.relative_to(ROOT)} ({image.width}x{image.height}, {path.stat().st_size} bytes)")

    # Android launcher assets: legacy square/round + adaptive foreground (108dp layers per density)
    for density, (launcher_size, foreground_size) in ANDROID_ICON_DENSITIES.items():
        d = ANDROID_OUT_DIR / f"mipmap-{density}"
        d.mkdir(parents=True, exist_ok=True)
        legacy = make_maskable(launcher_size)
        out = {
            "ic_launcher.png": legacy,
            "ic_launcher_round.png": circular_crop(legacy),
            "ic_launcher_foreground.png": make_adaptive_foreground(foreground_size),
        }
        for name, image in out.items():
            path = d / name
            image.save(path, format="PNG", optimize=True)
            print(f"generated {path.relative_to(ROOT)} ({image.width}x{image.height}, {path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()