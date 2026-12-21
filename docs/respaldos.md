# Procedimiento de respaldos y restauración (HU28)

Este documento define el procedimiento operativo de respaldo y restauración de la base de datos del proyecto **PY-RT-002**, cumpliendo el requisito de respaldo y seguridad de `PROYECTO.md` (§6, §10 y HU28).

## 1. Principios de seguridad

1. **Respaldos fuera del repositorio de código:** nunca se almacenan archivos `.db`, `.dump`, `.sql` ni `.sha256` dentro del repositorio Git. Por defecto, el script `scripts/backup_db.py` guarda los respaldos en `~/retencion-talento-backups` y **bloquea** cualquier ruta dentro del repositorio.
2. **Sin secretos ni datos personales en logs o metadatos:** las credenciales de `DATABASE_URL` no se escriben en consola ni en archivos `.meta.json`. Los metadatos guardan solo fecha UTC, motor, tamaño, hash SHA-256 y cantidad de registros por tabla.
3. **Integridad verificable:** cada respaldo genera un archivo `.sha256`. Antes de restaurar, el script valida automáticamente el checksum y, en SQLite, ejecuta `PRAGMA integrity_check;`.
4. **Copia preventiva antes de sobrescribir:** al restaurar sobre una base SQLite existente con `--force`, se crea primero una copia de resguardo (`pre_restore_<nombre>_<timestamp>.db`) en la carpeta de respaldos.

## 2. Respaldo y restauración en entorno local (SQLite)

En desarrollo local (`DATABASE_URL=sqlite:///./app.db`), el script usa la API nativa de respaldo en caliente `sqlite3.Connection.backup()`, por lo que produce una copia consistente incluso si el archivo está abierto.

### 2.1 Crear un respaldo

```bash
python scripts/backup_db.py backup
```

Opcionalmente puedes elegir otra carpeta (siempre fuera del repositorio) con `--output-dir` o la variable de entorno `BACKUP_DIR`:

```bash
python scripts/backup_db.py backup --output-dir C:\respaldos\retencion-talento
```

Se generan tres archivos:
- `backup_retencion_YYYYMMDD_HHMMSS.db` (base de datos)
- `backup_retencion_YYYYMMDD_HHMMSS.db.sha256` (checksum de integridad)
- `backup_retencion_YYYYMMDD_HHMMSS.db.meta.json` (metadatos sin datos personales)

### 2.2 Listar respaldos disponibles

```bash
python scripts/backup_db.py list
```

### 2.3 Verificar integridad de un respaldo

```bash
python scripts/backup_db.py verify "C:\Users\<usuario>\retencion-talento-backups\backup_retencion_YYYYMMDD_HHMMSS.db"
```

### 2.4 Restaurar un respaldo en local

1. Detener el servidor backend (`uvicorn`) para evitar escrituras simultáneas durante el reemplazo.
2. Ejecutar la restauración con `--force`:

```bash
python scripts/backup_db.py restore "C:\Users\<usuario>\retencion-talento-backups\backup_retencion_YYYYMMDD_HHMMSS.db" --force
```

3. Arrancar nuevamente el backend (`uvicorn backend.app.main:app --reload`) y comprobar en la aplicación que usuarios, cargas, predicciones y planes se hayan recuperado.

## 3. Respaldo y restauración en PostgreSQL (Neon / entorno de demostración)

Para bases de datos PostgreSQL (`DATABASE_URL=postgresql://...` o `postgresql+psycopg://...`), el mismo script invoca `pg_dump` y `pg_restore` (requiere tener instaladas las herramientas cliente de PostgreSQL en el `PATH`).

```bash
# Respaldo binario comprimido (.dump, recomendado)
python scripts/backup_db.py backup --database-url "$env:DATABASE_URL"

# Respaldo en SQL plano (.sql, opcional)
python scripts/backup_db.py backup --database-url "$env:DATABASE_URL" --plain

# Restauración sobre una base PostgreSQL destino
python scripts/backup_db.py restore "C:\Users\<usuario>\retencion-talento-backups\backup_retencion_YYYYMMDD_HHMMSS.dump" --database-url "$env:DATABASE_URL" --force
```

> **Nota sobre Neon PostgreSQL (capa gratuita):** además de los respaldos manuales con `pg_dump`, Neon mantiene historial de cambios integrado (Restore / Branches) desde su consola web para recuperar el estado de la base ante errores accidentales.

## 4. Prueba automatizada de restauración en local

El procedimiento completo (creación de respaldo, verificación SHA-256 + `PRAGMA integrity_check`, simulación de pérdida de datos, restauración con copia preventiva y validación de recuperación de registros) está cubierto por la suite automatizada en `backend/tests/test_backups.py`:

```bash
pytest backend/tests/test_backups.py -v
```

## 5. Política recomendada de operación

- **Frecuencia:** antes de cada cambio de versión, migración de datos o demostración académica (y semanalmente si el sistema operase en pruebas continuas).
- **Retención local:** conservar al menos los últimos 5 respaldos verificados en una carpeta externa al repositorio (o almacenamiento cifrado institucional).
- **Confidencialidad:** los respaldos contienen datos de colaboradores; no compartirlos por canales públicos ni subirlos a GitHub.
