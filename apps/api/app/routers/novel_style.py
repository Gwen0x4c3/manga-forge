from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import get_db
from app.schemas.novel_style import StyleAnalysisRequest, StyleAnalysisResponse, StyleReferenceResponse
from app.services import novel_style
from app.services.novel_epub import MAX_IMAGE_BYTES

router = APIRouter()


@router.get("/series/{series_id}/style-references", response_model=list[StyleReferenceResponse])
async def list_references(series_id: str, db: AsyncSession = Depends(get_db)):
    return [reference.response() for reference in await novel_style.list_style_references(db, series_id)]


@router.post("/series/{series_id}/style-references", response_model=StyleReferenceResponse, status_code=201)
async def upload_reference(series_id: str, file: UploadFile = File(...), db: AsyncSession = Depends(get_db)):
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "单张画风参考图须小于 20 MiB")
    reference = await novel_style.upload_style_reference(db, series_id, data, file.filename or "")
    return reference.response()


@router.post("/series/{series_id}/style-analysis", response_model=StyleAnalysisResponse)
async def analyze_style(series_id: str, data: StyleAnalysisRequest, db: AsyncSession = Depends(get_db)):
    return await novel_style.analyze_style(db, series_id, data.reference_ids)
