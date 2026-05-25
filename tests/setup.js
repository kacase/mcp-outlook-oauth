// Global test setup
process.env.NODE_ENV = 'test';

// Mock environment variables for testing
process.env.TENANT_ID = 'test-tenant-id';
process.env.CLIENT_ID = 'test-client-id';
process.env.CLIENT_SECRET = 'test-client-secret';
process.env.AUDIENCE = 'api://test-outlook-mcp';
process.env.ISSUER = 'https://test-issuer.com/v2.0';
process.env.JWKS_URI = 'https://test-issuer.com/discovery/v2.0/keys';
process.env.BASE_URL = 'http://localhost:3000';

// Increase timeout for async operations
jest.setTimeout(30000);