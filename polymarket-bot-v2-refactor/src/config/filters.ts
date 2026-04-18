/**
 * FILTROS DE CALIDAD - v2.0
 *
 * Estos filtros corrigen los errores identificados en el diagnóstico forense:
 * - 0% win rate causado por apostar a underdogs extremos
 * - Average Down multiplicando pérdidas
 * - Edges microscópicos que el spread se comía
 */

// ============================================
// CONFIGURACIÓN MULTI-DEPORTE
// ============================================

export interface SportConfig {
  /** Nombre legible del deporte/liga */
  name: string;
  /** Clave de deporte para The Odds API */
  apiKey: string;
  /** Slug de tag en Polymarket Gamma */
  gammaSlug: string;
  /** 'h2h' = 2 outcomes (NBA, NHL, UFC) | '1x2' = 3 outcomes (fútbol) */
  marketType: 'h2h' | '1x2';
  /** Si false, el orquestador ignora este deporte */
  enabled: boolean;
}

export const SPORTS_CONFIG: SportConfig[] = [
  {
    name: 'NBA',
    apiKey: 'basketball_nba',
    gammaSlug: 'nba',
    marketType: 'h2h',
    enabled: true,
  },
  {
    name: 'EPL',
    apiKey: 'soccer_epl',
    gammaSlug: 'premier-league',
    marketType: '1x2',
    enabled: true,
  },
  {
    name: 'LA_LIGA',
    apiKey: 'soccer_spain_la_liga',
    gammaSlug: 'la-liga',
    marketType: '1x2',
    enabled: true,
  },
  {
    name: 'CHAMPIONS',
    apiKey: 'soccer_uefa_champs_league',
    gammaSlug: 'ucl',
    marketType: '1x2',
    enabled: true,
  },
  {
    name: 'UFC',
    apiKey: 'mma_mixed_martial_arts',
    gammaSlug: 'mma',
    marketType: 'h2h',
    enabled: false, // Polymarket no tiene mercados H2H de peleas individuales bajo slug 'mma'
  },
];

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
  
  /** Minutos mínimos antes del evento (guard anti-live-trading) */
  minHoursBeforeEvent: 0.08, // ~5 minutos — solo bloquea ejecuciones en vivo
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

// ============================================
// CONFIGURACIÓN DE MODELO (cargada desde BD)
// ============================================

export interface ModelConfig {
  id: number;
  nombre_estrategia: string;
  estado: string;
  // Filtros de probabilidad (opcionales — si ausentes, sin límite)
  minProbability?: number;
  maxProbability?: number;
  // Filtros de edge/EV
  minEdge?: number;
  minEvPercentage?: number;
  minKelly?: number;
  // Filtros de liquidez
  minLiquidityUsd?: number;
  maxSpread?: number;
  // Filtros de posición
  maxPositionsPerMarket?: number;
  // Parámetros Kelly estándar
  kellyFraction?: number;
  maxPositionPercent?: number;
  // Parámetros Kelly variable (modelo 4)
  kellyFractionNormal?: number;
  kellyFractionExtreme?: number;
  minEdgeNormal?: number;
  minEdgeExtreme?: number;
  extremeThresholdLow?: number;
  extremeThresholdHigh?: number;
  oracle?: string;
}

/**
 * Devuelve los parámetros de Kelly correctos para un modelo y probabilidad dados.
 * El modelo 4 usa fracciones distintas según si la prob es extrema o central.
 */
export function getKellyParamsForModel(
  config: ModelConfig,
  probability: number
): { fraction: number; maxPositionPercent: number } {
  if (config.kellyFractionNormal !== undefined) {
    const isExtreme =
      probability < (config.extremeThresholdLow ?? 0.20) ||
      probability > (config.extremeThresholdHigh ?? 0.80);
    return {
      fraction: isExtreme
        ? (config.kellyFractionExtreme ?? 0.15)
        : (config.kellyFractionNormal ?? 0.25),
      maxPositionPercent: config.maxPositionPercent ?? KELLY_CONFIG.maxPositionPercent,
    };
  }
  return {
    fraction: config.kellyFraction ?? KELLY_CONFIG.fraction,
    maxPositionPercent: config.maxPositionPercent ?? KELLY_CONFIG.maxPositionPercent,
  };
}

/**
 * Valida si una señal pasa los filtros de un modelo concreto.
 * Reemplaza passesQualityFilters para el flujo multi-modelo.
 */
export function passesModelFilters(
  probability: number,
  edge: number,
  evPercentage: number,
  kelly: number,
  liquidityUsd: number,
  spread: number,
  currentPositionsInMarket: number,
  config: ModelConfig
): { passes: boolean; reason?: string } {

  // Edge efectivo: el modelo 4 varía según si la prob es extrema
  let effectiveMinEdge = config.minEdge ?? 0;
  if (config.minEdgeNormal !== undefined) {
    const isExtreme =
      probability < (config.extremeThresholdLow ?? 0.20) ||
      probability > (config.extremeThresholdHigh ?? 0.80);
    effectiveMinEdge = isExtreme
      ? (config.minEdgeExtreme ?? 0.05)
      : (config.minEdgeNormal ?? 0.03);
  }

  if (config.minProbability !== undefined && probability < config.minProbability) {
    return { passes: false, reason: `Prob muy baja: ${(probability * 100).toFixed(1)}% < ${config.minProbability * 100}%` };
  }
  if (config.maxProbability !== undefined && probability > config.maxProbability) {
    return { passes: false, reason: `Prob muy alta: ${(probability * 100).toFixed(1)}% > ${config.maxProbability * 100}%` };
  }
  if (edge < effectiveMinEdge) {
    return { passes: false, reason: `Edge insuficiente: ${(edge * 100).toFixed(2)}% < ${(effectiveMinEdge * 100).toFixed(0)}%` };
  }
  if (config.minEvPercentage !== undefined && evPercentage < config.minEvPercentage) {
    return { passes: false, reason: `EV% insuficiente: ${(evPercentage * 100).toFixed(2)}%` };
  }
  if (config.minKelly !== undefined && kelly < config.minKelly) {
    return { passes: false, reason: `Kelly muy bajo: ${(kelly * 100).toFixed(2)}%` };
  }

  const minLiq = config.minLiquidityUsd ?? QUALITY_FILTERS.minLiquidityUsd;
  if (liquidityUsd < minLiq) {
    return { passes: false, reason: `Liquidez insuficiente: $${liquidityUsd.toFixed(0)} < $${minLiq}` };
  }

  const maxSpr = config.maxSpread ?? QUALITY_FILTERS.maxSpread;
  if (spread > maxSpr) {
    return { passes: false, reason: `Spread muy alto: ${(spread * 100).toFixed(1)}%` };
  }

  const maxPos = config.maxPositionsPerMarket ?? QUALITY_FILTERS.maxPositionsPerMarket;
  if (currentPositionsInMarket >= maxPos) {
    return { passes: false, reason: `Ya existe posición en este mercado (máx: ${maxPos})` };
  }

  return { passes: true };
}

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
