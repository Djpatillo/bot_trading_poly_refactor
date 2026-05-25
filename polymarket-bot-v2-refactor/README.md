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

## Inicio rápido — guía para el evaluador

### Paso 1 — Requisitos

- **Node.js v18+** → [nodejs.org](https://nodejs.org) (descargar e instalar)
- **Git** → [git-scm.com](https://git-scm.com) (para clonar el repositorio)

### Paso 2 — Clonar e instalar

```bash
git clone https://github.com/Djpatillo/bot_trading_poly_refactor.git
cd bot_trading_poly_refactor/polymarket-bot-v2-refactor
npm install
```

### Paso 3 — Consultar la rentabilidad

**Resumen de todos los modelos:**
```bash
npx tsx src/scripts/resumen-modelos.ts
```

**Detalle de un modelo concreto:**
```bash
npx tsx src/scripts/analisis-modelo.ts baseline_ev_positivo
npx tsx src/scripts/analisis-modelo.ts kelly_variable
npx tsx src/scripts/analisis-modelo.ts conservador_filtrado
```

### Paso 4 — Explorar la base de datos (opcional)

Abre `polymarket_bot.sqlite` con **DBeaver Community** → [instrucciones detalladas más abajo](#ver-los-datos-dbeaver)

> Los scripts de rentabilidad no requieren ninguna clave de API.  
> El fichero `.env` solo es necesario para ejecutar el bot en vivo.

---

## Estructura del proyecto

```
src/
├── api/
│   ├── theoddsapi.ts      # Cliente The Odds API — oráculo Pinnacle
│   ├── gamma.ts           # Cliente Polymarket Gamma — obtiene mercados activos
│   └── clob.ts            # Cliente Polymarket CLOB — ejecución de órdenes
├── config/
│   └── filters.ts         # Filtros de calidad, Kelly, configuración de deportes
├── core/
│   └── analyzer.ts        # Cálculo de EV, Kelly fraccional, persistencia en BD
├── db/
│   ├── schema.ts          # Esquema SQLite v5 (4 tablas)
│   └── index.ts           # Conexión a la base de datos
├── scripts/
│   ├── resumen-modelos.ts # ← Rentabilidad comparativa de todos los modelos
│   ├── analisis-modelo.ts # ← Detalle completo de un modelo
│   └── fetch-results.ts   # Actualiza resultados desde ESPN / The Odds API
├── orchestrator.ts        # Ciclo principal de escaneo multi-deporte
├── autopilot.ts           # Scheduler automático con presupuesto de API
├── check.ts               # Diagnóstico de balance en Polygon L2
├── approve.ts             # Aprobación de allowance USDC.e on-chain
├── test-theoddsapi.ts     # Test de conexión con Pinnacle
└── test-analyzer.ts       # Test del cerebro cuantitativo

polymarket_bot.sqlite      # Base de datos con todos los datos reales
docs/                      # Documentos técnicos de cada sesión de desarrollo
```

---

## Modelos de estrategia

El sistema funciona con dos modelos simultáneos que compiten por las mismas señales:

| ID | Nombre | Estado | Edge mín | Kelly | Cap bankroll |
|----|--------|--------|----------|-------|-------------|
| 1  | `baseline_ev_positivo` | **activo ★** | 0 % (todo EV+) | 50 % | sin límite |
| 2  | `kelly_variable` | pausado | 2 % (zona central) / 5 % (extremos) | 50 % / 25 % | 3 % |

- **`baseline_ev_positivo`** captura todas las señales con valor esperado positivo. Es el modelo principal que ejecuta en real (cuando `DRY_RUN=false`).  
- **`kelly_variable`** aplica un Kelly diferente según si la probabilidad está en zona central (19–81 %) o extrema. Corre en paralelo como *shadow trade* para comparar estrategias.

---

## Requisitos previos

- **Node.js** v18 o superior → [nodejs.org](https://nodejs.org)
- **DBeaver Community** (para explorar la base de datos) → [dbeaver.io/download](https://dbeaver.io/download/)

---

## Instalación

```bash
# 1. Clonar el repositorio
git clone https://github.com/Djpatillo/bot_trading_poly_refactor.git
cd bot_trading_poly_refactor/polymarket-bot-v2-refactor

# 2. Instalar dependencias
npm install

# 3. Crear fichero de configuración
cp .env.example .env
```

---

## Configuración (.env)

Abre el fichero `.env` y rellena los siguientes valores:

```env
# ── The Odds API ──────────────────────────────────────────────────────────────
# Clave de acceso al oráculo Pinnacle.
# Obtener en: https://the-odds-api.com  (plan gratuito: 500 peticiones/mes)
THE_ODDS_API_KEY="PEDIR_AL_AUTOR"

# ── Wallet Polygon (solo necesaria para trading real) ─────────────────────────
# Dejar vacío para modo simulación. Nunca compartir esta clave.
PRIVATE_KEY=""

# ── Modo de operación ─────────────────────────────────────────────────────────
DRY_RUN=true             # true = simulación (sin dinero real)
ENABLE_TRADING=false     # segundo seguro; debe ser true para ejecutar en real
MAX_BANKROLL=100         # bankroll simulado en USD

# ── Circuit breaker ───────────────────────────────────────────────────────────
MAX_API_CALLS_PER_DAY=15 # límite diario de llamadas a The Odds API
```

> **Nota para los profesores:** la clave `THE_ODDS_API_KEY` la proporciona el autor.  
> Para revisar la base de datos y ejecutar los scripts de análisis **no es necesaria** ninguna clave.

---

## Ver los datos: DBeaver

La base de datos `polymarket_bot.sqlite` contiene todos los trades simulados registrados por el sistema.

### Pasos para abrirla con DBeaver

1. Descarga e instala **DBeaver Community** desde [dbeaver.io/download](https://dbeaver.io/download/)
2. Abre DBeaver → menú **Database → New Database Connection**
3. Selecciona **SQLite** → clic en *Next*
4. En el campo **Path**, haz clic en *Browse* y navega hasta el fichero `polymarket_bot.sqlite` dentro del proyecto
5. Clic en **Finish**

### Tablas disponibles

| Tabla | Descripción |
|-------|-------------|
| `modelo` | Los dos modelos de estrategia y su configuración |
| `evento` | Partidos registrados (equipo local, visitante, fecha, resultado) |
| `signal` | Señales detectadas: probabilidad Pinnacle, precio Polymarket, EV, Kelly |
| `trade` | Trades ejecutados: tipo (BUY/SELL), stake, cuota, resultado, P&L simulado |

### Consulta de ejemplo

```sql
-- Resumen de resultados por modelo
SELECT
    m.nombre_estrategia,
    t.tipo_orden,
    COUNT(*)                                              AS trades,
    SUM(CASE WHEN t.estado_posicion = 'win' THEN 1 ELSE 0 END) AS wins,
    ROUND(SUM(t.pnl_simulado), 2)                         AS pnl_total
FROM trade t
JOIN signal s ON t.id_signal = s.id_signal
JOIN modelo m ON s.id_modelo = m.id_modelo
WHERE t.estado_posicion IS NOT NULL
  AND t.pnl_simulado   IS NOT NULL
GROUP BY m.nombre_estrategia, t.tipo_orden
ORDER BY m.id_modelo, t.tipo_orden;
```

---

## Análisis de rentabilidad por modelo

### Resumen de todos los modelos de un vistazo

```bash
npx tsx src/scripts/resumen-modelos.ts
```

Muestra una tabla comparativa con todos los modelos: trades resueltos, win rate, capital apostado, P&L y yield. También informa de cuántos trades están pendientes de resultado y cuántos tienen datos anómalos.

### Detalle completo de un modelo

```bash
# Por nombre
npx tsx src/scripts/analisis-modelo.ts baseline_ev_positivo
npx tsx src/scripts/analisis-modelo.ts kelly_variable
npx tsx src/scripts/analisis-modelo.ts conservador_filtrado

# Por ID numérico
npx tsx src/scripts/analisis-modelo.ts 1
npx tsx src/scripts/analisis-modelo.ts 2
```

Muestra win rate, P&L y yield desglosados por BUY/SELL, métricas de señal (edge medio, EV medio, cuota media) y break-even. El informe separa automáticamente:
- **Filtro 1** — excluye los 3 trades con datos anómalos (pnl_simulado=NULL)
- **Filtro 2** — incluye todos los trades resueltos

---

## Ejecutar el bot

### Escaneo único (una ejecución sobre todos los deportes activos)

```bash
npx tsx src/orchestrator.ts
```

### Autopilot — scheduler automático

```bash
npm start
```

El autopilot gestiona un presupuesto de 15 llamadas diarias a The Odds API:
- **08:30 ET** — escaneo maestro: construye el calendario del día
- **Un único crono por partido:** T-58 min antes del inicio (fútbol) o T-28 min (NBA)
- **Cada 5 min** — Sentinel gratuito: detecta movimientos de precio >4 % en Polymarket

### Actualizar resultados

Una vez finalizado un partido, este script consulta ESPN y The Odds API para registrar el resultado en la base de datos:

```bash
npx tsx src/scripts/fetch-results.ts
```

---

## Tests de conexión

```bash
# Verificar conexión con el oráculo Pinnacle
npx tsx src/test-theoddsapi.ts

# Verificar el cerebro cuantitativo (EV + Kelly)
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

Cada sesión de desarrollo tiene su propio documento en `docs/` con la motivación técnica de cada decisión. Útiles para entender la evolución del sistema:

| Fichero | Contenido |
|---------|-----------|
| `docs/CHANGELOG.md` | Historial completo de cambios v1 → v2.5 |
| `docs/diseno_bd.md` | Diseño del esquema de base de datos |
| `docs/sesion-19-abril-2026.md` | Deduplicación playoffs, ventanas T-28/T-58 |
| `docs/sesion-20-abril-2026.md` | Multi-modelo, edge vs bestAsk, liquidez |
| `docs/sesion-25-abril-2026.md` | Rediseño tabla trades, rangos ampliados |
| `docs/sesion-27-abril-2026.md` | Consolidación a 2 modelos (baseline + kelly) |

---

## Diagrama del flujo principal

```
The Odds API (Pinnacle)
        │
        │  prob_pinnacle
        ▼
  Orquestador ──── Polymarket Gamma ──── lista de mercados activos
        │                 │
        │          bestAsk / bestBid
        │
        ▼
  ┌─────────────────────────────────────┐
  │  Por cada partido × modelo activo   │
  │                                     │
  │  edge = prob_pinnacle − bestAsk     │
  │  ¿edge ≥ umbral_modelo?             │
  │  ¿prob en rango modelo?             │
  │  ¿liquidez ≥ mínimo?               │
  │  ¿ya hay posición abierta?         │
  └─────────────────────────────────────┘
        │ pasa filtros
        ▼
  Kelly fraccional → stake calculado
        │
        ▼
  ┌────────────────────────┐
  │  DRY_RUN = true        │  → registra en BD como trade simulado
  │  DRY_RUN = false       │  → envía orden real al CLOB de Polymarket
  └────────────────────────┘
        │
        ▼
  Base de datos SQLite
  (modelo / evento / signal / trade)
```

---

*Proyecto de Fin de Ciclo — Daniel Rey Rostro — 2026*
