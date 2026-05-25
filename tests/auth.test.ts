// Remove unused import
import { OAuthMiddleware } from '../src/auth';

describe('OAuth Authentication Middleware', () => {
  let oauthMiddleware: OAuthMiddleware;

  beforeAll(() => {
    const authConfig = {
      tenantId: 'test-tenant-id',
      clientId: 'test-client-id',
      audience: 'api://test-outlook-mcp',
      issuer: 'https://test-issuer.com/v2.0',
      jwksUri: 'https://test-issuer.com/discovery/v2.0/keys',
      baseUrl: 'http://localhost:3000'
    };
    
    oauthMiddleware = new OAuthMiddleware(authConfig);
  });

  describe('getResourceMetadata', () => {
    it('should return correct metadata structure', () => {
      const metadata = oauthMiddleware.getResourceMetadata();
      
      expect(metadata).toEqual({
        resource: 'http://localhost:3000',
        authorization_servers: ['https://test-issuer.com/v2.0'],
        bearer_methods_supported: ['header'],
        jwks_uri: 'http://localhost:3000/.well-known/jwks.json',
        scopes_supported: ['mcp:read', 'mcp:write', 'mcp:tools'],
        token_types_supported: ['Bearer'],
        resource_documentation: 'https://modelcontextprotocol.io/specification/draft/basic/authorization'
      });
    });
  });

  describe('authenticate middleware', () => {
    let mockReq: any;
    let mockRes: any;
    let mockNext: any;

    beforeEach(() => {
      mockReq = {
        headers: {}
      };
      
      mockRes = {
        status: jest.fn().mockReturnThis(),
        header: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis()
      };
      
      mockNext = jest.fn();
    });

    it('should return 401 when no Authorization header is present', async () => {
      const middleware = oauthMiddleware.authenticate();
      
      await middleware(mockReq, mockRes, mockNext);
      
      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.header).toHaveBeenCalledWith(
        'WWW-Authenticate',
        expect.stringContaining('Bearer')
      );
      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'invalid_request',
        error_description: 'Bearer token required'
      });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should return 401 when Authorization header is malformed', async () => {
      mockReq.headers.authorization = 'NotBearer token';
      
      const middleware = oauthMiddleware.authenticate();
      await middleware(mockReq, mockRes, mockNext);
      
      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should return 401 when token is invalid', async () => {
      mockReq.headers.authorization = 'Bearer invalid-token';
      
      const middleware = oauthMiddleware.authenticate();
      await middleware(mockReq, mockRes, mockNext);
      
      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'invalid_token',
        error_description: 'Token validation failed'
      });
      expect(mockNext).not.toHaveBeenCalled();
    });
  });

  describe('requireScopes middleware', () => {
    let mockReq: any;
    let mockRes: any;
    let mockNext: any;

    beforeEach(() => {
      mockReq = {};
      mockRes = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis()
      };
      mockNext = jest.fn();
    });

    it('should return 401 when user is not authenticated', () => {
      const middleware = oauthMiddleware.requireScopes(['mcp:read']);
      
      middleware(mockReq, mockRes, mockNext);
      
      expect(mockRes.status).toHaveBeenCalledWith(401);
      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'unauthorized',
        error_description: 'Authentication required'
      });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should return 403 when user lacks required scopes', () => {
      mockReq.user = { scp: 'mcp:write' }; // User has write but not read
      
      const middleware = oauthMiddleware.requireScopes(['mcp:read']);
      middleware(mockReq, mockRes, mockNext);
      
      expect(mockRes.status).toHaveBeenCalledWith(403);
      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'insufficient_scope',
        error_description: 'Required scopes: mcp:read'
      });
      expect(mockNext).not.toHaveBeenCalled();
    });

    it('should call next when user has required scopes', () => {
      mockReq.user = { scp: 'mcp:read mcp:write' };
      
      const middleware = oauthMiddleware.requireScopes(['mcp:read']);
      middleware(mockReq, mockRes, mockNext);
      
      expect(mockNext).toHaveBeenCalled();
      expect(mockRes.status).not.toHaveBeenCalled();
    });
  });
});