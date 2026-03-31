/**
 * TEST - Verificar matching entre The Odds API y Polymarket
 */

import { fetchActiveSportsMarkets } from './api/gamma';
import { fetchOddsWithFallback } from './api/theoddsapi';
import dotenv from 'dotenv';
dotenv.config();

async function testMatch() {
    console.log("🏀 Fetching NBA matches from Pinnacle (The Odds API)...\n");
    
    const oddsData = await fetchOddsWithFallback('basketball_nba');
    if (oddsData) {
        oddsData.forEach((m: any) => {
            const bookmaker = m.bookmakers?.[0]?.key || 'unknown';
            console.log(`THE ODDS API: ${m.home_team} vs ${m.away_team} [${bookmaker}]`);
        });
    }

    console.log("\n🎰 Fetching NBA Markets from Polymarket (Gamma)...\n");
    
    const gammaMarkets = await fetchActiveSportsMarkets();
    const nbaMarkets = gammaMarkets.filter(m => m.sport === 'NBA');
    console.log(`Found ${nbaMarkets.length} NBA markets in Polymarket.\n`);
    
    nbaMarkets.forEach((m: any) => console.log(`POLYMARKET: ${m.question}`));
}

testMatch();
