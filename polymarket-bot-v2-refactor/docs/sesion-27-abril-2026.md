# Sesión de desarrollo — 27 de abril de 2026

**Proyecto:** TFG — Bot de trading cuantitativo para Polymarket  
**Autor:** Daniel Rey Rostro  
**Fecha:** 27 de abril de 2026  
**Objetivo:** Consolidación del sistema de modelos, mejora de la trazabilidad de triggers y ampliación del presupuesto de API.

---

## 1. Consolidación a 2 modelos operativos

### Motivación

El sistema arrancó con 4 modelos de ejecución paralelos: `conservador_filtrado`, `baseline_ev_positivo`, `agresivo_alto_edge` y `kelly_variable`. La premisa era que cada modelo capturaba un subconjunto distinto de señales según sus filtros.

Sin embargo, `conservador_filtrado` y `agresivo_alto_edge` son **subconjuntos filtrables** de `baseline_ev_positivo`:

- *Conservador*: equivale a `baseline` filtrado por `prob BETWEEN 0.19 AND 0.81 AND edge >= 0.02`
- *Agresivo*: equivale a `baseline` filtrado por `edge >= 0.05`

Mantenerlos como modelos de ejecución independientes generaba registros duplicados en `signals` y `trades` para las mismas oportunidades de mercado, sin añadir información nueva. Para el análisis del TFG estos subconjuntos se pueden reproducir en cualquier momento con una consulta SQL sobre los datos de `baseline`.

`kelly_variable` es el único modelo que **no se puede replicar por filtrado** posterior: aplica fracciones de Kelly distintas según la zona de probabilidad del evento, lo que produce tamaños de posición distintos que no se pueden derivar retroactivamente de los datos de `baseline`.

### Cambios

- `conservador_filtrado` y `agresivo_alto_edge` → `estado = 'archivado'`
- `baseline_ev_positivo` → `estado = 'activo'` (modelo principal)
- `kelly_variable` → conservado en `estado = 'pausado'` (shadow trades)

El orquestador ahora filtra `estado !== 'archivado'` al cargar modelos, por lo que los modelos archivados no generan señales ni trades en ningún ciclo de escaneo.

### Consultas de post-filtrado para el TFG

```sql
-- Señales equivalentes al modelo conservador_filtrado
SELECT * FROM signals
WHERE id_modelo = 1  -- baseline
  AND prob_oddsapi BETWEEN 0.19 AND 0.81
  AND edge >= 0.02;

-- Señales equivalentes al modelo agresivo_alto_edge
SELECT * FROM signals
WHERE id_modelo = 1  -- baseline
  AND edge >= 0.05;
```

### Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `src/db/seed.ts` | Reducido a 2 modelos: `baseline_ev_positivo` (activo) y `kelly_variable` (pausado) |
| `src/orchestrator.ts` | Filtro `estado !== 'archivado'` al cargar modelos; header limpiado de valores legacy |
| `src/db/migrate-models-v4.ts` | Script de migración (archivar 2 modelos, activar baseline, insertar kelly_variable) |
| `CLAUDE.md` | Actualizado a v2.5 |

---

## 2. Distinción de trigger directo vs colateral

### Motivación

El autopilot programa ventanas de escaneo para partidos concretos: cuando "Real Madrid vs Barcelona" tiene kickoff a las 21:00, se programa un job a las 20:02 (T-58min). Cuando ese job se ejecuta, el orquestador escanea **todos los partidos activos de La Liga**, no solo el partido objetivo.

Si durante ese scan se detecta una oportunidad en "Atletico vs Sevilla" (con kickoff a las 22:00), el trade se registraba con trigger `WINDOW_LA_LIGA_T58`, exactamente igual que el trade del partido objetivo. Esto impide distinguir en análisis posterior si una oportunidad fue capturada en su ventana óptima o como efecto colateral de un scan para otro partido.

### Implementación

En el orquestador, para cada evento procesado, se calcula un `effectiveTrigger` específico:

```typescript
let effectiveTrigger = trigger;
const windowOffsetMatch = trigger.match(/^WINDOW_.+_T(\d+)$/);
if (windowOffsetMatch) {
    const windowOffsetMin = parseInt(windowOffsetMatch[1]);
    const minutesUntilEvent = hoursUntilEvent * 60;
    if (Math.abs(minutesUntilEvent - windowOffsetMin) > 20) {
        effectiveTrigger = `${trigger}_SCAN`;
    }
}
```

Si el trigger es una ventana programada y el partido que se está evaluando **no** tiene su kickoff cerca del offset de esa ventana (±20 minutos de tolerancia), se sufija con `_SCAN`.

### Ejemplos

| Partido | Minutos hasta kickoff | Trigger guardado |
|---------|-----------------------|-----------------|
| Real Madrid vs Barcelona | 58 min | `WINDOW_LA_LIGA_T58` |
| Atletico vs Sevilla | 118 min | `WINDOW_LA_LIGA_T58_SCAN` |
| Valencia vs Getafe | 65 min | `WINDOW_LA_LIGA_T58` (dentro de ±20min) |

La tolerancia de ±20 minutos cubre el agrupamiento de ventanas: si dos partidos de La Liga tienen kickoffs separados por menos de 40 minutos, sus ventanas T-58 se consideran equivalentes y ambos son "directos" respecto a ese scan. Partidos más alejados en el tiempo son colaterales.

### Uso en análisis

```sql
-- Solo trades en ventana óptima (directo)
SELECT * FROM trades WHERE trigger NOT LIKE '%_SCAN';

-- Solo trades colaterales
SELECT * FROM trades WHERE trigger LIKE '%_SCAN';
```

### Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `src/orchestrator.ts` | Cálculo de `effectiveTrigger` por evento; propagado a señales y trades |

---

## 3. `kelly_variable` — edge mínimo 0% en ambas zonas

### Motivación

Antes de este cambio, `kelly_variable` tenía umbrales de edge mínimo en su configuración:
- Zona central (19–81%): `minEdgeNormal = 2%`
- Zona extrema (<19% o >81%): `minEdgeExtreme = 5%`

Esto descartaba señales con edge positivo pero inferior al umbral, perdiendo datos. Dado que el análisis de rentabilidad por zona de probabilidad se realizará como post-filtrado, no tiene sentido filtrar en tiempo de ejecución. El modelo debe registrar **todas** las señales con EV positivo para que los filtros analíticos operen sobre el conjunto completo.

### Cambio

| Parámetro | Antes | Después |
|-----------|-------|---------|
| `minEdgeNormal` | 0.02 (2%) | **0** |
| `minEdgeExtreme` | 0.05 (5%) | **0** |

La diferencia entre `baseline_ev_positivo` y `kelly_variable` queda reducida a lo esencial: la **fracción de Kelly aplicada** según la zona de probabilidad.

| Modelo | Zona | Kelly | Cap bankroll |
|--------|------|-------|-------------|
| `baseline_ev_positivo` | todas | 50% fijo | sin límite |
| `kelly_variable` | central (19–81%) | 50% | 3% |
| `kelly_variable` | extrema (<19% o >81%) | 25% | 3% |

### Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `src/db/seed.ts` | `minEdgeNormal` y `minEdgeExtreme` a 0 |
| `src/db/migrate-models-v5.ts` | Script de migración para actualizar config en BD existente |

---

## 4. Ampliación del presupuesto de llamadas a The Odds API

### Motivación

El plan de The Odds API se reinicia el 27 de abril. Con el sistema multi-deporte y el Sentinel de emergencias, el presupuesto anterior (15 llamadas/día, 3 de emergencia) resultaba ajustado, especialmente en días con jornadas completas de múltiples ligas simultáneas.

### Cambio

| Parámetro | Antes | Después |
|-----------|-------|---------|
| `DAILY_BUDGET` | 15 | **25** |
| `EMERGENCY_BUDGET` | 3 | **10** |
| `MAX_API_CALLS_PER_DAY` (.env) | 15 (default) | **25** |

El circuit breaker en `theoddsapi.ts` lee `MAX_API_CALLS_PER_DAY` del entorno. Al no estar definido explícitamente en `.env`, usaba el default de 15, creando una inconsistencia con el autopilot. Ahora ambas capas de protección están sincronizadas en 25.

### Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `src/autopilot.ts` | `DAILY_BUDGET = 25`, `EMERGENCY_BUDGET = 10` |
| `.env` | `MAX_API_CALLS_PER_DAY=25` (no versionado) |

---

## Estado del proyecto tras la sesión

**Versión:** v2.5

| Archivo | Estado |
|---------|--------|
| `src/orchestrator.ts` | Modelos archivados excluidos; `effectiveTrigger` por evento |
| `src/autopilot.ts` | Budget 25/10 |
| `src/db/seed.ts` | 2 modelos operativos |
| `src/db/migrate-models-v4.ts` | Ejecutar para consolidar modelos en BD existente |
| `src/db/migrate-models-v5.ts` | Ejecutar para actualizar edge de `kelly_variable` en BD existente |
| `CLAUDE.md` | Actualizado a v2.5 |

### Pendiente de ejecutar en BD

```bash
npx tsx src/db/migrate-models-v4.ts
npx tsx src/db/migrate-models-v5.ts
```
