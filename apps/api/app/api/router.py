from fastapi import APIRouter

from app.api.artifacts import router as artifacts_router
from app.api.health import router as health_router
from app.api.missions import router as missions_router

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health_router)
api_router.include_router(missions_router)
api_router.include_router(artifacts_router)
