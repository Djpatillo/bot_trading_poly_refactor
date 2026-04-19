import { fetchActiveSportsMarkets } from './api/gamma';
import { initClobClient, getAndLogOrderbook } from './api/clob';

async function main() {
    console.log('🚀 Iniciando Bot Cuantitativo - Test de integración');

    try {
        console.log('\n[1/3] Autenticando en Polymarket (ClobClient)...');
        const clobClient = await initClobClient();
        console.log('✅ Cliente CLOB inicializado correctamente.');

        console.log('\n[2/3] Buscando mercados activos en Gamma API...');
        const sportsMarkets = await fetchActiveSportsMarkets();

        if (sportsMarkets.length === 0) {
            console.log('⚠️ No se encontraron mercados activos.');
            return;
        }

        const targetMarket = sportsMarkets[0];
        console.log(`✅ ${sportsMarkets.length} mercados encontrados.`);
        console.log(`   Deporte: ${targetMarket.sport}`);
        console.log(`   Pregunta: ${targetMarket.question}`);

        console.log(`\n[3/3] Consultando Orderbook para token YES (${targetMarket.token_id_yes})...`);
        const obResult = await getAndLogOrderbook(clobClient, targetMarket.token_id_yes, targetMarket.condition_id);
        if (!obResult) return;

        console.log(`   Mejor Bid: $${obResult.bestBid}`);
        console.log(`   Mejor Ask: $${obResult.bestAsk}`);
        console.log(`   Midpoint: $${obResult.midpoint}`);
        console.log('\n🎉 Test de integración completado.');

    } catch (error) {
        console.error('\n❌ Error crítico:', error);
    }
}

main();
