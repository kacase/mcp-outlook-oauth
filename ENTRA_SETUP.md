# Azure AD/Entra ID Setup for MCP OAuth Authentication

This document provides step-by-step instructions for setting up Azure AD (Entra ID) authentication for your MCP server, supporting both Azure Portal UI and Azure CLI approaches.

## Overview

The MCP client uses OAuth Resource Metadata Discovery, which means it will request access to your server's base URL as the resource identifier. This requires specific configuration in Azure AD.

## Prerequisites

- Azure CLI installed and authenticated
- Admin access to your Azure AD tenant (or permissions to create app registrations)
- Node.js MCP server with OAuth middleware

## Step 1: Create App Registration

### Via Azure Portal

1. Go to [Azure Portal](https://portal.azure.com)
2. Navigate to **Azure Active Directory** > **App registrations**
3. Click **New registration**
4. Fill in:
   - **Name**: `MCP Entra Boilerplate` (or your preferred name)
   - **Supported account types**: Accounts in this organizational directory only
   - **Redirect URI**: Leave empty for now
5. Click **Register**

### Via Azure CLI

```bash
# Create the app registration
az ad app create \
  --display-name "MCP Entra Boilerplate" \
  --sign-in-audience "AzureADMyOrg"
```

Save the `appId` from the response - this is your `CLIENT_ID`.

## Step 2: Configure Application ID URIs (Identifier URIs)

This is **critical** for MCP OAuth to work correctly.

### Via Azure Portal

1. In your app registration, go to **Expose an API**
2. Click **Add** next to "Application ID URI"
3. Azure will suggest `api://{app-id}` - click **Save**
4. Click **Add** again to add a second URI
5. Enter: `api://yourdomain.com/mcp-entra-boilerplate` (replace with your verified domain)
6. Click **Save**

### Via Azure CLI

```bash
# Add both identifier URIs
az ad app update \
  --id YOUR_APP_ID \
  --identifier-uris \
    "api://YOUR_APP_ID" \
    "api://yourdomain.com/mcp-entra-boilerplate"
```

**Note**: The second URI must include a verified domain from your tenant due to security policies.

## Step 3: Configure Redirect URIs

### Via Azure Portal

1. Go to **Authentication** in your app registration
2. Click **Add a platform**
3. Select **Single-page application**
4. Add these redirect URIs:
   - `http://localhost:3000`
   - `http://localhost:3000/`
   - `https://localhost:3000`
   - `https://localhost:3000/`
5. Click **Configure**

### Via Azure CLI

```bash
# Configure SPA redirect URIs
az ad app update \
  --id YOUR_APP_ID \
  --spa-redirect-uris \
    "http://localhost:3000" \
    "http://localhost:3000/" \
    "https://localhost:3000" \
    "https://localhost:3000/"
```

## Step 4: Create Client Secret

### Via Azure Portal

1. Go to **Certificates & secrets**
2. Click **New client secret**
3. Enter description: `MCP Server Secret`
4. Select expiration (recommend 24 months)
5. Click **Add**
6. **Copy the secret value immediately** - you won't see it again

### Via Azure CLI

```bash
# Create client secret
az ad app credential reset \
  --id YOUR_APP_ID \
  --display-name "MCP Server Secret" \
  --years 2
```

Save the `password` from the response - this is your `CLIENT_SECRET`.

## Step 5: Configure API Permissions

### Via Azure Portal

1. Go to **API permissions**
2. Click **Add a permission**
3. Select **Microsoft Graph**
4. Select **Delegated permissions**
5. Add these permissions:
   - `Mail.Read`
   - `Mail.ReadWrite`
   - `User.Read`
   - `offline_access`
6. Click **Add permissions**
7. Click **Grant admin consent** (if you have admin privileges)

### Via Azure CLI

```bash
# Add Microsoft Graph permissions
az ad app permission add \
  --id YOUR_APP_ID \
  --api 00000003-0000-0000-c000-000000000000 \
  --api-permissions \
    570282fd-fa5c-430d-a7fd-fc8dc98a9dca=Scope \
    024d486e-b451-40bb-833d-3e66d98c5c73=Scope \
    e1fe6dd8-ba31-4d61-89e7-88639da4683d=Scope \
    7427e0e9-2fba-42fe-b0c0-848c9e6a8182=Scope

# Grant admin consent (requires admin privileges)
az ad app permission admin-consent --id YOUR_APP_ID
```

**Permission IDs Reference**:
- `570282fd-fa5c-430d-a7fd-fc8dc98a9dca` = Mail.Read
- `024d486e-b451-40bb-833d-3e66d98c5c73` = Mail.ReadWrite  
- `e1fe6dd8-ba31-4d61-89e7-88639da4683d` = User.Read
- `7427e0e9-2fba-42fe-b0c0-848c9e6a8182` = offline_access

## Step 6: Configure Your Environment

Create a `.env` file in your project root:

```env
# Microsoft Azure AD / Entra ID Configuration
TENANT_ID=your-tenant-id
CLIENT_ID=your-client-id
CLIENT_SECRET=your-client-secret

# OAuth 2.1 Configuration - Use the descriptive identifier URI
AUDIENCE=api://yourdomain.com/mcp-entra-boilerplate
ISSUER=https://login.microsoftonline.com/YOUR_TENANT_ID/v2.0
JWKS_URI=https://login.microsoftonline.com/YOUR_TENANT_ID/discovery/v2.0/keys

# Server Configuration
BASE_URL=http://localhost:3000
PORT=3000
```

## Step 7: Update Your MCP Server Code

Ensure your server configuration uses the environment variables properly:

```typescript
// OAuth configuration
const baseUrl = process.env.BASE_URL || "http://localhost:3000";
const authConfig = {
  tenantId: process.env.TENANT_ID || "common",
  clientId: process.env.CLIENT_ID || "",
  audience: process.env.AUDIENCE || `${baseUrl}/`, // Fallback to baseUrl
  issuer: process.env.ISSUER || 
    `https://login.microsoftonline.com/${process.env.TENANT_ID || "common"}/v2.0`,
  jwksUri: process.env.JWKS_URI || 
    `https://login.microsoftonline.com/${process.env.TENANT_ID || "common"}/discovery/v2.0/keys`,
  baseUrl: baseUrl,
};
```

## Verification Commands

### Check App Registration Details
```bash
az ad app show --id YOUR_APP_ID --query "{displayName: displayName, appId: appId, identifierUris: identifierUris}"
```

### Check Redirect URIs
```bash
az ad app show --id YOUR_APP_ID --query "spa.redirectUris"
```

### Check API Permissions
```bash
az ad app show --id YOUR_APP_ID --query "requiredResourceAccess"
```

## Common Issues and Solutions

### Issue: "Resource principal not found"
**Cause**: The audience/identifier URI doesn't match what the MCP client is requesting.
**Solution**: Ensure `AUDIENCE` in `.env` matches one of your Application ID URIs.

### Issue: "Invalid redirect URI"
**Cause**: The redirect URI used by the client isn't registered.
**Solution**: Add all localhost variants (`http://localhost:3000`, `http://localhost:3000/`, etc.)

### Issue: "Insufficient privileges"
**Cause**: API permissions not granted or missing admin consent.
**Solution**: Grant admin consent in Azure Portal or use `az ad app permission admin-consent`.

### Issue: "Invalid audience"
**Cause**: JWT token audience doesn't match server configuration.
**Solution**: Verify `AUDIENCE` environment variable matches the identifier URI.

## Production Considerations

1. **Domain Verification**: For production, use your verified domain in identifier URIs
2. **HTTPS**: Always use HTTPS redirect URIs in production
3. **Secrets Management**: Use Azure Key Vault or similar for storing client secrets
4. **Scoped Permissions**: Only request the minimum required permissions
5. **Certificate Authentication**: Consider using certificates instead of client secrets

## Troubleshooting

1. **Enable Application Logs**: Check Azure AD sign-in logs for detailed error information
2. **Token Inspection**: Use tools like [jwt.ms](https://jwt.ms) to inspect JWT tokens
3. **Graph Explorer**: Test API permissions using [Microsoft Graph Explorer](https://developer.microsoft.com/graph/graph-explorer)

## Security Best Practices

1. **Principle of Least Privilege**: Only grant necessary permissions
2. **Regular Secret Rotation**: Rotate client secrets regularly
3. **Monitor Sign-ins**: Set up monitoring and alerts for unusual sign-in patterns
4. **Conditional Access**: Configure conditional access policies as appropriate
5. **Token Lifetime**: Configure appropriate token lifetimes for your use case