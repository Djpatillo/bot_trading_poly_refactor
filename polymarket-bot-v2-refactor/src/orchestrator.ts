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
import { fetchOddsWithFallback, calculateVigFreeProbabilities, extractBestOdds, parseEventTitle, normalizePolymarketName } from './api/theoddsapi';
import { initClobClient, getAndLogOrderbook, executeMarketOrder } from './api/clob';
import { Side } from '@polymarket/clob-client';
import { calculateKelly, analyzeAndPersistSignal } from './core/analyzer';
import { QUALITY_FILTERS, SPORTS_CONFIG, SportConfig, ModelConfig, passesModelFilters, getKellyParamsForModel } from './config/filters';

// Cache compartido con el Sentinel: conditionId → { oddsApiProb, commenceTime, sport }
export const marketPriceCache: Map<string, {
    oddsApiProb: number;
    commenceTime: Date;
    sport: SportConfig;
}> = new Map();
import { eq, and } from 'drizzle-orm';
import { db } from './db';
import { trades, signals, evento, modelo as modeloTable } from './db/schema';


dotenv.config();

const MAX_BANKROLL = parseFloat(process.env.MAX_BANKROLL || '1000');


// ============================================
// MUTEX LOCK
// ============================================

let isScanning = false;

export function isScanInProgress(): boolean {
    return isScanning;
}

// ============================================
// CICLO PRINCIPAL
// ============================================

export async function runOrchestratorCycle(targetSport?: SportConfig, targetEventId?: string, trigger: string = 'MANUAL') {
    if (isScanning) {
        console.log(`\n⚠️ [MUTEX] Escaneo ya en progreso. Abortando.`);
        return;
    }
    isScanning = true;

    console.log(`\n${'='.repeat(60)}`);
    console.log(`[${new Date().toISOString()}] 🔄 ORQUESTADOR v2.0 - ESCANEO [${trigger}]`);
    console.log(`${'='.repeat(60)}`);
    console.log(`   Oráculo: Pinnacle (sharp)`);
    console.log(`   Filtros: configurados por modelo (ver tabla 'modelo' en BD)`);
    console.log(`   Max posiciones/mercado: ${QUALITY_FILTERS.maxPositionsPerMarket} (sin Average Down)`);
    console.log(`${'='.repeat(60)}\n`);

    try {
        const clobClient = await initClobClient();

        // [1] Obtener mercados de Polymarket via Gamma (una sola vez para todos los deportes)
        console.log(`[1] Obteniendo mercados de Polymarket (Gamma API)...`);
        const gammaMarkets = await fetchActiveSportsMarkets();
        console.log(`   ✅ ${gammaMarkets.length} mercados activos\n`);

        // Cargar modelos operativos (activo + pausado). Los archivados no generan señales.
        const modelosDB = await db.select().from(modeloTable);
        const todosLosModelos: Array<{ id: number; nombre: string; estado: string; config: ModelConfig }> =
            modelosDB
                .filter(m => m.estado !== 'archivado')
                .map(m => ({
                    id: m.id,
                    nombre: m.nombre_estrategia,
                    estado: m.estado,
                    config: { id: m.id, nombre_estrategia: m.nombre_estrategia, estado: m.estado, ...JSON.parse(m.config_json || '{}') }
                }));
        const isDryRun = process.env.DRY_RUN !== 'false';
        console.log(`   🤖 Modelos: ${todosLosModelos.map(m => `${m.nombre}(${m.estado})`).join(', ')}\n`);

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

            // Playoffs: mismos equipos se enfrentan varios días → solo el partido más próximo por pareja
            const uniqueEventsByPairing = new Map<string, typeof oddsData[0]>();
            for (const ev of oddsData) {
                const key = [ev.home_team, ev.away_team].sort().join('|');
                const existing = uniqueEventsByPairing.get(key);
                if (!existing || new Date(ev.commence_time) < new Date(existing.commence_time)) {
                    uniqueEventsByPairing.set(key, ev);
                }
            }
            const eventsToProcess = Array.from(uniqueEventsByPairing.values());
            if (eventsToProcess.length < oddsData.length) {
                console.log(`   🔀 Deduplicados: ${oddsData.length} → ${eventsToProcess.length} eventos (solo el más próximo por pareja)`);
            }

            // Diagnóstico: cuántos mercados Polymarket existen para este slug
            const availableForSport = gammaMarkets.filter(m => m.sport === sport.gammaSlug);
            console.log(`   📋 Polymarket: ${availableForSport.length} mercados con tag_slug='${sport.gammaSlug}'`);
            if (availableForSport.length > 0) {
                const sample = availableForSport.slice(0, 3);
                sample.forEach(m => console.log(`      · "${m.question.slice(0, 80)}"`));
            } else {
                console.log(`   ⚠️ Sin mercados Polymarket para slug '${sport.gammaSlug}'. Verificar gammaSlug en filters.ts.`);
            }

            // Cada condition_id se evalúa solo una vez por sport (aunque multiple eventos de
            // TheOddsAPI pudieran matchear el mismo mercado de Polymarket en edge cases)
            const evaluatedConditionIdsSport = new Set<string>();

            // [3] Matching determinista y análisis para este deporte
            let filteredByTimeCount = 0;
            for (const event of eventsToProcess) {
                if (targetEventId && event.id !== targetEventId) continue;

                const home = event.home_team;
                const away = event.away_team;

                // Filtro: Solo pre-match
                const eventTime = new Date(event.commence_time).getTime();
                const hoursUntilEvent = (eventTime - Date.now()) / (1000 * 60 * 60);

                if (eventTime <= Date.now()) { filteredByTimeCount++; continue; }

                if (hoursUntilEvent < QUALITY_FILTERS.minHoursBeforeEvent) {
                    console.log(`   ⏭️ ${home} vs ${away}: Muy cerca del inicio (${hoursUntilEvent.toFixed(1)}h)`);
                    continue;
                }

                // Trigger efectivo: si el crono fue programado para un offset concreto (T-58, T-28...)
                // y este partido no es el objetivo directo (su kickoff no coincide con el offset ±20min),
                // se marca como _SCAN para distinguirlo del partido que disparó la ventana.
                let effectiveTrigger = trigger;
                const windowOffsetMatch = trigger.match(/^WINDOW_.+_T(\d+)$/);
                if (windowOffsetMatch) {
                    const windowOffsetMin = parseInt(windowOffsetMatch[1]);
                    const minutesUntilEvent = hoursUntilEvent * 60;
                    if (Math.abs(minutesUntilEvent - windowOffsetMin) > 20) {
                        effectiveTrigger = `${trigger}_SCAN`;
                    }
                }

                // Extraer odds del bookmaker sharp
                const oddsInfo = extractBestOdds(event);
                if (!oddsInfo) {
                    console.log(`   ⚠️ [SIN ODDS] ${home} vs ${away}: ningún bookmaker sharp disponible`);
                    continue;
                }

                const homeOutcome = oddsInfo.outcomes.find((o: any) => o.name === home);
                const awayOutcome = oddsInfo.outcomes.find((o: any) => o.name === away);
                const drawOutcome = oddsInfo.outcomes.find((o: any) => o.name === 'Draw');

                if (!homeOutcome || !awayOutcome) {
                    console.log(`   ⚠️ [SIN OUTCOME] ${home} vs ${away}: outcomes disponibles: ${oddsInfo.outcomes.map((o: any) => o.name).join(', ')}`);
                    continue;
                }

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

                // Buscar match en Polymarket usando matching determinista:
                // 1. Parsear el event_title de Polymarket → [polyTeam1, polyTeam2]
                // 2. Normalizar con POLYMARKET_TO_ODDS → nombres canónicos de TheOddsAPI
                // 3. Comparar directamente con home/away del evento de Pinnacle
                // Equipos ya evaluados en este evento: evita duplicados cuando Polymarket
                // tiene múltiples mercados (Yes/No + nombre de equipo) para el mismo partido
                const evaluatedTeamsForEvent = new Set<string>();

                let candidatos = 0;
                let eventMatched = false;
                for (const polyMarket of gammaMarkets) {
                    if (polyMarket.sport !== sport.gammaSlug) continue;
                    if (evaluatedConditionIdsSport.has(polyMarket.condition_id)) continue;
                    candidatos++;

                    const polyPayload = JSON.parse(polyMarket.json_raw);
                    const rawEventTitle: string = polyPayload.event_title || '';

                    // Parsear los dos equipos exactos del event_title
                    const parsedTeams = parseEventTitle(rawEventTitle);
                    if (!parsedTeams) continue;
                    const [polyTeam1, polyTeam2] = parsedTeams;

                    // Convertir a nombres de TheOddsAPI
                    const oddsTeam1 = normalizePolymarketName(polyTeam1);
                    const oddsTeam2 = normalizePolymarketName(polyTeam2);

                    // Comparación exacta (bidireccional: Polymarket no garantiza el mismo orden)
                    const isMatch =
                        (oddsTeam1 === home && oddsTeam2 === away) ||
                        (oddsTeam1 === away && oddsTeam2 === home);
                    if (!isMatch) continue;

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
                        // Determinamos qué equipo es el YES buscando los nombres de Polymarket
                        // (los mismos que aparecen en la pregunta) en el texto de la pregunta.
                        // Usamos los nombres crudos de Polymarket porque la pregunta los reproduce exactamente:
                        // "Will Manchester City FC win on 2026-04-12?" → polyTeam1 = "Manchester City FC"
                        const yesTokenIndex = outcomesLower.indexOf('yes');
                        const questionLower = (polyMarket.question || '').toLowerCase();
                        const pt1InQuestion = questionLower.includes(polyTeam1.toLowerCase());
                        const pt2InQuestion = questionLower.includes(polyTeam2.toLowerCase());

                        if (pt1InQuestion && !pt2InQuestion) {
                            // YES = equipo 1 del event_title
                            const isHome = oddsTeam1 === home;
                            const teamName = isHome ? home : away;
                            const prob = isHome ? realProbs.homeProb : realProbs.awayProb;
                            console.log(`   📌 [Binario] YES → ${teamName}`);
                            evaluationTargets.push({ name: teamName, prob, tokenId: polyTokens[yesTokenIndex], outcome: isHome ? 'home' : 'away' });
                        } else if (pt2InQuestion && !pt1InQuestion) {
                            // YES = equipo 2 del event_title
                            const isHome = oddsTeam2 === home;
                            const teamName = isHome ? home : away;
                            const prob = isHome ? realProbs.homeProb : realProbs.awayProb;
                            console.log(`   📌 [Binario] YES → ${teamName}`);
                            evaluationTargets.push({ name: teamName, prob, tokenId: polyTokens[yesTokenIndex], outcome: isHome ? 'home' : 'away' });
                        } else if (pt1InQuestion && pt2InQuestion && questionLower.includes('draw')) {
                            // Mercado de empate: YES = Draw
                            if (realProbs.drawProb === undefined) continue; // guard: solo deportes 1x2
                            const yesTokenIndex = outcomesLower.indexOf('yes');
                            console.log(`   📌 [Binario] YES → Draw`);
                            evaluationTargets.push({ name: 'Draw', prob: realProbs.drawProb, tokenId: polyTokens[yesTokenIndex], outcome: 'draw' });
                        } else {
                            // Ninguno de los equipos en la pregunta, o formato no reconocido → saltar
                            continue;
                        }
                    } else {
                        // Mercado con nombres de equipo como outcomes (NBA: "Magic" / "Celtics")
                        // Los outcomes son los mismos nombres de Polymarket del event_title
                        const pt1Index = polyOutcomes.findIndex((o: string) =>
                            o.toLowerCase() === polyTeam1.toLowerCase());
                        const pt2Index = polyOutcomes.findIndex((o: string) =>
                            o.toLowerCase() === polyTeam2.toLowerCase());

                        if (pt1Index === -1 && pt2Index === -1) {
                            console.log(`   ⚠️ No se pudo emparejar outcomes. Saltando.`);
                            continue;
                        }
                        if (pt1Index !== -1) {
                            const isHome = oddsTeam1 === home;
                            evaluationTargets.push({ name: isHome ? home : away, prob: isHome ? realProbs.homeProb : realProbs.awayProb, tokenId: polyTokens[pt1Index], outcome: isHome ? 'home' : 'away' });
                        }
                        if (pt2Index !== -1) {
                            const isHome = oddsTeam2 === home;
                            evaluationTargets.push({ name: isHome ? home : away, prob: isHome ? realProbs.homeProb : realProbs.awayProb, tokenId: polyTokens[pt2Index], outcome: isHome ? 'home' : 'away' });
                        }
                    }

                    // Garantizar orden: local primero, visitante después
                    evaluationTargets.sort((a, b) => (a.name === home ? -1 : 1));

                    // Solo contar como match si hay targets evaluables (excluye mercados de empate)
                    if (evaluationTargets.length === 0) continue;

                    matchesFound++;
                    eventMatched = true;
                    evaluatedConditionIdsSport.add(polyMarket.condition_id);
                    const eventDateStr = new Date(event.commence_time).toLocaleString('es-ES', {
                        day: '2-digit', month: '2-digit', year: 'numeric',
                        hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York'
                    });
                    console.log(`\n⚡ [MATCH ${sport.name}] ${home} vs ${away} — ${eventDateStr} ET`);
                    console.log(`   Oráculo: ${oddsInfo.bookmaker} | Overround: ${((realProbs.overround - 1) * 100).toFixed(2)}%`);
                    if (realProbs.drawProb !== undefined) {
                        console.log(`   Probs: Local ${(realProbs.homeProb * 100).toFixed(1)}% | Empate ${(realProbs.drawProb * 100).toFixed(1)}% | Visitante ${(realProbs.awayProb * 100).toFixed(1)}%`);
                    }

                    // Persistir evento en DB
                    const dt = new Date(event.commence_time);
                    const pad = (n: number) => n.toString().padStart(2, '0');
                    const fechaTipoff = `${pad(dt.getUTCDate())}/${pad(dt.getUTCMonth()+1)}/${dt.getUTCFullYear()} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:${pad(dt.getUTCSeconds())}`;

                    await db.insert(evento).values({
                        id: event.id,
                        liga: sport.name,
                        equipo_local: home,
                        equipo_visitante: away,
                        fecha_tipoff: fechaTipoff,
                    }).onConflictDoNothing();

                    // Evaluar cada lado del mercado contra todos los modelos
                    for (const target of evaluationTargets) {
                        if (evaluatedTeamsForEvent.has(target.name)) {
                            console.log(`   ⏭️ ${target.name} ya evaluado en este partido (mercado duplicado)`);
                            continue;
                        }
                        evaluatedTeamsForEvent.add(target.name);

                        console.log(`\n   🔍 Evaluando: ${target.name} (${(target.prob * 100).toFixed(1)}% prob real)`);

                        const ob = await getAndLogOrderbook(clobClient, target.tokenId, polyMarket.condition_id);
                        if (!ob) {
                            console.log(`      ❌ Sin liquidez`);
                            continue;
                        }

                        const edge = target.prob - ob.bestAsk;
                        const askLiquidity = ob.orderbook.asks.reduce((sum: number, a: any) => {
                            return sum + (parseFloat(a.size) * parseFloat(a.price));
                        }, 0);
                        const bidLiquidity = ob.orderbook.bids.reduce((sum: number, b: any) => {
                            return sum + (parseFloat(b.size) * parseFloat(b.price));
                        }, 0);

                        // Generar señal y ejecutar trade para cada modelo
                        for (const modeloRow of todosLosModelos) {
                            const isActiveModel = modeloRow.estado === 'activo';
                            const canExecuteTrade = isDryRun || isActiveModel;
                            const kellyParams = getKellyParamsForModel(modeloRow.config, target.prob);
                            const kellyForModel = calculateKelly(target.prob, ob.midpoint, kellyParams.fraction, kellyParams.maxPositionPercent);

                            // Contar posiciones de este modelo (cada uno tiene su propio historial)
                            const existingTrades = await db
                                .select({ tokens_adquiridos: trades.tokens_adquiridos })
                                .from(trades)
                                .innerJoin(signals, eq(trades.id_signal, signals.id))
                                .where(and(
                                    eq(signals.id_evento, event.id),
                                    eq(signals.equipo_evaluado, target.name),
                                    eq(signals.id_modelo, modeloRow.id)
                                ));
                            const currentPositions = existingTrades.filter(t => t.tokens_adquiridos > 0).length;
                            const balanceTokens = existingTrades.reduce((sum, t) => sum + t.tokens_adquiridos, 0);

                            const filterResult = passesModelFilters(
                                target.prob, edge, kellyForModel.ev_percentage, kellyForModel.cappedKelly,
                                askLiquidity, currentPositions, modeloRow.config
                            );

                            const { kellyResult, signalId } = await analyzeAndPersistSignal(
                                target.name,
                                ob.bestAsk,
                                target.prob,
                                {
                                    id_evento: event.id,
                                    id_modelo: modeloRow.id,
                                    equipo_local: home,
                                    equipo_visitante: away,
                                    trigger: effectiveTrigger,
                                },
                                kellyParams,
                                isActiveModel
                            );

                            signalsGenerated++;

                            {
                                const status = filterResult.passes
                                    ? `✅ Pasaría (Kelly ${(kellyResult.cappedKelly * 100).toFixed(2)}%)`
                                    : `⏭️ ${filterResult.reason}`;
                                const tag = isActiveModel ? `[${modeloRow.nombre} ★]` : `[${modeloRow.nombre}]`;
                                console.log(`      ${tag} ${status} — Señal #${signalId}`);
                            }

                            // Ejecución de trade para este modelo
                            if (canExecuteTrade && filterResult.passes) {
                                if (isActiveModel) {
                                    console.log(`      ✅ FILTROS PASADOS`);
                                    console.log(`         Prob: ${(target.prob * 100).toFixed(1)}% | Edge: ${(edge * 100).toFixed(2)}%`);
                                    console.log(`         EV: ${(kellyResult.ev_percentage * 100).toFixed(2)}% | Kelly: ${(kellyResult.cappedKelly * 100).toFixed(2)}%`);
                                    console.log(`         Liquidez: $${askLiquidity.toFixed(0)}`);
                                }

                                if (currentPositions === 0) {
                                    const positionSize = MAX_BANKROLL * kellyResult.cappedKelly;
                                    const tokenAmount = Math.floor((positionSize / ob.bestAsk) * 100) / 100;
                                    if (isActiveModel) {
                                        console.log(`      🚨 [BUY] Primera entrada autorizada`);
                                        console.log(`      📊 Posición: $${positionSize.toFixed(2)} = ${tokenAmount} tokens @ $${ob.bestAsk.toFixed(3)}`);
                                    } else {
                                        console.log(`      [${modeloRow.nombre}] 🟡 [SHADOW BUY] $${positionSize.toFixed(2)} = ${tokenAmount} tokens @ $${ob.bestAsk.toFixed(3)}`);
                                    }
                                    await executeMarketOrder(
                                        clobClient, target.tokenId, Side.BUY, tokenAmount, ob.bestAsk,
                                        polyMarket.condition_id, kellyResult.ev_percentage,
                                        MAX_BANKROLL, target.name, event.id, askLiquidity, kellyResult.cappedKelly,
                                        signalId, modeloRow.id, effectiveTrigger
                                    );
                                    await db.update(signals).set({ trade: true }).where(eq(signals.id, signalId));
                                    if (isActiveModel) tradesExecuted++;
                                } else {
                                    if (isActiveModel) console.log(`      ⏭️ [HOLD] Ya existe posición (${currentPositions}). Sin Average Down.`);
                                }
                            }

                            // Lógica de venta para este modelo (filtros invertidos de compra)
                            if (canExecuteTrade && balanceTokens > 0) {
                                const bestBid = ob.orderbook.bids.length > 0
                                    ? Math.max(...ob.orderbook.bids.map((b: any) => parseFloat(b.price)))
                                    : 0;

                                // Solo evaluar salida si el mercado sobrevalora respecto a Pinnacle
                                if (bestBid > target.prob) {
                                    const sellEdge = bestBid - target.prob;

                                    // minEdge de venta = mismo umbral que compra para este modelo
                                    // (modelo 4 usa minEdge variable según si la prob es extrema o central)
                                    let effectiveMinSellEdge = modeloRow.config.minEdge ?? 0;
                                    if (modeloRow.config.minEdgeNormal !== undefined) {
                                        const isExtreme =
                                            target.prob < (modeloRow.config.extremeThresholdLow ?? 0.20) ||
                                            target.prob > (modeloRow.config.extremeThresholdHigh ?? 0.80);
                                        effectiveMinSellEdge = isExtreme
                                            ? (modeloRow.config.minEdgeExtreme ?? 0.05)
                                            : (modeloRow.config.minEdgeNormal ?? 0.03);
                                    }

                                    const minLiqSell = modeloRow.config.minLiquidityUsd ?? QUALITY_FILTERS.minLiquidityUsd;
                                    const sellPasses = sellEdge >= effectiveMinSellEdge && bidLiquidity >= minLiqSell;
                                    const sellTag = isActiveModel ? `[${modeloRow.nombre} ★]` : `[${modeloRow.nombre}]`;

                                    if (sellPasses) {
                                        console.log(`      ${sellTag} 💸 [SELL] bestBid ${(bestBid * 100).toFixed(1)}% | sellEdge +${(sellEdge * 100).toFixed(2)}% | liq bid $${bidLiquidity.toFixed(0)}`);
                                        await executeMarketOrder(
                                            clobClient, target.tokenId, Side.SELL, balanceTokens, bestBid,
                                            polyMarket.condition_id, sellEdge,
                                            MAX_BANKROLL, target.name, event.id, bidLiquidity, 0, signalId, modeloRow.id, effectiveTrigger
                                        );
                                        if (isActiveModel) tradesExecuted++;
                                    } else {
                                        const reason = sellEdge < effectiveMinSellEdge
                                            ? `sellEdge ${(sellEdge * 100).toFixed(2)}% < mín ${(effectiveMinSellEdge * 100).toFixed(0)}%`
                                            : `liquidez bid insuficiente $${bidLiquidity.toFixed(0)} < $${minLiqSell}`;
                                        console.log(`      ${sellTag} ⏸️ [HOLD] mercado sobrevalora pero ${reason}`);
                                    }
                                }
                            }
                        }

                        // Rate limit protection
                        await new Promise(r => setTimeout(r, 2000));
                    }
                }
                if (!eventMatched && candidatos > 0) {
                    console.log(`   🔍 [SIN MATCH] ${home} vs ${away}: ${candidatos} candidatos revisados, ninguno coincidió`);
                }
            }
            if (filteredByTimeCount > 0) {
                console.log(`   ⏭️ [${sport.name}] ${filteredByTimeCount} evento(s) filtrados por haber comenzado ya`);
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
