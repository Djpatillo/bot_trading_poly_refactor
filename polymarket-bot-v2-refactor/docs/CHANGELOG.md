# CHANGELOG v2.0 - Refactorización del Bot de Trading

## Resumen de Cambios

Este documento detalla todos los cambios realizados en la refactorización del proyecto original para corregir los errores identificados en el diagnóstico forense.

---

## 📁 Archivos Modificados

### 1. `src/api/sportsgameodds.ts` → `src/api/theoddsapi.ts` (RENOMBRADO Y REESCRITO)

**Cambios:**
- Renombrado de `sportsgameodds.ts` a `theoddsapi.ts` (nombre correcto de la API)
- Oráculo cambiado de **DraftKings** a **Pinnacle** (sharp)
- Región cambiada de `us` a `eu` (donde está Pinnacle)
- Añadido sistema de fallback automático a otros bookmakers
- Añadida función `extractBestOdds()` para selección inteligente
- Contador de uso renombrado a `.theoddsapi_usage.json`
- Compatibilidad hacia atrás: `fetchSportsGameOddsData` ahora es alias de `fetchOddsWithFallback`

```typescript
// ANTES (línea 112 del antiguo):
const url = `...&regions=us&markets=h2h&bookmakers=draftkings`;

// DESPUÉS:
const url = `...&regions=eu&markets=h2h&bookmakers=pinnacle`;
```

### 2. `src/core/analyzer.ts` (REESCRITO)

**Cambios:**
- Kelly fraccional reducido de 50% a **25%**
- Añadido cap máximo de **3% del bankroll** por trade
- Nuevo campo `edge` en el resultado (prob_real - precio)
- Mejor logging con detalles de Kelly full vs fraccional vs capped
- Interface `KellyResult` expandida con nuevos campos

```typescript
// ANTES:
const halfKelly = fullKelly * 0.5;

// DESPUÉS:
const fractionalKelly = fullKelly * 0.25;  // 25%
const cappedKelly = Math.min(fractionalKelly, 0.03);  // Max 3%
```

### 3. `src/orchestrator.ts` (REESCRITO COMPLETAMENTE)

**Cambios críticos:**

#### 3.1 ELIMINADO Average Down
```typescript
// ANTES (líneas 248-258):
} else if (activePosNum > 0 && activePosNum < 3) {
    if (kelly.fullKelly > lastKelly) {
        shouldExecuteBuy = true;  // ❌ AVERAGE DOWN
    }
}

// DESPUÉS:
if (currentPositions === 0) {
    shouldExecuteBuy = true;  // ✅ Solo 1 entrada por mercado
} else {
    console.log(`[HOLD] Ya existe posición. Sin Average Down.`);
}
```

#### 3.2 Añadidos filtros de calidad
```typescript
// NUEVO - Filtro de probabilidad
if (target.prob < 0.30 || target.prob > 0.70) {
    continue;  // Ignorar extremos
}

// NUEVO - Filtro de edge mínimo
if (edge < 0.03) {
    continue;  // Mínimo 3%
}

// NUEVO - Filtro de liquidez
if (askLiquidity < 500) {
    continue;  // Mínimo $500
}
```

#### 3.3 Imports actualizados
```typescript
// ANTES:
import { fetchSportsGameOddsData, ... } from './api/sportsgameodds';

// DESPUÉS:
import { fetchOddsWithFallback, ... } from './api/theoddsapi';
import { QUALITY_FILTERS, passesQualityFilters } from './config/filters';
```

### 4. `src/autopilot.ts` (MODIFICADO)

**Cambios:**
- Import actualizado de `sportsgameodds` a `theoddsapi`
- Función renombrada de `fetchSportsGameOddsData` a `fetchOddsWithFallback`
- Logging mejorado

---

## 📁 Archivos Nuevos

### 1. `src/config/filters.ts` (NUEVO)

Configuración centralizada de filtros de calidad:

```typescript
export const QUALITY_FILTERS = {
  minProbability: 0.30,
  maxProbability: 0.70,
  minEdge: 0.03,
  minEvPercentage: 0.02,
  minKelly: 0.005,
  minLiquidityUsd: 500,
  maxSpread: 0.05,
  maxPositionsPerMarket: 1,  // HARDCODED - Sin Average Down
  maxOpenPositions: 20,
};

export const KELLY_CONFIG = {
  fraction: 0.25,           // 25% del Kelly
  maxPositionPercent: 0.03, // Max 3% del bankroll
};

export const ORACLE_CONFIG = {
  primaryBookmaker: 'pinnacle',
  fallbackBookmakers: ['betfair_ex_eu', 'bet365'],
  region: 'eu',
};
```

### 2. `src/test-theoddsapi.ts` (NUEVO)

Test para verificar conexión con The Odds API y Pinnacle.

---

## 📁 Archivos Eliminados

| Archivo | Razón |
|---------|-------|
| `src/api/sportsgameodds.ts` | Reemplazado por `theoddsapi.ts` |
| `src/test-sgo.ts` | Reemplazado por `test-theoddsapi.ts` |
| `.sgo_usage.json` | Reemplazado por `.theoddsapi_usage.json` |

---

## 📁 Archivos Actualizados (Menores)

| Archivo | Cambio |
|---------|--------|
| `.env.example` | Añadida `THE_ODDS_API_KEY`, documentación mejorada |
| `README.md` | Completamente reescrito para v2.0 |
| `src/test-analyzer.ts` | Imports actualizados |
| `src/test-match.ts` | Imports actualizados |

---

## 🔧 Variables de Entorno

### Nuevas
```env
THE_ODDS_API_KEY=""        # Nombre correcto (antes SGO_API_KEY)
MAX_BANKROLL=100           # Bankroll simulado
```

### Compatibilidad
```env
SGO_API_KEY=""             # Sigue funcionando por compatibilidad
```

---

## 📊 Resumen de Impacto

| Métrica | Antes (v1) | Después (v2) |
|---------|------------|--------------|
| Archivos modificados | - | 4 |
| Archivos nuevos | - | 2 |
| Archivos eliminados | - | 3 |
| Líneas de código cambiadas | - | ~500 |
| Oráculo | DraftKings | Pinnacle |
| Average Down | Hasta 3x | Eliminado |
| Filtro probabilidad | Ninguno | 30-70% |
| Edge mínimo | 0% | 3% |
| Kelly | 50% | 25% + cap 3% |

---

## ✅ Checklist de Verificación

Antes de ejecutar el bot, verifica:

- [ ] `THE_ODDS_API_KEY` configurada en `.env`
- [ ] `PRIVATE_KEY` configurada (para Polymarket)
- [ ] `DRY_RUN=true` (modo simulación)
- [ ] `npm install` ejecutado
- [ ] Test de conexión: `npx tsx src/test-theoddsapi.ts`
- [ ] Test de matching: `npx tsx src/test-match.ts`

---

*Documento generado: Marzo 2026*
