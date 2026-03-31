import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

// TABLA 1: MARKETS
// Almacena la información de acceso rápido de los mercados, y un volcado completo de la Gamma API
export const markets = sqliteTable('markets', {
    id: text('id').primaryKey(), // Condition ID o Market ID según nos convenga (Gamma usa condition_id a menudo como pivot)
    sport: text('sport').notNull(), // ej. "NBA", "Soccer"
    active: integer('active', { mode: 'boolean' }).notNull(),
    closed: integer('closed', { mode: 'boolean' }).notNull(),
    condition_id: text('condition_id').notNull(),
    token_id_yes: text('token_id_yes').notNull(),
    token_id_no: text('token_id_no').notNull(),

    // Columna profunda para el Data Lake con todos los detalles adicionales
    json_raw: text('json_raw').notNull(),
});

// TABLA 2: ORDERBOOK SNAPSHOTS
// Capturas temporales del Orderbook en JSON crudo para análisis retroactivo
export const orderbookSnapshots = sqliteTable('orderbook_snapshots', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    market_id: text('market_id')
        .notNull()
        .references(() => markets.id), // Referencia a markets.id
    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),

    // Columna profunda para Arrays crudos de Bids y Asks
    json_raw: text('json_raw').notNull(),
});

// TABLA 3: TRADES
// Registro histórico de nuestras operaciones reales
export const trades = sqliteTable('trades', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    market_id: text('market_id')
        .notNull()
        .references(() => markets.id),
    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),

    tipo_operacion: text('tipo_operacion').notNull(), // 'BUY' o 'SELL'
    team_name: text('team_name').notNull(),
    tokens_acquired: real('tokens_acquired').notNull(),
    kelly_fraction: real('kelly_fraction').notNull(),
    ev_percentage: real('ev_percentage').notNull(),
    monto_apostado: real('monto_apostado').notNull(),
    cuota_ejecutada: real('cuota_ejecutada').notNull(),
    status: text('status', { enum: ['SIMULATED', 'EXECUTED', 'ERROR'] }).notNull().default('EXECUTED'),

    // Estos campos pueden ser null inicialmente y actualizarse cuando el mercado se resuelve
    resultado_final: text('resultado_final'), // Ej. 'WON', 'LOST', 'PUSH'
    rentabilidad_neta: real('rentabilidad_neta'),

    // Columna profunda para recibos de transacciones del CLOB
    json_raw: text('json_raw').notNull(),
});

// TABLA 4: TRADITIONAL ODDS SNAPSHOTS
// Capturas de cuotas de casas de apuestas (SportsGameOdds)
export const traditionalOddsSnapshots = sqliteTable('traditional_odds_snapshots', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    market_id: text('market_id')
        .notNull()
        .references(() => markets.id), // Link mágico con Polymarket
    bookmaker: text('bookmaker').notNull(), // ej. "DraftKings", "FanDuel"

    // Probabilidades reales calculadas limpiando el Vig (Normalización proporcional)
    implied_home_prob: real('implied_home_prob').notNull(),
    implied_away_prob: real('implied_away_prob').notNull(),

    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),

    // El volcado entero de la respuesta JSON por el Data Lake
    json_raw: text('json_raw').notNull(),
});

// TABLA 5: SIGNALS (Cerebro Quant)
// Registro de todas las ineficiencias matemáticas calculadas
export const signals = sqliteTable('signals', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    market_id: text('market_id')
        .notNull()
        .references(() => markets.id), // Enlace con el mercado de Polymarket analizado

    team_name: text('team_name').notNull(), // Equipo sobre el que va la señal

    // Matemática pura
    polymarket_price: real('polymarket_price').notNull(),
    sgo_vig_free_prob: real('sgo_vig_free_prob').notNull(),
    ev_percentage: real('ev_percentage').notNull(), // Positive or negative
    kelly_fraction: real('kelly_fraction').notNull(), // Positiva si detecta ineficiencia operable

    ev_positive: integer('ev_positive', { mode: 'boolean' }).notNull(), // Filtro ultra-rápido para Queries

    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),

    // Data Lake memory (Todo el log de la decisión para backtesting)
    json_raw: text('json_raw').notNull(),
});

// TABLA 6: SYSTEM SECURITY (Circuit Breaker)
// Logs de seguridad cuando se bloquean llamadas de API por budget
export const circuitBreakerLogs = sqliteTable('circuit_breaker_logs', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),

    // Almacenamos el error y estado exacto en formato JSON Raw
    json_raw: text('json_raw').notNull(),
});
