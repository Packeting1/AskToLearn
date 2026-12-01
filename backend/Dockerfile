# 构建：docker build -t asktolearn-backend backend
# 运行：docker run -d --name asktolearn -p 8000:8000 -v asktolearn-data:/data \
#         -e ASKTOLEARN_ACCESS_TOKEN=<随机长字符串> asktolearn-backend
# 容器监听 0.0.0.0，所以必须设置 ASKTOLEARN_ACCESS_TOKEN，否则后端拒绝启动。

# 和 backend/.python-version 保持一致，测试用的就是这个版本。
ARG PYTHON_VERSION=3.14

FROM python:${PYTHON_VERSION}-slim AS builder

COPY --from=ghcr.io/astral-sh/uv:0.12 /uv /usr/local/bin/uv

# 用镜像自带的 Python，不让 uv 另外下载；两个阶段的 Python 路径必须一致，.venv 才能原样复制。
ENV UV_PYTHON_DOWNLOADS=never \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/app/.venv

WORKDIR /app

# 先只装依赖：依赖不变时，改代码不会重新下载。
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --no-install-project

# --no-editable 把项目装进 site-packages（配置页的静态文件也在包里），运行阶段不需要源码。
COPY src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --no-editable


FROM python:${PYTHON_VERSION}-slim

RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --no-create-home --shell /usr/sbin/nologin app \
    && mkdir /data \
    && chown app:app /data

COPY --from=builder /app/.venv /app/.venv

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    ASKTOLEARN_HOST=0.0.0.0 \
    ASKTOLEARN_PORT=8000 \
    ASKTOLEARN_CONFIG_FILE=/data/config.json

# 配置页保存的设置（含 API Key）写在这里，要持久化就挂载卷。
VOLUME /data
WORKDIR /app
USER app
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["python", "-c", "import os, urllib.request as u; u.urlopen('http://127.0.0.1:%s/health' % os.environ.get('ASKTOLEARN_PORT', '8000'), timeout=3)"]

CMD ["asktolearn"]
