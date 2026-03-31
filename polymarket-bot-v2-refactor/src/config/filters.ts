/**
 * FILTROS DE CALIDAD - v2.0
 * 
 * Estos filtros corrigen los errores identificados en el diagnóstico forense:
 * - 0% win rate causado por apostar a underdogs extremos
 * - Average Down multiplicando pérdidas
 * - Edges microscópicos que el spread se comía
 */

export const QUALITY_FILTERS = {
  // ============================================
  // FILTROS DE PROBABILIDAD
  // El modelo v1 apostaba 78% en underdogs <35% y todos perdieron
  // ============================================
  
  /** Probabilidad mínima para considerar una señal (evita underdogs extremos) */
  minProbability: 0.30,
  
  /** Probabilidad máxima para considerar una señal (evita favoritos con edge marginal) */
  maxProbability: 0.70,

  // ============================================
  // FILTROS DE EDGE
  // El spread promedio era ~1%, muchas señales tenían edge real <2%
  // ============================================
  
  /** Edge mínimo requerido: prob_real - precio_polymarket */
  minEdge: 0.03, // 3%
  
  /** EV% mínimo requerido */
  minEvPercentage: 0.02, // 2%
  
  /** Kelly mínimo para ejecutar (evita micro-posiciones) */
  minKelly: 0.005, // 0.5%

  // ============================================
  // FILTROS DE LIQUIDEZ
  // Aseguran que podamos ejecutar sin deslizamiento
  // ============================================
  
  /** Liquidez mínima en USD en el best ask */
  minLiquidityUsd: 500,
  
  /** Spread máximo aceptable (bestAsk - bestBid) */
  maxSpread: 0.05,

  // ============================================
  // FILTROS DE POSICIÓN - CRÍTICO
  // El Average Down causó pérdidas multiplicadas en v1
  // ============================================
  
  /** 
   * Máximo de posiciones por mercado.
   * HARDCODED a 1 - NO CAMBIAR.
   * El Average Down fue el error más costoso del v1.
   */
  maxPositionsPerMarket: 1,
  
  /** Máximo de posiciones abiertas totales */
  maxOpenPositions: 20,

  // ============================================
  // FILTROS DE TIMING
  // ============================================
  
  /** Solo operar pre-match (ya implementado en v1) */
  onlyPreMatch: true,
  
  /** Horas mínimas antes del evento */
  minHoursBeforeEvent: 1,
};

// ============================================
// CONFIGURACIÓN DE KELLY
// El v1 usaba Full Kelly, demasiado agresivo
// ============================================

export const KELLY_CONFIG = {
  /** Fracción del Kelly a usar (25% = conservador) */
  fraction: 0.25,
  
  /** Máximo % del bankroll por trade */
  maxPositionPercent: 0.03, // 3%
};

// ============================================
// CONFIGURACIÓN DEL ORÁCULO
// Cambio crítico: DraftKings → Pinnacle
// ============================================

export const ORACLE_CONFIG = {
  /** Bookmaker sharp principal */
  primaryBookmaker: 'pinnacle',
  
  /** Bookmakers de respaldo si Pinnacle no disponible */
  fallbackBookmakers: ['betfair_ex_eu', 'bet365'],
  
  /** Región de The Odds API donde está Pinnacle */
  region: 'eu',
  
  /** Mercados a consultar */
  markets: 'h2h',
};

/**
 * Valida si una señal pasa todos los filtros de calidad
 */
export function passesQualityFilters(
  probability: number,
  edge: number,
  evPercentage: number,
  kelly: number,
  liquidityUsd: number,
  spread: number,
  currentPositionsInMarket: number
): { passes: boolean; reason?: string } {
  
  // Filtro de probabilidad
  if (probability < QUALITY_FILTERS.minProbability) {
    return { 
      passes: false, 
      reason: `Probabilidad muy baja: ${(probability * 100).toFixed(1)}% < ${QUALITY_FILTERS.minProbability * 100}%` 
    };
  }
  
  if (probability > QUALITY_FILTERS.maxProbability) {
    return { 
      passes: false, 
      reason: `Probabilidad muy alta: ${(probability * 100).toFixed(1)}% > ${QUALITY_FILTERS.maxProbability * 100}%` 
    };
  }
  
  // Filtro de edge
  if (edge < QUALITY_FILTERS.minEdge) {
    return { 
      passes: false, 
      reason: `Edge insuficiente: ${(edge * 100).toFixed(2)}% < ${QUALITY_FILTERS.minEdge * 100}%` 
    };
  }
  
  // Filtro de EV
  if (evPercentage < QUALITY_FILTERS.minEvPercentage) {
    return { 
      passes: false, 
      reason: `EV% insuficiente: ${(evPercentage * 100).toFixed(2)}% < ${QUALITY_FILTERS.minEvPercentage * 100}%` 
    };
  }
  
  // Filtro de Kelly
  if (kelly < QUALITY_FILTERS.minKelly) {
    return { 
      passes: false, 
      reason: `Kelly muy bajo: ${(kelly * 100).toFixed(2)}% < ${QUALITY_FILTERS.minKelly * 100}%` 
    };
  }
  
  // Filtro de liquidez
  if (liquidityUsd < QUALITY_FILTERS.minLiquidityUsd) {
    return { 
      passes: false, 
      reason: `Liquidez insuficiente: $${liquidityUsd.toFixed(0)} < $${QUALITY_FILTERS.minLiquidityUsd}` 
    };
  }
  
  // Filtro de spread
  if (spread > QUALITY_FILTERS.maxSpread) {
    return { 
      passes: false, 
      reason: `Spread muy alto: ${(spread * 100).toFixed(1)}% > ${QUALITY_FILTERS.maxSpread * 100}%` 
    };
  }
  
  // Filtro de posiciones por mercado (CRÍTICO - sin Average Down)
  if (currentPositionsInMarket >= QUALITY_FILTERS.maxPositionsPerMarket) {
    return { 
      passes: false, 
      reason: `Ya existe posición en este mercado (máx: ${QUALITY_FILTERS.maxPositionsPerMarket})` 
    };
  }
  
  return { passes: true };
}
