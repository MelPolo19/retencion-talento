"""
Pruebas de respaldo y restauración en local (HU28).
Cubre flujo feliz (backup -> verify -> pérdida simulada -> restore)
y casos de error/seguridad (ruta dentro del repo, corrupción SHA-256,
sobrescritura sin --force y sanitización de credenciales).
"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.db import Base
from backend.app.models import Dataset, Employee, Prediction, Recommendation, User
from scripts.backup_db import (
    backup_sqlite,
    ensure_outside_repo,
    list_backups,
    main as backup_cli_main,
    parse_sqlite_path,
    restore_sqlite,
    sanitize_db_url,
    to_libpq_url,
    verify_backup,
)


def _seed_sqlite_db(db_path: Path) -> None:
    """Crea una base SQLite con el esquema real y registros de prueba."""
    engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    with Session() as db:
        user = User(
            email="admin.respaldo@empresa.com",
            name="Admin Respaldo",
            hashed_password="$argon2id$v=19$m=65536,t=3,p=4$fakehash",
            role="admin",
            active=True,
        )
        db.add(user)
        db.flush()

        ds = Dataset(filename="muestra.csv", rows=1, uploaded_by=user.id)
        db.add(ds)
        db.flush()

        emp = Employee(
            dataset_id=ds.id,
            employee_id=1001,
            job_role="Sales Executive",
            department="Sales",
            data={"EmployeeNumber": 1001, "OverTime": "Yes"},
        )
        db.add(emp)
        db.flush()

        pred = Prediction(
            employee_pk=emp.id,
            dataset_id=ds.id,
            probability=0.52,
            at_risk=True,
            threshold=0.19,
            model_version="1",
        )
        db.add(pred)

        rec = Recommendation(
            employee_pk=emp.id,
            dataset_id=ds.id,
            created_by=user.id,
            plan={"resumen": "Plan de prueba", "nivel_riesgo": "alto", "acciones": [], "advertencias": []},
            raw_response="{}",
            input_snapshot={},
            prompt_version="plan_retencion_v1",
            llm_model="gemini-3.1-flash-lite",
            status="pendiente",
            comment=None,
        )
        db.add(rec)
        db.commit()
    engine.dispose()


def test_sqlite_backup_verify_and_restore_roundtrip(tmp_path: Path) -> None:
    """Caso feliz completo: respaldar, verificar, simular pérdida y restaurar."""
    db_path = tmp_path / "local_app.db"
    backup_dir = tmp_path / "external_backups"
    _seed_sqlite_db(db_path)

    # 1. Crear respaldo
    result = backup_sqlite(db_path, backup_dir)
    assert result.engine == "sqlite"
    assert result.backup_path.is_file()
    assert result.checksum_path.is_file()
    assert result.metadata_path.is_file()
    assert result.table_counts["users"] == 1
    assert result.table_counts["datasets"] == 1
    assert result.table_counts["employees"] == 1
    assert result.table_counts["predictions"] == 1
    assert result.table_counts["recommendations"] == 1

    # Metadatos sin datos personales ni contraseñas
    meta_text = result.metadata_path.read_text(encoding="utf-8")
    assert "admin.respaldo@empresa.com" not in meta_text
    assert "argon2" not in meta_text
    meta = json.loads(meta_text)
    assert meta["sha256"] == result.sha256

    # 2. Verificar integridad y listado
    ok, msg = verify_backup(result.backup_path)
    assert ok is True
    assert "íntegro" in msg.lower()
    listed = list_backups(backup_dir)
    assert len(listed) == 1
    assert listed[0]["name"] == result.backup_path.name
    assert listed[0]["has_checksum"] is True

    # 3. Simular pérdida de datos en la base original
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("DELETE FROM recommendations")
        conn.execute("DELETE FROM predictions")
        conn.execute("DELETE FROM employees")
        conn.commit()
        remaining = conn.execute("SELECT COUNT(*) FROM employees").fetchone()[0]
        assert remaining == 0
    finally:
        conn.close()

    # 4. Restaurar con force=True y verificar recuperación + copia preventiva
    safety_copy, restored_counts = restore_sqlite(result.backup_path, db_path, force=True)
    assert safety_copy is not None
    assert safety_copy.is_file()
    assert restored_counts["employees"] == 1
    assert restored_counts["predictions"] == 1
    assert restored_counts["recommendations"] == 1

    conn = sqlite3.connect(str(db_path))
    try:
        emp_num = conn.execute("SELECT employee_id FROM employees").fetchone()[0]
        assert emp_num == 1001
    finally:
        conn.close()


def test_backup_refuses_directory_inside_repo(tmp_path: Path) -> None:
    """Seguridad HU28: rechaza guardar respaldos dentro del repositorio Git."""
    fake_repo = tmp_path / "repo"
    fake_repo.mkdir()
    inside_dir = fake_repo / "backups"

    with pytest.raises(ValueError, match="fuera del repositorio"):
        ensure_outside_repo(inside_dir, repo_root=fake_repo)


def test_restore_rejects_corrupted_backup(tmp_path: Path) -> None:
    """Si el archivo respaldado se altera, verify_backup y restore_sqlite fallan."""
    db_path = tmp_path / "app.db"
    backup_dir = tmp_path / "backups"
    _seed_sqlite_db(db_path)

    result = backup_sqlite(db_path, backup_dir)
    # Corromper un byte del archivo respaldado
    raw = bytearray(result.backup_path.read_bytes())
    raw[-1] = (raw[-1] + 1) % 256
    result.backup_path.write_bytes(bytes(raw))

    ok, msg = verify_backup(result.backup_path)
    assert ok is False
    assert "SHA-256" in msg

    with pytest.raises(ValueError, match="Restauración cancelada"):
        restore_sqlite(result.backup_path, db_path, force=True)


def test_restore_requires_force_when_target_exists(tmp_path: Path) -> None:
    """Protección contra sobrescritura accidental sin --force."""
    db_path = tmp_path / "app.db"
    backup_dir = tmp_path / "backups"
    _seed_sqlite_db(db_path)

    result = backup_sqlite(db_path, backup_dir)
    with pytest.raises(FileExistsError, match="--force"):
        restore_sqlite(result.backup_path, db_path, force=False)


def test_cli_end_to_end_sqlite(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """Prueba la interfaz CLI completa: backup -> list -> verify -> restore."""
    db_path = tmp_path / "cli_app.db"
    backup_dir = tmp_path / "cli_backups"
    _seed_sqlite_db(db_path)
    db_url = f"sqlite:///{db_path.as_posix()}"

    assert backup_cli_main(["backup", "--database-url", db_url, "--output-dir", str(backup_dir)]) == 0
    out_backup = capsys.readouterr().out
    assert "[OK] Respaldo creado" in out_backup

    assert backup_cli_main(["list", "--output-dir", str(backup_dir)]) == 0
    out_list = capsys.readouterr().out
    assert "backup_retencion_" in out_list

    backup_file = next(backup_dir.glob("backup_retencion_*.db"))
    assert backup_cli_main(["verify", str(backup_file)]) == 0
    assert "[OK]" in capsys.readouterr().out

    # Sin --force devuelve código de error 1
    assert backup_cli_main(["restore", str(backup_file), "--database-url", db_url]) == 1
    assert "--force" in capsys.readouterr().err

    # Con --force restaura exitosamente
    assert backup_cli_main(["restore", str(backup_file), "--database-url", db_url, "--force"]) == 0
    assert "[OK] Base de datos SQLite restaurada" in capsys.readouterr().out


def test_url_helpers_mask_credentials_and_convert_libpq() -> None:
    """Verifica ocultamiento de contraseña y conversión de URL SQLAlchemy a libpq."""
    raw = "postgresql+psycopg://usuario:secreto123@ep-demo.neon.tech:5432/neondb?sslmode=require"
    masked = sanitize_db_url(raw)
    assert "secreto123" not in masked
    assert "usuario:***@ep-demo.neon.tech:5432" in masked

    libpq = to_libpq_url(raw)
    assert libpq.startswith("postgresql://")
    assert "+psycopg" not in libpq

    with pytest.raises(ValueError, match="memoria"):
        parse_sqlite_path("sqlite:///:memory:")
