"""请求处理共用的依赖。服务集合会被配置页整体替换，所以每次请求都从 app.state 取最新的。"""

from typing import Annotated

from fastapi import Depends, Request

from asktolearn.config import Settings
from asktolearn.runtime import Services


def get_services(request: Request) -> Services:
    return request.app.state.services


def get_app_settings(services: Annotated[Services, Depends(get_services)]) -> Settings:
    return services.settings
