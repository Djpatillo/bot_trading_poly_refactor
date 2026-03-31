# Polymarket Trading Bot v2.0

Bot de trading cuantitativo para mercados de predicción en Polymarket, basado en la detección de ineficiencias matemáticas entre bookmakers sharp y mercados descentralizados.

## 🔄 Cambios en v2.0

Esta versión corrige los errores críticos identificados en el análisis forense de v1:

| Aspecto | v1 (0% win rate) | v2.0 |
|---------|------------------|------|
| **Oráculo** | DraftKings (soft, sesgado) | **Pinnacle** (sharp, eficiente) |
| **Average Down** | Hasta 3 recompras | **Eliminado** (máx 1 posición) |
| **Filtro probabilidad** | Ninguno | **30-70%** |
| **Edge mínimo** | 0% (cualquier EV+) | **>3%** |
| **Kelly** | 50% (agresivo) | **25%** (conservador) |
| **Cap por trade** | Sin límite | **3% del bankroll** |

## 🏗️ Arquitectura

```
┌─────────────────────────────────────────────────────────────┐
│                    THE ODDS API                             │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐  │
│  │  Pinnacle   │  │  Betfair    │  │  DraftKings (bkp)   │  │
│  │  (Sharp)    │  │  (Fallback) │  │  (Comparación)      │  │
│  └──────┬──────┘  └──────┬──────┘  └──────────┬──────────┘  │
└─────────┼────────────────┼─────────────────────┼────────────┘
          │                │                     │
          └────────────────┼─────────────────────┘
                           ▼
┌─────────────────────────────────────────────────────────────┐
│                    ORQUESTADOR v2.0                         │
│  ┌─────────────────────────────────────────────────────┐    │
│  │  FILTROS DE CALIDAD                                 │    │
│  │  • Probabilidad: 30% - 70%                          │    │
│  │  • Edge mínimo: >3%                                 │    │
│  │  • Liquidez: >$500                                  │    │
│  │  • Max posiciones/mercado: 1 (SIN AVERAGE DOWN)     │    │
│  └─────────────────────────────────────────────────────┘    │
│  ┌─────────────────────────────────────────────────────┐    │
│  │  KELLY FRACCIONAL                                   │    │
│  │  • Fracción: 25%                                    │    │
│  │  • Cap máximo: 3% del bankroll                      │    │
│  └─────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────────────────────────┐
│                    POLYMARKET CLOB                          │
│  Ejecución de órdenes en Polygon L2                         │
└─────────────────────────────────────────────────────────────┘
```

## 📦 Instalación

```bash
# Clonar/descargar el proyecto
cd polymarket-bot-v2

# Instalar dependencias
npm install

# Configurar variables de entorno
cp .env.example .env
# Editar .env con tus API keys
```

## ⚙️ Configuración

### Variables de Entorno (.env)

```env
# Polymarket (Polygon)
PRIVATE_KEY="tu_clave_privada"

# The Odds API (https://the-odds-api.com/)
THE_ODDS_API_KEY="tu_api_key"

# Modo de operación
DRY_RUN=true              # true = simulación, false = real
ENABLE_TRADING=false      # Seguro adicional para Mainnet
MAX_BANKROLL=100          # Bankroll simulado en USD
```

### Filtros de Calidad (src/config/filters.ts)

Los filtros están configurados para evitar los errores de v1:

```typescript
QUALITY_FILTERS = {
  minProbability: 0.30,      // No underdogs extremos
  maxProbability: 0.70,      // No favoritos extremos
  minEdge: 0.03,             // 3% mínimo
  minLiquidityUsd: 500,      // Liquidez suficiente
  maxPositionsPerMarket: 1,  // SIN AVERAGE DOWN
}
```

## 🚀 Uso

### Escaneo Manual (una vez)
```bash
npx tsx src/orchestrator.ts
```

### Autopilot (scheduler automático)
```bash
npm start
# o
npx tsx src/autopilot.ts
```

El autopilot:
1. Se ejecuta a las 09:00 AM ET
2. Obtiene el calendario de partidos del día
3. Programa escaneos a T-12h, T-4h, T-2h, T-1h, T-45m, T-30m, T-15m de cada partido

### Tests
```bash
# Test de matching entre APIs
npx tsx src/test-match.ts

# Test del cerebro cuantitativo
npx tsx src/test-analyzer.ts
```

## 📊 Base de Datos

SQLite con las siguientes tablas:

- **markets**: Mercados de Polymarket
- **signals**: Data Lake con TODAS las señales (evita sesgo de supervivencia)
- **trades**: Operaciones ejecutadas (simuladas o reales)
- **orderbook_snapshots**: Capturas del libro de órdenes
- **circuit_breaker_logs**: Logs de protección de rate limits

## 🛡️ Protecciones

1. **DRY_RUN**: Por defecto en `true`, no ejecuta trades reales
2. **ENABLE_TRADING**: Doble seguro, debe ser `true` para Mainnet
3. **REQUIRE_MANUAL_CONFIRMATION**: Pide confirmación en consola
4. **Circuit Breaker**: Límite de llamadas diarias a The Odds API
5. **Mutex Lock**: Evita escaneos paralelos (race conditions)

## 📁 Estructura

```
src/
├── api/
│   ├── theoddsapi.ts    # Cliente The Odds API (Pinnacle)
│   ├── gamma.ts         # Cliente Polymarket Gamma API
│   └── clob.ts          # Cliente Polymarket CLOB (ejecución)
├── config/
│   └── filters.ts       # Filtros de calidad y Kelly
├── core/
│   └── analyzer.ts      # Cerebro cuantitativo (Kelly, EV)
├── db/
│   ├── schema.ts        # Schema SQLite (Drizzle)
│   └── index.ts         # Cliente BD
├── orchestrator.ts      # Loop principal de escaneo
└── autopilot.ts         # Scheduler automático
```

## ⚠️ Disclaimer

Este proyecto es para fines educativos y de investigación. Opera en modo simulación por defecto. El trading en mercados de predicción conlleva riesgo de pérdida de capital.

---

*Proyecto de Fin de Ciclo - Daniel Rey Rostro*
*v2.0 - Marzo 2026*
