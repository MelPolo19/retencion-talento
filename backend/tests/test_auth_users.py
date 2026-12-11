"""
Pruebas de autenticación y usuarios.
Base de datos SQLite en memoria para aislamiento total.

Casos cubiertos:
  - Login correcto → 200 con token
  - Login incorrecto → 401 (mensaje genérico)
  - Bloqueo tras 5 intentos fallidos → 429
  - /me sin token → 401
  - rrhh intentando crear usuario → 403
  - Admin creando usuario → 201
  - Admin desactivando usuario → 200 con active=False
  - Contraseña corta rechazada → 422
  - Contraseña larga (> 128 chars) rechazada → 422
  - Login e-mail inexistente llama a verify_password (timing seguro)
  - Login e-mail existente llama a verify_password
  - Login con correo en distinto caso → 200
  - Token con sub no numérico → 401
  - create_admin: formato de correo, normalización a minúsculas, longitud de contraseña
  - config: ruta absoluta de .env y rechazo de prefijo "cambia-esto"
  - PATCH users:
      - Admin no puede desactivarse a sí mismo (403)
      - Admin no puede cambiar su propio rol (403)
      - El sistema no puede quedar sin admins activos (409)
      - Al cambiar contraseña o active=true se resetean intentos y bloqueo
      - Rechazo de null en name, role, active (422)
  - POST users: captura IntegrityError (409) y confirmación de email unique en models
  - Auditoría/Logging: altas, cambios de rol/estado y bloqueos sin secretos ni correos completos
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

# conftest.py ya fijó las variables de entorno; ahora es seguro importar la app.
from backend.app.core.config import ENV_FILE_PATH, Settings
from backend.app.core.security import hash_password
from backend.app.create_admin import validate_email_format, validate_password_length
from backend.app.db import Base, get_db
from backend.app.main import app
from backend.app.models import User
from backend.app.schemas import PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH

# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

_TEST_DB_URL = "sqlite:///file::memory:?cache=shared&uri=true"


@pytest.fixture(scope="function")
def db_engine():
    """Engine SQLite en memoria compartida; tablas creadas y destruidas por test."""
    engine = create_engine(
        _TEST_DB_URL,
        connect_args={"check_same_thread": False, "uri": True},
    )
    Base.metadata.create_all(bind=engine)
    yield engine
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


@pytest.fixture(scope="function")
def db_session(db_engine):
    """Sesión SQLAlchemy para los fixtures de datos de test."""
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=db_engine)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture(scope="function")
def client(db_engine, db_session):
    """
    TestClient con la BD en memoria inyectada.
    Cada request usa una nueva sesión ligada al mismo engine de test.
    """
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=db_engine)

    def override_get_db():
        session = TestingSession()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app, raise_server_exceptions=True) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def admin_user(db_session) -> User:
    user = User(
        email="admin@test.com",
        name="Administrador",
        hashed_password=hash_password("adminpass123"),
        role="admin",
        active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


@pytest.fixture
def second_admin_user(db_session) -> User:
    user = User(
        email="admin2@test.com",
        name="Segundo Administrador",
        hashed_password=hash_password("adminpass123"),
        role="admin",
        active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


@pytest.fixture
def rrhh_user(db_session) -> User:
    user = User(
        email="rrhh@test.com",
        name="Recursos Humanos",
        hashed_password=hash_password("rrhhpass123"),
        role="rrhh",
        active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


def _login(client: TestClient, email: str, password: str):
    return client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )


def _auth_header(client: TestClient, email: str, password: str) -> dict:
    r = _login(client, email, password)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


# ---------------------------------------------------------------------------
# Tests: Configuración y create_admin
# ---------------------------------------------------------------------------

class TestConfig:
    def test_env_path_is_absolute_repo_root(self):
        """Verifica que ENV_FILE_PATH sea una ruta absoluta hacia el .env en la raíz."""
        assert ENV_FILE_PATH.is_absolute()
        assert ENV_FILE_PATH.name == ".env"

    def test_jwt_secret_rejects_cambia_esto_prefix(self):
        """Rechaza cualquier JWT_SECRET que empiece con 'cambia-esto'."""
        with pytest.raises(ValueError, match="no puede comenzar con 'cambia-esto'"):
            Settings(
                JWT_SECRET="cambia-esto-clave-insegura-de-mas-de-32-chars",
                DATABASE_URL="sqlite:///:memory:",
            )

    def test_jwt_secret_rejects_short(self):
        """Rechaza JWT_SECRET menor a 32 caracteres."""
        with pytest.raises(ValueError, match="al menos 32 caracteres"):
            Settings(
                JWT_SECRET="corta123",
                DATABASE_URL="sqlite:///:memory:",
            )


class TestCreateAdminScriptValidation:
    def test_email_validation_and_normalization(self):
        """Normaliza correo a minúsculas y valida formato EmailStr."""
        assert validate_email_format("  Admin@EMPRESA.com  ") == "admin@empresa.com"

        with pytest.raises(ValidationError):
            validate_email_format("correo-invalido")

    def test_password_length_validation(self):
        """Aplica reglas de longitud (10 a 128) reutilizando constantes del schema."""
        validate_password_length("a" * PASSWORD_MIN_LENGTH)
        validate_password_length("a" * PASSWORD_MAX_LENGTH)

        with pytest.raises(ValueError, match="al menos 10 caracteres"):
            validate_password_length("corta")

        with pytest.raises(ValueError, match="no puede superar los 128 caracteres"):
            validate_password_length("a" * (PASSWORD_MAX_LENGTH + 1))


# ---------------------------------------------------------------------------
# Tests: Login y Auth
# ---------------------------------------------------------------------------

class TestLogin:
    def test_login_correcto(self, client, admin_user):
        """Login con credenciales válidas devuelve token y datos correctos."""
        r = _login(client, "admin@test.com", "adminpass123")
        assert r.status_code == 200
        data = r.json()
        assert "access_token" in data
        assert data["token_type"] == "bearer"
        assert data["role"] == "admin"
        assert data["name"] == "Administrador"

    def test_login_password_incorrecta(self, client, admin_user):
        """Contraseña incorrecta → 401 con mensaje genérico."""
        r = _login(client, "admin@test.com", "wrongpassword")
        assert r.status_code == 401
        assert "Credenciales incorrectas" in r.json()["detail"]

    def test_login_email_inexistente(self, client):
        """Email que no existe → 401 con el mismo mensaje genérico."""
        r = _login(client, "noexiste@test.com", "cualquierpassword1")
        assert r.status_code == 401
        assert "Credenciales incorrectas" in r.json()["detail"]

    def test_bloqueo_tras_5_fallos(self, client, admin_user):
        """Tras 5 intentos fallidos la cuenta se bloquea y devuelve 429."""
        for _ in range(5):
            r = _login(client, "admin@test.com", "mal-password")
            assert r.status_code == 401

        r = _login(client, "admin@test.com", "mal-password")
        assert r.status_code == 429
        assert "bloqueada" in r.json()["detail"].lower()

    def test_bloqueo_impide_login_correcto(self, client, admin_user):
        """Incluso con la contraseña correcta, una cuenta bloqueada devuelve 429."""
        for _ in range(5):
            _login(client, "admin@test.com", "mal-password")

        r = _login(client, "admin@test.com", "adminpass123")
        assert r.status_code == 429

    def test_verify_password_llamado_con_email_inexistente(self, client):
        """
        Cuando el email no existe, verify_password se llama igualmente
        (contra _DUMMY_HASH) para evitar timing attacks.
        """
        import backend.app.routers.auth as auth_module

        with patch.object(
            auth_module, "verify_password", wraps=auth_module.verify_password
        ) as mock_vp:
            r = _login(client, "fantasma@test.com", "cualquierpassword1")
            assert r.status_code == 401
            mock_vp.assert_called_once()
            _, called_hash = mock_vp.call_args.args
            from backend.app.core.security import _DUMMY_HASH
            assert called_hash == _DUMMY_HASH

    def test_verify_password_llamado_con_email_existente(self, client, admin_user):
        """
        Cuando el email existe, verify_password se llama con el hash real del usuario.
        """
        import backend.app.routers.auth as auth_module

        with patch.object(
            auth_module, "verify_password", wraps=auth_module.verify_password
        ) as mock_vp:
            r = _login(client, "admin@test.com", "wrongpassword")
            assert r.status_code == 401
            mock_vp.assert_called_once()
            _, called_hash = mock_vp.call_args.args
            assert called_hash == admin_user.hashed_password

    def test_login_email_case_insensitive(self, client, admin_user):
        """Login con email en mayúsculas debe funcionar igual que en minúsculas."""
        r = _login(client, "ADMIN@TEST.COM", "adminpass123")
        assert r.status_code == 200
        assert r.json()["role"] == "admin"

    def test_login_email_mixed_case(self, client, admin_user):
        """Login con email en camelCase también debe funcionar."""
        r = _login(client, "Admin@Test.Com", "adminpass123")
        assert r.status_code == 200

    def test_login_password_mal_formada_422_sin_eco(self, client):
        """Login con contraseña inválida (>128 chars o tipo incorrecto) → 422 solo con loc/msg/type y sin eco."""
        long_pass = "L" * (PASSWORD_MAX_LENGTH + 1)
        r_long = _login(client, "admin@test.com", long_pass)
        assert r_long.status_code == 422
        assert long_pass not in r_long.text
        detail_long = r_long.json()["detail"]
        assert isinstance(detail_long, list) and len(detail_long) >= 1
        for err in detail_long:
            assert set(err.keys()) == {"loc", "msg", "type"}

        # Contraseña mal formada con email inválido no hace eco de la contraseña enviada
        secret_pass = "clave-secreta-malformada-422"
        r_bad_email = _login(client, "no-es-email", secret_pass)
        assert r_bad_email.status_code == 422
        assert secret_pass not in r_bad_email.text
        assert "no-es-email" not in r_bad_email.text
        for err in r_bad_email.json()["detail"]:
            assert set(err.keys()) == {"loc", "msg", "type"}


class TestMe:
    def test_me_sin_token(self, client):
        """GET /me sin token → 401 con header WWW-Authenticate: Bearer y detail 'No autenticado'."""
        r = client.get("/api/v1/auth/me")
        assert r.status_code == 401
        assert r.headers.get("www-authenticate") == "Bearer"
        assert r.json()["detail"] == "No autenticado"

    def test_peticion_sin_token_headers_www_authenticate(self, client):
        """Petición a endpoint protegido sin token devuelve 401 con header WWW-Authenticate: Bearer."""
        r = client.get("/api/v1/users")
        assert r.status_code == 401
        assert r.headers.get("www-authenticate") == "Bearer"
        assert r.json()["detail"] == "No autenticado"

    def test_esquema_no_bearer_rechazado(self, client):
        """Esquema de autorización distinto a Bearer devuelve 401 con WWW-Authenticate."""
        r = client.get(
            "/api/v1/auth/me",
            headers={"Authorization": "Basic dXNlcjpwYXNz"},
        )
        assert r.status_code == 401
        assert r.headers.get("www-authenticate") == "Bearer"
        assert r.json()["detail"] == "No autenticado"

    def test_me_con_token(self, client, admin_user):
        """GET /me con token válido → datos del usuario."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.get("/api/v1/auth/me", headers=headers)
        assert r.status_code == 200
        data = r.json()
        assert data["email"] == "admin@test.com"
        assert data["role"] == "admin"
        assert "hashed_password" not in data

    def test_me_token_invalido(self, client):
        """Token malformado → 401."""
        r = client.get(
            "/api/v1/auth/me",
            headers={"Authorization": "Bearer tokenroto"},
        )
        assert r.status_code == 401
        assert r.headers.get("www-authenticate") == "Bearer"

    def test_me_token_sub_no_numerico(self, client):
        """
        Token con sub no numérico (ej. 'abc') debe devolver 401, no 500.
        """
        import jwt as pyjwt
        from backend.app.core.config import settings

        bad_token = pyjwt.encode(
            {"sub": "no-es-un-numero", "exp": 9999999999},
            settings.JWT_SECRET,
            algorithm="HS256",
        )
        r = client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {bad_token}"},
        )
        assert r.status_code == 401
        assert r.headers.get("www-authenticate") == "Bearer"


# ---------------------------------------------------------------------------
# Tests: Gestión de Usuarios (POST / PATCH / GET)
# ---------------------------------------------------------------------------

class TestUsers:
    def test_user_model_confirms_email_is_unique(self):
        """Confirma que el atributo email tiene constraint unique en models.py."""
        email_col = User.__table__.columns["email"]
        assert email_col.unique is True

    def test_rrhh_no_puede_crear_usuario(self, client, rrhh_user):
        """Un usuario rrhh intenta crear otro usuario → 403."""
        headers = _auth_header(client, "rrhh@test.com", "rrhhpass123")
        r = client.post(
            "/api/v1/users",
            json={
                "email": "nuevo@test.com",
                "name": "Nuevo",
                "password": "password1234",
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 403

    def test_rrhh_no_puede_listar_usuarios(self, client, rrhh_user):
        """Un usuario rrhh intenta listar usuarios → 403."""
        headers = _auth_header(client, "rrhh@test.com", "rrhhpass123")
        r = client.get("/api/v1/users", headers=headers)
        assert r.status_code == 403

    def test_admin_crea_usuario(self, client, admin_user):
        """Admin crea un nuevo usuario → 201 sin contraseña en respuesta."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.post(
            "/api/v1/users",
            json={
                "email": "nuevo@test.com",
                "name": "Usuario Nuevo",
                "password": "securepass123",
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 201
        data = r.json()
        assert data["email"] == "nuevo@test.com"
        assert data["role"] == "rrhh"
        assert data["active"] is True
        assert "password" not in data
        assert "hashed_password" not in data

    def test_admin_crea_usuario_email_normalizado(self, client, admin_user):
        """El email se almacena en minúsculas aunque se envíe en mayúsculas."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.post(
            "/api/v1/users",
            json={
                "email": "NUEVO@TEST.COM",
                "name": "Nuevo Upper",
                "password": "securepass123",
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 201
        assert r.json()["email"] == "nuevo@test.com"

    def test_admin_crea_usuario_captura_integrity_error(self, client, admin_user):
        """Al ocurrir IntegrityError en db.commit(), captura y responde 409."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        with patch("backend.app.routers.users.Session.commit", side_effect=IntegrityError("stmt", "params", "orig")):
            r = client.post(
                "/api/v1/users",
                json={
                    "email": "simulado@test.com",
                    "name": "Simulado",
                    "password": "securepass123",
                    "role": "rrhh",
                },
                headers=headers,
            )
            assert r.status_code == 409
            assert "ya está registrado" in r.json()["detail"]

    def test_admin_desactiva_usuario(self, client, admin_user, rrhh_user):
        """Admin desactiva a otro usuario → 200 con active=False."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.patch(
            f"/api/v1/users/{rrhh_user.id}",
            json={"active": False},
            headers=headers,
        )
        assert r.status_code == 200
        assert r.json()["active"] is False

    def test_admin_no_puede_desactivarse_a_si_mismo(self, client, admin_user):
        """Un admin no puede desactivar su propia cuenta → 403."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.patch(
            f"/api/v1/users/{admin_user.id}",
            json={"active": False},
            headers=headers,
        )
        assert r.status_code == 403
        assert "propia cuenta" in r.json()["detail"].lower()

    def test_admin_no_puede_cambiar_su_propio_rol(self, client, admin_user):
        """Un admin no puede cambiar su propio rol → 403."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.patch(
            f"/api/v1/users/{admin_user.id}",
            json={"role": "rrhh"},
            headers=headers,
        )
        assert r.status_code == 403
        assert "propio rol" in r.json()["detail"].lower()

    def test_sistema_no_puede_quedar_sin_admins_desactivar(
        self, client, admin_user, second_admin_user
    ):
        """Si solo hay 1 admin activo, no se puede desactivar → 409."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        with patch("sqlalchemy.orm.query.Query.count", return_value=1):
            r = client.patch(
                f"/api/v1/users/{second_admin_user.id}",
                json={"active": False},
                headers=headers,
            )
            assert r.status_code == 409
            assert "sin administradores activos" in r.json()["detail"].lower()

    def test_sistema_no_puede_quedar_sin_admins_cambiar_rol(
        self, client, admin_user, second_admin_user
    ):
        """Si solo hay 1 admin activo, no se puede cambiar su rol → 409."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        with patch("sqlalchemy.orm.query.Query.count", return_value=1):
            r = client.patch(
                f"/api/v1/users/{second_admin_user.id}",
                json={"role": "rrhh"},
                headers=headers,
            )
            assert r.status_code == 409
            assert "sin administradores activos" in r.json()["detail"].lower()

    def test_desactivar_otro_admin_permitido_si_quedan_admins_activos(
        self, client, admin_user, second_admin_user
    ):
        """Desactivar a otro admin está permitido cuando hay más de uno activo."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.patch(
            f"/api/v1/users/{second_admin_user.id}",
            json={"active": False},
            headers=headers,
        )
        assert r.status_code == 200
        assert r.json()["active"] is False

    def test_nombre_con_espacios_se_guarda_recortado(self, client, admin_user):
        """El nombre '  Ana  ' se almacena y devuelve como 'Ana'."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.post(
            "/api/v1/users",
            json={
                "email": "ana@test.com",
                "name": "  Ana  ",
                "password": "password1234",
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 201
        assert r.json()["name"] == "Ana"

    def test_contrasena_con_espacios_en_bordes_login(self, client, admin_user):
        """
        Crear usuario con contraseña '  clave larga 123  ' y comprobar
        que puede iniciar sesión con exactamente esa misma contraseña.
        """
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        password_con_espacios = "  clave larga 123  "

        r = client.post(
            "/api/v1/users",
            json={
                "email": "espacios_pass@test.com",
                "name": "Usuario Espacios",
                "password": password_con_espacios,
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 201

        # Login con la contraseña exacta con espacios en los bordes
        login_resp = _login(client, "espacios_pass@test.com", password_con_espacios)
        assert login_resp.status_code == 200
        assert "access_token" in login_resp.json()

        # Login sin los espacios debe fallar porque los espacios forman parte de la clave
        login_fail = _login(client, "espacios_pass@test.com", "clave larga 123")
        assert login_fail.status_code == 401

    def test_nombre_solo_espacios_rechazado_post(self, client, admin_user):
        """Nombre de solo espacios en POST /users es rechazado con 422."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.post(
            "/api/v1/users",
            json={
                "email": "espacios@test.com",
                "name": "     ",
                "password": "securepass123",
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 422

    def test_nombre_solo_espacios_rechazado_patch(self, client, admin_user, rrhh_user):
        """Nombre de solo espacios en PATCH /users/{id} es rechazado con 422."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.patch(
            f"/api/v1/users/{rrhh_user.id}",
            json={"name": "     "},
            headers=headers,
        )
        assert r.status_code == 422

    def test_patch_rechaza_null_en_name_role_active(self, client, admin_user, rrhh_user):
        """Valores null en name, role, active o password se rechazan con 422."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")

        for payload in [{"name": None}, {"role": None}, {"active": None}, {"password": None}]:
            r = client.patch(
                f"/api/v1/users/{rrhh_user.id}",
                json=payload,
                headers=headers,
            )
            assert r.status_code == 422, f"Falló para payload: {payload}"

    def test_patch_resetea_bloqueo_y_fallos_al_poner_active_true(
        self, client, admin_user, rrhh_user, db_session
    ):
        """Poner active=true resetea failed_login_attempts y locked_until."""
        rrhh_user.failed_login_attempts = 4
        rrhh_user.locked_until = datetime.now(timezone.utc) + timedelta(minutes=15)
        rrhh_user.active = False
        db_session.commit()

        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.patch(
            f"/api/v1/users/{rrhh_user.id}",
            json={"active": True},
            headers=headers,
        )
        assert r.status_code == 200

        db_session.refresh(rrhh_user)
        assert rrhh_user.failed_login_attempts == 0
        assert rrhh_user.locked_until is None

    def test_patch_resetea_bloqueo_y_fallos_al_cambiar_password(
        self, client, admin_user, rrhh_user, db_session
    ):
        """Cambiar contraseña resetea failed_login_attempts y locked_until."""
        rrhh_user.failed_login_attempts = 5
        rrhh_user.locked_until = datetime.now(timezone.utc) + timedelta(minutes=15)
        db_session.commit()

        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.patch(
            f"/api/v1/users/{rrhh_user.id}",
            json={"password": "nuevapassword123"},
            headers=headers,
        )
        assert r.status_code == 200

        db_session.refresh(rrhh_user)
        assert rrhh_user.failed_login_attempts == 0
        assert rrhh_user.locked_until is None

    def test_contrasena_corta_rechazada(self, client, admin_user):
        """Contraseña de menos de 10 caracteres → 422 sin eco del valor enviado."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        short_pass = "corta99"
        r = client.post(
            "/api/v1/users",
            json={
                "email": "corta@test.com",
                "name": "Corta",
                "password": short_pass,
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 422
        assert short_pass not in r.text
        detail = r.json()["detail"]
        assert isinstance(detail, list) and len(detail) >= 1
        for err in detail:
            assert set(err.keys()) == {"loc", "msg", "type"}

    def test_contrasena_larga_rechazada(self, client, admin_user):
        """Contraseña de más de 128 caracteres → 422 sin eco del valor enviado."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        long_pass = "a" * (PASSWORD_MAX_LENGTH + 1)
        r = client.post(
            "/api/v1/users",
            json={
                "email": "larga@test.com",
                "name": "Larga",
                "password": long_pass,
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 422
        assert long_pass not in r.text
        for err in r.json()["detail"]:
            assert set(err.keys()) == {"loc", "msg", "type"}

    def test_email_duplicado_rechazado(self, client, admin_user):
        """Intentar crear un usuario con email ya registrado → 409."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        payload = {
            "email": "nuevo@test.com",
            "name": "Primero",
            "password": "password1234",
            "role": "rrhh",
        }
        r1 = client.post("/api/v1/users", json=payload, headers=headers)
        assert r1.status_code == 201
        r2 = client.post("/api/v1/users", json=payload, headers=headers)
        assert r2.status_code == 409

    def test_patch_usuario_no_existe(self, client, admin_user):
        """PATCH a usuario inexistente → 404."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        r = client.patch("/api/v1/users/9999", json={"name": "X"}, headers=headers)
        assert r.status_code == 404

    def test_sin_token_no_accede_a_usuarios(self, client):
        """Sin token no se puede acceder a /users."""
        r = client.get("/api/v1/users")
        assert r.status_code == 401


# ---------------------------------------------------------------------------
# Tests: Auditoría y Logging de Seguridad
# ---------------------------------------------------------------------------

class TestAuditLogging:
    def test_logging_alta_usuario(self, client, admin_user, caplog):
        """Verifica que se registre el alta sin contraseñas ni correos completos."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        caplog.set_level(logging.INFO)

        password_secreta = "mi-password-super-secreta-123"
        email_creado = "empleado_nuevo_audit@empresa.com"
        r = client.post(
            "/api/v1/users",
            json={
                "email": email_creado,
                "name": "Audit Test",
                "password": password_secreta,
                "role": "rrhh",
            },
            headers=headers,
        )
        assert r.status_code == 201
        new_id = r.json()["id"]

        # Comprobar registros
        log_text = caplog.text
        assert f"Alta de usuario realizada: user_id={new_id}, role=rrhh" in log_text
        # Asegurar ausencia de secretos y datos personales completos
        assert password_secreta not in log_text
        assert email_creado not in log_text

    def test_logging_cambio_rol_y_estado(self, client, admin_user, rrhh_user, caplog):
        """Verifica que se registren cambios de rol y estado sin exponer datos sensibles."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        caplog.set_level(logging.INFO)

        r = client.patch(
            f"/api/v1/users/{rrhh_user.id}",
            json={"active": False, "role": "admin"},
            headers=headers,
        )
        assert r.status_code == 200

        log_text = caplog.text
        assert f"Cambio de rol: user_id={rrhh_user.id}" in log_text
        assert f"Cambio de estado: user_id={rrhh_user.id}" in log_text

    def test_logging_bloqueo_cuenta(self, client, rrhh_user, caplog):
        """Verifica que se registre el bloqueo de cuenta tras 5 fallos sin exponer contraseñas."""
        caplog.set_level(logging.WARNING)
        bad_pass = "password_erronea_123"

        for _ in range(5):
            _login(client, rrhh_user.email, bad_pass)

        log_text = caplog.text
        assert f"Cuenta bloqueada temporalmente: user_id={rrhh_user.id} tras 5 intentos fallidos" in log_text
        assert bad_pass not in log_text
        assert rrhh_user.email not in log_text


class TestHealth:
    def test_health(self, client):
        """GET /health sin auth → 200 {"status": "ok"}."""
        r = client.get("/health")
        assert r.status_code == 200
        assert r.json() == {"status": "ok"}


# ---------------------------------------------------------------------------
# Tests: Cambio de contraseña propia (PATCH /api/v1/auth/me/password)
# ---------------------------------------------------------------------------

class TestChangePassword:
    def _patch_password(
        self,
        client: TestClient,
        current_password: str,
        new_password: str,
        headers: dict | None = None,
    ):
        return client.patch(
            "/api/v1/auth/me/password",
            json={
                "current_password": current_password,
                "new_password": new_password,
            },
            headers=headers or {},
        )

    def test_cambio_correcto_y_login(self, client, admin_user, db_session, caplog):
        """Cambio correcto devuelve 204 sin cuerpo; login funciona con la nueva y falla con la vieja."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        admin_user.failed_login_attempts = 3
        db_session.commit()

        old_pass = "adminpass123"
        new_pass = "nueva_clave_segura_ñ1"

        with caplog.at_level(logging.DEBUG, logger="backend.auth"):
            r = self._patch_password(client, old_pass, new_pass, headers=headers)

        assert r.status_code == 204
        assert r.content == b""
        assert old_pass not in r.text
        assert new_pass not in r.text
        assert old_pass not in caplog.text
        assert new_pass not in caplog.text
        assert caplog.records == []

        db_session.refresh(admin_user)
        assert admin_user.failed_login_attempts == 0
        assert admin_user.locked_until is None

        # Login con la nueva contraseña funciona y con la vieja falla
        assert _login(client, "admin@test.com", new_pass).status_code == 200
        assert _login(client, "admin@test.com", old_pass).status_code == 401

    def test_nueva_contrasena_no_se_recorta(self, client, admin_user):
        """Los espacios al inicio o final de new_password se conservan sin strip."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        new_pass = "  clave con espacios 1  "

        r = self._patch_password(client, "adminpass123", new_pass, headers=headers)
        assert r.status_code == 204

        assert _login(client, "admin@test.com", new_pass).status_code == 200
        assert _login(client, "admin@test.com", new_pass.strip()).status_code == 401

    def test_contrasena_actual_incorrecta_400_e_incrementa_contador(
        self, client, admin_user, db_session, caplog
    ):
        """Contraseña actual incorrecta devuelve 400 (no 401) e incrementa failed_login_attempts."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        wrong_pass = "equivocada-secreta-99"
        new_pass = "nueva-clave-valida-99"

        with caplog.at_level(logging.DEBUG, logger="backend.auth"):
            r = self._patch_password(client, wrong_pass, new_pass, headers=headers)

        assert r.status_code == 400
        assert r.json() == {"detail": "La contraseña actual no es correcta"}
        assert wrong_pass not in r.text
        assert new_pass not in r.text
        assert caplog.records == []

        db_session.refresh(admin_user)
        assert admin_user.failed_login_attempts == 1
        assert admin_user.locked_until is None

    def test_cinco_fallos_seguidos_bloquean_y_devuelven_429(
        self, client, admin_user, db_session, caplog
    ):
        """5 fallos seguidos bloquean la cuenta (compartido con login) y responden 429."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        wrong_pass = "mala-clave-secreta-1"
        new_pass = "nueva-clave-valida-1"

        with caplog.at_level(logging.WARNING, logger="backend.auth"):
            for _ in range(5):
                r = self._patch_password(client, wrong_pass, new_pass, headers=headers)
                assert r.status_code == 400
                assert wrong_pass not in r.text
                assert new_pass not in r.text

            db_session.refresh(admin_user)
            assert admin_user.locked_until is not None
            assert admin_user.failed_login_attempts == 0

            # Incluso con la contraseña actual correcta, responde 429 mientras esté bloqueada
            r_locked = self._patch_password(client, "adminpass123", new_pass, headers=headers)
            assert r_locked.status_code == 429
            assert "bloqueada" in r_locked.json()["detail"].lower()
            assert "adminpass123" not in r_locked.text
            assert new_pass not in r_locked.text

            assert (
                f"Cuenta bloqueada temporalmente: user_id={admin_user.id} tras 5 intentos fallidos"
                in caplog.text
            )
            assert wrong_pass not in caplog.text
            assert new_pass not in caplog.text
            assert "adminpass123" not in caplog.text
            assert admin_user.email not in caplog.text

        # El login también refleja el mismo bloqueo
        r_login = _login(client, "admin@test.com", "adminpass123")
        assert r_login.status_code == 429

    def test_contador_compartido_entre_login_y_cambio_contrasena(
        self, client, admin_user, db_session
    ):
        """Fallos previos en login se suman a los fallos en PATCH /me/password."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")

        # 3 fallos en login + 2 fallos en cambio de contraseña = 5 → bloqueo
        for _ in range(3):
            assert _login(client, "admin@test.com", "mal-login-pass").status_code == 401
        for _ in range(2):
            r = self._patch_password(client, "mal-patch-pass", "nueva-clave-1234", headers=headers)
            assert r.status_code == 400

        db_session.refresh(admin_user)
        assert admin_user.locked_until is not None

        r_blocked = self._patch_password(client, "adminpass123", "nueva-clave-1234", headers=headers)
        assert r_blocked.status_code == 429

    def test_nueva_igual_a_la_actual_400(self, client, admin_user, db_session):
        """Si new_password coincide con la actual → 400 sin eco y sin contar como fallo."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        same_pass = "adminpass123"

        r = self._patch_password(client, same_pass, same_pass, headers=headers)
        assert r.status_code == 400
        assert r.json() == {"detail": "La nueva contraseña debe ser distinta de la actual"}
        assert same_pass not in r.text

        db_session.refresh(admin_user)
        assert admin_user.failed_login_attempts == 0

    def test_nueva_corta_o_larga_422_sin_eco(self, client, admin_user):
        """new_password < 10 o > 128 chars → 422 sin eco de ninguna contraseña enviada."""
        headers = _auth_header(client, "admin@test.com", "adminpass123")
        short_pass = "corta1234"
        long_pass = "Z" * (PASSWORD_MAX_LENGTH + 1)

        r_short = self._patch_password(client, "adminpass123", short_pass, headers=headers)
        assert r_short.status_code == 422
        assert short_pass not in r_short.text
        assert "adminpass123" not in r_short.text
        for err in r_short.json()["detail"]:
            assert set(err.keys()) == {"loc", "msg", "type"}

        r_long = self._patch_password(client, "adminpass123", long_pass, headers=headers)
        assert r_long.status_code == 422
        assert long_pass not in r_long.text
        assert "adminpass123" not in r_long.text
        for err in r_long.json()["detail"]:
            assert set(err.keys()) == {"loc", "msg", "type"}

        # Campo faltante tampoco hace eco de current_password
        r_missing = client.patch(
            "/api/v1/auth/me/password",
            json={"current_password": "adminpass123"},
            headers=headers,
        )
        assert r_missing.status_code == 422
        assert "adminpass123" not in r_missing.text
        for err in r_missing.json()["detail"]:
            assert set(err.keys()) == {"loc", "msg", "type"}

    def test_sin_token_401(self, client):
        """Sin token → 401 con WWW-Authenticate: Bearer."""
        r = self._patch_password(client, "adminpass123", "nueva-clave-1234")
        assert r.status_code == 401
        assert r.headers.get("www-authenticate") == "Bearer"
        assert "adminpass123" not in r.text
        assert "nueva-clave-1234" not in r.text

    def test_usuario_inactivo_no_puede_cambiar_contrasena(self, client, rrhh_user, db_session):
        """Un usuario desactivado tras emitir el token no puede cambiar su contraseña (401)."""
        headers = _auth_header(client, "rrhh@test.com", "rrhhpass123")
        original_hash = rrhh_user.hashed_password

        rrhh_user.active = False
        db_session.commit()

        r = self._patch_password(client, "rrhhpass123", "nueva-clave-rrhh1", headers=headers)
        assert r.status_code == 401
        assert "rrhhpass123" not in r.text
        assert "nueva-clave-rrhh1" not in r.text

        db_session.refresh(rrhh_user)
        assert rrhh_user.hashed_password == original_hash

    def test_rrhh_cambia_su_contrasena_sin_afectar_otros_usuarios(
        self, client, admin_user, rrhh_user, db_session
    ):
        """Un usuario rrhh puede cambiar su propia contraseña y no altera la de otros usuarios."""
        admin_hash_before = admin_user.hashed_password
        headers = _auth_header(client, "rrhh@test.com", "rrhhpass123")
        new_rrhh_pass = "rrhh_nueva_clave_99"

        r = self._patch_password(client, "rrhhpass123", new_rrhh_pass, headers=headers)
        assert r.status_code == 204
        assert r.content == b""

        # rrhh inicia sesión con la nueva y falla con la vieja
        assert _login(client, "rrhh@test.com", new_rrhh_pass).status_code == 200
        assert _login(client, "rrhh@test.com", "rrhhpass123").status_code == 401

        # admin no se vio afectado
        db_session.refresh(admin_user)
        assert admin_user.hashed_password == admin_hash_before
        assert _login(client, "admin@test.com", "adminpass123").status_code == 200
