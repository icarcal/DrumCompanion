"""Draws the DrumCompanion app icon and writes assets/icon.{png,ico,icns-source}.

Usage: python scripts/make-icon.py
Renders at 4x and downsamples for smooth edges. Needs Pillow.
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

S = 4096  # supersampled canvas
OUT = Path(__file__).resolve().parent.parent / "assets"


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return m


def background():
    bg = Image.new("RGBA", (S, S))
    px = bg.load()
    top, bottom = (40, 52, 66), (11, 14, 20)
    for y in range(S):
        c = lerp(top, bottom, y / S)
        for x in range(0, S, 1):
            px[x, y] = c + (255,)
    # soft warm stage light from the top
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((S * 0.12, -S * 0.25, S * 0.88, S * 0.55), fill=(255, 196, 140, 70))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.08))
    bg = Image.alpha_composite(bg, glow)
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.paste(bg, (0, 0), rounded_mask(S, int(S * 0.22)))
    return out


def shell(img, cx, top_y, w, h, depth):
    """Red sparkle shell as a shaded cylinder, plus chrome hoops and lugs."""
    d = ImageDraw.Draw(img)
    left, right = cx - w / 2, cx + w / 2
    # body: vertical strips shaded like a cylinder
    for i in range(int(w)):
        x = left + i
        t = i / w
        shade = 0.35 + 0.65 * math.sin(math.pi * (0.15 + 0.7 * t)) ** 1.5
        base = (150, 22, 28)
        c = tuple(min(255, int(v * shade)) for v in base)
        y0 = top_y + h / 2 * math.sqrt(max(0.0, 1 - ((x - cx) / (w / 2)) ** 2))
        d.line((x, top_y, x, y0 + depth), fill=c + (255,))
    # bottom curve of the shell
    d.ellipse((left, top_y + depth - h / 2, right, top_y + depth + h / 2), fill=None)
    # specular stripe
    hl = Image.new("RGBA", img.size, (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    hx = cx - w * 0.22
    hd.rectangle((hx, top_y, hx + w * 0.05, top_y + depth + h * 0.35), fill=(255, 210, 200, 90))
    hl = hl.filter(ImageFilter.GaussianBlur(w * 0.02))
    img.alpha_composite(hl)
    d = ImageDraw.Draw(img)
    # lugs
    for k in range(-3, 4):
        ang = k / 3.6 * (math.pi / 2)
        lx = cx + math.sin(ang) * w / 2 * 0.92
        ly = top_y + math.cos(ang) * h / 2 * 0.92
        lw = w * 0.022 * math.cos(ang)
        if lw < 2:
            continue
        d.rounded_rectangle((lx - lw, ly + depth * 0.22, lx + lw, ly + depth * 0.78),
                            radius=lw, fill=(205, 210, 218, 255))
        d.rounded_rectangle((lx - lw * 0.35, ly + depth * 0.25, lx + lw * 0.1, ly + depth * 0.75),
                            radius=lw * 0.3, fill=(250, 250, 252, 255))
    # bottom hoop
    hoop = w * 0.028
    d.arc((left - hoop / 2, top_y + depth - h / 2, right + hoop / 2, top_y + depth + h / 2),
          0, 180, fill=(190, 196, 206, 255), width=int(hoop))


def head(img, cx, cy, w, h):
    d = ImageDraw.Draw(img)
    hoop = w * 0.035
    d.ellipse((cx - w / 2 - hoop, cy - h / 2 - hoop, cx + w / 2 + hoop, cy + h / 2 + hoop),
              fill=(214, 219, 228, 255))
    d.ellipse((cx - w / 2 - hoop * 0.3, cy - h / 2 - hoop * 0.3, cx + w / 2 + hoop * 0.3, cy + h / 2 + hoop * 0.3),
              fill=(160, 166, 178, 255))
    # coated head with a soft gradient
    headimg = Image.new("RGBA", img.size, (0, 0, 0, 0))
    hd = ImageDraw.Draw(headimg)
    steps = 60
    for i in range(steps):
        t = i / steps
        c = lerp((228, 218, 196), (250, 245, 234), t)
        sw, sh = w * (1 - t * 0.55), h * (1 - t * 0.55)
        ox, oy = -w * 0.08 * t, -h * 0.12 * t
        hd.ellipse((cx - sw / 2 + ox, cy - sh / 2 + oy, cx + sw / 2 + ox, cy + sh / 2 + oy), fill=c + (255,))
    headimg = headimg.filter(ImageFilter.GaussianBlur(w * 0.01))
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).ellipse((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), fill=255)
    img.paste(headimg, (0, 0), mask)


def stick(img, x0, y0, x1, y1, width):
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    ang = math.atan2(y1 - y0, x1 - x0)
    nx, ny = -math.sin(ang), math.cos(ang)
    # tapered body: thick at the butt (x0,y0), thin toward the tip (x1,y1)
    w0, w1 = width, width * 0.45
    poly = [(x0 + nx * w0, y0 + ny * w0), (x1 + nx * w1, y1 + ny * w1),
            (x1 - nx * w1, y1 - ny * w1), (x0 - nx * w0, y0 - ny * w0)]
    d.polygon(poly, fill=(214, 170, 112, 255))
    # light edge
    d.line([(x0 + nx * w0 * 0.45, y0 + ny * w0 * 0.45), (x1 + nx * w1 * 0.45, y1 + ny * w1 * 0.45)],
           fill=(246, 214, 164, 255), width=int(width * 0.35))
    d.ellipse((x0 - w0, y0 - w0, x0 + w0, y0 + w0), fill=(198, 152, 96, 255))
    # tip bead
    tr = width * 0.75
    d.ellipse((x1 - tr, y1 - tr * 0.85, x1 + tr, y1 + tr * 0.85), fill=(236, 200, 148, 255))
    # drop shadow
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 120), (0, 0), layer.split()[3])
    shadow = shadow.filter(ImageFilter.GaussianBlur(width * 0.8))
    img.alpha_composite(shadow, (int(width * 0.4), int(width * 0.9)))
    img.alpha_composite(layer)


def draw():
    img = background()
    cx = S * 0.5
    w, h, depth = S * 0.62, S * 0.24, S * 0.22
    top_y = S * 0.53
    # floor shadow under the drum
    sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse((cx - w * 0.55, top_y + depth + h * 0.05, cx + w * 0.55, top_y + depth + h * 0.5),
                               fill=(0, 0, 0, 150))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(S * 0.025)))
    shell(img, cx, top_y, w, h, depth)
    head(img, cx, top_y, w, h)
    # crossed sticks over the drum
    stick(img, S * 0.18, S * 0.20, S * 0.70, S * 0.58, S * 0.024)
    stick(img, S * 0.82, S * 0.20, S * 0.30, S * 0.58, S * 0.024)
    return img


def main():
    OUT.mkdir(exist_ok=True)
    big = draw()
    master = big.resize((1024, 1024), Image.LANCZOS)
    master.save(OUT / "icon.png")
    master.resize((512, 512), Image.LANCZOS).save(OUT / "icon-512.png")
    master.save(OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("wrote", OUT / "icon.png", OUT / "icon.ico")


if __name__ == "__main__":
    main()
