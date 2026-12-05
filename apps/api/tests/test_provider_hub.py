from __future__ import annotations

import asyncio

import pytest
from app.core import provider_runtime, telemetry
from app.core.image_backend import get_image_backend
from app.core.llm import get_active_model, get_llm_config_error
from app.core.provider_presets import PRESET_BY_KEY, PROVIDER_PRESETS
from app.core.provider_runtime import ResolvedModelConfig, resolve_role_config, set_runtime_test_overrides
from app.core.secret_box import decrypt_secret, encrypt_secret, mask_api_key
from app.database import Base
from app.models.model_provider import ModelProvider, ModelRoleBinding
from app.providers import codex_imagegen
from app.schemas.provider import (
    ProviderCreateRequest,
    ProviderTestRequest,
    ProviderUpdateRequest,
    RoleBindingUpdateRequest,
)
from app.services import provider_service
from sqlalchemy import create_engine
from sqlalchemy.orm import Session


def test_builtin_presets_cover_all_mainstream_providers():
    keys = {p.key for p in PROVIDER_PRESETS}
    expected = {
        "openrouter",
        "openai",
        "anthropic",
        "gemini",
        "glm_coding",
        "glm",
        "kimi",
        "deepseek",
        "qwen",
        "antigravity",
        "comfyui",
        "custom",
    }
    assert expected.issubset(keys)
    assert PRESET_BY_KEY["antigravity"].interface_type == "antigravity"
    assert PRESET_BY_KEY["antigravity"].supports_image is True
    assert PRESET_BY_KEY["openrouter"].supports_image is True
    assert PRESET_BY_KEY["glm_coding"].base_url == "https://open.bigmodel.cn/api/coding/paas/v4"
    assert PRESET_BY_KEY["openrouter"].base_url == "https://openrouter.ai/api/v1"
    assert PRESET_BY_KEY["deepseek"].base_url == "https://api.deepseek.com"
    assert PRESET_BY_KEY["kimi"].base_url == "https://api.moonshot.cn/v1"
    assert PRESET_BY_KEY["anthropic"].base_url == "https://api.anthropic.com/v1"


def test_secret_box_roundtrip_and_masking():
    raw = "sk-or-v1-supersecretkey1234567890abcd"
    enc = encrypt_secret(raw)
    assert enc is not None
    assert enc.startswith("enc:v1:")
    assert raw not in enc
    assert decrypt_secret(enc) == raw
    assert mask_api_key(raw) == "sk-o••••abcd"
    assert mask_api_key("") == ""


def test_runtime_role_inheritance_and_dynamic_override():
    try:
        set_runtime_test_overrides(
            {
                "main_llm": ResolvedModelConfig(
                    role="main_llm",
                    source="database",
                    provider_id="p-glm",
                    provider_key="glm_coding",
                    provider_name="智谱 GLM Coding Plan",
                    interface_type="openai_compatible",
                    base_url="https://open.bigmodel.cn/api/coding/paas/v4",
                    api_key="test-coding-key",
                    model="glm-5.4",
                    max_tokens=32768,
                )
            }
        )
        assert get_active_model("main_llm") == "glm-5.4"
        # vision_llm automatically inherits main_llm when not explicitly overridden
        vision = resolve_role_config("vision_llm")
        assert vision.model == "glm-5.4"
        assert vision.provider_key == "glm_coding"
        assert get_llm_config_error("main_llm") is None

        # Explicit vision override works independently of main_llm (e.g. DeepSeek main + Gemini vision)
        set_runtime_test_overrides(
            {
                "main_llm": ResolvedModelConfig(
                    role="main_llm",
                    source="database",
                    provider_id="p-ds",
                    provider_key="deepseek",
                    provider_name="DeepSeek",
                    interface_type="openai_compatible",
                    base_url="https://api.deepseek.com",
                    api_key="sk-ds-key",
                    model="deepseek-chat",
                ),
                "vision_llm": ResolvedModelConfig(
                    role="vision_llm",
                    source="database",
                    provider_id="p-gem",
                    provider_key="gemini",
                    provider_name="Google Gemini",
                    interface_type="openai_compatible",
                    base_url="https://generativelanguage.googleapis.com/v1beta/openai",
                    api_key="AIza-test",
                    model="gemini-2.5-flash",
                ),
            }
        )
        assert get_active_model("main_llm") == "deepseek-chat"
        assert get_active_model("vision_llm") == "gemini-2.5-flash"
    finally:
        set_runtime_test_overrides(None)


class _AsyncSessionAdapter:
    def __init__(self, session: Session) -> None:
        self._s = session

    async def execute(self, statement, *args, **kwargs):
        return self._s.execute(statement, *args, **kwargs)

    async def get(self, entity, ident):
        return self._s.get(entity, ident)

    def add(self, instance) -> None:
        self._s.add(instance)

    async def delete(self, instance) -> None:
        self._s.delete(instance)

    async def flush(self) -> None:
        self._s.flush()

    async def commit(self) -> None:
        self._s.commit()

    async def refresh(self, instance) -> None:
        self._s.refresh(instance)


def test_provider_service_crud_and_role_binding_lifecycle():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine, tables=[ModelProvider.__table__, ModelRoleBinding.__table__])
    db = _AsyncSessionAdapter(Session(engine))

    async def _run():
        # 1. Create GLM Coding Plan provider with quick bind to main_llm + vision_llm
        created = await provider_service.create_provider(
            db,  # type: ignore[arg-type]
            ProviderCreateRequest(
                preset_key="glm_coding",
                name="智谱 GLM Coding Plan",
                api_key="sk-glm-coding-secret-9999",
                default_model="glm-5.4",
                activate_roles=["main_llm", "vision_llm"],
            ),
        )
        assert created.preset_key == "glm_coding"
        assert created.base_url == "https://open.bigmodel.cn/api/coding/paas/v4"
        assert created.has_api_key is True
        assert created.api_key_masked == "sk-g••••9999"

        # 2. Update name without touching api_key -> secret stays encrypted and intact
        updated = await provider_service.update_provider(
            db,  # type: ignore[arg-type]
            created.id,
            ProviderUpdateRequest(name="我的 GLM Coding Plan"),
        )
        assert updated is not None
        assert updated.name == "我的 GLM Coding Plan"
        assert updated.has_api_key is True
        assert updated.api_key_masked == "sk-g••••9999"

        # 3. Create OpenRouter provider & switch main_llm to Claude via OpenRouter
        or_provider = await provider_service.create_provider(
            db,  # type: ignore[arg-type]
            ProviderCreateRequest(
                preset_key="openrouter",
                name="OpenRouter",
                api_key="sk-or-v1-abcd1234",
                default_model="anthropic/claude-sonnet-4",
            ),
        )
        binding = await provider_service.update_role_binding(
            db,  # type: ignore[arg-type]
            "main_llm",
            RoleBindingUpdateRequest(provider_id=or_provider.id, model_id="anthropic/claude-sonnet-4"),
        )
        assert binding.provider_id == or_provider.id
        assert binding.preset_key == "openrouter"
        assert binding.model_id == "anthropic/claude-sonnet-4"

        # 4. Overview reflects both providers and bound roles
        overview = await provider_service.get_overview(db)  # type: ignore[arg-type]
        assert len(overview.providers) == 2
        main_role = next(r for r in overview.roles if r.role == "main_llm")
        vision_role = next(r for r in overview.roles if r.role == "vision_llm")
        assert main_role.provider_id == or_provider.id
        assert vision_role.provider_id == created.id

        # 5. Deleting a provider cleanly unbinds roles referencing it
        deleted = await provider_service.delete_provider(db, or_provider.id)  # type: ignore[arg-type]
        assert deleted is True
        overview_after = await provider_service.get_overview(db)  # type: ignore[arg-type]
        assert len(overview_after.providers) == 1
        main_role_after = next(r for r in overview_after.roles if r.role == "main_llm")
        assert main_role_after.provider_id is None

    asyncio.run(_run())
    engine.dispose()


def test_codex_preset_binds_only_the_image_role():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine, tables=[ModelProvider.__table__, ModelRoleBinding.__table__])

    async def run(db):
        created = await provider_service.create_provider(
            db,
            ProviderCreateRequest(
                preset_key=codex_imagegen.PRESET,
                name="Codex",
                activate_roles=["image_gen"],
            ),
        )
        assert created.interface_type == codex_imagegen.PRESET
        assert created.default_model == codex_imagegen.MODEL
        assert not created.has_api_key
        assert created.base_url == ""
        assert created.cli_command == "codex"
        binding = await db.get(ModelRoleBinding, "image_gen")
        assert binding.provider_id == created.id
        with pytest.raises(codex_imagegen.CodexConfigError):
            await provider_service.update_role_binding(
                db, "main_llm", RoleBindingUpdateRequest(provider_id=created.id),
            )
        with pytest.raises(codex_imagegen.CodexConfigError):
            await provider_service.update_provider(db, created.id, ProviderUpdateRequest(api_key="secret"))

    with Session(engine) as session:
        asyncio.run(run(_AsyncSessionAdapter(session)))
    engine.dispose()


@pytest.mark.asyncio
async def test_codex_launch_command_round_trip_probe_and_render(monkeypatch):
    from unittest.mock import AsyncMock

    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine, tables=[ModelProvider.__table__, ModelRoleBinding.__table__])
    monkeypatch.setattr(provider_runtime, "_sync_engine", engine)
    monkeypatch.setattr(provider_runtime, "_cache_ts", 0.0)
    monkeypatch.setattr(provider_runtime, "_cache_snapshot", {})
    monkeypatch.setattr(telemetry, "_test_sink", lambda _: None)
    probe = AsyncMock()
    draw = AsyncMock(return_value=(b"image", (64, 64)))
    monkeypatch.setattr(codex_imagegen, "check_connection", probe)
    monkeypatch.setattr(codex_imagegen, "generate", draw)
    wrapper = "agent-run --proxy codex"
    with Session(engine) as session:
        db = _AsyncSessionAdapter(session)
        saved = await provider_service.create_provider(db, ProviderCreateRequest(
            name="Proxy", preset_key=codex_imagegen.PRESET, cli_command=wrapper, activate_roles=["image_gen"],
        ))
        row = await db.get(ModelProvider, saved.id)
        assert saved.cli_command == row.cli_command == wrapper
        assert (await provider_service.test_provider(db, ProviderTestRequest(provider_id=saved.id))).ok
        probe.assert_awaited_with(wrapper)
        assert row.last_test_status == "ok"
        probe.side_effect = RuntimeError("unavailable")
        draft = ProviderTestRequest(provider_id=saved.id, cli_command="codex")
        assert not (await provider_service.test_provider(db, draft)).ok
        probe.assert_awaited_with("codex")
        assert row.last_test_status == "ok"
        for override in (None, codex_imagegen.PRESET):
            await get_image_backend(override).generate("draw")
            assert draw.await_args.kwargs["command"] == wrapper
        await provider_service.update_role_binding(db, "image_gen", RoleBindingUpdateRequest(provider_id=None))
        await get_image_backend(codex_imagegen.PRESET).generate("draw")
        assert draw.await_args.kwargs["command"] == wrapper
        await provider_service.update_provider(db, saved.id, ProviderUpdateRequest(name="Renamed"))
        assert row.cli_command == wrapper
        cleared = await provider_service.update_provider(db, saved.id, ProviderUpdateRequest(cli_command=""))
        assert cleared.cli_command == "codex" and cleared.last_test_status is None
        with pytest.raises(codex_imagegen.CodexConfigError):
            await provider_service.update_provider(db, saved.id, ProviderUpdateRequest(cli_command="python"))
        row.cli_command = None  # Before launch commands were configurable.
        await db.commit()
        overview = await provider_service.get_overview(db)
        assert overview.providers[0].cli_command == "codex"
        assert overview.in_container == codex_imagegen.in_container()
        assert wrapper in overview.codex_commands
    engine.dispose()


@pytest.mark.asyncio
async def test_bound_agy_local_target_reaches_the_image_backend(tmp_path, monkeypatch):
    from PIL import Image

    # Start a test executable and read back its image without using a real provider account.
    cli = tmp_path / "local agy"
    cli.write_text("#!/usr/bin/env python3\nfrom pathlib import Path\nprint(Path(__file__).parent / 'drawn.png')\n")
    cli.chmod(0o755)
    result_file = tmp_path / "drawn.png"
    Image.new("RGB", (2, 2)).save(result_file)

    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine, tables=[ModelProvider.__table__, ModelRoleBinding.__table__])
    monkeypatch.setattr(provider_runtime, "_sync_engine", engine)
    monkeypatch.setattr(provider_runtime, "_cache_ts", 0.0)
    monkeypatch.setattr(provider_runtime, "_cache_snapshot", {})
    monkeypatch.setattr(telemetry, "_test_sink", lambda _: None)
    monkeypatch.setattr(provider_runtime.settings, "AGY_BRIDGE_DIR", "")
    with Session(engine) as session:
        db = _AsyncSessionAdapter(session)
        probe = await provider_service.test_provider(
            db, ProviderTestRequest(preset_key="antigravity", base_url=str(cli)),
        )
        assert probe.ok
        saved = await provider_service.create_provider(db, ProviderCreateRequest(
            name="Local CLI", preset_key="antigravity", base_url=str(cli), activate_roles=["image_gen"],
        ))
        assert saved.base_url == resolve_role_config("image_gen").base_url == str(cli)
        for override in (None, "antigravity"):
            image = await get_image_backend(override).generate("test")
            assert image.image_data == result_file.read_bytes()

        await provider_service.update_provider(db, saved.id, ProviderUpdateRequest(base_url=str(tmp_path)))
        assert resolve_role_config("image_gen").base_url == str(tmp_path)
        await provider_service.update_provider(db, saved.id, ProviderUpdateRequest(base_url="agy"))
        assert resolve_role_config("image_gen").base_url == "agy"
        await provider_service.update_provider(db, saved.id, ProviderUpdateRequest(base_url=str(tmp_path / "missing")))
        with pytest.raises(RuntimeError, match="CLI 路径"):
            await get_image_backend().generate("test")
    engine.dispose()
