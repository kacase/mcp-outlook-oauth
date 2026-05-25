import { Request, Response, NextFunction } from 'express';
import { jwtVerify, createRemoteJWKSet } from 'jose';

// Configuration interfaces
interface AuthConfig {
  tenantId: string;
  clientId: string;
  audience: string;
  issuer: string;
  jwksUri: string;
  baseUrl: string;
}

// Extend Express Request type to include user claims
declare global {
  namespace Express {
    interface Request {
      user?: any;
    }
  }
}

export class OAuthMiddleware {
  private jwks: any;
  private config: AuthConfig;

  constructor(config: AuthConfig) {
    this.config = config;
    // Create JWKS client for token validation
    this.jwks = createRemoteJWKSet(new URL(config.jwksUri));
  }

  // Protected Resource Metadata response
  getResourceMetadata() {
    return {
      resource: this.config.baseUrl,
      authorization_servers: [this.config.issuer],
      bearer_methods_supported: ["header"],
      jwks_uri: this.config.jwksUri,
      scopes_supported: ["mcp:read", "mcp:write", "mcp:tools", "https://graph.microsoft.com/Mail.Read", "https://graph.microsoft.com/Mail.ReadWrite"],
      token_types_supported: ["Bearer"],
      resource_documentation: "https://modelcontextprotocol.io/specification/draft/basic/authorization"
    };
  }

  // WWW-Authenticate header for 401 responses
  private getWWWAuthenticateHeader(error?: string, description?: string) {
    const params = [
      'Bearer',
      `resource_metadata="${this.config.baseUrl}/.well-known/oauth-protected-resource"`
    ];
    
    if (error) {
      params.push(`error="${error}"`);
    }
    
    if (description) {
      params.push(`error_description="${description}"`);
    }
    
    return params.join(', ');
  }

  // Main authentication middleware
  authenticate() {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        // Extract Bearer token from Authorization header
        const authHeader = req.headers.authorization;
        const token = authHeader?.match(/^Bearer (.+)$/)?.[1];

        if (!token) {
          return this.sendUnauthorized(res, 'invalid_request', 'Bearer token required');
        }

        // Verify JWT token
        const { payload } = await jwtVerify(token, this.jwks, {
          issuer: this.config.issuer,
          audience: [this.config.audience, this.config.baseUrl, `${this.config.baseUrl}/`],
          algorithms: ['RS256']
        });

        // Validate required claims
        if (!payload.sub) {
          return this.sendUnauthorized(res, 'invalid_token', 'Missing subject claim');
        }

        // Validate audience claim - accept either the configured audience or the baseUrl
        const validAudiences = [this.config.audience, this.config.baseUrl, `${this.config.baseUrl}/`];
        let audienceValid = false;
        
        if (typeof payload.aud === 'string') {
          audienceValid = validAudiences.includes(payload.aud);
        } else if (Array.isArray(payload.aud)) {
          audienceValid = payload.aud.some(aud => validAudiences.includes(aud));
        }
        
        if (!audienceValid) {
          return this.sendUnauthorized(res, 'invalid_token', `Invalid audience. Expected one of: ${validAudiences.join(', ')}`);
        }

        // Attach user claims to request
        req.user = payload;
        next();
      } catch (error: any) {
        console.error('Token validation failed:', error.message);
        
        if (error.code === 'ERR_JWT_EXPIRED') {
          return this.sendUnauthorized(res, 'invalid_token', 'Token expired');
        } else if (error.code === 'ERR_JWS_INVALID') {
          return this.sendUnauthorized(res, 'invalid_token', 'Invalid token signature');
        } else {
          return this.sendUnauthorized(res, 'invalid_token', 'Token validation failed');
        }
      }
    };
  }

  // Send 401 response with proper WWW-Authenticate header
  private sendUnauthorized(res: Response, error: string, description: string) {
    return res
      .status(401)
      .header('WWW-Authenticate', this.getWWWAuthenticateHeader(error, description))
      .json({
        error,
        error_description: description
      });
  }

  // Check if user has required scopes
  requireScopes(requiredScopes: string[]) {
    return (req: Request, res: Response, next: NextFunction) => {
      if (!req.user) {
        return res.status(401).json({
          error: 'unauthorized',
          error_description: 'Authentication required'
        });
      }

      const userScopes = req.user.scp?.split(' ') || req.user.scope?.split(' ') || [];
      const hasRequiredScopes = requiredScopes.every(scope => userScopes.includes(scope));

      if (!hasRequiredScopes) {
        return res.status(403).json({
          error: 'insufficient_scope',
          error_description: `Required scopes: ${requiredScopes.join(', ')}`
        });
      }

      next();
    };
  }

  // On-behalf-of token exchange for downstream API calls
  async exchangeToken(accessToken: string, targetScope: string): Promise<string> {
    const { ConfidentialClientApplication } = await import('@azure/msal-node');
    
    const clientConfig = {
      auth: {
        clientId: this.config.clientId,
        authority: `https://login.microsoftonline.com/${this.config.tenantId}`,
        clientSecret: process.env.CLIENT_SECRET! // This should come from environment
      }
    };

    const cca = new ConfidentialClientApplication(clientConfig);

    try {
      const oboRequest = {
        oboAssertion: accessToken,
        scopes: [targetScope],
        skipCache: false
      };

      const response = await cca.acquireTokenOnBehalfOf(oboRequest);
      
      if (!response?.accessToken) {
        throw new Error('Failed to acquire token on behalf of user');
      }

      return response.accessToken;
    } catch (error: any) {
      console.error('On-behalf-of token exchange failed:', error.message);
      throw error;
    }
  }
}