// The platform client. This is the ONLY way the screen may talk to the platform.

export class PlatformError extends Error {
  constructor(status, body) {
    super((body && body.error) || `Platform error ${status}`);
    this.name = 'PlatformError';
    this.status = status;
    this.body = body;
  }
}

/** @param {{handle: (method: string, path: string) => Promise<{status:number, body:object}>}} transport */
export function createPlatformClient(transport) {
  const log = [];
  async function call(method, path) {
    const entry = { method, path, at: Date.now(), status: null };
    log.push(entry);
    let res;
    try { res = await transport.handle(method, path); }
    catch { entry.status = 0; throw new PlatformError(0, { error: 'Network error' }); }
    entry.status = res.status;
    if (res.status >= 400) throw new PlatformError(res.status, res.body);
    return res.body;
  }
  return {
    getLatestReading: () => call('GET', '/v1/readings/latest'),
    /** Every call made through this client, oldest first. */
    calls: () => log.slice(),
  };
}
