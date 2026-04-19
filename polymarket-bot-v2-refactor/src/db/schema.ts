import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

// ============================================================
// TABLA 1: MODELO
// Define las estrategias cuantitativas en ejecución.
// Se rellena manualmente antes de iniciar paper trading.
// ============================================================
export const modelo = sqliteTable('modelo', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    nombre_estrategia: text('nombre_estrategia').notNull().unique(),
    descripcion_logica: text('descripcion_logica'),
    estado: text('estado').notNull().default('activo'), // 'activo', 'pausado', 'archivado'
    config_json: text('config_json'), // Filtros y parámetros serializados
    created_at: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updated_at: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

// ============================================================
// TABLA 2: EVENTO
// Fuente de verdad del mundo físico. Registra los eventos
// deportivos reales (datos de The Odds API).
// Antes estaba vacía porque el orquestador no la poblaba.
// ============================================================
export const evento = sqliteTable('evento', {
    id: text('id').primaryKey(), // ID del evento en The Odds API
    deporte: text('deporte').notNull(), // 'basketball_nba', 'soccer_epl', etc.
    liga: text('liga'), // Nombre legible de la liga
    equipo_local: text('equipo_local').notNull(),
    equipo_visitante: text('equipo_visitante').notNull(),
    fecha_tipoff: integer('fecha_tipoff', { mode: 'timestamp_ms' }).notNull(),
    // Campos post-evento (se rellenan cuando el evento concluye)
    resultado_local: integer('resultado_local'),
    resultado_visitante: integer('resultado_visitante'),
    ganador: text('ganador'), // 'home', 'away', 'draw', NULL si pendiente
    estado: text('estado').notNull().default('scheduled'), // 'scheduled', 'live', 'completed', 'cancelled'
    // Enlace con Polymarket
    polymarket_condition_id: text('polymarket_condition_id'),
    created_at: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updated_at: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

// ============================================================
// TABLA 3: MARKETS
// Datos específicos de Polymarket: tokens del CLOB, condition ID.
// Concepto distinto a evento: evento = mundo real, market = Polymarket.
// ============================================================
export const markets = sqliteTable('markets', {
    id: text('id').primaryKey(), // condition_id de Polymarket
    sport: text('sport').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull(),
    closed: integer('closed', { mode: 'boolean' }).notNull(),
    condition_id: text('condition_id').notNull(),
    token_id_yes: text('token_id_yes').notNull(),
    token_id_no: text('token_id_no').notNull(),
    json_raw: text('json_raw').notNull(),
});

// ============================================================
// TABLA 4: SIGNALS
// Data Lake masivo. Registra TODAS las lecturas del mercado,
// independientemente de si generaron un trade.
// Evita sesgo de supervivencia para backtesting futuro.
// ============================================================
export const signals = sqliteTable('signals', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),

    // Relaciones con anteproyecto
    id_evento: text('id_evento')
        .notNull()
        .references(() => evento.id),
    id_modelo: integer('id_modelo')
        .notNull()
        .references(() => modelo.id),

    // Referencia a Polymarket (útil para joins con markets y orderbook)
    market_id: text('market_id')
        .notNull()
        .references(() => markets.id),

    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),

    equipo_evaluado: text('equipo_evaluado').notNull(), // Equipo sobre el que va la señal
    outcome: text('outcome').notNull(), // 'home', 'away', 'draw'

    // Matemática core
    prob_oddsapi: real('prob_oddsapi').notNull(),   // Probabilidad vig-free de Pinnacle
    cuota_polymarket: real('cuota_polymarket').notNull(), // Precio en Polymarket
    edge: real('edge').notNull(),                   // prob_oddsapi - cuota_polymarket
    ev_calculado: real('ev_calculado').notNull(),
    kelly_sugerido: real('kelly_sugerido').notNull(),

    // Contexto del mercado
    bookmaker_fuente: text('bookmaker_fuente').notNull(), // 'pinnacle', 'betfair_ex_eu'...
    overround: real('overround'),
    liquidez_usd: real('liquidez_usd'),
    spread: real('spread'),

    // Decisión del filtro (crucial para análisis de oportunidades perdidas)
    es_ejecutable: integer('es_ejecutable', { mode: 'boolean' }).notNull(),
    razon_no_ejecutable: text('razon_no_ejecutable'), // Si es_ejecutable = false, explica por qué

    // Origen del escaneo: 'WINDOW_NBA_T28', 'SENTINEL_EMERGENCY_EPL', 'MANUAL', etc.
    trigger: text('trigger'),

    // Data Lake: log completo para debugging y backtesting
    json_raw: text('json_raw').notNull(),
});

// ============================================================
// TABLA 5: TRADES
// Operaciones de simulación (o reales) que el bot ejecuta.
// Siempre ligado a la signal que lo originó.
// ============================================================
export const trades = sqliteTable('trades', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),

    // Relación con la señal que originó el trade (relación faltante en v1)
    id_signal: integer('id_signal')
        .notNull()
        .references(() => signals.id),

    // Referencia directa al mercado (para queries sin join extra)
    market_id: text('market_id')
        .notNull()
        .references(() => markets.id),

    timestamp_entrada: integer('timestamp_entrada', { mode: 'timestamp_ms' }).notNull(),
    timestamp_salida: integer('timestamp_salida', { mode: 'timestamp_ms' }), // NULL hasta que se cierra

    tipo_operacion: text('tipo_operacion').notNull(), // 'BUY' o 'SELL'
    team_name: text('team_name').notNull(),

    // Sizing
    tokens_adquiridos: real('tokens_adquiridos').notNull(),
    cantidad_simulada: real('cantidad_simulada').notNull(), // USD apostados
    cuota_ejecutada: real('cuota_ejecutada').notNull(),
    kelly_aplicado: real('kelly_aplicado').notNull(),
    ev_percentage: real('ev_percentage').notNull(),

    // Estado de la posición
    estado_posicion: text('estado_posicion').notNull().default('open'), // 'open', 'closed', 'expired'
    ejecutado_real: integer('ejecutado_real', { mode: 'boolean' }).notNull().default(false),

    // Resultado (se rellena cuando el mercado se resuelve)
    resultado_final: text('resultado_final'), // 'win', 'loss', NULL si pendiente
    pnl_simulado: real('pnl_simulado'),       // Profit/Loss en USD

    // Origen del escaneo que generó el trade
    trigger: text('trigger'),

    // Volcado del CLOB (solo si ejecutado_real = true)
    json_raw: text('json_raw').notNull(),
});

// ============================================================
// TABLA 6: BANKROLL HISTORY
// Tracking del bankroll por modelo para curva de equity y ROI.
// ============================================================
export const bankrollHistory = sqliteTable('bankroll_history', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    id_modelo: integer('id_modelo')
        .notNull()
        .references(() => modelo.id),
    id_trade: integer('id_trade')
        .references(() => trades.id), // NULL para depósitos/retiradas manuales
    bankroll_antes: real('bankroll_antes').notNull(),
    bankroll_despues: real('bankroll_despues').notNull(),
    cambio: real('cambio').notNull(),
    tipo_cambio: text('tipo_cambio').notNull(), // 'trade_win', 'trade_loss', 'deposit'
    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),
});

// ============================================================
// TABLA 7: ORDERBOOK SNAPSHOTS
// Capturas del CLOB para análisis retroactivo.
// ============================================================
export const orderbookSnapshots = sqliteTable('orderbook_snapshots', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    market_id: text('market_id')
        .notNull()
        .references(() => markets.id),
    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),
    json_raw: text('json_raw').notNull(),
});

// ============================================================
// TABLA 8: CIRCUIT BREAKER LOGS
// Logs de seguridad del presupuesto de API.
// ============================================================
export const circuitBreakerLogs = sqliteTable('circuit_breaker_logs', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    timestamp: integer('timestamp', { mode: 'timestamp_ms' }).notNull(),
    json_raw: text('json_raw').notNull(),
});
