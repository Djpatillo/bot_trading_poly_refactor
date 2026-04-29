/**
 * Migración v7: ajuste de edges mínimos
 *
 * - conservador_filtrado:  minEdge 2%   → 1.25%
 * - agresivo_alto_edge:    minEdge 5%   → 2.5%
 * - kelly_variable:        minEdge 0%   → 1.25% (central y extremo)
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

const updates: { nombre: string; patch: Record<string, number> }[] = [
    { nombre: 'conservador_filtrado', patch: { minEdge: 0.0125 } },
    { nombre: 'agresivo_alto_edge',   patch: { minEdge: 0.025  } },
    { nombre: 'kelly_variable',       patch: { minEdgeNormal: 0.0125, minEdgeExtreme: 0.0125 } },
];

console.log('🔄 Iniciando migración modelos → v7...');

const ts = fmtTs();
for (const { nombre, patch } of updates) {
    const row = db.prepare(`SELECT config_json FROM modelo WHERE nombre_estrategia = ?`).get(nombre) as { config_json: string } | undefined;
    if (!row) { console.warn(`   ⚠️ ${nombre} no encontrado`); continue; }

    const config = { ...JSON.parse(row.config_json), ...patch };
    db.prepare(`UPDATE modelo SET config_json = ?, updated_at = ? WHERE nombre_estrategia = ?`).run(JSON.stringify(config), ts, nombre);

    const changes = Object.entries(patch).map(([k, v]) => `${k}=${(v * 100).toFixed(2)}%`).join(', ');
    console.log(`   ✅ ${nombre}: ${changes}`);
}

console.log('\n✅ Migración completada.');
