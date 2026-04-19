/**
 * Script interactivo para enviar UNA orden real a Polymarket
 * Ejecutar con: npx tsx src/execute-real-order.ts
 */
import { initClobClient, executeMarketOrder } from './api/clob';
import { Side } from '@polymarket/clob-client';
import dotenv from 'dotenv';
dotenv.config();

// Parámetros de prueba
// Estos deben ser de un mercado Activo. Como ejemplo forzaremos la compra del token del evento actual X
// (Reemplaza este Token ID por uno real y vivo desde la UI de Gamma API de Polymarket)
const TEST_TOKEN_ID = "0x892a08ab8ba236612df232b7bb81432f81498df3111f1545db471b0596ff1499";
const TEST_MARKET_ID = "0xc43fa1321458e3805abdc986d49ca810167a5b3a32dc86c23ce0f968bd0a54ff";

async function runRealTest() {
    console.log("=== PREPARANDO TEST DE EJECUCIÓN REAL (MAINNET) ===");

    // Validar estado de .env
    if (process.env.DRY_RUN !== 'false') {
        process.env.DRY_RUN = 'false';
        console.warn("⚠️  Aviso: Forzando DRY_RUN=false internamente para el test.");
    }
    if (process.env.ENABLE_TRADING !== 'true') {
        process.env.ENABLE_TRADING = 'true';
        console.warn("⚠️  Aviso: Forzando ENABLE_TRADING=true internamente para el test.");
    }

    try {
        const clobClient = await initClobClient();
        console.log(`✅ ClobClient inicializado con Wallet: ${await clobClient.signer?.getAddress() || 'Read-Only'}`);

        // Verificamos si hay fondos (USDC y MATIC) antes de postear
        // ... (Para no extender el script, simplemente tiramos la orden)

        const requestedSize = 2; // Apostamos sólo 2 Shares
        const bankroll = 100;    // Falso bankroll $100
        const price = 0.50;      // Comprando a $0.50c
        const evPercentage = 0.05; // EV falso del 5%

        await executeMarketOrder(
            clobClient,
            TEST_TOKEN_ID,
            Side.BUY,
            requestedSize,
            price,
            TEST_MARKET_ID,
            evPercentage,
            bankroll,
            "TEST_LOCAL",
            "TEST_VISITANTE",
            0.05, // Fake Kelly
            -1,   // signalId placeholder (test script)
            1     // ID_MODELO_ACTIVO
        );

        console.log("=== FIN DEL SCRIPT ===");
        process.exit(0);

    } catch (error) {
        console.error("❌ Fallo crítico en el setup L2 de la orden:", error);
        process.exit(1);
    }
}

runRealTest();
