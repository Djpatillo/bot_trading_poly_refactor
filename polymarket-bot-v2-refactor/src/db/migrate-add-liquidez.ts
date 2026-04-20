/**
 * Migración: añade columna liquidez a trades entre equipo_visitante y tokens_adquiridos
 * Ejecutar UNA sola vez: npx tsx src/db/migrate-add-liquidez.ts
 */
import Database from 'better-sqlite3';
import path from 'path';

const dbPath = path.resolve(__dirname, '../../polymarket_bot.sqlite');
const db = new Database(dbPath);

db.pragma('foreign_keys = OFF');

const migration = db.transaction(() => {
    db.exec(`
        CREATE TABLE trades_new (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            id_signal        INTEGER NOT NULL REFERENCES signals(id),
            id_modelo        INTEGER NOT NULL REFERENCES modelo(id),
            timestamp        INTEGER NOT NULL,
            equipo_local     TEXT    NOT NULL,
            equipo_visitante TEXT    NOT NULL,
            liquidez         REAL    NOT NULL DEFAULT 0,
            tokens_adquiridos REAL   NOT NULL,
            cantidad_simulada REAL   NOT NULL,
            cuota_ejecutada  REAL    NOT NULL,
            kelly_aplicado   REAL    NOT NULL,
            trigger          TEXT,
            resultado_final  TEXT
        )
    `);
    db.exec(`
        INSERT INTO trades_new
            (id, id_signal, id_modelo, timestamp, equipo_local, equipo_visitante,
             liquidez, tokens_adquiridos, cantidad_simulada, cuota_ejecutada,
             kelly_aplicado, trigger, resultado_final)
        SELECT
            id, id_signal, id_modelo, timestamp, equipo_local, equipo_visitante,
            0,
            tokens_adquiridos, cantidad_simulada, cuota_ejecutada,
            kelly_aplicado, trigger, resultado_final
        FROM trades
    `);
    db.exec(`DROP TABLE trades`);
    db.exec(`ALTER TABLE trades_new RENAME TO trades`);
});

try {
    migration();
    console.log('✅ Migración completada: columna liquidez añadida a trades.');
} catch (e) {
    console.error('❌ Error en migración:', e);
} finally {
    db.pragma('foreign_keys = ON');
    db.close();
}
