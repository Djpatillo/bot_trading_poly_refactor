/**
 * Migración timestamps v1:
 * Convierte todos los campos INTEGER timestamp_ms a TEXT 'DD/MM/YYYY HH:mm:ss' UTC.
 * Tablas: modelo (created_at, updated_at), signals (timestamp), trades (timestamp)
 */

import Database from 'better-sqlite3';
import path from 'path';

const db = new Database(path.resolve(__dirname, '../../polymarket_bot.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF');

function fmtTs(ms: number): string {
    const d = new Date(ms);
    const p = (n: number) => n.toString().padStart(2, '0');
    return `${p(d.getUTCDate())}/${p(d.getUTCMonth()+1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function migrateTable(
    tableName: string,
    cols: string[],
    createSql: string,
    insertSql: string
) {
    const rows = db.prepare(`SELECT * FROM ${tableName}`).all() as any[];
    console.log(`\n📋 ${tableName}: ${rows.length} filas`);

    db.exec(createSql);
    const insertStmt = db.prepare(insertSql);

    for (const row of rows) {
        const converted: any = { ...row };
        for (const col of cols) {
            if (typeof converted[col] === 'number') {
                converted[col] = fmtTs(converted[col]);
            }
        }
        insertStmt.run(converted);
    }

    db.exec(`DROP TABLE ${tableName}`);
    db.exec(`ALTER TABLE ${tableName}_v2 RENAME TO ${tableName}`);
    console.log(`   ✅ ${rows.length} filas migradas`);
}

console.log('🔄 Migrando timestamps a formato DD/MM/YYYY HH:mm:ss...');

// ── modelo ──────────────────────────────────────────────────────────────────
migrateTable('modelo', ['created_at', 'updated_at'],
    `CREATE TABLE modelo_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre_estrategia TEXT NOT NULL UNIQUE,
        descripcion_logica TEXT,
        estado TEXT NOT NULL DEFAULT 'activo',
        config_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )`,
    `INSERT INTO modelo_v2 VALUES (
        $id, $nombre_estrategia, $descripcion_logica, $estado,
        $config_json, $created_at, $updated_at
    )`
);

// ── signals ──────────────────────────────────────────────────────────────────
migrateTable('signals', ['timestamp'],
    `CREATE TABLE signals_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        id_modelo INTEGER NOT NULL REFERENCES modelo(id),
        id_evento TEXT NOT NULL REFERENCES evento(id),
        timestamp TEXT NOT NULL,
        equipo_evaluado TEXT NOT NULL,
        equipo_local TEXT NOT NULL,
        equipo_visitante TEXT NOT NULL,
        prob_oddsapi REAL NOT NULL,
        prob_polymarket REAL NOT NULL,
        edge REAL NOT NULL,
        ev_calculado REAL NOT NULL,
        kelly_sugerido REAL NOT NULL,
        trigger TEXT,
        trade INTEGER NOT NULL DEFAULT 0
    )`,
    `INSERT INTO signals_v2 VALUES (
        $id, $id_modelo, $id_evento, $timestamp,
        $equipo_evaluado, $equipo_local, $equipo_visitante,
        $prob_oddsapi, $prob_polymarket, $edge,
        $ev_calculado, $kelly_sugerido, $trigger, $trade
    )`
);

// ── trades ───────────────────────────────────────────────────────────────────
migrateTable('trades', ['timestamp'],
    `CREATE TABLE trades_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        id_signal INTEGER NOT NULL REFERENCES signals(id),
        id_modelo INTEGER NOT NULL REFERENCES modelo(id),
        timestamp TEXT NOT NULL,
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
    )`,
    `INSERT INTO trades_v2 VALUES (
        $id, $id_signal, $id_modelo, $timestamp,
        $equipo_evaluado, $tipo_operacion,
        $liquidez, $tokens_adquiridos, $cantidad_simulada,
        $cuota_ejecutada, $kelly_aplicado, $trigger, $resultado_final,
        $id_evento
    )`
);

db.pragma('foreign_keys = ON');
console.log('\n✅ Migración de timestamps completada.');
