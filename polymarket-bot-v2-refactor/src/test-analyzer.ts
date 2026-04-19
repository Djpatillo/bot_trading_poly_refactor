/**
 * TEST INTEGRADOR - Cerebro Cuantitativo v2.0
 * Actualizado para usar TheOddsAPI con Pinnacle
 */

import { fetchOddsWithFallback, calculateVigFreeProbabilities, normalizeTeamName } from './api/theoddsapi';
import { fetchActiveSportsMarkets } from './api/gamma';
import { initClobClient, getAndLogOrderbook } from './api/clob';
import { analyzeAndPersistSignal } from './core/analyzer';

async function main() {
    console.log('🚀 Test Integrador - Cerebro Quant v2.0');
    console.log('   Oráculo: Pinnacle (The Odds API)\n');

    // 1. Obtener datos del oráculo (Pinnacle)
    console.log('[1/4] Solicitando cuotas de Pinnacle...');
    const oddsData = await fetchOddsWithFallback('basketball_nba');

    if (!oddsData || oddsData.length === 0) {
        console.error('❌ No se recibieron datos del oráculo.');
        return;
    }

    const targetMatch = oddsData[0];
    console.log(`✅ Evento: ${targetMatch.home_team} vs ${targetMatch.away_team}`);

    // Extraer probabilidades del bookmaker
    const bookmaker = targetMatch.bookmakers?.[0];
    if (!bookmaker) {
        console.error('❌ No hay bookmaker disponible');
        return;
    }

    const h2hMarket = bookmaker.markets?.find((m: any) => m.key === 'h2h');
    if (!h2hMarket) {
        console.error('❌ No hay mercado h2h');
        return;
    }

    let homeOdds = 0, awayOdds = 0;
    h2hMarket.outcomes.forEach((outcome: any) => {
        if (outcome.name === targetMatch.home_team) homeOdds = outcome.price;
        if (outcome.name === targetMatch.away_team) awayOdds = outcome.price;
    });

    const vigFree = calculateVigFreeProbabilities(homeOdds, awayOdds);
    console.log(`   Bookmaker: ${bookmaker.title}`);
    console.log(`   ${targetMatch.home_team}: ${homeOdds} -> ${(vigFree.homeProb * 100).toFixed(1)}%`);
    console.log(`   ${targetMatch.away_team}: ${awayOdds} -> ${(vigFree.awayProb * 100).toFixed(1)}%`);
    console.log(`   Overround: ${((vigFree.overround - 1) * 100).toFixed(2)}%`);

    // 2. Buscar mercado en Polymarket
    console.log('\n[2/4] Buscando mercado en Polymarket...');
    const pmMarkets = await fetchActiveSportsMarkets();

    if (pmMarkets.length === 0) {
        console.log('⚠️ No hay mercados activos en Polymarket.');
        return;
    }

    const matchedMarket = pmMarkets[0];
    console.log(`✅ Mercado encontrado: ${matchedMarket.question}`);

    // 3. Consultar Orderbook
    console.log('\n[3/4] Consultando orderbook en CLOB...');
    const clobClient = await initClobClient();

    const clobData = await getAndLogOrderbook(clobClient, matchedMarket.token_id_yes, matchedMarket.condition_id);
    if (!clobData) {
        console.error('❌ No se pudo obtener orderbook');
        return;
    }
    console.log(`✅ Best Bid: ${clobData.bestBid} | Best Ask: ${clobData.bestAsk}`);

    // 4. Analizar con el cerebro cuantitativo
    console.log('\n[4/4] Analizando con Cerebro Quant v2...');

    await analyzeAndPersistSignal(
        matchedMarket.condition_id,
        targetMatch.home_team,
        clobData.midpoint,
        vigFree.homeProb,
        {
            id_evento: targetMatch.id,
            id_modelo: 1,
            outcome: 'home',
            bookmaker: bookmaker.title,
            overround: vigFree.overround,
            liquidez_usd: 0,
            spread: clobData.bestAsk - clobData.bestBid,
            es_ejecutable: false,
            razon_no_ejecutable: 'test_script',
            trigger: 'MANUAL',
            polymarket_bids: clobData.orderbook.bids,
            polymarket_asks: clobData.orderbook.asks,
            raw_odds: h2hMarket,
        }
    );

    console.log('\n🎉 Test completado.');
}

main().catch(console.error);
