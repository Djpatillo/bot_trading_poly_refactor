# Diagrama de Clases — Bot de Trading Cuantitativo

```mermaid
classDiagram
    %% ══════════════════════════════════════════
    %% ENTIDADES — Base de datos (schema v5)
    %% ══════════════════════════════════════════

    class Modelo {
        <<entidad>>
        +id_modelo : INTEGER PK
        +nombre_estrategia : TEXT UNIQUE
        +descripcion_logica : TEXT
        +estado_simulacion : TEXT
    }

    class Evento {
        <<entidad>>
        +id_evento : TEXT PK
        +equipo_local : TEXT
        +equipo_visitante : TEXT
        +fecha_tipoff : TEXT
        +resultado_real : TEXT
    }

    class Signal {
        <<entidad>>
        +id_signal : INTEGER PK
        +id_evento : TEXT FK
        +id_modelo : INTEGER FK
        +timestamp : TEXT
        +prob_oddsapi : REAL
        +cuota_polymarket : REAL
        +ev_calculado : REAL
        +kelly_sugerido : REAL
    }

    class Trade {
        <<entidad>>
        +id_trade : INTEGER PK
        +id_signal : INTEGER FK
        +tipo_orden : TEXT
        +cantidad_simulada : REAL
        +cuota_ejecutada : REAL
        +estado_posicion : TEXT
        +pnl_simulado : REAL
    }

    %% ══════════════════════════════════════════
    %% INTERFACES
    %% ══════════════════════════════════════════

    class SportConfig {
        <<interface>>
        +name : string
        +apiKey : string
        +gammaSlug : string
        +marketType : h2h | 1x2
        +enabled : boolean
    }

    class ModelConfig {
        <<interface>>
        +id : number
        +nombre_estrategia : string
        +estado : string
        +minProbability? : number
        +maxProbability? : number
        +minEdge? : number
        +kellyFraction? : number
        +maxPositionPercent? : number
        +kellyFractionNormal? : number
        +kellyFractionExtreme? : number
        +extremeThresholdLow? : number
        +extremeThresholdHigh? : number
    }

    class KellyResult {
        <<interface>>
        +fullKelly : number
        +fractionalKelly : number
        +cappedKelly : number
        +ev_percentage : number
        +ev_positive : boolean
        +edge : number
    }

    class ParsedMarket {
        <<interface>>
        +id : string
        +sport : string
        +question : string
        +active : boolean
        +condition_id : string
        +token_id_yes : string
        +token_id_no : string
    }

    %% ══════════════════════════════════════════
    %% MÓDULOS FUNCIONALES
    %% ══════════════════════════════════════════

    class Autopilot {
        <<módulo>>
        -DAILY_BUDGET : 15
        -SOCCER_OFFSET_MIN : 58
        -NBA_OFFSET_MIN : 28
        -dailyCallsUsed : number
        -scheduledWindows : Set~string~
        +syncBudgetFromFile() void
        +canMakeCall() boolean
        +recordCall() void
        +scheduleWindow(sport, kickoffTime) void
        +runMasterJob() void
    }

    class Orchestrator {
        <<módulo>>
        -scanInProgress : boolean
        +isScanInProgress() boolean
        +runOrchestratorCycle(sport, oddsData?, trigger?) void
    }

    class Analyzer {
        <<módulo>>
        +calculateKelly(p, price, fraction, maxPos) KellyResult
        +analyzeAndPersistSignal(team, price, prob, payload, params) signalId
    }

    class FiltersConfig {
        <<módulo>>
        +SPORTS_CONFIG : SportConfig[]
        +QUALITY_FILTERS : object
        +KELLY_CONFIG : object
        +ORACLE_CONFIG : object
        +passesModelFilters(prob, edge, ev, kelly, liq, pos, config) boolean
        +getKellyParamsForModel(config, prob) object
    }

    class TheOddsAPI {
        <<módulo>>
        +fetchOddsWithFallback(sport) OddsData
        +fetchTheOddsApiData(sport, options) OddsData
        +extractBestOdds(event, bookmaker) object
        +calculateVigFreeProbabilities(home, away, draw?) object
        +normalizePolymarketName(name) string
        +parseEventTitle(title) string[]
    }

    class GammaAPI {
        <<módulo>>
        +fetchActiveSportsMarkets() ParsedMarket[]
    }

    class ClobClient {
        <<módulo>>
        +initClobClient() ClobClient
        +getAndLogOrderbook(client, tokenId, marketId) Orderbook
        +executeMarketOrder(client, tokenId, side, size, price, ...) void
    }

    %% ══════════════════════════════════════════
    %% RELACIONES — Base de datos
    %% ══════════════════════════════════════════

    Signal "N" --> "1" Modelo : id_modelo
    Signal "N" --> "1" Evento : id_evento
    Trade  "N" --> "1" Signal : id_signal

    %% ══════════════════════════════════════════
    %% RELACIONES — Módulos funcionales
    %% ══════════════════════════════════════════

    Autopilot    ..>  Orchestrator  : programa ciclos de escaneo
    Orchestrator ..>  TheOddsAPI    : obtiene cuotas Pinnacle
    Orchestrator ..>  GammaAPI      : descubre mercados Polymarket
    Orchestrator ..>  ClobClient    : lee orderbook
    Orchestrator ..>  Analyzer      : analiza señal y persiste
    Orchestrator ..>  FiltersConfig : aplica filtros por modelo
    Analyzer     ..>  Signal        : inserta registro
    ClobClient   ..>  Trade         : inserta registro
    GammaAPI     ..>  FiltersConfig : usa SPORTS_CONFIG
    TheOddsAPI   ..>  FiltersConfig : usa ORACLE_CONFIG
    Analyzer     ..>  KellyResult   : retorna
    FiltersConfig ..> ModelConfig   : define
    FiltersConfig ..> SportConfig   : define
    GammaAPI     ..>  ParsedMarket  : retorna
```

---

## Descripción de componentes

### Entidades (base de datos)

| Entidad | Rol |
|---------|-----|
| `Modelo` | Define la estrategia de trading: parámetros de Kelly, filtros y estado de operación |
| `Evento` | Representa un partido deportivo con sus equipos, fecha y resultado final |
| `Signal` | *Data lake* — registra toda lectura del mercado, haya generado trade o no |
| `Trade` | Operación ejecutada (simulada): stake, cuota, resultado y P&L |

### Módulos funcionales

| Módulo | Rol |
|--------|-----|
| `Autopilot` | Scheduler diario: programa ventanas T-58 min (fútbol) y T-28 min (NBA) |
| `Orchestrator` | Ciclo de escaneo multi-deporte y multi-modelo |
| `Analyzer` | Calcula el criterio de Kelly fraccional y el valor esperado; persiste señales |
| `FiltersConfig` | Constantes de configuración y funciones de validación de filtros por modelo |
| `TheOddsAPI` | Cliente del oráculo Pinnacle: obtiene cuotas y calcula probabilidades vig-free |
| `GammaAPI` | Descubre mercados activos en Polymarket mediante la API Gamma |
| `ClobClient` | Lee el orderbook del CLOB de Polymarket y registra trades en BD |
