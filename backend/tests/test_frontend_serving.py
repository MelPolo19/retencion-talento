"""
Pruebas de servicio del frontend compilado (SPA) desde FastAPI.

Verifica:
  - GET / y rutas SPA (/datasets, /datasets/3/employees) devuelven index.html (200)
  - HEAD / y HEAD /datasets responden 200 sin cuerpo y con cabeceras de seguridad
  - Archivos reales en dist (assets, favicon) se sirven vía StaticFiles con cabeceras
  - Cabeceras X-Content-Type-Options, X-Frame-Options y Referrer-Policy (sin CSP)
  - /api/v1/ruta-inexistente y prefijos reservados devuelven 404 JSON y nunca index.html
  - /health, /docs, /redoc y /openapi.json siguen funcionando
  - Intentos de path traversal (/../.env, /%2e%2e/.env, /..%2f..%2fpyproject.toml)
    nunca devuelven archivos fuera de dist
  - Sin carpeta dist (o sin index.html) el backend mantiene el comportamiento original
  - POST a una ruta del frontend no devuelve index.html
"""
from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.main import DEFAULT_FRONTEND_DIST_PATH, create_app

_INDEX_HTML = "<!doctype html><html><body><div id=\"root\">SPA_OK</div></body></html>"
_ASSET_JS = "console.log('asset-ok');"
_FAVICON_BYTES = b"\x00\x00\x01\x00favicon-marker"


@pytest.fixture()
def temp_dist(tmp_path: Path) -> Path:
    """Crea una carpeta dist temporal con index.html, assets y archivos señuelo fuera."""
    # Archivos señuelo en el directorio padre de dist para validar que traversal no escapa
    (tmp_path / ".env").write_text("SECRET_DECOY=DO_NOT_EXPOSE", encoding="utf-8")
    (tmp_path / "pyproject.toml").write_text("[project]\nname = 'decoy-outside'", encoding="utf-8")

    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)

    (dist_dir / "index.html").write_text(_INDEX_HTML, encoding="utf-8")
    (dist_dir / "favicon.ico").write_bytes(_FAVICON_BYTES)
    (assets_dir / "app-test123.js").write_text(_ASSET_JS, encoding="utf-8")
    return dist_dir


@pytest.fixture()
def client_with_dist(temp_dist: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """TestClient configurado mediante FRONTEND_DIST_PATH apuntando al dist temporal."""
    monkeypatch.setenv("FRONTEND_DIST_PATH", str(temp_dist))
    app = create_app()
    with TestClient(app) as client:
        yield client


def _assert_frontend_security_headers(response) -> None:
    assert response.headers.get("x-content-type-options") == "nosniff"
    assert response.headers.get("x-frame-options") == "DENY"
    assert response.headers.get("referrer-policy") == "no-referrer"
    assert "content-security-policy" not in response.headers


def test_default_frontend_dist_path_points_to_repo_frontend_dist() -> None:
    expected = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    assert DEFAULT_FRONTEND_DIST_PATH == expected


def test_get_root_returns_index_html_with_security_headers(client_with_dist: TestClient) -> None:
    resp = client_with_dist.get("/")
    assert resp.status_code == 200
    assert "text/html" in resp.headers["content-type"]
    assert resp.text == _INDEX_HTML
    assert resp.headers.get("cache-control") == "no-cache"
    _assert_frontend_security_headers(resp)


@pytest.mark.parametrize("spa_route", ["/datasets", "/datasets/3/employees", "/usuarios"])
def test_get_unknown_frontend_route_returns_index_html(
    client_with_dist: TestClient, spa_route: str
) -> None:
    resp = client_with_dist.get(spa_route)
    assert resp.status_code == 200
    assert "text/html" in resp.headers["content-type"]
    assert resp.text == _INDEX_HTML
    assert resp.headers.get("cache-control") == "no-cache"
    _assert_frontend_security_headers(resp)


@pytest.mark.parametrize("spa_route", ["/", "/datasets"])
def test_head_frontend_route_returns_200_without_body(
    client_with_dist: TestClient, spa_route: str
) -> None:
    resp = client_with_dist.head(spa_route)
    assert resp.status_code == 200
    assert resp.text == ""
    assert resp.headers.get("cache-control") == "no-cache"
    _assert_frontend_security_headers(resp)


def test_get_real_asset_serves_file_with_security_headers(client_with_dist: TestClient) -> None:
    resp = client_with_dist.get("/assets/app-test123.js")
    assert resp.status_code == 200
    assert resp.text == _ASSET_JS
    assert resp.headers.get("cache-control") != "no-cache"
    _assert_frontend_security_headers(resp)


@pytest.mark.parametrize(
    "missing_file_path",
    [
        "/assets/no-existe.js",
        "/assets/no-existe",
        "/archivo-inexistente.svg",
        "/datasets/reporte.csv",
    ],
)
def test_missing_asset_or_file_extension_returns_404_not_html(
    client_with_dist: TestClient, missing_file_path: str
) -> None:
    resp = client_with_dist.get(missing_file_path)
    assert resp.status_code == 404
    assert "text/html" not in resp.headers.get("content-type", "")
    assert "SPA_OK" not in resp.text


def test_get_favicon_serves_real_file(client_with_dist: TestClient) -> None:
    resp = client_with_dist.get("/favicon.ico")
    assert resp.status_code == 200
    assert resp.content == _FAVICON_BYTES
    _assert_frontend_security_headers(resp)


@pytest.mark.parametrize(
    "reserved_path",
    [
        "/api/v1/ruta-inexistente",
        "/api",
        "/api/",
        "/docs/inexistente",
        "/redoc/inexistente",
        "/health/extra",
    ],
)
def test_reserved_missing_paths_return_404_json_not_html(
    client_with_dist: TestClient, reserved_path: str
) -> None:
    resp = client_with_dist.get(reserved_path)
    assert resp.status_code == 404
    assert resp.headers["content-type"].startswith("application/json")
    assert resp.json() == {"detail": "Not Found"}
    assert "SPA_OK" not in resp.text


def test_post_missing_api_route_returns_404_json(client_with_dist: TestClient) -> None:
    resp = client_with_dist.post("/api/v1/ruta-inexistente")
    assert resp.status_code == 404
    assert resp.headers["content-type"].startswith("application/json")
    assert resp.json() == {"detail": "Not Found"}


def test_health_docs_redoc_and_openapi_still_work(client_with_dist: TestClient) -> None:
    health = client_with_dist.get("/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok"}

    openapi = client_with_dist.get("/openapi.json")
    assert openapi.status_code == 200
    assert openapi.headers["content-type"].startswith("application/json")
    assert "paths" in openapi.json()

    docs = client_with_dist.get("/docs")
    assert docs.status_code == 200
    assert "SPA_OK" not in docs.text

    redoc = client_with_dist.get("/redoc")
    assert redoc.status_code == 200
    assert "SPA_OK" not in redoc.text


@pytest.mark.parametrize(
    "traversal_url",
    [
        "/../.env",
        "/%2e%2e/.env",
        "/..%2f..%2fpyproject.toml",
        "/assets/%2e%2e/%2e%2e/.env",
    ],
)
def test_path_traversal_never_returns_content_outside_dist(
    client_with_dist: TestClient, traversal_url: str
) -> None:
    resp = client_with_dist.get(traversal_url)
    assert "SECRET_DECOY" not in resp.text
    assert "DO_NOT_EXPOSE" not in resp.text
    assert "decoy-outside" not in resp.text
    assert "retencion" not in resp.text
    assert "JWT_SECRET" not in resp.text

    if "%2e" in traversal_url.lower() or "%2f" in traversal_url.lower():
        assert resp.status_code == 404


def test_raw_asgi_path_traversal_returns_404(temp_dist: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Verifica el caso sin normalización previa del cliente (p. ej. curl --path-as-is /../.env)."""
    import asyncio

    monkeypatch.setenv("FRONTEND_DIST_PATH", str(temp_dist))
    app = create_app()

    sent: list[dict] = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: dict):
        sent.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/../.env",
        "raw_path": b"/../.env",
        "query_string": b"",
        "headers": [],
        "server": ("testserver", 80),
        "client": ("127.0.0.1", 12345),
    }

    asyncio.run(app(scope, receive, send))

    start = next(m for m in sent if m["type"] == "http.response.start")
    body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
    assert start["status"] == 404
    assert b"SECRET_DECOY" not in body


def test_post_to_frontend_route_does_not_return_index_html(client_with_dist: TestClient) -> None:
    resp = client_with_dist.post("/datasets")
    assert resp.status_code == 405
    assert "SPA_OK" not in resp.text
    assert resp.headers["content-type"].startswith("application/json")


def test_without_dist_directory_behavior_is_unchanged(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    missing_dir = tmp_path / "dist-inexistente"
    monkeypatch.setenv("FRONTEND_DIST_PATH", str(missing_dir))
    app = create_app()

    with TestClient(app) as client:
        root = client.get("/")
        assert root.status_code == 404
        assert root.json() == {"detail": "Not Found"}

        spa = client.get("/datasets")
        assert spa.status_code == 404
        assert spa.json() == {"detail": "Not Found"}

        health = client.get("/health")
        assert health.status_code == 200
        assert health.json() == {"status": "ok"}


def test_dist_directory_without_index_html_is_not_mounted(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    empty_dist = tmp_path / "empty-dist"
    empty_dist.mkdir()
    monkeypatch.setenv("FRONTEND_DIST_PATH", str(empty_dist))
    app = create_app()

    with TestClient(app) as client:
        root = client.get("/")
        assert root.status_code == 404
        assert root.json() == {"detail": "Not Found"}
