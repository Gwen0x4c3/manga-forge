from __future__ import annotations

import asyncio
import io
import json
from pathlib import Path
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from PIL import Image

from app.core.image_backend import OpenAIImageBackend
from app.providers import codex_imagegen


def _png(color: str) -> bytes:
    with io.BytesIO() as output:
        Image.new("RGB", (16, 16), color).save(output, format="PNG")
        return output.getvalue()


def test_codex_attaches_every_reference_and_reads_verified_builtin_output(tmp_path, monkeypatch):
    auth_home = tmp_path / "authenticated"
    auth_home.mkdir()
    (auth_home / "auth.json").write_text("test authentication")
    (auth_home / "config.toml").write_text("user configuration")
    thread_id = str(uuid4())
    other_thread = auth_home / "generated_images" / str(uuid4())
    other_thread.mkdir(parents=True)
    (other_thread / "different-render.png").write_bytes(_png("yellow"))
    monkeypatch.setenv("CODEX_HOME", str(auth_home))
    monkeypatch.setenv("OPENAI_API_KEY", "do not forward")
    monkeypatch.setattr(codex_imagegen.shutil, "which", lambda name: "/bin/true")
    refs = [_png("red"), _png("blue")]
    requests = []

    class Process:
        returncode = 0

        def __init__(self, args, env, stdout):
            self.args = args
            self.env = env
            self.stdout = stdout

        async def communicate(self, data):
            if self.args[-2:] == ("login", "status"):
                return b"Logged in using ChatGPT", b""

            assert data is not None and b'$imagegen' in data and b'"Draw a scene"' in data
            service_home = Path(self.env["CODEX_HOME"])
            assert service_home == auth_home
            assert self.stdout is not None
            self.stdout.write(json.dumps({"type": "thread.started", "thread_id": thread_id}).encode() + b"\n")
            self.stdout.flush()
            generated = service_home / "generated_images" / thread_id
            generated.mkdir()
            (generated / "result.png").write_bytes(_png("purple"))
            (generated / "corrupt.png").write_text("not a PNG")
            assert (service_home / "auth.json").read_text() == "test authentication"
            (service_home / "auth.json").write_text("refreshed login")
            assert "--ignore-user-config" in self.args
            assert "--json" in self.args
            paths = self.args[self.args.index("--image") + 1:self.args.index("--")]
            assert [Path(path).read_bytes() for path in paths] == refs
            assert self.args[-2:] == ("--", "-")
            assert self.args[self.args.index("--sandbox") + 1] == "read-only"
            disabled = {value for flag, value in zip(self.args, self.args[1:]) if flag == "--disable"}
            assert {"shell_tool", "unified_exec", "plugins", "apps", "browser_use", "view_image"} <= disabled
            return None, None

    async def fake_subprocess(*args, cwd, env, stdout, **kwargs):
        requests.append((cwd, env))
        assert "OPENAI_API_KEY" not in env
        assert not cwd.is_relative_to(auth_home)
        return Process(args, env, stdout)

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_subprocess)
    data, size = asyncio.run(codex_imagegen.generate("Draw a scene", (1024, 768), [(ref, "image/png") for ref in refs]))
    assert data == _png("purple")
    assert size == (16, 16)
    assert len(requests) == 2
    assert not requests[0][0].exists()
    assert (auth_home / "auth.json").read_text() == "refreshed login"
    assert not (auth_home / "generated_images" / thread_id).exists()
    assert (other_thread / "different-render.png").exists()


def test_codex_rejects_corrupt_output_and_output_outside_its_home(tmp_path):
    generated = tmp_path / "generated_images" / "test-run"
    generated.mkdir(parents=True)
    (generated / "corrupt.png").write_bytes(b"\x89PNG\r\n\x1a\n")
    external = tmp_path / "outside.png"
    external.write_bytes(_png("green"))
    (generated / "external.png").symlink_to(external)
    with pytest.raises(RuntimeError, match="PNG"):
        codex_imagegen._verified_png(generated)


def test_codex_requires_a_canonical_thread_event(tmp_path):
    for event in [
        {"type": "item.completed", "thread_id": str(uuid4())},
        {"type": "thread.started", "thread_id": "../../another-thread"},
    ]:
        stream = io.BytesIO(json.dumps(event).encode() + b"\n")
        with pytest.raises(RuntimeError, match="ID"):
            codex_imagegen._generated_directory(tmp_path, stream)


def test_required_reference_images_never_fall_back_from_openai_edits():
    backend = OpenAIImageBackend(api_key="test-only", base_url="https://example.test/v1")
    backend._client.images.edit = AsyncMock(side_effect=RuntimeError("HTTP 404"))
    backend._client.images.generate = AsyncMock()
    with pytest.raises(RuntimeError, match="404"):
        asyncio.run(backend.generate(
            "Draw a scene",
            context={"require_reference_images": True},
            reference_images=[(_png("green"), "image/png")],
        ))
    backend._client.images.edit.assert_awaited_once()
    backend._client.images.generate.assert_not_awaited()
