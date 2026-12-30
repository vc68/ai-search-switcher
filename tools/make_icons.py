# -*- coding: utf-8 -*-
"""生成扩展图标（纯标准库，不依赖 Pillow）。

用法：python tools/make_icons.py
输出：icons/icon16.png icon32.png icon48.png icon128.png
"""
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'icons')

C0 = (91, 108, 255)    # #5B6CFF
C1 = (34, 184, 207)    # #22B8CF
SS = 4                 # 超采样倍数


def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)


def write_png(path, w, h, rows):
    raw = bytearray()
    for row in rows:
        raw.append(0)
        for px in row:
            raw.extend(px)
    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(bytes(raw), 9))
    png += chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


def inside_rounded(x, y, size, radius):
    cx = min(max(x, radius), size - radius)
    cy = min(max(y, radius), size - radius)
    dx = x - cx
    dy = y - cy
    return dx * dx + dy * dy <= radius * radius


def in_sparkle(u, v, cx, cy, r, p=0.62):
    dx = abs(u - cx) / r
    dy = abs(v - cy) / r
    return (dx ** p + dy ** p) <= 1.0


def render(size):
    big = size * SS
    radius = big * 0.225
    rows = []
    for py in range(big):
        row = []
        for px in range(big):
            x = px + 0.5
            y = py + 0.5
            if not inside_rounded(x, y, big, radius):
                row.append((0, 0, 0, 0))
                continue
            t = (px + py) / (2.0 * (big - 1))
            r = int(C0[0] + (C1[0] - C0[0]) * t)
            g = int(C0[1] + (C1[1] - C0[1]) * t)
            b = int(C0[2] + (C1[2] - C0[2]) * t)
            u = x / big
            v = y / big
            if (in_sparkle(u, v, 0.50, 0.455, 0.295)
                    or in_sparkle(u, v, 0.785, 0.235, 0.105)
                    or in_sparkle(u, v, 0.245, 0.775, 0.075)):
                row.append((255, 255, 255, 255))
            else:
                row.append((r, g, b, 255))
        rows.append(row)

    # 降采样
    out = []
    for oy in range(size):
        line = []
        for ox in range(size):
            ar = ag = ab = aa = 0
            for sy in range(SS):
                for sx in range(SS):
                    pr, pg, pb, pa = rows[oy * SS + sy][ox * SS + sx]
                    # 预乘 alpha 再平均，避免边缘发黑
                    k = pa / 255.0
                    ar += pr * k
                    ag += pg * k
                    ab += pb * k
                    aa += pa
            n = SS * SS
            a = aa / n
            if a <= 0:
                line.append((0, 0, 0, 0))
            else:
                k = a / 255.0
                line.append((
                    max(0, min(255, int(round(ar / n / k)))),
                    max(0, min(255, int(round(ag / n / k)))),
                    max(0, min(255, int(round(ab / n / k)))),
                    int(round(a)),
                ))
        out.append(line)
    return out


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in (16, 32, 48, 128):
        rows = render(size)
        path = os.path.join(OUT_DIR, 'icon%d.png' % size)
        write_png(path, size, size, rows)
        print('wrote', path, os.path.getsize(path), 'bytes')


if __name__ == '__main__':
    main()
