import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

// ============================================================
// TABLA 1: MODELO
// ============================================================
export const modelo = sqliteTable('modelo', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    nombre_estrategia: text('nombre_estrategia').notNull().unique(),
    descripcion_logica: text('descripcion_logica'),
    estado: text('estado').notNull().default('activo'), // 'activo', 'pausado', 'archivado'
    config_json: text('config_json'),
    created_at: text('created_at').notNull(), // 'DD/MM/YYYY HH:mm:ss' UTC
    updated_at: text('updated_at').notNull(), // 'DD/MM/YYYY HH:mm:ss' UTC
});

// ============================================================
// TABLA 2: EVENTO
// ============================================================
export const evento = sqliteTable('evento', {
    id: text('id').primaryKey(), // ID del evento en The Odds API
    liga: text('liga').notNull(),
    equipo_local: text('equipo_local').notNull(),
    equipo_visitante: text('equipo_visitante').notNull(),
    fecha_tipoff: text('fecha_tipoff').notNull(), // 'DD/MM/YYYY HH:mm:ss' UTC
    resultado_final: text('resultado_final'), // 'local' | 'visitante' | 'empate' | NULL si pendiente
});

// ============================================================
// TABLA 3: SIGNALS
// Data Lake. Registra todas las lecturas del mercado.
// ============================================================
export const signals = sqliteTable('signals', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    id_modelo: integer('id_modelo')
        .notNull()
        .references(() => modelo.id),
    id_evento: text('id_evento')
        .notNull()
        .references(() => evento.id),
    timestamp: text('timestamp').notNull(), // 'DD/MM/YYYY HH:mm:ss' UTC
    equipo_evaluado: text('equipo_evaluado').notNull(),
    equipo_local: text('equipo_local').notNull(),
    equipo_visitante: text('equipo_visitante').notNull(),
    prob_oddsapi: real('prob_oddsapi').notNull(),
    prob_polymarket: real('prob_polymarket').notNull(),
    edge: real('edge').notNull(),
    ev_calculado: real('ev_calculado').notNull(),
    kelly_sugerido: real('kelly_sugerido').notNull(),
    trigger: text('trigger'),
    trade: integer('trade', { mode: 'boolean' }).notNull().default(false),
});

// ============================================================
// TABLA 4: TRADES
// ============================================================
export const trades = sqliteTable('trades', {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    id_signal: integer('id_signal')
        .notNull()
        .references(() => signals.id),
    id_modelo: integer('id_modelo')
        .notNull()
        .references(() => modelo.id),
    timestamp: text('timestamp').notNull(), // 'DD/MM/YYYY HH:mm:ss' UTC
    equipo_evaluado: text('equipo_evaluado').notNull(),
    tipo_operacion: text('tipo_operacion').notNull(), // 'BUY' | 'SELL'
    liquidez: real('liquidez').notNull().default(0),
    tokens_adquiridos: real('tokens_adquiridos').notNull(),
    cantidad_simulada: real('cantidad_simulada').notNull(),
    cuota_ejecutada: real('cuota_ejecutada').notNull(),
    kelly_aplicado: real('kelly_aplicado').notNull(),
    trigger: text('trigger'),
    resultado_final: text('resultado_final'), // 'win' | 'loss' | NULL si pendiente
    anomalia: text('anomalia'),               // 'BUG(evento lejano)' | NULL
    id_evento: text('id_evento')
        .notNull()
        .references(() => evento.id),
});
