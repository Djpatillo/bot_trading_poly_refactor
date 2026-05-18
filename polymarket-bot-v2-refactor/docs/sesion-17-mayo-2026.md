# Sesión de desarrollo — 17 de mayo de 2026

**Proyecto:** TFG — Bot de trading cuantitativo para Polymarket  
**Autor:** Daniel Rey Rostro  
**Fecha:** 17 de mayo de 2026  
**Objetivo:** Construir un pipeline reproducible y libre de sesgos para etiquetar el resultado final de cada trade, habilitando el cálculo de métricas de rendimiento del modelo.

---

## 1. Problema: etiquetado manual como fuente de sesgo

### Situación de partida

La tabla `trades` acumulaba 342 registros. El campo `resultado_final` había sido rellenado parcialmente a mano durante las semanas de operación, produciendo un conjunto de etiquetas heterogéneo:

| Valor en BD | Origen | Problema |
|-------------|--------|----------|
| `'WIN'` / `'LOSS'` | Manual | Mayúsculas, convención no documentada |
| `'PENDIENTE'` | Manual | String no nulo que bloquea actualizaciones automáticas |
| `'BUG(evento lejano)'` / `'BUG(Evento Lejano)'` | Manual | Mismo concepto, distinto formato (mayúsculas inconsistentes) |
| `'BUG(prob imposible)'` | Manual | Concepto distinto mezclado en la misma columna |
| `'REPETIDO'` | Manual | Categoría diferente a win/loss |
| `NULL` | Automático | Pendiente de etiquetar |

Este etiquetado presenta dos problemas clásicos en ciencia de datos:

**1. Inconsistencia de etiquetas (label noise):** el mismo concepto aparece codificado de formas distintas (`'BUG(evento lejano)'` vs `'BUG(Evento Lejano)'`). Cualquier filtro SQL que no agrupe correctamente estas variantes produciría métricas incorrectas.

**2. Contaminación semántica de la columna:** `resultado_final` mezcla dos dimensiones conceptualmente distintas — el resultado del evento (win/loss) y la calidad del trade (anomalía, bug). Esto dificulta separar "¿acertó el modelo?" de "¿era este trade válido?".

### Decisión de diseño

Se optó por:
- **Limpiar completamente** `resultado_final` (SET NULL en todos los registros)
- **Añadir una columna separada** `anomalia` para clasificar irregularidades
- **Repoblar** `resultado_final` con lógica determinista y documentada

Esta separación de responsabilidades entre columnas es análoga al principio de *tidy data*: cada columna mide exactamente una cosa.

---

## 2. Actualización incremental de resultados de eventos

Antes de limpiar los trades, se ejecutó `fetch-results.ts` para incorporar los partidos terminados desde la sesión anterior. Seis eventos nuevos resueltos:

| Partido | Resultado |
|---------|-----------|
| Valencia vs Rayo Vallecano | EMPATE |
| Girona vs Real Sociedad | EMPATE |
| Real Madrid vs Oviedo | local (Real Madrid) |
| Aston Villa vs Liverpool | local (Aston Villa) |
| Minnesota Timberwolves vs San Antonio Spurs | visitante (San Antonio Spurs) |
| Cleveland Cavaliers vs Detroit Pistons | visitante (Detroit Pistons) |

---

## 3. Rediseño del esquema: columna `anomalia`

Se añadió la columna `anomalia TEXT` a la tabla `trades` mediante `ALTER TABLE`:

```sql
ALTER TABLE trades ADD COLUMN anomalia TEXT;
```

Y se actualizó `src/db/schema.ts`:

```typescript
resultado_final: text('resultado_final'), // 'win' | 'loss' | NULL si pendiente
anomalia: text('anomalia'),               // 'BUG(evento lejano)' | NULL
```

La separación en dos columnas permite consultas limpias:

```sql
-- Win rate excluyendo anomalías
SELECT COUNT(*) FILTER (WHERE resultado_final = 'win') * 1.0 / COUNT(*)
FROM trades
WHERE anomalia IS NULL AND resultado_final IS NOT NULL;

-- Win rate de trades anómalos (para estudiar el sesgo)
SELECT COUNT(*) FILTER (WHERE resultado_final = 'win') * 1.0 / COUNT(*)
FROM trades
WHERE anomalia = 'BUG(evento lejano)';
```

---

## 4. Lógica de etiquetado: `update-trade-results.ts`

### 4.1 Convención para operaciones BUY

La lógica es directa: un trade BUY sobre `equipo_evaluado` es correcto si ese equipo ganó el partido.

```
JOIN trades ← evento ON trades.id_evento = evento.id

BUY win  ← evento.resultado_final ∈ {'local','visitante'} AND ganador == equipo_evaluado
         ← evento.resultado_final == 'empate' AND equipo_evaluado == 'Draw'
BUY loss ← cualquier otro caso
```

### 4.2 Convención para operaciones SELL

La señal SELL en este sistema se emite cuando `bestBid − prob_pinnacle ≥ minEdge`, es decir, cuando el mercado **sobrevalora** el equipo respecto al oráculo Pinnacle. Es la imagen simétrica de la señal BUY.

Desde la perspectiva del oráculo:
- Si el equipo finalmente **no gana** → el mercado lo sobrevaloraba, Pinnacle tenía razón → **SELL correcto** (win)
- Si el equipo finalmente **sí gana** → el mercado estaba en lo correcto, Pinnacle se equivocó → **SELL incorrecto** (loss)

```
SELL win  ← equipo_evaluado NO ganó el partido
SELL loss ← equipo_evaluado SÍ ganó el partido
```

Esta convención permite medir el **acierto de la señal de sobrevaluación** de forma simétrica al acierto de la señal de subvaluación (BUY). No requiere vincular cada SELL a su BUY previo para calcular win rate — son señales estadísticamente independientes del modelo. La correlación inversa entre BUY y SELL sobre el mismo evento (si uno es win el otro es loss) es una propiedad esperada y no distorsiona los win rates cuando se analizan por separado.

Para el análisis de P&L real (rentabilidad monetaria), sí es necesario vincular BUY y SELL usando `cuota_ejecutada` y `tokens_adquiridos`, pero ese cálculo es independiente del win/loss del evento.

### 4.3 Detección de anomalía: umbral de 48 horas

Se identificó un problema sistemático: el bot había registrado trades sobre partidos que todavía estaban a varios días de distancia. El guardia anti-live (`minHoursBeforeEvent ≈ 0.08h`) solo bloquea ejecuciones en tiempo real, pero no impide que señales se generen para partidos lejanos en el calendario.

**Criterio de anomalía:**

```
horas_hasta_evento = parseFecha(evento.fecha_tipoff) - parseFecha(trade.timestamp)

si horas_hasta_evento > 48h → anomalia = 'BUG(evento lejano)'
```

Ambos timestamps están almacenados en UTC con formato `'DD/MM/YYYY HH:mm:ss'`, por lo que la diferencia es directa sin conversiones de zona horaria.

El umbral de 48h se eligió como límite conservador: ninguna estrategia de este bot justifica operar sobre un partido que está a más de dos días vista, dado que las ventanas de entrada son T-58min (fútbol) y T-28min (NBA). Los trades anómalos detectados superan holgadamente el umbral: el mínimo observado es +53h y el máximo +210h.

**Importante:** la anomalía se registra en `anomalia` pero `resultado_final` se calcula igualmente. Esto permite:
1. Estudiar el rendimiento limpio (sin anomalías)
2. Estudiar si las anomalías tienen mejor o peor win rate que los trades normales (señal de sesgo)
3. No perder información — el dato existe aunque sea de calidad cuestionable

---

## 5. Resultados del etiquetado

### Cobertura

| Concepto | Valor |
|----------|-------|
| Total trades en BD | 342 |
| Trades etiquetados (resultado_final ≠ NULL) | 285 |
| Trades pendientes (eventos futuros) | 57 |
| Trades con anomalía `BUG(evento lejano)` | 140 |
| **Tasa de contaminación** | **49.1%** de los etiquetados |

### Win rates globales (todos los etiquetados)

| Tipo | Win | Loss | Win Rate |
|------|-----|------|----------|
| BUY | 76 | 150 | 33.6% |
| SELL | 38 | 21 | 64.4% |

### Win rates limpios (excluye `anomalia IS NOT NULL`)

| Tipo | Win | Loss | Win Rate |
|------|-----|------|----------|
| BUY | 43 | 56 | **43.4%** |
| SELL | 29 | 17 | **63.0%** |

### Interpretación preliminar

La diferencia entre el win rate BUY global (33.6%) y el limpio (43.4%) evidencia que los trades anómalos (>48h antes del evento) tienen un rendimiento sistemáticamente peor. Esto tiene sentido: las señales generadas días antes del partido usan precios de Pinnacle que ya no son representativos del mercado en el momento del partido — el oráculo reprecia conforme se acerca el evento.

El win rate SELL limpio (63.0%) es elevado, pero la muestra es pequeña (n=46) y debe interpretarse con cautela. Además, existe correlación entre los SELLs y los BUYs del mismo evento que puede inflar artificialmente este número en muestras pequeñas.

**Nota metodológica:** estos win rates no son suficientes por sí solos para evaluar la rentabilidad del modelo. Un sistema con win rate del 43% puede ser rentable si las ganancias medias por acierto superan las pérdidas medias por fallo (valor esperado positivo). El análisis de EV realizado vs EV esperado y el P&L simulado se harán en fases posteriores del proyecto.

---

## 6. Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `src/db/schema.ts` | Columna `anomalia TEXT` añadida a la tabla `trades` |
| `src/scripts/update-trade-results.ts` | Script nuevo — etiqueta resultado_final y anomalia |

## 7. Comandos de referencia

```bash
# Ver resultados sin tocar la BD
npx tsx src/scripts/update-trade-results.ts --dry-run

# Etiquetar trades
npx tsx src/scripts/update-trade-results.ts

# Actualizar resultados de eventos (paso previo si hay partidos nuevos)
npx tsx src/scripts/fetch-results.ts
```
