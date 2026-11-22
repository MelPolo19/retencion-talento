"""
Script para crear el primer usuario administrador.
Uso: python -m backend.app.create_admin

Pide correo y contraseña por consola; nunca almacena credenciales en código.
Reutiliza validaciones de schemas: EmailStr, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH.
"""
from __future__ import annotations

import getpass
import sys

from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy.orm import Session

from backend.app.core.security import hash_password
from backend.app.db import Base, SessionLocal, engine
from backend.app.models import User
from backend.app.schemas import PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH

_email_adapter = TypeAdapter(EmailStr)


def validate_email_format(email: str) -> str:
    """Valida formato de correo con EmailStr y normaliza a minúsculas."""
    normalized = email.strip().lower()
    return str(_email_adapter.validate_python(normalized))


def validate_password_length(password: str) -> None:
    """Valida la longitud de la contraseña usando constantes del schema."""
    if len(password) < PASSWORD_MIN_LENGTH:
        raise ValueError(
            f"La contraseña debe tener al menos {PASSWORD_MIN_LENGTH} caracteres."
        )
    if len(password) > PASSWORD_MAX_LENGTH:
        raise ValueError(
            f"La contraseña no puede superar los {PASSWORD_MAX_LENGTH} caracteres."
        )


def main() -> None:
    print("=== Creación del primer administrador ===")

    raw_email = input("Correo electrónico: ")
    try:
        email = validate_email_format(raw_email)
    except ValidationError:
        print("Error: formato de correo electrónico inválido.", file=sys.stderr)
        sys.exit(1)

    name = input("Nombre completo: ").strip()
    if not name:
        print("Error: el nombre no puede estar vacío.", file=sys.stderr)
        sys.exit(1)

    password = getpass.getpass(
        f"Contraseña (mínimo {PASSWORD_MIN_LENGTH}, máximo {PASSWORD_MAX_LENGTH} caracteres): "
    )
    try:
        validate_password_length(password)
    except ValueError as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)

    confirm = getpass.getpass("Confirmar contraseña: ")
    if password != confirm:
        print("Error: las contraseñas no coinciden.", file=sys.stderr)
        sys.exit(1)

    # Crear tablas si no existen
    Base.metadata.create_all(bind=engine)

    db: Session = SessionLocal()
    try:
        existing = db.query(User).filter(User.email == email).first()
        if existing:
            print(f"Error: ya existe un usuario con el correo '{email}'.", file=sys.stderr)
            sys.exit(1)

        admin = User(
            email=email,
            name=name,
            hashed_password=hash_password(password),
            role="admin",
            active=True,
        )
        db.add(admin)
        db.commit()
        db.refresh(admin)
        print(f"\nAdministrador creado con id={admin.id}, email={admin.email}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
