/**
 * Migración v3: rediseño de la tabla trades
 *
 * Cambios:
 * - Elimina equipo_local y equipo_visitante
 * - Añade equipo_evaluado (derivado de signals.equipo_evaluado)
 * - Añade tipo_operacion ('BUY' si tokens_adquiridos >= 0, 'SELL' si < 0)
 * - Añade id_evento al final (derivado de signals.id_evento)
 */

import Database from 'better-sqlite3';
import path from 'path';

const dbPath = path.resolve(__dirname, '../../polymarket_bot.sqlite');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF');

console.log('🔄 Iniciando migración trades → v3...');

const existingTrades = (db.prepare('SELECT COUNT(*) as n FROM trades').get() as { n: number }).n;
console.log(`   Trades existentes: ${existingTrades}`);

db.exec(`
    CREATE TABLE trades_v3 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        id_signal INTEGER NOT NULL REFERENCES signals(id),
        id_modelo INTEGER NOT NULL REFERENCES modelo(id),
        timestamp INTEGER NOT NULL,
        equipo_evaluado TEXT NOT NULL,
        tipo_operacion TEXT NOT NULL,
        liquidez REAL NOT NULL DEFAULT 0,
        tokens_adquiridos REAL NOT NULL,
        cantidad_simulada REAL NOT NULL,
        cuota_ejecutada REAL NOT NULL,
        kelly_aplicado REAL NOT NULL,
        trigger TEXT,
        resultado_final TEXT,
        id_evento TEXT NOT NULL REFERENCES evento(id)
    )
`);

const inserted = db.prepare(`
    INSERT INTO trades_v3 (
        id, id_signal, id_modelo, timestamp,
        equipo_evaluado, tipo_operacion,
        liquidez, tokens_adquiridos, cantidad_simulada,
        cuota_ejecutada, kelly_aplicado, trigger, resultado_final,
        id_evento
    )
    SELECT
        t.id,
        t.id_signal,
        t.id_modelo,
        t.timestamp,
        s.equipo_evaluado,
        CASE WHEN t.tokens_adquiridos >= 0 THEN 'BUY' ELSE 'SELL' END,
        t.liquidez,
        t.tokens_adquiridos,
        t.cantidad_simulada,
        t.cuota_ejecutada,
        t.kelly_aplicado,
        t.trigger,
        t.resultado_final,
        s.id_evento
    FROM trades t
    INNER JOIN signals s ON t.id_signal = s.id
`).run();

console.log(`   Filas migradas: ${inserted.changes}`);

db.exec(`DROP TABLE trades`);
db.exec(`ALTER TABLE trades_v3 RENAME TO trades`);

db.pragma('foreign_keys = ON');

console.log('✅ Migración completada.');
console.log(`   Nueva estructura: id | id_signal | id_modelo | timestamp | equipo_evaluado | tipo_operacion | liquidez | tokens_adquiridos | cantidad_simulada | cuota_ejecutada | kelly_aplicado | trigger | resultado_final | id_evento`);
