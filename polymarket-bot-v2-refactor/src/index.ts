import { fetchActiveSportsMarkets } from './api/gamma';
import { initClobClient, getAndLogOrderbook } from './api/clob';
import { db } from './db';
import { markets } from './db/schema';

async function main() {
    console.log('🚀 Iniciando Bot Cuantitativo - Fase 1 (Polymarket Ecosystem)');

    try {
        // 1. Inicializar Cliente Clob
        console.log('\n[1/4] Autenticando en Polymarket (ClobClient)...');
        const clobClient = await initClobClient();
        console.log('✅ Cliente CLOB inicializado correctamente.');

        // 2. Buscar mercados en Gamma API
        console.log('\n[2/4] Buscando mercados activos de NBA y Fútbol (Moneyline) en Gamma API...');
        const sportsMarkets = await fetchActiveSportsMarkets();

        if (sportsMarkets.length === 0) {
            console.log('⚠️ No se encontraron mercados activos con los filtros actuales.');
            return;
        }

        console.log(`✅ Se encontraron ${sportsMarkets.length} mercados que cumplen los requisitos.`);

        // Tomamos el primer mercado de la lista como ejemplo para la prueba de integración
        const targetMarket = sportsMarkets[0];
        console.log(`\n➡️ Mercado Objetivo Seleccionado:`);
        console.log(`   Deporte: ${targetMarket.sport}`);
        console.log(`   Pregunta: ${targetMarket.question}`);
        console.log(`   Condition ID: ${targetMarket.condition_id}`);

        // 3. Guardar el mercado en la Base de Datos (Data Lake)
        console.log('\n[3/4] Guardando mercado en SQLite (Tabla: markets)...');

        // Usamos onConflictDoNothing en caso de que ya exista en pruebas consecutivas
        await db.insert(markets).values({
            id: targetMarket.condition_id,
            sport: targetMarket.sport,
            active: targetMarket.active,
            closed: targetMarket.closed,
            condition_id: targetMarket.condition_id,
            token_id_yes: targetMarket.token_id_yes,
            token_id_no: targetMarket.token_id_no,
            json_raw: targetMarket.json_raw
        }).onConflictDoNothing();

        console.log('✅ Mercado persistido correctamente.');

        // 4. Consultar Orderbook y calcular midpoint
        console.log(`\n[4/4] Consultando Orderbook en la CLOB API para el token YES (${targetMarket.token_id_yes})...`);

        const obResult = await getAndLogOrderbook(clobClient, targetMarket.token_id_yes, targetMarket.condition_id);
        if (!obResult) return;

        console.log('✅ Snapshot del Orderbook capturado y guardado en SQLite (Tabla: orderbook_snapshots).');
        console.log(`\n📊 Análisis del Orderbook:`);
        console.log(`   Mejor Bid (Comprador más alto): $${obResult.bestBid}`);
        console.log(`   Mejor Ask (Vendedor más bajo): $${obResult.bestAsk}`);
        console.log(`   👉 Midpoint (Precio actual estimado): $${obResult.midpoint}`);

        console.log('\n🎉 Flujo de integración de Fase 1 completado con éxito.');

    } catch (error) {
        console.error('\n❌ Error crítico durante la ejecución:', error);
    }
}

// Ejecutar script principal
main();
