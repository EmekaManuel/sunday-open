import { API_ENDPOINTS } from './config.ts';

export interface RpcCallParams {
  to: `0x${string}`;
  data: `0x${string}`;
}

export class JsonRpcClient {
  private rpcUrl: string;

  constructor(rpcUrl: string = API_ENDPOINTS.BASE_RPC) {
    this.rpcUrl = rpcUrl;
  }

  public async call(method: string, params: any[]): Promise<any> {
    const res = await fetch(this.rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params,
      }),
    });

    if (!res.ok) {
      throw new Error(`RPC HTTP error: ${res.status} ${res.statusText}`);
    }

    const json = (await res.json()) as { error?: { message: string; code: number }; result?: any };
    if (json.error) {
      throw new Error(`RPC Error (${json.error.code}): ${json.error.message}`);
    }
    return json.result;
  }

  public async ethCall(callParams: RpcCallParams, blockTag: string = 'latest'): Promise<string> {
    return this.call('eth_call', [callParams, blockTag]);
  }

  public async getBlockNumber(): Promise<bigint> {
    const hex = await this.call('eth_blockNumber', []);
    return BigInt(hex);
  }

  public async getLogs(filter: {
    fromBlock?: string | number;
    toBlock?: string | number;
    address?: `0x${string}` | `0x${string}`[];
    topics?: (string | string[] | null)[];
  }): Promise<any[]> {
    return this.call('eth_getLogs', [filter]);
  }
}
