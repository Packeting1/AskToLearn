"""命令行入口：`uv run asktolearn`。"""

import uvicorn

from asktolearn.app import create_app
from asktolearn.config import get_settings


def main() -> None:
    settings = get_settings()
    uvicorn.run(create_app(settings), host=settings.host, port=settings.port)


if __name__ == "__main__":
    main()
