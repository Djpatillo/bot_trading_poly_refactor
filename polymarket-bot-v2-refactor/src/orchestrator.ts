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
import { QUALITY_FILTERS, KELLY_CONFIG, SPORTS_CONFIG, SportConfig, passesQualityFilters } from './config/filters';

// Cache compartido con el Sentinel: conditionId → { oddsApiProb, commenceTime, sport }
export const marketPriceCache: Map<string, {
    oddsApiProb: number;
    commenceTime: Date;
    sport: SportConfig;
}> = new Map();
import { eq, and } from 'drizzle-orm';
import { db } from './db';
import { markets, trades, evento } from './db/schema';

// ID del modelo activo (conservador_filtrado). Se usa en todas las señales y trades.
const ID_MODELO_ACTIVO = 1;

dotenv.config();

const MAX_BANKROLL = parseFloat(process.env.MAX_BANKROLL || '100');

// ============================================
// FUZZY MATCHING (sin cambios, funciona bien)
// ============================================

function fuzzyMatchTeam(teamName: string, polyString: string, marketType: 'h2h' | '1x2' = 'h2h'): boolean {
    const polyLower = polyString.toLowerCase();
    const teamLower = normalizeTeamName(teamName).toLowerCase();

    // Coincidencia exacta del nombre normalizado completo
    if (polyLower.includes(teamLower)) return true;

    if (marketType === 'h2h') {
        // NBA/NHL/UFC: usar la última palabra (mascota) como identificador
        // Ej: "Los Angeles Lakers" → "lakers"
        const words = teamLower.split(' ');
        const mascot = words[words.length - 1];
        if (mascot.length > 3) {
            const regex = new RegExp(`\\b${mascot}\\b`, 'i');
            if (regex.test(polyLower)) return true;
        }
    } else {
        // Fútbol 1x2: los nombres son compuestos ("Real Madrid", "Manchester City")
        // Buscar coincidencia con la palabra más distintiva (generalmente la última o la primera)
        const words = teamLower.split(' ').filter(w => w.length > 3);
        for (const word of words) {
            // Excluir palabras genéricas que causarían falsos positivos
            const genericWords = ['real', 'city', 'united', 'athletic', 'club', 'deportivo', 'sporting'];
            if (genericWords.includes(word)) continue;
            const regex = new RegExp(`\\b${word}\\b`, 'i');
            if (regex.test(polyLower)) return true;
        }
    }

    return false;
}

// ============================================
// MUTEX LOCK
// ============================================

let isScanning = false;

// ============================================
// CICLO PRINCIPAL
// ============================================

export async function runOrchestratorCycle(targetSport?: SportConfig, targetEventId?: string) {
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

        // [1] Obtener mercados de Polymarket via Gamma (una sola vez para todos los deportes)
        console.log(`[1] Obteniendo mercados de Polymarket (Gamma API)...`);
        const gammaMarkets = await fetchActiveSportsMarkets();
        console.log(`   ✅ ${gammaMarkets.length} mercados activos\n`);

        let matchesFound = 0;
        let signalsGenerated = 0;
        let tradesExecuted = 0;

        // [2] Iterar sobre deportes activos (o solo el deporte objetivo si se especifica)
        const activeSports = targetSport
            ? [targetSport]
            : SPORTS_CONFIG.filter(s => s.enabled);
        console.log(`[2] Deportes a escanear: ${activeSports.map(s => s.name).join(', ')}\n`);

        for (const sport of activeSports) {
            console.log(`${'─'.repeat(50)}`);
            console.log(`🏟️  [${sport.name}] Obteniendo cuotas de Pinnacle...`);

            const oddsData = await fetchOddsWithFallback(sport.apiKey);

            if (!oddsData || !Array.isArray(oddsData) || oddsData.length === 0) {
                console.log(`   ⚠️ Sin datos para ${sport.name}`);
                continue;
            }
            console.log(`   ✅ ${oddsData.length} eventos obtenidos`);

            // Palabras prohibidas comunes (mercados que no son H2H de resultado final)
            const forbiddenWords = [
                'finals', 'playoffs', 'division', 'champion', 'worst record', 'best record',
                'make the', 'points', '1h', '1st half', 'o/u', 'over/under', 'spread',
                'handicap', 'over', 'under', 'mvp', 'award', 'season', 'top scorer',
                'relegat', 'advance', 'qualify', 'total goals', 'both teams',
            ];

            // [3] Fuzzy matching y análisis para este deporte
            for (const event of oddsData) {
                if (targetEventId && event.id !== targetEventId) continue;

                const home = event.home_team;
                const away = event.away_team;

                // Filtro: Solo pre-match
                const eventTime = new Date(event.commence_time).getTime();
                const hoursUntilEvent = (eventTime - Date.now()) / (1000 * 60 * 60);

                if (eventTime <= Date.now()) continue;

                if (hoursUntilEvent < QUALITY_FILTERS.minHoursBeforeEvent) {
                    console.log(`   ⏭️ ${home} vs ${away}: Muy cerca del inicio (${hoursUntilEvent.toFixed(1)}h)`);
                    continue;
                }

                // Extraer odds del bookmaker sharp
                const oddsInfo = extractBestOdds(event);
                if (!oddsInfo) continue;

                const homeOutcome = oddsInfo.outcomes.find((o: any) => o.name === home);
                const awayOutcome = oddsInfo.outcomes.find((o: any) => o.name === away);
                const drawOutcome = oddsInfo.outcomes.find((o: any) => o.name === 'Draw');

                if (!homeOutcome || !awayOutcome) continue;

                // Calcular probabilidades vig-free (fútbol incluye drawOdds)
                const realProbs = calculateVigFreeProbabilities(
                    homeOutcome.price,
                    awayOutcome.price,
                    sport.marketType === '1x2' && drawOutcome ? drawOutcome.price : undefined
                );

                // Actualizar cache para el Sentinel
                const cacheKey = `${sport.apiKey}_${event.id}`;
                marketPriceCache.set(cacheKey, {
                    oddsApiProb: realProbs.homeProb,
                    commenceTime: new Date(event.commence_time),
                    sport,
                });

                // Buscar match en Polymarket
                for (const polyMarket of gammaMarkets) {
                    if (polyMarket.sport !== sport.gammaSlug) continue;

                    const polyPayload = JSON.parse(polyMarket.json_raw);
                    const polyText = (polyMarket.question + ' ' + (polyPayload.title || '')).toLowerCase();

                    const isForbidden = forbiddenWords.some(word => polyText.includes(word));
                    if (isForbidden) continue;

                    const isHomeMatch = fuzzyMatchTeam(home, polyText, sport.marketType);
                    const isAwayMatch = fuzzyMatchTeam(away, polyText, sport.marketType);

                    if (!isHomeMatch || !isAwayMatch) continue;

                    // Guard para fútbol: el mercado debe ser sobre el partido concreto,
                    // no sobre clasificación de liga, título o métricas de temporada.
                    // Un mercado de resultado H2H siempre contiene "vs", " - " o similar.
                    if (sport.marketType === '1x2') {
                        const questionLower = polyMarket.question.toLowerCase();
                        const hasMatchIndicator = ['vs', ' v ', ' - ', 'versus', 'against', 'beat', 'ganará a'].some(kw => questionLower.includes(kw));
                        if (!hasMatchIndicator) {
                            console.log(`   ⏭️ [SKIP] Mercado sin indicador de partido directo: "${polyMarket.question.slice(0, 70)}"`);
                            continue;
                        }
                    }

                    matchesFound++;
                    console.log(`\n⚡ [MATCH ${sport.name}] ${home} vs ${away}`);
                    console.log(`   Oráculo: ${oddsInfo.bookmaker} | Overround: ${((realProbs.overround - 1) * 100).toFixed(2)}%`);
                    if (realProbs.drawProb !== undefined) {
                        console.log(`   Probs: Local ${(realProbs.homeProb * 100).toFixed(1)}% | Empate ${(realProbs.drawProb * 100).toFixed(1)}% | Visitante ${(realProbs.awayProb * 100).toFixed(1)}%`);
                    }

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

                    const evaluationTargets: { name: string; prob: number; tokenId: string; outcome: 'home' | 'away' | 'draw' }[] = [];

                    // Detectar si el mercado usa outcomes binarios Yes/No (típico en fútbol Polymarket)
                    const outcomesLower = polyOutcomes.map((o: string) => o.toLowerCase());
                    const isBinaryMarket = polyOutcomes.length === 2 &&
                        outcomesLower.includes('yes') && outcomesLower.includes('no');

                    if (isBinaryMarket) {
                        // Mercado binario: YES = el equipo que gana según el enunciado de la pregunta.
                        // NO = ambiguo (incluye empate + victoria rival) → no evaluable matemáticamente.
                        // Determinamos qué equipo es YES buscando cuál aparece primero en la pregunta.
                        const yesTokenIndex = outcomesLower.indexOf('yes');
                        const questionLower = (polyMarket.question || '').toLowerCase();
                        const homeLastWord = home.split(' ').pop()!.toLowerCase();
                        const awayLastWord = away.split(' ').pop()!.toLowerCase();
                        const homePos = questionLower.indexOf(homeLastWord);
                        const awayPos = questionLower.indexOf(awayLastWord);

                        if (homePos !== -1 && (awayPos === -1 || homePos < awayPos)) {
                            console.log(`   📌 [Binario] YES → ${home}`);
                            evaluationTargets.push({ name: home, prob: realProbs.homeProb, tokenId: polyTokens[yesTokenIndex], outcome: 'home' });
                        } else if (awayPos !== -1) {
                            console.log(`   📌 [Binario] YES → ${away}`);
                            evaluationTargets.push({ name: away, prob: realProbs.awayProb, tokenId: polyTokens[yesTokenIndex], outcome: 'away' });
                        } else {
                            console.log(`   ⚠️ Mercado binario: no se puede determinar qué equipo es YES. Saltando.`);
                            continue;
                        }
                    } else {
                        // Mercado con nombres de equipo como outcomes (típico en NBA Polymarket)
                        const homeIndex = polyOutcomes.findIndex((o: string) => fuzzyMatchTeam(home, o, sport.marketType));
                        const awayIndex = polyOutcomes.findIndex((o: string) => fuzzyMatchTeam(away, o, sport.marketType));

                        if (homeIndex === -1 && awayIndex === -1) {
                            console.log(`   ⚠️ No se pudo emparejar outcomes. Saltando.`);
                            continue;
                        }
                        if (homeIndex !== -1) {
                            evaluationTargets.push({ name: home, prob: realProbs.homeProb, tokenId: polyTokens[homeIndex], outcome: 'home' });
                        }
                        if (awayIndex !== -1) {
                            evaluationTargets.push({ name: away, prob: realProbs.awayProb, tokenId: polyTokens[awayIndex], outcome: 'away' });
                        }
                    }

                    // Persistir mercado en DB
                    await db.insert(markets).values({
                        id: polyMarket.condition_id,
                        sport: sport.name,
                        active: polyMarket.active,
                        closed: polyMarket.closed,
                        condition_id: polyMarket.condition_id,
                        token_id_yes: polyTokens[0] || 'UNKNOWN_YES',
                        token_id_no: polyTokens[1] || 'UNKNOWN_NO',
                        json_raw: polyMarket.json_raw
                    }).onConflictDoNothing();

                    // Persistir evento en DB (fuente de verdad del mundo real)
                    await db.insert(evento).values({
                        id: event.id,
                        deporte: sport.apiKey,
                        liga: sport.name,
                        equipo_local: home,
                        equipo_visitante: away,
                        fecha_tipoff: new Date(event.commence_time),
                        estado: 'scheduled',
                        polymarket_condition_id: polyMarket.condition_id,
                        created_at: new Date(),
                        updated_at: new Date(),
                    }).onConflictDoNothing();

                    // Evaluar cada lado del mercado
                    for (const target of evaluationTargets) {
                        console.log(`\n   🔍 Evaluando: ${target.name} (${(target.prob * 100).toFixed(1)}% prob real)`);

                        const ob = await getAndLogOrderbook(clobClient, target.tokenId, polyMarket.condition_id);

                        if (!ob) {
                            console.log(`      ❌ Sin liquidez`);
                            continue;
                        }

                        const kelly = calculateKelly(target.prob, ob.midpoint);
                        const edge = target.prob - ob.midpoint;
                        const spread = ob.bestAsk - ob.bestBid;

                        const askLiquidity = ob.orderbook.asks.reduce((sum: number, a: any) => {
                            return sum + (parseFloat(a.size) * parseFloat(a.price));
                        }, 0);

                        signalsGenerated++;

                        // Contar posiciones existentes
                        const existingTrades = await db.select().from(trades).where(
                            and(
                                eq(trades.market_id, polyMarket.condition_id),
                                eq(trades.team_name, target.name)
                            )
                        );
                        const buyTrades = existingTrades.filter(t => t.tipo_operacion === 'BUY');
                        const currentPositions = buyTrades.length;
                        const balanceTokens = existingTrades.reduce((sum, t) => sum + t.tokens_adquiridos, 0);

                        // Filtros de calidad (ANTES de persistir para guardar resultado en señal)
                        const filterResult = passesQualityFilters(
                            target.prob,
                            edge,
                            kelly.ev_percentage,
                            kelly.cappedKelly,
                            askLiquidity,
                            spread,
                            currentPositions
                        );

                        // Persistir señal en Data Lake (TODAS las señales, ejecutables o no)
                        const { kellyResult, signalId } = await analyzeAndPersistSignal(
                            polyMarket.condition_id,
                            target.name,
                            ob.midpoint,
                            target.prob,
                            {
                                id_evento: event.id,
                                id_modelo: ID_MODELO_ACTIVO,
                                outcome: target.outcome,
                                bookmaker: oddsInfo.bookmaker,
                                overround: realProbs.overround,
                                liquidez_usd: askLiquidity,
                                spread,
                                es_ejecutable: filterResult.passes,
                                razon_no_ejecutable: filterResult.passes ? null : (filterResult.reason ?? null),
                                polymarket_bids: ob.orderbook.bids,
                                polymarket_asks: ob.orderbook.asks,
                                raw_odds: oddsInfo,
                            }
                        );

                        if (!filterResult.passes) {
                            console.log(`      ⏭️ Filtro: ${filterResult.reason}`);
                            continue;
                        }

                        // Decisión de ejecución (sin Average Down)
                        let shouldExecuteBuy = false;

                        if (kellyResult.ev_positive && kellyResult.cappedKelly > QUALITY_FILTERS.minKelly) {
                            console.log(`      ✅ FILTROS PASADOS`);
                            console.log(`         Prob: ${(target.prob * 100).toFixed(1)}% | Edge: ${(edge * 100).toFixed(2)}%`);
                            console.log(`         EV: ${(kellyResult.ev_percentage * 100).toFixed(2)}% | Kelly: ${(kellyResult.cappedKelly * 100).toFixed(2)}%`);
                            console.log(`         Liquidez: $${askLiquidity.toFixed(0)} | Spread: ${(spread * 100).toFixed(1)}%`);

                            if (currentPositions === 0) {
                                console.log(`      🚨 [BUY] Primera entrada autorizada`);
                                shouldExecuteBuy = true;
                            } else {
                                console.log(`      ⏭️ [HOLD] Ya existe posición (${currentPositions}). Sin Average Down.`);
                            }
                        }

                        // Take Profit
                        if (balanceTokens > 0) {
                            const bestBid = ob.orderbook.bids.length > 0
                                ? Math.max(...ob.orderbook.bids.map((b: any) => parseFloat(b.price)))
                                : 0;

                            if (bestBid > target.prob) {
                                console.log(`      💸 [TAKE PROFIT] Mercado compra a ${(bestBid * 100).toFixed(1)}% > ${(target.prob * 100).toFixed(1)}% real`);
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
                                    0,
                                    signalId,
                                    ID_MODELO_ACTIVO
                                );
                                tradesExecuted++;
                            }
                        }

                        // Ejecución de compra
                        if (shouldExecuteBuy) {
                            const positionSize = MAX_BANKROLL * kellyResult.cappedKelly;
                            const tokenAmount = Math.floor((positionSize / ob.bestAsk) * 100) / 100;

                            console.log(`      📊 Posición: $${positionSize.toFixed(2)} = ${tokenAmount} tokens @ $${ob.bestAsk.toFixed(3)}`);

                            await executeMarketOrder(
                                clobClient,
                                target.tokenId,
                                Side.BUY,
                                tokenAmount,
                                ob.bestAsk,
                                polyMarket.condition_id,
                                kellyResult.ev_percentage,
                                MAX_BANKROLL,
                                target.name,
                                kellyResult.cappedKelly,
                                signalId,
                                ID_MODELO_ACTIVO
                            );
                            tradesExecuted++;
                        }

                        // Rate limit protection
                        await new Promise(r => setTimeout(r, 2000));
                    }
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
