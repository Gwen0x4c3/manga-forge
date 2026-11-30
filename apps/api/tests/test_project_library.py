"""Project workspace discovery, episode provenance and cascading work deletion."""

import asyncio
from unittest.mock import AsyncMock

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from test_novel_source import AsyncSessionAdapter

from app.core.vector_store import vector_store
from app.database import Base
from app.models import Branch, Episode, NovelChapter, NovelParagraph, NovelSeries, NovelVolume, Pit
from app.schemas.project import ProjectCreate
from app.services import episode_service, project_service


def test_mixed_library_and_project_deletion(monkeypatch):
    cleanup = AsyncMock()
    monkeypatch.setattr(vector_store, "delete_by_project", cleanup)
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        conn.exec_driver_sql("PRAGMA foreign_keys = ON")
        Base.metadata.create_all(conn)

    async def exercise(session):
        db = AsyncSessionAdapter(session)
        work = await project_service.create_project(db, ProjectCreate(title="同名作品", has_novel=True))
        other = await project_service.create_project(db, ProjectCreate(title="同名作品"))
        assert (work.workspace_kind, other.workspace_kind) == ("novel", "manga")
        branch = session.scalar(select(Branch).where(Branch.project_id == work.id))
        sources = ("import_local", "novel", "generated", "import_mangadex")
        for number, source in enumerate(sources, 1):
            session.add(Episode(id=f"ep{number}", project_id=work.id, branch_id=branch.id, number=number, source=source))
        session.commit()
        session.refresh(work)
        assert work.has_novel and work.workspace_kind == "mixed"

        # An empty series created while exploring a manga must not change its landing page.
        session.query(Episode).filter_by(id="ep2").update({"source": "import_local"})
        session.refresh(work)
        assert work.workspace_kind == "manga"
        volume = NovelVolume(id="volume", series_id=work.id, number=1, title="一", source_hash="test")
        session.add(volume)
        session.flush()
        session.add(NovelChapter(id="chapter", volume_id=volume.id, number=1, title="开篇"))
        session.flush()
        session.add(NovelParagraph(id="paragraph", chapter_id="chapter", number=1, text="测试原文。"))
        session.add(Pit(id="pit", project_id=work.id, introduced_episode_id="ep1", title="线索"))
        session.commit()
        session.refresh(work)
        assert work.workspace_kind == "mixed"
        for kind, expected in (("novel", 1), ("manga", 2)):
            items, total = await project_service.list_projects(db, workspace=kind, page_size=1)
            assert total == expected and len(items) == 1
        items, total = await episode_service.list_episodes(db, work.id, branch.id, 2, 2, "import")
        assert total == 3 and [ep.source for ep in items] == ["import_mangadex"]
        items, total = await episode_service.list_episodes(db, work.id, source_group="generated")
        assert total == 1 and items[0].id == "ep3"

        project_id, branch_id, other_id = work.id, branch.id, other.id
        await project_service.delete_project(db, work)
        session.expire_all()
        cleanup.assert_awaited_once_with(project_id)
        for model, key in ((NovelSeries, project_id), (NovelVolume, "volume"), (NovelChapter, "chapter"),
                           (NovelParagraph, "paragraph"), (Branch, branch_id), (Episode, "ep1"), (Pit, "pit")):
            assert session.get(model, key) is None
        assert await project_service.get_project(db, other_id) is not None

    with Session(engine, expire_on_commit=False) as session:
        asyncio.run(exercise(session))
    engine.dispose()
