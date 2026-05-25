import request from 'supertest';
import app from '../src/index';

describe('Integration Tests', () => {

  describe('Protected Resource Metadata Endpoint', () => {
    it('should serve metadata at /.well-known/oauth-protected-resource', async () => {
      const response = await request(app)
        .get('/.well-known/oauth-protected-resource')
        .expect(200);

      expect(response.body).toMatchObject({
        resource: expect.stringMatching(/^https?:\/\//),
        authorization_servers: expect.arrayContaining([expect.stringMatching(/^https?:\/\//)]),
        bearer_methods_supported: expect.arrayContaining(['header']),
        scopes_supported: expect.arrayContaining(['mcp:read', 'mcp:write', 'mcp:tools'])
      });
    });
  });

  describe('MCP Endpoint Authentication', () => {
    it('should return 401 with WWW-Authenticate header when no token provided', async () => {
      const response = await request(app)
        .post('/mcp')
        .send({
          jsonrpc: '2.0',
          method: 'initialize',
          id: 1,
          params: {}
        })
        .expect(401);

      expect(response.headers['www-authenticate']).toBeDefined();
      expect(response.headers['www-authenticate']).toContain('Bearer');
      expect(response.headers['www-authenticate']).toContain('resource_metadata');
    });

    it('should return 401 when invalid token is provided', async () => {
      const response = await request(app)
        .post('/mcp')
        .set('Authorization', 'Bearer invalid-token')
        .send({
          jsonrpc: '2.0',
          method: 'initialize',
          id: 1,
          params: {}
        })
        .expect(401);

      expect(response.body).toMatchObject({
        error: 'invalid_token',
        error_description: expect.stringContaining('Token validation failed')
      });
    });
  });

  describe('CORS Configuration', () => {
    it('should include OAuth headers in CORS configuration', async () => {
      const response = await request(app)
        .options('/mcp')
        .set('Origin', 'https://example.com')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'Authorization,Content-Type');

      expect(response.headers['access-control-allow-headers']).toContain('Authorization');
      expect(response.headers['access-control-expose-headers']).toContain('WWW-Authenticate');
    });
  });
});