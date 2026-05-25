import express from "express";
import cors from "cors";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { OAuthMiddleware } from "./auth.js";
import { z } from "zod";

const app = express();

// OAuth configuration
const baseUrl = process.env.BASE_URL || "http://localhost:3000";
const authConfig = {
  tenantId: process.env.TENANT_ID || "common",
  clientId: process.env.CLIENT_ID || "",
  audience: process.env.AUDIENCE || `${baseUrl}/`,
  issuer:
    process.env.ISSUER ||
    `https://login.microsoftonline.com/${
      process.env.TENANT_ID || "common"
    }/v2.0`,
  jwksUri:
    process.env.JWKS_URI ||
    `https://login.microsoftonline.com/${
      process.env.TENANT_ID || "common"
    }/discovery/v2.0/keys`,
  baseUrl: baseUrl,
};

const oauthMiddleware = new OAuthMiddleware(authConfig);

// Middleware to parse only JSON bodies
app.use(express.json());

// Add CORS middleware before your MCP routes
app.use(
  cors({
    origin: "*", // Configure appropriately for production, for example:
    // origin: ['https://your-remote-domain.com', 'https://your-other-remote-domain.com'],
    exposedHeaders: ["Mcp-Session-Id", "WWW-Authenticate"],
    allowedHeaders: ["Content-Type", "mcp-session-id", "Authorization"],
  })
);

// Protected Resource Metadata endpoint (RFC 9728)
app.get("/.well-known/oauth-protected-resource", (_req, res) => {
  res.json(oauthMiddleware.getResourceMetadata());
});

// OpenID Configuration proxy endpoint that adds S256 support
// NOTE: This was a workaround for MCP clients that don't support Microsoft's OIDC config
// Commented out since the issue was fixed in the client

app.get("/.well-known/openid-configuration", async (_req, res) => {
  try {
    const tenantId = process.env.TENANT_ID || "common";
    const microsoftConfigUrl = `https://login.microsoftonline.com/${tenantId}/v2.0/.well-known/openid-configuration`;
    
    // Fetch the original Microsoft OpenID configuration
    const response = await fetch(microsoftConfigUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch Microsoft OpenID config: ${response.status}`);
    }
    
    const config = await response.json();
    
    // Add S256 to the supported code challenge methods
    if (config.code_challenge_methods_supported) {
      if (!config.code_challenge_methods_supported.includes("S256")) {
        config.code_challenge_methods_supported.push("S256");
      }
    } else {
      config.code_challenge_methods_supported = ["S256"];
    }
    
    res.json(config);
  } catch (error: any) {
    console.error("Error proxying OpenID configuration:", error);
    res.status(500).json({
      error: "failed_to_proxy_openid_config",
      error_description: error.message
    });
  }
});


// Map to store transports by session ID
const transports: { [sessionId: string]: StreamableHTTPServerTransport } = {};

// Handle POST requests for client-to-server communication
app.post("/mcp", oauthMiddleware.authenticate(), async (req, res) => {
  // Check for existing session ID
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  let transport: StreamableHTTPServerTransport;

  if (sessionId && transports[sessionId]) {
    // Reuse existing transport
    transport = transports[sessionId];
  } else if (!sessionId && isInitializeRequest(req.body)) {
    // New initialization request
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (sessionId) => {
        // Store the transport by session ID
        transports[sessionId] = transport;
      },
      // DNS rebinding protection is disabled by default for backwards compatibility. If you are running this server
      // locally, make sure to set:
      // enableDnsRebindingProtection: true,
      // allowedHosts: ['127.0.0.1'],
    });

    // Clean up transport when closed
    transport.onclose = () => {
      if (transport.sessionId) {
        delete transports[transport.sessionId];
      }
    };

    const server = new McpServer({
      name: "Outlook",
      version: "0.0.1",
      description: "Microsoft Outlook integration with Model Context Protocol",
    });

    // Register the email fetching tool
    server.registerTool("get_recent_emails", {
      description: "Fetch the newest 10 emails from the user's inbox",
      inputSchema: {
        top: z.number().min(1).max(50).default(10).optional().describe("Number of emails to retrieve (default: 10, max: 50)"),
        folder: z.enum(["inbox", "sent", "drafts", "deleteditems"]).default("inbox").optional().describe("Mail folder to search in (default: 'inbox')")
      }
    }, async (args) => {
      try {
        // Get the access token for Microsoft Graph
        const authHeader = req.headers.authorization;
        const token = authHeader?.match(/^Bearer (.+)$/)?.[1];
        
        if (!token) {
          throw new Error("No authorization token provided");
        }

        // Exchange token for Microsoft Graph access
        const graphToken = await oauthMiddleware.exchangeToken(token, "https://graph.microsoft.com/.default");
        
        const top = args?.top || 10;
        const folder = args?.folder || "inbox";
        
        // Call Microsoft Graph API
        const response = await fetch(
          `https://graph.microsoft.com/v1.0/me/mailFolders/${folder}/messages?$top=${top}&$orderby=receivedDateTime desc&$select=id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments,importance,toRecipients,ccRecipients`,
          {
            headers: {
              'Authorization': `Bearer ${graphToken}`,
              'Content-Type': 'application/json'
            }
          }
        );

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Microsoft Graph API error: ${response.status} ${response.statusText} - ${errorText}`);
        }

        const data = await response.json();
        
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                success: true,
                emails: data.value.map((email: any) => ({
                  id: email.id,
                  subject: email.subject,
                  from: email.from?.emailAddress?.address || "Unknown sender",
                  fromName: email.from?.emailAddress?.name || "Unknown",
                  receivedDateTime: email.receivedDateTime,
                  bodyPreview: email.bodyPreview,
                  isRead: email.isRead,
                  hasAttachments: email.hasAttachments,
                  importance: email.importance,
                  toRecipients: email.toRecipients?.map((r: any) => r.emailAddress?.address).join(", ") || "",
                  ccRecipients: email.ccRecipients?.map((r: any) => r.emailAddress?.address).join(", ") || ""
                })),
                totalCount: data.value.length,
                folder: folder
              }, null, 2)
            }
          ]
        };
      } catch (error: any) {
        return {
          content: [
            {
              type: "text", 
              text: JSON.stringify({
                success: false,
                error: error.message,
                details: "Failed to fetch emails from Microsoft Graph API"
              }, null, 2)
            }
          ],
          isError: true
        };
      }
    });

    // Connect to the MCP server
    await server.connect(transport);
  } else {
    // Invalid request
    res.status(400).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Bad Request: No valid session ID provided",
      },
      id: null,
    });
    return;
  }

  // Handle the request
  await transport.handleRequest(req, res, req.body);
});

// Reusable handler for GET and DELETE requests
const handleSessionRequest = async (
  req: express.Request,
  res: express.Response
) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  if (!sessionId || !transports[sessionId]) {
    res.status(400).send("Invalid or missing session ID");
    return;
  }

  const transport = transports[sessionId];
  await transport.handleRequest(req, res);
};

// Handle GET requests for server-to-client notifications via SSE
app.get("/mcp", handleSessionRequest);

// Handle DELETE requests for session termination
app.delete("/mcp", handleSessionRequest);

// Export the app for testing
export default app;

// Only start the server if this file is run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = process.env.PORT || 3000;
  
  // Log environment variables to prove .env is loaded
  console.log('Environment variables loaded:');
  console.log(`TENANT_ID: ${process.env.TENANT_ID || 'NOT SET'}`);
  console.log(`CLIENT_ID: ${process.env.CLIENT_ID || 'NOT SET'}`);
  console.log(`Audience: ${process.env.AUDIENCE || 'NOT SET'}`);
  console.log(`PORT: ${process.env.PORT || 'NOT SET (using default 3000)'}`);
  
  app.listen(port, () => {
    console.log(`MCP server listening on port ${port}`);
  });
}
