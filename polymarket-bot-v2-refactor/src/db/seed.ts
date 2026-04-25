/**
 * Seed inicial: inserta los modelos de estrategia definidos en el anteproyecto.
 * Ejecutar una sola vez después de la migración: npx tsx src/db/seed.ts
 */

import { db } from './index';
import { modelo } from './schema';
import { QUALITY_FILTERS, KELLY_CONFIG } from '../config/filters';

const fmtTs = (d = new Date()) => { const p = (n: number) => n.toString().padStart(2,'0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth()+1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`; };

const modelos = [
    {
        nombre_estrategia: 'conservador_filtrado',
        descripcion_logica: 'Modelo activo principal. EV+ con filtros de calidad: probabilidad 30-70%, edge >3%, liquidez >$500. Kelly 25% fraccional, cap 3%.',
        estado: 'activo',
        config_json: JSON.stringify({
            minProbability: 0.19,
            maxProbability: 0.81,
            minEdge: 0.02,
            minLiquidityUsd: QUALITY_FILTERS.minLiquidityUsd,
            maxPositionsPerMarket: QUALITY_FILTERS.maxPositionsPerMarket,
            kellyFraction: 0.50,
            maxPositionPercent: KELLY_CONFIG.maxPositionPercent,
            oracle: 'pinnacle',
        }),
        created_at: fmtTs(),
        updated_at: fmtTs(),
    },
    {
        nombre_estrategia: 'baseline_ev_positivo',
        descripcion_logica: 'Baseline sin filtros de probabilidad. Cualquier señal con EV > 0. Propósito: comparación de rendimiento contra el modelo conservador.',
        estado: 'pausado',
        config_json: JSON.stringify({
            minEdge: 0,
            kellyFraction: 0.50,
            maxPositionPercent: 1.0,
            oracle: 'pinnacle',
        }),
        created_at: fmtTs(),
        updated_at: fmtTs(),
    },
    {
        nombre_estrategia: 'agresivo_alto_edge',
        descripcion_logica: 'Solo señales con edge >5%, sin filtro de probabilidad. Prueba si edges altos compensan el riesgo de extremos.',
        estado: 'pausado',
        config_json: JSON.stringify({
            minEdge: 0.05,
            kellyFraction: 0.50,
            maxPositionPercent: 0.10,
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
