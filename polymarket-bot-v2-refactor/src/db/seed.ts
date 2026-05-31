import { db } from './index';
import { modelo } from './schema';

async function seed() {
    await db.insert(modelo).values([
        {
            nombre_estrategia: 'conservador_filtrado',
            descripcion_logica: 'Filtros conservadores: prob 19–81 %, edge mínimo 2.5 %, Kelly 50 %.',
            estado_simulacion: 'pausado',
        },
        {
            nombre_estrategia: 'baseline_ev_positivo',
            descripcion_logica: 'Captura todas las señales EV+. Sin filtro de probabilidad ni edge mínimo. Modelo de referencia activo.',
            estado_simulacion: 'activo',
        },
        {
            nombre_estrategia: 'agresivo_alto_edge',
            descripcion_logica: 'Solo señales de alto edge (≥ 5 %). Sin filtro de probabilidad.',
            estado_simulacion: 'pausado',
        },
        {
            nombre_estrategia: 'kelly_variable',
            descripcion_logica: 'Kelly diferenciado: 50 % en zona central (19–81 %), 25 % en extremos. Edge mínimo 2 % / 5 %.',
            estado_simulacion: 'pausado',
        },
    ]).onConflictDoNothing();

    console.log('✅ Modelos insertados correctamente');
    process.exit(0);
}

seed().catch(e => { console.error(e); process.exit(1); });
