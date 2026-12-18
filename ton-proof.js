import { randomBytes } from 'node:crypto';
import { sha256 } from '@ton/crypto';
import {
  Address,
  Cell,
  contractAddress,
  domainSignVerify,
  loadStateInit,
  TonClient,
  WalletContractV4
} from '@ton/ton';
import { HttpError } from './telegram-auth.js';

const TON_PROOF_PREFIX = Buffer.from('ton-proof-item-v2/', 'utf8');
const TON_CONNECT_PREFIX = Buffer.from('ton-connect', 'utf8');
const PROOF_WINDOW_SECONDS = 10 * 60;
const WALLET_TG_TRAMPOLINE_HASH = '9149ae51c1e4689710cebf7830297b16acfbadb363a920a537893e7ffeeca768';
let tonClient;

function getTonClient() {
  if (!tonClient) {
    const endpoint = process.env.TONCENTER_ENDPOINT || 'https://toncenter.com/api/v2/jsonRPC';
    tonClient = new TonClient({ endpoint, apiKey: process.env.TONCENTER_API_KEY || undefined, timeout: 10_000 });
  }
  return tonClient;
}

async function extractTrustedPublicKey(address, stateInit, suppliedPublicKey) {
  if (!stateInit.code || !stateInit.data) throw new Error('Wallet StateInit code/data missing');
  const codeHash = stateInit.code.hash().toString('hex');
  let publicKey;

  if (codeHash === WALLET_TG_TRAMPOLINE_HASH) {
    // Telegram Wallet uses WalletTg: its live signing key comes from the active
    // on-chain get_public_key() method, not from the original StateInit anchor.
    const client = getTonClient();
    const live = await client.getContractState(address);
    if (live.state !== 'active' || !live.code) throw new Error('Telegram Wallet account is not active');
    const activeCode = Cell.fromBoc(live.code)[0];
    if (!activeCode || activeCode.hash().toString('hex') !== WALLET_TG_TRAMPOLINE_HASH) {
      throw new Error('Connected account is not an active Telegram Wallet');
    }
    const result = await client.runMethod(address, 'get_public_key', []);
    const keyValue = result.stack.readBigNumber();
    const keyHex = keyValue.toString(16).replace(/^-/,'');
    if (keyValue < 0n || keyHex.length > 64) throw new Error('Telegram Wallet returned an invalid public key');
    publicKey = Buffer.from(keyHex.padStart(64, '0'), 'hex');
    if (publicKey.length !== 32) throw new Error('Invalid Telegram Wallet public key');
  } else {
    // Fixed-key Wallet V4 R2: seqno, wallet_id, public_key in its data cell.
    const expectedCode = WalletContractV4.create({ workchain: address.workChain, publicKey: Buffer.alloc(32) }).init.code;
    if (!expectedCode || codeHash !== expectedCode.hash().toString('hex')) {
      throw new Error('Unsupported wallet contract. Use Telegram Wallet or a TON Wallet V4 R2-compatible wallet.');
    }
    const data = stateInit.data.beginParse();
    data.loadUint(32); // seqno
    data.loadUint(32); // wallet_id
    publicKey = data.loadBuffer(32);
  }

  if (publicKey.length !== 32) throw new Error('Invalid wallet public key');
  if (suppliedPublicKey && (!/^[a-f0-9]{64}$/i.test(suppliedPublicKey) || !publicKey.equals(Buffer.from(suppliedPublicKey, 'hex')))) {
    throw new Error('Wallet public key mismatch');
  }
  return publicKey;
}

export function newTonProofPayload() {
  return randomBytes(32).toString('hex');
}

/**
 * Verifies TON Connect ton_proof for the standard Wallet V4 contract.
 * Unknown wallet code hashes are rejected (fail closed). This intentionally avoids
 * granting a wallet-task reward based only on a client-supplied address.
 */
export async function verifyTonProof(input, expectedDomain, expectedNetwork = '-239') {
  try {
    const { address, network, public_key: suppliedPublicKey, proof } = input || {};
    if (!address || network !== expectedNetwork || !proof?.state_init || !proof?.signature || !proof?.payload) {
      throw new Error('Proof payload incomplete or network not accepted');
    }
    const parsedAddress = Address.parse(address);
    const stateInit = loadStateInit(Cell.fromBase64(proof.state_init).beginParse());
    const derivedAddress = contractAddress(parsedAddress.workChain, stateInit);
    if (!derivedAddress.equals(parsedAddress)) throw new Error('StateInit does not derive the connected address');

    const publicKey = await extractTrustedPublicKey(parsedAddress, stateInit, suppliedPublicKey);

    const domainValue = proof.domain?.value;
    const domainBytes = Buffer.from(String(domainValue || ''), 'utf8');
    if (domainValue !== expectedDomain || proof.domain?.lengthBytes !== domainBytes.length) {
      throw new Error('TON proof domain mismatch');
    }
    const timestamp = Number(proof.timestamp);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > PROOF_WINDOW_SECONDS) {
      throw new Error('TON proof expired');
    }
    if (typeof proof.payload !== 'string' || proof.payload.length > 128) throw new Error('Invalid TON proof payload');

    const workchain = Buffer.alloc(4); workchain.writeInt32BE(parsedAddress.workChain, 0);
    const domainLength = Buffer.alloc(4); domainLength.writeUInt32LE(domainBytes.length, 0);
    const timeBytes = Buffer.alloc(8); timeBytes.writeBigUInt64LE(BigInt(timestamp), 0);
    const message = Buffer.concat([
      TON_PROOF_PREFIX,
      workchain,
      parsedAddress.hash,
      domainLength,
      domainBytes,
      timeBytes,
      Buffer.from(proof.payload, 'utf8')
    ]);
    const messageHash = Buffer.from(await sha256(message));
    const fullMessage = Buffer.concat([Buffer.from([0xff, 0xff]), TON_CONNECT_PREFIX, messageHash]);
    const digest = Buffer.from(await sha256(fullMessage));
    const signature = Buffer.from(proof.signature, 'base64');
    if (signature.length !== 64) throw new Error('Invalid TON signature size');

    const valid = await domainSignVerify({
      data: digest,
      signature,
      publicKey,
      domain: { type: 'empty' } // TON mainnet (-239)
    });
    if (!valid) throw new Error('TON proof signature invalid');

    return { rawAddress: parsedAddress.toRawString(), friendlyAddress: parsedAddress.toString({ bounceable: true, urlSafe: true }), network };
  } catch (error) {
    throw new HttpError(400, error.message || 'TON cüzdan sahipliği doğrulanamadı.', 'TON_PROOF_INVALID');
  }
}

export function validateTonProofBody(body) {
  const proof = body?.proof;
  if (!body?.address || !body?.network || !proof || !proof.domain || !proof.signature || !proof.payload || !proof.state_init) {
    throw new HttpError(400, 'Cüzdanın ton_proof doğrulama verisi eksik.', 'TON_PROOF_MISSING');
  }
  return body;
}
