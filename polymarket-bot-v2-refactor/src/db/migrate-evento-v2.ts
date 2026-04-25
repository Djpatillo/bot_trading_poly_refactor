/**
 * Migración evento v2:
 * - fecha_tipoff: integer (ms) → text 'DD/MM/YYYY HH:mm:ss' UTC
 * - resultado_local + resultado_visitante → resultado_final ('local'|'visitante'|'empate'|NULL)
 */

import Database from 'better-sqlite3';
import path from 'path';

const db = new Database(path.resolve(__dirname, '../../polymarket_bot.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = OFF');

function formatTs(ms: number): string {
    const d = new Date(ms);
    const p = (n: number) => n.toString().padStart(2, '0');
    return `${p(d.getUTCDate())}/${p(d.getUTCMonth()+1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function deriveResultado(local: number | null, visitante: number | null): string | null {
    if (local === null || visitante === null) return null;
    if (local > visitante) return 'local';
    if (visitante > local) return 'visitante';
    return 'empate';
}

console.log('🔄 Iniciando migración evento → v2...');

const rows = db.prepare('SELECT id, fecha_tipoff, resultado_local, resultado_visitante FROM evento').all() as any[];
console.log(`   Eventos existentes: ${rows.length}`);

db.exec(`
    CREATE TABLE evento_v2 (
        id TEXT PRIMARY KEY,
        liga TEXT NOT NULL,
        equipo_local TEXT NOT NULL,
        equipo_visitante TEXT NOT NULL,
        fecha_tipoff TEXT NOT NULL,
        resultado_final TEXT
    )
`);

db.exec(`
    INSERT INTO evento_v2 (id, liga, equipo_local, equipo_visitante, fecha_tipoff)
    SELECT id, liga, equipo_local, equipo_visitante, '??/??/???? ??:??:??' FROM evento
`);

const updateStmt = db.prepare('UPDATE evento_v2 SET fecha_tipoff=?, resultado_final=? WHERE id=?');

for (const row of rows) {
    const fechaFormateada = formatTs(row.fecha_tipoff);
    const resultado = deriveResultado(row.resultado_local, row.resultado_visitante);
    updateStmt.run(fechaFormateada, resultado, row.id);
}

db.exec('DROP TABLE evento');
db.exec('ALTER TABLE evento_v2 RENAME TO evento');

db.pragma('foreign_keys = ON');
console.log(`   Eventos migrados: ${rows.length}`);
console.log('✅ Migración completada.');
