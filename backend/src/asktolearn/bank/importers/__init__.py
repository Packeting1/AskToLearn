"""四种真题来源的适配器。每个适配器把一份来源解析成 `ImportedPaper`，单题失败只记告警。"""

from collections.abc import Callable, Iterator

from asktolearn.bank.importers import cs408, english2, math2, politics
from asktolearn.bank.importers.base import ImportContext, ImportWarning
from asktolearn.bank.models import ImportedPaper

Loader = Callable[[ImportContext, int], Iterator[ImportedPaper]]

IMPORTERS: dict[str, Loader] = {
    "politics": politics.load,
    "math2": math2.load,
    "english2": english2.load,
    "cs408": cs408.load,
}

__all__ = ["IMPORTERS", "ImportContext", "ImportWarning", "ImportedPaper", "Loader"]
