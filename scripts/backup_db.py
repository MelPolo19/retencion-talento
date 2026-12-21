"""
Utilidad CLI para respaldar, verificar y restaurar la base de datos (HU28).

Reglas de seguridad (PROYECTO.md §10 y AGENTS.md):
- Los respaldos se almacenan FUERA del repositorio de código (por defecto en
  ~/retencion-talento-backups, configurable con --output-dir o BACKUP_DIR).
- Jamás se registran contraseñas, secretos ni datos personales de empleados
  en consola o en archivos de metadatos.
- Soporta SQLite (entorno local) y PostgreSQL (Neon / servidor local mediante
  pg_dump y pg_restore).

Uso:
    python scripts/backup_db.py backup
    python scripts/backup_db.py list
    python scripts/backup_db.py verify <archivo_respaldo>
    python scripts/backup_db.py restore <archivo_respaldo> --force
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BACKUP_DIR = Path.home() / "retencion-talento-backups"


@dataclass(frozen=True)
class BackupResult:
    engine: str
    backup_path: Path
    checksum_path: Path
    metadata_path: Path
    sha256: str
    size_bytes: int
    table_counts: dict[str, int]


def _load_database_url(explicit_url: str | None = None) -> str:
    """Resuelve DATABASE_URL desde argumento, entorno o archivo .env sin exponer secretos."""
    if explicit_url and explicit_url.strip():
        return explicit_url.strip()

    env_val = os.environ.get("DATABASE_URL")
    if env_val and env_val.strip():
        return env_val.strip()

    env_file = REPO_ROOT / ".env"
    if env_file.is_file():
        for raw_line in env_file.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            if key.strip() == "DATABASE_URL":
                cleaned = value.strip().strip('"').strip("'")
                if cleaned:
                    return cleaned

    return "sqlite:///./app.db"


def sanitize_db_url(url: str) -> str:
    """Oculta cualquier contraseña en la URL de base de datos antes de mostrarla."""
    trimmed = url.strip()
    if trimmed.startswith("sqlite"):
        return trimmed
    parts = urlsplit(trimmed)
    if parts.password is None:
        return trimmed
    host = parts.hostname or ""
    if parts.port is not None:
        host = f"{host}:{parts.port}"
    user = parts.username or ""
    netloc = f"{user}:***@{host}" if user else host
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))


def to_libpq_url(url: str) -> str:
    """Convierte una URL SQLAlchemy de PostgreSQL al formato aceptado por pg_dump/pg_restore."""
    trimmed = url.strip()
    if trimmed.startswith("postgresql+psycopg://"):
        return "postgresql://" + trimmed[len("postgresql+psycopg://") :]
    if trimmed.startswith("postgresql+psycopg2://"):
        return "postgresql://" + trimmed[len("postgresql+psycopg2://") :]
    if trimmed.startswith("postgres://"):
        return "postgresql://" + trimmed[len("postgres://") :]
    return trimmed


def parse_sqlite_path(url: str, base_dir: Path | None = None) -> Path:
    """Extrae la ruta de archivo local de una URL SQLite (sqlite:///...)."""
    trimmed = url.strip()
    if not trimmed.startswith("sqlite:///"):
        raise ValueError(
            "URL SQLite no soportada para respaldo en disco (use formato sqlite:///ruta/al/archivo.db)."
        )
    raw_path = trimmed[len("sqlite:///") :]
    if raw_path in ("", ":memory:"):
        raise ValueError("No es posible respaldar una base de datos SQLite en memoria.")
    path = Path(raw_path)
    if not path.is_absolute():
        root = base_dir if base_dir is not None else REPO_ROOT
        path = (root / path).resolve()
    return path


def ensure_outside_repo(target_dir: Path, repo_root: Path | None = None) -> Path:
    """Garantiza que los respaldos se almacenen fuera del repositorio Git (HU28)."""
    root = (repo_root if repo_root is not None else REPO_ROOT).resolve()
    resolved = target_dir.expanduser().resolve()
    try:
        resolved.relative_to(root)
    except ValueError:
        return resolved
    raise ValueError(
        "Por seguridad (HU28), el directorio de respaldos debe ubicarse fuera del repositorio de código. "
        f"Ruta rechazada: {resolved}"
    )


def compute_sha256(file_path: Path) -> str:
    """Calcula el hash SHA-256 de un archivo por bloques."""
    digest = hashlib.sha256()
    with file_path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(64 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _sqlite_table_counts(db_path: Path) -> dict[str, int]:
    """Obtiene únicamente el conteo de filas por tabla (sin datos personales)."""
    counts: dict[str, int] = {}
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        cur = conn.execute(
            "SELECT name FROM sqlite_master "
            "WHERE type='table' AND name NOT LIKE 'sqlite_%' "
            "ORDER BY name"
        )
        tables = [row[0] for row in cur.fetchall()]
        for table in tables:
            quoted = '"' + table.replace('"', '""') + '"'
            row = conn.execute(f"SELECT COUNT(*) FROM {quoted}").fetchone()
            counts[table] = int(row[0]) if row else 0
    finally:
        conn.close()
    return counts


def _sqlite_integrity_ok(db_path: Path) -> bool:
    """Ejecuta PRAGMA integrity_check sobre un archivo SQLite."""
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        row = conn.execute("PRAGMA integrity_check;").fetchone()
        return bool(row and str(row[0]).lower() == "ok")
    finally:
        conn.close()


def _write_sidecar_files(
    backup_path: Path,
    engine: str,
    table_counts: dict[str, int],
    timestamp_utc: datetime,
) -> tuple[Path, Path, str, int]:
    sha256 = compute_sha256(backup_path)
    size_bytes = backup_path.stat().st_size

    checksum_path = backup_path.with_suffix(backup_path.suffix + ".sha256")
    checksum_path.write_text(f"{sha256}  {backup_path.name}\n", encoding="utf-8")

    metadata_path = backup_path.with_suffix(backup_path.suffix + ".meta.json")
    metadata: dict[str, Any] = {
        "engine": engine,
        "backup_file": backup_path.name,
        "created_at_utc": timestamp_utc.isoformat().replace("+00:00", "Z"),
        "sha256": sha256,
        "size_bytes": size_bytes,
        "table_counts": table_counts,
    }
    metadata_path.write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return checksum_path, metadata_path, sha256, size_bytes


def backup_sqlite(
    source_db: Path,
    output_dir: Path,
    *,
    repo_root: Path | None = None,
) -> BackupResult:
    """Crea un respaldo consistente en caliente de una base de datos SQLite."""
    safe_dir = ensure_outside_repo(output_dir, repo_root=repo_root)
    source = source_db.expanduser().resolve()
    if not source.is_file():
        raise FileNotFoundError(f"No se encontró la base de datos SQLite: {source}")

    safe_dir.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    stamp = now.strftime("%Y%m%d_%H%M%S")
    backup_path = safe_dir / f"backup_retencion_{stamp}.db"
    counter = 1
    while backup_path.exists():
        backup_path = safe_dir / f"backup_retencion_{stamp}_{counter}.db"
        counter += 1

    src_conn = sqlite3.connect(f"file:{source}?mode=ro", uri=True)
    dst_conn = sqlite3.connect(str(backup_path))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    if not _sqlite_integrity_ok(backup_path):
        backup_path.unlink(missing_ok=True)
        raise RuntimeError("El archivo de respaldo generado no superó PRAGMA integrity_check.")

    table_counts = _sqlite_table_counts(backup_path)
    checksum_path, metadata_path, sha256, size_bytes = _write_sidecar_files(
        backup_path, "sqlite", table_counts, now
    )
    return BackupResult(
        engine="sqlite",
        backup_path=backup_path,
        checksum_path=checksum_path,
        metadata_path=metadata_path,
        sha256=sha256,
        size_bytes=size_bytes,
        table_counts=table_counts,
    )


def backup_postgres(
    database_url: str,
    output_dir: Path,
    *,
    plain_sql: bool = False,
    repo_root: Path | None = None,
) -> BackupResult:
    """Crea un respaldo de PostgreSQL usando pg_dump."""
    safe_dir = ensure_outside_repo(output_dir, repo_root=repo_root)
    pg_dump = shutil.which("pg_dump")
    if not pg_dump:
        raise RuntimeError(
            "No se encontró 'pg_dump' en el PATH. Instala las herramientas cliente de PostgreSQL "
            "para respaldar bases de datos PostgreSQL/Neon."
        )

    safe_dir.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    stamp = now.strftime("%Y%m%d_%H%M%S")
    ext = ".sql" if plain_sql else ".dump"
    backup_path = safe_dir / f"backup_retencion_{stamp}{ext}"

    libpq_url = to_libpq_url(database_url)
    fmt = "p" if plain_sql else "c"
    cmd = [
        pg_dump,
        f"--format={fmt}",
        "--no-owner",
        "--no-privileges",
        f"--file={backup_path}",
        libpq_url,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        backup_path.unlink(missing_ok=True)
        raise RuntimeError(
            f"pg_dump falló con código {proc.returncode}. Verifica la conectividad y permisos de la base de datos."
        )

    checksum_path, metadata_path, sha256, size_bytes = _write_sidecar_files(
        backup_path, "postgresql", {}, now
    )
    return BackupResult(
        engine="postgresql",
        backup_path=backup_path,
        checksum_path=checksum_path,
        metadata_path=metadata_path,
        sha256=sha256,
        size_bytes=size_bytes,
        table_counts={},
    )


def verify_backup(backup_path: Path) -> tuple[bool, str]:
    """Verifica el checksum SHA-256 (si existe .sha256) y la integridad interna de SQLite."""
    target = backup_path.expanduser().resolve()
    if not target.is_file():
        return False, f"El archivo de respaldo no existe: {target}"

    checksum_path = target.with_suffix(target.suffix + ".sha256")
    actual_hash = compute_sha256(target)

    if checksum_path.is_file():
        content = checksum_path.read_text(encoding="utf-8").strip()
        expected_hash = content.split()[0] if content else ""
        if not expected_hash or expected_hash.lower() != actual_hash.lower():
            return False, "El hash SHA-256 no coincide: el respaldo podría estar dañado o alterado."

    if target.suffix.lower() == ".db":
        try:
            if not _sqlite_integrity_ok(target):
                return False, "PRAGMA integrity_check falló sobre el archivo SQLite."
        except sqlite3.DatabaseError:
            return False, "El archivo no es una base de datos SQLite válida."

    return True, f"Respaldo íntegro (SHA-256: {actual_hash[:16]}...)."


def restore_sqlite(
    backup_path: Path,
    target_db: Path,
    *,
    force: bool = False,
) -> tuple[Path | None, dict[str, int]]:
    """
    Restaura un respaldo SQLite sobre target_db.
    - Verifica integridad antes de tocar el destino.
    - Si target_db ya existe, exige force=True y crea una copia preventiva
      (*.pre_restore_<timestamp>.db) junto al respaldo para poder revertir.
    """
    source = backup_path.expanduser().resolve()
    ok, message = verify_backup(source)
    if not ok:
        raise ValueError(f"Restauración cancelada: {message}")

    dest = target_db.expanduser().resolve()
    safety_copy: Path | None = None

    if dest.exists():
        if not force:
            raise FileExistsError(
                f"La base de datos destino ya existe ({dest}). "
                "Vuelve a ejecutar con --force para autorizar la sobrescritura."
            )
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        safety_copy = source.parent / f"pre_restore_{dest.stem}_{stamp}.db"
        existing_conn = sqlite3.connect(f"file:{dest}?mode=ro", uri=True)
        safety_conn = sqlite3.connect(str(safety_copy))
        try:
            existing_conn.backup(safety_conn)
        finally:
            safety_conn.close()
            existing_conn.close()

    dest.parent.mkdir(parents=True, exist_ok=True)
    src_conn = sqlite3.connect(f"file:{source}?mode=ro", uri=True)
    dst_conn = sqlite3.connect(str(dest))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    if not _sqlite_integrity_ok(dest):
        raise RuntimeError("La base de datos restaurada no superó PRAGMA integrity_check.")

    return safety_copy, _sqlite_table_counts(dest)


def restore_postgres(
    backup_path: Path,
    database_url: str,
    *,
    force: bool = False,
) -> None:
    """Restaura un respaldo PostgreSQL (.dump con pg_restore o .sql con psql)."""
    source = backup_path.expanduser().resolve()
    ok, message = verify_backup(source)
    if not ok:
        raise ValueError(f"Restauración cancelada: {message}")

    if not force:
        raise FileExistsError(
            "La restauración sobre PostgreSQL reemplaza objetos existentes. "
            "Ejecuta con --force para confirmar."
        )

    libpq_url = to_libpq_url(database_url)
    if source.suffix.lower() == ".sql":
        psql = shutil.which("psql")
        if not psql:
            raise RuntimeError("No se encontró 'psql' en el PATH para restaurar archivos .sql.")
        cmd = [psql, "--set=ON_ERROR_STOP=1", "--file", str(source), libpq_url]
    else:
        pg_restore = shutil.which("pg_restore")
        if not pg_restore:
            raise RuntimeError("No se encontró 'pg_restore' en el PATH para restaurar archivos .dump.")
        cmd = [
            pg_restore,
            "--clean",
            "--if-exists",
            "--no-owner",
            "--no-privileges",
            "--dbname",
            libpq_url,
            str(source),
        ]

    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(
            f"La restauración en PostgreSQL falló con código {proc.returncode}."
        )


def list_backups(backup_dir: Path) -> list[dict[str, Any]]:
    """Lista los respaldos disponibles en backup_dir ordenados del más reciente al más antiguo."""
    directory = backup_dir.expanduser().resolve()
    if not directory.is_dir():
        return []

    items: list[dict[str, Any]] = []
    for entry in sorted(directory.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
        if not entry.is_file():
            continue
        if entry.suffix.lower() not in (".db", ".dump", ".sql"):
            continue
        if entry.name.startswith("pre_restore_"):
            continue
        stat = entry.stat()
        has_sha = entry.with_suffix(entry.suffix + ".sha256").is_file()
        items.append(
            {
                "name": entry.name,
                "path": str(entry),
                "size_bytes": stat.st_size,
                "modified_utc": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc)
                .isoformat()
                .replace("+00:00", "Z"),
                "has_checksum": has_sha,
            }
        )
    return items


def _resolve_output_dir(arg_dir: str | None) -> Path:
    if arg_dir:
        return Path(arg_dir)
    env_dir = os.environ.get("BACKUP_DIR")
    if env_dir and env_dir.strip():
        return Path(env_dir.strip())
    return DEFAULT_BACKUP_DIR


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Gestión de respaldos y restauración de base de datos (HU28)."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_backup = sub.add_parser("backup", help="Generar un respaldo consistente fuera del repositorio.")
    p_backup.add_argument("--database-url", default=None, help="URL de la BD (por defecto DATABASE_URL).")
    p_backup.add_argument(
        "--output-dir",
        default=None,
        help=f"Carpeta destino fuera del repo (por defecto {DEFAULT_BACKUP_DIR}).",
    )
    p_backup.add_argument(
        "--plain",
        action="store_true",
        help="Solo PostgreSQL: generar archivo .sql plano en lugar de formato custom .dump.",
    )

    p_list = sub.add_parser("list", help="Listar respaldos disponibles en la carpeta de respaldos.")
    p_list.add_argument("--output-dir", default=None, help="Carpeta de respaldos a inspeccionar.")

    p_verify = sub.add_parser("verify", help="Verificar integridad y SHA-256 de un respaldo.")
    p_verify.add_argument("backup_file", help="Ruta al archivo de respaldo (.db, .dump o .sql).")

    p_restore = sub.add_parser("restore", help="Restaurar una base de datos desde un respaldo verificado.")
    p_restore.add_argument("backup_file", help="Ruta al archivo de respaldo (.db, .dump o .sql).")
    p_restore.add_argument("--database-url", default=None, help="URL de destino (por defecto DATABASE_URL).")
    p_restore.add_argument(
        "--force",
        action="store_true",
        help="Autoriza sobrescribir la base de datos destino (en SQLite guarda una copia preventiva).",
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        if args.command == "backup":
            db_url = _load_database_url(args.database_url)
            out_dir = _resolve_output_dir(args.output_dir)
            if db_url.startswith("sqlite"):
                source_db = parse_sqlite_path(db_url)
                res = backup_sqlite(source_db, out_dir)
            elif db_url.startswith(("postgres://", "postgresql://", "postgresql+")):
                res = backup_postgres(db_url, out_dir, plain_sql=args.plain)
            else:
                raise ValueError(f"Motor de base de datos no soportado: {sanitize_db_url(db_url)}")

            print(f"[OK] Respaldo creado ({res.engine}): {res.backup_path}")
            print(f"     Tamaño: {res.size_bytes:,} bytes | SHA-256: {res.sha256}")
            if res.table_counts:
                resumen = ", ".join(f"{tbl}={cnt}" for tbl, cnt in res.table_counts.items())
                print(f"     Tablas: {resumen}")
            return 0

        if args.command == "list":
            out_dir = _resolve_output_dir(args.output_dir)
            items = list_backups(out_dir)
            if not items:
                print(f"No hay respaldos en {out_dir.expanduser().resolve()}.")
                return 0
            print(f"Respaldos en {out_dir.expanduser().resolve()}:")
            for item in items:
                sha_label = "SHA-256 OK" if item["has_checksum"] else "sin .sha256"
                print(
                    f"  - {item['name']} ({item['size_bytes']:,} bytes, {item['modified_utc']}, {sha_label})"
                )
            return 0

        if args.command == "verify":
            ok, msg = verify_backup(Path(args.backup_file))
            prefix = "[OK]" if ok else "[ERROR]"
            print(f"{prefix} {msg}")
            return 0 if ok else 1

        if args.command == "restore":
            db_url = _load_database_url(args.database_url)
            backup_file = Path(args.backup_file)
            if db_url.startswith("sqlite"):
                target_db = parse_sqlite_path(db_url)
                safety_copy, counts = restore_sqlite(backup_file, target_db, force=args.force)
                print(f"[OK] Base de datos SQLite restaurada en: {target_db}")
                if safety_copy is not None:
                    print(f"     Copia preventiva previa guardada en: {safety_copy}")
                if counts:
                    resumen = ", ".join(f"{tbl}={cnt}" for tbl, cnt in counts.items())
                    print(f"     Tablas restauradas: {resumen}")
                return 0
            if db_url.startswith(("postgres://", "postgresql://", "postgresql+")):
                restore_postgres(backup_file, db_url, force=args.force)
                print(f"[OK] Base de datos PostgreSQL restaurada en: {sanitize_db_url(db_url)}")
                return 0
            raise ValueError(f"Motor de base de datos no soportado: {sanitize_db_url(db_url)}")

    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
