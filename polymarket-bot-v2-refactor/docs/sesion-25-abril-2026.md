# Sesión de desarrollo — 25 de abril de 2026

**Proyecto:** TFG — Bot de trading cuantitativo para Polymarket  
**Autor:** Daniel Rey Rostro  
**Fecha:** 25 de abril de 2026  
**Objetivo:** Rediseño de la tabla `trades`, eliminación de checks globales de ejecución y ajuste de parámetros de modelos.

---

## 1. Rediseño de la tabla `trades`

### Motivación

La tabla anterior almacenaba `equipo_local` y `equipo_visitante`, lo que dificultaba saber qué equipo concreto se había operado en cada trade. Tampoco había forma de distinguir BUYs de SELLs ni de relacionar directamente un trade con su evento sin pasar por la tabla `signals`.

### Cambios

| Columna eliminada | Columna añadida | Posición | Descripción |
|---|---|---|---|
| `equipo_local` | `equipo_evaluado` | 5ª | El equipo cuyo token YES se compra o vende |
| `equipo_visitante` | `tipo_operacion` | 6ª | `'BUY'` o `'SELL'` |
| — | `id_evento` | última | FK directa a la tabla `evento` |

### Impacto en el código

- **`src/db/schema.ts`:** nueva definición de la tabla `trades`
- **`src/api/clob.ts`:** `executeMarketOrder` reemplaza `equipo_local, equipo_visitante` por `equipo_evaluado, id_evento`; deriva `tipo_operacion` del parámetro `side`
- **`src/orchestrator.ts`:** las llamadas BUY y SELL pasan `target.name` e `event.id` en lugar de `home` y `away`

### Migración ejecutada

Script `src/db/migrate-trades-v3.ts`. Transformó 18 trades históricos:
- `equipo_evaluado` derivado del JOIN con `signals.equipo_evaluado`
- `id_evento` derivado del JOIN con `signals.id_evento`
- `tipo_operacion`: `tokens_adquiridos >= 0` → `'BUY'`, `< 0` → `'SELL'`

### Consulta BUY↔SELL por partido

Con `id_evento` disponible directamente en `trades`, relacionar la compra y la venta de un mismo token es un JOIN simple:

```sql
SELECT b.equipo_evaluado, b.cuota_ejecutada AS precio_compra,
       s.cuota_ejecutada AS precio_venta,
       s.cantidad_simulada - b.cantidad_simulada AS pnl_usd
FROM trades b
JOIN trades s ON b.id_evento = s.id_evento
             AND b.equipo_evaluado = s.equipo_evaluado
             AND b.id_modelo = s.id_modelo
             AND b.tipo_operacion = 'BUY'
             AND s.tipo_operacion = 'SELL';
```

---

## 2. Eliminación de checks globales de ejecución

### Situación anterior

El orchestrator imponía dos condiciones globales antes de ejecutar cualquier trade, independientemente del modelo:

```typescript
if (filterResult.passes && kellyResult.ev_positive && kellyResult.cappedKelly > QUALITY_FILTERS.minKelly)
```

Esto significaba que aunque un modelo pasase sus propios filtros, el bot exigía además EV > 0 y Kelly > 0.5% de forma universal.

### Cambio

```typescript
if (filterResult.passes)
```

Cada modelo es ahora completamente autónomo. Los checks de EV y Kelly mínimo son responsabilidad de los filtros del propio modelo (`passesModelFilters`), no del orchestrator.

### Por qué

- Los checks globales contradecían la arquitectura multi-modelo: el `baseline_ev_positivo` ya define `minEdge=0` precisamente para operar con EV ≈ 0, pero el check global lo bloqueaba
- Con los rangos ampliados de probabilidad, señales con prob muy baja o muy alta tienen Kelly naturalmente pequeño, y el check global eliminaba oportunidades válidas según el diseño del modelo

---

## 3. Ajuste de parámetros de modelos

### `conservador_filtrado` (modelo 1, activo)

| Parámetro | Antes | Después |
|-----------|-------|---------|
| `minProbability` | 0.30 (30%) | **0.19 (19%)** |
| `maxProbability` | 0.70 (70%) | **0.81 (81%)** |
| `minEdge` | 0.03 (3%) | **0.02 (2%)** |

### `kelly_variable` (modelo 4, pausado)

| Parámetro | Antes | Después |
|-----------|-------|---------|
| `extremeThresholdLow` | 0.20 (20%) | **0.19 (19%)** |
| `extremeThresholdHigh` | 0.80 (80%) | **0.81 (81%)** |
| `minEdgeNormal` | 0.03 (3%) | **0.02 (2%)** |
| `minEdgeExtreme` | 0.05 (5%) | sin cambio |

Los cambios se aplicaron directamente en la BD (`UPDATE modelo`) y se reflejaron en `src/db/seed.ts` para futuras inicializaciones.

---

## Estado del proyecto tras la sesión

| Archivo | Cambio |
|---------|--------|
| `src/db/schema.ts` | Nueva tabla `trades` |
| `src/api/clob.ts` | Firma de `executeMarketOrder` actualizada |
| `src/orchestrator.ts` | Checks globales eliminados, llamadas BUY/SELL actualizadas |
| `src/db/seed.ts` | Config de `conservador_filtrado` actualizada |
| `src/db/migrate-trades-v3.ts` | Script de migración (ejecutado, mantener como referencia) |
| `CLAUDE.md` | Actualizado a v2.4 |
