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
                const markets = event.markets || [];

                for (const market of markets) {
                    // Polymarket a veces devuelve outcomes y clobTokenIds como strings stringificados de JSON
                    let parsedOutcomes = market.outcomes;
                    if (typeof market.outcomes === 'string') {
                        try { parsedOutcomes = JSON.parse(market.outcomes); } catch (e) { }
                    }

                    let parsedTokens = market.clobTokenIds;
                    if (typeof market.clobTokenIds === 'string') {
                        try { parsedTokens = JSON.parse(market.clobTokenIds); } catch (e) { }
                    }

                    const isBinary = Array.isArray(parsedOutcomes) && parsedOutcomes.length === 2;

                    if (!isBinary || !market.active || market.closed) continue;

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
                        sport: slug, // slug crudo: 'nba', 'soccer', 'hockey', 'mma'
                        question: market.question,
                        active: market.active,
                        closed: market.closed,
                        condition_id: market.conditionId,
                        token_id_yes: tokenIdYes,
                        token_id_no: tokenIdNo,
                        json_raw: JSON.stringify(market)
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
