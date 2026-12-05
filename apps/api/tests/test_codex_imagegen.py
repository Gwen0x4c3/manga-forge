from __future__ import annotations

import asyncio
import io
import json
import sys
import textwrap
from pathlib import Path
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from app.core.image_backend import OpenAIImageBackend
from app.providers import codex_imagegen
from PIL import Image


def _png(color: str) -> bytes:
    with io.BytesIO() as output:
        Image.new("RGB", (16, 16), color).save(output, format="PNG")
        return output.getvalue()


@pytest.mark.parametrize(("command", "prefix"), [
    (None, ["codex"]), ("agent-run --proxy codex", ["agent-run", "--proxy", "codex"]),
])
def test_codex_attaches_every_reference_and_reads_verified_builtin_output(tmp_path, monkeypatch, command, prefix):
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
    monkeypatch.setattr(codex_imagegen.shutil, "which", lambda name, path: f"/bin/{name}")
    monkeypatch.setattr(codex_imagegen.settings, "CODEX_IMAGEGEN_HTTPS_PROXY", "http://proxy.test:8080")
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
        assert list(args[:len(prefix)]) == [f"/bin/{prefix[0]}", *prefix[1:]]
        assert env["HTTPS_PROXY"] == env["https_proxy"] == "http://proxy.test:8080"
        assert "OPENAI_API_KEY" not in env
        assert not cwd.is_relative_to(auth_home)
        return Process(args, env, stdout)

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_subprocess)
    data, size = asyncio.run(codex_imagegen.generate(
        "Draw a scene", (1024, 768), [(ref, "image/png") for ref in refs], command=command,
    ))
    assert data == _png("purple")
    assert size == (16, 16)
    assert len(requests) == 2
    assert not requests[0][0].exists()
    assert (auth_home / "auth.json").read_text() == "refreshed login"
    assert not (auth_home / "generated_images" / thread_id).exists()
    assert (other_thread / "different-render.png").exists()


def test_only_registered_launchers_are_run_and_docker_has_its_own_diagnostic(monkeypatch):
    wrapper = "'/opt/tools/image proxy' codex"
    monkeypatch.setattr(codex_imagegen.settings, "CODEX_IMAGEGEN_ALLOWED_COMMANDS", [wrapper])
    assert codex_imagegen.normalize_command('"/opt/tools/image proxy" codex') == wrapper
    assert codex_imagegen.normalize_command("   ") == "codex"
    for invalid in ["sh", "codex --version", "agent-run --proxy bash", "codex | cat", "'unterminated"]:
        with pytest.raises(codex_imagegen.CodexConfigError):
            asyncio.run(codex_imagegen.check_connection(invalid))
    monkeypatch.setattr(codex_imagegen.shutil, "which", lambda _, path: None)
    for docker, message in [(True, "Docker"), (False, "PATH")]:
        monkeypatch.setattr(codex_imagegen, "in_container", lambda: docker)
        with pytest.raises(RuntimeError, match=message):
            asyncio.run(codex_imagegen.check_connection(wrapper))


def test_service_without_user_bin_on_path_can_draw_through_a_proxy_launcher(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("CODEX_HOME", str(tmp_path / ".codex"))
    monkeypatch.setenv("PATH", str(tmp_path / "empty-service-path"))
    bin_dir = tmp_path / ".local/bin"
    bin_dir.mkdir(parents=True)
    launcher = bin_dir / "agent-run"
    launcher.write_text('#!/bin/sh\n[ "$1" = "--proxy" ] || exit 1\nshift\nexec "$@"\n')
    codex = bin_dir / "codex"
    (bin_dir / "sample.png").write_bytes(_png("green"))
    codex.write_text(f"#!{sys.executable}\n" + textwrap.dedent("""\
        import json, os, sys, uuid
        from pathlib import Path
        if sys.argv[-2:] == ["login", "status"]:
            print("Logged in using ChatGPT")
        else:
            assert "exec" in sys.argv and b"$imagegen" in sys.stdin.buffer.read()
            thread = str(uuid.uuid4())
            output = Path(os.environ["CODEX_HOME"]) / "generated_images" / thread
            output.mkdir(parents=True)
            (output / "page.png").write_bytes(Path(__file__).with_name("sample.png").read_bytes())
            print(json.dumps({"type": "thread.started", "thread_id": thread}))
    """))
    for path in (launcher, codex):
        path.chmod(0o755)
    data, size = asyncio.run(codex_imagegen.generate("test", (16, 16), [], command="agent-run --proxy codex"))
    assert data == _png("green") and size == (16, 16)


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
