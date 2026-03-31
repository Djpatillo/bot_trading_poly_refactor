/**
 * Script independiente para aprobar el gasto de collateral (USDC.e) 
 * por el contrato del Exchange CLOB de Polymarket en Polygon Mainnet.
 * 
 * Ejecutar con: npx tsx src/approve.ts
 */

import { initClobClient } from './api/clob';
import { AssetType } from '@polymarket/clob-client';
import { Contract, constants, utils } from 'ethers';
import dotenv from 'dotenv';
dotenv.config();

async function runApproval() {
    console.log("=== INICIANDO DESBLOQUEO DE ALLOWANCE USDC.e PARA POLYMARKET CLOB ===");

    // Validar entorno (Debe tener credenciales)
    if (!process.env.PRIVATE_KEY) {
        console.error("❌ ERROR: Falta PRIVATE_KEY en .env. El SDK no puede firmar transacciones on-chain.");
        process.exit(1);
    }

    try {
        console.log("1️⃣ Inicializando y Autenticando ClobClient...");
        const clobClient = await initClobClient();
        console.log(`✅ ClobClient inicializado con Wallet: ${await clobClient.signer?.getAddress()}`);

        console.log("\n2️⃣ Solicitando firma para Allowance ilimitado (USDC.e)...");
        console.log("⏳ A la espera de confirmación de la red (Esto consume POL/MATIC)...");

        // En la versión reciente del SDK polymarket (L2-Auth) el EOA debe hacer un Approve manual ERC20.
        // Sacamos los Exchanges que Polymarket te pide:
        const status = await clobClient.getBalanceAllowance({ asset_type: AssetType.COLLATERAL });
        const exchangeAddresses = Object.keys((status as any).allowances);

        if (exchangeAddresses.length === 0) {
            console.log("No detecté Exchanges a los que aprobarles el saldo. Cerrando...");
            process.exit(0);
        }

        const USDC_E_ADDRESS = "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174";
        const erc20Abi = ["function approve(address spender, uint256 amount) public returns (bool)"];
        const usdcContract = new Contract(USDC_E_ADDRESS, erc20Abi, clobClient.signer);

        const provider = clobClient.signer?.provider;
        if (!provider) throw new Error("No provider attached to signer");

        for (const dex of exchangeAddresses) {
            console.log(`\nFirma On-Chain para Exchange: ${dex}...`);

            // Calculamos el gas dinámico (Polygon está teniendo picos severos de >70 Gwei)
            const feeData = await provider.getFeeData();
            const safeMaxFee = feeData.maxFeePerGas ? feeData.maxFeePerGas.mul(150).div(100) : utils.parseUnits('100', 'gwei');
            // Polygon exige MÍNIMO 25 Gwei de Tip, pero ethers v5 reporta erróneamente 1.5. Forzamos 35.
            const safePriority = utils.parseUnits('35', 'gwei');

            const tx = await usdcContract.approve(dex, constants.MaxUint256, {
                maxFeePerGas: safeMaxFee,
                maxPriorityFeePerGas: safePriority
            });
            console.log(`   -> 📝 TX Hash: ${tx.hash}`);
            await tx.wait(); // Esperamos bloque
            console.log(`   -> ✅ Confirmado.`);
        }

        console.log(`\n🎉 ¡ÉXITO! Allowance ilimitado otorgado a los contratos del CLOB L2.`);

        console.log("\n✅ Tu bot (EOA) ya tiene permisos on-chain para gastar USDC.e en el CLOB.");
        console.log("=== FIN DEL SCRIPT ===");
        process.exit(0);

    } catch (error) {
        console.error("❌ Fallo crítico al intentar aprobar el allowance L2:", error);

        // Hint for common error: "insufficient funds for gas"
        if (error instanceof Error && error.message.includes('gas')) {
            console.error("💡 PISTA: Pareces no tener suficiente POL/MATIC en tu wallet EOA para pagar las fees de Polygon.");
        }

        process.exit(1);
    }
}

runApproval();
