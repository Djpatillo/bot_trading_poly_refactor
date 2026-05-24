/**
 * migrate-v5.ts
 * Migración a arquitectura simplificada para presentación TFG.
 *
 * Cambios por tabla:
 *   modelo  → elimina config_json, created_at, updated_at; renombra estado → estado_simulacion
 *   evento  → elimina liga; renombra resultado_final → resultado_real
 *   signals → pasa a llamarse "signal"; elimina equipo_evaluado, equipo_local, equipo_visitante,
 *             edge, trigger, trade; renombra prob_polymarket → cuota_polymarket
 *   trades  → pasa a llamarse "trade"; elimina id_modelo, timestamp, equipo_evaluado, liquidez,
 *             tokens_adquiridos, kelly_aplicado, trigger, anomalia, id_evento;
 *             renombra tipo_operacion → tipo_orden, resultado_final → estado_posicion;
 *             añade pnl_simulado (fórmula corregida con fee 0.98)
 */

import Database from 'better-sqlite3';
import path from 'path';

const DB_PATH = path.join(process.cwd(), 'polymarket_bot.sqlite');
const db = new Database(DB_PATH);

// Verificar counts antes de migrar
console.log('📊 Estado antes de la migración:');
for (const t of ['modelo', 'evento', 'signals', 'trades']) {
    const row = db.prepare(`SELECT COUNT(*) as n FROM [${t}]`).get() as { n: number };
    console.log(`   ${t}: ${row.n} filas`);
}

// Desactivar foreign keys durante la migración
db.pragma('foreign_keys = OFF');

const migrate = db.transaction(() => {

    // ============================================================
    // PASO 1: MODELO
    // id → id_modelo | estado → estado_simulacion
    // Eliminar: config_json, created_at, updated_at
    // ============================================================
    console.log('\n🔄 Migrando tabla modelo...');
    db.exec(`
        CREATE TABLE modelo_new (
            id_modelo         INTEGER PRIMARY KEY AUTOINCREMENT,
            nombre_estrategia TEXT NOT NULL UNIQUE,
            descripcion_logica TEXT,
            estado_simulacion TEXT NOT NULL DEFAULT 'activo'
        )
    `);

    const modelosInsertados = db.prepare(`
        INSERT INTO modelo_new (id_modelo, nombre_estrategia, descripcion_logica, estado_simulacion)
        SELECT id, nombre_estrategia, descripcion_logica, estado
        FROM modelo
    `).run();
    console.log(`   ✅ ${modelosInsertados.changes} modelos migrados`);

    db.exec(`DROP TABLE modelo`);
    db.exec(`ALTER TABLE modelo_new RENAME TO modelo`);

    // ============================================================
    // PASO 2: EVENTO
    // id → id_evento | resultado_final → resultado_real
    // Eliminar: liga
    // ============================================================
    console.log('🔄 Migrando tabla evento...');
    db.exec(`
        CREATE TABLE evento_new (
            id_evento        TEXT PRIMARY KEY,
            equipo_local     TEXT NOT NULL,
            equipo_visitante TEXT NOT NULL,
            fecha_tipoff     TEXT NOT NULL,
            resultado_real   TEXT
        )
    `);

    const eventosInsertados = db.prepare(`
        INSERT INTO evento_new (id_evento, equipo_local, equipo_visitante, fecha_tipoff, resultado_real)
        SELECT id, equipo_local, equipo_visitante, fecha_tipoff, resultado_final
        FROM evento
    `).run();
    console.log(`   ✅ ${eventosInsertados.changes} eventos migrados`);

    db.exec(`DROP TABLE evento`);
    db.exec(`ALTER TABLE evento_new RENAME TO evento`);

    // ============================================================
    // PASO 3: SIGNAL (antes signals)
    // id → id_signal | prob_polymarket → cuota_polymarket
    // Eliminar: equipo_evaluado, equipo_local, equipo_visitante, edge, trigger, trade
    // Las FKs apuntan ya a los nombres finales (modelo y evento)
    // ============================================================
    console.log('🔄 Migrando tabla signals → signal...');
    db.exec(`
        CREATE TABLE signal (
            id_signal        INTEGER PRIMARY KEY AUTOINCREMENT,
            id_evento        TEXT    NOT NULL REFERENCES evento(id_evento),
            id_modelo        INTEGER NOT NULL REFERENCES modelo(id_modelo),
            timestamp        TEXT    NOT NULL,
            prob_oddsapi     REAL    NOT NULL,
            cuota_polymarket REAL    NOT NULL,
            ev_calculado     REAL    NOT NULL,
            kelly_sugerido   REAL    NOT NULL
        )
    `);

    const signalsInsertadas = db.prepare(`
        INSERT INTO signal (id_signal, id_evento, id_modelo, timestamp, prob_oddsapi, cuota_polymarket, ev_calculado, kelly_sugerido)
        SELECT id, id_evento, id_modelo, timestamp, prob_oddsapi, prob_polymarket, ev_calculado, kelly_sugerido
        FROM signals
    `).run();
    console.log(`   ✅ ${signalsInsertadas.changes} signals migradas`);

    db.exec(`DROP TABLE signals`);

    // ============================================================
    // PASO 4: TRADE (antes trades)
    // id → id_trade | tipo_operacion → tipo_orden | resultado_final → estado_posicion
    // Eliminar: id_modelo, timestamp, equipo_evaluado, liquidez, tokens_adquiridos,
    //           kelly_aplicado, trigger, anomalia, id_evento
    // Nueva columna: pnl_simulado (fee corregido 0.98, sesión 23-may-2026)
    //
    // Fórmulas pnl_simulado:
    //   BUY  win  → cantidad_simulada * (0.98 / cuota_ejecutada - 1)
    //   BUY  loss → -cantidad_simulada
    //   SELL win  → +cantidad_simulada   (fee lo paga el comprador al resolver)
    //   SELL loss → -|tokens_adquiridos| * (0.98 - cuota_ejecutada)
    //   pendiente → NULL
    // ============================================================
    console.log('🔄 Migrando tabla trades → trade...');
    db.exec(`
        CREATE TABLE trade (
            id_trade         INTEGER PRIMARY KEY AUTOINCREMENT,
            id_signal        INTEGER NOT NULL REFERENCES signal(id_signal),
            tipo_orden       TEXT    NOT NULL,
            cantidad_simulada REAL   NOT NULL,
            cuota_ejecutada  REAL    NOT NULL,
            estado_posicion  TEXT,
            pnl_simulado     REAL
        )
    `);

    const tradesInsertados = db.prepare(`
        INSERT INTO trade (id_trade, id_signal, tipo_orden, cantidad_simulada, cuota_ejecutada, estado_posicion, pnl_simulado)
        SELECT
            t.id,
            t.id_signal,
            t.tipo_operacion,
            t.cantidad_simulada,
            t.cuota_ejecutada,
            t.resultado_final,
            CASE
                WHEN t.tipo_operacion = 'BUY' AND t.resultado_final = 'win'
                    THEN ROUND(t.cantidad_simulada * (0.98 / t.cuota_ejecutada - 1), 4)
                WHEN t.tipo_operacion = 'BUY' AND t.resultado_final = 'loss'
                    THEN ROUND(-t.cantidad_simulada, 4)
                WHEN t.tipo_operacion = 'SELL' AND t.resultado_final = 'win'
                    THEN ROUND(t.cantidad_simulada, 4)
                WHEN t.tipo_operacion = 'SELL' AND t.resultado_final = 'loss'
                    THEN ROUND(-ABS(COALESCE(t.tokens_adquiridos, 0)) * (0.98 - t.cuota_ejecutada), 4)
                ELSE NULL
            END
        FROM trades t
    `).run();
    console.log(`   ✅ ${tradesInsertados.changes} trades migrados`);

    db.exec(`DROP TABLE trades`);
});

// Ejecutar migración
migrate();

// Reactivar foreign keys
db.pragma('foreign_keys = ON');

// ============================================================
// VERIFICACIÓN FINAL
// ============================================================
console.log('\n📊 Estado tras la migración:');
for (const t of ['modelo', 'evento', 'signal', 'trade']) {
    const row = db.prepare(`SELECT COUNT(*) as n FROM [${t}]`).get() as { n: number };
    const cols = (db.prepare(`PRAGMA table_info([${t}])`).all() as any[]).map((c: any) => c.name);
    console.log(`   ${t} (${row.n} filas): ${cols.join(', ')}`);
}

// Verificar pnl_simulado
const pnlStats = db.prepare(`
    SELECT
        estado_posicion,
        COUNT(*) as n,
        ROUND(SUM(pnl_simulado), 2) as pnl_total,
        SUM(CASE WHEN pnl_simulado IS NULL THEN 1 ELSE 0 END) as sin_pnl
    FROM trade
    GROUP BY estado_posicion
`).all() as any[];

console.log('\n💰 Verificación pnl_simulado:');
for (const r of pnlStats) {
    console.log(`   estado_posicion='${r.estado_posicion}': ${r.n} trades, PnL total=${r.pnl_total}, sin PnL=${r.sin_pnl}`);
}

db.close();
console.log('\n✅ Migración v5 completada con éxito.');
