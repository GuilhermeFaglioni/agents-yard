"""Gera os ícones PNG da PWA a partir da geometria de public/icon.svg (spec passo-12/16).

Uso: python3 apps/web/scripts/gen-icons.py  (requer Pillow). Saída em apps/web/public/.
O glifo "AI" só tem retas, então é desenhado como polígonos (com o furo do A) em 4x e reduzido.
"""
from pathlib import Path

from PIL import Image, ImageDraw

ENAMEL = (11, 38, 74, 255)  # --ay enamel #0b264a (DESIGN.md)
WHITE = (255, 255, 255, 255)
A_OUTER = [(27, 92), (49, 36), (61, 36), (83, 92), (68, 92), (64, 80), (45, 80), (41, 92)]
A_HOLE = [(49, 69), (60, 69), (55, 52)]
BAR = [(83, 92), (83, 36), (95, 36), (95, 92)]
GLYPH_CENTER = (61, 64)
OUT = Path(__file__).resolve().parent.parent / "public"
SS = 4


def render(size: int, *, rounded: bool, scale: float) -> Image.Image:
    big = size * SS
    unit = big / 128
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    if rounded:
        draw.rounded_rectangle([0, 0, big - 1, big - 1], radius=24 * unit, fill=ENAMEL)
    else:
        draw.rectangle([0, 0, big, big], fill=ENAMEL)

    def tr(points):
        cx, cy = GLYPH_CENTER
        return [((64 + (x - cx) * scale) * unit, (64 + (y - cy) * scale) * unit) for x, y in points]

    draw.polygon(tr(A_OUTER), fill=WHITE)
    draw.polygon(tr(A_HOLE), fill=ENAMEL)
    draw.polygon(tr(BAR), fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    render(192, rounded=True, scale=1).save(OUT / "icon-192.png", optimize=True)
    render(512, rounded=True, scale=1).save(OUT / "icon-512.png", optimize=True)
    # Maskable: fundo sangrado e glifo dentro da zona segura (círculo de 80%).
    render(512, rounded=False, scale=0.85).save(OUT / "icon-maskable-512.png", optimize=True)
    # iOS arredonda sozinho e não aceita transparência.
    render(180, rounded=False, scale=0.9).convert("RGB").save(OUT / "apple-touch-icon.png", optimize=True)


if __name__ == "__main__":
    main()
