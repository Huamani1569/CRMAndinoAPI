# CRM Andino Perú — API REST 🌐

API REST del **Proyecto Final · Caso 07 "CRM Andino Perú"** que usan las 3 apps (Portal del Cliente, Vendedor y Supervisor).
**Node.js · Express · PostgreSQL en Neon · JWT · bcrypt · publicada en Render.**

**Integrantes:** Jean Piero Huamani Rodriguez · Anghelina Porras Torres · **Docente:** Ing. Guillermo Eduardo Peña García
Desarrollo de Aplicaciones Móviles · Universidad Continental · 2026-II

| | |
|---|---|
| 🌍 **URL pública (Render)** | **https://crm-andino-api.onrender.com** |
| ❤️ Salud | [`/api/salud`](https://crm-andino-api.onrender.com/api/salud) → `{"ok":true,"baseDatos":"conectada"}` |
| 🧪 Postman | [`postman/CRM_Andino_API.postman_collection.json`](postman/CRM_Andino_API.postman_collection.json) |
| ✅ Pruebas automáticas | `npm test` → 111 pruebas de los flujos completos |

> El plan gratis de Render "duerme" el servidor tras 15 min sin uso: la primera petición tarda ~50 s.

## Arquitectura del sistema
```mermaid
flowchart LR
    subgraph Celular["📱 Apps Android (Kotlin · Compose · Material 3 · MVVM)"]
        P["Portal del Cliente"]
        V["App Vendedor<br/>(empleado)"]
        S["App Supervisor<br/>(administrador / agente)"]
    end
    subgraph Local["En cada app"]
        R[("Room / SQLite<br/>caché + cola offline")]
        W["WorkManager<br/>SyncWorker"]
    end
    API["🌐 API REST Node + Express<br/>JWT · roles · reglas de estado<br/>Render: crm-andino-api.onrender.com"]
    DB[("🐘 PostgreSQL en Neon")]
    ML["🤖 ML (JS): lead scoring, churn,<br/>valor RFM, Apriori · reentrena 1 vez al día"]
    G["Google Identity<br/>(login externo)"]
    P & V & S <--> R
    R <--> W
    W -- "HTTPS + JWT + X-Operacion-UUID" --> API
    P & V & S -- "HTTPS + JWT" --> API
    API <--> DB
    API --> ML --> DB
    P -. "ID token" .-> G -. "verificación" .-> API
```

**Flujo de un pedido (el que se muestra en la demo):**
1. **Portal (cliente)** → pide una cotización eligiendo módulos del catálogo (lead canal PORTAL).
2. **API** → crea el lead y lo asigna al vendedor de la cuenta o del territorio con menos carga.
3. **Vendedor** → sincroniza, contacta, registra la visita con GPS y envía la cotización (si el descuento > 10 % pasa por el supervisor).
4. **Supervisor** → aprueba el descuento; ve el embudo, los clientes en riesgo y el catálogo (CRUD de productos con foto).
5. **Portal** → el cliente acepta la cotización y **paga con QR** (Yape / Plin, simulado) → el lead queda **GANADO** y el pedido **listo**.
6. **Vendedor y supervisor** reciben la notificación "Pago recibido".

## Los 4 repositorios
| Repositorio | Contenido |
|---|---|
| [CRMAndinoPortal](https://github.com/Huamani1569/CRMAndinoPortal) | App del cliente |
| [CRMAndinoVendedorS8](https://github.com/Huamani1569/CRMAndinoVendedorS8) | App del vendedor (empleado) |
| [CRMAndinoSupervisorS8](https://github.com/Huamani1569/CRMAndinoSupervisorS8) | App del supervisor (administrador) y agente |
| [CRMAndinoAPI](https://github.com/Huamani1569/CRMAndinoAPI) | API REST Node + Neon, publicada en Render |



## Opcional de la rúbrica: 3 años de datos, ML y Power BI
| Qué | Dónde |
|---|---|
| **3 años de datos de prueba** (dic-2023 → dic-2026, ficticios): ~1 300 leads, 270 clientes, 1 800 tickets | `db/migraciones/004_historial_simulado.sql` + `007_historial_3_anios.sql` (generados con `scripts/generar_historial*.py`) |
| **ML-05 · Segmentación K-means** (RFM: recencia, frecuencia, monto) → 4 grupos: ALTO_VALOR, FRECUENTE, OCASIONAL, EN_RIESGO | `src/segmentacion.js` (ETL nocturno: se recalcula cada 24 h y guarda en la tabla `segmentos_cliente`) |
| **Notebook de Colab** con el mismo análisis en Python (scikit-learn): codo, silueta, gráficos, venta cruzada y 97,9 % de coincidencia con la API | [`notebooks/segmentacion_kmeans.ipynb`](notebooks/segmentacion_kmeans.ipynb) · [versión HTML](notebooks/segmentacion_kmeans.html) |
| **Venta cruzada por cliente**: módulo sugerido (Chatbot, Página web…) y descuento según el segmento | columnas `modulo_sugerido`, `descuento_sugerido` de `segmentos_cliente` |
| **Datos para Power BI** (CSV de solo lectura, sin correos ni teléfonos) | `GET /api/bi/ventas.csv` · `clientes.csv` · `tickets.csv` · `leads.csv` |
| **Reporte de Power BI** conectado a la API en Render (Obtener datos → Web) | `CRM_Andino_PowerBI.pbix` (en la carpeta de entrega) |

<img src="docs/powerbi/PowerBI_pagina1_tablero.jpg" width="49%"> <img src="docs/powerbi/PowerBI_pagina2_segmentos.jpg" width="49%">

Los 5 modelos de ML: ML-01 lead scoring (regresión logística), ML-02 churn (regresión logística), ML-03 valor RFM + CLTV, ML-04 Apriori (venta cruzada) y **ML-05 K-means** (segmentación).

## Requisitos de la rúbrica
| Criterio | Cómo se cumple | Dónde |
|---|---|---|
| **JWT** | `POST /api/auth/login` y `/api/auth/google` devuelven un token firmado (vence en 30 días); todas las rutas lo exigen | `src/routes/auth.js`, `src/middleware/auth.js` |
| **Roles** | `cliente`, `vendedor`, `supervisor`, `agente`; `permitirRoles(...)` responde **403** | `src/middleware/auth.js`, cada `src/routes/*.js` |
| **Reglas de estado** | Lead: NUEVO → CONTACTADO → CALIFICADO → COTIZADO → GANADO/PERDIDO. Cotización: BORRADOR → PEND_APROBACION → ENVIADA → ACEPTADA (→ pagada) / RECHAZADA / VENCIDA (15 días). Descuento > 10 % solo con aprobación. No se acepta ni paga dos veces (**409**) | `src/routes/leads.js`, `src/routes/cotizaciones.js`, `db/migraciones/*.sql` (CHECK) |
| **Publicada en Render** | Web Service `crm-andino-api` (Node, `npm install` / `npm start`), variables `DATABASE_URL`, `JWT_SECRET`, `GOOGLE_CLIENT_IDS` | panel de Render |
| **Neon** | PostgreSQL con SSL; migraciones `001`–`006` se aplican solas al iniciar | `src/db.js`, `src/migraciones.js` |
| **Postman** | Colección con login por rol (guarda los tokens), CRUD de productos, flujo del pedido, pago, analítica y pruebas de 401/403 | `postman/` |
| **Sin claves** | `.env` está en `.gitignore`; solo existe `.env.example` | `.gitignore` |

## Endpoints principales
| Método | Ruta | Rol |
|---|---|---|
| POST | `/api/auth/login` · `/api/auth/google` | público |
| POST | `/api/portal/registro` | público (cliente nuevo) |
| GET/POST | `/api/portal/solicitudes-cotizacion` | cliente (pedido desde el Portal) |
| GET | `/api/productos` | todos (catálogo) |
| POST · PUT · DELETE | `/api/productos[/:id]` | **supervisor** (CRUD; DELETE = baja lógica) |
| GET · POST | `/api/productos/:id/foto` | ver: todos · subir: supervisor |
| GET/POST/PUT | `/api/leads[/:id]` | vendedor (sus leads) · supervisor (todos) |
| POST | `/api/cotizaciones` · `/:id/envio` | vendedor |
| PUT | `/api/cotizaciones/:id/aprobacion` | supervisor (descuento > 10 %) |
| PUT | `/api/cotizaciones/:id/respuesta` | cliente (aceptar / rechazar) |
| POST | `/api/cotizaciones/:id/pago` | cliente (**pago QR** Yape/Plin, simulado) |
| GET/POST/PUT | `/api/servicio/solicitudes[...]` | cliente · agente · supervisor |
| GET | `/api/analitica/*` · `/api/clientes` | supervisor |
| GET | `/api/salud` | público |

## Cómo ejecutarlo
**En la nube (Render):** New → Web Service → este repositorio → Build `npm install` → Start `npm start` → plan Free → agregar las 3 variables de entorno → Deploy.

**En la laptop:**
1. Node.js 18+ → `npm install`
2. Copiar `.env.example` como `.env` y completar `DATABASE_URL` (Neon), `JWT_SECRET` y `GOOGLE_CLIENT_IDS`.
3. `npm start` → http://localhost:3000/api/salud (desde el emulador: `http://10.0.2.2:3000/`).
4. Pruebas: `DATABASE_URL_PRUEBAS=postgres://...base-de-pruebas npm test`.
5. Postman: *Import* → la colección → *Run collection*.

## Cuentas de prueba
| Rol | Correo | Clave | App |
|---|---|---|---|
| Cliente | rosa@ferreteriaeltambo.pe | cliente123 | Portal |
| Vendedor | carlos@crmandino.pe | vendedor123 | Vendedor |
| Supervisor (administrador) | supervisor@crmandino.pe | super123 | Supervisor |
| Agente de servicio | sofia@crmandino.pe | agente123 | Supervisor |

*Son cuentas de prueba de la base de demostración, no claves reales.*


---

## Detalle técnico
## Sincronización segura
- **Sin duplicados:** cada escritura trae la cabecera `X-Operacion-UUID`. Si llega dos veces, el servidor devuelve la respuesta guardada en `operaciones_procesadas` y **no** vuelve a ejecutarla (`"duplicada": true`). Además cada registro tiene su propio `uuid` único.
- **Conflictos:** cada registro tiene `version`. El `PUT`/`DELETE` envía la versión que conocía la app; si en el servidor ya cambió → **409 `CONFLICTO_VERSION`** con la versión actual (`actual`). También: **409 `REASIGNADO`** (el lead ya es de otro vendedor) y **409 `ELIMINADO`**.
- **Permisos y validaciones en el servidor:** rol por endpoint (403), empresa obligatoria, valor ≥ 0, etapa y fechas válidas (422).
- **Falla simulada:** `GET /api/dev/falla?activar=1` hace que la API responda 503 (para probar que la app no pierde datos).

## Archivos
```
db/schema.sql        tablas de la base remota
db/seed.sql          datos de prueba (48 leads, 16 tareas, 12 interacciones, 5 usuarios)
scripts/init-db.js   ejecuta schema + seed en Neon
src/server.js        inicio del servidor
src/app.js           rutas y middlewares
src/operaciones.js   idempotencia (X-Operacion-UUID)
src/middleware/      auth (JWT, roles) y falla simulada
src/routes/          auth, leads, interacciones, tareas, usuarios, dev
```

---

## Proyecto Final · Semana 11 — Diseño
La API se amplía para tres apps: **Vendedor**, **Portal del Cliente** (nueva) y **Supervisor**. Lo del parcial se mantiene.

| Entregable | Archivo |
|---|---|
| Modelo de datos ampliado (migración) | [`db/migraciones/001_proyecto_final.sql`](db/migraciones/001_proyecto_final.sql) |
| Datos de prueba de las tablas nuevas | [`db/migraciones/002_datos_proyecto_final.sql`](db/migraciones/002_datos_proyecto_final.sql) |
| Pruebas de las reglas en la base (28) | [`db/pruebas/pruebas_modelo.sql`](db/pruebas/pruebas_modelo.sql) · [resultado](docs/evidencias/pruebas_modelo.txt) |
| Diagrama entidad-relación y de estados | [`docs/diagramas/`](docs/diagramas) |
| Contrato de API (OpenAPI 3.0) | [`docs/api/openapi.yaml`](docs/api/openapi.yaml) · [`docs/api/index.html`](docs/api/index.html) |
| Prototipo navegable del Portal | [`docs/prototipo-portal/index.html`](docs/prototipo-portal/index.html) |

Aplicar el modelo sobre la base del parcial (en orden):
```bash
psql "$DATABASE_URL" -f db/schema.sql      # parcial (si la base está vacía)
psql "$DATABASE_URL" -f db/seed.sql        # datos del parcial
psql "$DATABASE_URL" -f db/migraciones/001_proyecto_final.sql
psql "$DATABASE_URL" -f db/migraciones/002_datos_proyecto_final.sql
psql "$DATABASE_URL" -f db/pruebas/pruebas_modelo.sql   # no deja datos (ROLLBACK)
```
Roles nuevos: `vendedor`, `supervisor`, `agente` y `cliente` (los del parcial se renombran solos: `cliente` → `vendedor`, `administrador` → `supervisor`).
Cuentas nuevas de prueba: `sofia@crmandino.pe` / `agente123` (agente senior) y `rosa@ferreteriaeltambo.pe` / `cliente123` (Portal).
