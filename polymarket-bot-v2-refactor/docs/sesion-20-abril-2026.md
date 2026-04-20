# Sesión de desarrollo — 20 de abril de 2026

**Proyecto:** Bot de trading cuantitativo para Polymarket (TFG)
**Rama:** `main`
**Commits del día:** `5ed52cd` → `5debe05` → `68ea996` → `8f28eb7`

---

## Contexto de partida

Al inicio de la sesión el sistema tenía la siguiente arquitectura base:

- **Oráculo:** Pinnacle via The Odds API
- **Deportes activos:** NBA, EPL, La Liga, Champions League
- **BD:** 4 tablas — `modelo`, `evento`, `signals`, `trades`
- **Modelos:** 4 modelos definidos en BD, todos con Kelly 25% fraccional
- **Problema detectado:** la ejecución de trades solo ocurría para el modelo activo (ID 1); los modelos pausados generaban señales pero no trades

---

## Cambio 1 — Trades para todos los modelos (`5ed52cd`)

### Qué se cambió

`src/orchestrator.ts`

Antes, el orquestador usaba variables acumuladoras (`activeSignalId`, `activeKellyResult`, `activeFilterPasses`, `activeCurrentPositions`, `activeBalanceTokens`) que solo capturaban el estado del modelo activo. La lógica de BUY y SELL se ejecutaba **fuera** del bucle de modelos, usando únicamente esos valores del modelo activo.

Después, la ejecución de trade (BUY + SELL + anti-average-down) se movió **dentro** del bucle `for (const modeloRow of todosLosModelos)`. Cada modelo comprueba sus propias posiciones con la condición:

```typescript
.where(and(
    eq(signals.id_evento, event.id),
    eq(signals.equipo_evaluado, target.name),
    eq(signals.id_modelo, modeloRow.id)   // ← nuevo filtro
))
```

Se añadió el guard `canExecuteTrade`:

```typescript
const canExecuteTrade = isDryRun || isActiveModel;
```

- **En `DRY_RUN=true`** (paper trading): los 4 modelos ejecutan trades simulados → se guardan en BD
- **En `DRY_RUN=false`** (real): solo el modelo activo envía órdenes reales; los pausados solo generan señales

Los modelos pausados que ejecutarían un trade en DRY_RUN loguean `🟡 [SHADOW BUY]` para distinguirlos visualmente del `🚨 [BUY]` del modelo activo.

### Motivación desde la ciencia de datos

El objetivo del sistema multi-modelo es el **backtesting prospectivo paralelo**: todos los modelos observan el mismo flujo de datos de mercado en tiempo real y toman decisiones según sus propias reglas. Cuando haya suficiente muestra (objetivo: 100+ trades), se podrá comparar el rendimiento de cada estrategia contra el mismo benchmark temporal.

Sin este cambio, los modelos pausados acumulaban señales pero no trades, lo que hacía imposible calcular métricas de rendimiento reales (P&L, win rate, Sharpe ratio) para cada estrategia. La señal sola no es suficiente porque no captura el tamaño de la posición ni el precio de ejecución.

Adicionalmente, la comprobación de posiciones por `id_modelo` corrige un bug implícito: sin ese filtro, si el modelo 1 ya tenía una posición abierta, el modelo 2 también la veía como ocupada y bloqueaba su entrada, mezclando historiales de posiciones entre estrategias independientes.

### Modelo 4 — `kelly_variable`

Durante la sesión se identificó que la BD contenía un cuarto modelo (`kelly_variable`, ID 4) que no estaba en el `seed.ts`. Fue añadido manualmente el 12/04/2026. Su configuración implementa **Kelly dinámico según zona de probabilidad**:

- Zona central (20%–80%): Kelly 25%, edge mínimo 3%
- Zona extrema (<20% o >80%): Kelly 15%, edge mínimo 5%

La lógica es que en los extremos de probabilidad la estimación del oráculo es menos fiable (mayor incertidumbre epistémica), por lo que se exige más evidencia (edge mayor) y se apuesta menos (Kelly reducido).

---

## Cambio 2 — Edge calculado contra bestAsk (`5debe05`)

### Qué se cambió

`src/orchestrator.ts` (2 líneas)

```typescript
// Antes
const edge = target.prob - ob.midpoint;
// analyzeAndPersistSignal(..., ob.midpoint, ...)

// Después
const edge = target.prob - ob.bestAsk;
// analyzeAndPersistSignal(..., ob.bestAsk, ...)
```

### Motivación desde la ciencia de datos

El **edge** es la ventaja esperada respecto al precio justo del mercado:

```
edge = prob_real (Pinnacle) − precio_entrada (Polymarket)
```

El midpoint `(bestAsk + bestBid) / 2` es la estimación del precio justo del mercado, pero **no es el precio que pagas al entrar**: pagas el `bestAsk`. Calcular el edge contra el midpoint introduce un sesgo optimista sistemático igual a la mitad del spread.

Ejemplo con spread del 4%:
- `midpoint = 0.50`, `bestAsk = 0.52`, `prob_real = 0.54`
- **Edge contra midpoint:** 0.54 − 0.50 = **+4%** → señal de compra
- **Edge contra bestAsk:** 0.54 − 0.52 = **+2%** → por debajo del umbral mínimo del 3%

La primera métrica habría generado una señal falsa. Calcular contra el `bestAsk` elimina este sesgo y garantiza que el edge medido equivale al beneficio real esperado si se ejecuta la orden.

El criterio de Kelly también se recalcula con `bestAsk` como precio de referencia. La fórmula de Kelly usa el precio para derivar el multiplicador de beneficio `b = (1/precio) − 1`. Con un precio más alto (bestAsk), `b` es menor → Kelly recomienda una posición más pequeña, lo que es correcto porque el margen de beneficio neto es menor.

---

## Cambio 3 — Eliminar `maxSpread`, añadir columna `liquidez` a trades (`68ea996`)

### Qué se cambió

**`src/config/filters.ts`:**
- Eliminado `maxSpread: 0.05` de `QUALITY_FILTERS`
- Eliminado `maxSpread?: number` de la interfaz `ModelConfig`
- Eliminado el parámetro `spread` y su check de `passesModelFilters` y `passesQualityFilters`

**`src/db/schema.ts`:**
- Añadida columna `liquidez REAL NOT NULL DEFAULT 0` en la tabla `trades`, entre `equipo_visitante` y `tokens_adquiridos`

**`src/api/clob.ts`:**
- Añadido parámetro `liquidez: number` a `executeMarketOrder`
- Columna incluida en ambos inserts (DRY_RUN y real)

**`src/db/migrate-add-liquidez.ts`:**
- Script de migración manual (better-sqlite3) que recrea la tabla `trades` con la nueva columna en la posición correcta. Los trades existentes se migran con `liquidez = 0`.

### Motivación — Eliminación de maxSpread

El filtro `maxSpread` era una corrección implícita al problema del edge calculado contra el midpoint (Cambio 2). Una vez que el edge se calcula directamente contra el `bestAsk`, el spread ya no distorsiona la medición: el precio de entrada real ya está incorporado en el cálculo.

Mantener `maxSpread` después del Cambio 2 sería redundante y potencialmente eliminatorio: rechazaría mercados perfectamente operables donde el edge real (vs bestAsk) es positivo pero el spread es mayor al 5%.

El filtro de liquidez mínima (`minLiquidityUsd: 500`) cubre de forma más directa y precisa el riesgo de mercados poco profundos.

### Motivación — Columna liquidez en trades

Registrar la liquidez disponible en el momento de cada trade permite análisis posteriores:

- **Análisis de slippage:** correlacionar si trades con baja liquidez tuvieron peores precios de ejecución reales
- **Calibración del filtro:** determinar empíricamente qué umbral de liquidez mínima maximiza el ratio rendimiento/rechazo
- **Detección de sesgos de selección:** si los trades del modelo 2 (sin filtro de liquidez) tienden a ejecutarse en mercados menos líquidos, esto debe reflejarse en sus métricas

---

## Cambio 4 — Actualización de parámetros de los 4 modelos (`8f28eb7`)

### Qué se cambió

Actualización directa de `config_json` en la tabla `modelo` y reflejo en `src/db/seed.ts`.

| Modelo | Parámetro | Antes | Después |
|--------|-----------|-------|---------|
| 1 `conservador_filtrado` | `kellyFraction` | 0.25 | **0.50** |
| 2 `baseline_ev_positivo` | `kellyFraction` | 0.25 | **0.50** |
| 2 `baseline_ev_positivo` | `maxPositionPercent` | 0.03 | **1.00** (sin límite) |
| 2 `baseline_ev_positivo` | `minEdge` | 0.00 | **0.005** |
| 3 `agresivo_alto_edge` | `kellyFraction` | 0.25 | **0.50** |
| 4 `kelly_variable` | `kellyFractionNormal` | 0.25 | **0.50** |
| 4 `kelly_variable` | `kellyFractionExtreme` | 0.15 | **0.25** |

### Motivación desde la ciencia de datos

**Subida de Kelly al 50% (modelos 1, 3, 4 central):**

El Kelly fraccional al 25% era una decisión heredada del diagnóstico post-mortem de v1.0, donde el Full Kelly había resultado demasiado agresivo dado un oráculo deficiente (DraftKings) y edges inflados. Con el oráculo cambiado a Pinnacle y el edge ahora calculado contra bestAsk (más conservador), la estimación de probabilidades es más fiable. Doblar la fracción de Kelly al 50% aumenta el sizing medio sin abandonar la protección del Kelly fraccional.

El criterio de Kelly al 100% maximiza el crecimiento geométrico del capital a largo plazo pero asume que la estimación de probabilidades es perfecta. Al 50%, se cede la mitad del crecimiento óptimo a cambio de mayor robustez ante errores de estimación (modelo de half-Kelly como balance entre crecimiento y drawdown).

**Modelo 2 sin cap de bankroll (`maxPositionPercent: 1.0`):**

El modelo 2 (`baseline_ev_positivo`) es un benchmark sin restricciones de gestión de riesgo. Su función es medir cuánto EV+ puro existe en el mercado sin ningún filtro externo, para cuantificar el coste de oportunidad de los filtros del modelo 1. Eliminar el cap permite que el Kelly fraccional dicte el sizing sin techo, que es el comportamiento teóricamente correcto para un modelo de benchmark puro.

**Modelo 2 — edge mínimo 0.5% en lugar de 0%:**

Edge = 0% exacto implica que Pinnacle y Polymarket están perfectamente alineados en ese instante — situación técnicamente posible pero que en la práctica suele indicar ruido de medición (latencia entre la consulta al oráculo y la consulta al orderbook). Un umbral de 0.5% filtra este ruido sin descartar oportunidades reales, que típicamente tienen edges de 3-10%.

---

## Estado del sistema al cierre de la sesión

### Parámetros activos por modelo

| Modelo | Estado | Kelly | Cap bankroll | Edge mín | Prob |
|--------|--------|-------|-------------|----------|------|
| 1 `conservador_filtrado` | activo | 50% | 3% | 3% | 30–70% |
| 2 `baseline_ev_positivo` | pausado | 50% | sin límite | 0.5% | sin límite |
| 3 `agresivo_alto_edge` | pausado | 50% | 3% | 5% | sin límite |
| 4 `kelly_variable` (central) | pausado | 50% | 3% | 3% | 20–80% |
| 4 `kelly_variable` (extrema) | pausado | 25% | 3% | 5% | <20% o >80% |

### Schema de trades (columnas en orden)

```
id, id_signal, id_modelo, timestamp, equipo_local, equipo_visitante,
liquidez, tokens_adquiridos, cantidad_simulada, cuota_ejecutada,
kelly_aplicado, trigger, resultado_final
```

### Lógica de ejecución

1. Por cada partido matcheado, para cada equipo/resultado evaluado, se ejecuta el bucle de los 4 modelos
2. Cada modelo comprueba sus propias posiciones abiertas (`id_modelo` + `id_evento` + `equipo_evaluado`)
3. Edge = `prob_pinnacle − bestAsk` (precio real de entrada)
4. `passesModelFilters` evalúa probabilidad, edge, EV, Kelly, liquidez, anti-average-down
5. En `DRY_RUN=true`: todos los modelos que pasan filtros generan un trade simulado en BD
6. En `DRY_RUN=false`: solo el modelo activo (estado='activo') envía órdenes reales

### Archivos clave modificados hoy

| Archivo | Cambio |
|---------|--------|
| `src/orchestrator.ts` | Trades por modelo, edge vs bestAsk, eliminar spread |
| `src/config/filters.ts` | Eliminar maxSpread de QUALITY_FILTERS, ModelConfig y passesModelFilters |
| `src/db/schema.ts` | Columna `liquidez` en tabla trades |
| `src/api/clob.ts` | Parámetro `liquidez` en executeMarketOrder |
| `src/db/seed.ts` | Nuevos parámetros Kelly/edge de los 3 modelos del seed |
| `src/db/migrate-add-liquidez.ts` | Script de migración para columna liquidez |

### Pendiente

- Fase 2: Sistema de paper trading con métricas (P&L, win rate, Sharpe ratio por modelo)
- Fase 3: Validación estadística con 100+ trades por modelo
- Análisis de correlación liquidez vs slippage una vez acumulados datos reales
