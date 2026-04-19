# Contribuciones del Agente IA — Polymarket Trading Bot v2.1 → v2.2

**Proyecto:** TFG — Bot de trading cuantitativo para Polymarket  
**Autor:** Daniel Rey Rostro  
**Agente:** Claude Sonnet 4.6 (Anthropic)  
**Período:** Abril 2026  
**Rama:** `main`

---

## Índice

1. [Fix: Deduplicación de partidos en playoffs NBA](#1-fix-deduplicación-de-partidos-en-playoffs-nba)
2. [Fix: Análisis duplicado por múltiples mercados del mismo partido](#2-fix-análisis-duplicado-por-múltiples-mercados-del-mismo-partido)
3. [Feature: Fecha del evento en logs de consola](#3-feature-fecha-del-evento-en-logs-de-consola)
4. [Feature: Orden garantizado local/visitante](#4-feature-orden-garantizado-localvisitante)
5. [Feature: Mercado de empate en fútbol](#5-feature-mercado-de-empate-en-fútbol)
6. [Feature: Columna trigger para trazabilidad de cronos](#6-feature-columna-trigger-para-trazabilidad-de-cronos)
7. [Fix: Sincronización del presupuesto de API al arrancar](#7-fix-sincronización-del-presupuesto-de-api-al-arrancar)
8. [Fix: Ventanas de análisis ajustadas a publicación de alineaciones](#8-fix-ventanas-de-análisis-ajustadas-a-publicación-de-alineaciones)
9. [Refactor: Simplificación del schema de base de datos](#9-refactor-simplificación-del-schema-de-base-de-datos)

---

## 1. Fix: Deduplicación de partidos en playoffs NBA

**Commit:** `01d9e4f`  
**Archivos modificados:** `src/orchestrator.ts`

### Descripción del problema

Durante los playoffs de la NBA, los mismos dos equipos se enfrentan hasta 7 veces en una serie. The Odds API devuelve todos los encuentros pendientes de la serie en una sola llamada. Por ejemplo, para Cavaliers vs. Raptors puede devolver Game 3, Game 4 y Game 5 como eventos distintos con el mismo `home_team`/`away_team` pero diferente `commence_time` y cuotas.

El orquestador iteraba sobre **todos** los eventos de The Odds API y para cada uno buscaba un match en Polymarket por nombre de equipo. Al haber 3 eventos Cavaliers-Raptors, el mismo mercado de Polymarket se evaluaba 3 veces con cuotas distintas, generando señales inconsistentes y erróneas.

**Evidencia del bug en consola (auditoria del usuario):**
```
Cavaliers: prob. Polymarket 77% → 80% → 93% (3 evaluaciones del mismo partido)
Timberwolves: edge de -42% en la tercera evaluación (surreal)
```

### Solución implementada

Antes del loop de eventos, se aplica una deduplicación por pareja de equipos conservando únicamente el evento con el `commence_time` mínimo (el partido más próximo):

```typescript
const uniqueEventsByPairing = new Map<string, typeof oddsData[0]>();
for (const ev of oddsData) {
    const key = [ev.home_team, ev.away_team].sort().join('|');
    const existing = uniqueEventsByPairing.get(key);
    if (!existing || new Date(ev.commence_time) < new Date(existing.commence_time)) {
        uniqueEventsByPairing.set(key, ev);
    }
}
const eventsToProcess = Array.from(uniqueEventsByPairing.values());
```

### Razonamiento cuantitativo

En un sistema de arbitraje estadístico, operar con cuotas incorrectas (de un Game 5 cuando el mercado abierto es el Game 3) invalida el cálculo de edge e introduce ruido en el Data Lake. El principio de **datos limpios como prerequisito del modelo** exige que cada señal generada corresponda unívocamente a un evento real. La deduplicación por `commence_time` mínimo sigue la lógica operativa: solo tiene sentido evaluar el próximo partido porque es el único que puede generar un trade ejecutable.

---

## 2. Fix: Análisis duplicado por múltiples mercados del mismo partido

**Commit:** `01d9e4f`  
**Archivos modificados:** `src/orchestrator.ts`

### Descripción del problema

Para un mismo partido de NBA, Polymarket expone **múltiples mercados con `condition_id` distintos** dentro del mismo evento:
- Mercado A: pregunta `"Will Cavaliers win?"` → outcomes `["Yes", "No"]`
- Mercado B: pregunta `"Cavaliers vs. Raptors"` → outcomes `["Cavaliers", "Raptors"]`

El guard `evaluatedConditionIdsSport` bloqueaba que se reprocesara el **mismo** `condition_id`, pero como A y B son IDs distintos, ambos pasaban el guard. Resultado: "Cavaliers" se evaluaba dos veces con precios de orderbook distintos (el token del mercado A tiene un libro de órdenes diferente al del mercado B), generando señales duplicadas con precios contradictorios.

### Solución implementada

Se añade un set `evaluatedTeamsForEvent` dentro del loop de evento (se resetea por partido). Registra qué nombres de equipo ya han sido analizados para ese evento concreto:

```typescript
const evaluatedTeamsForEvent = new Set<string>();
// ...
if (evaluatedTeamsForEvent.has(target.name)) {
    console.log(`   ⏭️ ${target.name} ya evaluado en este partido (mercado duplicado)`);
    continue;
}
evaluatedTeamsForEvent.add(target.name);
```

### Razonamiento cuantitativo

El principio de **no duplicación de observaciones** en Data Lakes es fundamental para evitar sesgo en análisis posteriores. Una señal duplicada infla artificialmente la frecuencia de evaluación de un equipo y puede distorsionar métricas de win rate si los dos precios de Polymarket difieren (uno ejecutaría el trade y el otro no). El primer mercado que matchea es el que se utiliza, que en la práctica es el mercado moneyline principal de mayor liquidez.

---

## 3. Feature: Fecha del evento en logs de consola

**Commit:** `01d9e4f`  
**Archivos modificados:** `src/orchestrator.ts`

### Descripción

Se añade la fecha y hora del partido en la línea de match de consola para identificar inequívocamente qué partido se está analizando:

```
⚡ [MATCH NBA] Cavaliers vs Raptors — 18/04/2026, 19:00 ET
```

Antes de este cambio, cuando dos partidos entre los mismos equipos aparecían en el mismo ciclo de escaneo (bug #1), era imposible distinguirlos en los logs. Con la fecha visible el usuario puede correlacionar cada análisis con el calendario real de la competición.

---

## 4. Feature: Orden garantizado local/visitante

**Commit:** `01d9e4f`  
**Archivos modificados:** `src/orchestrator.ts`

### Descripción del problema

Al construir `evaluationTargets`, el orden de los equipos dependía del orden en que Polymarket listaba los outcomes en su API, que no está garantizado. En mercados NBA podía aparecer primero el equipo visitante.

### Solución

Se ordena `evaluationTargets` tras construirlo, garantizando que el equipo local (`home`) siempre aparece primero:

```typescript
evaluationTargets.sort((a, b) => (a.name === home ? -1 : 1));
```

### Razonamiento

La consistencia en el orden de evaluación facilita la auditoría de logs y asegura que el Data Lake tiene entradas ordenadas de forma predecible (local primero, visitante segundo), lo que simplifica queries analíticas posteriores.

---

## 5. Feature: Mercado de empate en fútbol

**Commit:** `c494894`  
**Archivos modificados:** `src/api/gamma.ts`, `src/orchestrator.ts`

### Descripción

Se implementa el análisis del resultado "empate" (X en terminología 1x2) para EPL, La Liga y UCL. Anteriormente el bot solo evaluaba victoria local y visitante, ignorando el tercer outcome del mercado de fútbol.

### Cambios técnicos

**`gamma.ts`** — El filtro regex solo aceptaba mercados del tipo `"Will X win?"`. Se amplía para incluir también mercados que contengan la palabra `draw`:

```typescript
const isWinMarket  = /^Will .+ win(\s+on\s+.+)?\?$/i.test(question);
const isDrawMarket = /\bdraw\b/i.test(question);
if (!isWinMarket && !isDrawMarket) continue;
```

**`orchestrator.ts`** — En el handler de mercados binarios Yes/No, se añade una rama para detectar mercados de empate. La heurística es: si ambos equipos aparecen en la pregunta Y la pregunta contiene "draw", el YES corresponde al empate:

```typescript
} else if (pt1InQuestion && pt2InQuestion && questionLower.includes('draw')) {
    if (realProbs.drawProb === undefined) continue; // guard: solo deportes 1x2
    evaluationTargets.push({
        name: 'Draw',
        prob: realProbs.drawProb,
        tokenId: polyTokens[yesTokenIndex],
        outcome: 'draw'
    });
}
```

### Razonamiento cuantitativo

En fútbol europeo, el empate ocurre aproximadamente el 25-28% de las veces (ligeramente variable según liga y temporada). Ignorar este outcome implica perder ~1/3 del espacio de oportunidades del mercado 1x2. La probabilidad de empate vig-free ya se calculaba (`realProbs.drawProb`) pero nunca se comparaba con el precio de Polymarket. Este cambio completa el análisis del mercado 1x2 tal como lo concibe la teoría de valoración de apuestas deportivas.

El guard `drawProb === undefined` garantiza que este código solo actúa en deportes configurados como `marketType: '1x2'` (fútbol), nunca en NBA o UFC donde no existe el empate.

---

## 6. Feature: Columna `trigger` para trazabilidad de cronos

**Commit:** `b9efee4`  
**Archivos modificados:** `src/db/schema.ts`, `src/core/analyzer.ts`, `src/api/clob.ts`, `src/orchestrator.ts`, `src/autopilot.ts`

### Descripción del problema

Al ejecutarse el autopilot, cuando suenan el crono de NBA (T-28min) o de EPL (T-58min), el orquestador escanea **todos los partidos activos de ese deporte**, no solo el partido que disparó el crono. Sin información de qué crono originó el análisis, era imposible distinguir en la BD si una señal fue generada por el crono del partido correspondiente o como subproducto del escaneo de otro partido.

### Cambios técnicos

Se añade la columna `trigger` (texto nullable) a las tablas `signals` y `trades`. Los valores posibles son:

| Valor | Origen |
|---|---|
| `WINDOW_NBA_T28` | Ventana NBA T-28min |
| `WINDOW_EPL_T58` | Ventana EPL T-58min |
| `WINDOW_LA_LIGA_T58` | Ventana La Liga T-58min |
| `WINDOW_CHAMPIONS_T58` | Ventana UCL T-58min |
| `SENTINEL_EMERGENCY_{sport}` | Emergencia del Sentinel (movimiento >4%) |
| `MANUAL` | Ejecución directa via `npx tsx src/orchestrator.ts` |

El trigger se propaga a través de la cadena completa:
```
autopilot.ts → runOrchestratorCycle(trigger)
             → analyzeAndPersistSignal(trigger) → signals.trigger
             → executeMarketOrder(trigger)       → trades.trigger
```

### Razonamiento para el TFG

Desde la perspectiva del análisis de datos, la columna `trigger` actúa como **variable de estratificación** en el Data Lake. Permite responder preguntas como:
- ¿Las señales generadas por el crono del partido correspondiente tienen mejor edge promedio que las generadas como subproducto?
- ¿El Sentinel detecta ineficiencias de mayor magnitud que los cronos programados?
- ¿Qué franja horaria genera más oportunidades ejecutables?

Estas métricas son valiosas para la Fase 3 (validación estadística con 100+ trades).

---

## 7. Fix: Sincronización del presupuesto de API al arrancar

**Commit:** `18901c2`  
**Archivos modificados:** `src/autopilot.ts`

### Descripción del problema

El sistema tiene dos contadores independientes del presupuesto de llamadas a The Odds API:
1. `dailyCallsUsed` en memoria (autopilot.ts) — se reinicia a 0 al reiniciar el proceso
2. `.theoddsapi_usage.json` en disco (theoddsapi.ts) — persiste entre reinicios

Si el proceso se caía y se relanzaba a las 14:00 habiendo consumido ya 10 de 15 llamadas, el autopilot creía tener 15 disponibles y volvía a lanzar el Job Maestro consumiendo 4 más, superando el límite real.

### Solución

Se añade `syncBudgetFromFile()` que se ejecuta en el arranque del proceso, antes del Job Maestro:

```typescript
function syncBudgetFromFile() {
    const counterFile = path.resolve(__dirname, '../.theoddsapi_usage.json');
    const todayStr = new Date().toISOString().split('T')[0];
    try {
        if (fs.existsSync(counterFile)) {
            const data = JSON.parse(fs.readFileSync(counterFile, 'utf-8'));
            if (data.date === todayStr) {
                dailyCallsUsed = data.count;
                console.log(`📊 [BUDGET] Sincronizado desde disco: ${dailyCallsUsed}/${DAILY_BUDGET} llamadas usadas hoy`);
            }
        }
    } catch (e) { /* fichero corrupto → empieza en 0 */ }
}
```

### Razonamiento

El fichero en disco es la fuente de verdad porque toda llamada HTTP real pasa por `fetchTheOddsApiData()`, que actualiza el fichero. El contador en memoria es derivado. Al sincronizar en el arranque, el sistema es **idempotente respecto a reinicios**: relanzar el proceso en cualquier momento del día produce el mismo comportamiento que si nunca se hubiera caído.

---

## 8. Fix: Ventanas de análisis ajustadas a publicación de alineaciones

**Commit:** `b7fd814`  
**Archivos modificados:** `src/autopilot.ts`

### Descripción

Las ventanas de análisis determinan cuándo el autopilot lanza el orquestador antes de cada partido. El criterio de optimización es **maximizar la información disponible en el momento del análisis** mientras se garantiza suficiente tiempo antes del inicio.

| Deporte | Antes | Después | Razón |
|---|---|---|---|
| NBA | T-40min | T-28min | Alineaciones confirmadas ~T-30min |
| Fútbol (EPL/La Liga/UCL) | T-55min | T-58min | Alineaciones oficiales ~T-60min |

### Razonamiento cuantitativo

La teoría de **información asimétrica en mercados de predicción** establece que el edge máximo existe en la ventana entre la publicación de nueva información relevante (alineaciones, bajas de última hora) y la repricing del mercado por los participantes informados. Pinnacle, como bookmaker sharp, ajusta sus cuotas rápidamente. Polymarket, al ser un mercado de predicción descentralizado, tarda más en incorporar esa información. La ventana óptima es inmediatamente después de que Pinnacle haya repreciado pero antes de que Polymarket lo haya hecho.

---

## 9. Refactor: Simplificación del schema de base de datos

**Commit:** `2c01c3e`  
**Archivos modificados:** `src/db/schema.ts`, `src/db/migrate.ts`, `src/core/analyzer.ts`, `src/api/clob.ts`, `src/api/theoddsapi.ts`, `src/orchestrator.ts`, `src/index.ts`, `src/test-analyzer.ts`, `src/execute-real-order.ts`

### Descripción

Refactorización completa del schema de SQLite para eliminar tablas y columnas no utilizadas en el flujo operativo del bot.

### Tablas eliminadas

| Tabla | Motivo |
|---|---|
| `markets` | Duplicaba información ya disponible en la Gamma API. Su único uso era como FK de `signals`, que ahora referencia `evento` directamente. |
| `bankroll_history` | El tracking de bankroll requiere primero validar el modelo con 100+ trades. Premature optimization para la fase actual (Fase 2: paper trading). |
| `circuit_breaker_logs` | Con el presupuesto sincronizado desde disco (fix #7), el circuit breaker es raramente alcanzado. Los errores HTTP se registran suficientemente en consola. |
| `orderbook_snapshots` | Almacenaba snapshots completos del libro de órdenes en cada consulta. Volumen de datos muy alto con valor analítico bajo en esta fase. El json_raw de la señal ya contenía esta información redundantemente. |

### Columnas eliminadas de `signals`

| Columna | Motivo |
|---|---|
| `market_id` | FK a tabla `markets` eliminada |
| `outcome` | Redundante con `equipo_evaluado` ('Draw', nombre de equipo) |
| `bookmaker_fuente` | Siempre es Pinnacle o un fallback definido en `ORACLE_CONFIG` |
| `overround` | Métrica del oráculo, no del mercado objetivo. Valor diagnóstico bajo en fase de paper trading |
| `liquidez_usd` | Filtro de liquidez aplicado antes de persistir. Si se persiste, ya pasó el filtro |
| `spread` | Ídem |
| `es_ejecutable` | Reemplazado por `trade` (boolean): más directo y sin ambigüedad |
| `razon_no_ejecutable` | Información de diagnóstico disponible en logs de consola |
| `json_raw` | Blob JSON con orderbook completo. Reducía significativamente el rendimiento de escritura |

### Columnas añadidas a `signals`

| Columna | Motivo |
|---|---|
| `equipo_local` | Desnormalización intencional para simplificar queries sin JOIN a `evento` |
| `equipo_visitante` | Ídem |
| `trade` | Boolean que indica si esta señal generó un trade. Reemplaza `es_ejecutable` con semántica más precisa |
| `prob_polymarket` | Renombrada de `cuota_polymarket` para consistencia terminológica |

### Impacto en rendimiento

La eliminación de `json_raw` de `signals` (que almacenaba el orderbook completo como JSON serializado) reduce el tamaño medio de cada escritura de ~2-5KB a ~200 bytes. Con el volumen esperado de 12 señales por partido de fútbol × 4 modelos y múltiples partidos por día, esto representa una reducción significativa en I/O de disco y tiempo de escritura por ciclo de escaneo.

### Cambio en la query de posiciones existentes

La eliminación de `trades.market_id` y `trades.team_name` requirió reescribir la query que comprueba si ya existe una posición abierta para un equipo en un mercado dado:

**Antes:**
```typescript
const existingTrades = await db.select().from(trades).where(
    and(eq(trades.market_id, polyMarket.condition_id), eq(trades.team_name, target.name))
);
```

**Después (JOIN con signals):**
```typescript
const existingTrades = await db
    .select({ tokens_adquiridos: trades.tokens_adquiridos })
    .from(trades)
    .innerJoin(signals, eq(trades.id_signal, signals.id))
    .where(and(eq(signals.id_evento, event.id), eq(signals.equipo_evaluado, target.name)));
```

El guard anti-average-down se mantiene intacto: `tokens_adquiridos > 0` identifica compras (BUY) sin necesidad de la columna `tipo_operacion` eliminada.

---

## Estado del proyecto tras las contribuciones

```
src/
├── api/
│   ├── theodossapi.ts   Sin acceso a BD en circuit breaker
│   ├── gamma.ts         Acepta mercados de empate (draw)
│   └── clob.ts          Sin bankrollHistory, trades simplificado
├── config/
│   └── filters.ts       Sin cambios
├── core/
│   └── analyzer.ts      SignalPayload reducido a 5 campos
├── db/
│   ├── schema.ts        4 tablas (modelo, evento, signals, trades)
│   ├── migrate.ts       Script de migración ejecutado
│   └── index.ts         Sin cambios
├── orchestrator.ts      Deduplicación, empate, trigger, JOIN mejorado
└── autopilot.ts         Sync presupuesto, ventanas T-28/T-58, triggers
```

### Schema actual de la BD

**`signals`** (14 columnas): `id, id_modelo, id_evento, timestamp, equipo_evaluado, equipo_local, equipo_visitante, prob_oddsapi, prob_polymarket, edge, ev_calculado, kelly_sugerido, trigger, trade`

**`trades`** (12 columnas): `id, id_signal, id_modelo, timestamp, equipo_local, equipo_visitante, tokens_adquiridos, cantidad_simulada, cuota_ejecutada, kelly_aplicado, trigger, resultado_final`

**`evento`** (7 columnas): `id, liga, equipo_local, equipo_visitante, fecha_tipoff, resultado_local, resultado_visitante`

**`modelo`** (7 columnas): `id, nombre_estrategia, descripcion_logica, estado, config_json, created_at, updated_at`

---

## Contexto para agente futuro

### Reglas de negocio críticas (invariantes del sistema)
- Oráculo: **siempre Pinnacle**. Nunca DraftKings/FanDuel.
- **Sin Average Down**: `maxPositionsPerMarket = 1`. Hardcodeado, no tocar.
- Rango de probabilidad operativo: **30%-70%**.
- Edge mínimo: **3%**.
- Kelly fraccional: **25%** con cap del **3% del bankroll**.
- Guard anti-live: no operar si el partido ya comenzó.

### Próximas fases pendientes
- **Fase 2**: Sistema de paper trading (registro de resultados reales en `trades.resultado_final`)
- **Fase 3**: Validación estadística con 100+ trades
- **Fase 4**: Documentación TFG

### Archivos clave para entender el sistema
1. `src/config/filters.ts` — Reglas de negocio y configuración de deportes
2. `src/core/analyzer.ts` — Cálculo Kelly y persistencia de señales
3. `src/orchestrator.ts` — Loop principal multi-deporte
4. `src/autopilot.ts` — Scheduler y Sentinel
5. `src/api/theoddsapi.ts` — Cliente del oráculo (Pinnacle)
