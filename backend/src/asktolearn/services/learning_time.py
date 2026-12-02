"""学习存储几个模块共用的小工具：统一的时间格式和时区偏移。

拆出来的原因只是几个 store 都要用：`iso` 决定入库时间的写法（字符串比较等于时间比较），
`local_offset_minutes` 决定"按学生那边的一天"怎么算。没有别的东西放这里。
"""

from datetime import UTC, datetime


def iso(moment: datetime) -> str:
    """入库时间统一用 UTC、精确到秒：同一格式所以可以直接按字符串比较。"""
    return moment.astimezone(UTC).isoformat(timespec="seconds")


def local_offset_minutes(now: datetime | None = None) -> int:
    """服务器本地时区相对 UTC 的偏移（分钟，东为正）。客户端没给 `tz` 时用它。"""
    offset = (now or datetime.now()).astimezone().utcoffset()
    return 0 if offset is None else round(offset.total_seconds() / 60)
