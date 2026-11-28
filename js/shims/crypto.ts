/** `node:crypto` subset used by tetrio-tui's api.ts: webcrypto AES-CBC encrypt + getRandomValues. */
declare const N3DS: any;

function bytes(v: ArrayBuffer | ArrayBufferView): Uint8Array {
  return v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
}

export const webcrypto = {
  getRandomValues<T extends ArrayBufferView>(arr: T): T {
    const r = new Uint8Array(N3DS.random(arr.byteLength));
    bytes(arr).set(r);
    return arr;
  },
  subtle: {
    async importKey(_fmt: string, key: ArrayBuffer | ArrayBufferView): Promise<{ raw: Uint8Array }> {
      return { raw: bytes(key).slice() };
    },
    async encrypt(alg: { name: string; iv: ArrayBuffer | ArrayBufferView }, key: { raw: Uint8Array }, data: ArrayBuffer | ArrayBufferView): Promise<ArrayBuffer> {
      if (!/aes-cbc/i.test(alg.name)) throw new Error(`unsupported cipher ${alg.name}`);
      return N3DS.aesCbcEncrypt(key.raw, bytes(alg.iv).slice(), bytes(data).slice());
    },
  },
};
export default { webcrypto };
