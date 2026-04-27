/**
 * Seed inicial: inserta los modelos de estrategia definidos en el anteproyecto.
 * Ejecutar una sola vez después de la migración: npx tsx src/db/seed.ts
 */

import { db } from './index';
import { modelo } from './schema';
import { QUALITY_FILTERS } from '../config/filters';

const fmtTs = (d = new Date()) => { const p = (n: number) => n.toString().padStart(2,'0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth()+1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`; };

const modelos = [
    {
        nombre_estrategia: 'baseline_ev_positivo',
        descripcion_logica: 'Modelo activo principal. Captura todas las señales con EV positivo sin filtros de probabilidad. Los sub-conjuntos conservador/agresivo se obtienen como post-filtrado sobre estos datos.',
        estado: 'activo',
        config_json: JSON.stringify({
            minEdge: 0,
            minLiquidityUsd: QUALITY_FILTERS.minLiquidityUsd,
            maxPositionsPerMarket: QUALITY_FILTERS.maxPositionsPerMarket,
            kellyFraction: 0.50,
            maxPositionPercent: 1.0,
            oracle: 'pinnacle',
        }),
        created_at: fmtTs(),
        updated_at: fmtTs(),
    },
    {
        nombre_estrategia: 'kelly_variable',
        descripcion_logica: 'Kelly fraccional variable según zona de probabilidad. Zona central (19–81%): Kelly 50%, edge ≥ 2%. Zona extrema (<19% o >81%): Kelly 25%, edge ≥ 5%. Lógica no replicable por post-filtrado.',
        estado: 'pausado',
        config_json: JSON.stringify({
            kellyFractionNormal: 0.50,
            kellyFractionExtreme: 0.25,
            minEdgeNormal: 0.02,
            minEdgeExtreme: 0.05,
            extremeThresholdLow: 0.19,
            extremeThresholdHigh: 0.81,
            maxPositionPercent: 0.03,
            minLiquidityUsd: QUALITY_FILTERS.minLiquidityUsd,
            oracle: 'pinnacle',
        }),
        created_at: fmtTs(),
        updated_at: fmtTs(),
    },
];

async function seed() {
    console.log('🌱 Insertando modelos iniciales...');
    for (const m of modelos) {
        await db.insert(modelo).values(m).onConflictDoNothing();
        console.log(`   ✅ ${m.nombre_estrategia} (estado: ${m.estado})`);
    }
    console.log('✅ Seed completado.');
    process.exit(0);
}

seed().catch(e => {
    console.error('❌ Error en seed:', e);
    process.exit(1);
});
