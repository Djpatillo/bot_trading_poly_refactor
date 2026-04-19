/**
 * Script de migración manual — refactorización de schema v2
 * Ejecutar UNA sola vez: npx tsx src/db/migrate.ts
 */
import Database from 'better-sqlite3';
import path from 'path';

const dbPath = path.resolve(__dirname, '../../polymarket_bot.sqlite');
const db = new Database(dbPath);

db.pragma('foreign_keys = OFF');

const migration = db.transaction(() => {

    // ── Eliminar tablas obsoletas ──────────────────────────────────
    db.exec(`DROP TABLE IF EXISTS bankroll_history`);
    db.exec(`DROP TABLE IF EXISTS circuit_breaker_logs`);
    db.exec(`DROP TABLE IF EXISTS orderbook_snapshots`);

    // ── Reconstruir signals ────────────────────────────────────────
    db.exec(`
        CREATE TABLE signals_new (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            id_modelo      INTEGER NOT NULL REFERENCES modelo(id),
            id_evento      TEXT    NOT NULL REFERENCES evento(id),
            timestamp      INTEGER NOT NULL,
            equipo_evaluado TEXT   NOT NULL,
            equipo_local   TEXT    NOT NULL,
            equipo_visitante TEXT  NOT NULL,
            prob_oddsapi   REAL    NOT NULL,
            prob_polymarket REAL   NOT NULL,
            edge           REAL    NOT NULL,
            ev_calculado   REAL    NOT NULL,
            kelly_sugerido REAL    NOT NULL,
            trigger        TEXT,
            trade          INTEGER NOT NULL DEFAULT 0
        )
    `);
    db.exec(`
        INSERT INTO signals_new
            (id, id_modelo, id_evento, timestamp, equipo_evaluado,
             equipo_local, equipo_visitante,
             prob_oddsapi, prob_polymarket, edge, ev_calculado, kelly_sugerido, trigger, trade)
        SELECT
            s.id, s.id_modelo, s.id_evento, s.timestamp, s.equipo_evaluado,
            COALESCE(e.equipo_local, ''),
            COALESCE(e.equipo_visitante, ''),
            s.prob_oddsapi,
            s.cuota_polymarket,
            s.edge, s.ev_calculado, s.kelly_sugerido, s.trigger,
            CASE WHEN EXISTS (SELECT 1 FROM trades t WHERE t.id_signal = s.id) THEN 1 ELSE 0 END
        FROM signals s
        LEFT JOIN evento e ON s.id_evento = e.id
    `);
    db.exec(`DROP TABLE signals`);
    db.exec(`ALTER TABLE signals_new RENAME TO signals`);

    // ── Reconstruir trades ─────────────────────────────────────────
    db.exec(`
        CREATE TABLE trades_new (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            id_signal        INTEGER NOT NULL REFERENCES signals(id),
            id_modelo        INTEGER NOT NULL REFERENCES modelo(id),
            timestamp        INTEGER NOT NULL,
            equipo_local     TEXT    NOT NULL,
            equipo_visitante TEXT    NOT NULL,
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
            (id, id_signal, id_modelo, timestamp,
             equipo_local, equipo_visitante,
             tokens_adquiridos, cantidad_simulada, cuota_ejecutada, kelly_aplicado,
             trigger, resultado_final)
        SELECT
            t.id, t.id_signal,
            COALESCE(s.id_modelo, 1),
            t.timestamp_entrada,
            COALESCE(e.equipo_local, ''),
            COALESCE(e.equipo_visitante, ''),
            t.tokens_adquiridos, t.cantidad_simulada, t.cuota_ejecutada, t.kelly_aplicado,
            t.trigger, t.resultado_final
        FROM trades t
        LEFT JOIN signals s ON t.id_signal = s.id
        LEFT JOIN evento e  ON s.id_evento = e.id
    `);
    db.exec(`DROP TABLE trades`);
    db.exec(`ALTER TABLE trades_new RENAME TO trades`);

    // ── Reconstruir evento ─────────────────────────────────────────
    db.exec(`
        CREATE TABLE evento_new (
            id                  TEXT PRIMARY KEY,
            liga                TEXT NOT NULL,
            equipo_local        TEXT NOT NULL,
            equipo_visitante    TEXT NOT NULL,
            fecha_tipoff        INTEGER NOT NULL,
            resultado_local     INTEGER,
            resultado_visitante INTEGER
        )
    `);
    db.exec(`
        INSERT INTO evento_new
            (id, liga, equipo_local, equipo_visitante, fecha_tipoff,
             resultado_local, resultado_visitante)
        SELECT id, COALESCE(liga, ''), equipo_local, equipo_visitante, fecha_tipoff,
               resultado_local, resultado_visitante
        FROM evento
    `);
    db.exec(`DROP TABLE evento`);
    db.exec(`ALTER TABLE evento_new RENAME TO evento`);

    // ── Eliminar tabla markets (tras reconstruir signals que la referenciaba) ──
    db.exec(`DROP TABLE IF EXISTS markets`);
});

try {
    migration();
    console.log('✅ Migración completada correctamente.');
} catch (e) {
    console.error('❌ Error en migración:', e);
} finally {
    db.pragma('foreign_keys = ON');
    db.close();
}
