import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.schemas.storyboard import Storyboard
from workers.tasks import script_gen


def test_glm_stream_repairs_invalid_storyboard(monkeypatch):
    cfg = SimpleNamespace(provider_key="glm_coding", model="glm-5.4", max_tokens=8192)
    monkeypatch.setattr("app.core.llm.get_active_llm_config", lambda role: cfg)
    stream = AsyncMock(side_effect=['{"title":"Missing pages"}', '{"title":"At home","synopsis":"A visit","pages":[]}'])
    monkeypatch.setattr("app.services.understanding_service._create_completion_text", stream)
    client = SimpleNamespace(client=object())

    board = asyncio.run(script_gen._generate_script_with_feedback(client, "draw", "open the door", None))

    assert isinstance(board, Storyboard)
    assert stream.await_count == 2
    request = stream.await_args.kwargs
    assert request["response_format"] == {"type": "json_object"}
    assert "pages" in request["messages"][-1]["content"]


def test_editor_receives_fork_premise_with_inherited_facts(monkeypatch):
    cfg = SimpleNamespace(provider_key="openai", model="model", max_tokens=4096)
    monkeypatch.setattr("app.core.llm.get_active_llm_config", lambda role: cfg)
    create = AsyncMock()
    client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    context = {"long_summary": "The younger sister was expected.", "fork_direction": "The older sister arrives."}

    asyncio.run(script_gen._check_consistency(client, context, {}))

    prompt = create.await_args.kwargs["messages"][1]["content"]
    assert context["long_summary"] in prompt
    assert context["fork_direction"] in prompt
    assert create.await_args.kwargs["response_model"].__name__ == "ConsistencyReport"
