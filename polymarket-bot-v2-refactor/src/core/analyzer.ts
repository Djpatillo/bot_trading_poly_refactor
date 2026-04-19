/**
 * ANALIZADOR CUANTITATIVO - v2.0
 * 
 * Cambios vs v1:
 * - Kelly fraccional al 25% (antes 50%)
 * - Cap máximo de posición del 3%
 * - Mejor logging de decisiones
 */

import { db } from '../db';
import { signals } from '../db/schema';
import { KELLY_CONFIG } from '../config/filters';

interface SignalPayload {
    // Contexto del evento y modelo
    id_evento: string;
    id_modelo: number;
    outcome: 'home' | 'away' | 'draw';
    // Contexto del mercado
    bookmaker: string;
    overround: number;
    liquidez_usd: number;
    spread: number;
    // Decisión del filtro
    es_ejecutable: boolean;
    razon_no_ejecutable: string | null;
    // Origen del escaneo
    trigger: string;
    // Data Lake
    polymarket_bids: any[];
    polymarket_asks: any[];
    raw_odds: any;
}

interface KellyResult {
    fullKelly: number;
    fractionalKelly: number;  // Nuevo: Kelly aplicando la fracción configurada
    cappedKelly: number;      // Nuevo: Kelly después de aplicar el cap máximo
    ev_percentage: number;
    ev_positive: boolean;
    edge: number;             // Nuevo: prob_real - precio
}

/**
 * Calcula el Criterio de Kelly con fracción conservadora
 * 
 * f* = (bp - q) / b
 * 
 * Donde:
 * - p = probabilidad real de ganar (del oráculo sharp)
 * - q = 1 - p = probabilidad de perder
 * - b = ganancia neta por unidad apostada = (1/price) - 1
 * 
 * @param p Probabilidad real de ganar (0.0 a 1.0)
 * @param price Precio del token en Polymarket (0.01 a 0.99)
 * @returns Objeto con todos los valores de Kelly calculados
 */
export function calculateKelly(
    p: number,
    price: number,
    fraction: number = KELLY_CONFIG.fraction,
    maxPositionPercent: number = KELLY_CONFIG.maxPositionPercent
): KellyResult {
    // Validaciones
    if (price <= 0 || price >= 1) {
        return { 
            fullKelly: 0, 
            fractionalKelly: 0, 
            cappedKelly: 0,
            ev_percentage: 0, 
            ev_positive: false,
            edge: 0
        };
    }
    if (p <= 0 || p >= 1) {
        return { 
            fullKelly: 0, 
            fractionalKelly: 0, 
            cappedKelly: 0,
            ev_percentage: 0, 
            ev_positive: false,
            edge: 0
        };
    }

    // Ganancia neta por unidad apostada
    // En Polymarket: pagas `price` para ganar $1
    // Odds decimales implícitas = 1/price
    // Ganancia neta b = (1/price) - 1
    const b = (1 / price) - 1;
    const q = 1 - p;

    // Edge simple: diferencia entre prob real y precio de mercado
    const edge = p - price;

    // Expected Value = (b * p) - q
    const ev = (b * p) - q;

    // Kelly clásico: f* = (bp - q) / b
    let fullKelly = ((b * p) - q) / b;

    // Si Kelly < 0, no hay ventaja
    if (fullKelly < 0) fullKelly = 0;

    // Aplicar fracción conservadora (usa parámetro del modelo)
    const fractionalKelly = fullKelly * fraction;

    // Aplicar cap máximo (usa parámetro del modelo)
    const cappedKelly = Math.min(fractionalKelly, maxPositionPercent);

    return {
        fullKelly,
        fractionalKelly,
        cappedKelly,
        ev_percentage: ev,
        ev_positive: ev > 0,
        edge
    };
}

/**
 * Analiza una oportunidad y persiste la señal en la base de datos
 * Guarda TODAS las señales, no solo las positivas (evita sesgo de supervivencia)
 */
export async function analyzeAndPersistSignal(
    marketId: string,
    teamName: string,
    polymarketPrice: number,
    realProbability: number,
    rawPayload: SignalPayload,
    kellyParams: { fraction: number; maxPositionPercent: number } = { fraction: KELLY_CONFIG.fraction, maxPositionPercent: KELLY_CONFIG.maxPositionPercent },
    verbose: boolean = true
): Promise<{ kellyResult: KellyResult; signalId: number }> {
    const kellyData = calculateKelly(realProbability, polymarketPrice, kellyParams.fraction, kellyParams.maxPositionPercent);

    if (verbose) {
        console.log(`\n🧠 --- ANALIZADOR CUANTITATIVO v2 ---`);
        console.log(`   Equipo: ${teamName}`);
        console.log(`   Precio Polymarket: $${polymarketPrice.toFixed(3)} (${(polymarketPrice * 100).toFixed(1)}% implícito)`);
        console.log(`   Prob Real (${rawPayload.bookmaker}): ${(realProbability * 100).toFixed(1)}%`);
        console.log(`   Edge: ${(kellyData.edge * 100).toFixed(2)}%`);

        if (kellyData.ev_positive) {
            console.log(`   [🟢 EV+] Ineficiencia detectada`);
            console.log(`      EV: +${(kellyData.ev_percentage * 100).toFixed(2)}%`);
            console.log(`      Full Kelly: ${(kellyData.fullKelly * 100).toFixed(2)}%`);
            console.log(`      Kelly Fraccional (${(kellyParams.fraction * 100).toFixed(0)}%): ${(kellyData.fractionalKelly * 100).toFixed(2)}%`);
            console.log(`      Kelly Final (cap ${(kellyParams.maxPositionPercent * 100).toFixed(0)}%): ${(kellyData.cappedKelly * 100).toFixed(2)}%`);
        } else {
            console.log(`   [🔴 EV-] Sin ventaja matemática`);
        }
    }

    // Persistir en Data Lake (TODAS las señales, ejecutables o no)
    const [inserted] = await db.insert(signals).values({
        id_evento: rawPayload.id_evento,
        id_modelo: rawPayload.id_modelo,
        market_id: marketId,
        timestamp: new Date(),
        equipo_evaluado: teamName,
        outcome: rawPayload.outcome,
        prob_oddsapi: realProbability,
        cuota_polymarket: polymarketPrice,
        edge: kellyData.edge,
        ev_calculado: kellyData.ev_percentage,
        kelly_sugerido: kellyData.cappedKelly,
        bookmaker_fuente: rawPayload.bookmaker,
        overround: rawPayload.overround,
        liquidez_usd: rawPayload.liquidez_usd,
        spread: rawPayload.spread,
        es_ejecutable: rawPayload.es_ejecutable,
        razon_no_ejecutable: rawPayload.razon_no_ejecutable ?? null,
        trigger: rawPayload.trigger,
        json_raw: JSON.stringify({
            polymarket_bids: rawPayload.polymarket_bids,
            polymarket_asks: rawPayload.polymarket_asks,
            raw_odds: rawPayload.raw_odds,
            kelly_details: {
                fullKelly: kellyData.fullKelly,
                fractionalKelly: kellyData.fractionalKelly,
                cappedKelly: kellyData.cappedKelly,
                fraction_used: KELLY_CONFIG.fraction,
                max_position: KELLY_CONFIG.maxPositionPercent,
            }
        })
    }).returning({ id: signals.id });

    if (verbose) {
        console.log(`   💾 Señal #${inserted.id} guardada en Data Lake (ejecutable: ${rawPayload.es_ejecutable})`);
    }

    return { kellyResult: kellyData, signalId: inserted.id };
}
