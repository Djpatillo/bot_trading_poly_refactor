/**
 * ORQUESTADOR v2.0
 * 
 * Cambios críticos vs v1:
 * 1. Oráculo: Pinnacle (via TheOddsAPI) en lugar de DraftKings
 * 2. ELIMINADO: Average Down (máx 1 posición por mercado)
 * 3. NUEVO: Filtros de calidad (probabilidad 30-70%, edge >3%, liquidez)
 * 4. Kelly fraccional al 25% con cap del 3%
 * 5. Renombrado SGO -> TheOddsAPI
 */

import dotenv from 'dotenv';
import { fetchActiveSportsMarkets } from './api/gamma';
import { fetchOddsWithFallback, calculateVigFreeProbabilities, normalizeTeamName, extractBestOdds } from './api/theoddsapi';
import { initClobClient, getAndLogOrderbook, executeMarketOrder } from './api/clob';
import { Side } from '@polymarket/clob-client';
import { calculateKelly, analyzeAndPersistSignal } from './core/analyzer';
import { QUALITY_FILTERS, KELLY_CONFIG, passesQualityFilters } from './config/filters';
import { eq, and } from 'drizzle-orm';
import { db } from './db';
import { markets, trades } from './db/schema';

dotenv.config();

const MAX_BANKROLL = parseFloat(process.env.MAX_BANKROLL || '100');

// ============================================
// FUZZY MATCHING (sin cambios, funciona bien)
// ============================================

function fuzzyMatchTeam(teamName: string, polyString: string): boolean {
    const polyLower = polyString.toLowerCase();
    const teamLower = normalizeTeamName(teamName).toLowerCase();

    const words = teamLower.split(' ');
    const mascot = words[words.length - 1];

    if (mascot.length > 3) {
        const regex = new RegExp(`\\b${mascot}\\b`, 'i');
        if (regex.test(polyLower)) return true;
    }

    if (polyLower.includes(teamLower)) return true;

    return false;
}

// ============================================
// MUTEX LOCK
// ============================================

let isScanning = false;

// ============================================
// CICLO PRINCIPAL
// ============================================

export async function runOrchestratorCycle(targetEventId?: string) {
    if (isScanning) {
        console.log(`\n⚠️ [MUTEX] Escaneo ya en progreso. Abortando.`);
        return;
    }
    isScanning = true;

    console.log(`\n${'='.repeat(60)}`);
    console.log(`[${new Date().toISOString()}] 🔄 ORQUESTADOR v2.0 - ESCANEO`);
    console.log(`${'='.repeat(60)}`);
    console.log(`   Oráculo: Pinnacle (sharp)`);
    console.log(`   Filtros: Prob ${QUALITY_FILTERS.minProbability*100}-${QUALITY_FILTERS.maxProbability*100}%, Edge >${QUALITY_FILTERS.minEdge*100}%`);
    console.log(`   Kelly: ${KELLY_CONFIG.fraction*100}% fraccional, max ${KELLY_CONFIG.maxPositionPercent*100}%`);
    console.log(`   Max posiciones/mercado: ${QUALITY_FILTERS.maxPositionsPerMarket} (sin Average Down)`);
    console.log(`${'='.repeat(60)}\n`);

    try {
        const clobClient = await initClobClient();

        // [1] Obtener cuotas de Pinnacle via The Odds API
        console.log(`[1] Obteniendo cuotas de Pinnacle (The Odds API)...`);
        const oddsData = await fetchOddsWithFallback('basketball_nba');
        
        if (!oddsData || !Array.isArray(oddsData) || oddsData.length === 0) {
            console.log(`⚠️ The Odds API no retornó datos.`);
            return;
        }
        console.log(`   ✅ ${oddsData.length} eventos obtenidos`);

        // [2] Obtener mercados de Polymarket via Gamma
        console.log(`\n[2] Obteniendo mercados de Polymarket (Gamma API)...`);
        const gammaMarkets = await fetchActiveSportsMarkets();
        console.log(`   ✅ ${gammaMarkets.length} mercados activos`);

        // [3] Fuzzy matching y análisis
        console.log(`\n[3] Buscando ineficiencias...\n`);
        
        let matchesFound = 0;
        let signalsGenerated = 0;
        let tradesExecuted = 0;

        for (const event of oddsData) {
            if (targetEventId && event.id !== targetEventId) continue;

            const home = event.home_team;
            const away = event.away_team;

            // Filtro: Solo pre-match
            const tipoffTime = new Date(event.commence_time).getTime();
            const hoursUntilEvent = (tipoffTime - Date.now()) / (1000 * 60 * 60);
            
            if (tipoffTime <= Date.now()) {
                continue; // Partido en vivo o pasado
            }

            if (hoursUntilEvent < QUALITY_FILTERS.minHoursBeforeEvent) {
                console.log(`   ⏭️ ${home} vs ${away}: Muy cerca del inicio (${hoursUntilEvent.toFixed(1)}h)`);
                continue;
            }

            // Extraer odds del bookmaker sharp
            const oddsInfo = extractBestOdds(event);
            if (!oddsInfo) continue;

            const homeOutcome = oddsInfo.outcomes.find((o: any) => o.name === home);
            const awayOutcome = oddsInfo.outcomes.find((o: any) => o.name === away);

            if (!homeOutcome || !awayOutcome) continue;

            // Buscar match en Polymarket
            for (const polyMarket of gammaMarkets) {
                if (polyMarket.sport !== 'NBA') continue;

                const polyPayload = JSON.parse(polyMarket.json_raw);
                const polyText = (polyMarket.question + " " + (polyPayload.title || "")).toLowerCase();

                const isHomeMatch = fuzzyMatchTeam(home, polyText);
                const isAwayMatch = fuzzyMatchTeam(away, polyText);

                // Filtrar mercados no-H2H
                const forbiddenWords = [
                    'finals', 'playoffs', 'division', 'champion', 'worst record', 'best record',
                    'make the', 'points', '1h', '1st half', 'o/u', 'over/under', 'spread', 
                    'handicap', 'over', 'under', 'mvp', 'award'
                ];
                const isForbidden = forbiddenWords.some(word => polyText.includes(word));

                if (!isHomeMatch || !isAwayMatch || isForbidden) continue;

                // Doble verificación con word boundaries
                const homeMascot = home.split(' ').pop()?.toLowerCase() || '';
                const awayMascot = away.split(' ').pop()?.toLowerCase() || '';
                const polyTitle = (polyPayload.title || "").toLowerCase();

                if (polyTitle.length > 0) {
                    const homeRegex = new RegExp(`\\b${homeMascot}\\b`, 'i');
                    const awayRegex = new RegExp(`\\b${awayMascot}\\b`, 'i');
                    if (!homeRegex.test(polyTitle) || !awayRegex.test(polyTitle)) {
                        continue;
                    }
                }

                matchesFound++;
                console.log(`\n⚡ [MATCH] ${home} vs ${away}`);
                console.log(`   Oráculo: ${oddsInfo.bookmaker} | Actualizado: ${oddsInfo.lastUpdate}`);

                // Calcular probabilidades vig-free
                const realProbs = calculateVigFreeProbabilities(homeOutcome.price, awayOutcome.price);
                console.log(`   Overround: ${((realProbs.overround - 1) * 100).toFixed(2)}%`);

                // Parsear tokens de Polymarket
                let polyOutcomes: string[] = [];
                let polyTokens: string[] = [];
                try { 
                    polyOutcomes = typeof polyPayload.outcomes === 'string' 
                        ? JSON.parse(polyPayload.outcomes) 
                        : (polyPayload.outcomes || []); 
                } catch (e) { }
                try { 
                    polyTokens = typeof polyPayload.clobTokenIds === 'string' 
                        ? JSON.parse(polyPayload.clobTokenIds) 
                        : (polyPayload.clobTokenIds || []); 
                } catch (e) { }

                const homeIndex = polyOutcomes.findIndex((o: string) => fuzzyMatchTeam(home, o));
                const awayIndex = polyOutcomes.findIndex((o: string) => fuzzyMatchTeam(away, o));

                if (homeIndex === -1 && awayIndex === -1) {
                    console.log(`   ⚠️ No se pudo emparejar outcomes. Saltando.`);
                    continue;
                }

                // Preparar targets de evaluación
                const evaluationTargets = [];
                if (homeIndex !== -1) {
                    evaluationTargets.push({
                        name: home,
                        prob: realProbs.homeProb,
                        tokenId: polyTokens[homeIndex]
                    });
                }
                if (awayIndex !== -1) {
                    evaluationTargets.push({
                        name: away,
                        prob: realProbs.awayProb,
                        tokenId: polyTokens[awayIndex]
                    });
                }

                // Persistir mercado en DB
                await db.insert(markets).values({
                    id: polyMarket.condition_id,
                    sport: polyMarket.sport,
                    active: polyMarket.active,
                    closed: polyMarket.closed,
                    condition_id: polyMarket.condition_id,
                    token_id_yes: polyTokens[0] || 'UNKNOWN_YES',
                    token_id_no: polyTokens[1] || 'UNKNOWN_NO',
                    json_raw: polyMarket.json_raw
                }).onConflictDoNothing();

                // Evaluar cada lado
                for (const target of evaluationTargets) {
                    console.log(`\n   🔍 Evaluando: ${target.name} (${(target.prob * 100).toFixed(1)}% prob real)`);

                    // Obtener orderbook
                    const ob = await getAndLogOrderbook(clobClient, target.tokenId, polyMarket.condition_id);

                    if (!ob) {
                        console.log(`      ❌ Sin liquidez`);
                        continue;
                    }

                    // Calcular métricas
                    const kelly = calculateKelly(target.prob, ob.midpoint);
                    const edge = target.prob - ob.midpoint;
                    const spread = ob.bestAsk - ob.bestBid;
                    
                    // Calcular liquidez en USD (aproximada)
                    const askLiquidity = ob.orderbook.asks.reduce((sum: number, a: any) => {
                        return sum + (parseFloat(a.size) * parseFloat(a.price));
                    }, 0);

                    signalsGenerated++;

                    // Persistir señal
                    await analyzeAndPersistSignal(
                        polyMarket.condition_id,
                        target.name,
                        ob.midpoint,
                        target.prob,
                        {
                            bookmaker: oddsInfo.bookmaker,
                            polymarket_bids: ob.orderbook.bids,
                            polymarket_asks: ob.orderbook.asks,
                            raw_odds: oddsInfo,
                            overround: realProbs.overround
                        }
                    );

                    // ============================================
                    // FILTROS DE CALIDAD v2 (NUEVO)
                    // ============================================
                    
                    // Contar posiciones existentes en este mercado
                    const existingTrades = await db.select().from(trades).where(
                        and(
                            eq(trades.market_id, polyMarket.condition_id),
                            eq(trades.team_name, target.name)
                        )
                    );
                    const buyTrades = existingTrades.filter(t => t.tipo_operacion === 'BUY');
                    const currentPositions = buyTrades.length;
                    const balanceTokens = existingTrades.reduce((sum, t) => sum + t.tokens_acquired, 0);

                    // Aplicar filtros de calidad
                    const filterResult = passesQualityFilters(
                        target.prob,
                        edge,
                        kelly.ev_percentage,
                        kelly.cappedKelly,
                        askLiquidity,
                        spread,
                        currentPositions
                    );

                    if (!filterResult.passes) {
                        console.log(`      ⏭️ Filtro: ${filterResult.reason}`);
                        continue;
                    }

                    // ============================================
                    // DECISIÓN DE EJECUCIÓN (SIN AVERAGE DOWN)
                    // ============================================

                    let shouldExecuteBuy = false;

                    if (kelly.ev_positive && kelly.cappedKelly > QUALITY_FILTERS.minKelly) {
                        console.log(`      ✅ FILTROS PASADOS`);
                        console.log(`         Prob: ${(target.prob * 100).toFixed(1)}% | Edge: ${(edge * 100).toFixed(2)}%`);
                        console.log(`         EV: ${(kelly.ev_percentage * 100).toFixed(2)}% | Kelly: ${(kelly.cappedKelly * 100).toFixed(2)}%`);
                        console.log(`         Liquidez: $${askLiquidity.toFixed(0)} | Spread: ${(spread * 100).toFixed(1)}%`);

                        // CAMBIO CRÍTICO: Solo 1 posición por mercado (sin Average Down)
                        if (currentPositions === 0) {
                            console.log(`      🚨 [BUY] Primera entrada autorizada`);
                            shouldExecuteBuy = true;
                        } else {
                            console.log(`      ⏭️ [HOLD] Ya existe posición (${currentPositions}). Sin Average Down.`);
                        }
                    }

                    // ============================================
                    // TAKE PROFIT (mantener lógica original)
                    // ============================================
                    
                    if (balanceTokens > 0) {
                        const bestBid = ob.orderbook.bids.length > 0 
                            ? Math.max(...ob.orderbook.bids.map((b: any) => parseFloat(b.price))) 
                            : 0;
                        
                        if (bestBid > target.prob) {
                            console.log(`      💸 [TAKE PROFIT] Mercado compra a ${(bestBid*100).toFixed(1)}% > ${(target.prob*100).toFixed(1)}% real`);

                            await executeMarketOrder(
                                clobClient,
                                target.tokenId,
                                Side.SELL,
                                balanceTokens,
                                bestBid,
                                polyMarket.condition_id,
                                ((bestBid - target.prob) / target.prob),
                                MAX_BANKROLL,
                                target.name,
                                0
                            );
                            tradesExecuted++;
                        }
                    }

                    // ============================================
                    // EJECUCIÓN DE COMPRA
                    // ============================================

                    if (shouldExecuteBuy) {
                        // Usar Kelly fraccional con cap
                        const positionSize = MAX_BANKROLL * kelly.cappedKelly;
                        const tokenAmount = Math.floor((positionSize / ob.bestAsk) * 100) / 100;

                        console.log(`      📊 Posición: $${positionSize.toFixed(2)} = ${tokenAmount} tokens @ $${ob.bestAsk.toFixed(3)}`);

                        await executeMarketOrder(
                            clobClient,
                            target.tokenId,
                            Side.BUY,
                            tokenAmount,
                            ob.bestAsk,
                            polyMarket.condition_id,
                            kelly.ev_percentage,
                            MAX_BANKROLL,
                            target.name,
                            kelly.cappedKelly
                        );
                        tradesExecuted++;
                    }

                    // Rate limit protection
                    await new Promise(r => setTimeout(r, 2000));
                }
            }
        }

        // Resumen final
        console.log(`\n${'='.repeat(60)}`);
        console.log(`🏁 FIN DEL ESCANEO`);
        console.log(`   Matches encontrados: ${matchesFound}`);
        console.log(`   Señales generadas: ${signalsGenerated}`);
        console.log(`   Trades ejecutados: ${tradesExecuted}`);
        console.log(`${'='.repeat(60)}\n`);

    } catch (e) {
        console.error("❌ Error en el Orquestador:", e);
    } finally {
        isScanning = false;
    }
}

// Ejecutar si se llama directamente
if (require.main === module) {
    runOrchestratorCycle();
}
