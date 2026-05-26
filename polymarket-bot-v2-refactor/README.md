# Bot de Trading Cuantitativo — Polymarket

**Autor:** Daniel Rey Rostro  
**Proyecto:** Proyecto de Fin de Ciclo  
**Versión:** 2.5 — Mayo 2026

---

## ¿Qué hace este sistema?

El bot identifica ineficiencias matemáticas entre dos mercados:

- **Oráculo sharp:** Pinnacle (vía The Odds API) — fuente de probabilidades de referencia
- **Mercado objetivo:** Polymarket — mercado de predicción descentralizado en Polygon L2

Cuando la probabilidad implícita de Pinnacle supera el precio de compra en Polymarket más un margen mínimo (*edge*), existe una oportunidad de valor esperado positivo (EV+). El sistema calcula el tamaño óptimo de la apuesta con el criterio de Kelly fraccional y registra el trade en la base de datos.

```
edge_compra = prob_pinnacle − bestAsk_polymarket ≥ umbral_modelo
stake       = Kelly_fraccional × bankroll_disponible
```

Todo opera en **modo simulación** (`DRY_RUN=true`): no se mueve dinero real salvo que se desactive explícitamente.

---

## Inicio rápido

### 1. Requisitos

- **Node.js v18+** → [nodejs.org](https://nodejs.org)
- **Git** → [git-scm.com](https://git-scm.com)

### 2. Clonar e instalar

```bash
git clone https://github.com/Djpatillo/bot_trading_poly_refactor.git
cd bot_trading_poly_refactor/polymarket-bot-v2-refactor
npm install
```

### 3. Preparar la base de datos de ejemplo

El repositorio incluye `polymarket_bot_example.sqlite` con datos representativos. Los scripts de análisis y el bot esperan un fichero llamado `polymarket_bot.sqlite`, así que hay que copiarlo:

```bash
# Linux / macOS
cp polymarket_bot_example.sqlite polymarket_bot.sqlite

# Windows (PowerShell)
Copy-Item polymarket_bot_example.sqlite polymarket_bot.sqlite
```

> Para ejecutar el bot en vivo (recogiendo datos propios), crear primero el `.env` tal como se indica en la sección [Configuración](#configuración-env) y el fichero se generará automáticamente al arrancar.

### 4. Consultar la rentabilidad

```bash
# Tabla comparativa de todos los modelos
npx tsx src/scripts/resumen-modelos.ts

# Detalle de un modelo concreto
npx tsx src/scripts/analisis-modelo.ts baseline_ev_positivo
npx tsx src/scripts/analisis-modelo.ts kelly_variable
npx tsx src/scripts/analisis-modelo.ts conservador_filtrado
```

---

## Estructura del proyecto

```
polymarket-bot-v2-refactor/
├── src/
│   ├── api/
│   │   ├── theoddsapi.ts       # Cliente The Odds API — oráculo Pinnacle
│   │   ├── gamma.ts            # Cliente Polymarket Gamma — descubre mercados activos
│   │   └── clob.ts             # Cliente Polymarket CLOB — ejecución de órdenes
│   ├── config/
│   │   └── filters.ts          # Filtros de calidad, Kelly y configuración de deportes
│   ├── core/
│   │   └── analyzer.ts         # Cálculo de EV, Kelly fraccional y persistencia en BD
│   ├── db/
│   │   ├── schema.ts           # Esquema SQLite (4 tablas: modelo, evento, signal, trade)
│   │   └── index.ts            # Conexión a la base de datos
│   ├── scripts/
│   │   ├── resumen-modelos.ts  # Rentabilidad comparativa de todos los modelos
│   │   ├── analisis-modelo.ts  # Detalle completo de un modelo
│   │   └── fetch-results.ts    # Actualiza resultados desde ESPN / The Odds API
│   ├── orchestrator.ts         # Ciclo principal de escaneo multi-deporte
│   ├── autopilot.ts            # Scheduler automático con presupuesto de API
│   ├── approve.ts              # Aprobación de allowance USDC.e on-chain (solo trading real)
│   ├── check.ts                # Diagnóstico de balance en Polygon L2 (solo trading real)
│   ├── test-theoddsapi.ts      # Test de conexión con el oráculo Pinnacle
│   └── test-analyzer.ts        # Test del módulo de cálculo EV + Kelly
├── docs/                       # Documentos técnicos de cada sesión de desarrollo
├── polymarket_bot_example.sqlite  # Base de datos de ejemplo con estructura completa
├── .env.example                # Plantilla de configuración
├── drizzle.config.ts           # Configuración del ORM
├── package.json
└── tsconfig.json
```

---

## Modelos de estrategia

El sistema ejecuta cuatro modelos en paralelo durante cada ciclo de escaneo. Todos evalúan las mismas señales con parámetros distintos y registran sus decisiones de forma independiente en la base de datos:

| ID | Nombre | Estado | Edge mín | Kelly | Rango prob |
|----|--------|--------|----------|-------|------------|
| 1  | `conservador_filtrado` | pausado | 2.5 % | 50 % | 19–81 % |
| 2  | `baseline_ev_positivo` | **activo ★** | 0 % (todo EV+) | 50 % | sin límite |
| 3  | `agresivo_alto_edge` | pausado | 5 % | 50 % | sin límite |
| 4  | `kelly_variable` | pausado | 2 % central / 5 % extremo | 50 % / 25 % | 19–81 % / resto |

- **`baseline_ev_positivo`** es el modelo activo: ejecutaría órdenes reales con `DRY_RUN=false`.
- Los modelos pausados generan *shadow trades* en la BD para análisis comparativo sin ejecutar en real.
- `kelly_variable` es el único con Kelly fraccional diferenciado según la zona de probabilidad.

---

## Configuración (.env)

Copiar `.env.example` como `.env` y rellenar los valores:

```env
# ── The Odds API ───────────────────────────────────────────
# Obtener en: https://the-odds-api.com  (plan gratuito: 500 peticiones/mes)
THE_ODDS_API_KEY=""

# ── Modo de operación ──────────────────────────────────────
DRY_RUN=true             # true = simulación (sin dinero real)
ENABLE_TRADING=false     # segundo seguro; dejar en false para paper trading
MAX_BANKROLL=100         # bankroll simulado en USD
MAX_API_CALLS_PER_DAY=15 # límite diario de llamadas a The Odds API

# ── Wallet Polygon (solo necesaria para trading real) ───────
PRIVATE_KEY=""           # dejar vacío para modo simulación
```

> Los scripts de análisis de rentabilidad **no requieren ninguna clave**. Solo se necesita `THE_ODDS_API_KEY` para ejecutar el bot en vivo.

---

## Ejecutar el bot

### Modo manual — un único ciclo de escaneo

Ejecuta un escaneo completo sobre todos los deportes activos y termina:

```bash
npx tsx src/orchestrator.ts
```

Requiere `THE_ODDS_API_KEY` configurada en `.env`.

### Modo autopilot — scheduler automático

```bash
npm start
```

El autopilot gestiona un presupuesto de **15 llamadas diarias** a The Odds API:

| Hora / Evento | Acción |
|---------------|--------|
| 08:30 ET | Escaneo maestro: construye el calendario del día para todos los deportes activos |
| T-58 min (fútbol) | Ventana óptima: Pinnacle ya ha repreciado tras conocerse las alineaciones |
| T-28 min (NBA) | Ventana óptima: post-deadline de lesiones y warm-up confirmado |
| Cada 5 min | Sentinel gratuito: detecta movimientos de precio > 4 % en Polymarket |

### Actualizar resultados de partidos

```bash
npx tsx src/scripts/fetch-results.ts
```

Consulta ESPN y The Odds API para registrar el resultado real de los partidos pendientes y calcular el P&L definitivo de cada trade.

---

## Explorar los datos: DBeaver

**DBeaver Community** es un cliente SQL gratuito que permite explorar la base de datos visualmente.

1. Descargar e instalar desde [dbeaver.io/download](https://dbeaver.io/download/)
2. Abrir DBeaver → **Database → New Database Connection → SQLite**
3. En el campo **Path**, clic en *Browse* y seleccionar `polymarket_bot.sqlite`
4. Clic en **Finish**

### Tablas disponibles

| Tabla | Descripción |
|-------|-------------|
| `modelo` | Los cuatro modelos de estrategia con su configuración y estado |
| `evento` | Partidos registrados: equipos, fecha y resultado real |
| `signal` | Data lake: todas las lecturas del mercado (hayan generado trade o no) |
| `trade` | Operaciones ejecutadas: tipo (BUY/SELL), stake, cuota, resultado y P&L |

### Consulta SQL de referencia

```sql
-- Rentabilidad por modelo y tipo de operación
SELECT
    m.nombre_estrategia,
    t.tipo_orden,
    COUNT(*)                                                        AS trades,
    SUM(CASE WHEN t.estado_posicion = 'win' THEN 1 ELSE 0 END)     AS wins,
    ROUND(SUM(t.cantidad_simulada), 2)                              AS staked_usd,
    ROUND(SUM(t.pnl_simulado), 2)                                   AS pnl_usd,
    ROUND(100.0 * SUM(t.pnl_simulado) / SUM(t.cantidad_simulada), 2) AS yield_pct
FROM trade t
JOIN signal s ON t.id_signal = s.id_signal
JOIN modelo m ON s.id_modelo = m.id_modelo
WHERE t.pnl_simulado IS NOT NULL
GROUP BY m.nombre_estrategia, t.tipo_orden
ORDER BY m.id_modelo, t.tipo_orden;
```

---

## Tests de conexión

```bash
# Verificar conexión con el oráculo Pinnacle (requiere THE_ODDS_API_KEY en .env)
npx tsx src/test-theoddsapi.ts

# Verificar el módulo de cálculo EV + Kelly (sin claves)
npx tsx src/test-analyzer.ts
```

---

## Deportes activos

| Deporte | Clave API | Tipo de mercado |
|---------|-----------|-----------------|
| NBA | `basketball_nba` | h2h (2 equipos) |
| Premier League | `soccer_epl` | 1x2 (con empate) |
| La Liga | `soccer_spain_la_liga` | 1x2 (con empate) |
| Champions League | `soccer_uefa_champs_league` | 1x2 (con empate) |
| UFC / MMA | `mma_mixed_martial_arts` | h2h (2 luchadores) |

---

## Documentos técnicos

Cada sesión de desarrollo tiene su propio documento en `docs/` con la motivación técnica de cada decisión:

| Fichero | Contenido |
|---------|-----------|
| `docs/CHANGELOG.md` | Historial completo de cambios v1 → v2.5 |
| `docs/diseno_bd.md` | Diseño del esquema de base de datos |
| `docs/sesion-19-abril-2026.md` | Deduplicación playoffs, ventanas T-28/T-58 |
| `docs/sesion-20-abril-2026.md` | Multi-modelo, edge vs bestAsk, liquidez |
| `docs/sesion-25-abril-2026.md` | Rediseño tabla trades, rangos ampliados |
| `docs/sesion-27-abril-2026.md` | Consolidación de modelos operativos |
| `docs/sesion-14-mayo-2026.md` | Migración a schema v5, scripts de análisis |
| `docs/sesion-25-mayo-2026.md` | Limpieza de código, preparación para presentación |

---

## Diagrama del flujo principal

```
The Odds API (Pinnacle)
        │  prob_pinnacle (vig-free)
        ▼
  Orquestador ──── Polymarket Gamma ──── lista de mercados activos
        │                 │
        │          bestAsk / bestBid (CLOB orderbook)
        │
        ▼
  ┌──────────────────────────────────────────┐
  │  Por cada partido × modelo no archivado  │
  │                                          │
  │  edge = prob_pinnacle − bestAsk          │
  │  ¿edge ≥ umbral_modelo?                  │
  │  ¿prob en rango del modelo?              │
  │  ¿liquidez ≥ mínimo?                    │
  │  ¿ya hay posición abierta en este mkt?  │
  └──────────────────────────────────────────┘
        │ pasa todos los filtros
        ▼
  Kelly fraccional → stake calculado
        │
        ▼
  DRY_RUN=true  → trade simulado en BD (sin dinero real)
  DRY_RUN=false → orden real enviada al CLOB de Polymarket
        │
        ▼
  SQLite: modelo / evento / signal / trade
```

---

*Proyecto de Fin de Ciclo — Daniel Rey Rostro — 2026*
