# Polymarket Trading Bot - Contexto para Claude

## Identidad del Proyecto

Este es un **bot de trading cuantitativo** para mercados de predicción en Polymarket.
Es un proyecto académico (TFG - Trabajo de Fin de Grado) de Daniel Rey Rostro.

**Estado actual:** v2.5 - Consolidación a 2 modelos operativos (baseline + kelly_variable).

## Objetivo del Sistema

Identificar ineficiencias matemáticas entre:
- **Oráculo sharp:** Pinnacle (via The Odds API) - Fuente de probabilidades "reales"
- **Mercado target:** Polymarket - Donde ejecutamos trades

**Fórmula de compra:** `edge_compra = prob_pinnacle − bestAsk_polymarket ≥ minEdge_modelo`

**Fórmula de venta:** `edge_venta = bestBid_polymarket − prob_pinnacle ≥ minEdge_modelo`

Ambas fórmulas usan el mismo umbral de edge por modelo. La venta es la imagen simétrica de la compra.

## Stack Tecnológico

- **Lenguaje:** TypeScript
- **Runtime:** Node.js con tsx
- **Base de datos:** SQLite con Drizzle ORM
- **APIs:** The Odds API (Pinnacle), Polymarket Gamma API, Polymarket CLOB
- **Blockchain:** Polygon L2 (para ejecución real)

## Arquitectura de Archivos

```
src/
├── api/
│   ├── theoddsapi.ts    # Cliente The Odds API (oráculo Pinnacle)
│   ├── gamma.ts         # Cliente Polymarket Gamma (mercados)
│   └── clob.ts          # Cliente Polymarket CLOB (ejecución)
├── config/
│   └── filters.ts       # Filtros de calidad, Kelly, SPORTS_CONFIG
├── core/
│   └── analyzer.ts      # Cerebro cuantitativo (Kelly, EV)
├── db/
│   ├── schema.ts        # Schema SQLite
│   └── index.ts         # Cliente BD
├── orchestrator.ts      # Loop principal de escaneo (multi-deporte)
└── autopilot.ts         # Scheduler inteligente v3.0
```

## Reglas de Negocio Críticas (NO VIOLAR)

1. **Oráculo:** Siempre usar Pinnacle como fuente de probabilidades. NUNCA DraftKings/FanDuel.

2. **Sin Average Down:** Máximo 1 posición por mercado. El código que permitía recompras fue eliminado y NO debe volver.

3. **Filtros de probabilidad:** Cada modelo define su propio rango en BD. El modelo activo (`conservador_filtrado`) opera en 19–81%. Los checks globales de EV y Kelly mínimo fueron eliminados — cada modelo es autónomo.

4. **Edge mínimo:** Calculado siempre contra `bestAsk` (precio real de entrada), nunca contra el midpoint. El modelo activo exige edge ≥ 2%.

5. **Kelly fraccional:** Cada modelo tiene su propio `kellyFraction` y `maxPositionPercent` en BD. Ver tabla de modelos más abajo.

6. **Liquidez mínima:** No operar si liquidez < $500 USD (modelo 1). Los demás modelos heredan este valor salvo configuración propia.

7. **Sin trading en vivo:** El guard `commence_time <= Date.now()` es innegociable. No añadir buffers que lo relajen más allá de los 5 minutos actuales.

8. **Sin Average Down:** Máximo 1 posición por mercado **por modelo**. La comprobación filtra por `id_modelo` + `id_evento` + `equipo_evaluado`.

9. **Lógica de venta simétrica a la compra:** La salida solo se ejecuta cuando `bestBid − prob_pinnacle ≥ minEdge_modelo` (mismo umbral que la entrada, lado invertido). Aplica también el check de liquidez mínima en el lado bid. Sin stop-loss: solo se sale si el mercado sobrevalora suficientemente. No aplica el filtro de rango de probabilidad (es un filtro de entrada, no de salida).

## Historia del Proyecto

### v1.0 (Fallido - Febrero/Marzo 2026)
- Usaba DraftKings como oráculo (sesgado hacia underdogs)
- Permitía Average Down hasta 3x
- Sin filtros de probabilidad
- **Resultado:** 0% win rate, 9 pérdidas consecutivas, $15.70 perdidos

### v2.0 (Marzo 2026)
- Oráculo cambiado a Pinnacle
- Average Down eliminado
- Filtros de calidad implementados (30-70%, edge >3%)
- Kelly reducido al 25% con cap del 3%

### v2.1 (Abril 2026)
- Multi-deporte: NBA, EPL, La Liga, Champions League activos
- Autopilot v3.0 con presupuesto de 15 llamadas/día a The Odds API
- Polymarket Sentinel: polling gratuito cada 5 min, detecta movimientos >4%
- Ventanas óptimas: T-58min fútbol, T-28min NBA

### v2.2 (20 abril 2026)
- **Multi-modelo completo:** los 4 modelos generan trades simulados en DRY_RUN; solo el activo ejecuta en real
- **Edge vs bestAsk:** corregido el cálculo de edge para usar el precio real de entrada
- **Eliminado maxSpread:** redundante tras la corrección del edge
- **Columna `liquidez` en trades:** registra la liquidez disponible en el momento de cada trade
- **Parámetros de modelos actualizados:** Kelly 50% para todos; modelo 2 sin cap de bankroll

### v2.3 (24 abril 2026)
- **Lógica de venta por modelo:** cada modelo aplica su propio `minEdge` como umbral de salida (`bestBid − prob ≥ minEdge_modelo`), simétrico a la compra
- **Liquidez bid en ventas:** el check de liquidez mínima se aplica al lado bid del orderbook
- **Logging de venta para todos los modelos:** antes solo el activo logueaba ventas; ahora los 4 modelos muestran su estado (`[SELL]` / `[HOLD]`)
- **Fix autopilot — budget vs mutex:** `recordCall()` se verifica después del check de mutex (evita consumir presupuesto en scans bloqueados)
- **Fix autopilot — jobs duplicados:** los jobs de ventana se cancelan en el reset de medianoche para evitar duplicados tras el job maestro de las 08:30
- **Logging modelo activo:** el modelo `conservador_filtrado` ahora aparece en consola con el tag `[conservador_filtrado ★]`

### v2.4 (25 abril 2026)
- **Rediseño tabla `trades`:** eliminadas `equipo_local` y `equipo_visitante`; añadidas `equipo_evaluado` (posición 5), `tipo_operacion` ('BUY'|'SELL') y `id_evento` (última columna, FK a evento)
- **Eliminados checks globales de ejecución:** ya no se exigen `ev_positive` ni `cappedKelly > 0.5%` en el orchestrator; cada modelo es autónomo en sus filtros
- **`conservador_filtrado` ampliado:** prob 30–70% → **19–81%**, edge mínimo 3% → **2%**
- **`kelly_variable` ampliado:** rango central 20–80% → **19–81%**, edge central 3% → **2%** (extremo se mantiene en 5%)
- **Migración BD ejecutada:** `migrate-trades-v3.ts` — 18 trades históricos transformados al nuevo esquema

### v2.5 (27 abril 2026) — Estado actual
- **Consolidación de modelos:** archivados `conservador_filtrado` y `agresivo_alto_edge`
- **`baseline_ev_positivo` activado** como modelo principal — captura todas las señales EV+, los sub-conjuntos (conservador/agresivo) se obtienen por post-filtrado analítico sobre los datos
- **`kelly_variable` conservado** como único modelo paralelo con lógica no replicable por filtrado (Kelly fraccional diferente según zona de probabilidad)
- **Migración BD:** `migrate-models-v4.ts`

## Fase Actual del Desarrollo

| Fase | Estado | Descripción |
|------|--------|-------------|
| **Fase 0** | ✅ Completada | Refactorización del código |
| **Fase 1** | ✅ Completada | Multi-deporte + Autopilot inteligente + Multi-modelo |
| **Fase 2** | 🔄 Pendiente | Sistema de paper trading |
| **Fase 3** | ⏳ Pendiente | Validación estadística (100+ trades) |
| **Fase 4** | ⏳ Pendiente | Documentación TFG |

## Deportes Configurados (`src/config/filters.ts`)

| Deporte | API Key | Tipo | Estado |
|---------|---------|------|--------|
| NBA | `basketball_nba` | h2h | ✅ Activo |
| EPL | `soccer_epl` | 1x2 | ✅ Activo |
| La Liga | `soccer_spain_la_liga` | 1x2 | ✅ Activo |
| Champions League | `soccer_uefa_champs_league` | 1x2 | ✅ Activo |
| UFC | `mma_mixed_martial_arts` | h2h | ✅ Activo |

## Arquitectura del Autopilot v3.0

```
08:30 ET  →  Job Maestro: 1 llamada/deporte activo → construye calendario
             └── Programa ventanas por deporte × franja horaria

T-58min   →  Ventana fútbol: post-alineación (Pinnacle repreciado, Polymarket no)
T-28min   →  Ventana NBA: post-deadline lesiones + warm-up confirmado

Cada 5min →  Sentinel: polling Polymarket (gratuito)
             └── Si delta > 4% en mercado pre-match → emergencia (max 3/día)
```

**Presupuesto diario:** 15 llamadas totales, 3 reservadas para emergencias del Sentinel.

## Comandos Útiles

```bash
# Escaneo manual (todos los deportes activos)
npx tsx src/orchestrator.ts

# Autopilot (scheduler automático)
npm start

# Tests de conexión
npx tsx src/test-theoddsapi.ts   # Verificar Pinnacle
npx tsx src/test-match.ts        # Verificar matching APIs
npx tsx src/test-analyzer.ts     # Verificar cerebro quant
```

## Convenciones de Código

- **Variables/funciones:** camelCase
- **Archivos:** kebab-case o camelCase
- **Comentarios:** En español (TFG español)
- **Logging:** Con emojis para claridad visual (🟢 ✅ ❌ ⚠️)
- **Data Lake:** Guardar TODAS las señales (evitar sesgo de supervivencia)

## Configuración Importante

### Variables de Entorno (.env)
```env
THE_ODDS_API_KEY=""      # API key de The Odds API
PRIVATE_KEY=""           # Private key de wallet Polygon
DRY_RUN=true             # true = simulación
ENABLE_TRADING=false     # Seguro adicional
MAX_BANKROLL=100         # Bankroll simulado USD
MAX_API_CALLS_PER_DAY=15 # Circuit breaker de llamadas
```

### Filtros de Calidad globales (src/config/filters.ts)
```typescript
QUALITY_FILTERS = {
  minProbability: 0.30,       // Solo aplica al modelo 1
  maxProbability: 0.70,       // Solo aplica al modelo 1
  minEdge: 0.03,              // Solo aplica al modelo 1
  minLiquidityUsd: 500,       // Heredado por todos los modelos
  maxPositionsPerMarket: 1,   // SIN AVERAGE DOWN (por modelo)
  minHoursBeforeEvent: 0.08,  // Guard anti-live (~5 min)
}

KELLY_CONFIG = {
  fraction: 0.25,             // Default si el modelo no especifica
  maxPositionPercent: 0.03,   // Default si el modelo no especifica
}
```

### Modelos activos (config en BD — tabla `modelo`)

| ID | Nombre | Estado | Kelly | Cap bankroll | Edge mín | Prob |
|----|--------|--------|-------|-------------|----------|------|
| 1 | `baseline_ev_positivo` | **activo ★** | 50% | sin límite | 0% | sin límite |
| 2 | `kelly_variable` (central) | pausado | 50% | 3% | 2% | 19–81% |
| 2 | `kelly_variable` (extrema) | pausado | 25% | 3% | 5% | <19% o >81% |

> `conservador_filtrado` y `agresivo_alto_edge` están archivados en BD (estado='archivado'). Sus estrategias se reproducen analíticamente como post-filtrado sobre los datos de `baseline_ev_positivo`.

**Lógica de ejecución multi-modelo (compra):**
1. Por cada partido matcheado y equipo evaluado, se itera sobre los modelos con estado != 'archivado'
2. Cada modelo comprueba sus propias posiciones: `id_modelo + id_evento + equipo_evaluado`
3. `edge_compra = prob_pinnacle − bestAsk` (precio real de entrada)
4. `passesModelFilters` evalúa: rango de probabilidad, edge mínimo, liquidez, anti-average-down (cada modelo usa su config de BD)
5. `DRY_RUN=true`: todos los modelos que pasan filtros ejecutan shadow trade en BD
6. `DRY_RUN=false`: solo el modelo `estado='activo'` envía órdenes reales
7. En consola: modelo activo con tag `★`, modelos pausados con `🟡 [SHADOW BUY]`

**Lógica de ejecución multi-modelo (venta):**
1. Evaluada para cada modelo inmediatamente después de la compra, en el mismo ciclo
2. Solo actúa si el modelo tiene `balanceTokens > 0` (posición abierta)
3. Solo evalúa salida si `bestBid > prob_pinnacle` (mercado sobrevalora)
4. `edge_venta = bestBid − prob_pinnacle ≥ minEdge_modelo` (mismo umbral que compra)
5. Comprueba liquidez mínima en el lado bid del orderbook
6. No aplica filtro de rango de probabilidad (es filtro de entrada, no de salida)
7. Todos los modelos loguean su decisión de venta (`[SELL]` o `[HOLD]`)

### Schema de trades (columnas en orden)
```
id, id_signal, id_modelo, timestamp, equipo_evaluado, tipo_operacion,
liquidez, tokens_adquiridos, cantidad_simulada, cuota_ejecutada,
kelly_aplicado, trigger, resultado_final, id_evento
```

- `equipo_evaluado`: el equipo cuyo token YES se opera
- `tipo_operacion`: `'BUY'` o `'SELL'`
- `id_evento`: FK a la tabla `evento` (permite JOIN BUY↔SELL del mismo partido)

## Cómo Ayudarme

### Al modificar código:
1. **Lee primero** el archivo completo antes de modificar
2. **Cambios pequeños** = ediciones quirúrgicas, no reescrituras
3. **Cambios grandes** = pide confirmación antes
4. **Después de cambios** en core/ o config/ = ejecutar `npx tsc --noEmit`

### Al añadir features:
1. Verificar que no viola las reglas de negocio
2. Consultar `SPORTS_CONFIG` antes de hardcodear cualquier deporte
3. Mantener consistencia con el código existente
4. Actualizar este CLAUDE.md si cambia la arquitectura

### Commits:
```
feat: descripción (nuevas features)
fix: descripción (correcciones)
refactor: descripción (mejoras de código)
docs: descripción (documentación)
```

## Archivos Clave para Entender el Proyecto

Si necesitas contexto profundo, lee en este orden:
1. `src/config/filters.ts` - Reglas de negocio, SPORTS_CONFIG, lógica multi-modelo
2. `src/core/analyzer.ts` - Lógica de Kelly/EV
3. `src/orchestrator.ts` - Flow principal multi-deporte y multi-modelo
4. `src/autopilot.ts` - Scheduler y Sentinel
5. `src/api/theoddsapi.ts` - Cliente del oráculo

## Documentos de Sesión

Resúmenes técnicos con motivación de cada cambio (útiles para TFG):
- `docs/sesion-19-abril-2026.md` - Deduplicación playoffs, mercado de empate, columna trigger, ventanas T-28/T-58
- `docs/sesion-20-abril-2026.md` - Multi-modelo, edge vs bestAsk, liquidez, parámetros Kelly
- `docs/sesion-23-abril-2026.md` - Limpieza de código muerto, archivos obsoletos y dependencias
- `docs/sesion-25-abril-2026.md` - Rediseño tabla trades, eliminación checks globales, rangos y edges ampliados

## Contacto

- **Autor:** Daniel Rey Rostro
- **Propósito:** TFG (Trabajo de Fin de Grado)
