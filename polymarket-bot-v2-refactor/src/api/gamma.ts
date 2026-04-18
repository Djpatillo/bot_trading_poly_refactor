import fetch from 'node-fetch';
import { SPORTS_CONFIG } from '../config/filters';

const GAMMA_API_BASE_URL = 'https://gamma-api.polymarket.com';

export interface ParsedMarket {
    id: string; // condition_id o market identifier principal
    sport: string; // slug del tag de Polymarket (ej: 'nba', 'soccer')
    question: string;
    active: boolean;
    closed: boolean;
    condition_id: string;
    token_id_yes: string;
    token_id_no: string;
    json_raw: string; // Volcado completo del mercado devuelto por Gamma
}

export async function fetchActiveSportsMarkets(): Promise<ParsedMarket[]> {
    try {
        const parsedMarkets: ParsedMarket[] = [];

        // Obtener slugs únicos de los deportes activos en SPORTS_CONFIG
        const sportSlugs = [...new Set(
            SPORTS_CONFIG.filter(s => s.enabled).map(s => s.gammaSlug)
        )];

        for (const slug of sportSlugs) {
            const url = new URL(`${GAMMA_API_BASE_URL}/events`);
            url.searchParams.append('active', 'true');
            url.searchParams.append('closed', 'false');
            url.searchParams.append('limit', '1000');
            url.searchParams.append('tag_slug', slug);

            const response = await fetch(url.toString());
            if (!response.ok) {
                console.error(`Error fetching ${slug}: ${response.statusText}`);
                continue;
            }

            const events: any[] = await response.json();

            for (const event of events) {
                // Solo procesar eventos de partidos directos (con 'vs.' en el título)
                // Filtra futuros de temporada, mercados de campeón de liga, etc.
                const eventTitle: string = event.title || '';
                const eventTitleLower = eventTitle.toLowerCase();
                if (!eventTitleLower.includes(' vs.') && !eventTitleLower.includes(' vs ')) continue;

                // Filtrar eventos de mercados adicionales (Halftime, Exact Score, etc.)
                // Solo nos interesan los eventos de resultado principal del partido
                if (/\s+-\s+(Halftime Result|Exact Score|More Markets|Player Props|Total Corners)/i.test(eventTitle)) continue;

                const markets = event.markets || [];

                for (const market of markets) {
                    if (!market.active || market.closed) continue;

                    // Parsear outcomes primero para determinar el tipo de mercado
                    // (binario Yes/No vs. nombres de equipo) y aplicar el filtro adecuado
                    let parsedOutcomes = market.outcomes;
                    if (typeof market.outcomes === 'string') {
                        try { parsedOutcomes = JSON.parse(market.outcomes); } catch (e) { }
                    }

                    let parsedTokens = market.clobTokenIds;
                    if (typeof market.clobTokenIds === 'string') {
                        try { parsedTokens = JSON.parse(market.clobTokenIds); } catch (e) { }
                    }

                    const isBinary = Array.isArray(parsedOutcomes) && parsedOutcomes.length === 2;
                    if (!isBinary) continue;

                    const outcomesLower = (parsedOutcomes as string[]).map((o: string) => o.toLowerCase());
                    const isBinaryYesNo = outcomesLower.includes('yes') && outcomesLower.includes('no');
                    const question: string = market.question || '';

                    if (isBinaryYesNo) {
                        // Fútbol (Yes/No): victoria directa o empate
                        const isWinMarket  = /^Will .+ win(\s+on\s+.+)?\?$/i.test(question);
                        const isDrawMarket = /\bdraw\b/i.test(question);
                        if (!isWinMarket && !isDrawMarket) continue;
                    } else {
                        // NBA y otros con outcomes de nombre de equipo: excluir
                        // mitad de partido, spreads y over/under; mantener moneyline principal
                        if (/\b(1H|2H|Halftime|Half[\s-]?Time|Spread|O\/U|Total|Over\/Under|Quarter|First\s+Half|Second\s+Half)\b/i.test(question)) continue;
                    }

                    let tokenIdYes = '';
                    let tokenIdNo = '';

                    if (Array.isArray(parsedTokens)) {
                        const yesIndex = parsedOutcomes.indexOf('Yes');
                        const noIndex = parsedOutcomes.indexOf('No');

                        if (yesIndex !== -1 && noIndex !== -1) {
                            tokenIdYes = parsedTokens[yesIndex] || '';
                            tokenIdNo = parsedTokens[noIndex] || '';
                        } else {
                            tokenIdYes = parsedTokens[0] || '';
                            tokenIdNo = parsedTokens[1] || '';
                        }
                    }

                    if (!tokenIdYes || !tokenIdNo || !market.conditionId) continue;

                    parsedMarkets.push({
                        id: market.conditionId,
                        sport: slug, // slug crudo: 'nba', 'premier-league', 'ucl', 'la-liga', 'mma'
                        question: market.question,
                        active: market.active,
                        closed: market.closed,
                        condition_id: market.conditionId,
                        token_id_yes: tokenIdYes,
                        token_id_no: tokenIdNo,
                        // event_title contiene ambos equipos ("Arsenal FC vs. AFC Bournemouth")
                        // necesario porque la pregunta del mercado solo menciona un equipo
                        json_raw: JSON.stringify({ ...market, event_title: event.title || '' })
                    });
                }
            }
        }

        return parsedMarkets;
    } catch (error) {
        console.error('Error fetching from Gamma API:', error);
        return [];
    }
}
