# Sesión de desarrollo — 29 de abril de 2026

**Proyecto:** TFG — Bot de trading cuantitativo para Polymarket  
**Autor:** Daniel Rey Rostro  
**Fecha:** 29 de abril de 2026  
**Objetivo:** Reincorporación de modelos archivados, ajuste de edges mínimos y corrección de display en consola.

---

## 1. Reincorporación de `conservador_filtrado` y `agresivo_alto_edge`

### Motivación

En la sesión anterior (27/04) se archivaron estos dos modelos bajo la premisa de que sus estrategias eran replicables como post-filtrado sobre los datos de `baseline_ev_positivo`. Sin embargo, esta premisa es incorrecta por una razón fundamental:

**El anti-average-down opera por `id_modelo + id_evento + equipo_evaluado`.**

Si `baseline` ejecuta un trade a 0.1% de edge, ese modelo bloquea el partido para siempre. Un modelo independiente con `minEdge=1.25%` no habría entrado al 0.1% — y sí entraría cuando el edge llegara al 1.25%. Esto produce secuencias de trades completamente distintas que no se pueden derivar retroactivamente filtrando los datos de baseline.

Los modelos deben ser ejecutores independientes para que sus datos sean válidos. El post-filtrado SQL solo sirve para análisis descriptivo, no para replicar la lógica de ejecución.

### Cambio

- `conservador_filtrado` → `estado = 'pausado'` (shadow)
- `agresivo_alto_edge` → `estado = 'pausado'` (shadow)

### Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `src/db/migrate-models-v6.ts` | Restaura estado='pausado' en los dos modelos archivados |
| `src/db/seed.ts` | Vuelve a incluir los 4 modelos para instalaciones futuras |

---

## 2. Ajuste de edges mínimos

### Motivación

Con el sistema de 4 modelos operativo y el propósito de recoger datos diferenciados, se ajustaron los umbrales de edge para establecer una escalera de selectividad entre modelos:

| Modelo | Edge anterior | Edge nuevo |
|--------|--------------|------------|
| `baseline_ev_positivo` | 0% | 0% (sin cambio) |
| `conservador_filtrado` | 2% | **1.25%** |
| `agresivo_alto_edge` | 5% | **2.50%** |
| `kelly_variable` (central) | 0% | **1.25%** |
| `kelly_variable` (extremo) | 0% | **1.25%** |

### Lógica de la escalera

Con estos umbrales, cada trade registrado en un modelo más restrictivo es genuinamente una oportunidad de mayor calidad, no simplemente un subconjunto casual de baseline:

```
baseline       → edge ≥ 0%     (todo EV+)
conservador    → edge ≥ 1.25%  (filtro medio)
agresivo       → edge ≥ 2.50%  (solo alto edge)
kelly_variable → edge ≥ 1.25%  (mismo umbral, distinto sizing)
```

### Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `src/db/migrate-models-v7.ts` | Actualiza config_json de los 3 modelos en BD |
| `src/db/seed.ts` | Refleja nuevos edges para instalaciones futuras |

---

## 3. Corrección de display del edge mínimo en consola

### Problema

El mensaje de rechazo en `passesModelFilters` usaba `.toFixed(0)` para mostrar el umbral del edge:

```typescript
// Antes
`Edge insuficiente: ${(edge * 100).toFixed(2)}% < ${(effectiveMinEdge * 100).toFixed(0)}%`
```

Esto causaba redondeos engañosos:
- `1.25.toFixed(0)` → `"1"` → la consola mostraba `< 1%`
- `2.50.toFixed(0)` → `"3"` → la consola mostraba `< 3%`

Los valores en BD eran correctos, pero la visualización hacía imposible verificar la configuración real del bot desde la consola.

### Corrección

```typescript
// Después
`Edge insuficiente: ${(edge * 100).toFixed(2)}% < ${(effectiveMinEdge * 100).toFixed(2)}%`
```

Ahora la consola muestra los umbrales reales:
- `Edge insuficiente: 0.04% < 1.25%`
- `Edge insuficiente: 1.93% < 1.25%`

### Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `src/config/filters.ts` | `.toFixed(0)` → `.toFixed(2)` en el mensaje de rechazo por edge |

---

## 4. Aclaraciones sobre el comportamiento en consola

### Orden de los modelos en el output

Los modelos se procesan en orden de ID. `conservador_filtrado` tiene id=1 y se procesa antes que `baseline_ev_positivo` (id=2). Como no es el modelo activo, `analyzeAndPersistSignal` corre con `verbose=false` y no imprime el bloque 🧠.

Resultado: el log de `conservador_filtrado` aparece **antes** del bloque 🧠, no después como los demás modelos. Es visualmente confuso pero correcto:

```
   🔍 Evaluando: Burnley (13.9% prob real)
      [conservador_filtrado] ⏭️ Prob muy baja: 13.9% < 19%   ← ANTES del 🧠

🧠 --- ANALIZADOR CUANTITATIVO ---                            ← baseline imprime aquí
   ...
      [baseline_ev_positivo ★] ⏭️ Ya existe posición...
      [agresivo_alto_edge] ⏭️ Edge insuficiente...
      [kelly_variable] ⏭️ Edge insuficiente...
```

### Por qué Burnley (1.93% edge) no genera trade en conservador

Burnley tenía prob=13.9%, por debajo del `minProbability=19%` de conservador. El filtro de probabilidad rechaza la señal antes de evaluar el edge. Es comportamiento correcto dado el diseño del modelo.

---

## Estado del proyecto tras la sesión

**Versión:** v2.5 (sin cambio de versión — ajustes de configuración y corrección de bug de display)

| Modelo | Estado | Edge mín | Rango prob |
|--------|--------|----------|------------|
| `baseline_ev_positivo` | ★ activo | 0% | sin límite |
| `conservador_filtrado` | 🟡 shadow | 1.25% | 19–81% |
| `agresivo_alto_edge` | 🟡 shadow | 2.50% | sin límite |
| `kelly_variable` | 🟡 shadow | 1.25% | sin límite (Kelly variable) |

| Archivo | Cambio |
|---------|--------|
| `src/config/filters.ts` | Fix display toFixed(2) |
| `src/db/seed.ts` | 4 modelos con edges actualizados |
| `src/db/migrate-models-v6.ts` | Restaurar modelos archivados |
| `src/db/migrate-models-v7.ts` | Ajuste de edges |
