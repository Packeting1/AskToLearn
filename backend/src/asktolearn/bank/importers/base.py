"""导入适配器共用：读文件、复制素材、收集告警。

单题失败只记 warning 并跳过，不能让一整份试卷失败；素材路径必须落在 qbank 根目录里。
"""

import json
import re
import shutil
from dataclasses import dataclass
from pathlib import Path

_UNSAFE_NAME = re.compile(r"[^\w.\-]", re.UNICODE)
MAX_NAME_CHARS = 80


@dataclass(frozen=True)
class ImportWarning:
    subject: str
    year: int | None
    where: str
    message: str


def _safe_name(name: str) -> str:
    cleaned = _UNSAFE_NAME.sub("_", name).lstrip(".")
    if len(cleaned) <= MAX_NAME_CHARS:
        return cleaned
    stem = Path(cleaned).stem[: MAX_NAME_CHARS - 10]
    return f"{stem}{Path(cleaned).suffix}"


class ImportContext:
    def __init__(self, root: Path, assets: Path) -> None:
        self.root = root
        self.assets = assets
        self.warnings: list[ImportWarning] = []
        self._root = root.resolve()
        self._copied: dict[tuple[str, int, Path], str] = {}
        self._claimed: dict[tuple[str, int, str], Path] = {}

    def warn(self, subject: str, year: int | None, where: str, message: str) -> None:
        self.warnings.append(ImportWarning(subject, year, where, message))

    def path(self, relative: str) -> Path:
        return self.root / relative

    def read_text(self, subject: str, relative: str) -> str | None:
        path = self.path(relative)
        if not path.is_file():
            self.warn(subject, None, relative, "文件不存在，跳过这个来源")
            return None
        try:
            return path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as error:
            self.warn(subject, None, relative, f"读不出来：{error}")
            return None

    def read_json(self, subject: str, relative: str) -> object:
        text = self.read_text(subject, relative)
        if text is None:
            return None
        try:
            return json.loads(text)
        except ValueError as error:
            self.warn(subject, None, relative, f"不是合法的 JSON：{error}")
            return None

    def copy_asset(
        self, source: Path, subject: str, year: int, number: int, where: str | None = None
    ) -> str | None:
        """把一张引用的图片复制进素材目录，返回相对素材根的路径。"""
        label = where or f"第 {number} 题"
        try:
            resolved = source.resolve(strict=True)
        except (OSError, RuntimeError):
            self.warn(subject, year, label, f"配图不存在：{source.name}")
            return None
        if not resolved.is_relative_to(self._root):
            self.warn(subject, year, label, f"配图路径超出题库目录：{source.name}")
            return None
        # 同一张图可能被不同科目/年份引用：路径要落在当前这一份的目录里，不能沿用别人的。
        cached = self._copied.get((subject, year, resolved))
        if cached is not None:
            return cached
        name = _safe_name(resolved.name) or f"q{number}{resolved.suffix or '.png'}"
        key = (subject, year, name)
        if key in self._claimed and self._claimed[key] != resolved:
            # 同年同名但是另一张图：加上题号区分。
            name = f"{number}-{name}"
            key = (subject, year, name)
            index = 2
            while key in self._claimed and self._claimed[key] != resolved:
                name = f"{number}-{index}-{_safe_name(resolved.name)}"
                key = (subject, year, name)
                index += 1
        self._claimed[key] = resolved
        target = self.assets / subject / str(year) / name
        if not target.exists():
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(resolved, target)
            except OSError as error:
                self.warn(subject, year, label, f"配图复制失败：{error}")
                return None
        relative = f"{subject}/{year}/{name}"
        self._copied[(subject, year, resolved)] = relative
        return relative
