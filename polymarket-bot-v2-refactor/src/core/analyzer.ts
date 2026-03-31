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
    bookmaker: string;
    polymarket_bids: any[];
    polymarket_asks: any[];
    raw_odds: any;
    overround: number;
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
export function calculateKelly(p: number, price: number): KellyResult {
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

    // Aplicar fracción conservadora (25%)
    const fractionalKelly = fullKelly * KELLY_CONFIG.fraction;

    // Aplicar cap máximo (3% del bankroll)
    const cappedKelly = Math.min(fractionalKelly, KELLY_CONFIG.maxPositionPercent);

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
    rawPayload: SignalPayload
): Promise<KellyResult> {
    const kellyData = calculateKelly(realProbability, polymarketPrice);

    console.log(`\n🧠 --- ANALIZADOR CUANTITATIVO v2 ---`);
    console.log(`   Equipo: ${teamName}`);
    console.log(`   Precio Polymarket: $${polymarketPrice.toFixed(3)} (${(polymarketPrice * 100).toFixed(1)}% implícito)`);
    console.log(`   Prob Real (${rawPayload.bookmaker}): ${(realProbability * 100).toFixed(1)}%`);
    console.log(`   Edge: ${(kellyData.edge * 100).toFixed(2)}%`);

    if (kellyData.ev_positive) {
        console.log(`   [🟢 EV+] Ineficiencia detectada`);
        console.log(`      EV: +${(kellyData.ev_percentage * 100).toFixed(2)}%`);
        console.log(`      Full Kelly: ${(kellyData.fullKelly * 100).toFixed(2)}%`);
        console.log(`      Kelly Fraccional (${KELLY_CONFIG.fraction * 100}%): ${(kellyData.fractionalKelly * 100).toFixed(2)}%`);
        console.log(`      Kelly Final (cap ${KELLY_CONFIG.maxPositionPercent * 100}%): ${(kellyData.cappedKelly * 100).toFixed(2)}%`);
    } else {
        console.log(`   [🔴 EV-] Sin ventaja matemática`);
    }

    // Persistir en Data Lake (TODAS las señales)
    await db.insert(signals).values({
        market_id: marketId,
        team_name: teamName,
        polymarket_price: polymarketPrice,
        sgo_vig_free_prob: realProbability,
        ev_percentage: kellyData.ev_percentage,
        kelly_fraction: kellyData.cappedKelly, // Guardamos el Kelly final (fraccional + cap)
        ev_positive: kellyData.ev_positive,
        timestamp: new Date(),
        json_raw: JSON.stringify({
            ...rawPayload,
            kelly_details: {
                fullKelly: kellyData.fullKelly,
                fractionalKelly: kellyData.fractionalKelly,
                cappedKelly: kellyData.cappedKelly,
                fraction_used: KELLY_CONFIG.fraction,
                max_position: KELLY_CONFIG.maxPositionPercent,
                ev_percentage: kellyData.ev_percentage,
                ev_positive: kellyData.ev_positive,
                edge: kellyData.edge
            }
        })
    });

    console.log(`   💾 Señal guardada en Data Lake`);

    return kellyData;
}
