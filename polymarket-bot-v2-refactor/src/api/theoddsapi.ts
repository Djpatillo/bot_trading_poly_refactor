/**
 * CLIENTE THE ODDS API - v2.0
 * 
 * Cambios vs v1:
 * - Renombrado de SGO a TheOddsAPI (nombre correcto)
 * - Oráculo cambiado de DraftKings a Pinnacle (sharp)
 * - Soporte para múltiples bookmakers de respaldo
 * - Región cambiada de 'us' a 'eu' (donde está Pinnacle)
 */

import fetch from 'node-fetch';
import fs from 'fs';
import path from 'path';
import { db } from '../db';
import { circuitBreakerLogs } from '../db/schema';
import { ORACLE_CONFIG } from '../config/filters';

// --- 1. RESOLUCIÓN DE NOMBRES (Diccionario) ---
export const TeamDictionary: Record<string, string> = {
    // NBA
    'LA Lakers': 'Los Angeles Lakers',
    'Lakers': 'Los Angeles Lakers',
    'LA Clippers': 'Los Angeles Clippers',
    'Clippers': 'Los Angeles Clippers',
    'NY Knicks': 'New York Knicks',
    'Knicks': 'New York Knicks',
    'Bulls': 'Chicago Bulls',
    'Celtics': 'Boston Celtics',
    'Warriors': 'Golden State Warriors',
    'Nets': 'Brooklyn Nets',
    'Mavericks': 'Dallas Mavericks',
    'Heat': 'Miami Heat',
    '76ers': 'Philadelphia 76ers',
    'Sixers': 'Philadelphia 76ers',
    'Suns': 'Phoenix Suns',
    'Bucks': 'Milwaukee Bucks',
    'Nuggets': 'Denver Nuggets',
    'Timberwolves': 'Minnesota Timberwolves',
    'Thunder': 'Oklahoma City Thunder',
    'Pelicans': 'New Orleans Pelicans',
    'Grizzlies': 'Memphis Grizzlies',
    'Jazz': 'Utah Jazz',
    'Rockets': 'Houston Rockets',
    'San Antonio': 'San Antonio Spurs',
    'Kings': 'Sacramento Kings',
    'Trail Blazers': 'Portland Trail Blazers',
    'Blazers': 'Portland Trail Blazers',
    'Cavaliers': 'Cleveland Cavaliers',
    'Cavs': 'Cleveland Cavaliers',
    'Pistons': 'Detroit Pistons',
    'Pacers': 'Indiana Pacers',
    'Raptors': 'Toronto Raptors',
    'Magic': 'Orlando Magic',
    'Hawks': 'Atlanta Hawks',
    'Hornets': 'Charlotte Hornets',
    'Wizards': 'Washington Wizards',

    // EPL
    'Man United': 'Manchester United',
    'Manchester Utd': 'Manchester United',
    'Man City': 'Manchester City',
    'Man Utd': 'Manchester United',
    'Spurs': 'Tottenham Hotspur',
    'Tottenham': 'Tottenham Hotspur',
    'Wolves': 'Wolverhampton Wanderers',
    'Wolverhampton': 'Wolverhampton Wanderers',
    'West Ham': 'West Ham United',
    'Brighton': 'Brighton & Hove Albion',
    'Newcastle': 'Newcastle United',
    'Nottm Forest': "Nottingham Forest",
    'Nott\'m Forest': "Nottingham Forest",
    'Leicester': 'Leicester City',
    'Leeds': 'Leeds United',
    'Villa': 'Aston Villa',

    // La Liga
    'Atleti': 'Atletico Madrid',
    'Atlético': 'Atletico Madrid',
    'Atletico': 'Atletico Madrid',
    'Atl. Madrid': 'Atletico Madrid',
    'Barça': 'Barcelona',
    'Barca': 'Barcelona',
    'Real': 'Real Madrid',
    'Betis': 'Real Betis',
    'Sociedad': 'Real Sociedad',
    'Athletic': 'Athletic Bilbao',
    'Bilbao': 'Athletic Bilbao',
    'Celta': 'Celta Vigo',
    'Espanyol': 'RCD Espanyol',
    'Villarreal': 'Villarreal CF',
    'Mallorca': 'RCD Mallorca',
    'Osasuna': 'CA Osasuna',
    'Girona': 'Girona FC',
    'Las Palmas': 'UD Las Palmas',
    'Valladolid': 'Real Valladolid',
    'Leganes': 'CD Leganes',

    // NHL
    'Leafs': 'Toronto Maple Leafs',
    'Maple Leafs': 'Toronto Maple Leafs',
    'Habs': 'Montreal Canadiens',
    'Canadiens': 'Montreal Canadiens',
    'Rangers': 'New York Rangers',
    'NY Rangers': 'New York Rangers',
    'Bruins': 'Boston Bruins',
    'Blackhawks': 'Chicago Blackhawks',
    'Wings': 'Detroit Red Wings',
    'Red Wings': 'Detroit Red Wings',
    'Penguins': 'Pittsburgh Penguins',
    'Capitals': 'Washington Capitals',
    'Caps': 'Washington Capitals',
    'Avalanche': 'Colorado Avalanche',
    'Avs': 'Colorado Avalanche',
    'Lightning': 'Tampa Bay Lightning',
    'Panthers': 'Florida Panthers',
    'Hurricanes': 'Carolina Hurricanes',
    'Canes': 'Carolina Hurricanes',
    'Jets': 'Winnipeg Jets',
    'Wild': 'Minnesota Wild',
    'Stars': 'Dallas Stars',
    'Predators': 'Nashville Predators',
    'Preds': 'Nashville Predators',
    'Golden Knights': 'Vegas Golden Knights',
    'Knights': 'Vegas Golden Knights',
    'Kraken': 'Seattle Kraken',
    'Ducks': 'Anaheim Ducks',
    'Sharks': 'San Jose Sharks',
    'Coyotes': 'Arizona Coyotes',
    'Flames': 'Calgary Flames',
    'Oilers': 'Edmonton Oilers',
    'Canucks': 'Vancouver Canucks',
    'Senators': 'Ottawa Senators',
    'Sabres': 'Buffalo Sabres',
    'Islanders': 'New York Islanders',
    'NY Islanders': 'New York Islanders',
    'Devils': 'New Jersey Devils',
    'Flyers': 'Philadelphia Flyers',
    'Blue Jackets': 'Columbus Blue Jackets',
    'Blues': 'St. Louis Blues',
};

/**
 * Normaliza un nombre de equipo usando el diccionario
 */
export function normalizeTeamName(name: string): string {
    if (TeamDictionary[name]) {
        return TeamDictionary[name];
    }
    return name;
}

// --- 2. CÁLCULO DE PROBABILIDAD VIG-FREE ---
/**
 * Convierte cuotas decimales a probabilidades implícitas y elimina el Vig.
 * Método: Normalización proporcional (multiplicativo)
 * 
 * @param homeOdds Cuota decimal equipo local (Ej. 1.90)
 * @param awayOdds Cuota decimal equipo visitante (Ej. 2.10)
 * @param drawOdds Cuota decimal empate (opcional, para fútbol)
 */
export function calculateVigFreeProbabilities(
    homeOdds: number, 
    awayOdds: number,
    drawOdds?: number
) {
    const impliedHome = 1 / homeOdds;
    const impliedAway = 1 / awayOdds;
    const impliedDraw = drawOdds ? 1 / drawOdds : 0;

    const overround = impliedHome + impliedAway + impliedDraw;

    return {
        homeProb: impliedHome / overround,
        awayProb: impliedAway / overround,
        drawProb: drawOdds ? impliedDraw / overround : undefined,
        overround: overround
    };
}

// --- 3. CLIENTE THE ODDS API ---

interface TheOddsApiOptions {
    bookmakers?: string[];
    region?: string;
    markets?: string;
}

/**
 * Obtiene las cuotas de The Odds API usando Pinnacle como oráculo principal
 * 
 * @param sport Clave del deporte (ej: 'basketball_nba', 'soccer_epl')
 * @param options Opciones de configuración
 */
export async function fetchTheOddsApiData(
    sport: string = 'basketball_nba',
    options: TheOddsApiOptions = {}
) {
    const API_KEY = (process.env.THE_ODDS_API_KEY || process.env.SGO_API_KEY || '').replace(/"/g, '');
    const MAX_API_CALLS_PER_DAY = parseInt(process.env.MAX_API_CALLS_PER_DAY || '50', 10);

    if (!API_KEY) {
        throw new Error("❌ THE_ODDS_API_KEY no configurada en .env");
    }

    // Configuración del oráculo
    const bookmakers = options.bookmakers || [ORACLE_CONFIG.primaryBookmaker];
    const region = options.region || ORACLE_CONFIG.region;
    const markets = options.markets || ORACLE_CONFIG.markets;

    // --- CIRCUIT BREAKER ---
    const counterFile = path.resolve(__dirname, '../../.theoddsapi_usage.json');
    const todayStr = new Date().toISOString().split('T')[0];

    let usageData = { date: todayStr, count: 0 };
    if (fs.existsSync(counterFile)) {
        try {
            const fileData = JSON.parse(fs.readFileSync(counterFile, 'utf-8'));
            if (fileData.date === todayStr) {
                usageData = fileData;
            }
        } catch (e) {
            console.warn("⚠️ No se pudo leer el contador de API, reiniciando.");
        }
    }

    if (usageData.count >= MAX_API_CALLS_PER_DAY) {
        console.error(`\n🛑 [CIRCUIT BREAKER] Límite diario alcanzado (${usageData.count}/${MAX_API_CALLS_PER_DAY}).`);

        await db.insert(circuitBreakerLogs).values({
            timestamp: new Date(),
            json_raw: JSON.stringify({
                event: "CIRCUIT_BREAKER_TRIPPED",
                sport,
                bookmakers,
                usage_count: usageData.count,
                max_limit: MAX_API_CALLS_PER_DAY,
                date: todayStr
            })
        });

        return null;
    }

    // Construir URL
    const bookmakersParam = bookmakers.join(',');
    const url = `https://api.the-odds-api.com/v4/sports/${sport}/odds/?apiKey=${API_KEY}&regions=${region}&markets=${markets}&bookmakers=${bookmakersParam}&oddsFormat=decimal`;

    console.log(`[🌐 THE ODDS API] Consultando ${sport} | Bookmaker: ${bookmakersParam} | Uso: ${usageData.count}/${MAX_API_CALLS_PER_DAY}`);

    try {
        const response = await fetch(url);
        
        // Leer headers de uso
        const remainingRequests = response.headers.get('x-requests-remaining');
        const usedRequests = response.headers.get('x-requests-used');
        
        if (remainingRequests) {
            console.log(`   📊 Requests restantes hoy: ${remainingRequests}`);
        }

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`HTTP ${response.status}: ${errorText}`);
        }

        const data = await response.json();
        console.log(`✅ [THE ODDS API] ${data.length || 0} eventos obtenidos para ${sport}`);

        // Registrar llamada exitosa
        usageData.count += 1;
        fs.writeFileSync(counterFile, JSON.stringify(usageData), 'utf-8');

        return data;
    } catch (error) {
        console.error("❌ Error obteniendo odds:", error);

        await db.insert(circuitBreakerLogs).values({
            timestamp: new Date(),
            json_raw: JSON.stringify({
                event: "HTTP_FETCH_ERROR",
                sport,
                bookmakers,
                error_message: (error as Error).message
            })
        });

        return null;
    }
}

/**
 * Obtiene cuotas con fallback automático si Pinnacle no está disponible
 */
export async function fetchOddsWithFallback(sport: string = 'basketball_nba') {
    // Intentar primero con Pinnacle
    let data = await fetchTheOddsApiData(sport, {
        bookmakers: [ORACLE_CONFIG.primaryBookmaker]
    });

    // Si Pinnacle no tiene datos, intentar con fallbacks
    if (!data || data.length === 0) {
        console.log(`⚠️ Pinnacle sin datos para ${sport}, probando fallbacks...`);
        
        for (const fallback of ORACLE_CONFIG.fallbackBookmakers) {
            data = await fetchTheOddsApiData(sport, {
                bookmakers: [fallback]
            });
            
            if (data && data.length > 0) {
                console.log(`✅ Usando ${fallback} como oráculo de respaldo`);
                break;
            }
        }
    }

    return data;
}

// --- 4. HELPERS ---

/**
 * Extrae las mejores odds de un evento para el bookmaker especificado
 */
export function extractBestOdds(event: any, preferredBookmaker: string = ORACLE_CONFIG.primaryBookmaker) {
    const bookmakers = event.bookmakers || [];
    
    // Buscar el bookmaker preferido
    let bookmaker = bookmakers.find((b: any) => b.key === preferredBookmaker);
    
    // Si no está, usar el primero disponible
    if (!bookmaker && bookmakers.length > 0) {
        bookmaker = bookmakers[0];
        console.log(`   ⚠️ ${preferredBookmaker} no disponible, usando ${bookmaker.key}`);
    }
    
    if (!bookmaker) return null;
    
    const h2hMarket = bookmaker.markets?.find((m: any) => m.key === 'h2h');
    if (!h2hMarket) return null;
    
    return {
        bookmaker: bookmaker.key,
        bookmakerTitle: bookmaker.title,
        lastUpdate: bookmaker.last_update,
        outcomes: h2hMarket.outcomes,
        market: h2hMarket
    };
}

// Mantener compatibilidad con código existente que usa el nombre antiguo
export const fetchSportsGameOddsData = fetchOddsWithFallback;
