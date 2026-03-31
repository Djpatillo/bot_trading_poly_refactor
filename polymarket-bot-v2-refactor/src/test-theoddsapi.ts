/**
 * TEST - The Odds API con Pinnacle
 */

import { fetchOddsWithFallback, fetchTheOddsApiData } from './api/theoddsapi';
import dotenv from 'dotenv';
dotenv.config();

async function testTheOddsApi() {
    console.log('🧪 Testing The Odds API with Pinnacle\n');

    // Test 1: Pinnacle directamente
    console.log('[Test 1] Fetching Pinnacle odds...');
    const pinnacleData = await fetchTheOddsApiData('basketball_nba', {
        bookmakers: ['pinnacle']
    });

    if (pinnacleData && pinnacleData.length > 0) {
        console.log(`✅ Pinnacle: ${pinnacleData.length} eventos`);
        const sample = pinnacleData[0];
        console.log(`   Ejemplo: ${sample.home_team} vs ${sample.away_team}`);
    } else {
        console.log('⚠️ Pinnacle no disponible, probando fallback...');
    }

    // Test 2: Fallback automático
    console.log('\n[Test 2] Fetching with automatic fallback...');
    const fallbackData = await fetchOddsWithFallback('basketball_nba');

    if (fallbackData && fallbackData.length > 0) {
        console.log(`✅ Datos obtenidos: ${fallbackData.length} eventos`);
        const bookmaker = fallbackData[0].bookmakers?.[0]?.key || 'unknown';
        console.log(`   Bookmaker usado: ${bookmaker}`);
    } else {
        console.log('❌ No se pudieron obtener datos');
    }

    console.log('\n🎉 Test completado');
}

testTheOddsApi();
