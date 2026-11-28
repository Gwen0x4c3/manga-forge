from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import get_db
from app.schemas.novel_adaptation import OutputLanguage
from app.services.novel_lettering import LetteringError, change_episode_lettering

router = APIRouter()


class LetteringRequest(BaseModel):
    language: OutputLanguage


@router.post("/episodes/{episode_id}/lettering")
async def relabel_episode(episode_id: str, request: LetteringRequest, db: AsyncSession = Depends(get_db)):
    try:
        return await change_episode_lettering(db, episode_id, request.language)
    except LetteringError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
