from io import BytesIO

from app.services.novel_svg import vector_png
from PIL import Image


def test_vector_book_illustration_reaches_vision_as_a_bounded_png():
    drawing = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><path d="M0 0h10v10H0z"/></svg>'
    with Image.open(BytesIO(vector_png(drawing))) as image:
        assert image.size == (1500, 750)
        assert image.convert("RGB").getpixel((100, 100)) == (0, 0, 0)
        assert image.convert("RGB").getpixel((1400, 100)) == (255, 255, 255)
    assert vector_png(drawing.replace(b"<path", b'<image href="other.png"/><path')) is None
