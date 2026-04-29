/**
 * Migración v6: reincorporar conservador_filtrado y agresivo_alto_edge
 *
 * Motivo: el post-filtrado sobre baseline NO equivale a un modelo independiente.
 * El anti-average-down opera por (id_modelo + id_evento + equipo_evaluado):
 * si baseline entra a 0.1% de edge, bloquea ese partido para siempre en ese modelo.
 * Un modelo con minEdge=2% no habría entrado al 0.1% y sí entraría al 2%.
 * Los modelos deben ser ejecutores independientes.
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

console.log('🔄 Iniciando migración modelos → v6...');

const ts = fmtTs();

const result = db.prepare(`
    UPDATE modelo SET estado = 'pausado', updated_at = ?
    WHERE nombre_estrategia IN ('conservador_filtrado', 'agresivo_alto_edge')
      AND estado = 'archivado'
`).run(ts);

console.log(`   Modelos reincorporados: ${result.changes}`);

const modelos = db.prepare(`SELECT id, nombre_estrategia, estado FROM modelo ORDER BY id`).all();
console.log('\n📋 Estado final de modelos:');
for (const m of modelos as any[]) {
    const icon = m.estado === 'activo' ? '★' : m.estado === 'pausado' ? '🟡' : '🗄️';
    console.log(`   ${icon} [${m.id}] ${m.nombre_estrategia} (${m.estado})`);
}

console.log('\n✅ Migración completada.');
