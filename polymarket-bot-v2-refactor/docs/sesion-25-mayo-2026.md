# Sesión de desarrollo — 25 de mayo de 2026

**Proyecto:** TFG — Bot de trading cuantitativo para Polymarket  
**Autor:** Daniel Rey Rostro  
**Fecha:** 25 de mayo de 2026  
**Objetivo:** Preparar el repositorio para la presentación del Proyecto de Fin de Ciclo: limpieza de código, base de datos accesible para los evaluadores, documentación orientada al evaluador y corrección de bugs en los scripts de análisis.

---

## 1. Contexto: migración a schema v5

La sesión anterior había migrado la base de datos a un esquema simplificado (v5) con cuatro tablas:

| Tabla | Descripción |
|-------|-------------|
| `modelo` | Estrategias de trading (id, nombre, descripción, estado) |
| `evento` | Partidos registrados (equipos, fecha, resultado) |
| `signal` | Señales detectadas (probabilidades, EV, Kelly) |
| `trade` | Operaciones ejecutadas (stake, cuota, resultado, P&L) |

El schema v5 elimina columnas de metadatos redundantes (`config_json`, `liga`, `equipo_evaluado`, `trigger`, `tokens_adquiridos`) y unifica el cálculo del P&L con la fórmula corregida al fee 0.98 de Polymarket en el momento de la migración.

**Comprobación al inicio de sesión:** la BD ya estaba en schema v5 (verificado con `PRAGMA table_info`). El archivo `polymarket_bot.sqlite` no estaba versionado en git (excluido por `.gitignore`).

---

## 2. Limpieza del proyecto

### 2.1 Ficheros eliminados

Se eliminaron todos los ficheros que habían cumplido su función y ya no son necesarios para la operación ni para la presentación:

| Fichero | Motivo de eliminación |
|---------|----------------------|
| `src/db/migrate-timestamps-v1.ts` | Migración ya aplicada |
| `src/db/migrate-evento-v2.ts` | Migración ya aplicada |
| `src/db/migrate-trades-v3.ts` | Migración ya aplicada |
| `src/db/migrate-models-v4.ts` | Migración ya aplicada |
| `src/db/migrate-models-v5.ts` | Migración ya aplicada |
| `src/db/migrate-models-v6.ts` | Migración ya aplicada |
| `src/db/migrate-models-v7.ts` | Migración ya aplicada |
| `src/db/seed.ts` | Referenciaba schema antiguo (`config_json`, `estado`); BD ya sembrada |
| `src/scripts/migrate-v5.ts` | Migración a v5 ya ejecutada |
| `src/scripts/export-excel.ts` | Descartado; DBeaver es más profesional para los evaluadores |
| `src/scripts/update-trade-results.ts` | Deprecado; requería `equipo_evaluado` que no existe en schema v5 |

Tras las eliminaciones, `npx tsc --noEmit` compiló sin errores.

### 2.2 Base de datos añadida al repositorio

Se eliminó `*.sqlite` del `.gitignore` para versionar el fichero de datos:

```gitignore
# Antes
*.sqlite

# Después — solo se ignoran WAL y backups
polymarket_bot_backup*.sqlite
*.sqlite-shm
*.sqlite-wal
*.sqlite3
*.db
*.xlsx
```

El fichero `polymarket_bot.sqlite` (schema v5, datos reales de operación) se añadió al repositorio y se publicó en GitHub para que los evaluadores puedan descargarlo directamente.

---

## 3. Scripts de análisis de rentabilidad

### 3.1 `src/scripts/resumen-modelos.ts` (nuevo)

Script sin argumentos que muestra una tabla comparativa de todos los modelos en una sola ejecución:

```
  Modelo                      Estado     BUY  SELL       WR      Staked         P&L     Yield
  conservador_filtrado        pausado      8     0    25.0%      $95.51      -$4.16    -4.35%
  baseline_ev_positivo ★      activo     163    52    41.9%     $934.67     -$81.28    -8.70%
  agresivo_alto_edge          pausado      1     0     0.0%      $20.00     -$20.00  -100.00%
  kelly_variable              pausado     54     4    32.8%     $287.08     +$17.67    +6.16%
```

Informa también de trades pendientes de resultado y trades excluidos por datos anómalos.

```bash
npx tsx src/scripts/resumen-modelos.ts
```

### 3.2 `src/scripts/analisis-modelo.ts` (preexistente, corregido)

Script de detalle por modelo. Se corrigieron dos bugs:

**Bug 1 — Signo del P&L negativo**

La función `usd()` no mostraba el signo menos en valores negativos:

```typescript
// Antes: un P&L de -$4.16 se mostraba como $4.16
return (n >= 0 ? '+' : '') + '$' + Math.abs(n).toFixed(2);

// Después
return (n >= 0 ? '+$' : '-$') + Math.abs(n).toFixed(2);
```

**Bug 2 — Staked imposible en Filtro 2**

El Filtro 2 (todos los trades resueltos) incluía el `cantidad_simulada` de los trades anómalos (pnl_simulado=NULL) en la suma del staked, produciendo valores imposibles como $12.423,93 en kelly_variable.

```typescript
// Antes: siempre sumaba cantidad_simulada
sell.staked += t.cantidad_simulada;

// Después: solo suma si el trade tiene datos válidos
const valido = t.pnl_simulado !== null;
if (valido) sell.staked += t.cantidad_simulada;
```

El trade anómalo sigue contando en `n` (no se oculta), pero no contamina los cálculos financieros. El aviso `⚠️ 1 trade(s) con pnl_simulado=NULL` explica la exclusión.

---

## 4. Corrección del logging en modo simulación

### 4.1 Problema

En `src/api/clob.ts`, la función `executeMarketOrder` imprimía el banner:

```
======================================================
¡ORDEN REAL A PUNTO DE EJECUTARSE!
   ...
   Mode: SIMULACIÓN (Dry-Run)
======================================================
```

…independientemente de si `DRY_RUN` era `true` o `false`. En modo simulación el banner es engañoso y genera ruido visual innecesario.

### 4.2 Solución

El logging se bifurcó según el modo de operación:

```typescript
if (DRY_RUN) {
    // Una sola línea compacta
    console.log(`   📋 [SIMULACIÓN] ${side} $${investmentDollars.toFixed(2)} @ $${price.toFixed(3)} | EV: ${(evPercentage * 100).toFixed(2)}%`);
} else {
    // Banner de advertencia solo cuando la orden es real
    console.log(`\n🚨 ¡ORDEN REAL A PUNTO DE EJECUTARSE!`);
    // ... detalles completos ...
}
```

El mensaje de confirmación en BD también se simplificó de dos líneas a una:

```
// Antes
[SIMULACIÓN] Guardando orden simulada en DB...
[OK] Orden simulada #364 registrada en trade

// Después
✅ Trade simulado #364 guardado en BD
```

---

## 5. Documentación para los evaluadores

### 5.1 README interno (`polymarket-bot-v2-refactor/README.md`)

Reescrito completamente. Estructura:

1. **Inicio rápido** — 4 pasos: instalar Node.js + Git → clonar + `npm install` → ejecutar scripts de rentabilidad → explorar BD con DBeaver
2. Estructura del proyecto (árbol comentado)
3. Tabla de modelos (4 modelos con ID, estado, descripción)
4. Instalación y configuración del `.env`
5. Instrucciones DBeaver (5 pasos + tablas disponibles + consulta SQL de ejemplo)
6. Scripts de rentabilidad (resumen-modelos + analisis-modelo con todos los comandos)
7. Ejecución del bot (manual + autopilot + fetch-results)
8. Tests de conexión
9. Deportes activos
10. Documentos técnicos de sesión
11. Diagrama de flujo ASCII

### 5.2 README raíz

Reescrito para ser la primera pantalla que ven los evaluadores en GitHub. Contiene el inicio rápido completo sin requerir que naveguen al subdirectorio.

### 5.3 Correcciones de contenido

- Descripción del autopilot corregida: "un único crono por partido" en lugar de la lista incorrecta "T-12h, T-4h, T-2h, T-1h, T-45min..."
- Pie de página: "Proyecto de Fin de Ciclo" en lugar de "Trabajo de Fin de Grado"
- Tabla de modelos actualizada con los 4 modelos reales (IDs 1–4) en lugar de la tabla incorrecta de 2 modelos con IDs erróneos

---

## 6. Fórmula pnl_simulado — documentación

Se documenta la fórmula completa que calcula `pnl_simulado` (establecida en la migración v5):

| Tipo | Resultado | Fórmula | Intuición |
|------|-----------|---------|-----------|
| BUY | win | `stake × (0.98/precio − 1)` | Cobras los tokens al precio de resolución menos el fee del 2% |
| BUY | loss | `−stake` | Pierdes todo lo apostado; los tokens YES valen $0 |
| SELL | win | `+stake` | El equipo no ganó; recuperas el colateral completo |
| SELL | loss | `−tokens × (0.98 − precio_venta)` | El equipo ganó; pagas la diferencia hasta el precio de resolución |

El factor **0.98** refleja el fee del 2% que Polymarket cobra sobre los pagos ganadores en el momento de la resolución. Sin esta corrección el P&L estaría sobreestimado en todos los trades ganadores.

---

## 7. Archivos modificados

| Archivo | Tipo de cambio |
|---------|---------------|
| `.gitignore` | Elimina `*.sqlite` global; añade exclusiones específicas de backups y WAL |
| `polymarket_bot.sqlite` | Añadido al repositorio (schema v5 con datos reales) |
| `README.md` (raíz) | Reescrito para evaluadores |
| `polymarket-bot-v2-refactor/README.md` | Reescrito con inicio rápido, DBeaver, scripts de rentabilidad |
| `src/api/clob.ts` | Logging bifurcado: simulación compacta / real con banner |
| `src/scripts/analisis-modelo.ts` | Fix signo P&L negativo + fix staked anómalo en Filtro 2 |
| `src/scripts/resumen-modelos.ts` | **Nuevo** — tabla comparativa de todos los modelos |
| `src/db/migrate-*.ts` × 7 | Eliminados |
| `src/db/seed.ts` | Eliminado |
| `src/scripts/migrate-v5.ts` | Eliminado |
| `src/scripts/export-excel.ts` | Eliminado |
| `src/scripts/update-trade-results.ts` | Eliminado |

---

## 8. Estado del proyecto tras la sesión

**Versión:** v2.5 (sin cambio de versión — preparación para presentación)

### Comandos de referencia para el evaluador

```bash
# Clonar e instalar
git clone https://github.com/Djpatillo/bot_trading_poly_refactor.git
cd bot_trading_poly_refactor/polymarket-bot-v2-refactor
npm install

# Rentabilidad comparativa (todos los modelos)
npx tsx src/scripts/resumen-modelos.ts

# Detalle de un modelo
npx tsx src/scripts/analisis-modelo.ts baseline_ev_positivo
npx tsx src/scripts/analisis-modelo.ts kelly_variable

# Escaneo manual (requiere THE_ODDS_API_KEY en .env)
npx tsx src/orchestrator.ts

# Autopilot (scheduler automático)
npm start
```
