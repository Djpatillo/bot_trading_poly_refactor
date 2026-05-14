# Sesión de desarrollo — 14 de mayo de 2026

**Proyecto:** TFG — Bot de trading cuantitativo para Polymarket  
**Autor:** Daniel Rey Rostro  
**Fecha:** 14 de mayo de 2026  
**Objetivo:** Automatizar la obtención del resultado final de todos los partidos registrados en la base de datos para poder calcular métricas de rendimiento del modelo.

---

## 1. Contexto del problema

### Estado de la BD antes de la sesión

Tras semanas de operación en modo `DRY_RUN=true`, la BD acumuló:

| Tabla | Registros | Sin `resultado_final` |
|-------|-----------|----------------------|
| `evento` | 140 | 140 (100%) |
| `trades` | 319 | ~180 con NULL o 'PENDIENTE' |

El campo `evento.resultado_final` ('local' \| 'visitante' \| 'empate') nunca había sido poblado. El campo `trades.resultado_final` ('win' \| 'loss') había sido rellenado parcialmente a mano por el autor para los partidos más recientes, con anotaciones como `'WIN'`, `'LOSS'`, `'PENDIENTE'`, `'BUG(evento lejano)'`, `'BUG(prob imposible)'`, `'REPETIDO'`, etc.

El relleno manual resultaba inviable por dos razones:
1. **Volumen:** 140 eventos × múltiples fuentes = carga de trabajo prohibitiva
2. **Fiabilidad:** margen elevado de error humano en la transcripción de resultados

### Problema de fechas (timezone)

Al comparar las fechas almacenadas en BD con las publicadas en internet, se observaban discrepancias sistemáticas de 1–2 horas. La causa es que la BD almacena `fecha_tipoff` **en UTC**, y España opera en **CEST (UTC+2)** durante primavera/verano.

Ejemplos de conversión:

| Hora almacenada (UTC) | Hora real en España (CEST) | Deporte |
|-----------------------|---------------------------|---------|
| `14:00:00` | 16:00 | EPL (kick-off estándar) |
| `16:30:00` | 18:30 | La Liga (franja tarde) |
| `19:00:00` | 21:00 | La Liga (franja noche) |
| `23:10:00` | 01:10 (día siguiente) | NBA |
| `01:30:00` | 03:30 (día siguiente) | NBA (Pacífico) |

El almacenamiento en UTC es correcto e intencional. Las discrepancias son solo de visualización.

---

## 2. Fuentes de datos para resultados

### ¿Por qué no bastan los IDs de The Odds API?

El campo `id_evento` es el identificador que The Odds API asigna a cada partido. La misma API ofrece un endpoint de resultados:

```
GET /v4/sports/{sport}/scores/?apiKey={key}&daysFrom={1-3}
```

**Limitación crítica:** el parámetro `daysFrom` acepta un máximo de **3 días hacia atrás** en el plan estándar. Con eventos que se remontan al 23 de abril, la cobertura de este endpoint sería ≤ 3/21 días, insuficiente para el backfill histórico.

### Solución de dos fuentes

Se implementó una estrategia de cobertura por capas:

| Prioridad | Fuente | Método de matching | Coste | Cobertura |
|-----------|--------|--------------------|-------|-----------|
| 1ª | The Odds API `/scores` | Por `id_evento` exacto | ~4 créditos/ejecución | Últimos 3 días |
| 2ª | ESPN API pública | Por nombre de equipo + fecha | Gratuita, sin auth | Histórico ilimitado |

La ESPN API es un endpoint público no documentado oficialmente pero estable:
```
https://site.api.espn.com/apis/site/v2/sports/{sport}/{league}/scoreboard?dates=YYYYMMDD
```

Códigos de liga usados:

| Liga en BD | Sport ESPN | League ESPN |
|------------|------------|-------------|
| `NBA` | `basketball` | `nba` |
| `EPL` | `soccer` | `eng.1` |
| `LA_LIGA` | `soccer` | `esp.1` |
| `CHAMPIONS` | `soccer` | `uefa.champions` |

---

## 3. Implementación: `src/scripts/fetch-results.ts`

### Flujo del script

```
1. Consultar BD → todos los eventos con resultado_final IS NULL
2. Filtrar → solo los que tienen fecha_tipoff < ahora (partidos pasados)
3. [Paso 1] The Odds API /scores (daysFrom=3)
      → construye Map<id_evento, resultado>
4. [Paso 2] ESPN API
      → agrupa eventos por (liga, fecha)
      → 1 llamada por grupo (cache en memoria)
      → matching por nombre de equipo normalizado
5. Para cada evento con resultado encontrado:
      → UPDATE evento SET resultado_final = ...
      → UPDATE trades SET resultado_final = ... WHERE id_evento = ev.id
            AND (resultado_final IS NULL OR resultado_final = 'PENDIENTE')
6. Imprimir resumen
```

El script **no sobreescribe** anotaciones manuales existentes (`'WIN'`, `'LOSS'`, `'BUG*'`, `'REPETIDO'`). Solo actualiza filas con `NULL` o `'PENDIENTE'`.

Soporta `--dry-run` para validar sin modificar la BD.

### Ajuste de fecha para NBA

ESPN almacena los partidos con fecha en hora del Este (EDT = UTC−4). Un partido NBA que arranca a las `01:30 UTC` del día 24 es en realidad un partido del día 23 a las `21:30 EDT`. Si se consulta ESPN con la fecha UTC, no se encuentra el partido.

Corrección aplicada:

```typescript
if (liga === 'NBA') {
    d = new Date(dt.getTime() - 4 * 3600 * 1000); // UTC → EDT
}
```

### Normalización de nombres de equipo

ESPN usa nombres de equipo que difieren de los de The Odds API. Se construyó un diccionario de traducción con los 30+ casos identificados. Ejemplos de divergencias encontradas:

| ESPN `displayName` | Nombre en BD (Odds API) |
|--------------------|------------------------|
| `AFC Bournemouth` | `Bournemouth` |
| `Osasuna` | `CA Osasuna` |
| `Athletic Club` | `Athletic Bilbao` |
| `Atlético de Madrid` | `Atlético Madrid` |
| `Elche` | `Elche CF` |
| `Brighton & Hove Albion` | `Brighton and Hove Albion` |
| `Paris Saint-Germain` | `Paris Saint Germain` |
| `Real Oviedo` | `Oviedo` |

El proceso de normalización iterativo fue:
1. Ejecutar el script en `--dry-run`
2. Identificar los "no encontrados"
3. Consultar directamente la ESPN API para la fecha/liga del evento fallido
4. Añadir el mapeo al diccionario
5. Repetir hasta minimizar los no encontrados

### Convención BUY / SELL para `resultado_final`

Para los trades de compra el resultado es directo: gana si el equipo apostado ganó el partido. Para los trades de venta la lógica es inversa: la señal de venta se emite cuando `bestBid > prob_pinnacle + minEdge`, es decir, cuando el mercado **sobrevalora** al equipo. Si ese equipo finalmente pierde, la venta fue correcta (win); si gana, la venta fue un error (loss).

| `tipo_operacion` | `resultado_final = 'win'` si... |
|-----------------|--------------------------------|
| `BUY` | `equipo_evaluado` ganó el partido (o `'Draw'` + empate) |
| `SELL` | `equipo_evaluado` NO ganó el partido |

Implementación:

```typescript
function calcTradeResult(resultado, homeTeam, awayTeam, equipoEvaluado, tipoOp) {
    const equipoGano = (equipoEvaluado === 'Draw')
        ? resultado === 'empate'
        : (resultado === 'local' ? homeTeam : resultado === 'visitante' ? awayTeam : null) === equipoEvaluado;

    return tipoOp === 'BUY'
        ? (equipoGano ? 'win' : 'loss')
        : (equipoGano ? 'loss' : 'win'); // SELL: lógica invertida
}
```

---

## 4. Resultados de la ejecución

### Cobertura global

| Estado | Eventos | % sobre pasados |
|--------|---------|-----------------|
| ✅ Actualizados | 116 | 98.3% |
| ❓ No encontrados | 1 | 0.8% |
| ⏳ En progreso | 1 | 0.8% |
| 🔮 Futuros (omitidos) | 22 | — |
| **Total en BD** | **140** | |

### Breakdown por fuente

| Fuente | Eventos resueltos |
|--------|-------------------|
| ESPN API | ~102 |
| The Odds API `/scores` | 14 |
| **Total** | **116** |

La ESPN API resolvió la gran mayoría del histórico; The Odds API solo cubrió los partidos de los últimos 3 días (que de todas formas habrían sido cubiertos también por ESPN).

### Evento no encontrado

`Bournemouth vs Crystal Palace (EPL | 02/05/2026 14:00:00 UTC)`

Este evento aparece duplicado en la BD: The Odds API registró el mismo partido con dos IDs distintos y fechas distintas (2 mayo y 3 mayo). ESPN solo tiene una entrada (3 mayo, que sí fue procesada correctamente con el ID `ac1ca15f14b1`). El evento del 2 mayo (`e7173ec5e96a`) es un artefacto del Odds API. Su único trade asociado tenía `resultado_final = 'BUG(evento lejano)'` (anotación manual preexistente), por lo que no afecta al análisis.

### Evento en progreso

`Valencia vs Rayo Vallecano (LA_LIGA | 14/05/2026 17:00:00 UTC)`

Partido del día de la sesión, aún no completado en el momento de la ejecución. Se procesará en la siguiente ejecución del script.

---

## 5. Procedimiento de backup previo

Antes de cualquier modificación de la BD se realizó un backup manual:

```bash
# Flush WAL al archivo principal
node -e "new Database('polymarket_bot.sqlite').pragma('wal_checkpoint(FULL)')"

# Copia con timestamp
cp polymarket_bot.sqlite polymarket_bot_backup_20260514_190304.sqlite
```

El archivo `polymarket_bot_backup_20260514_190304.sqlite` permanece en el directorio raíz del proyecto.

---

## 6. Uso del script

```bash
# Ver qué actualizaría sin tocar la BD
npx tsx src/scripts/fetch-results.ts --dry-run

# Actualizar resultados
npx tsx src/scripts/fetch-results.ts
```

El script es **idempotente**: re-ejecutarlo no sobreescribe resultados ya calculados (solo actúa sobre `NULL` y `'PENDIENTE'`). Puede integrarse en el autopilot para cerrar resultados automáticamente al día siguiente de cada partido.

---

## 7. Estado del proyecto tras la sesión

**Versión:** v2.5 (sin cambio de versión — infraestructura de análisis)

| Archivo | Cambio |
|---------|--------|
| `src/scripts/fetch-results.ts` | Script nuevo — obtiene y persiste resultados de partidos |
| `polymarket_bot_backup_20260514_190304.sqlite` | Backup de la BD antes de la escritura masiva |

### Datos disponibles para análisis post-sesión

Con `resultado_final` poblado en eventos y trades, ya es posible calcular:
- **Win rate bruto** por modelo: `COUNT(resultado_final='win') / COUNT(*)`
- **Win rate ajustado**: separando BUY de SELL y excluyendo trades con anotación BUG*
- **EV realizado vs EV esperado**: comparar `ev_calculado` (señal) con el resultado binario real
- **Calibración del oráculo Pinnacle**: ¿la prob implícita predice bien el resultado?
- **Rentabilidad simulada**: aplicar Kelly real sobre los resultados para estimar P&L
- **Análisis por deporte y franja horaria**: comparar cobertura y edge por liga
