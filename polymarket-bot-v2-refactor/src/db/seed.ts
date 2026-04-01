/**
 * Seed inicial: inserta los modelos de estrategia definidos en el anteproyecto.
 * Ejecutar una sola vez después de la migración: npx tsx src/db/seed.ts
 */

import { db } from './index';
import { modelo } from './schema';
import { QUALITY_FILTERS, KELLY_CONFIG } from '../config/filters';

const modelos = [
    {
        nombre_estrategia: 'conservador_filtrado',
        descripcion_logica: 'Modelo activo principal. EV+ con filtros de calidad: probabilidad 30-70%, edge >3%, liquidez >$500. Kelly 25% fraccional, cap 3%.',
        estado: 'activo',
        config_json: JSON.stringify({
            minProbability: QUALITY_FILTERS.minProbability,
            maxProbability: QUALITY_FILTERS.maxProbability,
            minEdge: QUALITY_FILTERS.minEdge,
            minLiquidityUsd: QUALITY_FILTERS.minLiquidityUsd,
            maxPositionsPerMarket: QUALITY_FILTERS.maxPositionsPerMarket,
            kellyFraction: KELLY_CONFIG.fraction,
            maxPositionPercent: KELLY_CONFIG.maxPositionPercent,
            oracle: 'pinnacle',
        }),
        created_at: new Date(),
        updated_at: new Date(),
    },
    {
        nombre_estrategia: 'baseline_ev_positivo',
        descripcion_logica: 'Baseline sin filtros de probabilidad. Cualquier señal con EV > 0. Propósito: comparación de rendimiento contra el modelo conservador.',
        estado: 'pausado',
        config_json: JSON.stringify({
            minEdge: 0,
            kellyFraction: KELLY_CONFIG.fraction,
            maxPositionPercent: KELLY_CONFIG.maxPositionPercent,
            oracle: 'pinnacle',
        }),
        created_at: new Date(),
        updated_at: new Date(),
    },
    {
        nombre_estrategia: 'agresivo_alto_edge',
        descripcion_logica: 'Solo señales con edge >5%, sin filtro de probabilidad. Prueba si edges altos compensan el riesgo de extremos.',
        estado: 'pausado',
        config_json: JSON.stringify({
            minEdge: 0.05,
            kellyFraction: KELLY_CONFIG.fraction,
            maxPositionPercent: KELLY_CONFIG.maxPositionPercent,
            oracle: 'pinnacle',
        }),
        created_at: new Date(),
        updated_at: new Date(),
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
