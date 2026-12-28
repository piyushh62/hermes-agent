"""Config transport outages cannot escape a dashboard request as SystemExit."""
from types import SimpleNamespace

import pytest

from hermes_cli.config_backend import ConfigBackendUnavailable


def unavailable(*args, **kwargs):
    raise ConfigBackendUnavailable("private transport detail")


def test_dashboard_defaults_on_outage(monkeypatch):
    from hermes_cli.web_server_dashboard import _plugin_enable_sets_here
    from sqlite_support import resolve_journal_mode

    monkeypatch.setattr("hermes_cli.config.load_config_readonly", unavailable)
    assert _plugin_enable_sets_here() == (set(), set())
    assert resolve_journal_mode() == "wal"


@pytest.mark.asyncio
async def test_plugin_profile_outage_is_sanitized(monkeypatch):
    from hermes_cli import web_server

    request = SimpleNamespace(scope={}, url=SimpleNamespace(path="/api/plugins/example"),
                              state=SimpleNamespace(token_authenticated=True))
    monkeypatch.setattr(web_server, "_plugin_api_name", lambda scope: "example")
    monkeypatch.setattr(web_server, "plugin_request_scope", unavailable)
    response = await web_server._plugin_api_runtime_gate(request, None)
    assert response.status_code == 503
    assert b"private transport detail" not in response.body
