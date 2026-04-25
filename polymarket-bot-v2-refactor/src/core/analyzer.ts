import { db } from '../db';
import { signals } from '../db/schema';
import { KELLY_CONFIG } from '../config/filters';

const fmtTs = (d = new Date()) => { const p = (n: number) => n.toString().padStart(2,'0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth()+1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`; };

interface SignalPayload {
    id_evento: string;
    id_modelo: number;
    equipo_local: string;
    equipo_visitante: string;
    trigger: string;
}

interface KellyResult {
    fullKelly: number;
    fractionalKelly: number;
    cappedKelly: number;
    ev_percentage: number;
    ev_positive: boolean;
    edge: number;
}

/**
 * Calcula el Criterio de Kelly con fracción conservadora
 *
 * f* = (bp - q) / b
 *
 * @param p Probabilidad real de ganar (0.0 a 1.0)
 * @param price Precio del token en Polymarket (0.01 a 0.99)
 */
export function calculateKelly(
    p: number,
    price: number,
    fraction: number = KELLY_CONFIG.fraction,
    maxPositionPercent: number = KELLY_CONFIG.maxPositionPercent
): KellyResult {
    if (price <= 0 || price >= 1) {
        return { fullKelly: 0, fractionalKelly: 0, cappedKelly: 0, ev_percentage: 0, ev_positive: false, edge: 0 };
    }
    if (p <= 0 || p >= 1) {
        return { fullKelly: 0, fractionalKelly: 0, cappedKelly: 0, ev_percentage: 0, ev_positive: false, edge: 0 };
    }

    const b = (1 / price) - 1;
    const q = 1 - p;
    const edge = p - price;
    const ev = (b * p) - q;

    let fullKelly = ((b * p) - q) / b;
    if (fullKelly < 0) fullKelly = 0;

    const fractionalKelly = fullKelly * fraction;
    const cappedKelly = Math.min(fractionalKelly, maxPositionPercent);

    return { fullKelly, fractionalKelly, cappedKelly, ev_percentage: ev, ev_positive: ev > 0, edge };
}

/**
 * Analiza una oportunidad y persiste la señal en la base de datos.
 * Guarda TODAS las señales (evita sesgo de supervivencia).
 */
export async function analyzeAndPersistSignal(
    teamName: string,
    polymarketPrice: number,
    realProbability: number,
    rawPayload: SignalPayload,
    kellyParams: { fraction: number; maxPositionPercent: number } = { fraction: KELLY_CONFIG.fraction, maxPositionPercent: KELLY_CONFIG.maxPositionPercent },
    verbose: boolean = true
): Promise<{ kellyResult: KellyResult; signalId: number }> {
    const kellyData = calculateKelly(realProbability, polymarketPrice, kellyParams.fraction, kellyParams.maxPositionPercent);

    if (verbose) {
        console.log(`\n🧠 --- ANALIZADOR CUANTITATIVO ---`);
        console.log(`   Equipo: ${teamName}`);
        console.log(`   Precio Polymarket: $${polymarketPrice.toFixed(3)} (${(polymarketPrice * 100).toFixed(1)}%)`);
        console.log(`   Prob Real (Pinnacle): ${(realProbability * 100).toFixed(1)}%`);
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

    const [inserted] = await db.insert(signals).values({
        id_evento: rawPayload.id_evento,
        id_modelo: rawPayload.id_modelo,
        timestamp: fmtTs(),
        equipo_evaluado: teamName,
        equipo_local: rawPayload.equipo_local,
        equipo_visitante: rawPayload.equipo_visitante,
        prob_oddsapi: realProbability,
        prob_polymarket: polymarketPrice,
        edge: kellyData.edge,
        ev_calculado: kellyData.ev_percentage,
        kelly_sugerido: kellyData.cappedKelly,
        trigger: rawPayload.trigger,
        trade: false,
    }).returning({ id: signals.id });

    if (verbose) {
        console.log(`   💾 Señal #${inserted.id} guardada`);
    }

    return { kellyResult: kellyData, signalId: inserted.id };
}
