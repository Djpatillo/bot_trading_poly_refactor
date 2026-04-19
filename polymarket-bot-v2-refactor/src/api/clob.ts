import { ClobClient, Side, OrderType } from '@polymarket/clob-client';
import { Wallet, providers } from 'ethers';
import dotenv from 'dotenv';
import { db } from '../db';
import { orderbookSnapshots, trades, bankrollHistory } from '../db/schema';
import readline from 'readline';

dotenv.config();

const DRY_RUN = process.env.DRY_RUN !== 'false'; // default true
const ENABLE_TRADING = process.env.ENABLE_TRADING === 'true'; // default false
const MAX_BANKROLL_PERCENT = parseFloat(process.env.MAX_BANKROLL_PERCENT || '2');
const REQUIRE_MANUAL_CONFIRMATION = process.env.REQUIRE_MANUAL_CONFIRMATION !== 'false'; // default true

// Configuración RPC (Polygon Mainnet por defecto) y variables del relayer (vacío por ahora)
const RPC_URL = process.env.RPC_URL || 'https://polygon-bor-rpc.publicnode.com';
const PRIVATE_KEY = process.env.PRIVATE_KEY || '';
const CHAIN_ID = parseInt(process.env.CHAIN_ID || '137', 10);

if (!PRIVATE_KEY) {
    console.warn('⚠️ No PRIVATE_KEY provided in .env - ClobClient will operate in read-only mode if unsupported without signer.');
}

/**
 * Inicializa y autentica el CLOB Client.
 */
export async function initClobClient(): Promise<ClobClient> {
    // Usamos StaticJsonRpcProvider para congelar los escaneos de ethers y evadir timeouts en endpoints públicos.
    const provider = new providers.StaticJsonRpcProvider(RPC_URL, { name: 'matic', chainId: CHAIN_ID });

    // Wallet normal (Fallback a wallet aleatoria si la clave no es válida)
    let wallet;
    try {
        if (!PRIVATE_KEY) throw new Error("No key");
        wallet = new Wallet(PRIVATE_KEY, provider);

        const tempClient = new ClobClient(
            'https://clob.polymarket.com',
            CHAIN_ID,
            wallet
        );

        console.log("Derivando API Credentials L1 -> L2 para Polymarket...");
        // Crucial: Passing Nonce 0 allows EOA wallets to sign properly without 400 errors
        const apiCreds = await tempClient.createOrDeriveApiKey(0);

        const clobClient = new ClobClient(
            'https://clob.polymarket.com',
            CHAIN_ID,
            wallet,
            apiCreds,
            0, // Signature type 0 = EOA
            wallet.address
        );
        return clobClient;

    } catch (e) {
        if (PRIVATE_KEY) console.warn('⚠️ La PRIVATE_KEY en .env tiene un formato inválido. Usando read-only mode.');
        wallet = Wallet.createRandom().connect(provider);
        return new ClobClient(
            'https://clob.polymarket.com',
            CHAIN_ID,
            wallet
        );
    }
}

/**
 * Obtiene el orderbook para un token específico en Polymarket y guarda el log en SQLite
 * @param clobClient Instancia autenticada del ClobClient
 * @param tokenId Identificador L2 del token
 * @param marketId El Condition ID o Market ID del mercdo asociado (para relacionalidad DB)
 * @returns El objeto orderbook
 */
export async function getAndLogOrderbook(clobClient: ClobClient, tokenId: string, marketId: string) {
    try {
        const orderbook = await clobClient.getOrderBook(tokenId);

        if (orderbook.asks.length === 0) {
            console.warn(`   ⏳ [Orderbook Vacío] Sin liquidez de venta (Asks) para token ${tokenId}. Registrando descarte.`);
            await db.insert(orderbookSnapshots).values({
                market_id: marketId,
                timestamp: new Date(),
                json_raw: JSON.stringify({ error: "NO_ASK_LIQUIDITY", tokenId, bids: orderbook.bids, asks: orderbook.asks })
            });
            return null;
        }

        // Garantizar que cogemos el MEJOR bid (más alto) y el MEJOR ask (más bajo) escaneando el array completo
        const bestBid = orderbook.bids.length > 0 ? Math.max(...orderbook.bids.map(b => parseFloat(b.price))) : 0;
        const bestAsk = Math.min(...orderbook.asks.map(a => parseFloat(a.price)));
        const midpoint = bestAsk; // USAMOS BEST ASK COMO PRECIO DE EJECUCIÓN REAL (NO MÁS 0.500 SIMULADO)

        // Guardar Snapshot crudo en la base de datos Data Lake
        await db.insert(orderbookSnapshots).values({
            market_id: marketId,
            timestamp: new Date(),
            json_raw: JSON.stringify({
                tokenId,
                midpoint,
                bestBid,
                bestAsk,
                bids: orderbook.bids,
                asks: orderbook.asks
            })
        });

        return {
            orderbook,
            bestBid,
            bestAsk,
            midpoint
        };
    } catch (error) {
        console.error(`Error fetching orderbook for token ${tokenId}:`, error);
        throw error;
    }
}

/**
 * Helper para preguntar por consola interactiva.
 */
async function askQuestion(query: string): Promise<string> {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });
    return new Promise(resolve => rl.question(query, ans => {
        rl.close();
        resolve(ans);
    }));
}

/**
 * Plantilla de ejecución de órdenes (Fase Actual: Ejecutiva con Seguros de Vida)
 */
export async function executeMarketOrder(
    clobClient: any,
    tokenId: string,
    side: Side,
    size: number,
    price: number,
    marketId: string,
    evPercentage: number,
    maxBankroll: number,
    teamName: string,
    kellyFraction: number,
    signalId: number,
    idModelo: number = 1,
    trigger: string = 'MANUAL'
) {
    // 1. Kill Switch Master Control
    if (!ENABLE_TRADING && !DRY_RUN) {
        console.log(`\n[🚫 KILL SWITCH ACTIVO] ENABLE_TRADING es false y DRY_RUN es false. Operación bloqueada totalmente.`);
        return;
    }

    // 2. Límites de Tamaño / Gestión de Riesgo (Risk Management)
    // El parámetro 'size' ahora representa la cantidad estricta de TOKENS (Truncada a 2 decimales).
    // maxBankroll está en Dólares. Calculamos el límite estricto de seguridad en Tokens:
    const maxSafeDollars = maxBankroll * (MAX_BANKROLL_PERCENT / 100);
    const maxSafeTokens = Math.floor((maxSafeDollars / price) * 100) / 100;

    let finalSize = size;
    let sizeCapped = false;

    // Solo capeamos compras. Las ventas liquidan exactamente lo solicitado.
    if (side === Side.BUY && size > maxSafeTokens) {
        finalSize = maxSafeTokens;
        sizeCapped = true;
    }

    // Calculamos la inversión monetaria real en Dólares ($)
    const investmentDollars = finalSize * price;

    // Cálculo del Inventario L2 (Positivo al comprar, Negativo al vender). Ya son Tokens enteros.
    let tokensAcquired = 0;
    if (side === Side.BUY) {
        tokensAcquired = finalSize;
    } else if (side === Side.SELL) {
        tokensAcquired = -finalSize;
        // Nota: En Polymarket, cuando vendes 'finalSize' tokens, te deshaces de exacta cantidad de tokens. 
    }

    // 3. Logging Obligatorio del Estado de la Orden
    console.log(`\n======================================================`);
    console.log(`¡ORDEN REAL A PUNTO DE EJECUTARSE!`);
    console.log(`   EV: ${(evPercentage * 100).toFixed(2)}%`);
    console.log(`   Side: ${side}`);
    console.log(`   Tokens Solicitados: ${size.toFixed(2)}`);
    console.log(`   Tokens Finales: ${finalSize.toFixed(2)} ${sizeCapped ? '(REDUCIDO POR BANKROLL CAP)' : ''}`);
    console.log(`   Inversión USD ($): $${investmentDollars.toFixed(2)}`);
    console.log(`   Price/Token: $${price.toFixed(3)}`);
    console.log(`   Token ID: ${tokenId}`);
    console.log(`   Mode: ${DRY_RUN ? 'SIMULACIÓN (Dry-Run)' : 'REAL (Mainnet)'}`);
    console.log(`======================================================\n`);

    // 4. Confirmación Manual Obligatoria
    if (!DRY_RUN && REQUIRE_MANUAL_CONFIRMATION) {
        const answer = await askQuestion(`¿Ejecutar orden REAL de $${finalSize.toFixed(2)} en Polygon Mainnet? (y/n): `);
        if (answer.toLowerCase() !== 'y') {
            console.log(`[Abortado] Orden cancelada manualmente por el operador.`);
            return;
        }
    }

    // 5. Ejecución Bifurcada (Simulación vs Real)
    try {
        if (DRY_RUN) {
            console.log(`[SIMULACIÓN] Guardando orden simulada en DB...`);
            const [trade] = await db.insert(trades).values({
                id_signal: signalId,
                market_id: marketId,
                timestamp_entrada: new Date(),
                tipo_operacion: side,
                team_name: teamName,
                tokens_adquiridos: tokensAcquired,
                kelly_aplicado: kellyFraction,
                ev_percentage: evPercentage,
                cantidad_simulada: investmentDollars,
                cuota_ejecutada: price,
                estado_posicion: 'open',
                ejecutado_real: false,
                trigger,
                json_raw: JSON.stringify({ note: 'simulated_trade', tokenId, side, requestedTokens: size, executedTokens: finalSize, investmentDollars, price, evPercentage, tokensAcquired })
            }).returning({ id: trades.id });

            // Registrar movimiento de bankroll
            await db.insert(bankrollHistory).values({
                id_modelo: idModelo,
                id_trade: trade.id,
                bankroll_antes: maxBankroll,
                bankroll_despues: maxBankroll - (side === Side.BUY ? investmentDollars : -investmentDollars),
                cambio: side === Side.BUY ? -investmentDollars : investmentDollars,
                tipo_cambio: side === Side.BUY ? 'trade_open' : 'trade_close',
                timestamp: new Date(),
            });

            console.log(`[OK] Orden simulada #${trade.id} registrada en trades`);
        } else {
            console.log(`[🔥 ENVIANDO ORDEN A MAINNET] Ejecutando orden en Polymarket...`);

            // Construir la orden usando el estándar L2
            const market = await clobClient.getMarket(marketId);
            const tickSize = String(market.minimum_tick_size);
            const negRisk = market.neg_risk;

            console.log(`[FIRMA L2] Enviando a Orderbook usando createAndPostOrder...`);
            const result = await clobClient.createAndPostOrder(
                {
                    tokenID: tokenId,
                    price: price,
                    side: side,
                    size: finalSize,
                    orderType: OrderType.GTC,
                },
                {
                    tickSize,
                    negRisk,
                }
            );
            console.log(`[RESPUESTA CLOB L2]:`, result);

            const [trade] = await db.insert(trades).values({
                id_signal: signalId,
                market_id: marketId,
                timestamp_entrada: new Date(),
                tipo_operacion: side,
                team_name: teamName,
                tokens_adquiridos: tokensAcquired,
                kelly_aplicado: kellyFraction,
                ev_percentage: evPercentage,
                cantidad_simulada: investmentDollars,
                cuota_ejecutada: price,
                estado_posicion: 'open',
                ejecutado_real: true,
                trigger,
                json_raw: JSON.stringify({
                    note: 'real_trade_executed',
                    tokenId, side,
                    executedTokens: finalSize,
                    investmentDollars, price, tokensAcquired,
                    clob_response: result
                })
            }).returning({ id: trades.id });

            await db.insert(bankrollHistory).values({
                id_modelo: idModelo,
                id_trade: trade.id,
                bankroll_antes: maxBankroll,
                bankroll_despues: maxBankroll - (side === Side.BUY ? investmentDollars : -investmentDollars),
                cambio: side === Side.BUY ? -investmentDollars : investmentDollars,
                tipo_cambio: side === Side.BUY ? 'trade_open' : 'trade_close',
                timestamp: new Date(),
            });

            console.log(`[ÉXITO] Trade real #${trade.id} guardado en DB.`);
        }
    } catch (e) {
        console.error(`[ERROR] Fallo ejecutando order:`, e);
    }
}
