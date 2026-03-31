/**
 * Script de diagnóstico L2.
 * Consulta al Exchange de Polymarket el Balance y Allowance real
 * que reconoce de nuestra EOA para el token USDC.e (Collateral).
 * 
 * Ejecutar con: npx tsx src/check.ts
 */

import { initClobClient } from './api/clob';
import { AssetType } from '@polymarket/clob-client';
import dotenv from 'dotenv';
dotenv.config();

async function checkL2Status() {
    console.log("=== VERIFICANDO ESTADO EN POLYMARKET L2 (POLYGON) ===");

    if (!process.env.PRIVATE_KEY) {
        console.error("❌ ERROR: Falta PRIVATE_KEY en .env.");
        process.exit(1);
    }

    try {
        console.log("1️⃣ Conectando al ClobClient...");
        const clobClient = await initClobClient();
        const address = await clobClient.signer?.getAddress();
        console.log(`✅ Conectado como: ${address}`);

        console.log("\n2️⃣ Consultando Balance y Allowance de USDC.e (Collateral)...");

        // Polymarket devuelve los valores en su mínima unidad (6 decimales para USDC.e)
        // Usamos AssetType.COLLATERAL correspondiente a USDC.e
        const status = await clobClient.getBalanceAllowance({ asset_type: AssetType.COLLATERAL });

        // Convertimos el string devuelto a número y lo formateamos a dólares legibles (10^6)
        const balanceUSD = parseFloat(status.balance) / 1e6;

        console.log(`\n📊 [RESULTADOS L2]`);
        console.log(`💰 BALANCE RECONOCIDO : $${balanceUSD.toFixed(2)} USDC.e`);
        console.log(`🔓 PERMISOS (ALLOWANCES) DE LOS CONTRATOS EXCHANGE:`);

        if ((status as any).allowances && Object.keys((status as any).allowances).length > 0) {
            for (const [address, amountStr] of Object.entries((status as any).allowances)) {
                // Cast to safety
                const a = amountStr as string;
                const limitStr = a.length > 20 ? 'INFINITO (MaxUint256)' : `$${(parseFloat(a) / 1e6).toFixed(2)} USDC.e`;
                console.log(`   - Exchange [${address}]: ${limitStr}`);
            }
        } else {
            console.log(`   - Ningún exchange autorizado.`);
        }

        console.log("\n=== FIN DEL DIAGNÓSTICO ===");
        process.exit(0);

    } catch (error) {
        console.error("❌ Fallo crítico al consultar el L2:", error);
        process.exit(1);
    }
}

checkL2Status();
