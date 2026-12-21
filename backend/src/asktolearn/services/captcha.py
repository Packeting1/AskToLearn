"""图形验证码：用 `captcha`（Pillow）生成带干扰线和噪点的 PNG，返回 data URI。"""

import base64
import secrets
from dataclasses import dataclass
from functools import lru_cache

from captcha.image import ImageCaptcha

# 去掉容易看混的 0/O、1/I/L 等字符。
_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
_LENGTH = 4
TTL_SECONDS = 300

CAPTCHA_TTL_SECONDS = TTL_SECONDS


@dataclass(frozen=True)
class CaptchaImage:
    code: str
    image: str


@lru_cache(maxsize=1)
def _generator() -> ImageCaptcha:
    # 固定尺寸；字体由库自带，避免自己画字。
    return ImageCaptcha(width=132, height=44, font_sizes=(28, 30, 32))


def new_captcha() -> CaptchaImage:
    code = "".join(secrets.choice(_ALPHABET) for _ in range(_LENGTH))
    stream = _generator().generate(code, format="png")
    encoded = base64.b64encode(stream.getvalue()).decode("ascii")
    return CaptchaImage(code=code, image=f"data:image/png;base64,{encoded}")
