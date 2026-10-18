import { fetchClientMetadata } from './oauth.service';

const URL_ = 'https://claude.ai/oauth/claude-client-metadata';
const respond = (body: unknown, ok = true) =>
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok,
    status: ok ? 200 : 404,
    text: () => Promise.resolve(JSON.stringify(body)),
  } as Response);

describe('fetchClientMetadata (CIMD)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('accepts a document whose client_id is its own URL', async () => {
    const spy = respond({
      client_id: URL_,
      client_name: 'Claude',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    await expect(fetchClientMetadata(URL_)).resolves.toEqual({
      name: 'Claude',
      redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
    });
    expect(spy.mock.calls[0][1]).toMatchObject({ redirect: 'error' });
  });

  it('rejects mismatched ids, bad redirects and confidential clients', async () => {
    respond({
      client_id: 'https://evil.com/x',
      redirect_uris: ['https://claude.ai/cb'],
    });
    await expect(fetchClientMetadata(URL_)).rejects.toThrow("doesn't match");
    respond({ client_id: URL_, redirect_uris: ['http://evil.com/cb'] });
    await expect(fetchClientMetadata(URL_)).rejects.toThrow("doesn't match");
    respond({
      client_id: URL_,
      redirect_uris: ['https://claude.ai/cb'],
      token_endpoint_auth_method: 'client_secret_basic',
    });
    await expect(fetchClientMetadata(URL_)).rejects.toThrow('unsupported');
    respond({}, false);
    await expect(fetchClientMetadata(URL_)).rejects.toThrow("Couldn't read");
  });

  it("won't fetch from local or private-looking hosts", async () => {
    const spy = respond({});
    for (const bad of [
      'http://claude.ai/oauth/x',
      'https://localhost/x',
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://metadata.internal/x',
      'https://claude.ai/',
    ])
      await expect(fetchClientMetadata(bad)).rejects.toThrow('not allowed');
    expect(spy).not.toHaveBeenCalled();
  });
});
