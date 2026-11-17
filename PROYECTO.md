# PROYECTO.md — Sistema de Retención Prescriptiva de Talento

> Documento fuente de verdad del proyecto. Sirve como contexto para Antigravity (desarrollo) y como base para el backlog en Jira. Debe actualizarse conforme avancen los sprints.
>
> **Documentos de origen consolidados en esta versión:** Acta de Constitución (EGAP010, 22/09/2026), Justificación del Proyecto (EGAP015, 06/10/2026), Épicas del Proyecto (FGAP040, 06/10/2026), Historias de Usuario (FGAP040, 06/10/2026) e infografía "Pasos para desarrollar el producto" (8 pasos).
>
> **Regla de precedencia:** si este documento y el Acta de Constitución discrepan, prevalece el Acta hasta que el equipo apruebe un cambio (ver sección 17).

---

## 1. Resumen del proyecto

- **Código:** PY-RT-002
- **Nombre:** Sistema web con Deep Learning e Inteligencia Artificial Generativa para la retención prescriptiva de talento en el área de Recursos Humanos.
- **Curso:** Ingeniería de Software II — Escuela de Ingeniería de Sistemas e Informática, Facultad de Ingeniería, Universidad Nacional del Santa (UNS). Semestre 2026-2, Ciclo VIII.
- **Docente / asesor / sponsor académico:** Dr. Ing. Alfredo Daza Vergaray.
- **Modalidad:** Consultoría B2B simulada — el sistema se diseña como si fuera a ofrecerse a un cliente del área de RRHH, sin operar en producción.
- **Alcance de ejecución:** Sistema funcional construido con estándares profesionales de ingeniería de software, **ejecutado y validado en entorno local**. Opcionalmente se hace una **demostración en servidores de capa gratuita** (paso 7), que no constituye despliegue de producción ni operación como servicio.
- **Enfoque de gestión:** Scrum. Un **Sprint 0** de planificación (historias de usuario y Product Backlog priorizado y estimado) y 4 sprints de desarrollo de ~3 semanas, del 22/09/2026 al 15/12/2026.
- **Equipo:** 4 integrantes (sección 3).
- **Presupuesto referencial:** S/ 120 (sección 13).

---

## 2. Planteamiento del problema

La rotación no deseada de personal (*employee attrition*) es uno de los problemas más costosos y persistentes para las áreas de Recursos Humanos: cada salida implica costos de reclutamiento y capacitación, pérdida de conocimiento institucional y una curva de aprendizaje para quien reemplaza al colaborador. Frente a esto, la comunidad académica ha desarrollado, durante más de una década, modelos predictivos capaces de estimar con buena precisión la probabilidad de que un empleado específico renuncie, utilizando variables como antigüedad sin ascenso, nivel salarial, frecuencia de viajes o carga de trabajo. Este problema —predecir *quién* se va a ir— puede considerarse técnicamente resuelto: existe abundante literatura, datasets de referencia y benchmarks consolidados en torno a él.

Sin embargo, resolver la predicción no resuelve el problema real que enfrenta un especialista de RRHH en su día a día. Una probabilidad de renuncia, incluso acompañada de las variables que más la explican, no le indica qué acción concreta debe tomar con esa persona en particular. Baydili y Tasci (2025), en un trabajo publicado en Frontiers in Big Data, señalan que los modelos predictivos de attrition —incluso los que incorporan técnicas de explicabilidad como SHAP— siguen siendo técnicos y de difícil interpretación para un practicante de RRHH promedio, y que rara vez ofrecen una guía sobre qué hacer al respecto. Se ha avanzado mucho en el *diagnóstico*, pero casi nada en la *prescripción*.

Esta brecha entre diagnóstico y acción no es menor. Un valor SHAP que indique que "el salario relativo bajo" o "la falta de ascenso en 4 años" son las variables que más pesan en la predicción de un empleado es información valiosa pero cruda: exige que el especialista traduzca ese dato técnico en una intervención específica, para cada empleado en riesgo, de forma individual y bajo presión de tiempo. En la práctica esto deriva en dos escenarios igual de insatisfactorios: (a) recomendaciones genéricas aplicadas por igual a toda persona clasificada como "alto riesgo" (un aumento estándar, una capacitación general), perdiendo la personalización que el propio modelo hizo posible; o (b) planes que dependen por completo de la experiencia y la disponibilidad del especialista, sin apoyo sistemático, lo que vuelve el proceso lento.

En la literatura revisada por el equipo (2023-2026) no se encontró ningún trabajo que integre un modelo de Deep Learning tabular con un modelo de lenguaje generativo (LLM) para cerrar automáticamente el ciclo entre predicción, explicación y acción concreta y personalizada. Ese es el vacío que atiende este proyecto: el salto de "explicar por qué un empleado está en riesgo" a "generar qué hacer con ese empleado específico", en lenguaje natural, listo para que un gerente de RRHH lo ejecute el mismo día.

**Visión (Acta):** ofrecer, bajo un modelo de consultoría B2B, una herramienta de **apoyo a la decisión** que estime el riesgo de renuncia de cada colaborador y genere automáticamente un plan de retención personalizado, **sin sustituir el criterio del especialista de RRHH**.

**Nota de honestidad académica:** el proyecto se valida sobre el dataset IBM HR Analytics Employee Attrition & Performance, ficticio/sintético (creado por científicos de datos de IBM con fines de práctica). El argumento del proyecto está en la capa prescriptiva (integración con el LLM), no en el origen de los datos. El sistema se diseña para poder reentrenarse con datos reales sin cambios estructurales, pero el prototipo **no demuestra por sí mismo una reducción de la rotación ni de sus costos**: eso solo podría evaluarse con datos reales y un piloto. El uso con datos reales requeriría autorización institucional y una revisión de posibles sesgos del modelo. El sistema no está concebido para sancionar ni discriminar.

---

## 3. Equipo y roles

| Integrante | Rol |
|---|---|
| Murrugarra Sánchez, Juliams Jhared | **Product Owner** |
| Santos Carrasco, Lee Sebasthián | **Scrum Master** |
| Polo Carbajal, Mel Bruce Marco | Developer |
| Rodriguez Huamanchumo, Mitzel Giampier | Developer |

- **Equipo de desarrollo:** 2 desarrolladores (Polo Carbajal y Rodriguez Huamanchumo); el equipo de 4 no tiene dedicación exclusiva.
- **Representante simulado de RRHH** (cliente de la consultoría B2B): por definir.
- **Docente / asesor del curso:** Dr. Ing. Alfredo Daza Vergaray (el Product Owner reporta a él).
- **Sponsor:** Universidad Nacional del Santa (nombre y cargo del responsable por completar).
- **Interesados reales vs. simulados:** son reales el equipo, el docente y los compañeros evaluadores/jurado; es simulado el cliente de RRHH.

---

## 4. Dataset

- **Fuente:** [IBM HR Analytics Employee Attrition & Performance (Kaggle)](https://www.kaggle.com/datasets/pavansubhasht/ibm-hr-analytics-attrition-dataset)
- 1,470 filas, 35 columnas, sin valores nulos.
- Desbalanceado (~84% se queda, ~16% renuncia) → requiere SMOTE.
- Ficticio por diseño (ver nota de honestidad académica en sección 2).

**Reglas de preparación (HU10, evitar fuga de datos):**

1. Eliminar columnas sin valor predictivo y codificar el objetivo (renuncia) como 0/1.
2. División entrenamiento/prueba **estratificada y previa a cualquier transformación**.
3. Limpieza, codificación de variables categóricas y escalado.
4. **SMOTE aplicado únicamente al conjunto de entrenamiento**; el conjunto de prueba queda intacto. Se usa SMOTENC (variante de SMOTE para datos con variables nominales) y la validación cruzada del Sprint 2 balancea dentro de cada pliegue.
5. El preprocesador queda guardado (versionado) y el dataset documentado.

---

## 5. Requisitos funcionales

Codificación RF01–RF10 usada para trazar épicas e historias.

| Código | Requisito funcional |
|---|---|
| RF01 | Registrar usuarios según roles (administrador, analista/gerente de RRHH). |
| RF02 | Cargar y/o sincronizar la base de datos de empleados (variables demográficas, laborales y de desempeño). |
| RF03 | Ejecutar el modelo de Deep Learning para estimar la probabilidad de renuncia de cada empleado. |
| RF04 | Calcular y mostrar la explicabilidad (SHAP) de cada predicción individual. |
| RF05 | Generar automáticamente, mediante un LLM, un plan de retención personalizado para empleados de alto riesgo. |
| RF06 | Mostrar en un dashboard la lista de empleados priorizados por riesgo, con su nivel de confianza. |
| RF07 | Permitir exportar reportes de riesgo y de planes de retención. |
| RF08 | Consultar el historial de evaluaciones y planes generados. |
| RF09 | Permitir al administrador gestionar usuarios, roles y parámetros generales del sistema. |
| RF10 | Registrar trazabilidad básica de accesos y operaciones relevantes. |

## 6. Requisitos no funcionales

- **Usabilidad:** interfaz web clara, usable y responsiva en computadoras y tablets; consistencia visual, retroalimentación clara y manejo de estados de carga/error.
- **Seguridad:** HTTPS/TLS en el entorno de despliegue; contraseñas almacenadas con hash; acceso controlado por roles; protección contra OWASP Top 10 (sección 10).
- **Confidencialidad** de los datos de empleados conforme a las políticas institucionales aplicables.
- **Calidad del modelo:** métricas documentadas — F1-score, recall de la clase minoritaria y AUC.
- **Desempeño:** tiempo de respuesta de la predicción y de la generación del plan medido y documentado en las pruebas.
- **Respaldo:** mecanismos básicos de respaldo de la información (HU28).
- **Versionado y reproducibilidad:** código, modelo, preprocesador y prompts versionados; cualquier integrante debe poder levantar el sistema y reentrenar el modelo en local siguiendo la documentación.
- **Anti-alucinaciones del LLM:** salida estructurada y verificación de coherencia con los datos reales del empleado.
- **Arquitectura en capas** (presentación, lógica de negocio, acceso a datos).
- **Buenas prácticas de código:** nomenclatura consistente, separación de responsabilidades, manejo de errores y excepciones.
- **Pruebas unitarias y de integración** sobre los flujos principales (predicción, generación del plan, autenticación).

Estos requisitos forman parte de la **definición de terminado (DoD)** de cada historia de usuario. Las métricas y umbrales definitivos se fijan tras revisar el dataset y el protocolo de validación.

---

## 7. Alcance y límites

- Apoyo a la decisión de RRHH; la decisión final sigue siendo del especialista.
- No se integra con sistemas de planillas/nómina/ERP (v1); se expone una API documentada para integraciones futuras.
- Alcance del modelo limitado a las variables y a la clase (renuncia sí/no) del dataset IBM HR.
- No incluye infraestructura de RRHH institucional ni procesos de contratación.
- LLM vía API externa (Gemini/OpenAI); no se entrena un LLM propio.
- Ejecución y validación en entorno local. El despliegue en capas gratuitas (Vercel, Render, Supabase) es solo una **demostración opcional**; sin operación en producción ni continua.
- Los datos reales de una organización requerirían autorización de dicha organización.

---

## 8. Pasos para desarrollar el producto

Secuencia de 8 pasos (infografía del proyecto). Previamente, el **Sprint 0** cubre la planificación (historias de usuario y Product Backlog priorizado), que no es un paso de desarrollo. Los pasos 1–3 se ejecutan en orden en los Sprints 1–3 y los pasos 4–8 se concentran en el Sprint 4.

| Paso | Nombre | Sprint | Actividades clave | Herramientas | Historias |
|---|---|---|---|---|---|
| **1** | Preparar los datos | 1 | Dataset IBM HR (1,470 registros, 35 variables); limpieza, codificación de categóricas y escalado; división Train/Test y balanceo con SMOTE **solo en Train** | Python, Pandas, scikit-learn, imbalanced-learn | HU10 |
| **2** | Entrenar y explicar el modelo | 2 | MLP comparado con modelos base; corridas y métricas registradas en MLflow (F1, Recall de la clase minoritaria, AUC); SHAP: factores de riesgo por empleado; mejor modelo registrado como versión 1 | Python, Keras/PyTorch, SHAP, MLflow | HU11, HU12, HU15 |
| **3** | Construir backend e integrar el LLM | 3 | API REST con autenticación y roles (Administrador / Analista RRHH); base de datos, endpoints de empleados, predicción e historial; prompt estructurado con datos del empleado + SHAP, con validación anti-alucinaciones, que genera el plan de retención en lenguaje natural | Python, FastAPI, Uvicorn, Pydantic, PostgreSQL, SQLAlchemy (SQL), API Gemini/OpenAI | HU01–HU04, HU06–HU08, HU13, HU16–HU18, HU27 (registro) |
| **4** | Desarrollar el dashboard | 4 | Indicadores (empleados, alto riesgo, tasa de riesgo); riesgo por empleado; importancia SHAP; plan de retención, historial y exportación de reportes | TypeScript, React, Vite, Tailwind CSS, Recharts | HU05, HU09, HU14, HU19–HU26, HU27 (consulta) |
| **5** | Integrar y probar | 4 | Conexión frontend–API y flujo completo de extremo a extremo; pruebas unitarias y de integración (matriz de confusión del modelo); medición de tiempos de respuesta y calidad de las recomendaciones | Pruebas automatizadas, métricas | Transversal (DoD) |
| **6** | Simular reentrenamiento con data nueva | 4 | Cargar un lote nuevo de empleados (simulado); comparar modelo v1 (actual) vs v2 (nuevo): métricas, cambios en predicciones y deriva de datos; **solo se promueve la versión que no empeore el Recall ni el F1** | MLflow (Model Registry), Python | HU12 (extensión) |
| **7** | Desplegar en servidor gratuito (demostración) | 4 | Frontend en Vercel, backend FastAPI en Render, PostgreSQL en Supabase; conexión segura HTTPS con claves en variables de entorno; modelo ganador empaquetado con el backend | Vercel, Render, Supabase, GitHub | Sin HU (ver sección 17) |
| **8** | Documentar y entregar | 4 | Documento de arquitectura técnica; manual de usuario y de instalación local; informe final y demostración | Documentación, Git/GitHub | Entregables (sección 14) |

**Resultado final:** plan de retención personalizado para el especialista de RRHH.

**Bandas transversales (todo el proceso):**

- **Seguridad:** protección contra OWASP Top 10 (sección 10).
- **Gestión:** Jira (4 sprints, 22/09 al 15/12/2026), Git/GitHub y Antigravity.

---

## 9. Arquitectura y stack tecnológico

```
Python (Pandas, scikit-learn, imbalanced-learn, Keras/PyTorch, SHAP, MLflow)
    ↓  modelo + preprocesador versionados
FastAPI + Uvicorn + Pydantic  (backend, auth por roles, integración LLM vía API Gemini/OpenAI)
    ↓
PostgreSQL (SQLAlchemy como ORM)
    ↓
React + TypeScript + Vite + Tailwind CSS + Recharts  (frontend / dashboard)
    ↓
Git/GitHub + Jira + Antigravity  (gestión y desarrollo)
```

Arquitectura en capas: presentación (React), lógica de negocio (FastAPI + módulos de modelo, SHAP y LLM) y acceso a datos (SQLAlchemy/PostgreSQL).

**Lenguajes:** Python (datos, modelo y backend) · TypeScript (frontend) · SQL (base de datos).

| Componente | Herramienta | Costo |
|---|---|---|
| Procesamiento de datos | Pandas, scikit-learn | Gratis |
| Balanceo de clases | SMOTE (imbalanced-learn) | Gratis |
| Modelo predictivo | MLP (Keras/PyTorch) | Gratis |
| Seguimiento y versionado de modelos | MLflow (experimentos y Model Registry) | Gratis |
| Explicabilidad | SHAP | Gratis |
| Generación de texto | LLM API (Gemini Flash / GPT-4o-mini) | Capa gratuita / mínimo |
| Backend | FastAPI + Uvicorn + Pydantic | Gratis |
| Base de datos | PostgreSQL + SQLAlchemy | Gratis |
| Frontend | React + TypeScript + Vite + Tailwind CSS + Recharts | Gratis |
| Control de versiones | Git + GitHub | Gratis |
| Gestión Scrum | Jira (plan Free) | Gratis |
| Entorno de desarrollo | Antigravity (IDE agéntico) | Gratis (preview) |
| Demostración opcional | Vercel (frontend), Render (backend), Supabase (PostgreSQL) | Capas gratuitas |

TypeScript aporta tipado estático, lo que reduce errores al consumir la API.

**Nota sobre Antigravity:** se usará como acelerador para partes mecánicas (CRUD, endpoints, componentes de frontend), dividiendo las tareas por capa (no "haz todo el backend", sino tareas acotadas por endpoint/componente). Todo código generado se revisa línea por línea antes de aceptarse; el prompt/tarea dado al agente se documenta en el commit o en la tarjeta de Jira correspondiente, como evidencia de proceso.

---

## 10. Seguridad (transversal, OWASP Top 10)

Aplicada en todo el proceso de desarrollo:

- Control de acceso por roles (administrador / analista-gerente de RRHH); rutas administrativas responden "acceso denegado" a un analista (HU04).
- Autenticación segura; mensajes de error genéricos que no revelan qué dato falló; expiración de sesión por inactividad (HU01).
- Contraseñas con hash, nunca en texto plano; reglas mínimas de seguridad al cambiarlas (HU02, HU05).
- Validación de entradas (incluida la validación de archivos CSV cargados, HU07).
- Protección contra inyección SQL mediante el uso del ORM (SQLAlchemy).
- Manejo seguro de errores; claves de API y secretos en variables de entorno, nunca en el repositorio.
- Registro de accesos y operaciones relevantes, no modificable desde la interfaz (HU27).
- Respaldos fuera del repositorio de código (HU28).

---

## 11. Gestión Scrum

### 11.1 Plan de sprints

| Sprint | Fechas | Entregable principal | Pasos |
|---|---|---|---|
| Sprint 0 | Por confirmar (planificación previa; épicas e historias entregadas el 06/10/2026) | En este orden: (1) **Historias de usuario** (épicas, trazabilidad, criterios de aceptación); (2) **Product Backlog priorizado** (MoSCoW + 100 puntos) y estimado (Planning Poker) | Planificación |
| Sprint 1 | 22/09/2026 – 13/10/2026 | Dataset preparado, limpio y balanceado (SMOTE) y documentado | 1 |
| Sprint 2 | 14/10/2026 – 03/11/2026 | Modelo de Deep Learning (MLP) entrenado, evaluado y con explicabilidad (SHAP) por empleado | 2 |
| Sprint 3 | 04/11/2026 – 24/11/2026 | Backend funcional integrado con el LLM (generación de planes de retención) | 3 |
| Sprint 4 | 25/11/2026 – 15/12/2026 | Frontend/dashboard integrado end-to-end, pruebas, documentación e informe final | 4–8 |

### 11.2 Épicas (Jira)

Siete épicas funcionales. No se ejecutan necesariamente completas en un solo sprint (EP01 y EP07 empiezan en el Sprint 3 y se completan en el Sprint 4).

| Épica | Nombre | Historias | Requisitos |
|---|---|---|---|
| EP01 | Gestión de acceso y usuarios | HU01–HU05 | RF01, RF09 |
| EP02 | Gestión de datos de empleados | HU06–HU09 | RF02 |
| EP03 | Modelo predictivo de renuncia con Deep Learning | HU10–HU15 | RF03, RF04 |
| EP04 | Plan de retención personalizado con IA generativa | HU16–HU19 | RF05 |
| EP05 | Dashboard de riesgo de empleados | HU20–HU22 | RF06 (y RF04, RF05 en el detalle) |
| EP06 | Historial y reportes | HU23–HU25 | RF07, RF08 |
| EP07 | Administración, seguridad y trazabilidad | HU26–HU28 | RF09, RF10 |

### 11.3 Trazabilidad requisito → épica → historias

| Requisito | Épica(s) | Historias |
|---|---|---|
| RF01 | EP01 | HU01, HU02, HU04, HU05 |
| RF02 | EP02 | HU06, HU07, HU08, HU09 |
| RF03 | EP03 | HU10, HU11, HU12, HU13, HU14 |
| RF04 | EP03, EP05 | HU15, HU22 |
| RF05 | EP04, EP05 | HU16, HU17, HU18, HU19, HU22 |
| RF06 | EP03, EP05 | HU14, HU20, HU21, HU22 |
| RF07 | EP06 | HU24, HU25 |
| RF08 | EP06 | HU23 |
| RF09 | EP01, EP07 | HU02, HU03, HU04, HU26 |
| RF10 | EP07 | HU27 |

### 11.4 Product Backlog: historias de usuario (v1.0, 06/10/2026)

Formato de cada historia: "Como [rol], quiero [funcionalidad], para [beneficio]". Los criterios de aceptación detallados están en el documento de Historias de Usuario.

| HU | Historia | Épica | Requisito | Sprint | Prioridad |
|---|---|---|---|---|---|
| HU01 | Iniciar sesión | EP01 | RF01 | 3 | Alta |
| HU02 | Registrar usuario con rol | EP01 | RF01, RF09 | 3 | Alta |
| HU03 | Modificar o desactivar usuario | EP01 | RF09 | 3 | Media |
| HU04 | Controlar permisos por rol | EP01 | RF01, RF09 | 3 | Alta |
| HU05 | Cambiar contraseña | EP01 | RF01 | 4 | Baja |
| HU06 | Cargar empleados desde archivo (CSV) | EP02 | RF02 | 3 | Alta |
| HU07 | Validar datos cargados | EP02 | RF02 | 3 | Alta |
| HU08 | Actualizar o sincronizar datos de empleados | EP02 | RF02 | 3 | Media |
| HU09 | Consultar y buscar empleados | EP02 | RF02 | 4 | Media |
| HU10 | Preparar y balancear el dataset | EP03 | RF03 (soporte) | 1 | Alta |
| HU11 | Entrenar y evaluar el modelo | EP03 | RF03 | 2 | Alta |
| HU12 | Versionar el modelo | EP03 | RF03 / RNF | 2 | Media |
| HU13 | Calcular probabilidad de renuncia | EP03 | RF03 | 3 | Alta |
| HU14 | Mostrar riesgo y confianza | EP03 | RF03, RF06 | 4 | Alta |
| HU15 | Explicar la predicción (SHAP) | EP03 | RF04 | 2 | Alta |
| HU16 | Generar plan de retención | EP04 | RF05 | 3 | Alta |
| HU17 | Validar la respuesta del LLM | EP04 | RF05 | 3 | Alta |
| HU18 | Versionar prompts | EP04 | RF05 / RNF | 3 | Media |
| HU19 | Visualizar el plan | EP04 | RF05 | 4 | Alta |
| HU20 | Ver empleados priorizados | EP05 | RF06 | 4 | Alta |
| HU21 | Filtrar y ordenar el dashboard | EP05 | RF06 | 4 | Baja |
| HU22 | Visualizar detalle del empleado | EP05 | RF04, RF05, RF06 | 4 | Alta |
| HU23 | Consultar historial de evaluaciones y planes | EP06 | RF08 | 4 | Media |
| HU24 | Generar y exportar reporte de riesgo | EP06 | RF07 | 4 | Media |
| HU25 | Exportar planes de retención | EP06 | RF07 | 4 | Media |
| HU26 | Configurar parámetros generales | EP07 | RF09 | 4 | Media |
| HU27 | Consultar accesos y operaciones | EP07 | RF10 | 3 (registro) y 4 (consulta) | Media |
| HU28 | Gestionar respaldos | EP07 | RNF (respaldo) | 4 | Media |

**Distribución por sprint:**

- **Sprint 0:** historias de usuario y Product Backlog priorizado (sin historias de desarrollo).
- **Sprint 1:** HU10 (solo entregables del dataset).
- **Sprint 2:** HU11, HU12, HU15.
- **Sprint 3:** HU01, HU02, HU03, HU04, HU06, HU07, HU08, HU13, HU16, HU17, HU18 y el registro de HU27.
- **Sprint 4:** HU05, HU09, HU14, HU19, HU20, HU21, HU22, HU23, HU24, HU25, HU26, HU28 y la consulta de HU27.

Los Sprints 3 y 4 concentran más historias; se confirma en la planificación de cada sprint según la capacidad. Las historias de prioridad Baja (**HU05 y HU21**) son las primeras candidatas a postergarse.

### 11.5 Priorización del Product Backlog (MoSCoW + método de los 100 puntos)

> **Simulación de trabajo.** Los valores de esta sección son una propuesta para llevar a la sesión con el Product Owner (Murrugarra Sánchez, Juliams Jhared) y el representante simulado de RRHH; se ajustan allí y se registran en Jira. **Toda la priorización y estimación (EP01 a EP07) es una propuesta simulada**; ninguna proviene todavía de una sesión real del equipo. Los valores de EP01 provienen del análisis "EP01 – Priorización y estimación con Planning Poker", que también se presenta como propuesta. Los pesos por épica son igualmente una propuesta para ajustar con el Product Owner.

**Método.**

- **MoSCoW:** *Must* = indispensable para el flujo completo carga → predicción → SHAP → plan → dashboard; *Should* = importante, el producto funciona sin ella pero con menos valor; *Could* = deseable, primera candidata a postergarse; *Won't* = fuera de esta versión.
- **100 puntos (dos niveles):** (1) el Product Owner reparte **100 puntos entre las 7 épicas** (peso de la épica) según su valor para el cliente de RRHH; (2) dentro de cada épica reparte **100 puntos entre sus historias**. El **valor global** de una historia es `peso de la épica × puntos de la historia / 100`, y los 28 valores globales suman 100. Los puntos dentro de la épica ordenan historias de la misma épica; el valor global permite compararlas entre épicas.
- La prioridad Alta/Media/Baja de las historias se mantiene coherente: Alta ≈ *Must*, Media ≈ *Should*, Baja ≈ *Could*.

**Peso por épica (suma 100).**

| Épica | Nombre | Peso | Criterio |
|---|---|---|---|
| EP03 | Modelo predictivo de renuncia | 25 | Núcleo técnico: predice y explica el riesgo |
| EP04 | Plan de retención con IA generativa | 25 | Diferenciador: convierte la explicación en acción |
| EP05 | Dashboard de riesgo | 15 | Donde el especialista ve y usa el resultado |
| EP02 | Datos de empleados | 12 | Sin datos cargados no hay flujo |
| EP01 | Acceso y usuarios | 10 | Protege la confidencialidad y el acceso |
| EP06 | Historial y reportes | 7 | Seguimiento y difusión de resultados |
| EP07 | Administración y trazabilidad | 6 | Soporte: parámetros, trazabilidad y respaldo |
| **Total** | | **100** | |

**Resultado (HU01–HU28).**

| HU | Épica | MoSCoW | Puntos en la épica (de 100) | Valor global (peso × puntos / 100) | Criterio |
|---|---|---|---|---|---|
| HU01 Iniciar sesión | EP01 | Must | 28 | 2.8 | Sin identidad verificable no hay roles |
| HU02 Registrar usuario con rol | EP01 | Must | 22 | 2.2 | Se necesitan cuentas autorizadas con rol |
| HU03 Modificar o desactivar usuario | EP01 | Should | 14 | 1.4 | La demo funciona con usuarios y roles estables |
| HU04 Controlar permisos por rol | EP01 | Must | 30 | 3 | Protege la confidencialidad de los datos |
| HU05 Cambiar contraseña | EP01 | Could | 6 | 0.6 | Mantenimiento autónomo; no exime del hash |
| **Subtotal EP01** | | | **100** | **10** | |
| HU06 Cargar empleados desde archivo | EP02 | Must | 35 | 4.2 | Sin datos cargados no hay flujo |
| HU07 Validar datos cargados | EP02 | Must | 30 | 3.6 | Evita evaluar con datos inválidos |
| HU08 Actualizar o sincronizar datos | EP02 | Should | 15 | 1.8 | Valioso, pero se puede recargar el CSV |
| HU09 Consultar y buscar empleados | EP02 | Should | 20 | 2.4 | Agiliza localizar casos |
| **Subtotal EP02** | | | **100** | **12** | |
| HU10 Preparar y balancear el dataset | EP03 | Must | 20 | 5 | Base para entrenar sin fuga de datos |
| HU11 Entrenar y evaluar el modelo | EP03 | Must | 25 | 6.25 | Núcleo técnico del proyecto |
| HU12 Versionar el modelo | EP03 | Should | 10 | 2.5 | Trazabilidad y reproducibilidad |
| HU13 Calcular probabilidad de renuncia | EP03 | Must | 15 | 3.75 | Resultado central para el analista |
| HU14 Mostrar riesgo y confianza | EP03 | Must | 10 | 2.5 | Priorización con confianza (RF06) |
| HU15 Explicar la predicción (SHAP) | EP03 | Must | 20 | 5 | Insumo de la personalización del plan |
| **Subtotal EP03** | | | **100** | **25** | |
| HU16 Generar plan de retención | EP04 | Must | 35 | 8.75 | Diferenciador del proyecto |
| HU17 Validar la respuesta del LLM | EP04 | Must | 30 | 7.5 | Mitiga alucinaciones |
| HU18 Versionar prompts | EP04 | Should | 10 | 2.5 | Trazabilidad |
| HU19 Visualizar el plan | EP04 | Must | 25 | 6.25 | El analista debe poder leer y decidir |
| **Subtotal EP04** | | | **100** | **25** | |
| HU20 Ver empleados priorizados | EP05 | Must | 45 | 6.75 | Valor principal del dashboard |
| HU21 Filtrar y ordenar el dashboard | EP05 | Could | 10 | 1.5 | Comodidad; primera candidata a postergar |
| HU22 Visualizar detalle del empleado | EP05 | Must | 45 | 6.75 | Caso completo en un solo lugar |
| **Subtotal EP05** | | | **100** | **15** | |
| HU23 Consultar historial | EP06 | Should | 30 | 2.1 | Seguimiento de casos |
| HU24 Generar y exportar reporte de riesgo | EP06 | Should | 40 | 2.8 | Compartir con la gerencia |
| HU25 Exportar planes de retención | EP06 | Should | 30 | 2.1 | Documentar fuera del sistema |
| **Subtotal EP06** | | | **100** | **7** | |
| HU26 Configurar parámetros generales | EP07 | Should | 30 | 1.8 | Umbrales sin tocar código |
| HU27 Consultar accesos y operaciones | EP07 | Should | 45 | 2.7 | Trazabilidad (RF10) |
| HU28 Gestionar respaldos | EP07 | Should | 25 | 1.5 | RNF de respaldo |
| **Subtotal EP07** | | | **100** | **6** | |

**Resumen MoSCoW (HU01–HU28):**

| Categoría | Historias |
|---|---|
| Must (15) | HU01, HU02, HU04, HU06, HU07, HU10, HU11, HU13, HU14, HU15, HU16, HU17, HU19, HU20, HU22 |
| Should (11) | HU03, HU08, HU09, HU12, HU18, HU23, HU24, HU25, HU26, HU27, HU28 |
| Could (2) | HU05, HU21 |
| Won't (esta versión) | Ninguna historia del backlog. Fuera de alcance (sección 7): integración con nómina/planillas/ERP, entrenar un LLM propio, operación en producción |

Orden de ejecución dentro del backlog: primero los *Must*, ordenados por dependencia técnica (datos → modelo → backend/LLM → dashboard); dentro de cada categoría, por **valor global** (que solo desempata entre historias sin dependencia técnica entre sí).

### 11.6 Estimación con Planning Poker

> **Simulación de trabajo.** Los votos de esta sección son una propuesta para contrastar en la sesión real. **Las estimaciones de EP01 provienen de un análisis simulado con 4 estimadores anónimos**; solo se tomó su consenso final, y las rondas de votación deben repetirse con los 2 desarrolladores reales.

**Condiciones.**

- Participan los **2 desarrolladores** (Dev 1 y Dev 2: Polo Carbajal y Rodriguez Huamanchumo); el Product Owner aclara criterios pero no vota.
- Baraja: 1, 2, 3, 5, 8, 13, 21 (Fibonacci modificada). Unidad: puntos de historia.
- **Historia de referencia:** HU18 (Versionar prompts) = 3 puntos.
- Mecánica: votación simultánea; si los votos difieren, cada uno explica su razón y se repite la ronda hasta converger. Una historia de **13 puntos o más** es candidata a dividirse.

**Resultado (HU01–HU28).**

| HU | Dev 1 (R1) | Dev 2 (R1) | Final | Nota de la discusión |
|---|---|---|---|---|
| HU01 Iniciar sesión | — | — | **5** | Pantalla, verificación de credenciales, sesión con expiración y mensajes seguros |
| HU02 Registrar usuario con rol | — | — | **5** | Correo único, hash, rol, persistencia y registro de la operación |
| HU03 Modificar o desactivar usuario | — | — | **5** | Edición, cambio de rol, bloqueo del usuario desactivado y conservación del historial |
| HU04 Controlar permisos por rol | — | — | **8** | Matriz de roles, endpoints protegidos, interfaz adaptada y pruebas de acceso permitido y denegado |
| HU05 Cambiar contraseña | — | — | **3** | Contraseña actual, política de la nueva, nuevo hash y trazabilidad |
| HU06 Cargar empleados desde archivo | 5 | 3 | **5** | Lectura del CSV es simple; el resumen de cargados/rechazados y el permiso suman trabajo |
| HU07 Validar datos cargados | 8 | 8 | **8** | Validación de columnas y filas con fila y motivo; sin guardar nada si la estructura es inválida |
| HU08 Actualizar o sincronizar datos | 5 | 8 | **5** | Reutiliza la carga y validación; actualización por identificador conservando el historial |
| HU09 Consultar y buscar empleados | 3 | 5 | **5** | Endpoint sencillo; pantalla con estados de carga y "sin resultados" |
| HU10 Preparar y balancear el dataset | 8 | 8 | **8** | División estratificada previa, SMOTE solo en Train, preprocesador guardado y documentación |
| HU11 Entrenar y evaluar el modelo | 13 | 13 | **13** | MLP, modelos base, métricas sobre el conjunto de prueba y documentación de limitaciones |
| HU12 Versionar el modelo | 5 | 3 | **5** | Curva de aprendizaje de MLflow (registro de modelos) |
| HU13 Calcular probabilidad de renuncia | 5 | 5 | **5** | Endpoint de predicción, guarda la versión del modelo y mide el tiempo |
| HU14 Mostrar riesgo y confianza | 8 | 5 | **5** | Se acuerda definir un método simple y documentado para el nivel de confianza |
| HU15 Explicar la predicción (SHAP) | 8 | 13 | **8** | Se acuerda un explicador sobre el MLP con muestra de fondo; top 5 factores con nombres legibles |
| HU16 Generar plan de retención | 8 | 8 | **8** | Prompt con probabilidad + SHAP, llamada a la API, plazo y prioridad |
| HU17 Validar la respuesta del LLM | 8 | 13 | **13** | Esquema, reintentos y coherencia de cada acción con un factor real. Candidata a dividirse (esquema/reintentos vs. coherencia) |
| HU18 Versionar prompts | 3 | 3 | **3** | Historia de referencia |
| HU19 Visualizar el plan | 5 | 5 | **5** | Presentación estructurada, aviso de apoyo a la decisión, estados de carga y error |
| HU20 Ver empleados priorizados | 5 | 5 | **5** | Tabla ordenada por riesgo, responsiva en computadoras y tablets |
| HU21 Filtrar y ordenar el dashboard | 3 | 5 | **3** | Filtros combinables sobre la tabla existente |
| HU22 Visualizar detalle del empleado | 8 | 8 | **8** | Gráfico SHAP, generación del plan desde la vista y conservar los filtros al volver |
| HU23 Consultar historial | 5 | 8 | **5** | Consulta con filtro por período y detalle de una evaluación anterior |
| HU24 Generar y exportar reporte de riesgo | 8 | 5 | **5** | Se acuerda CSV primero; respeta filtros y permisos del rol |
| HU25 Exportar planes de retención | 3 | 5 | **5** | Incluye versión del modelo y del prompt y registro en la trazabilidad |
| HU26 Configurar parámetros generales | 5 | 5 | **5** | Validación, valores por defecto y registro de cambios |
| HU27 Consultar accesos y operaciones | 5 | 8 | **8** | Se divide: **registro 3** (Sprint 3) + **consulta 5** (Sprint 4) |
| HU28 Gestionar respaldos | 3 | 5 | **5** | Respaldo documentado y restauración probada en local |

**Puntos por sprint.** Para HU01–HU05 solo se dispone del consenso final (sin votos de los 2 desarrolladores, marcados "—").

| Sprint | Historias estimadas | Puntos |
|---|---|---|
| Sprint 0 | Sin historias de desarrollo | — |
| Sprint 1 | HU10 | 8 |
| Sprint 2 | HU11, HU12, HU15 | 26 |
| Sprint 3 | HU01–HU04 (23), HU06, HU07, HU08, HU13, HU16, HU17, HU18 y registro de HU27 (3) (50) | 73 |
| Sprint 4 | HU05 (3), HU09, HU14, HU19–HU26, HU28 y consulta de HU27 (5) (61) | 64 |
| **Total HU01–HU28** | | **171** |

**Observaciones.**

- Los Sprints 3 (73) y 4 (64) acumulan bastante más puntos que el Sprint 2 (26), y las historias no incluyen el trabajo de los pasos 5 a 8 (integración y pruebas, reentrenamiento simulado, demostración y documentación). Esta carga se revisa en el *Sprint Planning* con la velocidad real que se mida en el Sprint 2; si no cabe, se reubican primero las historias *Could* y *Should* (HU21 y luego las de menor valor global).
- HU17 (13) debe dividirse si no cabe en el sprint.
- Los puntos de estimación se recalibran al cierre de cada sprint comparando lo estimado con lo ejecutado.

### 11.7 Criterios clave de las historias (resumen para el desarrollo)

- **Modelo (HU10–HU12):** métricas solo sobre el conjunto de prueba reservado; la selección prioriza el **recall de la clase renuncia**; resultados y limitaciones (incluido el origen sintético) documentados; cada versión conserva parámetros, métricas y artefactos y se puede cargar una versión específica.
- **Predicción y SHAP (HU13–HU15):** probabilidad entre 0 y 1; cada evaluación guarda la versión del modelo; nivel de riesgo bajo/medio/alto con umbrales consistentes y configurables (HU26); 5 factores SHAP principales con dirección y magnitud, nombres legibles.
- **LLM (HU16–HU19):** el plan se genera a partir de la probabilidad y los factores SHAP, con acciones concretas, prioridad y plazo; respuestas que no cumplen el esquema se rechazan y se reintentan un máximo definido; cada acción se relaciona con un factor real del empleado; si el LLM falla no se guarda un plan inválido; cada plan guarda versión del prompt y del modelo de lenguaje; la UI indica que es una sugerencia y que la decisión es del especialista.
- **Dashboard e historial (HU20–HU25):** orden por defecto de mayor a menor riesgo, con identificador, riesgo y confianza; responsivo en computadoras y tablets; los reportes respetan filtros y permisos del rol; las exportaciones incluyen versión de modelo y de prompt y quedan en la trazabilidad.
- **Administración (HU26–HU28):** parámetros validados con valores por defecto y cambios registrados; registro de accesos no modificable y solo visible al administrador; respaldo documentado y restauración probada en local.

### 11.8 Tablero y herramientas

- **Jira (plan Free):** tablero Kanban/Scrum con columnas To Do / En progreso / En revisión / Hecho. Las épicas EP01–EP07 y las historias HU01–HU28 se cargan como backlog; las tareas técnicas se asignan por integrante.
- **Git/GitHub:** código, modelo, preprocesador y prompts bajo control de versiones.
- **Antigravity:** ver nota en la sección 9.

---

## 12. Riesgos

- Limitaciones del dataset ficticio (IBM HR) al no reflejar completamente un caso real de empresa.
- Desbalance de clases que puede afectar el aprendizaje del modelo.
- Alucinaciones o recomendaciones genéricas/inconsistentes del LLM.
- Costos no previstos si el uso de la API del LLM excede la capa gratuita.
- Sobreajuste del modelo dado el tamaño reducido del dataset (1,470 registros).
- Dependencia de la disponibilidad y estabilidad de la API externa del LLM.
- Retrasos en la integración modelo–LLM–dashboard.
- Curva de aprendizaje del equipo en SHAP, MLflow, prompt engineering y Antigravity.
- Disponibilidad limitada de tiempo del equipo (4 integrantes) frente a la carga académica.
- **Sprint 4 sobrecargado:** concentra los pasos 4 a 8 y la mayor parte de las historias.

Se recomienda mantener luego un registro de riesgos con probabilidad, impacto, responsable, respuesta y estado.

---

## 13. Presupuesto referencial

| Concepto | Monto aprox. |
|---|---|
| Equipo Scrum (4 integrantes, trabajo académico) | S/ 0 |
| API del LLM (Gemini/OpenAI, capa gratuita o mínimo) | S/ 0 – S/ 20 (tope S/ 20) |
| Hosting de backend y frontend (Render, Vercel, Supabase; solo si hay demostración fuera de local) | S/ 0 |
| Dominio y servicios complementarios (opcional) | S/ 60 |
| Contingencia general | S/ 40 |
| Software y herramientas de desarrollo (Python y librerías, FastAPI, PostgreSQL, React, Git/GitHub, Jira Free, Antigravity) | S/ 0 |
| **Total estimado** | **S/ 120** |

El principal riesgo de sobrecosto es que la API del LLM exceda la capa gratuita. No se afirma un ahorro económico: el valor del proyecto es el prototipo funcional, la validación técnica del enfoque y el aprendizaje del equipo.

---

## 14. Entregables clave

- Acta de constitución del proyecto.
- Justificación del proyecto.
- Épicas, Product Backlog priorizado e historias de usuario (Jira).
- Documento de requisitos y criterios de aceptación.
- Dataset preparado y documentado.
- Modelo de Deep Learning entrenado, evaluado y versionado (MLP + SMOTE + SHAP, registrado en MLflow).
- Módulo de integración con el LLM (con prompts versionados y validaciones anti-alucinaciones).
- Sistema web funcional (backend + frontend), ejecutable en local; demostración opcional en servidor gratuito.
- Evidencias de pruebas funcionales, unitarias, de desempeño del modelo y de calidad de las recomendaciones.
- Documento de arquitectura técnica.
- Manual de usuario y manual de instalación/ejecución local.
- Informe final y presentación/demostración.

---

## 15. Criterios de aprobación y cierre

**Aprobación (éxito del proyecto):** se entregan y aceptan los productos definidos; el sistema ejecuta de forma estable el flujo completo de carga de datos, predicción y generación del plan en el entorno local; el modelo se evalúa con el conjunto de prueba definido **sin fuga de datos** y se documentan sus métricas y limitaciones; se ejecutan las pruebas funcionales, unitarias y de calidad de las recomendaciones del LLM. La aceptación la realizan el docente/asesor y el Product Owner.

**Cierre normal:** entregables presentados, revisados y aceptados; repositorio y documentación actualizados; resultados y limitaciones del modelo y del LLM registrados; retrospectiva/cierre realizada.

**Cancelación o replanteo:** si no es posible integrar modelo, LLM y sistema web dentro del alcance; si el desempeño del modelo no es técnicamente aceptable; o si el docente determina un cambio de prioridad. Debe documentarse el estado de los entregables y las razones.

---

## 16. Referencias clave

- Baydili, İ. & Tasci, B. (2025). *Frontiers in Big Data* — modelos predictivos de attrition con XAI y su limitación para traducirse en acción.
- Dataset: IBM HR Analytics Employee Attrition & Performance — https://www.kaggle.com/datasets/pavansubhasht/ibm-hr-analytics-attrition-dataset

---

## 17. Puntos por confirmar y discrepancias detectadas

Diferencias entre la infografía de pasos y los documentos formales (Acta, Justificación, Historias de Usuario). Decidir y, si se aprueban, actualizar el Acta por control de versiones:

1. **Fechas de sprint.** La infografía muestra Sprint 1: 22/09–12/10, Sprint 2: 13/10–09/11, Sprint 3: 10/11–07/12, Sprint 4: 08/12–15/12. El Acta y este documento usan 22/09–13/10, 14/10–03/11, 04/11–24/11 y 25/11–15/12. **Vigentes: las del Acta.** Corregir la infografía.
2. **Despliegue (paso 7).** El Acta dice "sin despliegue en producción" y el hosting en Render/Vercel/Supabase figura como opcional, solo para una demostración fuera de local. El paso 7 se trata aquí como demostración opcional; confirmar si es obligatorio.
3. **Paso 6 (simular reentrenamiento) y paso 7 (despliegue) no tienen historia de usuario.** Evaluar crear HUs nuevas (por ejemplo, para la comparación de versiones v1 vs v2 en MLflow y la demostración desplegada) y asignarles sprint y prioridad.
4. **MLflow** aparece en la infografía y en el stack, pero el Acta y las HUs solo hablan de "registro de modelos". Confirmar su adopción formal.
5. **Carga del Sprint 4:** concentra los pasos 4 a 8 en ~3 semanas. Revisar capacidad y priorizar postergaciones (HU05, HU21 y, si hace falta, el paso 7).
6. **Pendientes de completar:** nombre y cargo del sponsor y definir quién es el representante simulado de RRHH.
7. **Sprint 0.** El Acta de Constitución todavía asigna al Sprint 1 el Product Backlog priorizado y las historias de usuario junto con el dataset. Con el Sprint 0, esos entregables pasan allí (primero historias de usuario, luego backlog) y el Sprint 1 queda solo con el dataset. Actualizar el Acta por control de versiones y definir las fechas del Sprint 0.
8. **Sesión real de priorización y estimación.** Todo lo de las secciones 11.5 y 11.6 (EP01 a EP07, incluidos los pesos por épica) es simulado. Realizar la sesión con el Product Owner y los 2 desarrolladores, registrar votos y consensos, y reemplazar estas tablas por el acta de la sesión.
9. **Roles.** El Acta y la Justificación aún indican a Santos Carrasco como Product Owner, Scrum Master por definir y 3 desarrolladores. Los roles vigentes son: Product Owner Murrugarra, Scrum Master Santos Carrasco y 2 desarrolladores (Polo Carbajal y Rodriguez Huamanchumo). Actualizar esos documentos por control de versiones.
10. **Calendario real vs. plan.** A 15/10/2026 el Sprint 1 aún no se inicia (solo se cuenta con el enlace al dataset), por lo que las fechas del Acta (Sprint 1: 22/09–13/10) ya pasaron. Decidir si se reprograman los sprints conservando el cierre del 15/12/2026 (lo que comprime la carga) o si se solicita ajustar el calendario, y recalcular la carga por sprint.

---

## 18. Control de versiones del documento

| Versión | Fecha | Motivo |
|---|---|---|
| 1.0 | 22/09/2026 | Versión inicial (equipo, stack, plan de sprints en borrador). |
| 2.0 | 13/10/2026 | Alineado al Acta, Justificación, Épicas (EP01–EP07), Historias de Usuario (HU01–HU28) e infografía de 8 pasos. Se añaden roles, MLflow, TypeScript, seguridad OWASP, presupuesto y puntos por confirmar. |
| 2.1 | 14/10/2026 | Se agrega el Sprint 0 (historias de usuario y backlog priorizado); el Sprint 1 queda solo con el dataset. Se incorporan la priorización MoSCoW + 100 puntos y la estimación con Planning Poker (HU06–HU28). |
| 2.2 | 15/10/2026 | Roles actualizados: Product Owner Murrugarra, Scrum Master Santos Carrasco, desarrolladores Polo Carbajal y Rodriguez Huamanchumo. |
| 2.3 | 15/10/2026 | Se incorporan los resultados de EP01 (MoSCoW, 100 puntos y Planning Poker) al backlog; totales recalculados (171 puntos). Se aclara que toda la priorización y estimación es simulada hasta realizar la sesión real. |
| 2.4 | 15/10/2026 | Se agrega el peso por épica (suma 100) y el valor global por historia (peso × puntos / 100) para comparar valor entre épicas; se corrige el orden de ejecución del backlog. Se registra en la sección 17 que el Sprint 1 aún no inicia. |
| 2.5 | 20/10/2026 | HU10 ejecutada con el dataset real (1,470 filas; 237 renuncias; 30 → 49 variables). Sprint 2: PyTorch para el MLP; se evalúan variantes con y sin `Age`, `Gender` y `MaritalStatus` antes de decidir; entorno con Python 3.12/3.13 (PyTorch no publica paquetes para 3.15). |
| 2.6 | 16/11/2026 | Evaluación del Sprint 2 con las mismas reglas para todos los modelos: umbral propio elegido en validación sin ver el pliegue evaluado y búsqueda corta de hiperparámetros (4 modelos). El umbral se guarda con cada versión registrada en MLflow. |

*Última actualización: 16/11/2026. Actualizar al cierre de cada sprint.*
