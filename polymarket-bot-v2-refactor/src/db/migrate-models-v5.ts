/**
 * Migración v5: kelly_variable — edge mínimo 0% en ambas zonas
 *
 * Motivo: recoger el máximo de datos para filtrar analíticamente después.
 * Los edges mínimos (2% central, 5% extremo) se aplicarán como post-filtrado.
 */

import Database from 'better-sqlite3';
import path from 'path';

const dbPath = path.resolve(__dirname, '../../polymarket_bot.sqlite');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');

const fmtTs = () => {
    const d = new Date();
    const p = (n: number) => n.toString().padStart(2, '0');
    return `${p(d.getUTCDate())}/${p(d.getUTCMonth()+1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};

console.log('🔄 Iniciando migración modelos → v5...');

const row = db.prepare(`SELECT config_json FROM modelo WHERE nombre_estrategia = 'kelly_variable'`).get() as { config_json: string } | undefined;

if (!row) {
    console.error('❌ kelly_variable no encontrado en BD. Ejecuta migrate-models-v4.ts primero.');
    process.exit(1);
}

const config = JSON.parse(row.config_json);
config.minEdgeNormal = 0;
config.minEdgeExtreme = 0;

db.prepare(`
    UPDATE modelo SET config_json = ?, updated_at = ?
    WHERE nombre_estrategia = 'kelly_variable'
`).run(JSON.stringify(config), fmtTs());

console.log('✅ kelly_variable actualizado:');
console.log(`   minEdgeNormal:  0% (antes: 2%)`);
console.log(`   minEdgeExtreme: 0% (antes: 5%)`);
