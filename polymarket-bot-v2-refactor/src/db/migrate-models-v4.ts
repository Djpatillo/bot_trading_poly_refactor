/**
 * Migración v4: consolidación a 2 modelos operativos
 *
 * Cambios:
 * - Archiva conservador_filtrado (sus filtros se aplican como post-filtrado sobre baseline)
 * - Archiva agresivo_alto_edge (ídem)
 * - Activa baseline_ev_positivo como modelo principal
 * - Inserta kelly_variable si no existe (único modelo con lógica no replicable por filtrado)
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

console.log('🔄 Iniciando migración modelos → v4...');

// Archivar modelos eliminados
const archivados = db.prepare(`
    UPDATE modelo SET estado = 'archivado', updated_at = ?
    WHERE nombre_estrategia IN ('conservador_filtrado', 'agresivo_alto_edge')
`).run(fmtTs());
console.log(`   Modelos archivados: ${archivados.changes}`);

// Activar baseline como modelo principal
const activado = db.prepare(`
    UPDATE modelo SET estado = 'activo', updated_at = ?
    WHERE nombre_estrategia = 'baseline_ev_positivo'
`).run(fmtTs());
console.log(`   baseline_ev_positivo activado: ${activado.changes > 0 ? '✅' : '⚠️ no encontrado'}`);

// Insertar kelly_variable si no existe
const existente = db.prepare(`SELECT id FROM modelo WHERE nombre_estrategia = 'kelly_variable'`).get();
if (!existente) {
    const kellyConfig = JSON.stringify({
        kellyFractionNormal: 0.50,
        kellyFractionExtreme: 0.25,
        minEdgeNormal: 0.02,
        minEdgeExtreme: 0.05,
        extremeThresholdLow: 0.19,
        extremeThresholdHigh: 0.81,
        maxPositionPercent: 0.03,
        minLiquidityUsd: 500,
        oracle: 'pinnacle',
    });
    const ts = fmtTs();
    db.prepare(`
        INSERT INTO modelo (nombre_estrategia, descripcion_logica, estado, config_json, created_at, updated_at)
        VALUES (?, ?, 'pausado', ?, ?, ?)
    `).run(
        'kelly_variable',
        'Modelo con Kelly fraccional variable según zona de probabilidad. Zona central (19–81%): Kelly 50%, edge ≥ 2%. Zona extrema (<19% o >81%): Kelly 25%, edge ≥ 5%.',
        kellyConfig,
        ts,
        ts
    );
    console.log(`   kelly_variable insertado ✅`);
} else {
    console.log(`   kelly_variable ya existe (id: ${(existente as any).id}) ✅`);
}

// Resumen final
const modelos = db.prepare(`SELECT id, nombre_estrategia, estado FROM modelo ORDER BY id`).all();
console.log('\n📋 Estado final de modelos:');
for (const m of modelos as any[]) {
    const icon = m.estado === 'activo' ? '★' : m.estado === 'pausado' ? '🟡' : '🗄️';
    console.log(`   ${icon} [${m.id}] ${m.nombre_estrategia} (${m.estado})`);
}

console.log('\n✅ Migración completada.');
