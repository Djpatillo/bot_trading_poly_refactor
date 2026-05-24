import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

// ============================================================
// TABLA 1: MODELO
// Define las reglas y metadatos de las estrategias cuantitativas.
// ============================================================
export const modelo = sqliteTable('modelo', {
    id_modelo: integer('id_modelo', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    nombre_estrategia: text('nombre_estrategia').notNull().unique(),
    descripcion_logica: text('descripcion_logica'),
    estado_simulacion: text('estado_simulacion').notNull().default('activo'), // 'activo' | 'pausado' | 'archivado'
});

// ============================================================
// TABLA 2: EVENTO
// Fuente de verdad del mundo físico.
// ============================================================
export const evento = sqliteTable('evento', {
    id_evento: text('id_evento').primaryKey(), // ID del evento en The Odds API
    equipo_local: text('equipo_local').notNull(),
    equipo_visitante: text('equipo_visitante').notNull(),
    fecha_tipoff: text('fecha_tipoff').notNull(), // 'DD/MM/YYYY HH:mm:ss' UTC
    resultado_real: text('resultado_real'), // 'local' | 'visitante' | 'empate' | NULL si pendiente
});

// ============================================================
// TABLA 3: SIGNAL
// Data Lake masivo. Registra todas las lecturas asíncronas del mercado,
// independientemente de si generaron una operación o no.
// Evita el sesgo de supervivencia.
// ============================================================
export const signal = sqliteTable('signal', {
    id_signal: integer('id_signal', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    id_evento: text('id_evento')
        .notNull()
        .references(() => evento.id_evento),
    id_modelo: integer('id_modelo')
        .notNull()
        .references(() => modelo.id_modelo),
    timestamp: text('timestamp').notNull(),      // 'DD/MM/YYYY HH:mm:ss' UTC
    prob_oddsapi: real('prob_oddsapi').notNull(), // Probabilidad implícita Pinnacle
    cuota_polymarket: real('cuota_polymarket').notNull(), // Precio best ask en Polymarket
    ev_calculado: real('ev_calculado').notNull(), // Valor esperado calculado
    kelly_sugerido: real('kelly_sugerido').notNull(), // Fracción Kelly sugerida
});

// ============================================================
// TABLA 4: TRADE
// Registra las operaciones de simulación financiera ejecutadas.
// pnl_simulado usa fee corregido 0.98 (Polymarket cobra 2% en resolución).
//
// Fórmulas pnl_simulado:
//   BUY  win  → cantidad_simulada × (0.98 / cuota_ejecutada − 1)
//   BUY  loss → −cantidad_simulada
//   SELL win  → +cantidad_simulada   (el equipo perdió; venta fue acertada)
//   SELL loss → −tokens × (0.98 − cuota_ejecutada)  (el equipo ganó; venta fue error)
//   pendiente → NULL
// ============================================================
export const trade = sqliteTable('trade', {
    id_trade: integer('id_trade', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    id_signal: integer('id_signal')
        .notNull()
        .references(() => signal.id_signal),
    tipo_orden: text('tipo_orden').notNull(),         // 'BUY' | 'SELL'
    cantidad_simulada: real('cantidad_simulada').notNull(), // Capital simulado en USD
    cuota_ejecutada: real('cuota_ejecutada').notNull(),     // Precio del token en el momento de ejecución
    estado_posicion: text('estado_posicion'),               // 'win' | 'loss' | NULL si pendiente
    pnl_simulado: real('pnl_simulado'),                     // Pérdidas y Ganancias simuladas en USD
});
