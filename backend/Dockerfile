# 构建：docker build -t asktolearn-backend backend
# 运行：docker run -d --name asktolearn -p 8000:8000 -v asktolearn-data:/data \
#         -e ASKTOLEARN_ADMIN_USERNAME=admin -e ASKTOLEARN_ADMIN_PASSWORD=<后台密码> \
#         asktolearn-backend
# 镜像内置 redis-server，启动时自动拉起（验证码和登录会话必须用 Redis）。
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
RUN uv sync --locked --no-dev --no-install-project

# --no-editable 把项目装进 site-packages（配置页的静态文件也在包里），运行阶段不需要源码。
COPY src ./src
RUN uv sync --locked --no-dev --no-editable


FROM python:${PYTHON_VERSION}-slim

# 验证码和登录会话必须存 Redis：镜像里自动安装 redis-server，启动时自动拉起。
RUN apt-get update \
    && apt-get install -y --no-install-recommends redis-server \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --no-create-home --shell /usr/sbin/nologin app \
    && mkdir -p /data /data/redis \
    && chown app:app /data /data/redis

COPY --from=builder /app/.venv /app/.venv

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    ASKTOLEARN_HOST=0.0.0.0 \
    ASKTOLEARN_PORT=8000 \
    ASKTOLEARN_CONFIG_FILE=/data/config.json \
    ASKTOLEARN_USERS_PATH=/data/users.db \
    ASKTOLEARN_REDIS_URL=redis://127.0.0.1:6379/0

# 配置页保存的设置（含 API Key）、账号和各用户学习库写在这里，要持久化就挂载卷。
VOLUME /data
WORKDIR /app
USER app
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["python", "-c", "import os, urllib.request as u; u.urlopen('http://127.0.0.1:%s/health' % os.environ.get('ASKTOLEARN_PORT', '8000'), timeout=3)"]

CMD ["sh", "-c", "mkdir -p /data/redis && redis-server --daemonize yes --bind 127.0.0.1 --port 6379 --dir /data/redis --save '' --appendonly no --logfile /tmp/redis.log && exec asktolearn"]
