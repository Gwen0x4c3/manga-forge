from celery import Celery

from app.config import settings

celery_client = Celery(
    "mangaforge-api",
    broker=settings.CELERY_BROKER_URL,
    backend=settings.CELERY_RESULT_BACKEND,
)
celery_client.conf.task_routes = {
    "workers.tasks.understand.*": {"queue": "understand"},
    "workers.pipelines.continue_pipeline.run_continue": {"queue": "script"},
    "workers.tasks.script_gen.generate_script": {"queue": "script"},
    "workers.tasks.render.render_episode": {"queue": "render"},
    "workers.tasks.layout.layout_episode": {"queue": "layout"},
}
