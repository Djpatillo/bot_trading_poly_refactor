# Fix: Mercados Binarios Yes/No en Fútbol

## Problema

Al ejecutar el primer smoke test del orquestador, el matching de fútbol (La Liga) detectó correctamente el partido **Atlético Madrid vs Barcelona** en Polymarket, pero falló al intentar asignar tokens a cada equipo:

```
⚠️ No se pudo emparejar outcomes. Saltando.
```

## Causa Raíz

El código asumía que `polyOutcomes` contendría los nombres de los equipos, como ocurre en NBA:

```json
["Boston Celtics", "Miami Heat"]
```

Pero Polymarket estructura los mercados de fútbol como mercados binarios:

```json
["Yes", "No"]
```

Esto significa que `findIndex` no encontraba ningún nombre de equipo en los outcomes, y el mercado se descartaba.

## Por qué No es Evaluable el Lado "No"

El token NO en un mercado "¿Ganará el Atlético al Barça?" representa:
- Atlético NO gana → puede ser **empate** o **victoria del Barça**

Esto hace que el lado NO sea matemáticamente ambiguo. No se puede asignar directamente la probabilidad del equipo visitante al token NO. Por tanto, **solo se evalúa el token YES**.

## Solución

Se añade detección de mercado binario (Yes/No) antes del outcome mapping:

```typescript
const isBinaryMarket = polyOutcomes.length === 2 &&
    outcomesLower.includes('yes') && outcomesLower.includes('no');
```

Para mercados binarios, se determina a qué equipo corresponde el token YES buscando cuál equipo aparece primero en el enunciado de la pregunta de Polymarket. Por convención, la pregunta suele ser "¿Ganará **[equipo]** a [rival]?" donde el equipo destacado es al que corresponde el YES.

Si no se puede determinar el equipo del YES, el mercado se descarta con log de advertencia.

Para mercados con nombres de equipo como outcomes (NBA), el comportamiento previo se mantiene sin cambios.

## Resultado del Smoke Test

| Deporte | Eventos Pinnacle | Matches Polymarket | Señales generadas |
|---------|------------------|--------------------|-------------------|
| NBA | 9 | 9 | 18 |
| EPL | 20 | 0 | 0 |
| La Liga | 20 | 1 | pendiente fix |

### EPL — 0 Matches

No se encontraron mercados EPL activos en Polymarket durante el smoke test (1 abril 2026). Posibles causas:
- Jornada sin partidos en la fecha de prueba
- Polymarket no tiene creados los mercados aún
- Nombres de equipos no superan el fuzzy match

Es un comportamiento seguro (sin trades incorrectos). Se monitorizará en los siguientes scans.

### NBA — Funcionando

18 señales guardadas en el Data Lake con todos los campos del anteproyecto (`id_evento`, `id_modelo`, `es_ejecutable`, `razon_no_ejecutable`). Ninguna señal superó los filtros en esta ejecución — comportamiento correcto, el mercado NBA estaba eficiente ese día (edges < 3%).

## Archivos Modificados

- `src/orchestrator.ts` — Detección de mercados binarios y asignación de tokens
